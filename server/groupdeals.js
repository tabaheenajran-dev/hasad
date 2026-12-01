// ٨) الشراء الجماعي للأعلاف: أهل القرية يجمعون طلباتهم في شاحنة كاملة بسعر الجملة شاملًا النقل.
// ٦) حملات التلقيح الجماعية: طبيب بيطري معتمد يعلن حملة للقرية بسعر أقل للرأس.
// كل مشارك يدفع حصته فتُحجز لدى البيزار. إن بلغ المجموع الحد الأدنى في الموعد تُثبَّت الصفقة، وإلا يُرد المال لكل مشارك.
import { tx } from './db.js';
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isManage, isAdmin, CURS, isMoney, transfer } from './xcommon.js';
import { feeBps } from './services.js';

export const KINDS = { feed: 'شراء جماعي للأعلاف', vaccination: 'حملة تلقيح للقرية', other: 'شراء جماعي آخر' };
export const STATUS = { open: 'مفتوحة للانضمام', confirmed: 'اكتمل العدد، ثابتة', failed: 'لم يكتمل العدد، رُدّ المال', delivered: 'سُلّمت', cancelled: 'ملغاة، رُدّ المال' };
const deal = (db, id) => one(db, 'SELECT * FROM gd_deals WHERE id=?', id) ?? fail('NOT_FOUND', 'الصفقة غير موجودة', 404);
const total = (db, id) => one(db, "SELECT COALESCE(SUM(units),0) n FROM gd_joins WHERE deal_id=? AND status<>'refunded'", id).n;
// من ينظّم: التشغيل لأي صفقة، والطبيب البيطري المعتمد لحملات التلقيح فقط
const canOrganize = (db, u, kind, gov) => isManage(u) || (kind === 'vaccination' && !!one(db, `SELECT 1 FROM svc_listings WHERE owner_id=? AND kind='vet' AND approved=1 AND active=1 ${gov ? 'AND governorate=?' : ''}`, u.id, ...(gov ? [gov] : [])));

export function saveDeal(db, user, id, b, now) {
  d.requireUser(user);
  const old = id ? deal(db, id) : null;
  if (old) {
    need(old.organizer_id === user.id || isManage(user), 'FORBIDDEN', 'للمنظّم أو الإدارة.', 403);
    need(old.status === 'open', 'BAD_STATE', 'الصفقة مغلقة.');
    const joined = total(db, id) > 0;
    // بعد انضمام أحد: لا يتغير السعر ولا الوحدة، ويُسمح بتمديد الموعد والوصف والحد الأقصى
    if (joined) need((b.unit_price ?? old.unit_price) === old.unit_price && (b.unit ?? old.unit) === old.unit && (b.currency ?? old.currency) === old.currency, 'BAD_STATE', 'انضم مشاركون. لا يتغير السعر أو الوحدة؛ ألغِ الصفقة وأعد إعلانها.');
  } else if (b.kind === 'vaccination' && !isManage(user) && canOrganize(db, user, b.kind)) need(canOrganize(db, user, b.kind, b.governorate), 'OUT_OF_AREA', 'تعلن الحملة في محافظتك المسجلة في «البيطري المتنقل» فقط.');
  else need(canOrganize(db, user, b.kind), 'FORBIDDEN', b.kind === 'vaccination' ? 'يعلن الحملة طبيب بيطري معتمد في «البيطري المتنقل» أو الإدارة.' : 'يعلن الشراء الجماعي فريق البيزار.', 403);
  const pick = (k) => (b[k] !== undefined ? b[k] : old?.[k]);
  const v = { kind: old?.kind ?? b.kind, title: txt(pick('title'), 100), governorate: pick('governorate'), village: txt(pick('village'), 80), unit: txt(pick('unit'), 20), unit_price: pick('unit_price'),
    currency: pick('currency'), min_units: +pick('min_units'), max_units: pick('max_units') == null || pick('max_units') === '' ? null : +pick('max_units'),
    deadline: +pick('deadline'), delivery_date: pick('delivery_date') ? +pick('delivery_date') : null, description: txt(pick('description'), 600) };
  need(v.kind in KINDS, 'INVALID', 'اختر نوع الصفقة.');
  need(v.title && v.title.length >= 3, 'INVALID', 'اكتب العنوان: الصنف والمواصفة.');
  need(d.GOVERNORATES.includes(v.governorate), 'INVALID', 'اختر المحافظة.');
  need(v.unit, 'INVALID', 'اكتب الوحدة: كيس أو رأس أو طن.');
  need(isMoney(v.unit_price) && CURS.includes(v.currency), 'INVALID', 'اكتب سعر الوحدة شاملًا النقل، والعملة. لا سعر افتراضي.');
  need(Number.isInteger(v.min_units) && v.min_units > 0, 'INVALID', 'اكتب الحد الأدنى (حمولة الشاحنة أو أقل عدد للحملة).');
  need(v.max_units === null || (Number.isInteger(v.max_units) && v.max_units >= v.min_units), 'INVALID', 'الحد الأقصى أكبر من الأدنى.');
  need(Number.isInteger(v.deadline) && v.deadline > now, 'INVALID', 'آخر موعد للانضمام في المستقبل.');
  need(!v.delivery_date || v.delivery_date >= v.deadline, 'INVALID', 'التسليم بعد آخر موعد للانضمام.');
  if (old) run(db, 'UPDATE gd_deals SET title=?,governorate=?,village=?,unit=?,unit_price=?,currency=?,min_units=?,max_units=?,deadline=?,delivery_date=?,description=? WHERE id=?',
    v.title, v.governorate, v.village, v.unit, v.unit_price, v.currency, v.min_units, v.max_units, v.deadline, v.delivery_date, v.description, id);
  else id = Number(run(db, 'INSERT INTO gd_deals (kind,title,organizer_id,governorate,village,unit,unit_price,currency,min_units,max_units,deadline,delivery_date,description,fee_bps,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    v.kind, v.title, user.id, v.governorate, v.village, v.unit, v.unit_price, v.currency, v.min_units, v.max_units, v.deadline, v.delivery_date, v.description, v.kind === 'vaccination' && !isManage(user) ? feeBps(db, 'vet') : 0, now).lastInsertRowid);
  d.audit(db, user, 'gd.save', 'gd_deal', id, { title: v.title }, now);
  return view(db, user, id);
}
export function join(db, user, id, units, now) {
  d.requireUser(user);
  return tx(db, () => {
    const g = deal(db, id);
    need(g.status === 'open' && now < g.deadline, 'CLOSED', 'انتهى الانضمام.');
    need(Number.isInteger(units) && units > 0, 'INVALID', `اكتب العدد بالـ${g.unit}.`);
    need(g.max_units == null || total(db, id) + units <= g.max_units, 'FULL', `الباقي ${g.max_units - total(db, id)} ${g.unit} فقط.`);
    const amount = g.unit_price * units, n = one(db, 'SELECT COUNT(*) n FROM gd_joins WHERE deal_id=?', id).n;
    transfer(db, user.id, d.holdId(db), g.currency, amount, 'gd_hold', `gd:${id}:j${n + 1}:${user.id}`, now);
    run(db, 'INSERT INTO gd_joins (deal_id,user_id,units,amount,created_at) VALUES (?,?,?,?,?)', id, user.id, units, amount, now);
    if (total(db, id) >= g.min_units && total(db, id) - units < g.min_units) d.notify(db, g.organizer_id, `اكتمل الحد الأدنى: ${g.title}`, 'تُثبَّت الصفقة عند آخر موعد للانضمام.', '#/group', now);
    return view(db, user, id);
  });
}
export function leave(db, user, joinId, now) {
  d.requireUser(user);
  return tx(db, () => {
    const j = one(db, 'SELECT * FROM gd_joins WHERE id=?', joinId) ?? fail('NOT_FOUND', 'غير موجود', 404);
    const g = deal(db, j.deal_id);
    need(j.user_id === user.id, 'FORBIDDEN', 'ليست مشاركتك.', 403);
    need(j.status === 'held' && g.status === 'open' && now < g.deadline, 'BAD_STATE', 'لا انسحاب بعد آخر موعد.');
    transfer(db, d.holdId(db), user.id, g.currency, j.amount, 'gd_refund', `gd:${g.id}:leave:${j.id}`, now);
    run(db, "UPDATE gd_joins SET status='refunded' WHERE id=?", j.id);
    return view(db, user, g.id);
  });
}
function refundAll(db, g, tag, now) {
  for (const j of all(db, "SELECT * FROM gd_joins WHERE deal_id=? AND status='held'", g.id)) {
    transfer(db, d.holdId(db), j.user_id, g.currency, j.amount, 'gd_refund', `gd:${g.id}:${tag}:${j.id}`, now);
    run(db, "UPDATE gd_joins SET status='refunded' WHERE id=?", j.id);
    d.notify(db, j.user_id, `${tag === 'fail' ? 'لم يكتمل العدد' : 'أُلغيت الصفقة'}: ${g.title}`, `رُدّ إلى محفظتك ${d.moneyText(db, j.amount, g.currency)}.`, '#/group', now);
  }
}
// عند آخر موعد: تثبيت إن بلغ الحد الأدنى، وإلا رد المال
export function closeDue(db, now) {
  for (const g of all(db, "SELECT * FROM gd_deals WHERE status='open' AND deadline<=?", now)) tx(db, () => {
    if (total(db, g.id) >= g.min_units) {
      run(db, "UPDATE gd_deals SET status='confirmed' WHERE id=?", g.id);
      for (const j of all(db, "SELECT DISTINCT user_id FROM gd_joins WHERE deal_id=? AND status='held'", g.id)) d.notify(db, j.user_id, `ثبتت الصفقة: ${g.title}`, g.delivery_date ? `التسليم ${new Date(g.delivery_date).toISOString().slice(0, 10)}.` : 'سنبلغك بموعد التسليم.', '#/group', now);
      d.notify(db, g.organizer_id, `ثبتت: ${g.title}`, `المجموع ${total(db, g.id)} ${g.unit}.`, '#/group', now);
    } else { refundAll(db, g, 'fail', now); run(db, "UPDATE gd_deals SET status='failed', closed_at=? WHERE id=?", now, g.id); }
  });
}
// التسليم: المنظّم أو التشغيل. المال للمنظّم البيطري بعد نسبة المنصة، أو لإيرادات المنصة إن نظّمها فريق البيزار
export function deliver(db, user, id, note, now) {
  d.requireUser(user);
  return tx(db, () => {
    const g = deal(db, id);
    need(g.organizer_id === user.id || isManage(user), 'FORBIDDEN', 'للمنظّم أو الإدارة.', 403);
    need(g.status === 'confirmed', 'BAD_STATE', 'تُسلَّم الصفقة بعد تثبيتها.');
    const sum = one(db, "SELECT COALESCE(SUM(amount),0) n FROM gd_joins WHERE deal_id=? AND status='held'", id).n;
    const orgStaff = ['admin', 'ops', 'warehouse', 'accountant'].includes(one(db, 'SELECT role FROM users WHERE id=?', g.organizer_id)?.role);
    const fee = orgStaff ? sum : Math.round((sum * g.fee_bps) / 10000);
    if (!orgStaff) transfer(db, d.holdId(db), g.organizer_id, g.currency, sum - fee, 'gd_pay', `gd:${id}:pay`, now);
    transfer(db, d.holdId(db), d.REVENUE_ID, g.currency, fee, orgStaff ? 'gd_sale' : 'gd_fee', `gd:${id}:rev`, now);
    run(db, "UPDATE gd_joins SET status='settled' WHERE deal_id=? AND status='held'", id);
    run(db, "UPDATE gd_deals SET status='delivered', note=?, closed_at=? WHERE id=?", txt(note, 300), now, id);
    for (const j of all(db, 'SELECT DISTINCT user_id FROM gd_joins WHERE deal_id=?', id)) d.notify(db, j.user_id, `سُلّمت: ${g.title}`, txt(note, 300) ?? '', '#/group', now);
    return view(db, user, id);
  });
}
export function cancelDeal(db, user, id, reason, now) {
  d.requireUser(user);
  return tx(db, () => {
    const g = deal(db, id);
    need(g.organizer_id === user.id || isManage(user), 'FORBIDDEN', 'للمنظّم أو الإدارة.', 403);
    need(['open', 'confirmed'].includes(g.status), 'BAD_STATE', 'الصفقة مغلقة.');
    refundAll(db, g, 'cancel', now);
    run(db, "UPDATE gd_deals SET status='cancelled', note=?, closed_at=? WHERE id=?", txt(reason, 300), now, id);
    d.audit(db, user, 'gd.cancel', 'gd_deal', id, { reason }, now);
    return view(db, user, id);
  });
}
export function deleteDeal(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  const g = deal(db, id);
  need(['failed', 'delivered', 'cancelled'].includes(g.status) || total(db, id) === 0, 'BAD_STATE', 'فيها مال محجوز. ألغها أولًا ليُرد.');
  if (g.status === 'open') need(!one(db, "SELECT 1 FROM gd_joins WHERE deal_id=? AND status='held'", id), 'BAD_STATE', 'فيها مال محجوز.');
  run(db, 'DELETE FROM gd_joins WHERE deal_id=?', id); run(db, 'DELETE FROM gd_deals WHERE id=?', id);
  d.audit(db, actor, 'gd.delete', 'gd_deal', id, null, now);
  return { ok: true };
}
const view = (db, user, id) => { const g = deal(db, id), t = total(db, id);
  return { ...g, kind_label: KINDS[g.kind], status_label: STATUS[g.status], joined: t, organizer: one(db, 'SELECT name FROM users WHERE id=?', g.organizer_id)?.name,
    mine: user ? all(db, 'SELECT * FROM gd_joins WHERE deal_id=? AND user_id=? ORDER BY id', id, user.id) : [],
    participants: user && (g.organizer_id === user.id || isManage(user)) ? all(db, "SELECT j.*, u.name, u.phone FROM gd_joins j JOIN users u ON u.id=j.user_id WHERE deal_id=? AND j.status<>'refunded' ORDER BY j.id", id) : undefined,
    can_manage: !!user && (g.organizer_id === user.id || isManage(user)) }; };
export function list(db, user, { governorate } = {}) {
  const rows = all(db, `SELECT id FROM gd_deals ${governorate ? 'WHERE governorate=?' : ''} ORDER BY (status='open') DESC, (status='confirmed') DESC, deadline`, ...(governorate ? [governorate] : []));
  return rows.map((r) => view(db, user, r.id)).filter((g) => g.status === 'open' || g.status === 'confirmed' || g.mine.length || g.can_manage);
}
export const canOrganizeAny = (db, u) => !!u && (isManage(u) || canOrganize(db, u, 'vaccination'));
