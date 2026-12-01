// الشراء الجماعي وحملات التلقيح
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as GD from '../server/groupdeals.js';
import * as SV from '../server/services.js';

const DAY = 86_400_000, T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)');
  ins.run(1, 'أمانات', 'system'); ins.run(2, 'إيرادات', 'system'); ins.run(10, 'مدير', 'admin'); ins.run(11, 'محاسب', 'accountant'); ins.run(12, 'تشغيل', 'ops'); ins.run(13, 'أبو علي', 'user'); ins.run(14, 'أبو خالد', 'user'); ins.run(15, 'طبيب', 'user'); db.prepare("UPDATE users SET account_type='vet' WHERE id=15").run();
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  for (const id of [13, 14]) d.topUpDemo(db, id, 'USD', 1_000_00, `t${id}`, T0);
  return { db, admin: u(10), acc: u(11), ops: u(12), a: u(13), b: u(14), vet: u(15) };
}
const FEED = { kind: 'feed', title: 'نخالة قمح، كيس 40 كغ، شاملًا النقل', governorate: 'حلب', village: 'منبج', unit: 'كيس', unit_price: 10_00, currency: 'USD', min_units: 100, max_units: 120, deadline: T0 + 5 * DAY };
test('الشراء الجماعي: يكتمل فيُثبت ويُسلَّم ويذهب المال للمنصة، أو لا يكتمل فيُرد لكل مشارك', () => {
  const s = setup();
  code(() => GD.saveDeal(s.db, s.a, null, FEED, T0), 'FORBIDDEN');
  const g = GD.saveDeal(s.db, s.ops, null, FEED, T0);
  GD.join(s.db, s.a, g.id, 60, T0);
  code(() => GD.join(s.db, s.b, g.id, 70, T0), 'FULL');
  const j = GD.join(s.db, s.b, g.id, 50, T0);
  code(() => GD.saveDeal(s.db, s.ops, g.id, { unit_price: 9_00 }, T0), 'BAD_STATE');
  GD.leave(s.db, s.b, j.mine[0].id, T0); GD.join(s.db, s.b, g.id, 40, T0);
  assert.equal(d.balance(s.db, 14, 'USD'), 600_00);
  GD.closeDue(s.db, T0 + 6 * DAY);
  const c = GD.list(s.db, s.ops)[0];
  assert.equal(c.status, 'confirmed'); assert.equal(c.joined, 100);
  GD.deliver(s.db, s.ops, g.id, 'وصلت الشاحنة إلى منبج', T0 + 7 * DAY);
  assert.equal(d.balance(s.db, 2, 'USD'), 1_000_00);
  const g2 = GD.saveDeal(s.db, s.ops, null, { ...FEED, title: 'شعير علفي بالطن', unit: 'طن' }, T0);
  GD.join(s.db, s.a, g2.id, 10, T0);
  GD.closeDue(s.db, T0 + 6 * DAY);
  assert.equal(d.balance(s.db, 13, 'USD'), 400_00); // رُد ثمن الحصة في الصفقة التي لم تكتمل
});
test('حملة التلقيح: يعلنها طبيب معتمد، ويأخذ المال بعد نسبة المنصة، والإلغاء يرد للجميع، والحذف للمدير', () => {
  const s = setup();
  const vac = { ...FEED, kind: 'vaccination', title: 'تلقيح جدري الأغنام لقرية الجبل', unit: 'رأس', unit_price: 50, min_units: 200, max_units: null };
  code(() => GD.saveDeal(s.db, s.vet, null, vac, T0), 'FORBIDDEN');
  const l = SV.saveListing(s.db, s.vet, null, { kind: 'vet', title: 'د. سامر', subtype: 'vaccination', governorate: 'حلب', rate: 1_00, rate_unit: 'head', currency: 'USD', license_no: 'V-1' }, T0);
  SV.approveListing(s.db, s.ops, l.id, true, T0); SV.setFees(s.db, s.acc, { vet: 1000 }, T0);
  const g = GD.saveDeal(s.db, s.vet, null, vac, T0);
  GD.join(s.db, s.a, g.id, 150, T0); GD.join(s.db, s.b, g.id, 100, T0);
  GD.closeDue(s.db, T0 + 6 * DAY);
  GD.deliver(s.db, s.vet, g.id, 'لُقّحت', T0 + 7 * DAY);
  assert.equal(d.balance(s.db, 15, 'USD'), 112_50); assert.equal(d.balance(s.db, 2, 'USD'), 12_50);
  const g2 = GD.saveDeal(s.db, s.vet, null, vac, T0);
  GD.join(s.db, s.a, g2.id, 10, T0);
  code(() => GD.deleteDeal(s.db, s.admin, g2.id, T0), 'BAD_STATE');
  GD.cancelDeal(s.db, s.admin, g2.id, 'تعذّر اللقاح', T0);
  assert.equal(d.balance(s.db, 13, 'USD'), 1_000_00 - 75_00);
  code(() => GD.deleteDeal(s.db, s.ops, g2.id, T0), 'FORBIDDEN');
  GD.deleteDeal(s.db, s.admin, g2.id, T0);
});
