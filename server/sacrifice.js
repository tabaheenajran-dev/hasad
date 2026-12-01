// ١) أضحيتك من البيزار: للسوريين في الداخل والخارج. يحجز الأضحية (أو العقيقة أو النذر) ويدفع على أقساط شهرية من محفظته،
// يُسمَّن الحيوان في المركز ويصل صاحبه وزنه وفيديو كل شهر، ثم يُذبح في موعده ويُوزَّع على أهله أو على المحتاجين مع فيديو.
// الأسعار يضعها التشغيل لكل خيار، ولا أسعار افتراضية. المال محجوز في حساب الأمانات حتى التوزيع.
import { tx } from './db.js';
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isManage, isAdmin, CURS, isMoney, DAY, transfer } from './xcommon.js';
import { registerFiles, filesOf } from './xfiles.js';

export const KINDS = { udhiya: 'أضحية', aqiqa: 'عقيقة', nadhr: 'نذر' };
export const DIST = { family: 'لأهلي', needy: 'للمحتاجين في القرية', split: 'نصفها لأهلي ونصفها للمحتاجين' };
export const STATUS = { booked: 'محجوزة، الأقساط جارية', paid: 'مدفوعة كاملة', slaughtered: 'ذُبحت', distributed: 'وُزّعت', cancelled: 'ملغاة' };
const program = (db, id) => one(db, 'SELECT * FROM sac_programs WHERE id=?', id) ?? fail('NOT_FOUND', 'البرنامج غير موجود', 404);
const order = (db, id) => one(db, 'SELECT * FROM sac_orders WHERE id=?', id) ?? fail('NOT_FOUND', 'الحجز غير موجود', 404);

// من يرى ومن يرفع: صاحب الحجز يرى، والتشغيل يرفع الفيديو والصور
registerFiles('sac_update', {
  canAdd: (db, u, id) => isManage(u) || u.role === 'warehouse',
  canSee: (db, u, id) => { const x = one(db, 'SELECT o.user_id FROM sac_updates s JOIN sac_orders o ON o.id=s.order_id WHERE s.id=?', id); return !!x && !!u && (x.user_id === u.id || isManage(u) || u.role === 'warehouse'); },
});
registerFiles('sac_order', {
  canAdd: (db, u) => isManage(u) || u.role === 'warehouse',
  canSee: (db, u, id) => { const x = one(db, 'SELECT user_id FROM sac_orders WHERE id=?', id); return !!x && !!u && (x.user_id === u.id || isManage(u) || u.role === 'warehouse'); },
});

// ───────── البرامج والخيارات (للتشغيل، والحذف للمدير) ─────────
function programData(b, old = {}) {
  const pick = (k) => (b[k] !== undefined ? b[k] : old[k]);
  const v = { kind: pick('kind'), title: txt(pick('title'), 80), currency: pick('currency'), center_id: pick('center_id') ? +pick('center_id') : null,
    event_date: pick('event_date') ? +pick('event_date') : null, booking_until: +pick('booking_until'), installments: +pick('installments') || 1,
    active: pick('active') === undefined ? 1 : pick('active') ? 1 : 0, note: txt(pick('note'), 300) };
  need(v.kind in KINDS, 'INVALID', 'اختر نوع البرنامج.');
  need(v.title && v.title.length >= 3, 'INVALID', 'اكتب عنوان البرنامج.');
  need(CURS.includes(v.currency), 'INVALID', 'العملة: دولار أو ليرة.');
  need(Number.isInteger(v.booking_until) && v.booking_until > 0, 'INVALID', 'حدّد آخر موعد للحجز.');
  need(v.kind !== 'udhiya' || (Number.isInteger(v.event_date) && v.event_date > v.booking_until), 'INVALID', 'للأضحية: موعد العيد بعد آخر موعد للحجز.');
  need(Number.isInteger(v.installments) && v.installments >= 1 && v.installments <= 12, 'INVALID', 'عدد الأقساط من 1 إلى 12.');
  return v;
}
export function saveProgram(db, actor, id, b, now) {
  d.requireRole(actor, 'manage');
  const old = id ? program(db, id) : {};
  const v = programData(b, old);
  if (id) run(db, 'UPDATE sac_programs SET kind=?,title=?,currency=?,center_id=?,event_date=?,booking_until=?,installments=?,active=?,note=? WHERE id=?', v.kind, v.title, v.currency, v.center_id, v.event_date, v.booking_until, v.installments, v.active, v.note, id);
  else id = Number(run(db, 'INSERT INTO sac_programs (kind,title,currency,center_id,event_date,booking_until,installments,active,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', v.kind, v.title, v.currency, v.center_id, v.event_date, v.booking_until, v.installments, v.active, v.note, now).lastInsertRowid);
  d.audit(db, actor, 'sac.program.save', 'sac_program', id, { title: v.title }, now);
  return program(db, id);
}
export function deleteProgram(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  program(db, id);
  need(!one(db, "SELECT 1 FROM sac_orders WHERE program_id=? AND status<>'cancelled'", id), 'BAD_STATE', 'في البرنامج حجوزات قائمة. ألغها أولًا مع ردّ المبالغ.');
  run(db, 'DELETE FROM sac_options WHERE program_id=? AND id NOT IN (SELECT option_id FROM sac_orders)', id);
  if (one(db, 'SELECT 1 FROM sac_orders WHERE program_id=?', id)) { run(db, 'UPDATE sac_programs SET active=0 WHERE id=?', id); d.audit(db, actor, 'sac.program.archive', 'sac_program', id, null, now); return { ok: true, archived: true }; }
  run(db, 'DELETE FROM sac_programs WHERE id=?', id);
  d.audit(db, actor, 'sac.program.delete', 'sac_program', id, null, now);
  return { ok: true };
}
export function saveOption(db, actor, id, b, now) {
  d.requireRole(actor, 'manage');
  const old = id ? one(db, 'SELECT * FROM sac_options WHERE id=?', id) ?? fail('NOT_FOUND', 'الخيار غير موجود', 404) : {};
  const programId = old.program_id ?? +b.program_id;
  program(db, programId);
  const label = txt(b.label ?? old.label, 120), price = b.price ?? old.price, stock = b.stock !== undefined ? (b.stock === null || b.stock === '' ? null : +b.stock) : old.stock ?? null;
  const active = b.active === undefined ? old.active ?? 1 : b.active ? 1 : 0;
  need(label && label.length >= 3, 'INVALID', 'اكتب وصف الخيار، مثل: خروف عواس فوق 45 كغ.');
  need(isMoney(price), 'INVALID', 'اكتب سعر الخيار. لا سعر افتراضي.');
  need(stock === null || (Number.isInteger(stock) && stock >= 0), 'INVALID', 'العدد المتاح رقم صحيح أو فارغ.');
  const species = b.species !== undefined ? b.species || null : old.species ?? null;
  if (id) run(db, 'UPDATE sac_options SET label=?,species=?,price=?,stock=?,active=? WHERE id=?', label, species, price, stock, active, id);
  else id = Number(run(db, 'INSERT INTO sac_options (program_id,label,species,price,stock,active) VALUES (?,?,?,?,?,?)', programId, label, species, price, stock, active).lastInsertRowid);
  d.audit(db, actor, 'sac.option.save', 'sac_option', id, { price }, now);
  return one(db, 'SELECT * FROM sac_options WHERE id=?', id);
}
export function deleteOption(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  need(!one(db, 'SELECT 1 FROM sac_orders WHERE option_id=?', id), 'BAD_STATE', 'على هذا الخيار حجوزات. أوقفه بدل حذفه.');
  run(db, 'DELETE FROM sac_options WHERE id=?', id);
  d.audit(db, actor, 'sac.option.delete', 'sac_option', id, null, now);
  return { ok: true };
}
const sold = (db, optionId) => one(db, "SELECT COALESCE(SUM(qty),0) n FROM sac_orders WHERE option_id=? AND status<>'cancelled'", optionId).n;
export function listPrograms(db, user, now) {
  const staff = isManage(user);
  return all(db, `SELECT * FROM sac_programs ${staff ? '' : 'WHERE active=1 AND booking_until>?'} ORDER BY booking_until`, ...(staff ? [] : [now])).map((p) => ({
    ...p, kind_label: KINDS[p.kind],
    options: all(db, `SELECT * FROM sac_options WHERE program_id=? ${staff ? '' : 'AND active=1'} ORDER BY price`, p.id).map((o) => ({ ...o, sold: sold(db, o.id), left: o.stock == null ? null : Math.max(0, o.stock - sold(db, o.id)) })),
    orders_count: staff ? one(db, "SELECT COUNT(*) n FROM sac_orders WHERE program_id=? AND status<>'cancelled'", p.id).n : undefined,
  }));
}

// ───────── جدول الأقساط: متساوية، الأول عند الحجز والباقي كل 30 يومًا، وآخرها قبل الموعد بثلاثة أيام على الأقل ─────────
export function planSchedule(total, n, now, deadline) {
  let k = Math.max(1, n);
  if (deadline) while (k > 1 && now + (k - 1) * 30 * DAY > deadline - 3 * DAY) k--;
  const base = Math.floor(total / k), first = total - base * (k - 1);
  return Array.from({ length: k }, (_, i) => ({ due: now + i * 30 * DAY, amount: i === 0 ? first : base }));
}
const dueNow = (o, now) => { let cum = 0; for (const s of JSON.parse(o.schedule)) { cum += s.amount; if (s.due <= now && o.paid < cum) return cum - o.paid; } return 0; };
const nextDue = (o) => { let cum = 0; for (const s of JSON.parse(o.schedule)) { cum += s.amount; if (o.paid < cum) return { due: s.due, amount: cum - o.paid }; } return null; };

export function book(db, user, b, now) {
  d.requireUser(user);
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM sac_options WHERE id=? AND active=1', +b.option_id) ?? fail('NOT_FOUND', 'الخيار غير متاح', 404);
    const p = program(db, o.program_id);
    need(p.active && now <= p.booking_until, 'CLOSED', 'انتهى الحجز في هذا البرنامج.');
    const qty = +b.qty || 1;
    need(Number.isInteger(qty) && qty >= 1 && qty <= 50, 'INVALID', 'العدد من 1 إلى 50.');
    need(o.stock == null || sold(db, o.id) + qty <= o.stock, 'SOLD_OUT', 'العدد المتاح من هذا الخيار لا يكفي.');
    const niyyah = txt(b.niyyah, 120), dist = b.distribution;
    need(niyyah, 'INVALID', 'اكتب الاسم الذي تُذبح عنه.');
    need(dist in DIST, 'INVALID', 'اختر لمن تُوزَّع.');
    const recipient = txt(b.recipient, 80), phone = txt(b.recipient_phone, 30), gov = b.governorate || null, village = txt(b.village, 80);
    need(dist === 'needy' || (recipient && phone), 'INVALID', 'اكتب اسم من يستلم من أهلك ورقم جواله.');
    need(gov === null || d.GOVERNORATES.includes(gov), 'INVALID', 'اختر المحافظة.');
    need(village, 'INVALID', 'اكتب القرية أو الحي الذي تُوزَّع فيه.');
    const wanted = p.kind === 'udhiya' ? null : +b.wanted_date || null;
    need(p.kind === 'udhiya' || (wanted && wanted > now + 3 * DAY), 'INVALID', 'اختر موعد الذبح، بعد ثلاثة أيام على الأقل.');
    const total = o.price * qty, sched = planSchedule(total, p.installments, now, p.event_date ?? wanted);
    const id = Number(run(db, `INSERT INTO sac_orders (program_id,option_id,user_id,qty,total,currency,niyyah,distribution,recipient,recipient_phone,governorate,village,wanted_date,schedule,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, p.id, o.id, user.id, qty, total, p.currency, niyyah, dist, recipient, phone, gov, village, wanted, JSON.stringify(sched), now).lastInsertRowid);
    d.audit(db, user, 'sac.book', 'sac_order', id, { total }, now);
    payIn(db, user, id, sched[0].amount, now); // القسط الأول عند الحجز
    return getOrder(db, user, id);
  });
}
// الدفع: القسط المستحق، أو ما يختاره المشتري حتى الباقي كله. المال يُحجز في حساب الأمانات حتى التوزيع
function payIn(db, user, id, amount, now) {
  const o = order(db, id);
  need(o.user_id === user.id, 'NOT_FOUND', 'الحجز غير موجود', 404);
  need(o.status === 'booked', 'BAD_STATE', 'لا أقساط باقية على هذا الحجز.');
  const left = o.total - o.paid;
  need(isMoney(amount) && amount <= left, 'INVALID', 'المبلغ أكبر من الباقي.');
  const n = one(db, 'SELECT COUNT(*) n FROM sac_payments WHERE order_id=?', id).n;
  transfer(db, user.id, d.holdId(db), o.currency, amount, 'sacrifice_payment', `sac:${id}:pay:${n + 1}`, now);
  run(db, 'INSERT INTO sac_payments (order_id,amount,at) VALUES (?,?,?)', id, amount, now);
  run(db, "UPDATE sac_orders SET paid=paid+?, status=CASE WHEN paid+?>=total THEN 'paid' ELSE status END WHERE id=?", amount, amount, id);
}
export function pay(db, user, id, b, now) {
  d.requireUser(user);
  return tx(db, () => {
    const o = order(db, id);
    const amount = b.all ? o.total - o.paid : (b.amount ?? (dueNow(o, now) || nextDue(o)?.amount));
    payIn(db, user, id, amount, now);
    return getOrder(db, user, id);
  });
}
// تذكير بالقسط المستحق مرة واحدة لكل موعد
export function remindDue(db, now) {
  for (const o of all(db, "SELECT * FROM sac_orders WHERE status='booked'")) {
    const nd = nextDue(o);
    if (!nd || nd.due > now) continue;
    if (one(db, 'SELECT 1 FROM sac_reminders WHERE order_id=? AND due=?', o.id, nd.due)) continue;
    run(db, 'INSERT INTO sac_reminders (order_id,due) VALUES (?,?)', o.id, nd.due);
    d.notify(db, o.user_id, `قسط ${KINDS[program(db, o.program_id).kind]} مستحق`, `حجز رقم ${o.id}: القسط المستحق ${d.moneyText(db, nd.amount, o.currency)}.`, '#/sacrifice', now);
  }
}

// ───────── التشغيل: رقم الحيوان، والتحديث الشهري، والذبح والتوزيع، والإلغاء مع الرد ─────────
export function setTag(db, actor, id, tag, now) {
  d.requireRole(actor, 'manage');
  const o = order(db, id);
  need(['booked', 'paid'].includes(o.status), 'BAD_STATE', 'الحجز مغلق.');
  run(db, 'UPDATE sac_orders SET tag_no=? WHERE id=?', txt(tag, 40), id);
  d.audit(db, actor, 'sac.tag', 'sac_order', id, { tag }, now);
  if (tag) d.notify(db, o.user_id, 'اخترنا حيوانك', `رقم أذنه ${tag}. ستصلك صورته ووزنه كل شهر.`, '#/sacrifice', now);
  return getOrder(db, actor, id);
}
export function addUpdate(db, actor, id, b, now) {
  need(isManage(actor) || actor?.role === 'warehouse', 'FORBIDDEN', 'التحديث للتشغيل والمستودع.', 403);
  const o = order(db, id);
  need(['booked', 'paid'].includes(o.status), 'BAD_STATE', 'الحجز مغلق.');
  const w = b.weight_kg == null || b.weight_kg === '' ? null : Math.round(Number(b.weight_kg) * 1000);
  need(w === null || (w > 0 && w < 2_000_000), 'INVALID', 'الوزن غير صحيح.');
  const uid = Number(run(db, 'INSERT INTO sac_updates (order_id,weight_g,note,by_id,at) VALUES (?,?,?,?,?)', id, w, txt(b.note, 300), actor.id, now).lastInsertRowid);
  d.notify(db, o.user_id, 'تحديث عن حيوانك', `${w ? `وزنه اليوم ${w / 1000} كغ. ` : ''}${txt(b.note, 300) ?? ''}`, '#/sacrifice', now);
  d.audit(db, actor, 'sac.update', 'sac_order', id, { weight_g: w }, now);
  return { id: uid };
}
export function markSlaughtered(db, actor, id, now) {
  need(isManage(actor) || actor?.role === 'warehouse', 'FORBIDDEN', 'للتشغيل والمستودع.', 403);
  const o = order(db, id);
  need(o.status === 'paid', 'BAD_STATE', o.status === 'booked' ? 'لم تُدفع الأقساط كاملة بعد.' : 'الحجز ليس جاهزًا للذبح.');
  run(db, "UPDATE sac_orders SET status='slaughtered', slaughtered_at=? WHERE id=?", now, id);
  d.audit(db, actor, 'sac.slaughter', 'sac_order', id, null, now);
  d.notify(db, o.user_id, `ذُبحت ${KINDS[program(db, o.program_id).kind]} عن ${o.niyyah}`, 'سيصلك فيديو الذبح والتوزيع.', '#/sacrifice', now);
  return getOrder(db, actor, id);
}
// التوزيع ينهي الحجز: يُشترط فيديو أو صورة، ويصل المال من الأمانات إلى إيرادات المنصة
export function markDistributed(db, actor, id, note, now) {
  need(isManage(actor) || actor?.role === 'warehouse', 'FORBIDDEN', 'للتشغيل والمستودع.', 403);
  return tx(db, () => {
    const o = order(db, id);
    need(o.status === 'slaughtered', 'BAD_STATE', 'سجّل الذبح أولًا.');
    need(filesOf(db, 'sac_order', id).length > 0, 'NO_PROOF', 'ارفع فيديو أو صورة الذبح والتوزيع أولًا.');
    transfer(db, d.holdId(db), d.REVENUE_ID, o.currency, o.paid, 'sacrifice_settle', `sac:${id}:settle`, now);
    run(db, "UPDATE sac_orders SET status='distributed', distributed_at=?, distribution_note=? WHERE id=?", now, txt(note, 300), id);
    d.audit(db, actor, 'sac.distribute', 'sac_order', id, null, now);
    d.notify(db, o.user_id, 'وُزّعت، تقبّل الله', `${txt(note, 300) ?? ''} الفيديو في صفحة حجزك.`, '#/sacrifice', now);
    return getOrder(db, actor, id);
  });
}
// الإلغاء: صاحب الحجز قبل اختيار الحيوان باسترداد كامل. التشغيل في أي وقت قبل الذبح، والمدير يحدد مبلغ الرد
export function cancel(db, user, id, b, now) {
  d.requireUser(user);
  return tx(db, () => {
    const o = order(db, id);
    const own = o.user_id === user.id, staff = isManage(user);
    need(own || staff, 'NOT_FOUND', 'الحجز غير موجود', 404);
    need(['booked', 'paid'].includes(o.status), 'BAD_STATE', 'لا يُلغى بعد الذبح.');
    if (!staff) need(!o.tag_no, 'BAD_STATE', 'اختير الحيوان وبدأ تسمينه. تواصل مع الإدارة للإلغاء.');
    let refund = o.paid;
    if (b?.refund !== undefined) { need(isAdmin(user), 'FORBIDDEN', 'تحديد مبلغ الرد للمدير.', 403); refund = +b.refund; need(Number.isInteger(refund) && refund >= 0 && refund <= o.paid, 'INVALID', 'مبلغ الرد بين صفر والمدفوع.'); }
    transfer(db, d.holdId(db), o.user_id, o.currency, refund, 'sacrifice_refund', `sac:${id}:refund`, now);
    transfer(db, d.holdId(db), d.REVENUE_ID, o.currency, o.paid - refund, 'sacrifice_keep', `sac:${id}:keep`, now);
    run(db, "UPDATE sac_orders SET status='cancelled', refunded=?, cancel_reason=? WHERE id=?", refund, txt(b?.reason, 200) ?? (own ? 'ألغاه صاحبه' : 'ألغته الإدارة'), id);
    d.audit(db, user, 'sac.cancel', 'sac_order', id, { refund }, now);
    if (!own) d.notify(db, o.user_id, `أُلغي حجزك رقم ${id}`, `رُدّ إلى محفظتك ${d.moneyText(db, refund, o.currency)}.`, '#/sacrifice', now);
    return getOrder(db, user, id);
  });
}
// تعديل بيانات الحجز (المستلم والقرية والاسم) للتشغيل، والحذف النهائي للمدير بعد الإلغاء أو التوزيع
export function editOrder(db, actor, id, b, now) {
  d.requireRole(actor, 'manage');
  const o = order(db, id);
  run(db, 'UPDATE sac_orders SET niyyah=?, distribution=?, recipient=?, recipient_phone=?, governorate=?, village=? WHERE id=?',
    txt(b.niyyah, 120) ?? o.niyyah, b.distribution in DIST ? b.distribution : o.distribution, txt(b.recipient, 80) ?? o.recipient, txt(b.recipient_phone, 30) ?? o.recipient_phone,
    d.GOVERNORATES.includes(b.governorate) ? b.governorate : o.governorate, txt(b.village, 80) ?? o.village, id);
  d.audit(db, actor, 'sac.edit', 'sac_order', id, null, now);
  return getOrder(db, actor, id);
}
export function deleteOrder(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  const o = order(db, id);
  need(['cancelled', 'distributed'].includes(o.status), 'BAD_STATE', 'يُحذف الحجز بعد إلغائه (مع الرد) أو توزيعه فقط، كي لا يضيع مال محجوز.');
  for (const t of ['sac_updates', 'sac_payments', 'sac_reminders']) run(db, `DELETE FROM ${t} WHERE order_id=?`, id);
  run(db, 'DELETE FROM sac_orders WHERE id=?', id);
  d.audit(db, actor, 'sac.delete', 'sac_order', id, null, now);
  return { ok: true };
}

export function getOrder(db, user, id) {
  const o = order(db, id);
  need(user && (o.user_id === user.id || isManage(user) || user.role === 'warehouse'), 'NOT_FOUND', 'الحجز غير موجود', 404);
  const p = program(db, o.program_id), opt = one(db, 'SELECT * FROM sac_options WHERE id=?', o.option_id);
  return { ...o, schedule: JSON.parse(o.schedule), program: { id: p.id, title: p.title, kind: p.kind, kind_label: KINDS[p.kind], event_date: p.event_date },
    option: { label: opt.label, price: opt.price }, status_label: STATUS[o.status], dist_label: DIST[o.distribution], next_due: nextDue(o),
    buyer: one(db, 'SELECT name FROM users WHERE id=?', o.user_id)?.name,
    updates: all(db, 'SELECT * FROM sac_updates WHERE order_id=? ORDER BY id DESC', id).map((u) => ({ ...u, files: filesOf(db, 'sac_update', u.id) })),
    files: filesOf(db, 'sac_order', id), payments: all(db, 'SELECT amount, at FROM sac_payments WHERE order_id=? ORDER BY id', id) };
}
export function listOrders(db, user, { programId } = {}) {
  d.requireUser(user);
  const staff = isManage(user) || user.role === 'warehouse';
  const rows = staff ? all(db, `SELECT id FROM sac_orders ${programId ? 'WHERE program_id=?' : ''} ORDER BY (status IN ('booked','paid')) DESC, id DESC`, ...(programId ? [programId] : []))
    : all(db, 'SELECT id FROM sac_orders WHERE user_id=? ORDER BY id DESC', user.id);
  return rows.map((r) => getOrder(db, user, r.id));
}
