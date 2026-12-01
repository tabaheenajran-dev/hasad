// إيصال المستودع والمختبر والميزان
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as WR from '../server/warehouse.js';

const DAY = 86_400_000, T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)');
  ins.run(1, 'أمانات', 'system'); ins.run(2, 'إيرادات', 'system'); ins.run(10, 'مدير', 'admin'); ins.run(11, 'محاسب', 'accountant'); ins.run(12, 'مستودع', 'warehouse');
  ins.run(13, 'مزارع', 'user'); ins.run(14, 'تاجر', 'user');
  db.prepare("INSERT INTO feed_centers (id,name,location,active,created_at) VALUES (1,'مركز منبج','منبج',1,?)").run(T0);
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  d.topUpDemo(db, 13, 'USD', 500_00, 'a', T0); d.topUpDemo(db, 14, 'USD', 20_000_00, 'b', T0); d.topUpDemo(db, 2, 'USD', 50_000_00, 'r', T0);
  return { db, admin: u(10), acc: u(11), wh: u(12), farmer: u(13), trader: u(14) };
}

test('الفحص ثم الإيصال ثم البيع: الدرجة من المختبر، وتنتقل الملكية، والبائع يدفع النسبة وأجرة التخزين', () => {
  const s = setup();
  WR.setSettings(s.db, s.acc, { wr_fee_ton_month_USD: 3_00, wr_trade_bps: 100, lab_fee_USD: 5_00 }, T0);
  code(() => WR.addLabTest(s.db, s.farmer, { center_id: 1, customer_id: 13, commodity: 'wheat' }, T0), 'FORBIDDEN');
  const lab = WR.addLabTest(s.db, s.wh, { center_id: 1, customer_id: 13, commodity: 'wheat', moisture: 11.5, impurities: 1.2, hectoliter: 78.4, grade: 'درجة أولى', pay: 'wallet' }, T0);
  assert.equal(lab.moisture, 1150); assert.equal(lab.fee, 5_00); assert.equal(d.balance(s.db, 13, 'USD'), 495_00);
  const r = WR.issueReceipt(s.db, s.wh, { center_id: 1, owner_id: 13, commodity: 'wheat', qty_kg: 20_000, lab_code: lab.code }, T0);
  assert.equal(r.grade, 'درجة أولى'); assert.equal(r.status, 'stored');
  assert.equal(WR.verify(s.db, r.code).qty_kg, 20_000);
  code(() => WR.listForSale(s.db, s.trader, r.id, { price: 6_000_00, currency: 'USD' }, T0), 'FORBIDDEN');
  WR.listForSale(s.db, s.farmer, r.id, { price: 6_000_00, currency: 'USD' }, T0);
  assert.equal(WR.market(s.db, null, T0).length, 1);
  const at = T0 + 30 * DAY; // شهر: 20 طنًا × 3$ = 60$
  assert.equal(WR.getReceipt(s.db, s.farmer, r.id, at).storage_due.USD, 60_00);
  const sold = WR.buy(s.db, s.trader, r.id, at);
  assert.equal(sold.owner_id, 14); assert.equal(sold.status, 'stored');
  assert.equal(d.balance(s.db, 13, 'USD'), 495_00 + 6_000_00 - 60_00 - 60_00); // 1% نسبة + 60 تخزين
  code(() => WR.listForSale(s.db, s.farmer, r.id, { price: 1, currency: 'USD' }, at), 'FORBIDDEN');
  // السحب: المالك الجديد يدفع التخزين من بعد شرائه
  WR.withdraw(s.db, s.wh, r.id, 'USD', at + 15 * DAY);
  assert.equal(d.balance(s.db, 14, 'USD'), 20_000_00 - 6_000_00 - 30_00);
  assert.equal(WR.getReceipt(s.db, s.trader, r.id, at).status, 'withdrawn');
});

test('الرهن: غير مفعّل بلا نسبة، ثم طلب وموافقة وصرف، ولا بيع ولا سحب وهو مرهون، ثم السداد', () => {
  const s = setup();
  const r = WR.issueReceipt(s.db, s.wh, { center_id: 1, owner_id: 13, commodity: 'barley', qty_kg: 10_000 }, T0);
  code(() => WR.requestPledge(s.db, s.farmer, r.id, { amount: 1_000_00, currency: 'USD' }, T0), 'UNAVAILABLE');
  WR.setSettings(s.db, s.admin, { wr_pledge_max_bps: 5000 }, T0);
  const p = WR.requestPledge(s.db, s.farmer, r.id, { amount: 1_000_00, currency: 'USD' }, T0);
  code(() => WR.decidePledge(s.db, s.wh, p.id, { approve: true }, T0), 'FORBIDDEN');
  WR.decidePledge(s.db, s.acc, p.id, { approve: true, amount: 800_00 }, T0);
  assert.equal(d.balance(s.db, 13, 'USD'), 1_300_00);
  code(() => WR.listForSale(s.db, s.farmer, r.id, { price: 1_00, currency: 'USD' }, T0), 'BAD_STATE');
  code(() => WR.withdraw(s.db, s.wh, r.id, 'USD', T0), 'BAD_STATE');
  WR.repayPledge(s.db, s.farmer, p.id, T0);
  assert.equal(WR.getReceipt(s.db, s.farmer, r.id, T0).status, 'stored'); assert.equal(d.balance(s.db, 13, 'USD'), 500_00);
});

test('الميزان والإلغاء: وصل بالصافي، والمدير يلغي ويعدّل والتحقق يُظهر الإلغاء', () => {
  const s = setup();
  code(() => WR.addScaleTicket(s.db, s.wh, { center_id: 1, customer_name: 'سائق', gross_kg: 100, tare_kg: 200 }, T0), 'INVALID');
  const t = WR.addScaleTicket(s.db, s.wh, { center_id: 1, customer_name: 'أبو محمد', plate: 'حلب 12345', load: 'شعير', gross_kg: 24_500, tare_kg: 9_300 }, T0);
  assert.equal(t.net_kg, 15_200); assert.equal(t.fee, 0); // لا أجرة ما لم تحددها الإدارة
  code(() => WR.voidDoc(s.db, s.wh, 'scale', t.id, T0), 'FORBIDDEN');
  WR.voidDoc(s.db, s.admin, 'scale', t.id, T0);
  assert.equal(WR.verify(s.db, t.code).void, true);
  const r = WR.issueReceipt(s.db, s.wh, { center_id: 1, owner_id: 13, commodity: 'wheat', qty_kg: 1_000 }, T0);
  code(() => WR.editReceipt(s.db, { ...s.wh, role: 'ops' }, r.id, { qty_kg: 900 }, T0), 'FORBIDDEN');
  assert.equal(WR.editReceipt(s.db, s.admin, r.id, { qty_kg: 900, grade: 'ثانية' }, T0).qty_kg, 900);
  assert.equal(WR.cancelReceipt(s.db, s.admin, r.id, 'خطأ في الإدخال', T0).status, 'cancelled');
  code(() => WR.verify(s.db, 'LAB-000000'), 'NOT_FOUND');
});
