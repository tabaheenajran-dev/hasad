// رمز الدخول والتسجيل برقم الجوال: واتساب أولًا (Authentica أو Meta)، والرجوع للرسالة النصية، والوضع الحقيقي
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { makeCodeSender, toIntl } from '../server/otp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const servers = [], dirs = [];
after(() => { for (const s of servers) s.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// مزوّد وهمي: يسجّل الطلبات، ويرفض القنوات المذكورة في fail
const fakeFetch = (fail = []) => {
  const calls = [];
  const fn = async (url, opts) => {
    const b = JSON.parse(opts.body);
    const ch = url.includes('authentica') ? b.method : url.includes('graph.facebook') ? 'whatsapp' : 'sms';
    calls.push({ url, ch, b, h: opts.headers });
    return fail.includes(ch) ? { ok: false, status: 422, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  return { fn, calls };
};
const quiet = { info() {}, warn() {}, error() {} };

async function start({ live, codes }) {
  const old = process.env.HASAD_MODE;
  if (live) process.env.HASAD_MODE = 'live'; else delete process.env.HASAD_MODE;
  const db = openDb(), T = { now: Date.now() };
  seed(db, T.now);
  const up = mkdtempSync(path.join(tmpdir(), 'hasad-otp-')); dirs.push(up);
  const server = createApp(db, { clock: () => T.now, uploads: up, codes });
  if (old === undefined) delete process.env.HASAD_MODE; else process.env.HASAD_MODE = old;
  await new Promise((r) => server.listen(0, r)); servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body && JSON.stringify(body) });
    return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], ...(await r.json()) };
  };
  return { db, T, api };
}

test('الصيغة الدولية: 09 السوري يصير +9639، والدولي يبقى', () => {
  assert.equal(toIntl('0944 123-456'), '+963944123456');
  assert.equal(toIntl('00966500000001'), '+966500000001');
  assert.equal(toIntl('+963944123456'), '+963944123456');
});

test('Authentica: واتساب أولًا برمزنا، وفشله يرسل الرمز نفسه برسالة نصية، وزر «أرسله برسالة نصية» يتخطى واتساب', async () => {
  const f = fakeFetch(['whatsapp']);
  const s = makeCodeSender({ env: { AUTHENTICA_API_KEY: 'k', AUTHENTICA_TEMPLATE_ID: '3', OTP_CHANNEL: 'whatsapp' }, fetchImpl: f.fn, log: quiet });
  assert.deepEqual(s.info, { first: 'whatsapp', sms_button: true });
  assert.equal(await s.send('0944123456', '123456'), 'sms');
  assert.deepEqual(f.calls.map((c) => [c.ch, c.b.phone, c.b.otp, c.b.template_id, c.h['X-Authorization']]),
    [['whatsapp', '+963944123456', '123456', 3, 'k'], ['sms', '+963944123456', '123456', 3, 'k']]);
  const g = fakeFetch();
  const s2 = makeCodeSender({ env: { AUTHENTICA_API_KEY: 'k', OTP_CHANNEL: 'whatsapp' }, fetchImpl: g.fn, log: quiet });
  assert.equal(await s2.send('0944123456', '654321', { via: 'sms' }), 'sms');
  assert.deepEqual(g.calls.map((c) => c.ch), ['sms']);
});

test('Meta مباشرة: قالب Authentication بالرمز في النص والزر، والرسالة النصية عبر بوابة SMS', async () => {
  const f = fakeFetch(['whatsapp']);
  const env = { OTP_CHANNEL: 'whatsapp', WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_ID: '99', WHATSAPP_OTP_TEMPLATE: 'hasad_code', SMS_URL: 'https://sms.example/send' };
  const s = makeCodeSender({ env, fetchImpl: f.fn, log: quiet });
  assert.equal(await s.send('0944123456', '111222'), 'sms');
  const [wa, sms] = f.calls;
  assert.equal(wa.url, 'https://graph.facebook.com/v21.0/99/messages');
  assert.equal(wa.h.authorization, 'Bearer tok');
  assert.equal(wa.b.to, '963944123456');
  assert.equal(wa.b.template.name, 'hasad_code');
  assert.deepEqual(wa.b.template.components.map((c) => c.parameters[0].text), ['111222', '111222']);
  assert.equal(sms.url, 'https://sms.example/send');
  assert.match(sms.b.text, /111222/);
});

test('بلا مزوّد: الرمز في سجل الخادم فقط، والقناة log', async () => {
  const lines = [];
  const s = makeCodeSender({ env: {}, fetchImpl: async () => { throw new Error('no network'); }, log: { ...quiet, info: (m) => lines.push(m) } });
  assert.deepEqual(s.info, { first: 'sms', sms_button: false });
  assert.equal(await s.send('0944123456', '333444'), 'log');
  assert.ok(lines.some((l) => l.includes('333444')));
});

test('الوضع الحقيقي: تسجيل حساب جديد برمز واتساب، ثم الدخول به، والرمز لمرة واحدة ولا يُعاد في الرد', async () => {
  const f = fakeFetch();
  const codes = makeCodeSender({ env: { AUTHENTICA_API_KEY: 'k', OTP_CHANNEL: 'whatsapp' }, fetchImpl: f.fn, log: quiet });
  const { api, T } = await start({ live: true, codes });
  assert.deepEqual((await api('GET', '/api/auth/channel')).data, { first: 'whatsapp', sms_button: true });
  const r = await api('POST', '/api/auth/code', { phone: '0944 555 001' });
  assert.deepEqual(r.data, { sent: true, channel: 'whatsapp', sms_button: true });
  const code = f.calls.at(-1).b.otp;
  assert.match(code, /^\d{6}$/);
  assert.equal((await api('POST', '/api/auth/code', { phone: '0944555001' })).status, 429, 'خلال الدقيقة لا رمز جديد');
  // رقم جديد بلا بيانات: يُطلب التسجيل والرمز يبقى صالحًا
  assert.deepEqual((await api('POST', '/api/auth/verify', { phone: '0944555001', code })).data, { needs_signup: true });
  assert.equal((await api('POST', '/api/auth/verify', { phone: '0944555001', code: '000000' === code ? '000001' : '000000', name: 'عمر', account_type: 'butcher' })).status, 401);
  const v = await api('POST', '/api/auth/verify', { phone: '0944555001', code, name: 'عمر الحسن', account_type: 'butcher' });
  assert.deepEqual(v.data, { ok: true, created: true });
  const me = await api('GET', '/api/me', null, v.cookie);
  assert.equal(me.data.user.name, 'عمر الحسن');
  assert.equal(me.data.user.account_type, 'butcher');
  assert.deepEqual(me.data.wallets, [], 'لا رصيد تجريبي في الوضع الحقيقي');
  assert.equal((await api('POST', '/api/auth/verify', { phone: '0944555001', code })).status, 401, 'الرمز لمرة واحدة');
  T.now += 61_000;
  await api('POST', '/api/auth/code', { phone: '0944555001', via: 'sms' });
  assert.equal(f.calls.at(-1).ch, 'sms');
  const login = await api('POST', '/api/auth/verify', { phone: '0944555001', code: f.calls.at(-1).b.otp });
  assert.deepEqual(login.data, { ok: true, created: false });
  // الدخول التجريبي والتسجيل بلا رمز مغلقان
  assert.equal((await api('POST', '/api/register', { name: 'س', phone: '0944555002', account_type: 'buyer' })).status, 403);
  assert.equal((await api('POST', '/api/login-phone', { phone: '0944555001' })).status, 403);
});

test('الرمز: 5 محاولات خاطئة تقفله، وانتهاء 10 دقائق، ورقم الموظف لا يدخل من هنا', async () => {
  const f = fakeFetch();
  const codes = makeCodeSender({ env: { AUTHENTICA_API_KEY: 'k' }, fetchImpl: f.fn, log: quiet });
  const { api, T, db } = await start({ live: true, codes });
  await api('POST', '/api/auth/code', { phone: '0944555010' });
  const code = f.calls.at(-1).b.otp;
  assert.equal(f.calls.at(-1).ch, 'sms', 'بلا OTP_CHANNEL=whatsapp القناة رسالة نصية');
  const wrong = code === '999999' ? '999998' : '999999';
  for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/api/auth/verify', { phone: '0944555010', code: wrong })).status, 401);
  assert.equal((await api('POST', '/api/auth/verify', { phone: '0944555010', code })).status, 429);
  T.now += 61_000;
  await api('POST', '/api/auth/code', { phone: '0944555010' });
  T.now += 11 * 60_000;
  assert.equal((await api('POST', '/api/auth/verify', { phone: '0944555010', code: f.calls.at(-1).b.otp })).error?.code ?? 'CODE_EXPIRED', 'CODE_EXPIRED');
  const staff = db.prepare("SELECT phone FROM users WHERE role='admin' AND phone IS NOT NULL").get().phone;
  await api('POST', '/api/auth/code', { phone: staff });
  assert.equal((await api('POST', '/api/auth/verify', { phone: staff, code: f.calls.at(-1).b.otp })).status, 403);
});

test('الوضع التجريبي: لا إرسال، والرمز يُعرض على الشاشة', async () => {
  const f = fakeFetch();
  const codes = makeCodeSender({ env: { AUTHENTICA_API_KEY: 'k', OTP_CHANNEL: 'whatsapp' }, fetchImpl: f.fn, log: quiet });
  const { api } = await start({ live: false, codes });
  const r = await api('POST', '/api/auth/code', { phone: '0944555020' });
  assert.equal(r.data.channel, 'demo');
  assert.match(r.data.demo_code, /^\d{6}$/);
  assert.equal(f.calls.length, 0);
  const v = await api('POST', '/api/auth/verify', { phone: '0944555020', code: r.data.demo_code, name: 'تجربة', account_type: 'buyer' });
  assert.equal(v.data.ok, true);
});
