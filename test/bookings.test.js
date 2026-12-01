// «احجز بيعك»: البائع يحجز، والتشغيل يسند إلى مقيّم، والمقيّم يرفع التقييم فيصير عرضًا ينتظر الاعتماد. والمدير يتحكم في كل شيء
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as BK from '../server/bookings.js';
import * as F from '../server/fees.js';
import { insertDocs } from './docs-helper.js';

const H = 3600 * 1000, T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role,account_type,phone) VALUES (?,?,?,?,?)');
  ins.run(1, 'أمانات', 'system', null, null); ins.run(2, 'إيرادات', 'system', null, null);
  ins.run(10, 'مدير', 'admin', null, null); ins.run(12, 'تشغيل', 'ops', null, null); ins.run(11, 'محاسب', 'accountant', null, null);
  ins.run(14, 'مربّي', 'user', 'breeder', '0933000001'); ins.run(15, 'مقيّم', 'user', 'buyer', '0933000002'); ins.run(16, 'غريب', 'user', 'buyer', '0933000003');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  return { db, admin: u(10), ops: u(12), acc: u(11), seller: u(14), assessorUser: u(15), other: u(16) };
}
const BOOK = { sale_type: 'stud', category: 'livestock', species: 'sheep', quantity: '40 رأسًا', governorate: 'حلب', village: 'منبج', preferred: 'الأسبوع القادم' };
const ASSESS = { mode: 'fixed', title: 'كباش عواس للتربية', breed: 'عواس', sex: 'male', age_months: 18, avg_weight_kg: 70, quantity_milli: 40_000, unit: 'رأس',
  price_basis: 'head', currency: 'USD', start_price: 300_00, duration_ms: 72 * H, location: 'منبج', inspection_at: 'يوميًا' };

test('المسار كاملًا: حجز ← إسناد ← تقييم ← عرض للتربية ينتظر الاعتماد، والمقيّم يرفع وثائقه، والنشر القديم كما هو', () => {
  const s = setup();
  const b = BK.createBooking(s.db, s.seller, BOOK, T0);
  assert.equal(b.stage, 'new'); assert.equal(b.phone, '0933000001'); assert.equal(b.seller_id, 14);
  const as = BK.createAssessor(s.db, s.ops, { name: 'أحمد المقيّم', cert_no: 'BZ-AS-001', governorate: 'حلب', area: 'منبج', user_id: 15 }, T0);
  code(() => BK.submitAssessment(s.db, s.assessorUser, b.id, ASSESS, T0), 'FORBIDDEN'); // لم يُسند بعد
  const up = BK.updateBooking(s.db, s.ops, b.id, { status: 'contacted', assessor_id: as.id, sale_date: 'الخميس 10-12' }, T0 + H);
  assert.equal(up.stage, 'assessing');
  assert.equal(BK.listBookings(s.db, s.assessorUser).bookings.length, 1);
  assert.equal(BK.listBookings(s.db, s.other).bookings.length, 0);
  code(() => BK.getBooking(s.db, s.other, b.id), 'NOT_FOUND');
  const r = BK.submitAssessment(s.db, s.assessorUser, b.id, ASSESS, T0 + 2 * H);
  const a = d.getAuction(s.db, r.auction_id);
  assert.equal(a.status, 'pending'); assert.equal(a.seller_id, 14); assert.equal(a.stud, 1); assert.equal(a.yard, 0);
  assert.equal(r.booking.stage, 'assessed');
  assert.ok(d.isAssessorOf(s.db, s.assessorUser, a)); assert.ok(!d.isAssessorOf(s.db, s.other, a));
  d.auctionDocSlot(s.db, s.assessorUser, a.id, { kind: 'vet', cert_no: 'V1', issuer: 'د. س', date: new Date(T0).toISOString().slice(0, 10) }, T0 + 2 * H); // المقيّم يرفع الوثيقة
  code(() => BK.submitAssessment(s.db, s.assessorUser, b.id, ASSESS, T0), 'BAD_STATE');
  insertDocs(s.db, a.id, T0); d.approveAuction(s.db, s.admin, a.id, T0 + 3 * H);
  assert.equal(BK.getBooking(s.db, s.seller, b.id).stage, 'listed');
  // الرسم من نوع البيع: التربية
  d.setFeeSchedule(s.db, s.acc, { active: true, live: { small: { tiers: [], stud: { USD: 13_00 }, yard: {} } } }, T0);
  assert.equal(F.quote(F.getSchedule(s.db), d.getAuction(s.db, a.id), 2000).rule, 'live:small:stud');
});

test('البائع الورقي: الموظف يحجز عنه بلا حساب، ولا يُقيَّم حتى يُربط حسابه', () => {
  const s = setup();
  const b = BK.createBooking(s.db, s.ops, { ...BOOK, sale_type: 'yard', seller_name: 'أبو خالد', phone: '0944111222' }, T0);
  assert.equal(b.seller_id, null);
  const as = BK.createAssessor(s.db, s.ops, { name: 'مقيّم أول', cert_no: 'X1', governorate: 'حلب', user_id: 15 }, T0);
  BK.updateBooking(s.db, s.ops, b.id, { assessor_id: as.id }, T0);
  code(() => BK.submitAssessment(s.db, s.assessorUser, b.id, ASSESS, T0), 'NO_SELLER');
  BK.updateBooking(s.db, s.ops, b.id, { seller_id: 14 }, T0);
  const r = BK.submitAssessment(s.db, s.assessorUser, b.id, ASSESS, T0);
  assert.equal(d.getAuction(s.db, r.auction_id).yard, 1);
});

test('التحقق والصلاحيات: البيانات لازمة، والبائع يلغي قبل التقييم، والمدير وحده يحذف', () => {
  const s = setup();
  code(() => BK.createBooking(s.db, s.seller, { ...BOOK, governorate: 'باريس' }, T0), 'INVALID');
  code(() => BK.createBooking(s.db, s.seller, { ...BOOK, category: 'grain', sale_type: 'stud' }, T0), 'INVALID');
  code(() => BK.updateBooking(s.db, s.seller, 1, { status: 'contacted' }, T0), 'FORBIDDEN');
  const b = BK.createBooking(s.db, s.seller, BOOK, T0);
  code(() => BK.updateBooking(s.db, s.ops, b.id, { status: 'assessed' }, T0), 'INVALID');
  assert.equal(BK.cancelMyBooking(s.db, s.seller, b.id, T0).stage, 'cancelled');
  code(() => BK.deleteBooking(s.db, s.ops, b.id, T0), 'FORBIDDEN');
  BK.deleteBooking(s.db, s.admin, b.id, T0);
  code(() => BK.getBooking(s.db, s.admin, b.id), 'NOT_FOUND');
  const a1 = BK.createAssessor(s.db, s.ops, { name: 'مقيّم أول', cert_no: 'C1', governorate: 'حلب', user_id: 15 }, T0);
  code(() => BK.createAssessor(s.db, s.ops, { name: 'مقيّم ثان', cert_no: 'C1', governorate: 'حلب' }, T0), 'DUPLICATE');
  const b2 = BK.createBooking(s.db, s.seller, BOOK, T0);
  BK.updateBooking(s.db, s.ops, b2.id, { assessor_id: a1.id }, T0);
  code(() => BK.deleteAssessor(s.db, s.ops, a1.id, T0), 'FORBIDDEN');
  BK.deleteAssessor(s.db, s.admin, a1.id, T0);
  const after = BK.getBooking(s.db, s.admin, b2.id);
  assert.equal(after.stage, 'contacted'); assert.equal(after.assessor_id, null);
  // موقوف لا يُسند إليه
  const a2 = BK.createAssessor(s.db, s.ops, { name: 'مقيّم ثالث', cert_no: 'C2', governorate: 'حلب', active: false }, T0);
  code(() => BK.updateBooking(s.db, s.ops, b2.id, { assessor_id: a2.id }, T0), 'INVALID');
});

test('الإدارة تتحكم في علامات العرض: التربية وسوق الحلال، وإلغاء التمييز للمدير وحده', () => {
  const s = setup();
  const id = d.createAuction(s.db, s.seller, { ...ASSESS, category: 'livestock', species: 'sheep' }, T0);
  d.setFeeSchedule(s.db, s.acc, { active: true, feature: { USD: 0 } }, T0);
  d.featureAuction(s.db, s.seller, id, T0);
  assert.equal(d.setAuctionFlags(s.db, s.ops, id, { stud: true, yard: true }, T0).stud, 1);
  code(() => d.setAuctionFlags(s.db, s.ops, id, { featured: false }, T0), 'FORBIDDEN');
  assert.equal(d.setAuctionFlags(s.db, s.admin, id, { featured: false }, T0).featured_at, null);
  code(() => d.setAuctionFlags(s.db, s.seller, id, { stud: false }, T0), 'FORBIDDEN');
  d.setFeeSchedule(s.db, s.admin, {}, T0); // المدير يمسح الجدول كله فيعود القديم
  assert.equal(d.feeSchedule(s.db).active, false);
});
