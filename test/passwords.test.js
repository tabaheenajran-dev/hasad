// الدخول برقم الواتساب أو البريد وكلمة المرور، ونسيت كلمة المرور، والتسجيل بالبريد
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, p, body, cookie) => { const r = await fetch(base + p, { method, headers: { 'X-Scope': 'app', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], ...(await r.json()) }; };
const tick = () => { T.now += 61_000; };

test('التسجيل بالبريد وحده بكلمة مرور، ثم الدخول بالبريد وكلمة المرور', async () => {
  const c = await call('POST', '/api/auth/code', { phone: 'Sara@Example.com' });
  assert.equal(c.data.channel, 'demo-email');
  assert.equal((await call('POST', '/api/auth/verify', { phone: 'sara@example.com', code: c.data.demo_code, name: 'سارة الأحمد', account_type: 'buyer', password: '123' })).code, 'WEAK_PASSWORD');
  const v = await call('POST', '/api/auth/verify', { phone: 'sara@example.com', code: c.data.demo_code, name: 'سارة الأحمد', account_type: 'buyer', password: 'zaitoun-2026' });
  assert.ok(v.ok, JSON.stringify(v));
  const me = (await call('GET', '/api/me', null, v.cookie)).data.user;
  assert.equal(me.has_password, true); assert.equal(db.prepare('SELECT phone FROM users WHERE id=?').get(me.id).phone, null);
  const ok = await call('POST', '/api/auth/password', { phone: 'SARA@example.com', password: 'zaitoun-2026' });
  assert.ok(ok.ok); assert.match(ok.cookie, /^sid=/);
  assert.equal(db.prepare('SELECT password_hash FROM users WHERE id=?').get(me.id).password_hash.startsWith('scrypt$'), true, 'مجزّأة لا نصًّا');
});

test('رسالة خطأ واحدة للرقم غير المسجّل وكلمة المرور الخاطئة، والقفل بعد 5 محاولات', async () => {
  const a = await call('POST', '/api/auth/password', { phone: '0999999999', password: 'whatever-1' });
  const u = db.prepare("SELECT phone FROM users WHERE role='user' AND phone IS NOT NULL LIMIT 1").get().phone;
  const b = await call('POST', '/api/auth/password', { phone: u, password: 'whatever-1' });
  assert.equal(a.code, 'BAD_LOGIN'); assert.equal(b.code, 'BAD_LOGIN'); assert.equal(a.error ?? a.message, b.error ?? b.message);
  for (let i = 0; i < 4; i++) await call('POST', '/api/auth/password', { phone: u, password: 'whatever-1' });
  assert.equal((await call('POST', '/api/auth/password', { phone: u, password: 'whatever-1' })).code, 'LOCKED');
});

test('نسيت كلمة المرور برمز واتساب: تُوضع كلمة جديدة، وتخرج الجلسات القديمة', async () => {
  const u = db.prepare("SELECT id, phone FROM users WHERE role='user' AND phone IS NOT NULL ORDER BY id DESC LIMIT 1").get();
  const old = (await call('POST', '/api/login', { user_id: u.id })).cookie;
  assert.equal((await call('GET', '/api/me', null, old)).data.user.id, u.id);
  tick();
  const c = await call('POST', '/api/auth/code', { phone: u.phone, via: 'whatsapp' });
  assert.equal((await call('POST', '/api/auth/reset', { phone: u.phone, code: '000000' === c.data.demo_code ? '111111' : '000000', password: 'new-pass-77' })).code, 'BAD_CODE');
  const r = await call('POST', '/api/auth/reset', { phone: u.phone, code: c.data.demo_code, password: 'new-pass-77' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal((await call('GET', '/api/me', null, old)).data.user, null, 'الجلسة القديمة خرجت');
  assert.ok((await call('POST', '/api/auth/password', { phone: u.phone, password: 'new-pass-77' })).ok);
  // تغييرها من الحساب يتطلب الحالية
  assert.equal((await call('POST', '/api/me/password', { current: 'wrong-pass-1', password: 'another-88' }, r.cookie)).code, 'BAD_PASSWORD');
  assert.ok((await call('POST', '/api/me/password', { current: 'new-pass-77', password: 'another-88' }, r.cookie)).ok);
});

test('الموظفون لا يدخلون بكلمة مرور من تطبيق المستخدمين', async () => {
  const s = db.prepare("SELECT phone FROM users WHERE role='admin' AND phone IS NOT NULL LIMIT 1").get();
  if (s) assert.equal((await call('POST', '/api/auth/password', { phone: s.phone, password: 'anything-1' })).code, 'STAFF');
});
