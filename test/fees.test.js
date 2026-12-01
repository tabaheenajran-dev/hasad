// جدول الرسوم: لا يغيّر شيئًا ما دام غير مفعّل، ويحسب رسم الرأس بالشريحة، والتربية، وسوق الحلال، والنسبة مع حديها، والتمييز
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as F from '../server/fees.js';
import { insertDocs } from './docs-helper.js';

const H = 3600 * 1000, T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);

function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role,account_type) VALUES (?,?,?,?)');
  ins.run(1, 'أمانات', 'system', null); ins.run(2, 'إيرادات', 'system', null);
  ins.run(10, 'مدير', 'admin', null); ins.run(11, 'محاسب', 'accountant', null); ins.run(12, 'تشغيل', 'ops', null);
  ins.run(13, 'مشترٍ', 'user', 'buyer'); ins.run(14, 'مربّي', 'user', 'breeder');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  d.topUpDemo(db, 13, 'USD', 100_000_00, 'seed-b', T0); d.topUpDemo(db, 14, 'USD', 1_000_00, 'seed-s', T0);
  d.setMarketCommission(db, u(10), 200, T0); // 2%: الوضع القائم
  return { db, admin: u(10), acc: u(11), ops: u(12), buyer: u(13), seller: u(14) };
}
let n = 0;
function sell(s, over = {}) {
  const id = d.createAuction(s.db, s.seller, { mode: 'fixed', category: 'livestock', species: 'sheep', sex: 'male', title: 'خراف', quantity_milli: 300_000, unit: 'رأس',
    price_basis: 'head', currency: 'USD', start_price: 100_00, min_increment: 1, duration_ms: 72 * H, location: 'منبج', inspection_at: 'يوميًا', ...over }, T0);
  insertDocs(s.db, id, T0); d.approveAuction(s.db, s.admin, id, T0);
  return id;
}
const buy = (s, id, heads) => d.buyFixed(s.db, s.buyer, id, heads * 1000, `idem-${++n}-xxxxxxxx`, T0 + H).order;
const pay = (s, o) => { d.payOrder(s.db, s.buyer, o.id, T0 + 2 * H); return s.db.prepare('SELECT * FROM orders WHERE id=?').get(o.id); };
const SCHED = {
  active: true, cap_bps: 500, feature: { USD: 10_00, SYP: null },
  live: {
    small: { tiers: [{ upto: 100, USD: 1_25 }, { upto: 250, USD: 1_15 }, { upto: null, USD: 1_00 }], stud: { USD: 13_00 }, yard: { USD: 50 } },
    cattle: { tiers: [{ upto: null, USD: 9_00 }], stud: { USD: null }, yard: { USD: null } },
  },
  goods: { grain: { bps: 350, min: { USD: 32_00 } } },
};

test('الجدول غير المفعّل لا يغيّر شيئًا: الأوامر تأخذ نسبة السوق القديمة كما هي', () => {
  const s = setup();
  d.setFeeSchedule(s.db, s.acc, { ...SCHED, active: false }, T0);
  const o = pay(s, buy(s, sell(s), 10));
  assert.equal(o.commission_bps, 200); assert.equal(o.fee_fixed, 0); assert.equal(o.fee_rule, null);
  assert.equal(o.commission, 20_00); // 2% من 1000 دولار
});

test('المواشي التجارية: رسم الرأس بشريحة عدد رؤوس العرض كله، مضروبًا في رؤوس الأمر، والحد الأعلى يحكم', () => {
  const s = setup();
  d.setFeeSchedule(s.db, s.acc, SCHED, T0);
  const o = pay(s, buy(s, sell(s), 10)); // عرض 300 رأس: الشريحة الثالثة، دولار للرأس
  assert.equal(o.fee_rule, 'live:small:t3'); assert.equal(o.commission_bps, 0); assert.equal(o.fee_fixed, 10_00);
  assert.equal(o.commission, 10_00);
  const o2 = pay(s, buy(s, sell(s, { quantity_milli: 80_000, start_price: 10_00 }), 80)); // 80 رأسًا بعشرة دولارات: الرسم 100 والحد الأعلى 5% = 40
  assert.equal(o2.fee_fixed, 100_00); assert.equal(o2.commission, 40_00);
});

test('مواشي التربية لها رسمها، وسوق الحلال المربوط أقل، والخانة الفارغة تعود لنسبة السوق', () => {
  const s = setup();
  d.setFeeSchedule(s.db, s.acc, SCHED, T0);
  const stud = pay(s, buy(s, sell(s, { stud: true, start_price: 500_00 }), 2));
  assert.equal(stud.fee_rule, 'live:small:stud'); assert.equal(stud.commission, 26_00);
  const yid = sell(s); d.setAuctionYard(s.db, s.ops, yid, true, T0);
  const yard = pay(s, buy(s, yid, 10));
  assert.equal(yard.fee_rule, 'live:small:yard'); assert.equal(yard.commission, 5_00);
  const calf = pay(s, buy(s, sell(s, { species: 'cattle', stud: true }), 1)); // تربية أبقار بلا رسم مسجّل
  assert.equal(calf.fee_rule, null); assert.equal(calf.commission_bps, 200); assert.equal(calf.commission, 2_00);
  code(() => d.setAuctionYard(s.db, s.seller, yid, true, T0), 'FORBIDDEN');
});

test('الحبوب: نسبة مع حد أدنى، وتُحسب على المبيع فقط', () => {
  const s = setup();
  d.setFeeSchedule(s.db, s.acc, SCHED, T0);
  const id = sell(s, { category: 'grain', species: undefined, sex: undefined, title: 'شعير', quantity_milli: 5_000, unit: 'طن', price_basis: 'ton', start_price: 200_00 });
  const o = pay(s, buy(s, id, 1)); // 200 دولار × 3.5% = 7، والحد الأدنى 32 لكن الحد الأعلى 5% = 10
  assert.equal(o.fee_rule, 'goods:grain'); assert.equal(o.commission, 10_00);
});

test('تمييز العرض: يُدفع مرة من محفظة البائع، ولا يُعاد، ولا ينتقل لإعادة الطرح', () => {
  const s = setup();
  const id = sell(s);
  code(() => d.featureAuction(s.db, s.seller, id, T0), 'UNAVAILABLE');
  d.setFeeSchedule(s.db, s.acc, SCHED, T0);
  code(() => d.featureAuction(s.db, s.buyer, id, T0), 'FORBIDDEN');
  const before = d.balance(s.db, 14, 'USD'), rev = d.balance(s.db, 2, 'USD');
  const a = d.featureAuction(s.db, s.seller, id, T0);
  assert.ok(a.featured_at); assert.equal(a.feature_fee, 10_00);
  assert.equal(d.balance(s.db, 14, 'USD'), before - 10_00); assert.equal(d.balance(s.db, 2, 'USD'), rev + 10_00);
  code(() => d.featureAuction(s.db, s.seller, id, T0), 'BAD_STATE');
  assert.equal(d.listAuctions(s.db, null)[0].id, id); // المميّز أول القائمة
});

test('التحقق: الشرائح متصاعدة، والنسب في حدودها، والمحاسب أو المدير وحدهما يعدّلان', () => {
  const s = setup();
  code(() => d.setFeeSchedule(s.db, s.ops, SCHED, T0), 'FORBIDDEN');
  code(() => d.setFeeSchedule(s.db, s.acc, { ...SCHED, cap_bps: 5000 }, T0), 'INVALID');
  code(() => d.setFeeSchedule(s.db, s.acc, { live: { small: { tiers: [{ upto: 200, USD: 1 }, { upto: 100, USD: 1 }, { upto: null, USD: 1 }] } } }, T0), 'INVALID');
  assert.equal(F.tierFor([{ upto: 10 }, { upto: null }], 11).upto, null);
  assert.equal(d.feeSchedule(s.db).active, false); // لا شيء حُفظ
});
