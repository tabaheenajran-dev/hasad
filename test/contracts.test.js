// عقد المشاركة: يُقرأ ويوقَّع برمز يصل إلى الجوال قبل الحجز، ويُحفظ ببصمته، ويظهر رقمه على الشهادة، ويوثَّق لدى الكاتب بالعدل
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
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const open = db.prepare("SELECT id FROM opportunities WHERE status='open' ORDER BY id LIMIT 1").get().id;
const fresh = db.prepare("SELECT id FROM users WHERE role='user' AND phone IS NOT NULL AND id NOT IN (SELECT user_id FROM opp_contracts WHERE opportunity_id=?) ORDER BY id LIMIT 1").get(open).id;
const admin = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;

test('لا حجز قبل توقيع العقد، والتوقيع برمز صحيح فقط، ثم يُحفظ النص ببصمته', async () => {
  const me = await login(fresh);
  assert.equal((await api(me, 'POST', `/api/opportunities/${open}/reserve`, { shares: 1, idem: 'ct-res-00001' })).code, 'CONTRACT_REQUIRED');
  const page = (await api(me, 'GET', `/api/opportunities/${open}/contract`)).data;
  assert.equal(page.signed, null); assert.ok(page.body.articles.length >= 10); assert.match(page.template.no, /^AG-.+-v1$/);
  const c = (await api(me, 'POST', `/api/opportunities/${open}/contract/code`)).data;
  assert.match(c.demo_code, /^\d{6}$/);
  assert.equal((await api(me, 'POST', `/api/opportunities/${open}/contract/code`)).code, 'TOO_SOON');
  const wrong = c.demo_code === '000000' ? '111111' : '000000';
  assert.equal((await api(me, 'POST', `/api/opportunities/${open}/contract/sign`, { code: wrong })).code, 'BAD_CODE');
  const k = (await api(me, 'POST', `/api/opportunities/${open}/contract/sign`, { code: c.demo_code })).data;
  assert.match(k.no, /^AG-.+-\d{4}$/); assert.match(k.hash, /^[0-9a-f]{64}$/); assert.equal(k.method, 'otp');
  assert.ok(k.body.second.includes(db.prepare('SELECT name FROM users WHERE id=?').get(fresh).name), 'اسم المشارك في العقد');
  assert.equal((await api(me, 'POST', `/api/opportunities/${open}/contract/sign`, { code: c.demo_code })).code, 'CODE_EXPIRED', 'الرمز يُستعمل مرة واحدة');
  assert.ok((await api(me, 'POST', `/api/opportunities/${open}/reserve`, { shares: 1, idem: 'ct-res-00002' })).ok);
  assert.equal((await api(me, 'GET', `/api/opportunities/${open}`)).data.contract.no, k.no);
  // التحقق العام برمز العقد
  const v = (await api(null, 'GET', `/api/verify/${k.code}`)).data;
  assert.equal(v.kind, 'contract'); assert.equal(v.no, k.no); assert.equal(v.hash, k.hash);
});

test('رقم العقد على الشهادة، ونموذج العقد وبصمته على سند الملكية', async () => {
  const r = db.prepare("SELECT opportunity_id o, user_id u FROM reservations WHERE status='confirmed' LIMIT 1").get();
  const me = await login(r.u);
  const cert = (await api(me, 'GET', `/api/opportunities/${r.o}/certificate`)).data;
  assert.match(cert.contract.no, /^AG-/);
  const deed = (await api(me, 'GET', `/api/opportunities/${r.o}/asset-document`)).data;
  assert.match(deed.contract_template.no, /^AG-.+-v1$/); assert.ok(deed.contract_template.signed >= 1); assert.equal(deed.my_contract.no, cert.contract.no);
});

test('الكاتب بالعدل: طلب، موعد، ثم توثيق برقم، ولا يعدّله المشارك', async () => {
  const me = await login(fresh), staff = await login(admin);
  const k = (await api(me, 'GET', `/api/opportunities/${open}`)).data.contract;
  assert.equal((await api(me, 'POST', `/api/contracts/${k.id}/notary`, {})).code, 'INVALID');
  assert.equal((await api(me, 'POST', `/api/contracts/${k.id}/notary`, { city: 'منبج' })).data.notary.status, 'requested');
  assert.equal((await api(me, 'POST', `/api/contracts/${k.id}/notary`, { city: 'منبج' })).code, 'BAD_STATE');
  assert.equal((await api(me, 'GET', '/api/notary')).status, 403);
  assert.ok((await api(staff, 'GET', '/api/notary')).data.some((x) => x.id === k.id));
  assert.equal((await api(staff, 'POST', `/api/notary/${k.id}`, { status: 'scheduled', office: 'الكاتب بالعدل الأول في منبج', appointment_at: new Date(T.now + 86400000).toISOString() })).data.notary.status, 'scheduled');
  assert.equal((await api(staff, 'POST', `/api/notary/${k.id}`, { status: 'notarized' })).code, 'INVALID');
  const done = (await api(staff, 'POST', `/api/notary/${k.id}`, { status: 'notarized', ref: 'م/2001/2026' })).data;
  assert.equal(done.notary.status, 'notarized'); assert.equal(done.notary.ref, 'م/2001/2026');
  assert.equal((await api(staff, 'POST', `/api/notary/${k.id}`, { status: 'cancelled' })).code, 'BAD_STATE');
  assert.equal((await api(null, 'GET', `/api/verify/${k.code}`)).data.notary.ref, 'م/2001/2026');
});
