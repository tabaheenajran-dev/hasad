import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import { insertDocs, oppDocs } from './docs-helper.js';

const H = 3600 * 1000;
const T0 = 1_800_000_000_000;

function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)');
  ins.run(1, 'أمانات', 'system'); ins.run(2, 'إيرادات', 'system');
  ins.run(10, 'مدير', 'admin'); ins.run(11, 'مشارك أ', 'user'); ins.run(12, 'مشارك ب', 'user');
  ins.run(13, 'مشترٍ', 'user'); ins.run(14, 'بائع', 'user'); ins.run(15, 'مشارك ج', 'user');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  for (const id of [11, 12, 13, 15]) d.topUpDemo(db, id, 'USD', 10_000_00, 'seed', T0);
  return { db, admin: u(10), a: u(11), b: u(12), c: u(15), buyer: u(13), seller: u(14) };
}
const oppData = (over = {}) => ({
  asset_code: 'SH-0001', kind: 'grain', title: 'دفعة شعير', quantity_milli: 10_000, unit: 'طن', currency: 'USD',
  asset_cost: 2_000_00, est_expenses: 100_00, shares_total: 10, share_price: 210_00, fee_bps: 200,
  funding_deadline: T0 + 48 * H, ...over,
});
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
const key = (s) => `k-${s}-0000000`;
// السداد ثم الاستلام برمز المشتري ثم مرور مهلة الاعتراض: يصل الثمن للبائع
function settle(s, orderId, at, payer = s.buyer) {
  d.payOrder(s.db, payer, orderId, at);
  const o = s.db.prepare('SELECT o.*, a.category FROM orders o JOIN auctions a ON a.id=o.auction_id WHERE o.id=?').get(orderId);
  if (o.category === 'livestock' && !o.arrived_at) d.recordArrival(s.db, s.admin, orderId, at);
  d.markDelivered(s.db, s.admin, orderId, at, { code: o.handover_code, vet_cert_no: 'VT-1', vet_name: 'د. اختبار', vet_date: new Date(at).toISOString().slice(0, 10) });
  s.db.prepare("INSERT INTO order_files (ref_type,ref_id,kind,mime,size,file,created_at,tag) SELECT 'handover', id, 'pdf', 'application/pdf', 10, 'f-' || id, ?, 'vet' FROM order_handovers WHERE order_id=? AND vet_cert_no IS NOT NULL").run(at, orderId);
  d.releaseDue(s.db, at + 25 * H);
}

function fundedOpp(s, over) {
  const id = d.createOpportunity(s.db, s.admin, oppData(over), T0);
  d.publishOpportunity(s.db, s.admin, id, T0);
  const r1 = d.reserveShares(s.db, s.a, id, 7, key('a'), T0);
  const r2 = d.reserveShares(s.db, s.b, id, 3, key('b'), T0);
  d.confirmReservation(s.db, s.a, r1.id, T0);
  d.confirmReservation(s.db, s.b, r2.id, T0);
  return id;
}
function sellViaAuction(s, id, bidAmount, reserve = null) {
  d.purchaseAsset(s.db, s.admin, id, { weight_gross_kg: 14_000, weight_tare_kg: 4_000, inspection: 'رطوبة 11%' }, T0 + H);
  d.startHolding(s.db, s.admin, id, null, T0 + H);
  const auc = d.listOpportunityForSale(s.db, s.admin, id, { price_basis: 'lot', start_price: 1_000_00, min_increment: 10_00, duration_ms: 2 * H, reserve_price: reserve }, T0 + 2 * H);
  if (bidAmount) d.placeBid(s.db, s.buyer, auc, bidAmount, key('bid'), T0 + 3 * H);
  d.closeAuction(s.db, auc, T0 + 4 * H);
  return auc;
}

test('الدورة الكاملة: تمويل ← شراء ← مزاد ← مصاريف ← توزيع بربح', () => {
  const s = setup();
  const id = fundedOpp(s);
  assert.equal(d.viewOpportunity(s.db, id, T0).status, 'funded');
  assert.equal(d.balance(s.db, 1, 'USD'), 2_100_00);
  const auc = sellViaAuction(s, id, 2_500_00);
  const order = d.viewAuction(s.db, auc, s.buyer).order;
  assert.equal(order.status, 'awaiting_payment');
  settle(s, order.id, T0 + 5 * H);
  assert.equal(d.viewOpportunity(s.db, id, T0).status, 'sold');
  d.addExpense(s.db, s.admin, id, 'نقل وتخزين', 80_00, key('e1'), T0 + 5 * H);
  const out = (oppDocs(s.db, id, T0), d.distribute(s.db, s.admin, id, T0 + 6 * H));
  // 2100 جُمع − 2000 أصل − 80 مصاريف − 50 رسوم (2%) + 2500 بيع = 2470
  assert.equal(out.pool, 2_470_00);
  const p = d.portfolio(s.db, 11, T0 + 6 * H)[0];
  assert.equal(p.payout, 1_729_00); assert.equal(p.profit, 1_729_00 - 1_470_00);
  assert.equal(d.portfolio(s.db, 12, T0 + 6 * H)[0].payout, 741_00);
  assert.equal(d.balance(s.db, 1, 'USD'), 0, 'حساب الأمانات يعود صفرًا');
  assert.equal(d.balance(s.db, 2, 'USD'), 50_00, 'الرسوم سُجّلت مرة واحدة');
});

test('البيع بخسارة: المشارك يتحمل الخسارة بنسبة ملكيته', () => {
  const s = setup();
  const id = fundedOpp(s);
  const auc = sellViaAuction(s, id, 1_500_00);
  settle(s, d.viewAuction(s.db, auc, s.buyer).order.id, T0 + 5 * H);
  const out = (oppDocs(s.db, id, T0), d.distribute(s.db, s.admin, id, T0 + 6 * H));
  assert.equal(out.pool, 2_100_00 - 2_000_00 - 30_00 + 1_500_00); // 1570
  const p = d.portfolio(s.db, 11, T0 + 6 * H)[0];
  assert.ok(p.profit < 0); assert.equal(p.payout, 1_099_00);
  assert.equal(d.balance(s.db, 1, 'USD'), 0);
});

test('التوزيع لا يضيّع أي قرش عند الكسور (الباقي الأكبر)', () => {
  const s = setup();
  const id = d.createOpportunity(s.db, s.admin, oppData({ shares_total: 3, share_price: 700_00, fee_bps: 0 }), T0);
  d.publishOpportunity(s.db, s.admin, id, T0);
  for (const [u, k] of [[s.a, 'a'], [s.b, 'b'], [s.c, 'c']]) d.confirmReservation(s.db, u, d.reserveShares(s.db, u, id, 1, key(k), T0).id, T0);
  const auc = sellViaAuction(s, id, 2_000_01);
  settle(s, d.viewAuction(s.db, auc, s.buyer).order.id, T0 + 5 * H);
  const out = (oppDocs(s.db, id, T0), d.distribute(s.db, s.admin, id, T0 + 6 * H));
  assert.equal(out.rows.reduce((t, r) => t + r.payout, 0), out.pool);
  assert.equal(d.balance(s.db, 1, 'USD'), 0);
});

test('آخر حصة: حجز واحد ينجح والآخر يُرفض، وتعود الحصة بعد انتهاء المهلة', () => {
  const s = setup();
  const id = d.createOpportunity(s.db, s.admin, oppData(), T0);
  d.publishOpportunity(s.db, s.admin, id, T0);
  d.reserveShares(s.db, s.a, id, 9, key('a'), T0);
  const last = d.reserveShares(s.db, s.b, id, 1, key('b'), T0);
  code(() => d.reserveShares(s.db, s.c, id, 1, key('c'), T0), 'SOLD_OUT');
  assert.equal(d.availableShares(s.db, id, T0), 0);
  // انتهت مهلة الحجز المؤقت دون تأكيد
  code(() => d.confirmReservation(s.db, s.b, last.id, T0 + d.HOLD_MS + 1), 'HOLD_EXPIRED');
  assert.equal(d.availableShares(s.db, id, T0 + d.HOLD_MS + 1), 10);
  assert.ok(d.reserveShares(s.db, s.c, id, 1, key('c2'), T0 + d.HOLD_MS + 1).id);
});

test('تكرار الحجز والتأكيد لا يخصم مرتين', () => {
  const s = setup();
  const id = d.createOpportunity(s.db, s.admin, oppData(), T0);
  d.publishOpportunity(s.db, s.admin, id, T0);
  const r1 = d.reserveShares(s.db, s.a, id, 2, key('same'), T0);
  const r2 = d.reserveShares(s.db, s.a, id, 2, key('same'), T0);
  assert.equal(r1.id, r2.id);
  d.confirmReservation(s.db, s.a, r1.id, T0);
  assert.equal(d.confirmReservation(s.db, s.a, r1.id, T0).duplicate, true);
  assert.equal(d.balance(s.db, 11, 'USD'), 10_000_00 - 420_00);
});

test('فشل الدفع عند التأكيد: لا خصم، والحجز يبقى حتى المهلة', () => {
  const s = setup();
  const id = d.createOpportunity(s.db, s.admin, oppData(), T0);
  d.publishOpportunity(s.db, s.admin, id, T0);
  const r = d.reserveShares(s.db, s.seller, id, 1, key('poor'), T0); // رصيده صفر
  code(() => d.confirmReservation(s.db, s.seller, r.id, T0), 'INSUFFICIENT_FUNDS');
  assert.equal(d.balance(s.db, 1, 'USD'), 0);
  assert.equal(d.portfolio(s.db, 14, T0)[0].state, 'held');
});

test('عدم اكتمال التمويل: تُعاد المبالغ كاملة', () => {
  const s = setup();
  const id = d.createOpportunity(s.db, s.admin, oppData(), T0);
  d.publishOpportunity(s.db, s.admin, id, T0);
  d.confirmReservation(s.db, s.a, d.reserveShares(s.db, s.a, id, 4, key('a'), T0).id, T0);
  code(() => d.reserveShares(s.db, s.b, id, 1, key('late'), T0 + 49 * H), 'FUNDING_CLOSED');
  d.cancelUnfundedPastDeadline(s.db, T0 + 49 * H);
  assert.equal(d.viewOpportunity(s.db, id, T0 + 49 * H).status, 'cancelled');
  assert.equal(d.balance(s.db, 11, 'USD'), 10_000_00);
  assert.equal(d.balance(s.db, 1, 'USD'), 0);
});

function openAuction(s, over = {}) {
  const id = d.createAuction(s.db, s.seller, {
    title: 'شعير علفي', category: 'grain', quantity_milli: 5_000, unit: 'طن', price_basis: 'ton', currency: 'USD',
    start_price: 200_00, min_increment: 5_00, duration_ms: 2 * H, ...over,
  }, T0);
  insertDocs(s.db, id, T0);
  d.approveAuction(s.db, s.admin, id, T0);
  return id;
}

test('تساوي عرضين: الأسبق في ترتيب الخادم يبقى، والمساوي يُرفض', () => {
  const s = setup();
  const id = openAuction(s);
  d.placeBid(s.db, s.a, id, 210_00, key('a'), T0 + 1);
  code(() => d.placeBid(s.db, s.b, id, 210_00, key('b'), T0 + 1), 'BID_TOO_LOW'); // نفس اللحظة ونفس المبلغ
  code(() => d.placeBid(s.db, s.b, id, 214_00, key('b2'), T0 + 2), 'BID_TOO_LOW'); // أقل من الزيادة المطلوبة
  const v = d.viewAuction(s.db, id, s.a);
  assert.equal(v.top_amount, 210_00); assert.equal(v.next_minimum, 215_00);
  assert.equal(v.bids[0].total, 1_050_00, 'إجمالي الالتزام = السعر × الكمية');
});

test('المزايدة بعد الإغلاق مرفوضة، حتى قبل تشغيل الإغلاق', () => {
  const s = setup();
  const id = openAuction(s);
  d.placeBid(s.db, s.a, id, 200_00, key('a'), T0 + H);
  code(() => d.placeBid(s.db, s.b, id, 300_00, key('late'), T0 + 2 * H), 'AUCTION_CLOSED'); // عند لحظة الانتهاء تمامًا
  d.closeAuction(s.db, id, T0 + 2 * H);
  code(() => d.placeBid(s.db, s.b, id, 300_00, key('late2'), T0 + 3 * H), 'AUCTION_CLOSED');
  assert.equal(d.viewAuction(s.db, id, s.a).status, 'sold');
});

test('البائع لا يزايد على عرضه، والعرض لا يُسجَّل مرتين', () => {
  const s = setup();
  const id = openAuction(s);
  code(() => d.placeBid(s.db, s.seller, id, 250_00, key('self'), T0 + 1), 'SELLER_CANNOT_BID');
  const b1 = d.placeBid(s.db, s.a, id, 200_00, key('dup'), T0 + 1);
  const b2 = d.placeBid(s.db, s.a, id, 200_00, key('dup'), T0 + 2);
  assert.equal(b2.duplicate, true); assert.equal(b1.bid.id, b2.bid.id);
  assert.equal(d.viewAuction(s.db, id, s.a).bid_count, 1);
});

test('عدم بلوغ الحد الأدنى: يُغلق دون بيع ويمكن إعادة الطرح', () => {
  const s = setup();
  const id = openAuction(s, { reserve_price: 260_00 });
  d.placeBid(s.db, s.a, id, 250_00, key('a'), T0 + 1);
  assert.equal(d.closeAuction(s.db, id, T0 + 2 * H).status, 'unsold');
  assert.equal(d.viewAuction(s.db, id, s.a).order, null);
  assert.equal(d.viewAuction(s.db, id, s.a).reserve_price, undefined, 'الحد الأدنى لا يظهر للمزايد');
  const again = d.relistAuction(s.db, s.seller, id, { duration_ms: 6 * H }, T0 + 3 * H);
  assert.equal(d.viewAuction(s.db, again, s.seller).relisted_from, id);
  // مزاد بلا عروض
  const empty = openAuction(s);
  assert.equal(d.closeAuction(s.db, empty, T0 + 2 * H).status, 'unsold');
});

test('فشل سداد المزاد ثم تكراره: خصم واحد فقط', () => {
  const s = setup();
  const id = openAuction(s, { quantity_milli: 100_000 }); // 100 طن × 200 = 20,000 > الرصيد
  d.placeBid(s.db, s.a, id, 200_00, key('a'), T0 + 1);
  d.closeAuction(s.db, id, T0 + 2 * H);
  const order = d.viewAuction(s.db, id, s.a).order;
  code(() => d.payOrder(s.db, s.a, order.id, T0 + 3 * H), 'INSUFFICIENT_FUNDS');
  assert.equal(d.viewAuction(s.db, id, s.a).order.status, 'awaiting_payment');
  assert.equal(d.balance(s.db, 11, 'USD'), 10_000_00);
  d.topUpDemo(s.db, 11, 'USD', 15_000_00, 'more', T0 + 3 * H);
  d.payOrder(s.db, s.a, order.id, T0 + 3 * H);
  assert.equal(d.payOrder(s.db, s.a, order.id, T0 + 3 * H).duplicate, true);
  assert.equal(d.balance(s.db, 11, 'USD'), 5_000_00);
  assert.equal(d.balance(s.db, 14, 'USD'), 0, 'الثمن محجوز حتى الاستلام');
  const o = s.db.prepare('SELECT * FROM orders WHERE id=?').get(order.id);
  d.markDelivered(s.db, s.admin, order.id, T0 + 4 * H, { code: o.handover_code });
  d.releaseDue(s.db, T0 + 4 * H + 23 * H);
  assert.equal(d.balance(s.db, 14, 'USD'), 0, 'قبل انتهاء مهلة الاعتراض');
  d.releaseDue(s.db, T0 + 4 * H + 24 * H);
  assert.equal(d.balance(s.db, 14, 'USD'), 20_000_00);
});

test('الدفعة لا تُخصَّص لصفقتين نشطتين', () => {
  const s = setup();
  const id = fundedOpp(s);
  d.purchaseAsset(s.db, s.admin, id, {}, T0 + H);
  d.startHolding(s.db, s.admin, id, null, T0 + H);
  const p = { price_basis: 'lot', start_price: 1_000_00, min_increment: 10_00, duration_ms: 2 * H };
  const auc = d.listOpportunityForSale(s.db, s.admin, id, p, T0 + 2 * H);
  code(() => d.listOpportunityForSale(s.db, s.admin, id, p, T0 + 2 * H), 'BAD_STATE');
  // حتى الإدراج المباشر يمنعه الفهرس الفريد في قاعدة البيانات
  const a = s.db.prepare('SELECT * FROM auctions WHERE id=?').get(auc);
  assert.throws(() => s.db.prepare(`INSERT INTO auctions (seller_id,asset_id,title,category,quantity_milli,unit,price_basis,currency,start_price,min_increment,ends_at,status,created_at)
    VALUES (1,?, 'x','grain',1,'طن','lot','USD',1,1,1,'open',1)`).run(a.asset_id), /UNIQUE/);
  // لم يُبع: يعود الأصل إلى التخزين ثم يُعاد طرحه
  d.closeAuction(s.db, auc, T0 + 4 * H);
  assert.equal(d.viewOpportunity(s.db, id, T0).status, 'holding');
  assert.ok(d.listOpportunityForSale(s.db, s.admin, id, p, T0 + 5 * H));
});

test('الصلاحيات على الخادم والمصاريف لا تتكرر', () => {
  const s = setup();
  code(() => d.createOpportunity(s.db, s.a, oppData(), T0), 'FORBIDDEN');
  code(() => d.createOpportunity(s.db, null, oppData(), T0), 'UNAUTHENTICATED');
  const id = fundedOpp(s);
  code(() => d.purchaseAsset(s.db, s.a, id, {}, T0), 'FORBIDDEN');
  code(() => (oppDocs(s.db, id, T0), d.distribute(s.db, s.admin, id, T0)), 'BAD_STATE');
  d.purchaseAsset(s.db, s.admin, id, {}, T0 + H);
  d.addExpense(s.db, s.admin, id, 'نقل', 60_00, key('e1'), T0 + H);
  assert.equal(d.addExpense(s.db, s.admin, id, 'نقل', 60_00, key('e1'), T0 + H).duplicate, true);
  code(() => d.addExpense(s.db, s.a, id, 'تخزين', 50_00, key('e2'), T0 + H), 'FORBIDDEN');
  assert.equal(d.viewOpportunity(s.db, id, T0).cash, 40_00);
  assert.ok(s.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='expense.add'").get().n === 1);
});

test('اختبار القبول: قطيع ٧٬٢٠٠ على ٨٠ حصة، ٥ حصص = ٤٥٠ و٦٫٢٥٪، بيع ٦٬٧٠٠ ومصاريف ٣٠٠ ← مستحق ٤٠٠ وخسارة ٥٠', () => {
  const s = setup();
  d.topUpDemo(s.db, 12, 'USD', 10_000_00, 'more', T0);
  const id = d.createOpportunity(s.db, s.admin, oppData({ asset_code: 'GN-TEST', kind: 'sheep', unit: 'رأس', quantity_milli: 40_000,
    asset_cost: 7_200_00, est_expenses: 0, shares_total: 80, share_price: 90_00, fee_bps: 0 }), T0);
  d.publishOpportunity(s.db, s.admin, id, T0);
  d.confirmReservation(s.db, s.a, d.reserveShares(s.db, s.a, id, 5, key('a'), T0).id, T0);
  d.confirmReservation(s.db, s.b, d.reserveShares(s.db, s.b, id, 75, key('b'), T0).id, T0);
  let p = d.portfolio(s.db, 11, T0)[0];
  assert.equal(p.cost, 450_00); assert.equal((p.shares / p.shares_total) * 100, 6.25);
  d.purchaseAsset(s.db, s.admin, id, { inspection: '٤٠ رأسًا، متوسط الوزن ٤٥ كغ' }, T0 + H);
  d.startHolding(s.db, s.admin, id, null, T0 + H);
  d.addExpense(s.db, s.admin, id, 'علف ورعاية بيطرية', 300_00, key('feed'), T0 + H); // قبل البيع، يُخصم من الحصيلة
  const auc = d.listOpportunityForSale(s.db, s.admin, id, { price_basis: 'lot', start_price: 6_000_00, min_increment: 50_00, duration_ms: 2 * H }, T0 + 2 * H);
  d.placeBid(s.db, s.buyer, auc, 6_700_00, key('bid'), T0 + 3 * H);
  d.closeAuction(s.db, auc, T0 + 4 * H);
  settle(s, d.viewAuction(s.db, auc, s.buyer).order.id, T0 + 5 * H);
  p = d.portfolio(s.db, 11, T0 + 5 * H)[0];
  assert.equal(p.due, 400_00, 'المستحق بعد البيع');
  assert.equal(p.due - p.cost, -50_00, 'خسارة ٥٠');
  assert.equal(p.auctions[0].id, auc); assert.equal(p.actuals.expenses[0].amount, 300_00); // سجل البيع والمصاريف من نفس الشاشة
  (oppDocs(s.db, id, T0), d.distribute(s.db, s.admin, id, T0 + 6 * H));
  p = d.portfolio(s.db, 11, T0 + 6 * H)[0];
  assert.equal(p.payout, 400_00); assert.equal(p.profit, -50_00);
  assert.equal(d.balance(s.db, 11, 'USD'), 10_000_00 - 50_00);
  assert.equal(d.balance(s.db, 1, 'USD'), 0);
});

test('مصاريف تتجاوز الحصيلة: التوزيع صفر، والأمانات لا تصير سالبة، والعجز يُسجَّل', () => {
  const s = setup();
  const id = fundedOpp(s);
  const auc = sellViaAuction(s, id, 1_000_00);
  d.addExpense(s.db, s.admin, id, 'نفوق وعلاج', 1_500_00, key('big'), T0 + 4 * H);
  settle(s, d.viewAuction(s.db, auc, s.buyer).order.id, T0 + 5 * H);
  const out = (oppDocs(s.db, id, T0), d.distribute(s.db, s.admin, id, T0 + 6 * H));
  assert.equal(out.pool, 0);
  assert.equal(d.balance(s.db, 1, 'USD'), 0);
  const log = s.db.prepare("SELECT detail FROM audit_log WHERE action='opportunity.distribute'").get();
  assert.equal(JSON.parse(log.detail).shortfall, 1_500_00 - (2_100_00 - 2_000_00 - 20_00 + 1_000_00));
});

test('وثائق الأصل قبل التوزيع: لا توزيع بلا شهادة ميزان مرفوعة، وللمواشي شهادة بيطرية أيضًا', () => {
  const s = setup();
  const id = fundedOpp(s);
  const auc = sellViaAuction(s, id, 2_500_00);
  settle(s, d.viewAuction(s.db, auc, s.buyer).order.id, T0 + 5 * H);
  code(() => d.distribute(s.db, s.admin, id, T0 + 6 * H), 'DOCS_REQUIRED');
  // تحديث «وزن» بلا ملف لا يكفي
  s.db.prepare("INSERT INTO asset_proofs (opportunity_id,kind,title,created_at) VALUES (?, 'weigh', 'وزن بلا وصل', ?)").run(id, T0);
  code(() => d.distribute(s.db, s.admin, id, T0 + 6 * H), 'DOCS_REQUIRED');
  oppDocs(s.db, id, T0);
  assert.ok(d.distribute(s.db, s.admin, id, T0 + 6 * H).pool > 0);
});

test('اعتماد العرض: المواشي بشهادة بيطرية، والحبوب بالطن بشهادة ميزان', () => {
  const s = setup();
  const g = d.createAuction(s.db, s.seller, { title: 'شعير', category: 'grain', quantity_milli: 5_000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 200_00, min_increment: 5_00, duration_ms: 2 * H }, T0);
  code(() => d.approveAuction(s.db, s.admin, g, T0), 'DOCS_REQUIRED');
  assert.deepEqual(d.requiredDocs(d.getAuction(s.db, g)), ['weigh']);
  insertDocs(s.db, g, T0);
  d.approveAuction(s.db, s.admin, g, T0);
  assert.equal(d.getAuction(s.db, g).status, 'open');
  // التاريخ والبيانات تُفحص قبل قبول الملف
  code(() => d.auctionDocSlot(s.db, s.seller, g, { kind: 'vet', cert_no: 'V1', issuer: 'د. س', date: '2020-01-01' }, T0), 'INVALID');
  code(() => d.auctionDocSlot(s.db, s.buyer, g, { kind: 'vet', cert_no: 'V1', issuer: 'د. س', date: new Date(T0).toISOString().slice(0, 10) }, T0), 'FORBIDDEN');
  code(() => d.auctionDocSlot(s.db, s.seller, g, { kind: 'weigh', cert_no: 'W1', issuer: 'ميزان', date: new Date(T0).toISOString().slice(0, 10) }, T0), 'INVALID', 'الوزن مطلوب');
});
