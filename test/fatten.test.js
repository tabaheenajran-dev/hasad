// أرقام التسمين وقاعدة النفوق: المقاييس من الأوزان والعلف، القاعدة لا تُغيَّر بعد التمويل إلا لصالح المشاركين،
// والتعويض يدخل حساب الفرصة ويظهر في إيصال التوزيع
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { opportunityCash } from '../server/domain.js';
import { oppDocs } from './docs-helper.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const oppId = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code).id;
const role = (r) => db.prepare('SELECT id FROM users WHERE role=? LIMIT 1').get(r).id;
const id = oppId('GN-2611-06');

test('المقاييس: الزيادة اليومية ومعامل التحويل وتكلفة الكيلو ونسبة النفوق من الأوزان والعلف', async () => {
  const f = (await api(null, 'GET', `/api/opportunities/${id}`)).data.fatten;
  assert.equal(f.heads0, 30); assert.equal(f.dead, 1); assert.equal(f.mortality_bps, 333);
  const a = f.series[0], b = f.series.at(-1), days = (b.at - a.at) / 86_400_000;
  assert.equal(f.adg_g, Math.round(((b.avg_kg - a.avg_kg) / days) * 1000));
  const gain = (b.avg_kg - a.avg_kg) * b.heads;
  assert.equal(f.fcr, Math.round((f.feed_kg / gain) * 100) / 100); assert.ok(f.fcr > 5 && f.fcr < 8);
  assert.ok(f.cost_per_kg_feed > 0);
  // رأس نافق فوق النسبة المقبولة (2% من 30 أقل من رأس) عوّضه المشغّل بسعر شراء الرأس
  const o = db.prepare('SELECT * FROM opportunities WHERE id=?').get(id);
  assert.equal(f.credits[0].source, 'operator'); assert.equal(f.credits[0].amount, Math.round(o.asset_cost / 30));
  assert.equal((await api(null, 'GET', `/api/opportunities/${oppId('CR-2611-05')}`)).data.fatten, null);
});

test('القاعدة مُعلنة: بعد التمويل لا تُرفع النسبة المقبولة ولا يُنقل التعويض إلى المشاركين', async () => {
  const A = await login(role('admin'));
  assert.equal((await api(A, 'POST', `/api/opportunities/${id}/fatten`, { allow_mort_pct: 5, excess_cover: 'operator' })).status, 409);
  assert.equal((await api(A, 'POST', `/api/opportunities/${id}/fatten`, { allow_mort_pct: 2, excess_cover: 'participants' })).status, 409);
  assert.ok((await api(A, 'POST', `/api/opportunities/${id}/fatten`, { allow_mort_pct: 1, excess_cover: 'operator', target_adg_g: 230, target_fcr: 6.2 })).ok);
  assert.equal((await api(await login(25), 'POST', `/api/opportunities/${id}/fatten`, { allow_mort_pct: 1 })).status, 403);
});

test('النفوق: يُسجَّل بسبب وطبيب، والتعويض يدخل حساب الفرصة مرة واحدة، والمشاركون يُبلَّغون', async () => {
  const A = await login(role('admin')), before = opportunityCash(db, id);
  assert.equal((await api(A, 'POST', `/api/opportunities/${id}/deaths`, { heads: 1, cause: '', vet_name: '', idem: 'd-x' })).status, 400);
  const r = await api(A, 'POST', `/api/opportunities/${id}/deaths`, { heads: 1, cause: 'تسمم معوي', vet_name: 'د. اختبار', salvage: 20_00, idem: 'death-t1' });
  assert.ok(r.ok, JSON.stringify(r)); assert.equal(r.data.excess, 1);
  const per = Math.round(db.prepare('SELECT asset_cost FROM opportunities WHERE id=?').get(id).asset_cost / 30);
  assert.equal(opportunityCash(db, id) - before, per + 20_00);
  assert.ok((await api(A, 'POST', `/api/opportunities/${id}/deaths`, { heads: 1, cause: 'تسمم معوي', vet_name: 'د. اختبار', salvage: 20_00, idem: 'death-t1' })).data.duplicate);
  assert.equal(opportunityCash(db, id) - before, per + 20_00);
  const holder = db.prepare("SELECT user_id u FROM reservations WHERE opportunity_id=? AND status='confirmed' LIMIT 1").get(id).u;
  assert.ok(JSON.stringify((await api(await login(holder), 'GET', '/api/notifications')).data).includes('نفوق في'));
});

test('التأمين: مطالبة معلّقة لا تدخل الصافي حتى يُسجَّل استلامها', async () => {
  db.prepare("UPDATE opp_fatten SET excess_cover='insurance', insurer='شركة اختبار' WHERE opportunity_id=?").run(id);
  const A = await login(role('admin')), before = opportunityCash(db, id);
  const r = await api(A, 'POST', `/api/opportunities/${id}/deaths`, { heads: 1, cause: 'كسر', vet_name: 'د. اختبار', idem: 'death-t2' }); assert.ok(r.ok, JSON.stringify(r));
  assert.equal(opportunityCash(db, id), before);
  const c = db.prepare("SELECT * FROM opp_credits WHERE opportunity_id=? AND source='insurance'").get(id); assert.equal(c.status, 'pending');
  const acc = await login(role('accountant'));
  assert.ok((await api(acc, 'POST', `/api/opp-credits/${c.id}/receive`, { amount: 150_00 })).ok);
  assert.equal(opportunityCash(db, id) - before, 150_00);
  assert.equal((await api(acc, 'POST', `/api/opp-credits/${c.id}/receive`, { amount: 150_00 })).status, 400);
});

test('العلف بتكلفة يُقيَّد مصروفًا، والتعويض يظهر سطرًا في إيصال التوزيع', async () => {
  const acc = await login(role('accountant'));
  assert.ok((await api(acc, 'POST', `/api/opportunities/${id}/feed`, { kg: 100, cost: 32_00, idem: 'feed-t1' })).ok);
  assert.ok(db.prepare("SELECT 1 FROM expenses WHERE opportunity_id=? AND label LIKE 'علف تسمين: 100 كغ%'").get(id));
  const [ops, buyer] = await Promise.all([login(11), login(21)]);
  T.now += 60_000;
  const a = (await api(ops, 'POST', `/api/opportunities/${id}/list`, { price_basis: 'lot', start_price: 5_200_00, min_increment: 50_00, duration_ms: 86_400_000 })).data.id;
  await api(ops, 'POST', `/api/auctions/${a}/approve`);
  assert.ok((await api(buyer, 'POST', `/api/auctions/${a}/bid`, { amount: 5_300_00, idem: 'ft-bid-0001' })).ok);
  T.now += 86_400_000 + 1000; await api(null, 'GET', `/api/auctions/${a}`);
  const o = db.prepare('SELECT * FROM orders WHERE auction_id=?').get(a), b2 = await login(21);
  assert.ok((await api(b2, 'POST', `/api/orders/${o.id}/pay`)).ok);
  const wh = await login(10); await api(wh, 'POST', `/api/orders/${o.id}/arrived`);
  o.handover_code = db.prepare('SELECT handover_code FROM orders WHERE id=?').get(o.id).handover_code;
  const dv = await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, vet_cert_no: 'VT-9', vet_name: 'د. اختبار', vet_date: new Date(T.now).toISOString().slice(0, 10) });
  assert.ok(dv.ok, JSON.stringify(dv));
  await fetch(`${base}/api/handovers/${dv.data.handover_id}/file?tag=vet`, { method: 'POST', headers: { cookie: wh, 'Content-Type': 'application/pdf' }, body: Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1') });
  T.now += 25 * 3600_000; await api(null, 'GET', '/api/bulletin');
  oppDocs(db, id, T.now); const dist = await api(await login(role('accountant')), 'POST', `/api/opportunities/${id}/distribute`); assert.ok(dist.ok, JSON.stringify(dist));
  const rc = db.prepare("SELECT lines, total FROM share_receipts WHERE kind='payout' AND opportunity_id=? LIMIT 1").get(id), lines = JSON.parse(rc.lines);
  assert.ok(lines.some((l) => l.label.includes('تعويض المشغّل'))); assert.ok(lines.some((l) => l.label.includes('ذبيحة')));
  assert.equal(lines.filter((l) => !l.info).reduce((t, l) => t + l.amount, 0), rc.total);
});
