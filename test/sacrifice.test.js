// الأضاحي: برنامج بأسعار يضعها التشغيل، حجز بأقساط من المحفظة، تحديث شهري، ذبح وتوزيع بإثبات، وإلغاء مع رد
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as SAC from '../server/sacrifice.js';
import { addXFile } from '../server/xfiles.js';

const DAY = 86_400_000, T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)');
  ins.run(1, 'أمانات', 'system'); ins.run(2, 'إيرادات', 'system'); ins.run(10, 'مدير', 'admin'); ins.run(12, 'تشغيل', 'ops'); ins.run(13, 'مغترب', 'user'); ins.run(14, 'آخر', 'user');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  d.topUpDemo(db, 13, 'USD', 1_000_00, 's', T0);
  return { db, admin: u(10), ops: u(12), user: u(13), other: u(14) };
}
const prog = (s, over = {}) => SAC.saveProgram(s.db, s.ops, null, { kind: 'udhiya', title: 'أضاحي عيد الأضحى', currency: 'USD', booking_until: T0 + 100 * DAY, event_date: T0 + 120 * DAY, installments: 4, ...over }, T0);
const BOOK = { qty: 1, niyyah: 'عن والدي', distribution: 'family', recipient: 'أخي', recipient_phone: '0933000000', governorate: 'حلب', village: 'منبج' };

test('الحجز بالأقساط: القسط الأول عند الحجز، والباقي شهريًا، والمال محجوز حتى التوزيع', () => {
  const s = setup();
  const p = prog(s);
  code(() => SAC.saveOption(s.db, s.ops, null, { program_id: p.id, label: 'خروف عواس' }, T0), 'INVALID'); // لا سعر افتراضي
  const o = SAC.saveOption(s.db, s.ops, null, { program_id: p.id, label: 'خروف عواس فوق 45 كغ', price: 400_00, stock: 2 }, T0);
  const b = SAC.book(s.db, s.user, { ...BOOK, option_id: o.id }, T0);
  assert.equal(b.schedule.length, 4); assert.equal(b.paid, 100_00); assert.equal(b.status, 'booked');
  assert.equal(d.balance(s.db, 13, 'USD'), 900_00); assert.equal(d.balance(s.db, d.holdId(s.db), 'USD'), 100_00);
  code(() => SAC.book(s.db, s.user, { ...BOOK, option_id: o.id, qty: 2 }, T0), 'SOLD_OUT');
  SAC.remindDue(s.db, T0 + 31 * DAY); SAC.remindDue(s.db, T0 + 32 * DAY);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM sac_reminders').get().n, 1);
  SAC.pay(s.db, s.user, b.id, {}, T0 + 31 * DAY);
  assert.equal(SAC.pay(s.db, s.user, b.id, { all: true }, T0 + 40 * DAY).status, 'paid');
  code(() => SAC.markSlaughtered(s.db, s.user, b.id, T0), 'FORBIDDEN');
  SAC.setTag(s.db, s.ops, b.id, 'SY-123', T0);
  const up = SAC.addUpdate(s.db, s.ops, b.id, { weight_kg: 47.5, note: 'بصحة جيدة' }, T0 + 50 * DAY);
  addXFile(s.db, s.ops, 'sac_update', up.id, { kind: 'video', mime: 'video/mp4', size: 10, file: 'u1.mp4' }, null, T0);
  const g = SAC.getOrder(s.db, s.user, b.id);
  assert.equal(g.updates[0].weight_g, 47_500); assert.equal(g.updates[0].files.length, 1);
  code(() => SAC.getOrder(s.db, s.other, b.id), 'NOT_FOUND');
  SAC.markSlaughtered(s.db, s.ops, b.id, T0 + 120 * DAY);
  code(() => SAC.markDistributed(s.db, s.ops, b.id, 'وُزّعت', T0), 'NO_PROOF');
  addXFile(s.db, s.ops, 'sac_order', b.id, { kind: 'video', mime: 'video/mp4', size: 10, file: 'd1.mp4' }, null, T0);
  const rev = d.balance(s.db, 2, 'USD');
  assert.equal(SAC.markDistributed(s.db, s.ops, b.id, 'وُزّعت على أهله', T0 + 120 * DAY).status, 'distributed');
  assert.equal(d.balance(s.db, 2, 'USD'), rev + 400_00); assert.equal(d.balance(s.db, d.holdId(s.db), 'USD'), 0);
});

test('لا يُذبح قبل اكتمال الدفع، والأقساط تقل إن ضاق الوقت، والعقيقة بموعد يختاره صاحبها', () => {
  const s = setup();
  const p = prog(s, { booking_until: T0 + 10 * DAY, event_date: T0 + 20 * DAY, installments: 6 });
  const o = SAC.saveOption(s.db, s.ops, null, { program_id: p.id, label: 'خروف', price: 300_00 }, T0);
  const b = SAC.book(s.db, s.user, { ...BOOK, option_id: o.id }, T0);
  assert.equal(b.schedule.length, 1); assert.equal(b.status, 'paid'); // لا وقت لأكثر من قسط
  const a = prog(s, { kind: 'aqiqa', title: 'عقيقة', event_date: null, installments: 1 });
  const ao = SAC.saveOption(s.db, s.ops, null, { program_id: a.id, label: 'خروفان للذكر', price: 800_00 }, T0);
  code(() => SAC.book(s.db, s.user, { ...BOOK, option_id: ao.id }, T0), 'INVALID');
  code(() => SAC.book(s.db, s.user, { ...BOOK, option_id: ao.id, wanted_date: T0 + 10 * DAY }, T0), 'INSUFFICIENT_FUNDS');
  const p2 = prog(s, { installments: 2 }), o2 = SAC.saveOption(s.db, s.ops, null, { program_id: p2.id, label: 'خروف', price: 200_00 }, T0);
  const b2 = SAC.book(s.db, s.user, { ...BOOK, option_id: o2.id }, T0);
  code(() => SAC.markSlaughtered(s.db, s.ops, b2.id, T0), 'BAD_STATE');
});

test('الإلغاء: صاحبه قبل اختيار الحيوان باسترداد كامل، والمدير يحدد الرد، والحذف بعد الإغلاق فقط', () => {
  const s = setup();
  const p = prog(s), o = SAC.saveOption(s.db, s.ops, null, { program_id: p.id, label: 'خروف', price: 400_00 }, T0);
  const b = SAC.book(s.db, s.user, { ...BOOK, option_id: o.id }, T0);
  code(() => SAC.deleteOrder(s.db, s.admin, b.id, T0), 'BAD_STATE');
  assert.equal(SAC.cancel(s.db, s.user, b.id, {}, T0).refunded, 100_00);
  assert.equal(d.balance(s.db, 13, 'USD'), 1_000_00);
  const b2 = SAC.book(s.db, s.user, { ...BOOK, option_id: o.id }, T0);
  SAC.setTag(s.db, s.ops, b2.id, 'T2', T0);
  code(() => SAC.cancel(s.db, s.user, b2.id, {}, T0), 'BAD_STATE');
  code(() => SAC.cancel(s.db, s.ops, b2.id, { refund: 50_00 }, T0), 'FORBIDDEN');
  SAC.cancel(s.db, s.admin, b2.id, { refund: 80_00, reason: 'بدأ التسمين' }, T0);
  assert.equal(d.balance(s.db, 13, 'USD'), 980_00); assert.equal(d.balance(s.db, 2, 'USD'), 20_00);
  code(() => SAC.deleteOrder(s.db, s.ops, b2.id, T0), 'FORBIDDEN');
  SAC.deleteOrder(s.db, s.admin, b2.id, T0);
  code(() => SAC.deleteProgram(s.db, s.ops, p.id, T0), 'FORBIDDEN');
  assert.equal(SAC.deleteProgram(s.db, s.admin, p.id, T0).archived, true); // فيه حجز ملغى محفوظ
});
