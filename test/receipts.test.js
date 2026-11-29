// مثل Stake: مراجعة قبل التأكيد، إيصال بكل سطر، كشف شهري، وإشعار بكل مصروف
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { oppDocs } from './docs-helper.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now); db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('contract_required','0')").run(); // عقد المشاركة له اختباره الخاص
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];

// الاستلام برمز المشتري ثم مرور مهلة الاعتراض (عبر الخادم)
const handOver = async (orderId) => {
  const wh = await login(10), o = db.prepare('SELECT o.*, a.category FROM orders o JOIN auctions a ON a.id=o.auction_id WHERE o.id=?').get(orderId);
  if (o.category === 'livestock' && !o.arrived_at) await api(wh, 'POST', `/api/orders/${orderId}/arrived`);
  const r = await api(wh, 'POST', `/api/orders/${orderId}/deliver`, { code: o.handover_code, vet_cert_no: 'VT-9', vet_name: 'د. اختبار', vet_date: new Date(T.now).toISOString().slice(0, 10) });
  if (r.ok && o.category === 'livestock') await fetch(`${base}/api/handovers/${r.data.handover_id}/file?tag=vet`, { method: 'POST', headers: { cookie: wh, 'Content-Type': 'application/pdf' }, body: Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1') });
  if (!r.ok) throw new Error(JSON.stringify(r));
  T.now += 25 * 3600_000; await api(null, 'GET', '/api/bulletin');
};
const oppId = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code).id;

test('① المراجعة قبل التأكيد: ما يُخصم الآن، وللأصل وللاحتياط، والرسوم لاحقًا، والرصيد بعده', async () => {
  const u = await login(26), id = oppId('SH-2611-03');
  const r = (await api(u, 'POST', `/api/opportunities/${id}/reserve`, { shares: 4, idem: 'rev-0001' })).data;
  const v = (await api(u, 'GET', `/api/reservations/${r.id}/review`)).data;
  const o = db.prepare('SELECT * FROM opportunities WHERE id=?').get(id);
  assert.equal(v.cost, 4 * o.share_price);
  assert.equal(v.to_asset + v.to_reserve, v.cost);
  assert.equal(v.to_asset, Math.round((o.asset_cost * 4) / o.shares_total));
  assert.equal(v.balance_after, v.balance - v.cost);
  assert.equal(v.est_expenses, Math.round((o.est_expenses * 4) / o.shares_total));
  assert.equal((await api(await login(25), 'GET', `/api/reservations/${r.id}/review`)).status, 404);   // حجز غيره
  // ② التأكيد يُصدر إيصالًا بسطوره ويصل إشعار
  const c = (await api(u, 'POST', `/api/reservations/${r.id}/confirm`)).data;
  assert.ok(c.receipt_id);
  const rc = (await api(u, 'GET', `/api/share-receipts/${c.receipt_id}`)).data;
  assert.equal(rc.kind, 'join'); assert.equal(rc.total, v.cost);
  assert.equal(rc.lines.filter((l) => !l.info).reduce((t, l) => t + l.amount, 0), v.cost);
  assert.equal((await api(await login(25), 'GET', `/api/share-receipts/${c.receipt_id}`)).status, 404);
  assert.ok(JSON.stringify((await api(u, 'GET', '/api/notifications')).data).includes(`#/print/share/${c.receipt_id}`));
});

test('④ مصروف جديد: يصل كل مشارك إشعار بالمبلغ ونصيب حصصه', async () => {
  const acc = await login(13), id = oppId('CR-2611-05');
  T.now += 60_000;
  assert.ok((await api(acc, 'POST', `/api/opportunities/${id}/expenses`, { label: 'تعقيم المستودع', amount: 50_00, idem: 'cr-e9' })).ok);
  const n = JSON.stringify((await api(await login(25), 'GET', '/api/notifications')).data);   // ليلى: 20 من 50 حصة
  assert.ok(n.includes('مصروف جديد على دفعة ذرة صفراء'), n.slice(0, 300));
  assert.ok(n.includes('تعقيم المستودع') && n.includes('(20 من 50)') && n.includes('20 $'));      // 50 × 20/50 = 20 $
});

test('② و③ التوزيع: إيصال بنصيبه من البيع والمصاريف والرسوم يساوي ما وُزّع، وكشف الشهر يجمعها', async () => {
  const [ops, acc, buyer] = await Promise.all([login(11), login(13), login(21)]);
  const id = oppId('GN-2611-06');
  T.now += 60_000;
  const a = (await api(ops, 'POST', `/api/opportunities/${id}/list`, { price_basis: 'lot', start_price: 5_200_00, min_increment: 50_00, duration_ms: 86_400_000 })).data.id;
  await api(ops, 'POST', `/api/auctions/${a}/approve`);
  const bd = await api(buyer, 'POST', `/api/auctions/${a}/bid`, { amount: 5_300_00, idem: 'st-bid-0001' }); assert.ok(bd.ok, JSON.stringify(bd));
  T.now += 86_400_000 + 1000;
  await api(null, 'GET', `/api/auctions/${a}`);                                             // الإغلاق عند الطلب
  const ord = db.prepare('SELECT id FROM orders WHERE auction_id=?').get(a).id;
  assert.ok((await api(buyer, 'POST', `/api/orders/${ord}/pay`)).ok);
  await handOver(ord);
  assert.ok(((oppDocs(db, id, T.now), await api(acc, 'POST', `/api/opportunities/${id}/distribute`))).ok);
  const samer = await login(23);
  const rec = db.prepare("SELECT id, total FROM share_receipts WHERE kind='payout' AND opportunity_id=? AND user_id=23").get(id);
  const rc = (await api(samer, 'GET', `/api/share-receipts/${rec.id}`)).data;
  assert.equal(rc.lines.filter((l) => !l.info).reduce((t, l) => t + l.amount, 0), rc.total);
  assert.equal(rc.total, db.prepare('SELECT payout FROM distributions WHERE opportunity_id=? AND user_id=23').get(id).payout);
  assert.ok(rc.lines.some((l) => l.label.includes('علف تسمين')) && rc.lines.some((l) => l.label.includes('رسوم المنصة')));
  const t = new Date(T.now + 3 * 3600_000), month = `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
  const st = (await api(samer, 'GET', `/api/statement?month=${month}`)).data;
  assert.ok(st.rows.some((r) => r.kind === 'payout' && r.amount === rc.total));
  // رسوم الاشتراك قد تقع في الشهر السابق إن اجتاز الاختبار حدّ الشهر
  const p = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)), prev = `${p.getUTCFullYear()}-${String(p.getUTCMonth() + 1).padStart(2, '0')}`;
  const st0 = (await api(samer, 'GET', `/api/statement?month=${prev}`)).data;
  assert.ok(st.rows.some((r) => r.kind === 'fee') || st0.rows.some((r) => r.kind === 'fee'));
  assert.equal(st.totals.payouts, st.rows.filter((r) => r.kind === 'payout').reduce((t2, r) => t2 + r.amount, 0));
  assert.equal((await api(null, 'GET', '/api/statement')).status, 401);
});
