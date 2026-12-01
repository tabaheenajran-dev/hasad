// ٤) تأجير المعدات الزراعية، ٥) سوق العمالة الموسمية، ٦) البيطري المتنقل.
// صاحب الخدمة يعرضها بسعره، والزبون يحجز، فيقبل صاحب الخدمة، ثم يدفع الزبون ويُحجز المال لدى البيزار حتى ينجز العمل ويؤكده الزبون.
// نسبة المنصة لكل نوع تضعها الإدارة (فارغة = صفر). البيطري لا يظهر حتى تعتمد الإدارة ترخيصه.
import { tx } from './db.js';
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isManage, isAdmin, CURS, isMoney, DAY, transfer, setting, setSetting } from './xcommon.js';

export const KINDS = { equipment: 'تأجير المعدات', labor: 'العمالة الموسمية', vet: 'البيطري المتنقل', agri: 'المهندس الزراعي' };
// المهن المرخّصة: حساب من نوعها، ورقم ترخيص تعتمده الإدارة، والعمل في المحافظة المسجلة فقط
export const LICENSED = { vet: { account: 'vet', who: 'طبيب بيطري', lic: 'رقم ترخيص مزاولة المهنة البيطرية' }, agri: { account: 'agri', who: 'مهندس زراعي', lic: 'رقم العضوية في نقابة المهندسين الزراعيين' } };
export const SUBTYPES = {
  equipment: { tractor: 'جرار', harvester: 'حصادة', baler: 'مكبس تبن', plough: 'محراث أو ديسك', seeder: 'بذّارة', sprayer: 'رشّاش', pump: 'مضخة ري', trailer: 'مقطورة أو صهريج', other: 'أخرى' },
  labor: { shepherd: 'راعٍ', harvester: 'حصّاد', shearer: 'جزّاز صوف', olive: 'قطاف زيتون', farmhand: 'عامل زراعي', driver: 'سائق', other: 'أخرى' },
  vet: { visit: 'زيارة للمزرعة', vaccination: 'تلقيح', surgery: 'جراحة وولادة متعسرة', consult: 'استشارة' },
  agri: { visit: 'زيارة ميدانية للأرض', soil: 'تحليل تربة وتوصية تسميد', pest: 'تشخيص آفات وأمراض ووصفة علاج', irrigation: 'تصميم شبكة ري', plan: 'خطة زراعة واستشارة', greenhouse: 'بيوت بلاستيكية' },
};
export const UNITS = { day: 'اليوم', hour: 'الساعة', head: 'الرأس', visit: 'الزيارة', dunum: 'الدونم' };
export const STATUS = { requested: 'بانتظار موافقة صاحب الخدمة', accepted: 'مقبول، بانتظار الدفع', paid: 'مدفوع ومحجوز', done: 'أُنجز، بانتظار تأكيدك', completed: 'مكتمل', rejected: 'مرفوض', cancelled: 'ملغى', disputed: 'اعتراض عند الإدارة', resolved: 'حُسم الاعتراض' };
const listing = (db, id) => one(db, 'SELECT * FROM svc_listings WHERE id=?', id) ?? fail('NOT_FOUND', 'الخدمة غير موجودة', 404);
const booking = (db, id) => one(db, 'SELECT * FROM svc_bookings WHERE id=?', id) ?? fail('NOT_FOUND', 'الحجز غير موجود', 404);
export const feeBps = (db, kind) => setting(db, `svc_fee_bps_${kind}`) ?? 0;
export function setFees(db, actor, b, now) {
  d.requireRole(actor, 'money');
  for (const k of Object.keys(KINDS)) if (b[k] !== undefined) { const v = b[k] === null || b[k] === '' ? null : +b[k]; need(v === null || (Number.isInteger(v) && v >= 0 && v <= 3000), 'INVALID', 'النسبة بين 0 و30%.'); setSetting(db, `svc_fee_bps_${k}`, v); }
  d.audit(db, actor, 'svc.fees', 'settings', null, b, now);
  return Object.fromEntries(Object.keys(KINDS).map((k) => [k, setting(db, `svc_fee_bps_${k}`)]));
}

function listingData(b, old = {}) {
  const pick = (k) => (b[k] !== undefined ? b[k] : old[k]);
  const v = { kind: old.kind ?? b.kind, title: txt(pick('title'), 80), subtype: pick('subtype'), description: txt(pick('description'), 600), governorate: pick('governorate'), village: txt(pick('village'), 80),
    rate: pick('rate'), rate_unit: pick('rate_unit'), currency: pick('currency'), with_operator: pick('with_operator') ? 1 : 0, license_no: txt(pick('license_no'), 40), phone: txt(pick('phone'), 30),
    active: pick('active') === undefined ? 1 : pick('active') ? 1 : 0 };
  need(v.kind in KINDS, 'INVALID', 'اختر نوع الخدمة.');
  need(v.subtype in SUBTYPES[v.kind], 'INVALID', 'اختر التصنيف.');
  need(v.title && v.title.length >= 3, 'INVALID', 'اكتب عنوانًا واضحًا.');
  need(d.GOVERNORATES.includes(v.governorate), 'INVALID', 'اختر المحافظة.');
  need(isMoney(v.rate) && v.rate_unit in UNITS && CURS.includes(v.currency), 'INVALID', 'اكتب سعرك والوحدة والعملة.');
  need(!LICENSED[v.kind] || v.license_no, 'INVALID', `اكتب ${LICENSED[v.kind]?.lic}.`);
  return v;
}
export function saveListing(db, user, id, b, now) {
  d.requireUser(user);
  const lk = LICENSED[id ? listing(db, id).kind : b.kind];
  if (lk && !isManage(user)) need(user.account_type === lk.account, 'NOT_LICENSED', `هذه الخدمة لحساب «${lk.who}». غيّر نوع حسابك من «بياناتي» أو سجّل حسابًا جديدًا.`, 403);
  const old = id ? listing(db, id) : {};
  if (id) need(old.owner_id === user.id || isManage(user), 'FORBIDDEN', 'لصاحب الخدمة أو الإدارة.', 403);
  const v = listingData(b, old);
  if (id) {
    const relicense = !!LICENSED[v.kind] && v.license_no !== old.license_no && !isManage(user); // ترخيص جديد يعود للمراجعة
    run(db, 'UPDATE svc_listings SET title=?,subtype=?,description=?,governorate=?,village=?,rate=?,rate_unit=?,currency=?,with_operator=?,license_no=?,phone=?,active=?,approved=? WHERE id=?',
      v.title, v.subtype, v.description, v.governorate, v.village, v.rate, v.rate_unit, v.currency, v.with_operator, v.license_no, v.phone, v.active, relicense ? 0 : old.approved, id);
  } else id = Number(run(db, 'INSERT INTO svc_listings (kind,owner_id,title,subtype,description,governorate,village,rate,rate_unit,currency,with_operator,license_no,phone,active,approved,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    v.kind, user.id, v.title, v.subtype, v.description, v.governorate, v.village, v.rate, v.rate_unit, v.currency, v.with_operator, v.license_no, v.phone, v.active, LICENSED[v.kind] ? 0 : 1, now).lastInsertRowid);
  d.audit(db, user, 'svc.listing.save', 'svc_listing', id, { kind: v.kind }, now);
  return viewListing(db, id);
}
export function approveListing(db, actor, id, ok, now) {
  d.requireRole(actor, 'manage');
  const l = listing(db, id);
  run(db, 'UPDATE svc_listings SET approved=? WHERE id=?', ok ? 1 : 0, id);
  d.audit(db, actor, 'svc.listing.approve', 'svc_listing', id, { ok }, now);
  d.notify(db, l.owner_id, ok ? 'اعتُمدت خدمتك' : 'أوقفت الإدارة خدمتك', l.title, '#/services', now);
  return viewListing(db, id);
}
export function deleteListing(db, user, id, now) {
  const l = listing(db, id);
  need(user && (l.owner_id === user.id || isAdmin(user)), 'FORBIDDEN', 'لصاحب الخدمة أو المدير.', 403);
  need(!one(db, "SELECT 1 FROM svc_bookings WHERE listing_id=? AND status IN ('requested','accepted','paid','done','disputed')", id), 'BAD_STATE', 'على الخدمة حجوزات قائمة. أنهِها أولًا، أو أوقف الخدمة.');
  if (one(db, 'SELECT 1 FROM svc_bookings WHERE listing_id=?', id)) run(db, 'UPDATE svc_listings SET active=0 WHERE id=?', id);
  else run(db, 'DELETE FROM svc_listings WHERE id=?', id);
  d.audit(db, user, 'svc.listing.delete', 'svc_listing', id, null, now);
  return { ok: true };
}
const viewListing = (db, id) => { const l = listing(db, id), r = one(db, "SELECT AVG(stars) a, COUNT(stars) n, SUM(status='completed') done FROM svc_bookings WHERE listing_id=?", id);
  return { ...l, owner: one(db, 'SELECT name FROM users WHERE id=?', l.owner_id)?.name, kind_label: KINDS[l.kind], subtype_label: SUBTYPES[l.kind][l.subtype], unit_label: UNITS[l.rate_unit], rating: r.n ? Math.round(r.a * 10) / 10 : null, ratings: r.n, completed: r.done ?? 0 }; };
export function listListings(db, user, { kind, governorate } = {}) {
  const staff = isManage(user), w = [], a = [];
  if (kind) { w.push('kind=?'); a.push(kind); }
  if (governorate) { w.push('governorate=?'); a.push(governorate); }
  if (!staff) { w.push('((active=1 AND approved=1) OR owner_id=?)'); a.push(user?.id ?? 0); }
  return all(db, `SELECT id FROM svc_listings ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY approved, id DESC`, ...a).map((x) => viewListing(db, x.id));
}

// ───────── الحجز ─────────
export function requestBooking(db, user, b, now) {
  d.requireUser(user);
  const l = listing(db, +b.listing_id);
  need(l.active && l.approved, 'UNAVAILABLE', 'الخدمة غير متاحة.');
  need(l.owner_id !== user.id, 'INVALID', 'لا تحجز خدمتك.');
  const units = +b.units, start = +b.start_date;
  need(Number.isInteger(units) && units >= 1 && units <= 10_000, 'INVALID', `اكتب عدد ${UNITS[l.rate_unit]}.`);
  need(Number.isInteger(start) && start >= now - DAY, 'INVALID', 'اختر موعد البدء.');
  const id = Number(run(db, 'INSERT INTO svc_bookings (listing_id,client_id,provider_id,start_date,units,total,currency,place,note,fee_bps,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    l.id, user.id, l.owner_id, start, units, l.rate * units, l.currency, txt(b.place, 120), txt(b.note, 300), feeBps(db, l.kind), now).lastInsertRowid);
  d.notify(db, l.owner_id, `طلب حجز: ${l.title}`, `${units} × ${UNITS[l.rate_unit]}، من ${new Date(start).toISOString().slice(0, 10)}. اقبله أو ارفضه.`, '#/services', now);
  d.audit(db, user, 'svc.book', 'svc_booking', id, null, now);
  return viewBooking(db, user, id);
}
const guard = (bk, user, who) => need(user && (who === 'provider' ? bk.provider_id === user.id : who === 'client' ? bk.client_id === user.id : bk.client_id === user.id || bk.provider_id === user.id) , 'FORBIDDEN', 'ليس حجزك.', 403);
export function respond(db, user, id, accept, now) {
  const bk = booking(db, id); guard(bk, user, 'provider');
  need(bk.status === 'requested', 'BAD_STATE', 'رُدّ على الطلب من قبل.');
  run(db, 'UPDATE svc_bookings SET status=?, closed_at=? WHERE id=?', accept ? 'accepted' : 'rejected', accept ? null : now, id);
  d.notify(db, bk.client_id, accept ? 'قُبل حجزك، ادفع لتثبيته' : 'اعتذر صاحب الخدمة', `الحجز رقم ${id}.`, '#/services', now);
  return viewBooking(db, user, id);
}
export function payBooking(db, user, id, now) {
  return tx(db, () => {
    const bk = booking(db, id); guard(bk, user, 'client');
    need(bk.status === 'accepted', 'BAD_STATE', 'يُدفع الحجز بعد قبوله.');
    transfer(db, user.id, d.holdId(db), bk.currency, bk.total, 'svc_hold', `svc:${id}:hold`, now);
    run(db, "UPDATE svc_bookings SET status='paid' WHERE id=?", id);
    d.notify(db, bk.provider_id, 'دُفع الحجز', `الحجز رقم ${id} مدفوع ومحجوز لدى البيزار، ويصلك بعد إنجاز العمل وتأكيد الزبون.`, '#/services', now);
    return viewBooking(db, user, id);
  });
}
export function markDone(db, user, id, now) {
  const bk = booking(db, id); guard(bk, user, 'provider');
  need(bk.status === 'paid', 'BAD_STATE', 'العمل غير مدفوع بعد.');
  run(db, "UPDATE svc_bookings SET status='done', done_at=? WHERE id=?", now, id);
  d.notify(db, bk.client_id, 'أُنجز العمل، أكّده', `الحجز رقم ${id}. إن لم تؤكد ولم تعترض خلال 48 ساعة يُعتبر مؤكدًا.`, '#/services', now);
  return viewBooking(db, user, id);
}
function settle(db, bk, now) {
  const fee = Math.round((bk.total * bk.fee_bps) / 10000);
  transfer(db, d.holdId(db), bk.provider_id, bk.currency, bk.total - fee, 'svc_pay', `svc:${bk.id}:pay`, now);
  transfer(db, d.holdId(db), d.REVENUE_ID, bk.currency, fee, 'svc_fee', `svc:${bk.id}:fee`, now);
  run(db, "UPDATE svc_bookings SET status='completed', fee=?, closed_at=? WHERE id=?", fee, now, bk.id);
  d.notify(db, bk.provider_id, 'وصلك أجر العمل', `الحجز رقم ${bk.id}: ${d.moneyText(db, bk.total - fee, bk.currency)}.`, '#/services', now);
}
export function confirm(db, user, id, b, now) {
  return tx(db, () => {
    const bk = booking(db, id); guard(bk, user, 'client');
    need(bk.status === 'done', 'BAD_STATE', 'لم يُعلَن إنجاز العمل بعد.');
    settle(db, bk, now);
    if (b?.stars) rate(db, user, id, b, now);
    return viewBooking(db, user, id);
  });
}
export function autoComplete(db, now) {
  for (const bk of all(db, "SELECT * FROM svc_bookings WHERE status='done' AND done_at<=?", now - 48 * 3600 * 1000)) tx(db, () => settle(db, bk, now));
}
export function rate(db, user, id, b, now) {
  const bk = booking(db, id); guard(bk, user, 'client');
  need(bk.status === 'completed', 'BAD_STATE', 'التقييم بعد اكتمال العمل.');
  const s = +b.stars; need(Number.isInteger(s) && s >= 1 && s <= 5, 'INVALID', 'التقييم من 1 إلى 5.');
  run(db, 'UPDATE svc_bookings SET stars=?, review=? WHERE id=?', s, txt(b.review, 300), id);
  return viewBooking(db, user, id);
}
// الإلغاء: الزبون قبل الدفع، أو بعده قبل يوم البدء باسترداد كامل؛ وصاحب الخدمة قبل الإنجاز باسترداد كامل للزبون
export function cancelBooking(db, user, id, reason, now) {
  return tx(db, () => {
    const bk = booking(db, id); guard(bk, user);
    need(['requested', 'accepted', 'paid'].includes(bk.status), 'BAD_STATE', 'لا يُلغى الآن. اعترض إن كان هناك خلاف.');
    if (bk.status === 'paid' && user.id === bk.client_id) need(now < bk.start_date, 'BAD_STATE', 'بدأ موعد العمل. اعترض إن لم يحضر صاحب الخدمة.');
    if (bk.status === 'paid') transfer(db, d.holdId(db), bk.client_id, bk.currency, bk.total, 'svc_refund', `svc:${id}:refund`, now);
    run(db, "UPDATE svc_bookings SET status='cancelled', refund=?, reason=?, closed_at=? WHERE id=?", bk.status === 'paid' ? bk.total : 0, txt(reason, 300), now, id);
    d.notify(db, user.id === bk.client_id ? bk.provider_id : bk.client_id, `أُلغي الحجز رقم ${id}`, txt(reason, 300) ?? '', '#/services', now);
    return viewBooking(db, user, id);
  });
}
export function dispute(db, user, id, reason, now) {
  const bk = booking(db, id); guard(bk, user);
  need(['paid', 'done'].includes(bk.status), 'BAD_STATE', 'الاعتراض على حجز مدفوع.');
  need(txt(reason, 300), 'INVALID', 'اكتب سبب الاعتراض.');
  run(db, "UPDATE svc_bookings SET status='disputed', reason=? WHERE id=?", txt(reason, 300), id);
  d.audit(db, user, 'svc.dispute', 'svc_booking', id, { reason }, now);
  return viewBooking(db, user, id);
}
// الحسم للمدير: يرد ما يراه للزبون، والباقي لصاحب الخدمة بعد نسبة المنصة
export function resolve(db, actor, id, refund, note, now) {
  d.requireRole(actor, 'admin');
  return tx(db, () => {
    const bk = booking(db, id);
    need(bk.status === 'disputed', 'BAD_STATE', 'لا اعتراض قائم.');
    need(Number.isInteger(refund) && refund >= 0 && refund <= bk.total, 'INVALID', 'مبلغ الرد بين صفر وقيمة الحجز.');
    const rest = bk.total - refund, fee = Math.round((rest * bk.fee_bps) / 10000);
    transfer(db, d.holdId(db), bk.client_id, bk.currency, refund, 'svc_refund', `svc:${id}:resolve-refund`, now);
    transfer(db, d.holdId(db), bk.provider_id, bk.currency, rest - fee, 'svc_pay', `svc:${id}:resolve-pay`, now);
    transfer(db, d.holdId(db), d.REVENUE_ID, bk.currency, fee, 'svc_fee', `svc:${id}:resolve-fee`, now);
    run(db, "UPDATE svc_bookings SET status='resolved', refund=?, fee=?, reason=COALESCE(reason,'') || ? , closed_at=? WHERE id=?", refund, fee, note ? ` — الحسم: ${txt(note, 200)}` : '', now, id);
    d.audit(db, actor, 'svc.resolve', 'svc_booking', id, { refund }, now);
    for (const u of [bk.client_id, bk.provider_id]) d.notify(db, u, `حُسم الاعتراض على الحجز ${id}`, txt(note, 200) ?? '', '#/services', now);
    return viewBooking(db, actor, id);
  });
}
const viewBooking = (db, user, id) => { const bk = booking(db, id), l = listing(db, bk.listing_id);
  need(user && (bk.client_id === user.id || bk.provider_id === user.id || isManage(user)), 'NOT_FOUND', 'الحجز غير موجود', 404);
  const contact = ['accepted', 'paid', 'done', 'completed', 'disputed', 'resolved'].includes(bk.status);
  return { ...bk, status_label: STATUS[bk.status], listing: { id: l.id, title: l.title, kind: l.kind, unit_label: UNITS[l.rate_unit], rate: l.rate },
    client: one(db, 'SELECT name FROM users WHERE id=?', bk.client_id)?.name, provider: one(db, 'SELECT name FROM users WHERE id=?', bk.provider_id)?.name,
    provider_phone: contact ? l.phone : null, mine_as: bk.client_id === user.id ? 'client' : bk.provider_id === user.id ? 'provider' : 'staff' }; };
export function myBookings(db, user) {
  d.requireUser(user);
  const rows = isManage(user) ? all(db, "SELECT id FROM svc_bookings ORDER BY (status IN ('requested','accepted','paid','done','disputed')) DESC, id DESC LIMIT 300")
    : all(db, 'SELECT id FROM svc_bookings WHERE client_id=? OR provider_id=? ORDER BY id DESC', user.id, user.id);
  return rows.map((r) => viewBooking(db, user, r.id));
}

// ───────── الطلب العكسي: المزارع يطلب حصادة أو جرارًا أو عاملًا أو بيطريًا، وأصحاب الخدمة يرسلون عروض أسعار ─────────
export const RSTATUS = { open: 'مفتوح لعروض الأسعار', accepted: 'اختير عرض', cancelled: 'ملغى', expired: 'انتهى موعده' };
const req = (db, id) => one(db, 'SELECT * FROM svc_requests WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
export function postRequest(db, user, b, now) {
  d.requireUser(user);
  need(b.kind in KINDS && b.subtype in SUBTYPES[b.kind], 'INVALID', 'اختر ما تحتاجه.');
  need(d.GOVERNORATES.includes(b.governorate), 'INVALID', 'اختر المحافظة.');
  const units = +b.units, start = +b.start_date;
  need(Number.isInteger(units) && units >= 1 && units <= 10_000 && b.rate_unit in UNITS, 'INVALID', 'اكتب المدة أو العدد ووحدته.');
  need(Number.isInteger(start) && start >= now - DAY, 'INVALID', 'اختر موعد البدء.');
  need(CURS.includes(b.currency), 'INVALID', 'اختر العملة.');
  const budget = b.budget == null || b.budget === '' ? null : +b.budget;
  need(budget === null || isMoney(budget), 'INVALID', 'السعر المقترح غير صحيح.');
  need(one(db, "SELECT COUNT(*) n FROM svc_requests WHERE client_id=? AND status='open'", user.id).n < 10, 'LIMIT', 'عندك عشرة طلبات مفتوحة.');
  const id = Number(run(db, 'INSERT INTO svc_requests (kind,subtype,client_id,governorate,village,place,start_date,units,rate_unit,budget,currency,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    b.kind, b.subtype, user.id, b.governorate, txt(b.village, 80), txt(b.place, 120), start, units, b.rate_unit, budget, b.currency, txt(b.note, 300), now).lastInsertRowid);
  // يُبلَّغ أصحاب الخدمة المعتمدون من التصنيف نفسه في المحافظة نفسها
  for (const p of all(db, 'SELECT DISTINCT owner_id FROM svc_listings WHERE kind=? AND subtype=? AND governorate=? AND active=1 AND approved=1 AND owner_id<>?', b.kind, b.subtype, b.governorate, user.id))
    d.notify(db, p.owner_id, `مطلوب ${SUBTYPES[b.kind][b.subtype]} في ${txt(b.village, 80) ?? b.governorate}`, `${units} × ${UNITS[b.rate_unit]} من ${new Date(start).toISOString().slice(0, 10)}. أرسل عرض سعرك.`, '#/services', now);
  d.audit(db, user, 'svc.request', 'svc_request', id, null, now);
  return viewRequest(db, user, id);
}
export function makeOffer(db, user, id, b, now) {
  d.requireUser(user);
  const r = req(db, id);
  need(r.status === 'open' && r.start_date > now - DAY, 'CLOSED', 'الطلب مغلق.');
  need(r.client_id !== user.id, 'INVALID', 'لا تعرض على طلبك.');
  // البيطري يعرض على طلبات منطقته فقط: خدمة معتمدة في محافظة الطلب نفسها
  const l = one(db, `SELECT * FROM svc_listings WHERE owner_id=? AND kind=? AND active=1 AND approved=1 ${LICENSED[r.kind] ? 'AND governorate=?' : ''} ORDER BY (governorate=?) DESC, (subtype=?) DESC, id LIMIT 1`,
    user.id, r.kind, ...(LICENSED[r.kind] ? [r.governorate] : []), r.governorate, r.subtype);
  if (!l && LICENSED[r.kind] && one(db, 'SELECT 1 FROM svc_listings WHERE owner_id=? AND kind=? AND approved=1', user.id, r.kind)) fail('OUT_OF_AREA', `هذا الطلب في ${r.governorate}، خارج منطقتك المسجلة.`);
  need(l, 'NO_LISTING', LICENSED[r.kind] ? `يعرض السعر ${LICENSED[r.kind].who} معتمد. سجّل خدمتك وانتظر اعتماد ترخيصك.` : 'اعرض خدمتك أولًا في هذا القسم، ثم أرسل عروض الأسعار.');
  need(isMoney(b.total), 'INVALID', 'اكتب سعرك الإجمالي للطلب كله.');
  const old = one(db, 'SELECT * FROM svc_offers WHERE request_id=? AND provider_id=?', id, user.id);
  if (old) { need(old.status === 'pending' || old.status === 'withdrawn', 'BAD_STATE', 'عرضك مقرَّر.'); run(db, "UPDATE svc_offers SET total=?, note=?, status='pending', listing_id=? WHERE id=?", b.total, txt(b.note, 300), l.id, old.id); }
  else run(db, 'INSERT INTO svc_offers (request_id,provider_id,listing_id,total,note,created_at) VALUES (?,?,?,?,?,?)', id, user.id, l.id, b.total, txt(b.note, 300), now);
  d.notify(db, r.client_id, `عرض سعر على طلبك ${id}`, `${one(db, 'SELECT name FROM users WHERE id=?', user.id).name}: ${d.moneyText(db, b.total, r.currency)}.`, '#/services', now);
  return viewRequest(db, user, id);
}
export function withdrawOffer(db, user, offerId, now) {
  const o = one(db, 'SELECT * FROM svc_offers WHERE id=?', offerId) ?? fail('NOT_FOUND', 'العرض غير موجود', 404);
  need(user && o.provider_id === user.id, 'FORBIDDEN', 'ليس عرضك.', 403);
  need(o.status === 'pending', 'BAD_STATE', 'العرض مقرَّر.');
  run(db, "UPDATE svc_offers SET status='withdrawn' WHERE id=?", offerId);
  return viewRequest(db, user, o.request_id);
}
// المزارع يختار عرضًا: يصير حجزًا مقبولًا ينتظر الدفع، وتُرفض بقية العروض
export function acceptOffer(db, user, offerId, now) {
  d.requireUser(user);
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM svc_offers WHERE id=?', offerId) ?? fail('NOT_FOUND', 'العرض غير موجود', 404), r = req(db, o.request_id);
    need(r.client_id === user.id, 'FORBIDDEN', 'ليس طلبك.', 403);
    need(r.status === 'open' && o.status === 'pending', 'BAD_STATE', 'الطلب أو العرض مغلق.');
    const l = listing(db, o.listing_id);
    const bid = Number(run(db, "INSERT INTO svc_bookings (listing_id,client_id,provider_id,start_date,units,total,currency,place,note,status,fee_bps,created_at) VALUES (?,?,?,?,?,?,?,?,?,'accepted',?,?)",
      l.id, user.id, o.provider_id, r.start_date, r.units, o.total, r.currency, txt([r.village, r.place].filter(Boolean).join('، '), 120), r.note, feeBps(db, r.kind), now).lastInsertRowid);
    run(db, "UPDATE svc_offers SET status=CASE WHEN id=? THEN 'accepted' ELSE 'declined' END WHERE request_id=? AND status='pending'", offerId, r.id);
    run(db, "UPDATE svc_requests SET status='accepted', booking_id=? WHERE id=?", bid, r.id);
    d.notify(db, o.provider_id, `اختير عرضك على الطلب ${r.id}`, 'ينتظر دفع المزارع، ثم يصلك إشعار.', '#/services', now);
    for (const x of all(db, "SELECT provider_id FROM svc_offers WHERE request_id=? AND status='declined'", r.id)) d.notify(db, x.provider_id, `اختار المزارع عرضًا آخر للطلب ${r.id}`, 'شكرًا لعرضك.', '#/services', now);
    return viewBooking(db, user, bid);
  });
}
export function cancelRequest(db, user, id, now) {
  const r = req(db, id);
  need(user && (r.client_id === user.id || isAdmin(user)), 'FORBIDDEN', 'لصاحب الطلب أو المدير.', 403);
  need(r.status === 'open', 'BAD_STATE', 'الطلب مغلق.');
  run(db, "UPDATE svc_requests SET status='cancelled' WHERE id=?", id);
  run(db, "UPDATE svc_offers SET status='declined' WHERE request_id=? AND status='pending'", id);
  return viewRequest(db, user, id);
}
export function deleteRequest(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  const r = req(db, id);
  need(r.status !== 'accepted', 'BAD_STATE', 'نشأ منه حجز. أدِر الحجز من مكانه.');
  run(db, 'DELETE FROM svc_offers WHERE request_id=?', id); run(db, 'DELETE FROM svc_requests WHERE id=?', id);
  d.audit(db, actor, 'svc.request.delete', 'svc_request', id, null, now);
  return { ok: true };
}
export function expireRequests(db, now) { run(db, "UPDATE svc_requests SET status='expired' WHERE status='open' AND start_date < ?", now - DAY); }
function viewRequest(db, user, id) {
  const r = req(db, id), own = !!user && (r.client_id === user.id || isManage(user));
  const offers = all(db, 'SELECT o.*, u.name provider FROM svc_offers o JOIN users u ON u.id=o.provider_id WHERE request_id=? ORDER BY o.total', id).map((o) => ({ ...o, listing: viewListing(db, o.listing_id) }));
  return { ...r, kind_label: KINDS[r.kind], subtype_label: SUBTYPES[r.kind][r.subtype], unit_label: UNITS[r.rate_unit], status_label: RSTATUS[r.status], client: one(db, 'SELECT name FROM users WHERE id=?', r.client_id)?.name,
    mine: !!user && r.client_id === user.id, offers: own ? offers.filter((o) => o.status !== 'withdrawn') : [], my_offer: user ? offers.find((o) => o.provider_id === user.id) ?? null : null, offers_count: offers.filter((o) => o.status === 'pending').length };
}
// الطلبات: المزارع يرى طلباته، وصاحب الخدمة يرى الطلبات المفتوحة في قسمه، والإدارة ترى الكل
export function listRequests(db, user, kind) {
  const mine = user ? all(db, 'SELECT id FROM svc_requests WHERE client_id=? ORDER BY id DESC LIMIT 100', user.id) : [];
  // طلبات البيطري تظهر لأطباء المحافظة نفسها فقط، وللإدارة كلها
  const govsOf = (k) => (user && !isManage(user) ? all(db, 'SELECT DISTINCT governorate g FROM svc_listings WHERE owner_id=? AND kind=? AND approved=1 AND active=1', user.id, k).map((x) => x.g) : null);
  const mineGovs = Object.fromEntries(Object.keys(LICENSED).map((k) => [k, govsOf(k)]));
  const open = all(db, `SELECT id, kind, governorate FROM svc_requests WHERE status='open' ${kind ? 'AND kind=?' : ''} ORDER BY start_date LIMIT 200`, ...(kind ? [kind] : []))
    .filter((x) => !LICENSED[x.kind] || !user || !mineGovs[x.kind] || mineGovs[x.kind].includes(x.governorate));
  const seen = new Set();
  return [...mine, ...open].filter((x) => !seen.has(x.id) && seen.add(x.id)).map((x) => viewRequest(db, user, x.id));
}
