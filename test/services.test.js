// تأجير المعدات والعمالة والبيطري
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as SV from '../server/services.js';

const DAY = 86_400_000, T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)');
  ins.run(1, 'أمانات', 'system'); ins.run(2, 'إيرادات', 'system'); ins.run(10, 'مدير', 'admin'); ins.run(11, 'محاسب', 'accountant'); ins.run(12, 'تشغيل', 'ops'); ins.run(13, 'صاحب جرار', 'user'); ins.run(14, 'مزارع', 'user'); ins.run(15, 'طبيب', 'user'); db.prepare("UPDATE users SET account_type='vet' WHERE id=15").run();
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  d.topUpDemo(db, 14, 'USD', 1_000_00, 'a', T0);
  return { db, admin: u(10), acc: u(11), ops: u(12), owner: u(13), farmer: u(14), vet: u(15) };
}
const TRACTOR = { kind: 'equipment', title: 'جرار 85 حصان مع سائق', subtype: 'tractor', governorate: 'حلب', village: 'منبج', rate: 50_00, rate_unit: 'day', currency: 'USD', with_operator: true, phone: '0933' };
test('الحجز كاملًا: طلب، قبول، دفع محجوز، إنجاز، تأكيد وتقييم، ونسبة المنصة التي تضعها الإدارة', () => {
  const s = setup();
  SV.setFees(s.db, s.acc, { equipment: 500 }, T0);
  const l = SV.saveListing(s.db, s.owner, null, TRACTOR, T0);
  assert.equal(l.approved, 1);
  const b = SV.requestBooking(s.db, s.farmer, { listing_id: l.id, units: 3, start_date: T0 + 2 * DAY, place: 'أرض أبو علي' }, T0);
  assert.equal(b.total, 150_00); assert.equal(b.provider_phone, null); // لا رقم قبل القبول
  code(() => SV.payBooking(s.db, s.farmer, b.id, T0), 'BAD_STATE');
  code(() => SV.respond(s.db, s.farmer, b.id, true, T0), 'FORBIDDEN');
  assert.equal(SV.respond(s.db, s.owner, b.id, true, T0).provider_phone, '0933');
  SV.payBooking(s.db, s.farmer, b.id, T0);
  assert.equal(d.balance(s.db, d.holdId(s.db), 'USD'), 150_00);
  SV.markDone(s.db, s.owner, b.id, T0 + 3 * DAY);
  const c = SV.confirm(s.db, s.farmer, b.id, { stars: 5, review: 'ممتاز' }, T0 + 3 * DAY);
  assert.equal(c.status, 'completed'); assert.equal(c.fee, 7_50);
  assert.equal(d.balance(s.db, 13, 'USD'), 142_50); assert.equal(d.balance(s.db, 2, 'USD'), 7_50);
  assert.equal(SV.listListings(s.db, null, {})[0].rating, 5);
});
test('البيطري لا يظهر قبل اعتماد ترخيصه، والتأكيد التلقائي بعد 48 ساعة، والاعتراض يحسمه المدير', () => {
  const s = setup();
  code(() => SV.saveListing(s.db, s.vet, null, { ...TRACTOR, kind: 'vet', subtype: 'visit', title: 'زيارة بيطرية', rate_unit: 'visit' }, T0), 'INVALID');
  const v = SV.saveListing(s.db, s.vet, null, { ...TRACTOR, kind: 'vet', subtype: 'visit', title: 'زيارة بيطرية', rate_unit: 'visit', license_no: 'VET-221' }, T0);
  assert.equal(SV.listListings(s.db, s.farmer, { kind: 'vet' }).length, 0);
  code(() => SV.requestBooking(s.db, s.farmer, { listing_id: v.id, units: 1, start_date: T0 }, T0), 'UNAVAILABLE');
  SV.approveListing(s.db, s.ops, v.id, true, T0);
  const b = SV.requestBooking(s.db, s.farmer, { listing_id: v.id, units: 1, start_date: T0 + DAY }, T0);
  SV.respond(s.db, s.vet, b.id, true, T0); SV.payBooking(s.db, s.farmer, b.id, T0); SV.markDone(s.db, s.vet, b.id, T0);
  SV.autoComplete(s.db, T0 + 49 * 3600 * 1000);
  assert.equal(SV.myBookings(s.db, s.farmer)[0].status, 'completed');
  const l = SV.saveListing(s.db, s.owner, null, TRACTOR, T0);
  const b2 = SV.requestBooking(s.db, s.farmer, { listing_id: l.id, units: 2, start_date: T0 + DAY }, T0);
  SV.respond(s.db, s.owner, b2.id, true, T0); SV.payBooking(s.db, s.farmer, b2.id, T0);
  code(() => SV.cancelBooking(s.db, s.farmer, b2.id, 'x', T0 + 2 * DAY), 'BAD_STATE');
  SV.dispute(s.db, s.farmer, b2.id, 'لم يحضر', T0 + 2 * DAY);
  code(() => SV.resolve(s.db, s.ops, b2.id, 100_00, '', T0), 'FORBIDDEN');
  SV.resolve(s.db, s.admin, b2.id, 100_00, 'لم يحضر إلا يومًا', T0);
  assert.equal(d.balance(s.db, 14, 'USD'), 1_000_00 - 50_00 - 100_00 + 100_00);
  code(() => SV.deleteListing(s.db, s.farmer, l.id, T0), 'FORBIDDEN');
  SV.deleteListing(s.db, s.admin, l.id, T0);
});
test('طلب حصادة: المزارع يطلب، يُبلَّغ أصحاب الحصادات في محافظته، يرسلون عروضًا، يختار واحدًا فيصير حجزًا', () => {
  const s = setup();
  const ins = s.db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)'); ins.run(16, 'صاحب حصادة ثانٍ', 'user');
  const other = s.db.prepare('SELECT * FROM users WHERE id=16').get();
  SV.saveListing(s.db, s.owner, null, { ...TRACTOR, subtype: 'harvester', title: 'حصادة جون دير' }, T0);
  SV.saveListing(s.db, other, null, { ...TRACTOR, subtype: 'harvester', title: 'حصادة كلاس' }, T0);
  const r = SV.postRequest(s.db, s.farmer, { kind: 'equipment', subtype: 'harvester', governorate: 'حلب', village: 'منبج', start_date: T0 + 10 * DAY, units: 2, rate_unit: 'day', currency: 'USD', note: '40 دونم قمح' }, T0);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM notifications WHERE title LIKE 'مطلوب حصادة%'").get().n, 2);
  code(() => SV.makeOffer(s.db, s.vet, r.id, { total: 100_00 }, T0), 'NO_LISTING');
  SV.makeOffer(s.db, s.owner, r.id, { total: 220_00 }, T0);
  const o2 = SV.makeOffer(s.db, other, r.id, { total: 190_00, note: 'مع السائق والمازوت' }, T0).my_offer;
  const seen = SV.listRequests(s.db, s.farmer).find((x) => x.id === r.id);
  assert.equal(seen.offers.length, 2); assert.equal(seen.offers[0].total, 190_00);
  assert.equal(SV.listRequests(s.db, s.owner).find((x) => x.id === r.id).offers.length, 0); // لا يرى عروض غيره
  code(() => SV.acceptOffer(s.db, s.owner, o2.id, T0), 'FORBIDDEN');
  const bk = SV.acceptOffer(s.db, s.farmer, o2.id, T0);
  assert.equal(bk.status, 'accepted'); assert.equal(bk.total, 190_00); assert.equal(bk.provider_id, 16);
  SV.payBooking(s.db, s.farmer, bk.id, T0);
  assert.equal(SV.listRequests(s.db, s.farmer).find((x) => x.id === r.id).status, 'accepted');
  code(() => SV.makeOffer(s.db, s.owner, r.id, { total: 1 }, T0), 'CLOSED');
});
test('البيطري حسب منطقته: يرى طلبات محافظته فقط، ولا يعرض ولا يعلن حملة خارجها', async () => {
  const s = setup();
  const GD = await import('../server/groupdeals.js');
  const v = SV.saveListing(s.db, s.vet, null, { kind: 'vet', title: 'د. سامر', subtype: 'visit', governorate: 'حلب', village: 'منبج والباب', rate: 20_00, rate_unit: 'visit', currency: 'USD', license_no: 'V-9' }, T0);
  SV.approveListing(s.db, s.ops, v.id, true, T0);
  const base = { kind: 'vet', subtype: 'visit', start_date: T0 + 2 * DAY, units: 1, rate_unit: 'visit', currency: 'USD' };
  const inArea = SV.postRequest(s.db, s.farmer, { ...base, governorate: 'حلب', village: 'منبج' }, T0);
  const outArea = SV.postRequest(s.db, s.farmer, { ...base, governorate: 'حمص', village: 'تلكلخ' }, T0);
  const seen = SV.listRequests(s.db, s.vet).map((r) => r.id);
  assert.ok(seen.includes(inArea.id)); assert.ok(!seen.includes(outArea.id));
  SV.makeOffer(s.db, s.vet, inArea.id, { total: 25_00 }, T0);
  code(() => SV.makeOffer(s.db, s.vet, outArea.id, { total: 25_00 }, T0), 'OUT_OF_AREA');
  const camp = { kind: 'vaccination', title: 'حملة تلقيح', village: 'تلكلخ', unit: 'رأس', unit_price: 50, currency: 'USD', min_units: 100, deadline: T0 + 5 * DAY };
  code(() => GD.saveDeal(s.db, s.vet, null, { ...camp, governorate: 'حمص' }, T0), 'OUT_OF_AREA');
  assert.equal(GD.saveDeal(s.db, s.vet, null, { ...camp, governorate: 'حلب', village: 'منبج' }, T0).governorate, 'حلب');
});
test('المهندس الزراعي: حساب من نوعه، رقم عضوية تعتمده الإدارة، ويعمل في محافظته فقط', () => {
  const s = setup();
  s.db.prepare("INSERT INTO users (id,name,role,account_type) VALUES (16,'م. رامي','user','agri')").run();
  const eng = s.db.prepare('SELECT * FROM users WHERE id=16').get();
  const L = { kind: 'agri', title: 'م. رامي، زيارة ميدانية وتوصية تسميد', subtype: 'soil', governorate: 'حلب', rate: 30_00, rate_unit: 'visit', currency: 'USD' };
  code(() => SV.saveListing(s.db, s.owner, null, { ...L, license_no: 'N-1' }, T0), 'NOT_LICENSED');
  code(() => SV.saveListing(s.db, eng, null, L, T0), 'INVALID');
  const l = SV.saveListing(s.db, eng, null, { ...L, license_no: 'نقابة-4471' }, T0);
  assert.equal(l.approved, 0);
  SV.approveListing(s.db, s.ops, l.id, true, T0);
  const base = { kind: 'agri', subtype: 'pest', start_date: T0 + 2 * DAY, units: 1, rate_unit: 'visit', currency: 'USD' };
  const a = SV.postRequest(s.db, s.farmer, { ...base, governorate: 'حلب', note: 'اصفرار في القمح' }, T0);
  const b = SV.postRequest(s.db, s.farmer, { ...base, governorate: 'درعا' }, T0);
  const seen = SV.listRequests(s.db, eng).map((r) => r.id);
  assert.ok(seen.includes(a.id) && !seen.includes(b.id));
  code(() => SV.makeOffer(s.db, eng, b.id, { total: 1_00 }, T0), 'OUT_OF_AREA');
  assert.equal(SV.makeOffer(s.db, eng, a.id, { total: 40_00 }, T0).my_offer.total, 40_00);
});
