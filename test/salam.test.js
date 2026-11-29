// تمويل المزارعين بالسلم: طلب المزارع ومراجعته، وفرصة السلم من التمويل إلى دفع الثمن والتسليم وردّ ثمن النقص
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { opportunityCash } from '../server/domain.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now); db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('contract_required','0')").run(); // عقد المشاركة له اختباره الخاص
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const role = (r) => db.prepare('SELECT id FROM users WHERE role=? LIMIT 1').get(r).id;
const sid = () => db.prepare('SELECT opportunity_id id FROM salam_terms LIMIT 1').get().id;

test('طلب المزارع: بنود الصرف تساوي المبلغ، ويراه صاحبه والإدارة فقط، والرفض بسبب', async () => {
  const f = await login(24);
  assert.equal((await api(f, 'POST', '/api/salam/requests', { village: 'قرية', crop: 'شعير', area_dunum: 10, amount: 500_00, uses: [['بذار', 100_00]] })).status, 400);
  const r = await api(f, 'POST', '/api/salam/requests', { village: 'قرية الاختبار', crop: 'شعير', area_dunum: 10, yield_kg_dunum: 300, amount: 500_00, uses: [['بذار', 200_00], ['سماد', 300_00]] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok((await api(f, 'GET', '/api/salam/requests')).data.every((x) => x.user_id === 24));
  const A = await login(role('admin'));
  assert.ok((await api(A, 'GET', '/api/salam/requests')).data.length >= 2);
  assert.equal((await api(A, 'POST', `/api/salam/requests/${r.data.id}/review`, { status: 'rejected' })).status, 400);
  assert.ok((await api(A, 'POST', `/api/salam/requests/${r.data.id}/review`, { status: 'approved' })).ok);
  assert.equal((await api(f, 'POST', `/api/salam/requests/${r.data.id}/review`, { status: 'approved' })).status, 403);
});

test('فرصة السلم: الشروط ظاهرة، ثم التمويل ودفع الثمن والتسليم الناقص وردّ ثمن النقص', async () => {
  const id = sid(), page = (await api(null, 'GET', `/api/opportunities/${id}`)).data;
  assert.equal(page.salam.crop, 'قمح قاسٍ'); assert.equal(page.salam.contracted_milli, 20_000); assert.ok(page.strategies.length);
  assert.ok((await api(null, 'GET', '/api/opportunities')).data.find((o) => o.id === id).salam);
  // استكمال التمويل
  const u = await login(26), left = page.available_shares;
  const r = (await api(u, 'POST', `/api/opportunities/${id}/reserve`, { shares: left, idem: 'sl-res-0001' })).data;
  assert.ok((await api(u, 'POST', `/api/reservations/${r.id}/confirm`)).ok);
  assert.equal(db.prepare('SELECT status FROM opportunities WHERE id=?').get(id).status, 'funded');
  const W = await login(role('warehouse')), acc = await login(role('accountant'));
  assert.equal((await api(W, 'POST', `/api/opportunities/${id}/salam/deliver`, { gross_kg: 100, tare_kg: 10, grade_note: 'x' })).status, 400); // قبل دفع الثمن
  assert.ok((await api(W, 'POST', `/api/opportunities/${id}/salam/pay`)).ok);
  assert.ok(db.prepare('SELECT paid_at FROM salam_terms WHERE opportunity_id=?').get(id).paid_at);
  const dv = await api(W, 'POST', `/api/opportunities/${id}/salam/deliver`, { gross_kg: 26_500, tare_kg: 8_000, grade_note: 'رطوبة 11.5٪، شوائب 1.5٪' });
  assert.ok(dv.ok, JSON.stringify(dv)); assert.equal(dv.data.delivered_milli, 18_500); assert.equal(dv.data.shortfall_milli, 1_500); assert.equal(dv.data.refund_due, 1.5 * 250_00);
  assert.equal(db.prepare('SELECT status FROM opportunities WHERE id=?').get(id).status, 'holding');
  const before = opportunityCash(db, id);
  assert.equal((await api(acc, 'POST', `/api/opportunities/${id}/salam/settle`, { amount: 400_00, idem: 'st-1' })).status, 400); // أكثر من المستحق
  assert.ok((await api(acc, 'POST', `/api/opportunities/${id}/salam/settle`, { amount: 375_00, by: 'guarantor', idem: 'st-2' })).ok);
  assert.equal(opportunityCash(db, id) - before, 375_00);
  assert.ok((await api(acc, 'POST', `/api/opportunities/${id}/salam/settle`, { amount: 375_00, idem: 'st-2' })).data.duplicate);
  assert.equal(opportunityCash(db, id) - before, 375_00);
});
