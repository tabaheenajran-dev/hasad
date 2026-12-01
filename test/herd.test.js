// دفتر المربّي
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as HB from '../server/herd.js';

const DAY = 86_400_000, T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)');
  ins.run(10, 'مدير', 'admin'); ins.run(13, 'مربّي', 'user'); ins.run(14, 'جار', 'user');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  return { db, admin: u(10), me: u(13), other: u(14) };
}
test('القطيع: رؤوس، ولادة تضيف المولود، لقاح بموعد قادم يذكّر مرة، نفوق يغيّر الحالة، والخصوصية', () => {
  const s = setup();
  const ewe = HB.addAnimal(s.db, s.me, { tag: 'A-1', species: 'sheep', sex: 'female', breed: 'عواس' }, T0);
  code(() => HB.addAnimal(s.db, s.me, { tag: 'A-1', species: 'sheep' }, T0), 'DUPLICATE');
  HB.addAnimal(s.db, s.other, { tag: 'A-1', species: 'goat' }, T0); // الرقم نفسه عند مربٍّ آخر
  const b = HB.addEvent(s.db, s.me, { kind: 'birth', animal_id: ewe.id, at: T0, newborn_tag: 'A-2', newborn_sex: 'male' }, T0);
  assert.equal(b.born.dam_tag, 'A-1'); assert.equal(b.born.breed, 'عواس');
  HB.addEvent(s.db, s.me, { kind: 'vaccine', head_count: 40, product: 'جدري الأغنام', at: T0, next_due: T0 + 30 * DAY }, T0);
  HB.addEvent(s.db, s.me, { kind: 'weight', animal_id: b.born.id, weight_kg: 4.5, at: T0 }, T0);
  HB.addEvent(s.db, s.me, { kind: 'feed', qty_kg: 500, cost: 150_00, currency: 'USD', at: T0 }, T0);
  code(() => HB.addEvent(s.db, s.me, { kind: 'vaccine', product: 'x', at: T0 }, T0), 'INVALID'); // بلا رأس ولا عدد
  code(() => HB.addEvent(s.db, s.other, { kind: 'weight', animal_id: ewe.id, weight_kg: 50 }, T0), 'FORBIDDEN');
  code(() => HB.addEvent(s.db, s.me, { kind: 'weight', animal_id: ewe.id, weight_kg: 50, at: T0 + 5 * DAY }, T0), 'INVALID');
  HB.remindDue(s.db, T0 + 29.5 * DAY); HB.remindDue(s.db, T0 + 29.7 * DAY);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=13").get().n, 1);
  HB.addEvent(s.db, s.me, { kind: 'death', animal_id: ewe.id, at: T0 + DAY }, T0 + DAY);
  const h = HB.herd(s.db, s.me, null, T0 + 2 * DAY);
  assert.equal(h.summary.alive, 1); assert.equal(h.summary.births, 1); assert.equal(h.summary.deaths, 1); assert.equal(h.summary.feed_kg, 500);
  assert.equal(h.animals.find((a) => a.tag === 'A-2').last_weight.weight_g, 4500);
  assert.equal(HB.herd(s.db, s.other, 13, T0).owner.id, 14); // غير الموظف لا يرى دفتر غيره
  assert.equal(HB.herd(s.db, s.admin, 13, T0).owner.id, 13);
  code(() => HB.deleteAnimal(s.db, s.other, ewe.id, T0), 'FORBIDDEN');
  HB.deleteAnimal(s.db, s.admin, ewe.id, T0);
  assert.equal(HB.herdStats(s.db, s.admin).books.length, 2);
});
