// «احجز بيعك»: البائع يطلب حجز بيع دون أن ينشر عرضه بنفسه. يتصل به التشغيل، ويسنده إلى مقيّم معتمد من منطقته،
// فيعاين المقيّم ويرفع البيانات فيتحول الحجز إلى عرض ينتظر الاعتماد. طريق إضافي: النشر الذاتي القديم باقٍ كما هو.
// الإدارة (المدير) تتحكم في كل شيء: تضيف وتعدّل وتحذف الحجوزات والمقيّمين.
import { tx } from './db.js';
import * as d from './domain.js';

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
const txt = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
const isManage = (u) => !!u && ['admin', 'ops'].includes(u.role);

export const SALE_TYPES = { commercial: 'بيع تجاري', stud: 'تربية وسلالات', special: 'مزاد خاص (معدات وأعلاف وغيرها)', yard: 'سوق حلال مربوط بالتطبيق' };
export const CATS = { livestock: 'مواشي', grain: 'حبوب', feed: 'أعلاف', oil: 'زيت زيتون', other: 'معدات وغيرها' };
export const STAGES = { new: 'جديد', contacted: 'تم الاتصال', assessing: 'عند المقيّم', assessed: 'قُيّم، ينتظر الاعتماد', listed: 'نُشر', sold: 'بيع', unsold: 'لم يُبع', cancelled: 'ملغى' };

// المرحلة: ما بعد التقييم تُقرأ من حالة العرض نفسه
export function stageOf(b, auctionStatus) {
  if (b.status === 'cancelled') return 'cancelled';
  if (!b.auction_id) return b.status;
  return { pending: 'assessed', open: 'listed', sold: 'sold', unsold: 'unsold', cancelled: 'cancelled' }[auctionStatus] ?? 'assessed';
}

// ───────── المقيّمون المعتمدون ─────────
export const myAssessor = (db, user) => (user ? one(db, 'SELECT * FROM assessors WHERE user_id=? AND active=1', user.id) ?? null : null);
function assessorData(db, b, old = {}) {
  const v = {
    name: txt(b.name ?? old.name, 80), cert_no: txt(b.cert_no ?? old.cert_no, 30), phone: txt(b.phone !== undefined ? b.phone : old.phone, 30),
    governorate: b.governorate ?? old.governorate, area: txt(b.area !== undefined ? b.area : old.area, 80), kinds: txt(b.kinds !== undefined ? b.kinds : old.kinds, 120) ?? '',
    user_id: b.user_id !== undefined ? (b.user_id === null || b.user_id === '' ? null : +b.user_id) : old.user_id ?? null,
    active: b.active !== undefined ? (b.active ? 1 : 0) : old.active ?? 1, note: txt(b.note !== undefined ? b.note : old.note, 300),
  };
  need(v.name && v.name.length >= 2, 'INVALID', 'اكتب اسم المقيّم.');
  need(v.cert_no, 'INVALID', 'اكتب رقم الاعتماد.');
  need(d.GOVERNORATES.includes(v.governorate), 'INVALID', 'اختر محافظة المقيّم.');
  if (v.user_id != null) need(one(db, "SELECT id FROM users WHERE id=? AND role<>'system' AND deleted_at IS NULL", v.user_id), 'INVALID', 'الحساب المربوط غير موجود.');
  return v;
}
const dupCert = (e) => { if (String(e?.message).includes('UNIQUE')) fail('DUPLICATE', 'رقم الاعتماد أو الحساب مربوط بمقيّم آخر.'); throw e; };
export function listAssessors(db, user) {
  d.requireRole(user, 'manage');
  return all(db, `SELECT s.*, u.name user_name, (SELECT COUNT(*) FROM bookings b WHERE b.assessor_id=s.id AND b.status='assessing') open_jobs,
    (SELECT COUNT(*) FROM bookings b WHERE b.assessor_id=s.id AND b.auction_id IS NOT NULL) done_jobs FROM assessors s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.active DESC, s.governorate, s.name`);
}
export function createAssessor(db, actor, b, now) {
  d.requireRole(actor, 'manage');
  const v = assessorData(db, b);
  try {
    const id = Number(run(db, 'INSERT INTO assessors (name,cert_no,phone,governorate,area,kinds,user_id,active,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      v.name, v.cert_no, v.phone, v.governorate, v.area, v.kinds, v.user_id, v.active, v.note, now).lastInsertRowid);
    d.audit(db, actor, 'assessor.create', 'assessor', id, { cert_no: v.cert_no }, now);
    return one(db, 'SELECT * FROM assessors WHERE id=?', id);
  } catch (e) { return dupCert(e); }
}
export function updateAssessor(db, actor, id, b, now) {
  d.requireRole(actor, 'manage');
  const old = one(db, 'SELECT * FROM assessors WHERE id=?', id) ?? fail('NOT_FOUND', 'المقيّم غير موجود', 404);
  const v = assessorData(db, b, old);
  try {
    run(db, 'UPDATE assessors SET name=?,cert_no=?,phone=?,governorate=?,area=?,kinds=?,user_id=?,active=?,note=? WHERE id=?', v.name, v.cert_no, v.phone, v.governorate, v.area, v.kinds, v.user_id, v.active, v.note, id);
  } catch (e) { dupCert(e); }
  d.audit(db, actor, 'assessor.update', 'assessor', id, { active: v.active }, now);
  return one(db, 'SELECT * FROM assessors WHERE id=?', id);
}
// الحذف للمدير: الحجوزات التي عنده ولم تُقيَّم تعود إلى «تم الاتصال» لتُسند لغيره
export function deleteAssessor(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  return tx(db, () => {
    const s = one(db, 'SELECT * FROM assessors WHERE id=?', id) ?? fail('NOT_FOUND', 'المقيّم غير موجود', 404);
    run(db, "UPDATE bookings SET status='contacted', updated_at=? WHERE assessor_id=? AND status='assessing'", now, id);
    run(db, 'UPDATE bookings SET assessor_id=NULL WHERE assessor_id=?', id);
    run(db, 'DELETE FROM assessors WHERE id=?', id);
    d.audit(db, actor, 'assessor.delete', 'assessor', id, { name: s.name, cert_no: s.cert_no }, now);
    return { ok: true };
  });
}

// ───────── الحجوزات ─────────
function bookingData(b, old = {}) {
  const pick = (k) => (b[k] !== undefined ? b[k] : old[k]);
  const v = {
    seller_name: txt(pick('seller_name'), 80), phone: txt(pick('phone'), 30), sale_type: pick('sale_type'), category: pick('category'),
    species: pick('category') === 'livestock' ? pick('species') ?? null : null, quantity: txt(pick('quantity'), 60), governorate: pick('governorate'),
    village: txt(pick('village'), 80), preferred: txt(pick('preferred'), 80), note: txt(pick('note'), 500),
  };
  need(v.seller_name && v.seller_name.length >= 2, 'INVALID', 'اكتب اسم البائع.');
  need(v.phone && v.phone.replace(/\D/g, '').length >= 7, 'INVALID', 'اكتب رقم جوال صحيحًا يتصل عليه فريق البيزار.');
  need(v.sale_type in SALE_TYPES, 'INVALID', 'اختر نوع البيع.');
  need(v.category in CATS, 'INVALID', 'اختر ما تريد بيعه.');
  need(v.category !== 'livestock' || d.SPECIES.includes(v.species), 'INVALID', 'اختر نوع المواشي.');
  need(!['stud', 'yard'].includes(v.sale_type) || v.category === 'livestock', 'INVALID', 'التربية وسوق الحلال للمواشي فقط.');
  need(v.quantity, 'INVALID', 'اكتب العدد أو الكمية.');
  need(d.GOVERNORATES.includes(v.governorate), 'INVALID', 'اختر المحافظة.');
  return v;
}
export function createBooking(db, user, b, now) {
  d.requireUser(user);
  const staff = isManage(user);
  const v = bookingData({ seller_name: user.name, phone: user.phone, ...b });
  const sellerId = staff ? (b.seller_id ? +b.seller_id : null) : user.id; // الموظف يحجز عن بائع ورقي، ويربط حسابه لاحقًا
  if (sellerId) need(one(db, "SELECT id FROM users WHERE id=? AND role<>'system' AND deleted_at IS NULL", sellerId), 'INVALID', 'حساب البائع غير موجود.');
  if (!staff) need(one(db, "SELECT COUNT(*) n FROM bookings WHERE seller_id=? AND status IN ('new','contacted','assessing')", user.id).n < 5, 'LIMIT', 'عندك خمسة حجوزات قائمة. انتظر حتى نتابعها.');
  const id = Number(run(db, `INSERT INTO bookings (seller_id,seller_name,phone,sale_type,category,species,quantity,governorate,village,preferred,note,status,created_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'new',?,?,?)`, sellerId, v.seller_name, v.phone, v.sale_type, v.category, v.species, v.quantity, v.governorate, v.village, v.preferred, v.note, user.id, now, now).lastInsertRowid);
  d.audit(db, user, 'booking.create', 'booking', id, { sale_type: v.sale_type }, now);
  if (sellerId) d.notify(db, sellerId, `استلمنا حجزك رقم ${id}`, 'سيتصل بك فريق البيزار لتحديد موعد المعاينة والبيع.', '#/book', now);
  return getBooking(db, user, id);
}
const VIEW = `SELECT b.*, s.name assessor_name, s.cert_no assessor_cert, s.phone assessor_phone, s.user_id assessor_user_id, a.status auction_status, u.name seller_account
  FROM bookings b LEFT JOIN assessors s ON s.id=b.assessor_id LEFT JOIN auctions a ON a.id=b.auction_id LEFT JOIN users u ON u.id=b.seller_id`;
const shape = (x, user) => {
  const stage = stageOf(x, x.auction_status);
  const staff = isManage(user);
  return { ...x, stage, stage_label: STAGES[stage], sale_type_label: SALE_TYPES[x.sale_type], category_label: CATS[x.category],
    staff_note: staff ? x.staff_note : undefined, mine_as_assessor: !!user && x.assessor_user_id === user.id };
};
export function getBooking(db, user, id) {
  d.requireUser(user);
  const x = one(db, `${VIEW} WHERE b.id=?`, id) ?? fail('NOT_FOUND', 'الحجز غير موجود', 404);
  need(isManage(user) || x.seller_id === user.id || x.assessor_user_id === user.id, 'NOT_FOUND', 'الحجز غير موجود', 404);
  return shape(x, user);
}
// الموظف يرى الكل، والمقيّم ما أُسند إليه، والبائع حجوزاته
export function listBookings(db, user) {
  d.requireUser(user);
  const rows = isManage(user) ? all(db, `${VIEW} ORDER BY (b.status IN ('new','contacted','assessing')) DESC, b.id DESC`)
    : all(db, `${VIEW} WHERE b.seller_id=? OR s.user_id=? ORDER BY b.id DESC`, user.id, user.id);
  return { bookings: rows.map((x) => shape(x, user)), assessor: myAssessor(db, user), sale_types: SALE_TYPES, categories: CATS, stages: STAGES, governorates: d.GOVERNORATES };
}
// تعديل كامل للإدارة والتشغيل: البيانات، والحالة، والمقيّم، وموعد البيع، وربط حساب البائع
export function updateBooking(db, actor, id, b, now) {
  d.requireRole(actor, 'manage');
  return tx(db, () => {
    const old = one(db, 'SELECT * FROM bookings WHERE id=?', id) ?? fail('NOT_FOUND', 'الحجز غير موجود', 404);
    const v = bookingData(b, old);
    let status = b.status ?? old.status, assessor = b.assessor_id !== undefined ? (b.assessor_id ? +b.assessor_id : null) : old.assessor_id;
    need(['new', 'contacted', 'assessing', 'assessed', 'cancelled'].includes(status), 'INVALID', 'حالة غير صحيحة.');
    if (assessor) need(one(db, 'SELECT id FROM assessors WHERE id=? AND active=1', assessor), 'INVALID', 'المقيّم غير موجود أو موقوف.');
    if (assessor && assessor !== old.assessor_id && ['new', 'contacted'].includes(status)) status = 'assessing'; // الإسناد ينقل الحجز إلى المقيّم
    if (!assessor && status === 'assessing') status = 'contacted';
    if (old.auction_id && status !== 'cancelled') status = 'assessed'; // بعد التقييم تتبع المرحلة حالة العرض
    need(status !== 'assessed' || old.auction_id, 'INVALID', '«قُيّم» تأتي من المقيّم عند رفع البيانات.');
    const sellerId = b.seller_id !== undefined ? (b.seller_id ? +b.seller_id : null) : old.seller_id;
    if (sellerId) need(one(db, "SELECT id FROM users WHERE id=? AND role<>'system' AND deleted_at IS NULL", sellerId), 'INVALID', 'حساب البائع غير موجود.');
    const saleDate = b.sale_date !== undefined ? txt(b.sale_date, 40) : old.sale_date;
    run(db, `UPDATE bookings SET seller_id=?,seller_name=?,phone=?,sale_type=?,category=?,species=?,quantity=?,governorate=?,village=?,preferred=?,note=?,
      status=?,assessor_id=?,sale_date=?,staff_note=?,cancel_reason=?,updated_at=? WHERE id=?`,
      sellerId, v.seller_name, v.phone, v.sale_type, v.category, v.species, v.quantity, v.governorate, v.village, v.preferred, v.note,
      status, assessor, saleDate, b.staff_note !== undefined ? txt(b.staff_note, 500) : old.staff_note, status === 'cancelled' ? txt(b.cancel_reason ?? old.cancel_reason, 200) : null, now, id);
    d.audit(db, actor, 'booking.update', 'booking', id, { status, assessor_id: assessor }, now);
    if (sellerId && assessor && assessor !== old.assessor_id) {
      const s = one(db, 'SELECT name, phone FROM assessors WHERE id=?', assessor);
      d.notify(db, sellerId, `حجزك رقم ${id}: المقيّم ${s.name}`, `سيتصل بك المقيّم${s.phone ? ` من الرقم ${s.phone}` : ''} لموعد المعاينة.`, '#/book', now);
    }
    if (sellerId && saleDate && saleDate !== old.sale_date) d.notify(db, sellerId, `حجزك رقم ${id}: موعد البيع`, `ثُبّت موعد البيع: ${saleDate}.`, '#/book', now);
    const s = assessor && assessor !== old.assessor_id ? one(db, 'SELECT user_id FROM assessors WHERE id=?', assessor) : null;
    if (s?.user_id) d.notify(db, s.user_id, `حجز جديد عندك رقم ${id}`, `${v.seller_name}، ${v.quantity}، ${v.governorate}${v.village ? `، ${v.village}` : ''}.`, '#/book', now);
    return getBooking(db, actor, id);
  });
}
// الحذف للمدير. العرض الذي نشأ منه يبقى، وتديره الإدارة من صفحته
export function deleteBooking(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  const x = one(db, 'SELECT * FROM bookings WHERE id=?', id) ?? fail('NOT_FOUND', 'الحجز غير موجود', 404);
  run(db, 'DELETE FROM bookings WHERE id=?', id);
  d.audit(db, actor, 'booking.delete', 'booking', id, { seller_name: x.seller_name, auction_id: x.auction_id }, now);
  return { ok: true };
}
// البائع يلغي حجزه قبل التقييم
export function cancelMyBooking(db, user, id, now) {
  d.requireUser(user);
  const x = one(db, 'SELECT * FROM bookings WHERE id=?', id);
  need(x && x.seller_id === user.id, 'NOT_FOUND', 'الحجز غير موجود', 404);
  need(['new', 'contacted', 'assessing'].includes(x.status), 'BAD_STATE', 'لا يُلغى الحجز بعد التقييم. ألغِ العرض من صفحته.');
  run(db, "UPDATE bookings SET status='cancelled', cancel_reason='ألغاه البائع', updated_at=? WHERE id=?", now, id);
  d.audit(db, user, 'booking.cancel', 'booking', id, null, now);
  return getBooking(db, user, id);
}

// المقيّم يرفع بيانات المعاينة فيتحول الحجز إلى عرض ينتظر اعتماد التشغيل. الصور والوثائق تُرفع بعدها من صفحة العرض
export function submitAssessment(db, user, id, a, now) {
  d.requireUser(user);
  return tx(db, () => {
    const x = one(db, `${VIEW} WHERE b.id=?`, id) ?? fail('NOT_FOUND', 'الحجز غير موجود', 404);
    need(isManage(user) || (x.assessor_user_id === user.id && myAssessor(db, user)?.id === x.assessor_id), 'FORBIDDEN', 'يرفع التقييم المقيّم المسند إليه الحجز أو التشغيل.', 403);
    need(x.status === 'assessing' && !x.auction_id, 'BAD_STATE', 'الحجز ليس عند المقيّم، أو قُيّم من قبل.');
    need(x.seller_id, 'NO_SELLER', 'البائع بلا حساب في البيزار. يربط التشغيل حسابه أولًا (طلب الحساب الورقي BZ-R01).');
    const cat = x.category === 'other' ? 'other' : x.category;
    const aid = d.insertAuction(db, x.seller_id, {
      mode: a.mode === 'auction' ? 'auction' : 'fixed', title: a.title, category: cat, species: x.species, breed: a.breed, sex: a.sex, age_months: a.age_months, avg_weight_kg: a.avg_weight_kg,
      health_note: a.health_note, quantity_milli: a.quantity_milli, unit: a.unit, price_basis: a.price_basis, bag_weight_kg: a.bag_weight_kg, currency: a.currency,
      start_price: a.start_price, min_increment: a.min_increment ?? 1, reserve_price: a.reserve_price ?? null, duration_ms: a.duration_ms, location: a.location,
      inspection_at: a.inspection_at, center_id: a.center_id ?? null, asset_id: null, opportunity_id: null, relisted_from: null,
    }, 'pending', now);
    run(db, 'UPDATE auctions SET stud=?, yard=? WHERE id=?', x.sale_type === 'stud' ? 1 : 0, x.sale_type === 'yard' ? 1 : 0, aid); // نوع البيع يحدد الرسم في جدول الرسوم
    run(db, "UPDATE bookings SET status='assessed', auction_id=?, updated_at=? WHERE id=?", aid, now, id);
    d.audit(db, user, 'booking.assess', 'booking', id, { auction_id: aid }, now);
    d.notify(db, x.seller_id, `قُيّمت بضاعتك (حجز ${id})`, 'رفع المقيّم بيانات المعاينة. ينشر البيزار العرض بعد اعتماده.', `#/auctions/${aid}`, now);
    return { booking: getBooking(db, user, id), auction_id: aid };
  });
}
