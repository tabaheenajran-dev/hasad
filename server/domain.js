import * as F from './fees.js';
import * as CREDIT from './credit.js';
import { createHash, randomInt } from 'node:crypto';
// منطق الأعمال. كل دالة تأخذ الوقت «now» من الخادم، ولا تثق بأي وقت أو مبلغ يحسبه العميل.
import { tx } from './db.js';

export const HOLD_MS = 15 * 60 * 1000; // مدة الحجز المؤقت
export const ESCROW_ID = 1;  // حساب أمانات الفرص (تجريبي)
export const REVENUE_ID = 2; // إيرادات المنصة

export class AppError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
const fail = (code, msg, status) => { throw new AppError(code, msg, status); };
const one = (db, sql, ...p) => db.prepare(sql).get(...p);
const all = (db, sql, ...p) => db.prepare(sql).all(...p);
const run = (db, sql, ...p) => db.prepare(sql).run(...p);
const isInt = (n) => Number.isSafeInteger(n);
const need = (cond, code, msg, status) => { if (!cond) fail(code, msg, status); };

const ROLE = {
  manage: ['admin', 'ops'],
  weigh: ['admin', 'ops', 'warehouse'],
  money: ['admin', 'accountant'],
  admin: ['admin'],
  staff: ['admin', 'ops', 'warehouse', 'accountant'],
};
export function requireRole(user, group) {
  need(user, 'UNAUTHENTICATED', 'سجّل الدخول أولًا', 401);
  need(ROLE[group].includes(user.role), 'FORBIDDEN', 'لا تملك صلاحية هذا الإجراء', 403);
}
export const requireUser = (user) => {
  need(user, 'UNAUTHENTICATED', 'سجّل الدخول أولًا', 401);
  need(user.role !== 'system', 'FORBIDDEN', 'حساب نظام', 403);
};

export function audit(db, actor, action, entity, entityId, detail, now) {
  run(db, 'INSERT INTO audit_log (actor_id, action, entity, entity_id, detail, at) VALUES (?,?,?,?,?,?)',
    actor?.id ?? null, action, entity, entityId ?? null, detail ? JSON.stringify(detail) : null, now);
}
const WATCH_NOTE = { open: 'فُتح الاشتراك', funded: 'اكتمل التمويل', asset_purchased: 'اشتُري الأصل', listed: 'عُرض الأصل للبيع', sold: 'بيع الأصل', distributed: 'وُزّعت الأرباح', cancelled: 'أُلغيت الفرصة' };
export function event(db, oppId, status, note, now) {
  run(db, 'INSERT INTO opportunity_events (opportunity_id, status, note, at) VALUES (?,?,?,?)', oppId, status, note ?? null, now);
  // من يتابع الفرصة يصله إشعار بكل مرحلة مهمة، مثل متابعة سهم
  if (WATCH_NOTE[status]) {
    const title = one(db, 'SELECT title FROM opportunities WHERE id=?', oppId)?.title;
    for (const w of all(db, 'SELECT user_id FROM opp_watch WHERE opportunity_id=?', oppId)) notify(db, w.user_id, `${WATCH_NOTE[status]}: ${title}`, note, `#/opps/${oppId}`, now);
  }
}

// ───────── التسجيل وأنواع الحسابات ─────────
export const ACCOUNT_TYPES = { feed_trader: 'تاجر علف', grain_trader: 'تاجر حبوب', sheep_trader: 'تاجر أغنام', breeder: 'مربّي', butcher: 'جزار', buyer: 'مشتري', vet: 'طبيب بيطري', agri: 'مهندس زراعي', vet_pharmacy: 'صيدلية بيطرية', agri_pharmacy: 'صيدلية زراعية' };
const DEMO_GRANT = 10_000_00; // رصيد افتراضي للتجربة فقط
export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
// المعرّف في الدخول: رقم الواتساب أو البريد الإلكتروني
export function ident(x) { const v = String(x ?? '').trim(); if (v.includes('@')) { const e = v.toLowerCase(); need(EMAIL_RE.test(e), 'INVALID', 'البريد الإلكتروني غير صحيح.'); return { kind: 'email', key: e }; }
  const p = v.replace(/[\s-]/g, ''); need(/^\+?\d{9,15}$/.test(p), 'INVALID', 'رقم الواتساب غير صحيح. اكتبه بالأرقام فقط.'); return { kind: 'phone', key: p }; }
export function registerUser(db, d, now, { demo = true } = {}) {
  const name = String(d.name ?? '').trim().replace(/\s+/g, ' ');
  const phone = String(d.phone ?? '').replace(/[\s-]/g, '') || null, email = String(d.email ?? '').trim().toLowerCase() || null;
  need(name.length >= 3 && name.length <= 60, 'INVALID', 'اكتب اسمك الكامل.');
  need(phone || email, 'INVALID', 'اكتب رقم الواتساب أو البريد الإلكتروني.');
  need(!phone || /^\+?\d{9,15}$/.test(phone), 'INVALID', 'رقم الجوال غير صحيح. اكتبه بالأرقام فقط.');
  need(!email || EMAIL_RE.test(email), 'INVALID', 'البريد الإلكتروني غير صحيح.');
  need(Object.hasOwn(ACCOUNT_TYPES, d.account_type), 'INVALID', 'اختر نوع الحساب.');
  return tx(db, () => {
    need(!phone || !one(db, 'SELECT id FROM users WHERE phone=?', phone), 'PHONE_TAKEN', 'هذا الرقم مسجّل. ادخل به بدل إنشاء حساب جديد.', 409);
    need(!email || !one(db, 'SELECT id FROM users WHERE email=?', email), 'EMAIL_TAKEN', 'هذا البريد مسجّل. ادخل به بدل إنشاء حساب جديد.', 409);
    const r = run(db, "INSERT INTO users (name,phone,email,role,kind,account_type,created_at) VALUES (?,?,?, 'user', ?,?,?)", name, phone, email, ACCOUNT_TYPES[d.account_type], d.account_type, now);
    const id = Number(r.lastInsertRowid);
    if (demo) move(db, { userId: id, currency: 'USD', amount: DEMO_GRANT, kind: 'demo_topup', idem: `topup:${id}:welcome`, now });
    audit(db, { id }, 'user.register', 'user', id, { account_type: d.account_type }, now);
    return one(db, 'SELECT * FROM users WHERE id=?', id);
  });
}
export function findUserByPhone(db, phone) {
  // دخول المستخدمين العاديين فقط: الموظفون يدخلون برمز من صفحة الموظفين
  return one(db, "SELECT * FROM users WHERE phone=? AND role='user' AND deleted_at IS NULL", String(phone ?? '').replace(/[\s-]/g, '')) ?? fail('NOT_FOUND', 'لا حساب بهذا الرقم. سجّل حسابًا جديدًا.', 404);
}

// ───────── الأرصدة: كل حركة مرة واحدة (idempotent) ─────────
export function balance(db, userId, currency) {
  return one(db, 'SELECT balance FROM wallets WHERE user_id=? AND currency=?', userId, currency)?.balance ?? 0;
}
function move(db, { userId, currency, amount, kind, refType, refId, idem, now }) {
  if (one(db, 'SELECT id FROM ledger WHERE idem_key=?', idem)) return false; // سُجّلت من قبل
  run(db, 'INSERT OR IGNORE INTO wallets (user_id, currency, balance) VALUES (?,?,0)', userId, currency);
  const next = balance(db, userId, currency) + amount;
  if (next < 0) fail('INSUFFICIENT_FUNDS', 'الرصيد غير كافٍ', 402);
  run(db, 'UPDATE wallets SET balance=? WHERE user_id=? AND currency=?', next, userId, currency);
  run(db, 'INSERT INTO ledger (user_id,currency,amount,kind,ref_type,ref_id,idem_key,created_at) VALUES (?,?,?,?,?,?,?,?)',
    userId, currency, amount, kind, refType ?? null, refId ?? null, idem, now);
  return true;
}
// مال يدخل حساب أمانات فرصة من خارجها: تعويض نفوق من المشغّل أو التأمين، أو ثمن ذبيحة ذُبحت اضطراريًا
export const creditEscrow = (db, currency, amount, refId, idem, now) => move(db, { userId: ESCROW_ID, currency, amount, kind: 'opp_credit', refType: 'opportunity', refId, idem, now });
export const moveFunds = (db, userId, currency, amount, kind, idem, now) => move(db, { userId, currency, amount, kind, idem, now });
export function topUpDemo(db, userId, currency, amount, idem, now) {
  return tx(db, () => move(db, { userId, currency, amount, kind: 'demo_topup', idem: `topup:${userId}:${idem}`, now }));
}

// ───────── الفرص والحصص ─────────
const getOpp = (db, id) => one(db, 'SELECT * FROM opportunities WHERE id=?', id) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);
const confirmedShares = (db, oppId) =>
  one(db, "SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=? AND status='confirmed'", oppId).n;

export function expireHolds(db, now) {
  run(db, "UPDATE reservations SET status='expired' WHERE status='held' AND expires_at<=?", now);
}
export function availableShares(db, oppId, now) {
  const o = getOpp(db, oppId);
  const taken = one(db, `SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=?
    AND (status='confirmed' OR (status='held' AND expires_at>?))`, oppId, now).n;
  return o.shares_total - taken;
}

export function createOpportunity(db, actor, d, now) {
  requireRole(actor, 'manage');
  for (const k of ['asset_cost', 'shares_total', 'share_price', 'est_expenses', 'fee_bps', 'quantity_milli', 'funding_deadline'])
    need(isInt(d[k]) && d[k] >= 0, 'INVALID', `قيمة غير صحيحة: ${k}`);
  need(d.shares_total > 0 && d.share_price > 0 && d.quantity_milli > 0, 'INVALID', 'الحصص والسعر والكمية يجب أن تكون موجبة');
  need(d.shares_total * d.share_price >= d.asset_cost, 'INVALID', 'عدد الحصص × سعر الحصة يجب أن يغطي تكلفة شراء الأصل');
  need(d.fee_bps <= 2000, 'INVALID', 'رسوم المنصة خارج الحد');
  need(d.funding_deadline > now, 'INVALID', 'موعد إغلاق التمويل يجب أن يكون لاحقًا');
  return tx(db, () => {
    const a = run(db, `INSERT INTO assets (code,kind,title,quantity_milli,unit,location,owner_type,status,created_at)
      VALUES (?,?,?,?,?,?, 'platform','planned',?)`, d.asset_code, d.kind, d.asset_title ?? d.title, d.quantity_milli, d.unit, d.location ?? null, now);
    const assetId = Number(a.lastInsertRowid);
    const r = run(db, `INSERT INTO opportunities (asset_id,title,description,currency,asset_cost,shares_total,share_price,
      est_expenses,est_sale,fee_bps,manager,sale_method,distribution_rule,if_not_funded,funding_deadline,status,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'draft', ?)`,
      assetId, d.title, d.description ?? null, d.currency, d.asset_cost, d.shares_total, d.share_price, d.est_expenses,
      d.est_sale ?? null, d.fee_bps, d.manager ?? null, d.sale_method ?? null, d.distribution_rule ?? null, d.if_not_funded ?? null,
      d.funding_deadline, now);
    const id = Number(r.lastInsertRowid);
    if (d.bulletin_item_id) linkOpportunityPrice(db, actor, id, d, now);
    event(db, id, 'draft', 'أُنشئت الفرصة', now);
    audit(db, actor, 'opportunity.create', 'opportunity', id, { asset_code: d.asset_code }, now);
    return id;
  });
}

// ربط الفرصة بصنف في نشرة الأسعار: قيمة الحصة اليومية = كمية الأصل × سعر النشرة، كما يتحرك سعر السهم
export function linkOpportunityPrice(db, actor, oppId, d, now) {
  requireRole(actor, 'manage');
  const o = getOpp(db, oppId);
  if (d.bulletin_item_id == null || d.bulletin_item_id === '') {
    run(db, 'UPDATE opportunities SET bulletin_item_id=NULL, value_units_milli=NULL WHERE id=?', oppId);
  } else {
    need(one(db, 'SELECT id FROM bulletin_items WHERE id=?', +d.bulletin_item_id), 'INVALID', 'الصنف غير موجود في النشرة');
    need(isInt(d.value_units_milli) && d.value_units_milli > 0, 'INVALID', 'اكتب كمية الأصل بوحدة صنف النشرة');
    run(db, 'UPDATE opportunities SET bulletin_item_id=?, value_units_milli=? WHERE id=?', +d.bulletin_item_id, d.value_units_milli, oppId);
  }
  audit(db, actor, 'opportunity.price_link', 'opportunity', o.id, { bulletin_item_id: d.bulletin_item_id ?? null, value_units_milli: d.value_units_milli ?? null }, now);
  return { ok: true };
}

export function publishOpportunity(db, actor, oppId, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(o.status === 'draft', 'BAD_STATE', 'الفرصة ليست مسودة');
    run(db, "UPDATE opportunities SET status='open' WHERE id=?", oppId);
    event(db, oppId, 'open', 'اعتُمدت ونُشرت', now);
    audit(db, actor, 'opportunity.publish', 'opportunity', oppId, null, now);
  });
}

// حجز مؤقت: لا يخصم مالًا، ويُعيد الحصص تلقائيًا عند انتهاء المهلة
export function reserveShares(db, user, oppId, shares, idem, now) {
  requireUser(user);
  need(isInt(shares) && shares > 0, 'INVALID', 'عدد الحصص غير صحيح');
  need(typeof idem === 'string' && idem.length >= 8, 'INVALID', 'مفتاح الطلب مفقود');
  return tx(db, () => {
    const dup = one(db, 'SELECT * FROM reservations WHERE user_id=? AND idem_key=?', user.id, idem);
    if (dup) return dup; // إعادة إرسال بسبب ضعف الاتصال
    expireHolds(db, now);
    const o = getOpp(db, oppId);
    need(o.status === 'open', 'BAD_STATE', 'الفرصة غير متاحة للمشاركة');
    need(now < o.funding_deadline, 'FUNDING_CLOSED', 'انتهت مهلة التمويل');
    need(availableShares(db, oppId, now) >= shares, 'SOLD_OUT', 'الحصص المتاحة لا تكفي');
    const r = run(db, `INSERT INTO reservations (opportunity_id,user_id,shares,status,expires_at,idem_key,created_at)
      VALUES (?,?,?, 'held', ?,?,?)`, oppId, user.id, shares, now + HOLD_MS, idem, now);
    return one(db, 'SELECT * FROM reservations WHERE id=?', Number(r.lastInsertRowid));
  });
}

// تأكيد المشاركة: يخصم المبلغ مرة واحدة ويحوّله إلى حساب الأمانات
// مبلغ بالدولار وبالليرة حسب سعر صرف اليوم، لنصوص الإشعارات
export function moneyText(db, minor, cur = 'USD') {
  const usd = `${(minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur === 'USD' ? '$' : cur}`;
  const fx = fxRate(db);
  return cur === 'USD' && fx.rate && fx.visible !== false ? `${Math.round((minor * fx.rate) / 10000).toLocaleString('en-US')} ل.س (${usd})` : usd;
}
// إيصال حصص: يُحفظ بسطوره، ويصل صاحبه إشعار برابط طباعته
function shareReceipt(db, userId, o, kind, refId, lines, total, now) {
  const r = run(db, 'INSERT OR IGNORE INTO share_receipts (user_id,opportunity_id,kind,ref_id,lines,total,currency,created_at) VALUES (?,?,?,?,?,?,?,?)', userId, o.id, kind, refId ?? null, JSON.stringify(lines), total, o.currency, now);
  if (!r.changes) return null;
  const id = Number(r.lastInsertRowid);
  const T = { join: ['إيصال مشاركة', 'خُصم'], payout: ['إيصال توزيع', 'أُضيف إلى محفظتك'], buy: ['إيصال شراء حصص', 'خُصم'], sell: ['إيصال بيع حصص', 'أُضيف إلى محفظتك'] }[kind];
  notify(db, userId, `${T[0]}: ${o.title}`, `${T[1]} ${moneyText(db, total, o.currency)}. التفاصيل في الإيصال.`, `#/print/share/${id}`, now);
  return id;
}

export function confirmReservation(db, user, resId, now) {
  requireUser(user);
  return tx(db, () => {
    const r = one(db, 'SELECT * FROM reservations WHERE id=?', resId);
    need(r && r.user_id === user.id, 'NOT_FOUND', 'الحجز غير موجود', 404);
    if (r.status === 'confirmed') return { reservation: r, duplicate: true };
    need(r.status === 'held' && r.expires_at > now, 'HOLD_EXPIRED', 'انتهت مهلة الحجز');
    const o = getOpp(db, r.opportunity_id);
    need(o.status === 'open', 'BAD_STATE', 'الفرصة غير متاحة للمشاركة');
    const cost = r.shares * o.share_price;
    move(db, { userId: user.id, currency: o.currency, amount: -cost, kind: 'share_purchase', refType: 'reservation', refId: r.id, idem: `res:${r.id}:pay`, now });
    move(db, { userId: ESCROW_ID, currency: o.currency, amount: cost, kind: 'share_purchase', refType: 'reservation', refId: r.id, idem: `res:${r.id}:escrow`, now });
    run(db, "UPDATE reservations SET status='confirmed' WHERE id=?", r.id);
    shareReceipt(db, user.id, o, 'join', r.id, [
      { label: `ثمن ${r.shares} حصة × ${(o.share_price / 100).toLocaleString('en-US')} $`, amount: cost },
      { label: `منها لشراء الأصل (نصيبك ${r.shares} من ${o.shares_total})`, amount: Math.round((o.asset_cost * r.shares) / o.shares_total), info: true },
      { label: 'ومنها احتياط للمصاريف، يعود إليك ما لا يُصرف', amount: cost - Math.round((o.asset_cost * r.shares) / o.shares_total), info: true },
      { label: `رسوم المنصة الآن (تُخصم ${o.fee_bps / 100}% من حصيلة البيع لاحقًا)`, amount: 0 },
    ], cost, now);
    if (confirmedShares(db, o.id) === o.shares_total) {
      run(db, "UPDATE opportunities SET status='funded' WHERE id=?", o.id);
      event(db, o.id, 'funded', 'اكتمل التمويل', now);
    }
    return { reservation: one(db, 'SELECT * FROM reservations WHERE id=?', r.id), duplicate: false };
  });
}

// إلغاء فرصة لم يكتمل تمويلها: يُعاد كامل المبلغ لكل مشارك
export function cancelOpportunity(db, actor, oppId, now, reason = 'أُلغيت الفرصة') {
  if (actor) requireRole(actor, 'manage');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(['draft', 'open'].includes(o.status), 'BAD_STATE', 'لا يمكن إلغاء فرصة اكتمل تمويلها');
    for (const r of all(db, "SELECT * FROM reservations WHERE opportunity_id=? AND status='confirmed'", oppId)) {
      const cost = r.shares * o.share_price;
      move(db, { userId: ESCROW_ID, currency: o.currency, amount: -cost, kind: 'refund', refType: 'reservation', refId: r.id, idem: `res:${r.id}:refund-out`, now });
      move(db, { userId: r.user_id, currency: o.currency, amount: cost, kind: 'refund', refType: 'reservation', refId: r.id, idem: `res:${r.id}:refund-in`, now });
      run(db, "UPDATE reservations SET status='refunded' WHERE id=?", r.id);
    }
    run(db, "UPDATE reservations SET status='expired' WHERE opportunity_id=? AND status='held'", oppId);
    run(db, "UPDATE opportunities SET status='cancelled' WHERE id=?", oppId);
    event(db, oppId, 'cancelled', reason, now);
    audit(db, actor, 'opportunity.cancel', 'opportunity', oppId, { reason }, now);
  });
}
export function cancelUnfundedPastDeadline(db, now) {
  for (const o of all(db, "SELECT id FROM opportunities WHERE status='open' AND funding_deadline<=?", now))
    cancelOpportunity(db, null, o.id, now, 'لم يكتمل التمويل قبل الموعد، وأُعيدت المبالغ');
}

// نقد الفرصة: ما جُمع − تكلفة الأصل − المصاريف والرسوم + حصيلة البيع المحصّلة
export function opportunityCash(db, oppId) {
  const o = getOpp(db, oppId);
  const raised = confirmedShares(db, oppId) * o.share_price;
  const purchased = !['draft', 'open', 'funded', 'cancelled'].includes(o.status);
  const spent = one(db, 'SELECT COALESCE(SUM(amount),0) n FROM expenses WHERE opportunity_id=?', oppId).n;
  const credits = one(db, "SELECT COALESCE(SUM(amount),0) n FROM opp_credits WHERE opportunity_id=? AND status='received'", oppId).n // تعويض نفوق أو ثمن ذبح اضطراري
    + one(db, 'SELECT COALESCE(SUM(amount),0) n FROM salam_settle WHERE opportunity_id=?', oppId).n; // ما ردّه المزارع عن نقص محصول السلم
  return raised - (purchased ? o.asset_cost : 0) - spent + (o.sale_amount ?? 0) + credits;
}

export function purchaseAsset(db, actor, oppId, d, now) {
  requireRole(actor, 'weigh');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(o.status === 'funded', 'BAD_STATE', 'يجب اكتمال التمويل قبل شراء الأصل');
    let net = null;
    if (d.weight_gross_kg != null) {
      need(isInt(d.weight_gross_kg) && isInt(d.weight_tare_kg) && d.weight_gross_kg > d.weight_tare_kg && d.weight_tare_kg >= 0,
        'INVALID', 'الوزن الإجمالي يجب أن يزيد على الفارغ');
      net = d.weight_gross_kg - d.weight_tare_kg;
    }
    move(db, { userId: ESCROW_ID, currency: o.currency, amount: -o.asset_cost, kind: 'asset_purchase', refType: 'opportunity', refId: o.id, idem: `opp:${o.id}:asset`, now });
    run(db, `UPDATE assets SET status='purchased', owner_type='participants', weight_gross_kg=?, weight_tare_kg=?, weight_net_kg=?, inspection=? WHERE id=?`,
      d.weight_gross_kg ?? null, d.weight_tare_kg ?? null, net, d.inspection ?? null, o.asset_id);
    run(db, "UPDATE opportunities SET status='asset_purchased' WHERE id=?", o.id);
    event(db, o.id, 'asset_purchased', 'اشتُري الأصل وسُجّل', now);
    audit(db, actor, 'asset.purchase', 'asset', o.asset_id, { ...d, weight_net_kg: net }, now);
  });
}

export function startHolding(db, actor, oppId, note, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(o.status === 'asset_purchased', 'BAD_STATE', 'الأصل لم يُشترَ بعد');
    run(db, "UPDATE opportunities SET status='holding' WHERE id=?", oppId);
    run(db, "UPDATE assets SET status='holding' WHERE id=?", o.asset_id);
    event(db, oppId, 'holding', note || 'الأصل في التخزين أو الرعاية', now);
  });
}

export function addExpense(db, actor, oppId, label, amount, idem, now) {
  requireRole(actor, 'money');
  need(isInt(amount) && amount > 0, 'INVALID', 'مبلغ غير صحيح');
  need(label && idem, 'INVALID', 'بيان المصروف ومفتاح الطلب مطلوبان');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(['asset_purchased', 'holding', 'listed', 'sold'].includes(o.status), 'BAD_STATE', 'لا تُسجَّل مصاريف في هذه الحالة');
    if (one(db, 'SELECT id FROM expenses WHERE opportunity_id=? AND idem_key=?', oppId, idem)) return { duplicate: true };
    // المصروف يُقيَّد عند وقوعه ويُخصم من صافي البيع؛ صرفه من حساب الأمانات يتم مرة واحدة عند التوزيع
    run(db, "INSERT INTO expenses (opportunity_id,kind,label,amount,idem_key,created_at) VALUES (?, 'expense', ?,?,?,?)", oppId, label, amount, idem, now);
    audit(db, actor, 'expense.add', 'opportunity', oppId, { label, amount }, now);
    // كل مشارك يعرف المصروف ونصيب حصصه منه
    for (const h of all(db, "SELECT user_id, SUM(shares) shares FROM reservations WHERE opportunity_id=? AND status='confirmed' GROUP BY user_id", oppId))
      notify(db, h.user_id, `مصروف جديد على ${o.title}`, `${label}: ${moneyText(db, amount, o.currency)}. نصيب حصصك (${h.shares} من ${o.shares_total}): ${moneyText(db, Math.round((amount * h.shares) / o.shares_total), o.currency)}، يُخصم من صافي البيع.`, `#/opps/${oppId}`, now);
    return { duplicate: false };
  });
}

// توزيع صافي الحصيلة بنسبة الملكية، بطريقة الباقي الأكبر حتى لا يضيع أي قرش
export function distribute(db, actor, oppId, now) {
  requireRole(actor, 'money');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(o.status === 'sold', 'BAD_STATE', 'التوزيع يكون بعد إتمام البيع وتحصيله');
    { // وثائق الأصل قبل التوزيع: شهادة الميزان لكل أصل، والشهادة البيطرية للمواشي، بملف مرفوع
      const kind = one(db, 'SELECT kind FROM assets WHERE id=?', o.asset_id).kind;
      const has = (k) => !!one(db, 'SELECT p.id FROM asset_proofs p JOIN proof_files f ON f.proof_id=p.id WHERE p.opportunity_id=? AND p.kind=? LIMIT 1', oppId, k);
      const miss = [!has('weigh') && 'شهادة الميزان', kind === 'sheep' && !has('vet') && 'الشهادة البيطرية'].filter(Boolean);
      need(!miss.length, 'DOCS_REQUIRED', `لا توزيع قبل رفع ${miss.join(' و')} في «إثبات الأصل» بصورتها.`);
    }
    need(!one(db, "SELECT o.id FROM orders o JOIN auctions a ON a.id=o.auction_id WHERE a.opportunity_id=? AND o.status IN ('paid','delivered') AND o.hold_amount > o.released + o.refunded", oppId),
      'BAD_STATE', 'ثمن البيع محجوز حتى يستلم المشتري وتمر مهلة الاعتراض. التوزيع بعدها.');
    const cash = opportunityCash(db, oppId);
    const pool = Math.max(0, cash);
    const exp = one(db, "SELECT COALESCE(SUM(amount),0) n FROM expenses WHERE opportunity_id=? AND kind='expense'", oppId).n;
    const expPaid = Math.max(0, exp + Math.min(0, cash)); // إن لم تكفِ الحصيلة يُصرف المتاح فقط ويظهر العجز في السجل
    if (expPaid > 0) move(db, { userId: ESCROW_ID, currency: o.currency, amount: -expPaid, kind: 'expenses_settlement', refType: 'opportunity', refId: oppId, idem: `opp:${oppId}:expenses-out`, now });
    const holders = all(db, `SELECT user_id, SUM(shares) shares, SUM(shares * COALESCE(unit_cost, ${o.share_price})) cost FROM reservations
      WHERE opportunity_id=? AND status='confirmed' GROUP BY user_id ORDER BY user_id`, oppId);
    const rows = holders.map((h) => {
      const exact = pool * h.shares;
      return { ...h, payout: Math.floor(exact / o.shares_total), rem: exact % o.shares_total };
    });
    let left = pool - rows.reduce((s, r) => s + r.payout, 0);
    for (const r of [...rows].sort((a, b) => b.rem - a.rem || a.user_id - b.user_id)) { if (left-- <= 0) break; r.payout += 1; }
    for (const r of rows) {
      const cost = r.cost;
      move(db, { userId: ESCROW_ID, currency: o.currency, amount: -r.payout, kind: 'distribution', refType: 'opportunity', refId: oppId, idem: `opp:${oppId}:dist-out:${r.user_id}`, now });
      move(db, { userId: r.user_id, currency: o.currency, amount: r.payout, kind: 'distribution', refType: 'opportunity', refId: oppId, idem: `opp:${oppId}:dist-in:${r.user_id}`, now });
      run(db, 'INSERT INTO distributions (opportunity_id,user_id,shares,cost,payout,created_at) VALUES (?,?,?,?,?,?)', oppId, r.user_id, r.shares, cost, r.payout, now);
      // إيصال التوزيع: نصيبه من البيع ومن بقية مال الاشتراك، ثم نصيبه من كل مصروف ومن رسوم المنصة
      const part = (x) => Math.round((x * r.shares) / o.shares_total);
      const lines = [{ label: `نصيبك من حصيلة البيع (${r.shares} من ${o.shares_total} حصة)`, amount: part(o.sale_amount ?? 0) },
        { label: 'نصيبك مما بقي من مال الاشتراك بعد شراء الأصل', amount: part(confirmedShares(db, oppId) * o.share_price - o.asset_cost) },
        ...all(db, "SELECT label, amount FROM expenses WHERE opportunity_id=? AND kind='expense' ORDER BY id", oppId).map((e) => ({ label: `نصيبك من مصروف: ${e.label}`, amount: -part(e.amount) })),
        ...all(db, "SELECT amount FROM expenses WHERE opportunity_id=? AND kind='platform_fee'", oppId).map((e) => ({ label: `نصيبك من رسوم المنصة ${o.fee_bps / 100}%`, amount: -part(e.amount) })),
        ...all(db, "SELECT label, amount FROM opp_credits WHERE opportunity_id=? AND status='received' ORDER BY id", oppId).map((c) => ({ label: `نصيبك من ${c.label}`, amount: part(c.amount) })),
        ...all(db, 'SELECT label, amount FROM salam_settle WHERE opportunity_id=? ORDER BY id', oppId).map((c) => ({ label: `نصيبك من ${c.label}`, amount: part(c.amount) }))];
      const diff = r.payout - lines.reduce((t, l) => t + l.amount, 0);
      if (diff) lines.push({ label: 'فرق التقريب (يُوزَّع بالباقي الأكبر حتى لا يضيع قرش)', amount: diff });
      lines.push({ label: `ما دفعته عند المشاركة`, amount: cost, info: true }, { label: r.payout >= cost ? 'ربحك' : 'خسارتك', amount: r.payout - cost, info: true });
      shareReceipt(db, r.user_id, o, 'payout', null, lines, r.payout, now);
    }
    run(db, "UPDATE opportunities SET status='distributed' WHERE id=?", oppId);
    event(db, oppId, 'distributed', 'وُزّع صافي الحصيلة على المشاركين', now);
    audit(db, actor, 'opportunity.distribute', 'opportunity', oppId, { pool, expenses_paid: expPaid, shortfall: exp - expPaid }, now);
    return { pool, rows: rows.map(({ user_id, shares, payout }) => ({ user_id, shares, payout })) };
  });
}

// ───────── المزادات ─────────
export const totalFor = (basis, amount, qtyMilli) => (basis === 'lot' ? amount : Math.round((amount * qtyMilli) / 1000));
export const getAuction = (db, id) => one(db, 'SELECT * FROM auctions WHERE id=?', id) ?? fail('NOT_FOUND', 'المزاد غير موجود', 404);
const topBid = (db, auctionId) => one(db, 'SELECT * FROM bids WHERE auction_id=? ORDER BY amount DESC, id ASC LIMIT 1', auctionId);
const DURATIONS = [2, 6, 24].map((h) => h * 3600 * 1000);

// نسبة المنصة من مبيعات السوق والمزادات والمواشي. تُثبَّت على الأمر وقت إنشائه وتُخصم من البائع عند السداد.
// أصول الحصص مستثناة لأنها تدفع رسم المنصة من الفرصة نفسها.
export const marketCommission = (db) => Number(one(db, "SELECT value FROM settings WHERE key='market_commission_bps'")?.value ?? 0);
// إظهار النسبة للبائع قبل النشر أو إخفاؤها. المبلغ المخصوم يظهر دائمًا في أمر التسوية
export const marketCommissionVisible = (db) => (one(db, "SELECT value FROM settings WHERE key='market_commission_visible'")?.value ?? '1') === '1';
export function setMarketCommission(db, actor, bps, now, visible) {
  requireRole(actor, 'money');
  need(isInt(bps) && bps >= 0 && bps <= 3000, 'INVALID', 'النسبة بين 0 و30%.');
  const old = marketCommission(db);
  if (typeof visible === 'boolean') {
    const was = marketCommissionVisible(db);
    run(db, "INSERT INTO settings (key,value) VALUES ('market_commission_visible', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", visible ? '1' : '0');
    if (was !== visible) audit(db, actor, 'market.commission.visibility', 'settings', null, { visible }, now);
  }
  run(db, "INSERT INTO settings (key,value) VALUES ('market_commission_bps', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", String(bps));
  audit(db, actor, 'market.commission.set', 'settings', null, { bps, old_bps: old }, now);
}

// ───────── جدول الرسوم ─────────
export const feeSchedule = (db) => F.getSchedule(db);
export function setFeeSchedule(db, actor, input, now) {
  requireRole(actor, 'money');
  const s = F.normalize(input), bad = F.validate(s);
  need(!bad.length, 'INVALID', bad.join(' '));
  const old = F.getSchedule(db);
  run(db, "INSERT INTO settings (key,value) VALUES ('fee_schedule', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(s));
  audit(db, actor, 'fees.schedule.set', 'settings', null, { active: s.active, was_active: old.active }, now);
  return s;
}
// ما يُرسل للبائع: الجدول إن كان مفعّلًا والنسبة ظاهرة، ومعه نسبة السوق لكل ما لا قاعدة له
export function publicFees(db, staff) {
  const s = F.getSchedule(db), visible = marketCommissionVisible(db) || staff;
  return { active: s.active, schedule: s.active && visible ? s : null, market_bps: visible ? marketCommission(db) : null,
    groups: F.LIVE_GROUPS, goods: F.GOODS };
}
// تمييز العرض: يدفعه البائع من محفظته فورًا ولا يُرد، ولا ينتقل إلى إعادة الطرح
export function featureAuction(db, user, auctionId, now) {
  requireUser(user);
  return tx(db, () => {
    const a = getAuction(db, auctionId), s = F.getSchedule(db);
    need(a.seller_id === user.id, 'FORBIDDEN', 'يميّز البائع عرضه فقط', 403);
    need(['pending', 'open'].includes(a.status), 'BAD_STATE', 'التمييز للعروض المعروضة أو التي تنتظر الاعتماد.');
    need(!a.featured_at, 'BAD_STATE', 'العرض مميّز من قبل.');
    const fee = s.active ? s.feature[a.currency] : null;
    need(fee !== null && fee !== undefined, 'UNAVAILABLE', 'تمييز العروض غير متاح الآن.');
    if (fee > 0) {
      move(db, { userId: user.id, currency: a.currency, amount: -fee, kind: 'feature_fee', refType: 'auction', refId: a.id, idem: `feature:${a.id}:pay`, now });
      move(db, { userId: REVENUE_ID, currency: a.currency, amount: fee, kind: 'feature_fee', refType: 'auction', refId: a.id, idem: `feature:${a.id}:rev`, now });
    }
    run(db, 'UPDATE auctions SET featured_at=?, feature_fee=? WHERE id=?', now, fee, a.id);
    audit(db, user, 'auction.feature', 'auction', a.id, { fee }, now);
    return getAuction(db, a.id);
  });
}
// تحكم الإدارة في علامات العرض: التربية، وسوق الحلال، وإلغاء التمييز (للمدير، ولا يُرد الرسم تلقائيًا)
export function setAuctionFlags(db, actor, auctionId, f, now) {
  requireRole(actor, 'manage');
  const a = getAuction(db, auctionId);
  if (f.stud !== undefined || f.yard !== undefined) need(a.category === 'livestock', 'INVALID', 'التربية وسوق الحلال للمواشي فقط.');
  if (f.stud !== undefined) run(db, 'UPDATE auctions SET stud=? WHERE id=?', f.stud ? 1 : 0, a.id);
  if (f.yard !== undefined) run(db, 'UPDATE auctions SET yard=? WHERE id=?', f.yard ? 1 : 0, a.id);
  if (f.featured === false && a.featured_at) { requireRole(actor, 'admin'); run(db, 'UPDATE auctions SET featured_at=NULL WHERE id=?', a.id); }
  audit(db, actor, 'auction.flags', 'auction', a.id, f, now);
  return getAuction(db, a.id);
}
// البيع من سوق حلال مربوط بالتطبيق: يحدده مسؤول التشغيل، ويسري على الأوامر التي تنشأ بعده
export function setAuctionYard(db, actor, auctionId, on, now) {
  requireRole(actor, 'manage');
  const a = getAuction(db, auctionId);
  need(a.category === 'livestock', 'INVALID', 'سوق الحلال للمواشي فقط.');
  run(db, 'UPDATE auctions SET yard=? WHERE id=?', on ? 1 : 0, a.id);
  audit(db, actor, 'auction.yard', 'auction', a.id, { on: !!on }, now);
  return getAuction(db, a.id);
}
// سعر الصرف تحدده الإدارة حسب سعر الدولار. لا قيمة افتراضية: ما لم يُدخل لا يظهر مقابل بالليرة
export const fxVisible = (db) => (one(db, "SELECT value FROM settings WHERE key='fx_visible'")?.value ?? '1') === '1';
export const fxRate = (db) => { const r = one(db, 'SELECT rate, at FROM fx_rates ORDER BY id DESC LIMIT 1'); return { rate: r?.rate ?? null, at: r?.at ?? null, visible: fxVisible(db) }; };
export function setFxRate(db, actor, rate, now, visible) {
  requireRole(actor, 'money');
  need(isInt(rate) && rate > 0 && rate <= 100_000_000_00, 'INVALID', 'أدخل سعر الدولار بالليرة السورية، رقمًا أكبر من صفر.');
  const old = fxRate(db);
  if (typeof visible === 'boolean' && visible !== old.visible) {
    run(db, "INSERT INTO settings (key,value) VALUES ('fx_visible', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", visible ? '1' : '0');
    audit(db, actor, 'fx.visibility', 'settings', null, { visible }, now);
  }
  if (rate !== old.rate) {
    run(db, 'INSERT INTO fx_rates (rate, set_by, at) VALUES (?,?,?)', rate, actor.id, now);
    audit(db, actor, 'fx.set', 'settings', null, { rate, old_rate: old.rate }, now);
  }
  return fxRate(db);
}
export function fxHistory(db, actor) {
  requireRole(actor, 'staff');
  return all(db, 'SELECT f.id, f.rate, f.at, u.name AS by_name FROM fx_rates f LEFT JOIN users u ON u.id = f.set_by ORDER BY f.id DESC LIMIT 30');
}
// ===== نشرة الأسعار اليومية =====
// يضعها موظف الإدارة كل يوم بالليرة السورية حسب سعر الصرف الذي تحدده الإدارة. الأصناف والأسواق مفتوحة للإضافة
export const BULLETIN_CATS = { livestock: 'مواشٍ', feed: 'أعلاف', grain: 'حبوب', oil: 'زيت زيتون', other: 'أخرى' };
const cleanName = (s, max = 60) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');
const pctBps = (p, q) => (q ? Math.round(((p - q) * 10000) / q) : null); // التغير بنقاط الأساس (1% = 100)
export function bulletin(db, { all: withHidden = false } = {}) {
  const markets = all(db, `SELECT id, name, governorate, sort, active FROM bulletin_markets ${withHidden ? '' : 'WHERE active=1'} ORDER BY sort, id`);
  const items = all(db, `SELECT i.*, u.name AS by_name FROM bulletin_items i LEFT JOIN users u ON u.id = i.updated_by ${withHidden ? '' : 'WHERE i.active=1'} ORDER BY i.sort, i.id`);
  let updated = null;
  const out = markets.map((m) => {
    const its = items.filter((i) => i.market_id === m.id).map((i) => {
      if (i.active && (updated == null || i.updated_at > updated)) updated = i.updated_at;
      return { id: i.id, name: i.name, category: i.category, cat_name: BULLETIN_CATS[i.category], unit: i.unit, price: i.price, prev_price: i.prev_price,
        change_bps: pctBps(i.price, i.prev_price), active: !!i.active, updated_at: i.updated_at, series: all(db, 'SELECT price FROM bulletin_prices WHERE item_id=? ORDER BY at DESC, id DESC LIMIT 14', i.id).map((r) => r.price).reverse(), by_name: withHidden ? i.by_name : undefined };
    });
    const live = its.filter((i) => i.active);
    const base = new Map(items.map((i) => [i.id, i.base_price]));
    // مؤشر السوق: متوسط (السعر ÷ أول سعر) × 100 لأصنافه، وتغيره متوسط تغير الأصناف التي لها سعر سابق
    const index = live.length ? Math.round((live.reduce((s, i) => s + i.price / base.get(i.id), 0) / live.length) * 10000) / 100 : null;
    const ch = live.filter((i) => i.change_bps != null);
    return { id: m.id, name: m.name, governorate: m.governorate, active: !!m.active, items: its, index, change_bps: ch.length ? Math.round(ch.reduce((s, i) => s + i.change_bps, 0) / ch.length) : null };
  });
  return { markets: out, governorates: GOVERNORATES, updated_at: updated, fx: fxRate(db) };
}
export function addBulletinMarket(db, actor, name, now, governorate) {
  requireRole(actor, 'manage');
  const n = cleanName(name);
  need(n.length >= 2 && n.length <= 60, 'INVALID', 'اكتب اسم السوق (حرفان على الأقل).');
  need(GOVERNORATES.includes(governorate), 'INVALID', 'اختر محافظة السوق.');
  need(!one(db, 'SELECT 1 FROM bulletin_markets WHERE name=? AND governorate=?', n, governorate), 'DUPLICATE', 'هذا السوق موجود في هذه المحافظة.');
  const sort = (one(db, 'SELECT MAX(sort) m FROM bulletin_markets')?.m ?? 0) + 1;
  const id = Number(run(db, 'INSERT INTO bulletin_markets (name, governorate, sort, created_at) VALUES (?,?,?,?)', n, governorate, sort, now).lastInsertRowid);
  audit(db, actor, 'bulletin.market.add', 'bulletin_markets', id, { name: n, governorate }, now);
  return { id };
}
export function editBulletinMarket(db, actor, id, b, now) {
  requireRole(actor, 'manage');
  const m = one(db, 'SELECT * FROM bulletin_markets WHERE id=?', id);
  need(m, 'NOT_FOUND', 'السوق غير موجود.', 404);
  if (b.name != null) {
    const n = cleanName(b.name);
    need(n.length >= 2 && n.length <= 60, 'INVALID', 'اكتب اسم السوق (حرفان على الأقل).');
    need(!one(db, 'SELECT 1 FROM bulletin_markets WHERE name=? AND governorate IS ? AND id<>?', n, b.governorate ?? m.governorate, id), 'DUPLICATE', 'هذا السوق موجود في هذه المحافظة.');
    run(db, 'UPDATE bulletin_markets SET name=? WHERE id=?', n, id);
  }
  if (b.governorate != null) {
    need(GOVERNORATES.includes(b.governorate), 'INVALID', 'اختر محافظة السوق.');
    const n = b.name != null ? cleanName(b.name) : m.name;
    need(!one(db, 'SELECT 1 FROM bulletin_markets WHERE name=? AND governorate=? AND id<>?', n, b.governorate, id), 'DUPLICATE', 'هذا السوق موجود في هذه المحافظة.');
    run(db, 'UPDATE bulletin_markets SET governorate=? WHERE id=?', b.governorate, id);
  }
  if (typeof b.active === 'boolean') run(db, 'UPDATE bulletin_markets SET active=? WHERE id=?', b.active ? 1 : 0, id);
  audit(db, actor, 'bulletin.market.edit', 'bulletin_markets', id, b, now);
  return { ok: true };
}
const okPrice = (p) => isInt(p) && p > 0 && p <= 1_000_000_000_000;
export function addBulletinItem(db, actor, b, now) {
  requireRole(actor, 'manage');
  need(one(db, 'SELECT 1 FROM bulletin_markets WHERE id=?', b.market_id), 'NOT_FOUND', 'اختر السوق.', 404);
  const n = cleanName(b.name), unit = cleanName(b.unit, 20);
  need(n.length >= 2 && n.length <= 60, 'INVALID', 'اكتب اسم الصنف.');
  need(BULLETIN_CATS[b.category], 'INVALID', 'اختر القسم: مواشٍ أو أعلاف أو حبوب أو زيت زيتون أو أخرى.');
  need(unit.length >= 1 && unit.length <= 20, 'INVALID', 'اكتب الوحدة، مثل: طن، رأس، كغ قائم.');
  need(okPrice(b.price), 'INVALID', 'اكتب السعر بالليرة السورية، رقمًا صحيحًا أكبر من صفر.');
  need(!one(db, 'SELECT 1 FROM bulletin_items WHERE market_id=? AND name=?', b.market_id, n), 'DUPLICATE', 'هذا الصنف موجود في السوق نفسه.');
  const sort = (one(db, 'SELECT MAX(sort) m FROM bulletin_items')?.m ?? 0) + 1;
  return tx(db, () => {
    const id = Number(run(db, 'INSERT INTO bulletin_items (market_id,name,category,unit,price,base_price,sort,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?)', b.market_id, n, b.category, unit, b.price, b.price, sort, actor.id, now).lastInsertRowid);
    run(db, 'INSERT INTO bulletin_prices (item_id, price, set_by, at) VALUES (?,?,?,?)', id, b.price, actor.id, now);
    audit(db, actor, 'bulletin.item.add', 'bulletin_items', id, { name: n, price: b.price }, now);
    return { id };
  });
}
export function editBulletinItem(db, actor, id, b, now) {
  requireRole(actor, 'manage');
  const it = one(db, 'SELECT * FROM bulletin_items WHERE id=?', id);
  need(it, 'NOT_FOUND', 'الصنف غير موجود.', 404);
  const n = b.name != null ? cleanName(b.name) : it.name, unit = b.unit != null ? cleanName(b.unit, 20) : it.unit, cat = b.category ?? it.category;
  need(n.length >= 2 && n.length <= 60, 'INVALID', 'اكتب اسم الصنف.');
  need(unit.length >= 1 && unit.length <= 20, 'INVALID', 'اكتب الوحدة.');
  need(BULLETIN_CATS[cat], 'INVALID', 'القسم غير صحيح.');
  need(!one(db, 'SELECT 1 FROM bulletin_items WHERE market_id=? AND name=? AND id<>?', it.market_id, n, id), 'DUPLICATE', 'هذا الصنف موجود في السوق نفسه.');
  run(db, 'UPDATE bulletin_items SET name=?, unit=?, category=?, active=? WHERE id=?', n, unit, cat, typeof b.active === 'boolean' ? (b.active ? 1 : 0) : it.active, id);
  audit(db, actor, 'bulletin.item.edit', 'bulletin_items', id, b, now);
  return { ok: true };
}
// تحديث الأسعار: صنف واحد أو نشرة اليوم كاملة دفعة واحدة. السعر نفسه لا يُسجَّل تغييرًا
export function setBulletinPrices(db, actor, prices, now) {
  requireRole(actor, 'manage');
  need(Array.isArray(prices) && prices.length >= 1 && prices.length <= 500, 'INVALID', 'لا أسعار للحفظ.');
  return tx(db, () => {
    let changed = 0;
    for (const p of prices) {
      const it = one(db, 'SELECT * FROM bulletin_items WHERE id=?', p?.id);
      need(it, 'NOT_FOUND', 'صنف غير موجود في النشرة.', 404);
      need(okPrice(p.price), 'INVALID', `سعر «${it.name}» غير صحيح: اكتبه بالليرة، رقمًا صحيحًا أكبر من صفر.`);
      if (p.price === it.price) continue;
      run(db, 'UPDATE bulletin_items SET prev_price=price, price=?, updated_by=?, updated_at=? WHERE id=?', p.price, actor.id, now, it.id);
      run(db, 'INSERT INTO bulletin_prices (item_id, price, set_by, at) VALUES (?,?,?,?)', it.id, p.price, actor.id, now);
      audit(db, actor, 'bulletin.price', 'bulletin_items', it.id, { price: p.price, old: it.price }, now);
      changed++;
    }
    return { changed };
  });
}
export function deleteBulletinItem(db, actor, id, now) {
  requireRole(actor, 'manage');
  const it = one(db, 'SELECT * FROM bulletin_items WHERE id=?', id);
  need(it, 'NOT_FOUND', 'الصنف غير موجود.', 404);
  tx(db, () => { run(db, 'DELETE FROM bulletin_prices WHERE item_id=?', id); run(db, 'DELETE FROM bulletin_items WHERE id=?', id); });
  audit(db, actor, 'bulletin.item.delete', 'bulletin_items', id, { name: it.name }, now);
  return { ok: true };
}
export function bulletinHistory(db, itemId, limit = 30) {
  return all(db, 'SELECT price, at FROM bulletin_prices WHERE item_id=? ORDER BY id DESC LIMIT ?', itemId, limit);
}
const orderBps = (db, a) => (a.opportunity_id ? 0 : marketCommission(db));
// رسم الأمر: من جدول الرسوم إن كان مفعّلًا وله قاعدة لهذه الحالة، وإلا نسبة السوق كما كانت
export function orderFee(db, a, qtyMilli) {
  const q = F.quote(F.getSchedule(db), a, qtyMilli);
  return q ? { bps: q.bps, fixed: q.fixed, min: q.min, cap: q.cap_bps, rule: q.rule } : { bps: orderBps(db, a), fixed: 0, min: 0, cap: null, rule: null };
}
// موظف الفرع يعمل على مراكز فرعه فقط. من لا فرع له (الإدارة العامة) يعمل على الكل
function branchGuard(db, actor, centerId) {
  if (actor.branch_id == null) return;
  const c = one(db, 'SELECT branch_id FROM feed_centers WHERE id=?', centerId);
  // مخزون لم يُسنَد إلى فرع بعد (تاجر فتحه للتو) يبقى متاحًا حتى تسنده الإدارة العامة
  need(c && (c.branch_id == null || c.branch_id === actor.branch_id), 'FORBIDDEN', 'هذا المركز يتبع فرعًا آخر.', 403);
}
// ───────── النقل: البيزار وسيط ينقل من قرية البائع إلى المركز، ومن المركز إلى قرية المشتري ─────────
// أساس الأجرة تختاره الإدارة: off بلا نقل، village بالوحدة لكل قرية، km بالكيلومتر للنقلة، trip مبلغ ثابت للنقلة
export const TRANSPORT_MODES = ['off', 'village', 'km', 'trip'];
export const transportSettings = (db) => ({ mode: one(db, "SELECT value FROM settings WHERE key='transport_mode'")?.value ?? 'off', rate_km: Number(one(db, "SELECT value FROM settings WHERE key='transport_rate_km'")?.value ?? 0) });
export function setTransportSettings(db, actor, d, now) {
  requireRole(actor, 'money');
  need(TRANSPORT_MODES.includes(d.mode), 'INVALID', 'أساس الأجرة غير معروف.');
  need(isInt(d.rate_km) && d.rate_km >= 0, 'INVALID', 'أجرة الكيلومتر غير صحيحة.');
  const old = transportSettings(db);
  for (const [k, v] of [['transport_mode', d.mode], ['transport_rate_km', d.rate_km]]) run(db, 'INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
  audit(db, actor, 'transport.settings', 'settings', null, { ...d, old }, now);
}
export const listVillages = (db, all$ = false) => all(db, `SELECT v.*, c.name center FROM transport_villages v JOIN feed_centers c ON c.id=v.center_id ${all$ ? '' : 'WHERE v.active=1'} ORDER BY v.center_id, v.name`);
export function saveVillage(db, actor, d, now) {
  requireRole(actor, 'money');
  const name = String(d.name ?? '').trim();
  need(name.length >= 2 && name.length <= 60, 'INVALID', 'اكتب اسم القرية.');
  need(one(db, 'SELECT id FROM feed_centers WHERE id=? AND owner_id IS NULL', d.center_id), 'INVALID', 'اختر مركز التجميع.');
  for (const k of ['fee_head', 'fee_bag', 'fee_ton', 'distance_km', 'fee_trip']) need(isInt(d[k]) && d[k] >= 0, 'INVALID', 'قيمة التعرفة غير صحيحة.');
  need(d.distance_km <= 2000, 'INVALID', 'المسافة غير صحيحة.');
  const vals = [name, d.center_id, d.fee_head, d.fee_bag, d.fee_ton, d.distance_km, d.fee_trip, d.active === false ? 0 : 1];
  let id = d.id;
  if (id) { need(one(db, 'SELECT id FROM transport_villages WHERE id=?', id), 'NOT_FOUND', 'القرية غير موجودة', 404);
    need(!one(db, 'SELECT id FROM transport_villages WHERE name=? AND center_id=? AND id<>?', name, d.center_id, id), 'DUPLICATE', 'القرية مضافة لهذا المركز.', 409);
    run(db, 'UPDATE transport_villages SET name=?, center_id=?, fee_head=?, fee_bag=?, fee_ton=?, distance_km=?, fee_trip=?, active=? WHERE id=?', ...vals, id);
  } else { need(!one(db, 'SELECT id FROM transport_villages WHERE name=? AND center_id=?', name, d.center_id), 'DUPLICATE', 'القرية مضافة لهذا المركز.', 409);
    id = Number(run(db, 'INSERT INTO transport_villages (name,center_id,fee_head,fee_bag,fee_ton,distance_km,fee_trip,active,created_at) VALUES (?,?,?,?,?,?,?,?,?)', ...vals, now).lastInsertRowid); }
  audit(db, actor, 'transport.village.save', 'village', id, d, now);
  return id;
}
// وحدة النقل من العرض: رأس للمواشي، كيس، أو طن
const transportUnit = (a) => (a.category === 'livestock' || ['head', 'kg'].includes(a.price_basis) ? 'head' : a.price_basis === 'bag' || a.unit === 'كيس' ? 'bag' : a.price_basis === 'ton' || a.unit === 'طن' ? 'ton' : null);
// أجرة نقلة واحدة لكمية من عرض بين قرية ومركزها
export function transportFee(db, villageId, a, qtyMilli) {
  if (!villageId) return 0;
  return tariffFee(db, one(db, 'SELECT * FROM transport_villages WHERE id=? AND active=1', villageId), a, qtyMilli);
}
// الأجرة من سطر تعرفة (قرية أو خط بين محافظتين) بحسب الأساس الذي اختارته الإدارة
function tariffFee(db, v, a, qtyMilli) {
  const { mode, rate_km } = transportSettings(db);
  if (!v || mode === 'off') return 0;
  if (mode === 'km') return v.distance_km * rate_km;
  if (mode === 'trip') return v.fee_trip;
  const unit = transportUnit(a);
  return unit ? Math.round(((qtyMilli ?? a.quantity_milli) * v[`fee_${unit}`]) / 1000) : 0;
}
const villageOf = (db, id, centerId) => { if (id == null || id === '') return null; const v = one(db, 'SELECT * FROM transport_villages WHERE id=? AND active=1', id); need(v && v.center_id === centerId, 'INVALID', 'هذه القرية لا تتبع مركز التسليم المختار.'); return v.id; };
// المشتري يختار قبل السداد: يستلم من المركز، أو توصيل إلى قريته بأجرة تُضاف إلى ما يدفعه
// محافظة المركز من فرعه
export const centerGov = (db, centerId) => one(db, 'SELECT b.governorate g FROM feed_centers c JOIN branches b ON b.id=c.branch_id WHERE c.id=?', centerId)?.g ?? null;
// الخط بين محافظتين في أي اتجاه سُجّل
const routeBetween = (db, g1, g2) => (g1 && g2 && g1 !== g2 ? one(db, 'SELECT * FROM transport_routes WHERE active=1 AND ((from_gov=? AND to_gov=?) OR (from_gov=? AND to_gov=?)) ORDER BY (from_gov=?) DESC', g1, g2, g2, g1, g1) : null);
export const listRoutes = (db, all$ = false) => all(db, `SELECT * FROM transport_routes ${all$ ? '' : 'WHERE active=1'} ORDER BY from_gov, to_gov`);
export function saveRoute(db, actor, d, now) {
  requireRole(actor, 'money');
  need(GOVERNORATES.includes(d.from_gov) && GOVERNORATES.includes(d.to_gov) && d.from_gov !== d.to_gov, 'INVALID', 'اختر محافظتين مختلفتين.');
  for (const k of ['fee_head', 'fee_bag', 'fee_ton', 'distance_km', 'fee_trip']) need(isInt(d[k]) && d[k] >= 0, 'INVALID', 'قيمة التعرفة غير صحيحة.');
  need(d.distance_km <= 2000, 'INVALID', 'المسافة غير صحيحة.');
  const vals = [d.fee_head, d.fee_bag, d.fee_ton, d.distance_km, d.fee_trip, d.active === false ? 0 : 1];
  // الخط واحد في الاتجاهين: لا يُسجَّل مرتين
  const ex = one(db, 'SELECT id FROM transport_routes WHERE (from_gov=? AND to_gov=?) OR (from_gov=? AND to_gov=?)', d.from_gov, d.to_gov, d.to_gov, d.from_gov);
  let id = d.id;
  if (id) { need(one(db, 'SELECT id FROM transport_routes WHERE id=?', id), 'NOT_FOUND', 'الخط غير موجود', 404); need(!ex || ex.id === id, 'DUPLICATE', 'الخط بين هاتين المحافظتين مسجّل.', 409);
    run(db, 'UPDATE transport_routes SET from_gov=?, to_gov=?, fee_head=?, fee_bag=?, fee_ton=?, distance_km=?, fee_trip=?, active=? WHERE id=?', d.from_gov, d.to_gov, ...vals, id);
  } else { need(!ex, 'DUPLICATE', 'الخط بين هاتين المحافظتين مسجّل.', 409);
    id = Number(run(db, 'INSERT INTO transport_routes (from_gov,to_gov,fee_head,fee_bag,fee_ton,distance_km,fee_trip,active,created_at) VALUES (?,?,?,?,?,?,?,?,?)', d.from_gov, d.to_gov, ...vals, now).lastInsertRowid); }
  audit(db, actor, 'transport.route.save', 'route', id, d, now);
  return id;
}
export function setOrderDelivery(db, user, orderId, villageId, now, destCenterId) {
  requireUser(user);
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId);
    need(o && o.buyer_id === user.id, 'NOT_FOUND', 'الأمر غير موجود', 404);
    need(['awaiting_payment', 'awaiting_weight'].includes(o.status), 'BAD_STATE', 'يُختار التوصيل قبل السداد');
    const a = getAuction(db, o.auction_id);
    need(a.center_id, 'BAD_STATE', 'لا مركز تسليم لهذا العرض');
    const qty = a.price_basis === 'lot' ? a.quantity_milli : o.quantity_milli;
    // مركز في محافظة أخرى: تُنقل البضاعة إليه بأجرة الخط بين المحافظتين، ومنه يستلم المشتري أو تُوصَّل إلى قريته
    let dest = null, routeFee = 0;
    if (destCenterId != null && destCenterId !== '' && Number(destCenterId) !== a.center_id) {
      const dc = one(db, 'SELECT id FROM feed_centers WHERE id=? AND owner_id IS NULL AND active=1', destCenterId);
      const rt = dc && routeBetween(db, centerGov(db, a.center_id), centerGov(db, dc.id));
      need(rt, 'INVALID', 'لا خط نقل بين محافظة العرض ومحافظة هذا المركز.');
      dest = dc.id; routeFee = tariffFee(db, rt, a, qty);
    }
    const v = villageOf(db, villageId, dest ?? a.center_id), fee = routeFee + transportFee(db, v, a, qty);
    run(db, 'UPDATE orders SET dest_village_id=?, dest_center_id=?, transport_route=?, transport_buyer=? WHERE id=?', v, dest, routeFee, fee, orderId);
    audit(db, user, 'order.delivery', 'order', orderId, { village_id: v, center_id: dest, route_fee: routeFee, fee }, now);
    return one(db, 'SELECT * FROM orders WHERE id=?', orderId);
  });
}
export const SPECIES = ['sheep', 'goat', 'cattle', 'calf', 'camel'];
// المواشي: تُباع بالرأس أو قطيعًا كاملًا، بعدد صحيح، مع النوع والجنس والعمر والوزن
function livestockFields(d) {
  if (d.category !== 'livestock') return { species: null, breed: null, sex: null, age_months: null, avg_weight_kg: null, health_note: null };
  const opt = (v, max) => v == null || v === '' || (isInt(v) && v > 0 && v <= max);
  need(SPECIES.includes(d.species), 'INVALID', 'اختر نوع المواشي.');
  need(['male', 'female', 'mixed'].includes(d.sex), 'INVALID', 'اختر الجنس.');
  need(['head', 'lot', 'kg'].includes(d.price_basis), 'INVALID', 'المواشي تُباع بالرأس، أو قطيعًا كاملًا، أو بالكيلو قائمًا.');
  need(d.price_basis !== 'kg' || (d.mode === 'fixed' && isInt(d.avg_weight_kg) && d.avg_weight_kg > 0), 'INVALID', 'البيع بالكيلو للبيع العادي فقط، ويلزمه متوسط وزن الرأس.');
  need(isInt(d.quantity_milli) && d.quantity_milli % 1000 === 0, 'INVALID', 'أدخل عدد الرؤوس عددًا صحيحًا.');
  need(opt(d.age_months, 300) && opt(d.avg_weight_kg, 1500), 'INVALID', 'العمر أو الوزن غير صحيح.');
  const txt = (v, n) => { const t = String(v ?? '').trim(); need(t.length <= n, 'INVALID', 'النص طويل.'); return t || null; };
  return { species: d.species, breed: txt(d.breed, 40), sex: d.sex, age_months: d.age_months || null, avg_weight_kg: d.avg_weight_kg || null, health_note: txt(d.health_note, 200) };
}
// زيت الزيتون: بالتنكة (وزنها، 16 كغ عادةً)، أو الدفعة كاملة، أو بالطن؛ مع الدرجة والموسم والحموضة والمعصرة
export const OIL_GRADES = ['extra_virgin', 'virgin', 'ordinary'];
export const OIL_AGES = ['new', 'old']; // جديد: من موسم هذا العام، قديم: من موسم سابق. يُحدَّد دائمًا
function oilFields(d) {
  if (d.category !== 'oil') return { oil_grade: null, oil_season: null, oil_acidity: null, oil_press: null, oil_age: null };
  need(OIL_GRADES.includes(d.oil_grade), 'INVALID', 'اختر درجة الزيت.');
  need(OIL_AGES.includes(d.oil_age), 'INVALID', 'حدّد الزيت: جديد أم قديم.');
  need(['bag', 'lot', 'ton'].includes(d.price_basis), 'INVALID', 'زيت الزيتون يُباع بالتنكة، أو الدفعة كاملة، أو بالطن.');
  need(d.oil_acidity == null || d.oil_acidity === '' || (isInt(d.oil_acidity) && d.oil_acidity >= 0 && d.oil_acidity <= 1000), 'INVALID', 'الحموضة بين 0 و10%.');
  const txt = (v, n) => { const t = String(v ?? '').trim(); need(t.length <= n, 'INVALID', 'النص طويل.'); return t || null; };
  return { oil_grade: d.oil_grade, oil_season: txt(d.oil_season, 20), oil_acidity: d.oil_acidity === '' ? null : d.oil_acidity ?? null, oil_press: txt(d.oil_press, 60), oil_age: d.oil_age };
}
export function insertAuction(db, sellerId, d, status, now) {
  if (d.category === 'livestock') d = { ...d, unit: 'رأس' };
  if (d.category === 'oil' && d.price_basis === 'bag') d = { ...d, unit: d.unit || 'تنكة', bag_weight_kg: d.bag_weight_kg ?? 16 };
  const lv = livestockFields(d), oil = oilFields(d);
  // التسليم من مركز تجميع تابع للمنصة
  need(d.center_id == null || one(db, 'SELECT id FROM feed_centers WHERE id=? AND owner_id IS NULL AND active=1', d.center_id), 'INVALID', 'اختر مركز التجميع الذي يُسلَّم منه.');
  const origin = d.center_id == null ? null : villageOf(db, d.origin_village_id, d.center_id); // قرية البائع إن طلب النقل إلى المركز
  const mode = d.mode === 'fixed' ? 'fixed' : 'auction';
  if (mode === 'fixed') d = { ...d, min_increment: 1, reserve_price: null }; // السعر الثابت لا زيادة فيه ولا حد أدنى
  for (const k of ['quantity_milli', 'start_price', 'min_increment', 'duration_ms'])
    need(isInt(d[k]) && d[k] > 0, 'INVALID', `قيمة غير صحيحة: ${k}`);
  need(['ton', 'bag', 'head', 'lot'].includes(d.price_basis) || (d.price_basis === 'kg' && d.category === 'livestock'), 'INVALID', 'أساس السعر غير صحيح');
  need(d.price_basis !== 'bag' || (isInt(d.bag_weight_kg) && d.bag_weight_kg > 0), 'INVALID', 'حدّد وزن الكيس');
  need(d.reserve_price == null || (isInt(d.reserve_price) && d.reserve_price >= d.start_price), 'INVALID', 'الحد الأدنى للبيع لا يقل عن سعر البداية');
  need(d.duration_ms <= (mode === 'fixed' ? 30 : 14) * 24 * 3600 * 1000, 'INVALID', 'مدة العرض طويلة');
  need(d.title && d.category && d.currency && d.unit, 'INVALID', 'بيانات السلعة ناقصة');
  need(['USD', 'SYP'].includes(d.currency), 'INVALID', 'العملة: دولار أو ليرة سورية');
  need(['grain', 'feed', 'oil', 'livestock', 'sheep', 'meat', 'other', 'byproduct'].includes(d.category), 'INVALID', 'اختر صنف السلعة.');
  const r = run(db, `INSERT INTO auctions (seller_id,asset_id,opportunity_id,relisted_from,mode,title,category,quantity_milli,unit,price_basis,
    bag_weight_kg,location,inspection_at,currency,start_price,reserve_price,min_increment,ends_at,status,created_at,species,breed,sex,age_months,avg_weight_kg,health_note,center_id,origin_village_id,oil_grade,oil_season,oil_acidity,oil_press,oil_age)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    sellerId, d.asset_id ?? null, d.opportunity_id ?? null, d.relisted_from ?? null, mode, d.title, d.category, d.quantity_milli, d.unit, d.price_basis,
    d.bag_weight_kg ?? null, d.location ?? null, d.inspection_at ?? null, d.currency, d.start_price, d.reserve_price ?? null,
    d.min_increment, now + d.duration_ms, status, now, lv.species, lv.breed, lv.sex, lv.age_months, lv.avg_weight_kg, lv.health_note, d.center_id ?? null, origin, oil.oil_grade, oil.oil_season, oil.oil_acidity, oil.oil_press, oil.oil_age);
  return Number(r.lastInsertRowid);
}

// ───────── شريط البورصة: أسعار السوق الآن من العروض المفتوحة، بوحدة موحّدة لكل صنف ─────────
// المواشي للرأس (بالنوع)، زيت الزيتون للتنكة (بالدرجة)، الحبوب للطن، الأعلاف للكيس. نطاق من أدنى إلى أعلى، وعدد العروض.
export function marketTicker(db) {
  const groups = new Map();
  const add = (cat, sub, unit, currency, price) => {
    if (!(price > 0) || !Number.isFinite(price)) return;
    const k = `${cat}|${sub ?? ''}|${unit}|${currency}`;
    const g = groups.get(k) ?? { cat, sub: sub ?? null, unit, currency, min: Infinity, max: 0, count: 0 };
    g.min = Math.min(g.min, price); g.max = Math.max(g.max, price); g.count++;
    groups.set(k, g);
  };
  const rows = all(db, "SELECT a.*, (SELECT MAX(amount) FROM bids b WHERE b.auction_id=a.id) top FROM auctions a WHERE a.status='open'");
  for (const a of rows) {
    const p = a.mode === 'auction' && a.top ? a.top : a.start_price, n = a.quantity_milli / 1000;
    if (a.category === 'livestock') {
      const sp = a.species || 'sheep';
      if (a.price_basis === 'head') add('livestock', sp, 'head', a.currency, p);
      else if (a.price_basis === 'lot' && n > 0) add('livestock', sp, 'head', a.currency, p / n);
      else if (a.price_basis === 'kg' && a.avg_weight_kg) add('livestock', sp, 'head', a.currency, p * a.avg_weight_kg);
    } else if (a.category === 'oil') {
      if (a.price_basis === 'bag') add('oil', a.oil_grade, 'tin', a.currency, p);
      else if (a.price_basis === 'lot' && n > 0) add('oil', a.oil_grade, 'tin', a.currency, p / n);
    } else if (a.category === 'grain') {
      if (a.price_basis === 'ton') add('grain', null, 'ton', a.currency, p);
      else if (a.price_basis === 'bag' && a.bag_weight_kg) add('grain', null, 'ton', a.currency, (p * 1000) / a.bag_weight_kg);
    } else if (a.category === 'feed' && a.price_basis === 'bag') add('feed', null, 'bag', a.currency, p);
  }
  // مخزون مراكز العلف والحبوب: الحبوب للطن، والعلف للكيس
  for (const s of all(db, 'SELECT s.* FROM feed_stock s JOIN feed_centers c ON c.id=s.center_id WHERE c.active=1 AND s.bags>0')) {
    if (s.category === 'grain') add('grain', null, 'ton', s.currency, s.unit === 'ton' ? s.price : (s.price * 1000) / s.bag_kg);
    else if (s.category === 'feed') add('feed', null, 'bag', s.currency, s.price);
  }
  const order = { livestock: 0, oil: 1, grain: 2, feed: 3 };
  const subOrder = (g) => (g.cat === 'livestock' ? SPECIES.indexOf(g.sub) : g.cat === 'oil' ? OIL_GRADES.indexOf(g.sub) : 0);
  return [...groups.values()].map((g) => ({ ...g, min: Math.round(g.min), max: Math.round(g.max) }))
    .sort((x, y) => order[x.cat] - order[y.cat] || subOrder(x) - subOrder(y) || x.currency.localeCompare(y.currency));
}

export const LIVESTOCK_SELLERS = ['sheep_trader', 'breeder'];
export function createAuction(db, user, d, now) {
  requireUser(user);
  need(d.category !== 'livestock' || LIVESTOCK_SELLERS.includes(user.account_type) || ROLE.manage.includes(user.role), 'FORBIDDEN', 'إضافة المواشي لحساب تاجر الأغنام أو المربّي.', 403);
  return tx(db, () => {
    const id = insertAuction(db, user.id, { ...d, asset_id: null, opportunity_id: null, relisted_from: null }, 'pending', now);
    if (d.urgent) { // البيع المستعجل يُبلَّغ به الأقربون عند الاعتماد. حد يمنع إغراق الناس بالرسائل
      need(one(db, "SELECT COUNT(*) n FROM auctions WHERE seller_id=? AND urgent=1 AND status IN ('pending','open')", user.id).n < 2, 'LIMIT', 'عندك عرضان مستعجلان قائمان. انتظر بيع أحدهما.');
      run(db, 'UPDATE auctions SET urgent=1 WHERE id=?', id);
    }
    if (d.stud && d.category === 'livestock') run(db, 'UPDATE auctions SET stud=1 WHERE id=?', id);
    if (d.category === 'byproduct') run(db, 'UPDATE auctions SET bp_kind=? WHERE id=?', ['wool', 'milk', 'cheese', 'manure', 'hides', 'other'].includes(d.bp_kind) ? d.bp_kind : 'other', id); // المنتجات الجانبية // مواشي تربية وسلالات: لها رسمها في جدول الرسوم
    audit(db, user, d.mode === 'fixed' ? 'listing.create' : 'auction.create', 'auction', id, null, now);
    return id;
  });
}
// ───────── وثائق العرض: الشهادة البيطرية للمواشي، وشهادة الميزان لما يباع بالطن أو دفعة كاملة من الحبوب والأعلاف ─────────
export const DOC_KINDS = { vet: 'الشهادة البيطرية', weigh: 'شهادة الميزان' };
export const requiredDocs = (a) => (a.opportunity_id ? [] : a.category === 'livestock' ? ['vet'] : ['grain', 'feed'].includes(a.category) && ['ton', 'lot'].includes(a.price_basis) ? ['weigh'] : []);
export const auctionDocs = (db, auctionId) => all(db, 'SELECT id, kind, cert_no, issuer, issued_date, weight_g, file_kind, file, created_at FROM auction_docs WHERE auction_id=? ORDER BY id', auctionId).map((x) => ({ ...x, url: `/adoc/${x.file}`, file: undefined }));
const missingDocs = (db, a) => requiredDocs(a).filter((k) => !one(db, 'SELECT id FROM auction_docs WHERE auction_id=? AND kind=?', a.id, k));
export function auctionDocSlot(db, user, auctionId, meta, now = Date.now()) {
  requireUser(user);
  const a = getAuction(db, auctionId);
  need(a.seller_id === user.id || ROLE.manage.includes(user.role) || isAssessorOf(db, user, a), 'FORBIDDEN', 'يرفع الوثيقة البائع أو الإدارة', 403);
  need(['pending', 'open'].includes(a.status), 'BAD_STATE', 'العرض مغلق');
  need(DOC_KINDS[meta.kind], 'INVALID', 'نوع الوثيقة غير معروف');
  const no = String(meta.cert_no ?? '').trim(), issuer = String(meta.issuer ?? '').trim(), date = String(meta.date ?? '').trim();
  need(no && no.length <= 60 && issuer && issuer.length <= 120, 'INVALID', meta.kind === 'vet' ? 'اكتب رقم الشهادة واسم الطبيب البيطري' : 'اكتب رقم الوصل واسم الميزان');
  need(/^\d{4}-\d{2}-\d{2}$/.test(date), 'INVALID', 'تاريخ الوثيقة غير صحيح');
  const t = Date.parse(date);
  need(t <= now + 86_400_000 && t >= now - 30 * 86_400_000, 'INVALID', 'الوثيقة يجب أن تكون صادرة خلال آخر 30 يومًا');
  const w = meta.weight_kg == null || meta.weight_kg === '' ? null : Number(meta.weight_kg);
  need(meta.kind !== 'weigh' || (w > 0 && w < 1e8), 'INVALID', 'اكتب الوزن الصافي في شهادة الميزان بالكيلو');
  need(one(db, 'SELECT COUNT(*) n FROM auction_docs WHERE auction_id=?', auctionId).n < 6, 'LIMIT', 'أقصى عدد للوثائق 6');
  return { kind: meta.kind, cert_no: no, issuer, issued_date: date, weight_g: w == null ? null : Math.round(w * 1000) };
}
export function addAuctionDoc(db, user, auctionId, m, f, now) {
  const id = Number(run(db, 'INSERT INTO auction_docs (auction_id,kind,cert_no,issuer,issued_date,weight_g,file_kind,mime,size,file,by_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    auctionId, m.kind, m.cert_no, m.issuer, m.issued_date, m.weight_g, f.kind, f.mime, f.size, f.file, user.id, now).lastInsertRowid);
  audit(db, user, 'auction.doc', 'auction', auctionId, { kind: m.kind, cert_no: m.cert_no }, now);
  return { id, url: `/adoc/${f.file}` };
}
export function removeAuctionDoc(db, user, id, now) {
  const x = one(db, 'SELECT * FROM auction_docs WHERE id=?', id) ?? fail('NOT_FOUND', 'الوثيقة غير موجودة', 404);
  const a = getAuction(db, x.auction_id);
  need(ROLE.manage.includes(user?.role) || (a.seller_id === user?.id && a.status === 'pending'), 'FORBIDDEN', 'حذف الوثيقة للإدارة، أو للبائع قبل الاعتماد', 403);
  run(db, 'DELETE FROM auction_docs WHERE id=?', id);
  audit(db, user, 'auction.doc_remove', 'auction', x.auction_id, { kind: x.kind }, now);
  return { file: x.file };
}
export const auctionDocByFile = (db, file) => one(db, 'SELECT mime, file FROM auction_docs WHERE file=?', file);
export function approveAuction(db, actor, auctionId, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const a = getAuction(db, auctionId);
    need(a.status === 'pending', 'BAD_STATE', 'المزاد ليس بانتظار الاعتماد');
    const miss = missingDocs(db, a);
    need(!miss.length, 'DOCS_REQUIRED', `لا يُعتمد العرض قبل رفع ${miss.map((k) => DOC_KINDS[k]).join(' و')}.`);
    run(db, "UPDATE auctions SET status='open', ends_at=? WHERE id=?", now + (a.ends_at - a.created_at), auctionId); // المدة تبدأ من الاعتماد
    audit(db, actor, 'auction.approve', 'auction', auctionId, null, now);
    if (a.urgent) notifyUrgent(db, a, now);
  });
}

// طرح أصل ممول في سوق المزادات نفسه
export function listOpportunityForSale(db, actor, oppId, d, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(o.status === 'holding', 'BAD_STATE', 'الأصل ليس جاهزًا للعرض');
    const asset = one(db, 'SELECT * FROM assets WHERE id=?', o.asset_id);
    need(!one(db, "SELECT id FROM auctions WHERE asset_id=? AND status IN ('pending','open')", asset.id), 'ASSET_BUSY', 'الدفعة مطروحة في مزاد نشط');
    const id = insertAuction(db, ESCROW_ID, {
      // أصل الحصص يُباع كاملًا بالمزاد، ولا نقل على البائع (حساب الأمانات): التوزيع على حصيلة البيع كلها
      ...d, mode: 'auction', origin_village_id: null, asset_id: asset.id, opportunity_id: o.id, title: d.title ?? asset.title, category: asset.kind,
      quantity_milli: asset.quantity_milli, unit: asset.unit, location: asset.location, currency: o.currency,
    }, 'open', now);
    run(db, "UPDATE opportunities SET status='listed' WHERE id=?", oppId);
    run(db, "UPDATE assets SET status='listed' WHERE id=?", asset.id);
    event(db, oppId, 'listed', `عُرض الأصل للبيع في المزاد رقم ${id}`, now);
    audit(db, actor, 'opportunity.list', 'opportunity', oppId, { auction_id: id }, now);
    return id;
  });
}

export function nextMinimum(db, a) {
  const top = topBid(db, a.id);
  return top ? top.amount + a.min_increment : a.start_price;
}

export function placeBid(db, user, auctionId, amount, idem, now) {
  requireUser(user);
  need(isInt(amount) && amount > 0, 'INVALID', 'مبلغ المزايدة غير صحيح');
  need(typeof idem === 'string' && idem.length >= 8, 'INVALID', 'مفتاح الطلب مفقود');
  return tx(db, () => {
    const dup = one(db, 'SELECT * FROM bids WHERE auction_id=? AND bidder_id=? AND idem_key=?', auctionId, user.id, idem);
    if (dup) return { bid: dup, duplicate: true }; // لا يُسجَّل العرض مرتين
    const a = getAuction(db, auctionId);
    need(a.mode === 'auction', 'NOT_AUCTION', 'هذا عرض بسعر ثابت. اشترِ مباشرة دون مزايدة.');
    need(a.status === 'open' && now < a.ends_at, 'AUCTION_CLOSED', 'أُغلق المزاد');
    need(a.seller_id !== user.id, 'SELLER_CANNOT_BID', 'لا يزايد البائع على عرضه', 403);
    const min = nextMinimum(db, a);
    need(amount >= min, 'BID_TOO_LOW', `أقل مزايدة مقبولة ${min}`);
    const r = run(db, 'INSERT INTO bids (auction_id,bidder_id,amount,total,idem_key,created_at) VALUES (?,?,?,?,?,?)',
      auctionId, user.id, amount, totalFor(a.price_basis, amount, a.quantity_milli), idem, now);
    return { bid: one(db, 'SELECT * FROM bids WHERE id=?', Number(r.lastInsertRowid)), duplicate: false };
  });
}

// البيع العادي بسعر ثابت: يشتري المشتري كمية من العرض مباشرة دون مزايدة
export function buyFixed(db, user, auctionId, qtyMilli, idem, now) {
  requireUser(user);
  need(typeof idem === 'string' && idem.length >= 8, 'INVALID', 'مفتاح الطلب مفقود');
  return tx(db, () => {
    const dup = one(db, 'SELECT * FROM orders WHERE buyer_id=? AND idem_key=?', user.id, idem);
    if (dup) return { order: dup, duplicate: true }; // لا يُسجَّل الشراء مرتين عند ضعف الاتصال
    const a = getAuction(db, auctionId);
    need(a.mode === 'fixed', 'NOT_FIXED', 'هذا مزاد. قدّم عرضك بالمزايدة.');
    need(a.status === 'open' && now < a.ends_at, 'AUCTION_CLOSED', 'انتهى العرض');
    need(a.seller_id !== user.id, 'SELLER_CANNOT_BID', 'لا يشتري البائع من عرضه', 403);
    const left = a.quantity_milli - a.sold_milli;
    if (a.price_basis === 'lot') qtyMilli = left; // الدفعة الكاملة لا تُجزَّأ
    need(isInt(qtyMilli) && qtyMilli > 0, 'INVALID', 'أدخل كمية صحيحة.');
    need(a.price_basis === 'ton' || qtyMilli % 1000 === 0, 'INVALID', 'أدخل عددًا صحيحًا لهذه الوحدة.');
    need(qtyMilli <= left, 'SOLD_OUT', 'الكمية المتاحة لا تكفي.');
    const byKg = a.price_basis === 'kg'; // بالكيلو: الإجمالي بعد وزن التسليم
    const total = byKg ? 0 : totalFor(a.price_basis, a.start_price, qtyMilli);
    need(byKg || total > 0, 'INVALID', 'الكمية أقل من أصغر مبلغ يمكن دفعه.');
    const fee = orderFee(db, a, qtyMilli);
    const r = run(db, 'INSERT INTO orders (auction_id,buyer_id,seller_id,currency,total,quantity_milli,idem_key,commission_bps,fee_fixed,fee_min,fee_cap_bps,fee_rule,transport_seller,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      auctionId, user.id, a.seller_id, a.currency, total, qtyMilli, idem, fee.bps, fee.fixed, fee.min, fee.cap, fee.rule, transportFee(db, a.origin_village_id, a, qtyMilli), byKg ? 'awaiting_weight' : 'awaiting_payment', now);
    run(db, 'UPDATE auctions SET sold_milli=sold_milli+?, status=? WHERE id=?', qtyMilli, qtyMilli === left ? 'sold' : 'open', auctionId);
    audit(db, user, 'listing.buy', 'auction', auctionId, { quantity_milli: qtyMilli, total }, now);
    return { order: one(db, 'SELECT * FROM orders WHERE id=?', Number(r.lastInsertRowid)), duplicate: false };
  });
}

function revertOppToHolding(db, a, note, now) {
  if (!a.opportunity_id) return;
  run(db, "UPDATE opportunities SET status='holding' WHERE id=?", a.opportunity_id);
  run(db, "UPDATE assets SET status='holding' WHERE id=?", a.asset_id);
  event(db, a.opportunity_id, 'holding', note, now);
}

// الإغلاق: يرسو على أعلى عرض صحيح يستوفي الحد الأدنى، وإلا يُغلق دون بيع
export function closeAuction(db, auctionId, now) {
  return tx(db, () => {
    const a = getAuction(db, auctionId);
    if (a.status !== 'open') return a;
    need(now >= a.ends_at, 'NOT_ENDED', 'لم ينتهِ وقت المزاد');
    if (a.mode === 'fixed') { // انتهت مدة عرض السعر الثابت: يُغلق بما بيع منه
      run(db, 'UPDATE auctions SET status=? WHERE id=?', a.sold_milli > 0 ? 'sold' : 'unsold', auctionId);
      return getAuction(db, auctionId);
    }
    const top = topBid(db, auctionId);
    if (!top || (a.reserve_price != null && top.amount < a.reserve_price)) {
      run(db, "UPDATE auctions SET status='unsold' WHERE id=?", auctionId);
      revertOppToHolding(db, a, 'أُغلق المزاد دون بيع، ويمكن إعادة الطرح', now);
    } else {
      run(db, "UPDATE auctions SET status='sold', winner_bid_id=? WHERE id=?", top.id, auctionId);
      const fee = orderFee(db, a, a.quantity_milli);
      run(db, "INSERT INTO orders (auction_id,buyer_id,seller_id,currency,total,commission_bps,fee_fixed,fee_min,fee_cap_bps,fee_rule,transport_seller,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'awaiting_payment', ?)",
        auctionId, top.bidder_id, a.seller_id, a.currency, top.total, fee.bps, fee.fixed, fee.min, fee.cap, fee.rule, transportFee(db, a.origin_village_id, a, a.quantity_milli), now);
    }
    audit(db, null, 'auction.close', 'auction', auctionId, { top: top?.amount ?? null }, now);
    return getAuction(db, auctionId);
  });
}
export function closeDueAuctions(db, now) {
  for (const a of all(db, "SELECT id FROM auctions WHERE status='open' AND ends_at<=?", now)) closeAuction(db, a.id, now);
}

export function relistAuction(db, user, auctionId, d, now) {
  requireUser(user);
  return tx(db, () => {
    const a = getAuction(db, auctionId);
    need(a.status === 'unsold', 'BAD_STATE', 'إعادة الطرح للعروض المغلقة دون بيع');
    need(!one(db, "SELECT 1 FROM auctions WHERE relisted_from=? AND status<>'cancelled'", a.id), 'BAD_STATE', 'أُعيد طرح هذا العرض مسبقًا');
    need(!a.opportunity_id, 'BAD_STATE', 'أصول الفرص يعيد طرحها مسؤول التشغيل من صفحة الفرصة');
    need(a.seller_id === user.id || ROLE.manage.includes(user.role), 'FORBIDDEN', 'ليس مزادك', 403);
    return insertAuction(db, a.seller_id, {
      title: a.title, category: a.category, quantity_milli: a.quantity_milli, unit: a.unit, price_basis: a.price_basis,
      bag_weight_kg: a.bag_weight_kg, location: a.location, inspection_at: a.inspection_at, currency: a.currency, center_id: a.center_id, origin_village_id: a.origin_village_id,
      species: a.species, breed: a.breed, sex: a.sex, age_months: a.age_months, avg_weight_kg: a.avg_weight_kg, health_note: a.health_note,
      oil_grade: a.oil_grade, oil_season: a.oil_season, oil_acidity: a.oil_acidity, oil_press: a.oil_press, oil_age: a.oil_age,
      start_price: d.start_price ?? a.start_price, reserve_price: d.reserve_price === undefined ? a.reserve_price : d.reserve_price,
      min_increment: a.min_increment, duration_ms: d.duration_ms, relisted_from: a.id, mode: a.mode,
    }, 'pending', now);
  });
}

// السداد: يُخصم مرة واحدة فقط مهما تكرر الطلب
export function payOrder(db, user, orderId, now) {
  requireUser(user);
  return tx(db, () => payOrderIn(db, user, orderId, now));
}
function payOrderIn(db, user, orderId, now) {
  {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId);
    need(o && o.buyer_id === user.id, 'NOT_FOUND', 'أمر التسوية غير موجود', 404);
    need(o.status !== 'awaiting_weight', 'BAD_STATE', 'الإجمالي يُحسب بعد تسجيل الوزن عند التسليم.');
    if (o.status !== 'awaiting_payment') { need(o.status !== 'void', 'BAD_STATE', 'أُلغي الأمر'); return { order: o, duplicate: true }; }
    const commission = F.commissionOf(o); // الأوامر القديمة تُحسب كما كانت: النسبة وحدها
    // كلٌّ يدفع نقلته: التوصيل يضاف إلى ما يدفعه المشتري، ونقل البائع إلى المركز يُخصم من ثمنه (ولا يتجاوز ما بقي له)
    const trSeller = Math.min(o.transport_seller, o.total - commission), transport = trSeller + o.transport_buyer;
    // الثمن كله يُحجز في حساب الأمانات، ولا يصل البائع إلا بعد الاستلام ومرور مهلة الاعتراض
    const held = o.total + o.transport_buyer;
    move(db, { userId: o.buyer_id, currency: o.currency, amount: -held, kind: 'auction_payment', refType: 'order', refId: o.id, idem: `order:${o.id}:pay`, now });
    move(db, { userId: holdId(db), currency: o.currency, amount: held, kind: 'sale_hold', refType: 'order', refId: o.id, idem: `order:${o.id}:hold`, now });
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    run(db, "UPDATE orders SET status='paid', commission=?, transport_seller=?, hold_amount=?, handover_code=?, code_tries=0 WHERE id=?", commission, trSeller, held, code, o.id);
    notify(db, o.buyer_id, `رمز استلام الأمر ${o.id}: ${code}`, 'أعطِ هذا الرمز لموظف المركز عند استلام البضاعة فقط، ولا تعطه لأحد قبلها. المبلغ محجوز لدى البيزار حتى تستلم.', '#/mine', now);
    void transport;
    const a = getAuction(db, o.auction_id);
    if (a.opportunity_id) {
      const opp = getOpp(db, a.opportunity_id);
      const fee = Math.round((o.total * opp.fee_bps) / 10000);
      run(db, "UPDATE opportunities SET status='sold', sale_amount=? WHERE id=?", o.total - trSeller, opp.id);
      run(db, "UPDATE assets SET status='sold' WHERE id=?", a.asset_id);
      if (fee > 0) { // رسوم المنصة مرة واحدة: الفهرس الفريد يمنع التكرار
        run(db, "INSERT INTO expenses (opportunity_id,kind,label,amount,idem_key,created_at) VALUES (?, 'platform_fee', 'رسوم المنصة', ?, 'platform_fee', ?)", opp.id, fee, now);
        move(db, { userId: ESCROW_ID, currency: o.currency, amount: -fee, kind: 'platform_fee', refType: 'opportunity', refId: opp.id, idem: `opp:${opp.id}:fee-out`, now });
        move(db, { userId: REVENUE_ID, currency: o.currency, amount: fee, kind: 'platform_fee', refType: 'opportunity', refId: opp.id, idem: `opp:${opp.id}:fee-in`, now });
      }
      event(db, opp.id, 'sold', 'تم البيع وحُصّلت القيمة', now);
    }
    audit(db, user, 'order.pay', 'order', o.id, { total: o.total, commission }, now);
    return { order: one(db, 'SELECT * FROM orders WHERE id=?', o.id), duplicate: false };
  }
}

export function voidUnpaidOrder(db, actor, orderId, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId);
    need(o && ['awaiting_payment', 'awaiting_weight'].includes(o.status), 'BAD_STATE', 'الأمر ليس بانتظار السداد');
    const a = getAuction(db, o.auction_id);
    run(db, "UPDATE orders SET status='void' WHERE id=?", orderId);
    const ro = one(db, "SELECT * FROM request_offers WHERE order_id=? AND status='accepted'", o.id);
    if (ro) { // أمر من طلب شراء: العرض الداخلي يُلغى ولا يُنشر، والكمية تعود إلى الطلب ليقبل المشتري عرضًا آخر
      run(db, "UPDATE auctions SET status='cancelled' WHERE id=?", a.id);
      run(db, "UPDATE request_offers SET status='withdrawn' WHERE id=?", ro.id);
      run(db, "UPDATE requests SET filled_milli=filled_milli-?, status=CASE WHEN expires_at>? THEN 'open' ELSE 'expired' END WHERE id=?", o.quantity_milli, now, ro.request_id);
    } else if (a.mode === 'fixed') { // تعود الكمية إلى العرض، ويُفتح من جديد إن بقيت مدته
      run(db, 'UPDATE auctions SET sold_milli=sold_milli-?, status=? WHERE id=?', o.quantity_milli, now < a.ends_at ? 'open' : (a.sold_milli - o.quantity_milli > 0 ? 'sold' : 'unsold'), a.id);
    } else {
      run(db, "UPDATE auctions SET status='unsold', winner_bid_id=NULL WHERE id=?", a.id);
      revertOppToHolding(db, a, 'تعذّر سداد المشتري، ويمكن إعادة الطرح', now);
    }
    audit(db, actor, 'order.void', 'order', orderId, null, now);
  });
}
// الوزن القائم عند التسليم: يسجله موظف المستودع أو التشغيل، فيُحسب الإجمالي. التصحيح ممكن قبل السداد، وكل تسجيل في سجل التدقيق
export function recordOrderWeight(db, actor, orderId, weightMilli, now) {
  requireRole(actor, 'weigh');
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId) ?? fail('NOT_FOUND', 'الأمر غير موجود', 404);
    const a = getAuction(db, o.auction_id);
    need(a.price_basis === 'kg', 'BAD_STATE', 'هذا الأمر لا يُباع بالوزن');
    if (a.center_id) branchGuard(db, actor, a.center_id); // الوزن في مركز التسليم، ويسجله موظف فرعه
    need(['awaiting_weight', 'awaiting_payment'].includes(o.status), 'BAD_STATE', 'لا يُعدَّل الوزن بعد السداد');
    // الوزن الأول يسجله أمين المستودع. تعديله بعد الحفظ قرار مدير الفرع (التشغيل) أو الإدارة
    need(o.weight_milli == null || ROLE.manage.includes(actor.role), 'FORBIDDEN', 'الوزن محفوظ. تعديله يحتاج مدير الفرع.', 403);
    const heads = o.quantity_milli / 1000;
    need(isInt(weightMilli) && weightMilli > 0 && weightMilli <= heads * 1500_000, 'INVALID', 'الوزن غير صحيح.');
    const total = Math.round((a.start_price * weightMilli) / 1000);
    need(total > 0, 'INVALID', 'الوزن غير صحيح.');
    run(db, "UPDATE orders SET weight_milli=?, total=?, status='awaiting_payment' WHERE id=?", weightMilli, total, orderId);
    audit(db, actor, 'order.weigh', 'order', orderId, { weight_milli: weightMilli, old_weight_milli: o.weight_milli, total, old_total: o.total }, now);
    return one(db, 'SELECT * FROM orders WHERE id=?', orderId);
  });
}
// ───────── الاستلام: برمز المشتري، بإثبات، وعلى دفعات، ثم مهلة اعتراض قبل وصول المال للبائع ─────────
export const disputeHours = (db) => Number(one(db, "SELECT value FROM settings WHERE key='dispute_hours'")?.value ?? 24);
// حساب الأمانات الذي يُحجز فيه ثمن البيع: حساب نظام يُنشأ مرة واحدة ويُحفظ رقمه في الإعدادات
export function holdId(db) {
  const v = one(db, "SELECT value FROM settings WHERE key='hold_account_id'")?.value;
  if (v) return Number(v);
  const id = Number(run(db, "INSERT INTO users (name, role) VALUES ('أمانات البيع حتى الاستلام', 'system')").lastInsertRowid);
  run(db, "INSERT OR REPLACE INTO settings (key, value) VALUES ('hold_account_id', ?)", String(id));
  return id;
}
const orderQty = (db, o) => o.quantity_milli ?? getAuction(db, o.auction_id).quantity_milli;
export function markDelivered(db, actor, orderId, now, b = {}) {
  requireRole(actor, 'weigh');
  const o0 = one(db, 'SELECT * FROM orders WHERE id=?', orderId) ?? fail('NOT_FOUND', 'الأمر غير موجود', 404);
  need(o0.status === 'paid', 'BAD_STATE', 'التسليم بعد السداد');
  { // الصلاحية والحالة أولًا، ثم الرمز
    const a0 = getAuction(db, o0.auction_id);
    if (o0.dest_center_id ?? a0.center_id) branchGuard(db, actor, o0.dest_center_id ?? a0.center_id);
    need(a0.category !== 'livestock' || o0.arrived_at != null, 'BAD_STATE', 'سجّل وصول المواشي إلى المركز قبل تسليمها.');
  }
  const noCode = String(b.no_code_reason ?? '').trim();
  if (noCode) need(ROLE.manage.includes(actor.role), 'FORBIDDEN', 'التسليم بلا رمز قرار مدير الفرع أو الإدارة', 403);
  else {
    need(o0.code_tries < 5, 'LOCKED', 'أُدخل رمز خاطئ 5 مرات. التسليم الآن يحتاج مدير الفرع مع ذكر السبب.', 423);
    if (String(b.code ?? '').trim() !== o0.handover_code) {
      run(db, 'UPDATE orders SET code_tries=code_tries+1 WHERE id=?', orderId);   // خارج المعاملة: تبقى المحاولة محسوبة
      audit(db, actor, 'order.code_wrong', 'order', orderId, null, now);
      fail('BAD_CODE', `رمز الاستلام غير صحيح. بقيت ${4 - o0.code_tries} محاولات.`);
    }
  }
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId);
    need(o.status === 'paid', 'BAD_STATE', 'التسليم بعد السداد');
    const a = getAuction(db, o.auction_id);
    if (o.dest_center_id ?? a.center_id) branchGuard(db, actor, o.dest_center_id ?? a.center_id); // يسلّم موظف فرع المركز الذي يستلم منه المشتري
    need(a.category !== 'livestock' || o.arrived_at != null, 'BAD_STATE', 'سجّل وصول المواشي إلى المركز قبل تسليمها.');
    const qtyAll = orderQty(db, o), left = qtyAll - o.delivered_milli;
    const whole = a.price_basis === 'lot' || a.price_basis === 'kg';      // الدفعة الكاملة والبيع بالوزن يُسلَّمان مرة واحدة
    const qty = b.qty_milli == null || b.qty_milli === '' ? left : Number(b.qty_milli);
    need(isInt(qty) && qty > 0 && qty <= left, 'INVALID', 'الكمية المسلَّمة غير صحيحة');
    need(!whole || qty === left, 'INVALID', 'هذا الأمر يُسلَّم دفعة واحدة كاملة');
    const weight = b.weight_milli == null || b.weight_milli === '' ? null : Number(b.weight_milli);
    // المواشي لا تُسلَّم بلا شهادة بيطرية: رقمها والطبيب وتاريخها، وصورتها تُرفع مع التسليم
    const vet = { no: String(b.vet_cert_no ?? '').trim(), name: String(b.vet_name ?? '').trim(), date: String(b.vet_date ?? '').trim() };
    let vetDoc = null;
    if (a.category === 'livestock' && !vet.no) { // شهادة العرض نفسها تكفي إن لم يمض عليها 30 يومًا
      vetDoc = one(db, "SELECT * FROM auction_docs WHERE auction_id=? AND kind='vet' ORDER BY issued_date DESC LIMIT 1", a.id);
      if (vetDoc && Date.parse(vetDoc.issued_date) >= now - 30 * 86_400_000) Object.assign(vet, { no: vetDoc.cert_no, name: vetDoc.issuer, date: vetDoc.issued_date });
      else vetDoc = null;
    }
    if (a.category === 'livestock') {
      need(vet.no && vet.name && /^\d{4}-\d{2}-\d{2}$/.test(vet.date), 'VET_REQUIRED', 'المواشي تُسلَّم بشهادة بيطرية: اكتب رقمها واسم الطبيب البيطري وتاريخها، وارفع صورتها.');
      need(Date.parse(vet.date) <= now + 86_400_000 && Date.parse(vet.date) >= now - 30 * 86_400_000, 'VET_REQUIRED', 'تاريخ الشهادة البيطرية يجب أن يكون خلال آخر 30 يومًا.');
    }
    need(weight == null || (isInt(weight) && weight > 0), 'INVALID', 'الوزن غير صحيح');
    const last = qty === left, prev = one(db, 'SELECT COALESCE(SUM(seller_amount),0) s, COALESCE(SUM(commission_part),0) c, COALESCE(SUM(transport_part),0) t, COALESCE(SUM(buyer_part),0) b FROM order_handovers WHERE order_id=?', o.id);
    const sellerNet = o.total - o.commission - o.transport_seller, trAll = o.transport_seller + o.transport_buyer;
    const part = (all, done) => (last ? all - done : Math.round((all * qty) / qtyAll));
    const h = { seller: part(sellerNet, prev.s), com: part(o.commission, prev.c), tr: part(trAll, prev.t) };
    h.buyer = h.seller + h.com + h.tr;
    const releaseAt = now + disputeHours(db) * 3600_000;
    const id = Number(run(db, `INSERT INTO order_handovers (order_id,qty_milli,weight_milli,note,no_code,seller_amount,commission_part,transport_part,buyer_part,by_id,at,release_at,vet_cert_no,vet_name,vet_date,vet_doc_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, o.id, qty, weight, String(b.note ?? '').trim().slice(0, 1000) || null, noCode || null, h.seller, h.com, h.tr, h.buyer, actor.id, now, releaseAt,
      a.category === 'livestock' ? vet.no.slice(0, 60) : null, a.category === 'livestock' ? vet.name.slice(0, 120) : null, a.category === 'livestock' ? vet.date : null, vetDoc?.id ?? null).lastInsertRowid);
    run(db, 'UPDATE orders SET delivered_milli=delivered_milli+? WHERE id=?', qty, o.id);
    if (last) {
      const bd = boardingFor(db, o, a, now);
      // رسم الإيواء يدفعه المشتري نقدًا في المركز عند الاستلام، ويدخل الإيرادات مرة واحدة
      if (bd.fee > 0) move(db, { userId: REVENUE_ID, currency: o.currency, amount: bd.fee, kind: 'boarding_fee', refType: 'order', refId: o.id, idem: `order:${o.id}:boarding`, now });
      run(db, "UPDATE orders SET status='delivered', delivered_at=?, boarding_days=?, boarding_fee=? WHERE id=?", now, bd.days, bd.fee, orderId);
    }
    const hrs = disputeHours(db), unit = a.unit || '';
    notify(db, o.buyer_id, last ? `استلمت أمرك رقم ${o.id}` : `استلمت دفعة من أمرك رقم ${o.id}`, `${nfm(qty)} ${unit}. أكّد الاستلام من «حصصي» ← متابعة التسليم، أو اعترض خلال ${hrs} ساعة إن وجدت عيبًا أو نقصًا. إن لم تفعل أيًّا منهما يُعتبر الاستلام مؤكدًا بعد ${hrs} ساعة.`, '#/mine', now);
    notify(db, o.seller_id, `سُلِّمت بضاعتك للمشتري (أمر ${o.id})`, `${nfm(qty)} ${unit}. يصلك ${moneyText(db, h.seller, o.currency)} حين يؤكد المشتري الاستلام، أو بعد ${hrs} ساعة إن لم يعترض.`, '#/mine', now);
    audit(db, actor, 'order.deliver', 'order', orderId, { handover: id, qty, no_code: noCode || undefined }, now);
    return { ...one(db, 'SELECT * FROM orders WHERE id=?', orderId), handover_id: id, release_at: releaseAt };
  });
}
const nfm = (milli) => (milli / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
const hasOpenDispute = (db, orderId) => !!one(db, "SELECT id FROM order_disputes WHERE order_id=? AND status='open'", orderId);
// تحويل دفعة مسلَّمة من الأمانات: للبائع صافيه، وللمنصة نسبتها وأجرة النقل. يُخصم من البائع ما أُعيد للمشتري إن وُجد
function releaseHandover(db, h, now, cut = 0) {
  const o = one(db, 'SELECT * FROM orders WHERE id=?', h.order_id), H = holdId(db), seller = h.seller_amount - cut;
  const mv = (userId, amount, kind, tag) => { if (amount > 0) { move(db, { userId: H, currency: o.currency, amount: -amount, kind, refType: 'order', refId: o.id, idem: `handover:${h.id}:${tag}:out`, now });
    move(db, { userId, currency: o.currency, amount, kind, refType: 'order', refId: o.id, idem: `handover:${h.id}:${tag}`, now }); } };
  if (cut > 0) mv(o.buyer_id, cut, 'dispute_refund', 'refund');
  mv(o.seller_id, seller, 'auction_proceeds', 'seller');
  if (o.seller_id !== ESCROW_ID) CREDIT.collectFromSale(db, o.seller_id, seller, o.currency, `handover:${h.id}`, now); // سداد العلف الآجل من ثمن البيع
  mv(REVENUE_ID, h.commission_part, 'market_commission', 'commission');
  mv(REVENUE_ID, h.transport_part, 'transport_fee', 'transport');
  run(db, "UPDATE order_handovers SET status='released', released_at=?, confirmed_at=COALESCE(confirmed_at, ?), confirm_kind=COALESCE(confirm_kind, ?) WHERE id=?", now, now, cut ? 'admin' : 'auto', h.id);
  run(db, 'UPDATE orders SET released=released+?, refunded=refunded+? WHERE id=?', h.buyer_part - cut, cut, o.id);
  if (o.seller_id !== ESCROW_ID) notify(db, o.seller_id, `وصلك ثمن بضاعتك (أمر ${o.id})`, `${moneyText(db, seller, o.currency)} في محفظتك.`, '#/wallet', now);
}
// كل ساعة تقريبًا: ما انتهت مهلة اعتراضه ولا خلاف عليه يُحوَّل
export function releaseDue(db, now, orderId = null) {
  for (const h of all(db, `SELECT * FROM order_handovers WHERE status='pending' AND release_at<=? ${orderId ? 'AND order_id=?' : ''} ORDER BY id`, now, ...(orderId ? [orderId] : []))) {
    if (hasOpenDispute(db, h.order_id) || !vetOk(db, h)) continue;      // المواشي بلا صورة شهادة بيطرية لا يُحوَّل ثمنها
    tx(db, () => releaseHandover(db, h, now));
  }
}
const vetOk = (db, h) => !h.vet_cert_no || !!h.vet_doc_id || !!one(db, "SELECT id FROM order_files WHERE ref_type='handover' AND ref_id=? AND tag='vet'", h.id);
// المشتري يؤكد الاستلام من جهته: يُحوَّل ثمن الدفعة فورًا دون انتظار المهلة
export function confirmHandover(db, user, handoverId, now) {
  requireUser(user);
  return tx(db, () => {
    const h = one(db, 'SELECT * FROM order_handovers WHERE id=?', handoverId), o = h && one(db, 'SELECT * FROM orders WHERE id=?', h.order_id);
    need(o && o.buyer_id === user.id, 'NOT_FOUND', 'التسليم غير موجود', 404);
    need(h.status === 'pending', 'BAD_STATE', h.status === 'released' ? 'أُكّد هذا الاستلام من قبل' : 'أُعيد المبلغ في هذا التسليم');
    need(!hasOpenDispute(db, o.id), 'BAD_STATE', 'لديك اعتراض مفتوح. تقرر الإدارة فيه أولًا.');
    need(vetOk(db, h), 'VET_REQUIRED', 'لم تُرفع صورة الشهادة البيطرية بعد. لا تؤكد الاستلام قبل أن تراها.');
    run(db, "UPDATE order_handovers SET confirmed_at=?, confirm_kind='buyer' WHERE id=?", now, h.id);
    releaseHandover(db, { ...h, confirmed_at: now }, now);
    notify(db, o.seller_id, `أكّد المشتري الاستلام (أمر ${o.id})`, 'حُوّل ثمن الدفعة إلى محفظتك.', '#/mine', now);
    audit(db, user, 'order.confirm', 'order', o.id, { handover: h.id }, now);
    return { ok: true };
  });
}
export function openDispute(db, user, orderId, b, now) {
  requireUser(user);
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId);
    need(o && o.buyer_id === user.id, 'NOT_FOUND', 'الأمر غير موجود', 404);
    need(one(db, "SELECT id FROM order_handovers WHERE order_id=? AND status='pending' AND release_at>?", o.id, now), 'BAD_STATE', `الاعتراض خلال ${disputeHours(db)} ساعة من الاستلام فقط`);
    need(!hasOpenDispute(db, o.id), 'BAD_STATE', 'لديك اعتراض مفتوح على هذا الأمر');
    const reason = String(b.reason ?? '').trim();
    need(reason.length >= 5 && reason.length <= 1500, 'INVALID', 'اكتب سبب الاعتراض: ما العيب أو النقص؟');
    const id = Number(run(db, 'INSERT INTO order_disputes (order_id,by_id,reason,created_at) VALUES (?,?,?,?)', o.id, user.id, reason, now).lastInsertRowid);
    notify(db, o.seller_id, `اعتراض من المشتري على الأمر ${o.id}`, `${reason}. أُوقف تحويل المبلغ حتى تقرر الإدارة.`, '#/mine', now);
    for (const s of all(db, "SELECT id FROM users WHERE role IN ('admin','ops') AND deleted_at IS NULL")) notify(db, s.id, `اعتراض جديد على الأمر ${o.id}`, reason, '#/admin', now);
    audit(db, user, 'order.dispute', 'order', o.id, { dispute: id }, now);
    return { id };
  });
}
export function resolveDispute(db, actor, id, b, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const dsp = one(db, 'SELECT * FROM order_disputes WHERE id=?', id) ?? fail('NOT_FOUND', 'الاعتراض غير موجود', 404);
    need(dsp.status === 'open', 'BAD_STATE', 'حُسم هذا الاعتراض من قبل');
    const o = one(db, 'SELECT * FROM orders WHERE id=?', dsp.order_id), decision = String(b.decision ?? ''), note = String(b.note ?? '').trim() || null;
    need(['release', 'partial', 'refund'].includes(decision), 'INVALID', 'اختر القرار');
    const pend = all(db, "SELECT * FROM order_handovers WHERE order_id=? AND status='pending' ORDER BY id", o.id);
    let refund = 0;
    if (decision === 'release') pend.forEach((h) => releaseHandover(db, h, now));
    else if (decision === 'partial') {
      refund = Number(b.refund);
      const cap = pend.reduce((t, h) => t + h.seller_amount, 0);
      need(isInt(refund) && refund > 0 && refund <= cap, 'INVALID', `مبلغ الخصم بين 0 و${moneyText(db, cap, o.currency)}`);
      let left = refund;
      for (const h of pend) { const cut = Math.min(left, h.seller_amount); left -= cut; releaseHandover(db, h, now, cut); }
    } else {
      // إعادة المبلغ كاملًا: كل ما بقي محجوزًا يعود للمشتري، والبضاعة تعود للبائع
      refund = o.hold_amount - o.released - o.refunded;
      need(refund > 0, 'BAD_STATE', 'لا مبلغ محجوزًا لهذا الأمر');
      const H = holdId(db);
      move(db, { userId: H, currency: o.currency, amount: -refund, kind: 'dispute_refund', refType: 'order', refId: o.id, idem: `dispute:${id}:refund:out`, now });
      move(db, { userId: o.buyer_id, currency: o.currency, amount: refund, kind: 'dispute_refund', refType: 'order', refId: o.id, idem: `dispute:${id}:refund`, now });
      run(db, "UPDATE order_handovers SET status='refunded' WHERE order_id=? AND status='pending'", o.id);
      run(db, "UPDATE orders SET status='refunded', refunded=refunded+? WHERE id=?", refund, o.id);
      const a = getAuction(db, o.auction_id);
      if (a.opportunity_id) { // بيع أصل فرصة أُلغي: تعود الفرصة إلى الرعاية، وتُردّ رسوم المنصة
        const fee = one(db, "SELECT amount FROM expenses WHERE opportunity_id=? AND kind='platform_fee'", a.opportunity_id)?.amount ?? 0;
        if (fee > 0) {
          move(db, { userId: REVENUE_ID, currency: o.currency, amount: -fee, kind: 'platform_fee', refType: 'opportunity', refId: a.opportunity_id, idem: `dispute:${id}:fee-back-out`, now });
          move(db, { userId: ESCROW_ID, currency: o.currency, amount: fee, kind: 'platform_fee', refType: 'opportunity', refId: a.opportunity_id, idem: `dispute:${id}:fee-back`, now });
          run(db, "DELETE FROM expenses WHERE opportunity_id=? AND kind='platform_fee'", a.opportunity_id);
        }
        run(db, 'UPDATE opportunities SET sale_amount=NULL WHERE id=?', a.opportunity_id);
        run(db, "UPDATE auctions SET status='unsold', winner_bid_id=NULL WHERE id=?", a.id);
        revertOppToHolding(db, a, 'أُعيد المبلغ للمشتري بعد اعتراض، والأصل عاد للرعاية', now);
      }
    }
    run(db, "UPDATE order_disputes SET status='resolved', decision=?, refund=?, note=?, resolved_at=?, resolved_by=? WHERE id=?", decision, refund, note, now, actor.id, id);
    const msg = decision === 'release' ? 'رُفض الاعتراض وأُتمّ البيع.' : decision === 'partial' ? `خصم ${moneyText(db, refund, o.currency)} أُعيد للمشتري، والباقي للبائع.` : `أُعيد المبلغ كاملًا (${moneyText(db, refund, o.currency)}) للمشتري، وتعود البضاعة للبائع.`;
    for (const u of [o.buyer_id, o.seller_id]) notify(db, u, `قرار الاعتراض على الأمر ${o.id}`, `${msg}${note ? ` ${note}` : ''}`, '#/mine', now);
    audit(db, actor, 'order.dispute_resolve', 'order', o.id, { dispute: id, decision, refund }, now);
    return { decision, refund };
  });
}
export const handoversOf = (db, orderId) => all(db, 'SELECT h.*, u.name by_name FROM order_handovers h LEFT JOIN users u ON u.id=h.by_id WHERE h.order_id=? ORDER BY h.id', orderId);
export const disputesOf = (db, orderId) => all(db, 'SELECT * FROM order_disputes WHERE order_id=? ORDER BY id', orderId);
// ملفات إثبات التسليم والاعتراض
export function orderFileSlot(db, user, refType, refId) {
  requireUser(user);
  if (refType === 'handover') { requireRole(user, 'weigh'); need(one(db, 'SELECT id FROM order_handovers WHERE id=?', refId), 'NOT_FOUND', 'التسليم غير موجود', 404); }
  else {
    const dsp = one(db, 'SELECT d.*, o.buyer_id FROM order_disputes d JOIN orders o ON o.id=d.order_id WHERE d.id=?', refId) ?? fail('NOT_FOUND', 'الاعتراض غير موجود', 404);
    need(dsp.buyer_id === user.id || ROLE.manage.includes(user.role), 'FORBIDDEN', 'لا تملك صلاحية', 403);
    need(dsp.status === 'open', 'BAD_STATE', 'حُسم الاعتراض');
  }
  need(one(db, 'SELECT COUNT(*) n FROM order_files WHERE ref_type=? AND ref_id=?', refType, refId).n < 8, 'LIMIT', 'أقصى عدد للملفات 8');
}
export const addOrderFile = (db, user, refType, refId, f, now, tag = null) => ({ id: Number(run(db, 'INSERT INTO order_files (ref_type,ref_id,kind,mime,size,file,by_id,created_at,tag) VALUES (?,?,?,?,?,?,?,?,?)', refType, refId, f.kind, f.mime, f.size, f.file, user.id, now, tag).lastInsertRowid), url: `/ofile/${f.file}` });
export const orderFiles = (db, refType, refId) => all(db, 'SELECT id, kind, size, file, tag FROM order_files WHERE ref_type=? AND ref_id=? ORDER BY id', refType, refId).map((f) => ({ id: f.id, kind: f.kind, tag: f.tag, url: `/ofile/${f.file}` }));
// من يرى ملفات الأمر: المشتري والبائع والموظفون
export function orderFileAccess(db, user, file) {
  const f = one(db, 'SELECT * FROM order_files WHERE file=?', file);
  if (!f || !user) return null;
  const orderId = f.ref_type === 'handover' ? one(db, 'SELECT order_id FROM order_handovers WHERE id=?', f.ref_id)?.order_id : one(db, 'SELECT order_id FROM order_disputes WHERE id=?', f.ref_id)?.order_id;
  const o = one(db, 'SELECT buyer_id, seller_id FROM orders WHERE id=?', orderId);
  return o && (o.buyer_id === user.id || o.seller_id === user.id || ROLE.staff.includes(user.role)) ? f : null;
}
// إيواء المواشي: عدد الرؤوس × الأيام × رسم اليوم. اليوم يُحسب كاملًا متى بدأ، بعد ساعات الإعفاء
export function boardingFor(db, o, a, now) {
  if (a.category !== 'livestock' || o.arrived_at == null) return { days: 0, fee: 0 };
  const { boarding_fee_head: rate, boarding_free_hours: free } = feedSettings(db);
  const ms = Math.max(0, (o.delivered_at ?? now) - o.arrived_at - free * 3600 * 1000);
  const days = Math.ceil(ms / (24 * 3600 * 1000)), heads = a.price_basis === 'lot' ? a.quantity_milli / 1000 : (o.quantity_milli ?? a.quantity_milli) / 1000;
  return { days, fee: Math.round(days * heads * rate) };
}
// وصول المواشي إلى مركز التجميع: يسجله موظف المستودع، ومنه تبدأ مدة الإيواء
export function recordArrival(db, actor, orderId, now) {
  requireRole(actor, 'weigh');
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId) ?? fail('NOT_FOUND', 'الأمر غير موجود', 404);
    const a = getAuction(db, o.auction_id);
    need(a.category === 'livestock', 'BAD_STATE', 'تسجيل الوصول للمواشي');
    need(['awaiting_weight', 'awaiting_payment', 'paid'].includes(o.status), 'BAD_STATE', 'الأمر مغلق');
    need(o.arrived_at == null, 'BAD_STATE', 'سُجّل الوصول من قبل');
    if (a.center_id) branchGuard(db, actor, a.center_id);
    run(db, 'UPDATE orders SET arrived_at=? WHERE id=?', now, orderId);
    audit(db, actor, 'order.arrive', 'order', orderId, null, now);
    return one(db, 'SELECT * FROM orders WHERE id=?', orderId);
  });
}

// ───────── التوريد ومركز التشغيل «أكمل الشحنة» ─────────
export const SHIP = { grain: { label: 'الحبوب', unit: 'طن' }, feed: { label: 'الأعلاف', unit: 'كيس' }, sheep: { label: 'الأغنام الحية', unit: 'رأس' }, meat: { label: 'الذبائح', unit: 'ذبيحة' } };
const wholeUnits = (category, milli) => category === 'grain' || milli % 1000 === 0; // الحبوب بالوزن، والباقي بالعدد
const getShipment = (db, id) => one(db, 'SELECT * FROM shipments WHERE id=?', id) ?? fail('NOT_FOUND', 'العملية غير موجودة', 404);
const deliveredMilli = (db, id) => one(db, 'SELECT COALESCE(SUM(qty_milli),0) n FROM shipment_deliveries WHERE shipment_id=?', id).n;
function shipQty(category, v) {
  need(isInt(v) && v > 0, 'INVALID', 'أدخل كمية صحيحة.');
  need(wholeUnits(category, v), 'INVALID', 'أدخل عددًا صحيحًا لهذه الوحدة.');
}

export function createShipment(db, user, d, now) {
  requireUser(user);
  need(SHIP[d.category], 'INVALID', 'تعذّر تحديد القسم.');
  shipQty(d.category, d.goal_milli);
  const title = String(d.title ?? '').trim(), party = String(d.party ?? '').trim() || user.name;
  need(title && title.length <= 90 && party.length <= 90, 'INVALID', 'أدخل وصف الطلب واسم العميل.');
  const r = run(db, 'INSERT INTO shipments (user_id,category,title,party,goal_milli,delivery_at,recurring,created_at) VALUES (?,?,?,?,?,?,?,?)',
    user.id, d.category, title, party, d.goal_milli, d.delivery_at ?? null, d.recurring ? 1 : 0, now);
  const id = Number(r.lastInsertRowid);
  audit(db, user, 'shipment.create', 'shipment', id, { category: d.category, goal_milli: d.goal_milli }, now);
  return id;
}
// تأكيد كمية من مورد أو من مخزون المركز لتغطية العجز
export function reserveShipment(db, actor, id, qty, source, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const s = getShipment(db, id); shipQty(s.category, qty);
    need(qty <= s.goal_milli - s.reserved_milli, 'EXCEEDS', 'الكمية تتجاوز الحد المتاح.');
    run(db, 'UPDATE shipments SET reserved_milli=reserved_milli+? WHERE id=?', qty, id);
    audit(db, actor, 'shipment.reserve', 'shipment', id, { qty_milli: qty, source: source || null }, now);
  });
}
// الاستلام بعد الوزن والفحص: المقبول يُضاف، والمرفوض يُخصم من المؤكد فيظهر عجز جديد
export function receiveShipment(db, actor, id, d, now) {
  requireRole(actor, 'weigh');
  return tx(db, () => {
    const s = getShipment(db, id); shipQty(s.category, d.qty_milli);
    const rejected = d.rejected_milli ?? 0;
    need(isInt(rejected) && rejected >= 0 && wholeUnits(s.category, rejected), 'INVALID', 'الكمية المرفوضة غير صحيحة.');
    const name = String(d.name ?? '').trim();
    need(name && name.length <= 90, 'INVALID', 'أدخل مرجع الدفعة.');
    need(d.qty_milli + rejected <= s.reserved_milli - s.accepted_milli, 'EXCEEDS', 'إجمالي المقبول والمرفوض يتجاوز الكمية المؤكدة المتاحة.');
    run(db, 'INSERT INTO shipment_receipts (shipment_id,name,qty_milli,rejected_milli,created_at) VALUES (?,?,?,?,?)', id, name, d.qty_milli, rejected, now);
    run(db, 'UPDATE shipments SET accepted_milli=accepted_milli+?, reserved_milli=reserved_milli-? WHERE id=?', d.qty_milli, rejected, id);
    audit(db, actor, 'shipment.receive', 'shipment', id, { name, qty_milli: d.qty_milli, rejected_milli: rejected }, now);
  });
}
export function deliverShipment(db, actor, id, qty, now) {
  requireRole(actor, 'weigh');
  return tx(db, () => {
    const s = getShipment(db, id); shipQty(s.category, qty);
    need(qty <= s.accepted_milli - deliveredMilli(db, id), 'EXCEEDS', 'الكمية تتجاوز الحد المتاح.');
    run(db, 'INSERT INTO shipment_deliveries (shipment_id,qty_milli,created_at) VALUES (?,?,?)', id, qty, now);
    audit(db, actor, 'shipment.deliver', 'shipment', id, { qty_milli: qty }, now);
  });
}
export function viewShipment(db, id) {
  const s = getShipment(db, id);
  const delivered = deliveredMilli(db, id);
  const state = delivered >= s.goal_milli ? ['done', 'تم التسليم'] : delivered > 0 ? ['need', 'تسليم جزئي']
    : s.accepted_milli >= s.goal_milli ? ['ready', 'جاهز للتسليم'] : s.reserved_milli >= s.goal_milli ? ['need', 'بانتظار الاستلام'] : ['need', 'يحتاج استكمالًا'];
  return { ...s, unit: SHIP[s.category].unit, delivered_milli: delivered, gap_milli: s.goal_milli - s.reserved_milli, state: state[0], state_label: state[1],
    receipts: all(db, 'SELECT name,qty_milli,rejected_milli,created_at FROM shipment_receipts WHERE shipment_id=? ORDER BY id', id),
    deliveries: all(db, 'SELECT qty_milli,created_at FROM shipment_deliveries WHERE shipment_id=? ORDER BY id', id) };
}
export function listShipments(db, user) {
  requireUser(user);
  const rows = ROLE.staff.includes(user.role) ? all(db, 'SELECT id FROM shipments ORDER BY id DESC') : all(db, 'SELECT id FROM shipments WHERE user_id=? ORDER BY id DESC', user.id);
  return rows.map((r) => viewShipment(db, r.id));
}

// ───────── مراكز بيع العلف والحبوب ─────────
const SELLER_TYPES = ['feed_trader', 'grain_trader']; // من يفتح مخزونًا للبيع في مركز التجميع
const DAY_MS = 24 * 3600 * 1000;
const setting = (db, key, def) => Number(one(db, 'SELECT value FROM settings WHERE key=?', key)?.value ?? def);
const putSetting = (db, key, v) => run(db, 'INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(v));
// إعدادات مركز التجميع: مهلة استلام الحجز بالساعات، ورسم تخزين يومي للكيس وللطن (صفر = بلا رسوم)
export const feedSettings = (db) => ({ default_bps: setting(db, 'feed_commission_bps', 0), hold_hours: setting(db, 'feed_hold_hours', 48),
  storage_fee_bag: setting(db, 'storage_fee_bag', 0), storage_fee_ton: setting(db, 'storage_fee_ton', 0),
  // إيواء المواشي في المركز: رسم للرأس في اليوم، وساعات مجانية قبل بدء الاحتساب (صفر = بلا رسم / بلا إعفاء)
  boarding_fee_head: setting(db, 'boarding_fee_head', 0), boarding_free_hours: setting(db, 'boarding_free_hours', 0) });
export function setFeedSettings(db, actor, d, now) {
  requireRole(actor, 'money');
  need(isInt(d.hold_hours) && d.hold_hours >= 1 && d.hold_hours <= 720, 'INVALID', 'مهلة الاستلام بين ساعة و30 يومًا.');
  need(isInt(d.storage_fee_bag) && d.storage_fee_bag >= 0 && isInt(d.storage_fee_ton) && d.storage_fee_ton >= 0, 'INVALID', 'رسم التخزين غير صحيح.');
  const old = feedSettings(db);
  putSetting(db, 'feed_hold_hours', d.hold_hours); putSetting(db, 'storage_fee_bag', d.storage_fee_bag); putSetting(db, 'storage_fee_ton', d.storage_fee_ton);
  if (d.boarding_fee_head != null || d.boarding_free_hours != null) {
    need(isInt(d.boarding_fee_head) && d.boarding_fee_head >= 0 && isInt(d.boarding_free_hours) && d.boarding_free_hours >= 0 && d.boarding_free_hours <= 720, 'INVALID', 'رسم الإيواء أو ساعات الإعفاء غير صحيحة.');
    putSetting(db, 'boarding_fee_head', d.boarding_fee_head); putSetting(db, 'boarding_free_hours', d.boarding_free_hours);
  }
  audit(db, actor, 'feed.settings', 'settings', null, { ...d, old }, now);
}
// انتهاء مهلة الاستلام: يعود المحجوز إلى المتاح
export function expireFeedOrders(db, now) {
  for (const o of all(db, "SELECT id, bags, stock_id FROM feed_orders WHERE status='reserved' AND expires_at IS NOT NULL AND expires_at<=?", now)) {
    tx(db, () => {
      run(db, "UPDATE feed_orders SET status='expired' WHERE id=? AND status='reserved'", o.id);
      run(db, 'UPDATE feed_stock SET bags=bags+? WHERE id=?', o.bags, o.stock_id);
      audit(db, null, 'feed.order.expired', 'feed_order', o.id, { bags: o.bags }, now);
    });
  }
}
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
// رسوم التخزين: سطر يومي لكل تاجر عن بضاعته الموجودة في المركز (المتاح والمحجوز). لا رسوم على بضاعة المنصة
export function accrueStorage(db, now) {
  const { storage_fee_bag: fb, storage_fee_ton: ft } = feedSettings(db);
  const yesterday = dayOf(now - DAY_MS);
  for (const c of all(db, 'SELECT id FROM feed_centers WHERE owner_id IS NOT NULL AND active=1')) {
    const last = one(db, 'SELECT MAX(day) d FROM feed_storage WHERE center_id=?', c.id).d;
    if (last && last >= yesterday) continue;
    const on = one(db, `SELECT COALESCE(SUM(CASE WHEN s.unit='bag' THEN s.bags + COALESCE(r.n,0) END),0) bag, COALESCE(SUM(CASE WHEN s.unit='ton' THEN s.bags + COALESCE(r.n,0) END),0) ton
      FROM feed_stock s LEFT JOIN (SELECT stock_id, SUM(bags) n FROM feed_orders WHERE status='reserved' GROUP BY stock_id) r ON r.stock_id=s.id WHERE s.center_id=?`, c.id);
    // أول مرة: سطر أساس بلا رسم، ثم يُحتسب كل يوم يكتمل بعده (بحد أقصى 60 يومًا عند توقف الخادم)
    const days = [];
    if (!last) days.push([yesterday, 0]);
    else for (let t = Date.parse(last) + DAY_MS, n = 0; dayOf(t) <= yesterday && n < 60; t += DAY_MS, n++) days.push([dayOf(t), on.bag * fb + on.ton * ft]);
    for (const [day, fee] of days) run(db, 'INSERT OR IGNORE INTO feed_storage (center_id,day,units_bag,units_ton,fee,payout_id) VALUES (?,?,?,?,?,?)', c.id, day, on.bag, on.ton, fee, fee === 0 ? 0 : null);
  }
}
// إعادة بضاعة غير مباعة إلى صاحبها: تُخصم من المتاح فقط، لا من المحجوز
export function returnFeed(db, actor, stockId, qty, note, now) {
  requireRole(actor, 'weigh');
  need(isInt(qty) && qty > 0, 'INVALID', 'أدخل كمية صحيحة.');
  return tx(db, () => {
    const st = one(db, 'SELECT s.*, c.owner_id FROM feed_stock s JOIN feed_centers c ON c.id=s.center_id WHERE s.id=?', stockId) ?? fail('NOT_FOUND', 'الصنف غير موجود', 404);
    branchGuard(db, actor, st.center_id);
    need(st.owner_id != null, 'BAD_STATE', 'هذه بضاعة المنصة، لا تاجر تُعاد إليه.');
    need(qty <= st.bags, 'EXCEEDS', `المتاح للإعادة ${st.bags} فقط. المحجوز لا يُعاد قبل إلغائه أو انتهاء مهلته.`);
    run(db, 'UPDATE feed_stock SET bags=bags-? WHERE id=?', qty, stockId);
    run(db, "INSERT INTO feed_moves (stock_id,kind,qty,note,actor_id,created_at) VALUES (?, 'return', ?,?,?,?)", stockId, qty, note ?? null, actor.id, now);
    audit(db, actor, 'feed.return', 'feed_stock', stockId, { qty, product: st.product }, now);
  });
}

// نسبة المنصة من مبيعات مراكز التجار المستقلين. القيمة الافتراضية يحددها المدير، ولا نسبة على مراكز المنصة نفسها
export const defaultFeedCommission = (db) => Number(one(db, "SELECT value FROM settings WHERE key='feed_commission_bps'")?.value ?? 0);
const validBps = (v) => isInt(v) && v >= 0 && v <= 3000;
export function setDefaultFeedCommission(db, actor, bps, now) {
  requireRole(actor, 'money');
  need(validBps(bps), 'INVALID', 'النسبة بين 0 و30%.');
  run(db, "INSERT INTO settings (key,value) VALUES ('feed_commission_bps', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", String(bps));
  audit(db, actor, 'feed.commission.default', 'settings', null, { bps }, now);
}
export function setCenterCommission(db, actor, centerId, bps, now) {
  requireRole(actor, 'money');
  need(validBps(bps), 'INVALID', 'النسبة بين 0 و30%.');
  const c = one(db, 'SELECT * FROM feed_centers WHERE id=?', centerId) ?? fail('NOT_FOUND', 'المركز غير موجود', 404);
  need(c.owner_id != null, 'BAD_STATE', 'لا نسبة على مراكز المنصة نفسها.');
  run(db, 'UPDATE feed_centers SET commission_bps=? WHERE id=?', bps, centerId);
  audit(db, actor, 'feed.commission.set', 'feed_center', centerId, { bps, old_bps: c.commission_bps }, now);
}
// كشف مبيعات التجار: المنصة تقبض في مركز التجميع، تخصم نسبتها ورسوم التخزين، وتصرف الباقي. التاجر يرى مراكزه فقط
export function feedCommissions(db, user) {
  requireUser(user);
  const staff = ROLE.staff.includes(user.role);
  return all(db, `SELECT c.id center_id, c.name, c.commission_bps, u.name owner_name,
      COALESCE(SUM(CASE WHEN o.status='picked_up' THEN o.total END),0) sales,
      COALESCE(SUM(CASE WHEN o.status='picked_up' THEN o.commission END),0) commission,
      COALESCE(SUM(CASE WHEN o.status='picked_up' AND o.commission_settled=0 THEN o.total - o.commission END),0) unpaid_net
    FROM feed_centers c JOIN users u ON u.id=c.owner_id LEFT JOIN feed_stock s ON s.center_id=c.id LEFT JOIN feed_orders o ON o.stock_id=s.id
    WHERE c.owner_id IS NOT NULL ${staff ? '' : 'AND c.owner_id=?'} GROUP BY c.id ORDER BY c.id`, ...(staff ? [] : [user.id]))
    .map((c) => { const storage = one(db, 'SELECT COALESCE(SUM(fee),0) n FROM feed_storage WHERE center_id=? AND payout_id IS NULL', c.center_id).n;
      return { ...c, storage, due: c.unpaid_net - storage, payouts: all(db, 'SELECT id, net, created_at FROM feed_payouts WHERE center_id=? ORDER BY id DESC LIMIT 5', c.center_id) }; });
}
// صرف مستحق التاجر: الثمن ناقص نسبة المنصة ورسوم التخزين، بكشف مرقّم، مرة واحدة لكل طلب
export function settleFeedCommission(db, actor, centerId, now) {
  requireRole(actor, 'money');
  return tx(db, () => {
    const c = one(db, 'SELECT * FROM feed_centers WHERE id=? AND owner_id IS NOT NULL', centerId) ?? fail('NOT_FOUND', 'لا تاجر لهذا المخزون', 404);
    const rows = all(db, `SELECT o.id, o.total, o.commission, o.currency FROM feed_orders o JOIN feed_stock s ON s.id=o.stock_id
      WHERE s.center_id=? AND o.status='picked_up' AND o.commission_settled=0 ORDER BY o.id`, centerId);
    const storage = one(db, 'SELECT COALESCE(SUM(fee),0) n FROM feed_storage WHERE center_id=? AND payout_id IS NULL', centerId).n;
    if (!rows.length && !storage) return { orders: 0, total: 0, payout_id: null };
    const sales = rows.reduce((t, o) => t + o.total, 0), commission = rows.reduce((t, o) => t + o.commission, 0), net = sales - commission - storage;
    need(net >= 0, 'NEGATIVE_DUE', 'رسوم التخزين تتجاوز المبيعات. يُصرف عند تغطيتها أو تُحصَّل من التاجر.');
    const pid = Number(run(db, 'INSERT INTO feed_payouts (center_id,sales,commission,storage,net,orders,actor_id,created_at) VALUES (?,?,?,?,?,?,?,?)', centerId, sales, commission, storage, net, rows.length, actor.id, now).lastInsertRowid);
    run(db, `UPDATE feed_orders SET commission_settled=1, payout_id=? WHERE id IN (${rows.map((o) => o.id).join(',') || 'NULL'})`, pid);
    run(db, 'UPDATE feed_storage SET payout_id=? WHERE center_id=? AND payout_id IS NULL', pid, centerId);
    if (storage > 0) move(db, { userId: REVENUE_ID, currency: 'USD', amount: storage, kind: 'storage_fee', refType: 'feed_payout', refId: pid, idem: `feedpayout:${pid}:storage`, now });
    audit(db, actor, 'feed.trader.payout', 'feed_center', centerId, { payout_id: pid, orders: rows.length, sales, commission, storage, net }, now);
    return { orders: rows.length, total: net, payout_id: pid };
  });
}
// كشف صرف واحد بتفاصيله، للتاجر صاحبه وللموظفين
export function getFeedPayout(db, user, id) {
  requireUser(user);
  const p = one(db, `SELECT p.*, c.name center, c.owner_id, c.commission_bps, u.name owner_name, a.name actor FROM feed_payouts p JOIN feed_centers c ON c.id=p.center_id
    JOIN users u ON u.id=c.owner_id LEFT JOIN users a ON a.id=p.actor_id WHERE p.id=?`, id) ?? fail('NOT_FOUND', 'الكشف غير موجود', 404);
  need(ROLE.staff.includes(user.role) || p.owner_id === user.id, 'FORBIDDEN', 'ليس كشفك', 403);
  return { ...p,
    lines: all(db, 'SELECT o.id, o.bags, o.unit_price, o.total, o.commission, o.picked_at, s.product, s.unit, s.bag_kg FROM feed_orders o JOIN feed_stock s ON s.id=o.stock_id WHERE o.payout_id=? ORDER BY o.id', id),
    storage_days: all(db, 'SELECT day, units_bag, units_ton, fee FROM feed_storage WHERE payout_id=? AND fee>0 ORDER BY day', id) };
}
// طلب واحد لإيصال الاستلام: للمشتري، لصاحب البضاعة، وللموظفين
export function getFeedOrder(db, user, id) {
  requireUser(user);
  const o = one(db, `SELECT o.*, s.product, s.unit, s.bag_kg, s.category, c.name center, c.owner_id center_owner, w.name owner_name, u.name buyer, u.phone buyer_phone
    FROM feed_orders o JOIN feed_stock s ON s.id=o.stock_id JOIN feed_centers c ON c.id=s.center_id JOIN users u ON u.id=o.user_id LEFT JOIN users w ON w.id=c.owner_id WHERE o.id=?`, id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
  const staff = ROLE.staff.includes(user.role);
  need(staff || o.user_id === user.id || o.center_owner === user.id, 'FORBIDDEN', 'ليس طلبك', 403);
  if (!staff && o.user_id !== user.id) { o.buyer_phone = null; }           // صاحب البضاعة لا يرى رقم المشتري
  if (!staff && o.center_owner !== user.id) { o.commission = undefined; }   // والمشتري لا يرى نسبة المنصة
  return o;
}
const ownsCenter = (db, actor, centerId) => !!actor && !!one(db, 'SELECT id FROM feed_centers WHERE id=? AND owner_id=?', centerId, actor.id);
export function createFeedCenter(db, actor, d, now) {
  requireUser(actor);
  const trader = SELLER_TYPES.includes(actor.account_type);
  need(trader || ROLE.manage.includes(actor.role), 'FORBIDDEN', 'فتح مخزون للبيع متاح لتجار العلف والحبوب ومسؤول التشغيل.', 403);
  const name = String(d.name ?? '').trim(), location = String(d.location ?? '').trim();
  need(name && location && name.length <= 80 && location.length <= 120, 'INVALID', 'أدخل اسم المركز وموقعه.');
  need(!one(db, 'SELECT id FROM feed_centers WHERE name=?', name), 'INVALID', 'يوجد مركز بهذا الاسم.');
  const ownerId = trader ? actor.id : (d.owner_id ?? null);
  const r = run(db, 'INSERT INTO feed_centers (name,location,hours,note,owner_id,commission_bps,created_at) VALUES (?,?,?,?,?,?,?)', name, location, d.hours ?? null, d.note ?? null, ownerId, ownerId ? defaultFeedCommission(db) : 0, now);
  const id = Number(r.lastInsertRowid);
  audit(db, actor, 'feed.center.create', 'feed_center', id, { name }, now);
  return id;
}
// توريد أكياس إلى مركز أو تعديل سعر الكيس
export function stockFeed(db, actor, d, now) {
  requireUser(actor);
  const staff = ROLE.weigh.includes(actor.role);
  need(staff || ownsCenter(db, actor, d.center_id), 'FORBIDDEN', 'هذا المركز ليس لك.', 403);
  if (staff) branchGuard(db, actor, d.center_id);
  // الأكياس تُسلَّم إلى مركز التجميع ويعدّها موظف المستودع؛ التاجر يحدد أصنافه وأسعاره فقط
  need(staff || d.add_bags === 0, 'FORBIDDEN', 'عدد الأكياس الواردة يسجله موظف المستودع عند استلامها في مركز التجميع.', 403);
  const product = String(d.product ?? '').trim();
  const category = d.category ?? 'feed', unit = d.unit ?? 'bag';
  need(['feed', 'grain', 'fertilizer', 'seed'].includes(category) && ['bag', 'ton'].includes(unit), 'INVALID', 'اختر القسم والوحدة.');
  if (unit === 'ton') d = { ...d, bag_kg: 1000 };
  need(product && product.length <= 80 && isInt(d.bag_kg) && d.bag_kg > 0 && isInt(d.price) && d.price > 0, 'INVALID', 'أدخل الصنف ووزن الكيس وسعره.');
  need(isInt(d.add_bags) && d.add_bags >= 0, 'INVALID', 'عدد الأكياس غير صحيح.');
  need(d.currency == null || ['USD', 'SYP'].includes(d.currency), 'INVALID', 'العملة: دولار أو ليرة سورية');
  return tx(db, () => {
    need(one(db, 'SELECT id FROM feed_centers WHERE id=? AND active=1', d.center_id), 'NOT_FOUND', 'المركز غير موجود', 404);
    const cur = one(db, 'SELECT * FROM feed_stock WHERE center_id=? AND product=? AND bag_kg=?', d.center_id, product, d.bag_kg);
    let stockId = cur?.id;
    if (cur) run(db, 'UPDATE feed_stock SET bags=bags+?, price=? WHERE id=?', d.add_bags, d.price, cur.id);
    else stockId = Number(run(db, 'INSERT INTO feed_stock (center_id,product,category,unit,bag_kg,price,currency,bags) VALUES (?,?,?,?,?,?,?,?)', d.center_id, product, category, unit, d.bag_kg, d.price, d.currency || 'USD', d.add_bags).lastInsertRowid);
    if (d.add_bags > 0) run(db, "INSERT INTO feed_moves (stock_id,kind,qty,actor_id,created_at) VALUES (?, 'in', ?,?,?)", stockId, d.add_bags, actor.id, now);
    audit(db, actor, 'feed.stock', 'feed_center', d.center_id, { product, bag_kg: d.bag_kg, add_bags: d.add_bags, price: d.price, old_price: cur?.price ?? null }, now);
  });
}
// حجز أكياس من مخزون مركز: يُخصم من المتاح فورًا، والدفع عند الاستلام
export function reserveFeed(db, user, stockId, bags, idem, now, pay = 'cash') {
  requireUser(user);
  need(isInt(bags) && bags > 0, 'INVALID', 'أدخل عدد أكياس صحيحًا.');
  need(typeof idem === 'string' && idem.length >= 8, 'INVALID', 'مفتاح الطلب مفقود');
  return tx(db, () => {
    const dup = one(db, 'SELECT * FROM feed_orders WHERE user_id=? AND idem_key=?', user.id, idem);
    if (dup) return dup;
    const st = one(db, 'SELECT * FROM feed_stock WHERE id=?', stockId) ?? fail('NOT_FOUND', 'الصنف غير موجود', 404);
    need(st.bags >= bags, 'OUT_OF_STOCK', `المتاح ${st.bags} ${st.unit === 'ton' ? 'طنًا' : 'كيسًا'} فقط.`);
    const credit = pay === 'credit' ? CREDIT.quoteCredit(db, user.id, st, bags * st.price, now) : null; // بالأجل حتى البيع
    run(db, 'UPDATE feed_stock SET bags=bags-? WHERE id=?', bags, stockId);
    const r = run(db, "INSERT INTO feed_orders (stock_id,user_id,bags,unit_price,total,currency,status,expires_at,idem_key,created_at,pay_mode,credit_total) VALUES (?,?,?,?,?,?, 'reserved', ?,?,?,?,?)",
      stockId, user.id, bags, st.price, bags * st.price, st.currency, now + feedSettings(db).hold_hours * 3600 * 1000, idem, now, credit ? 'credit' : 'cash', credit);
    return one(db, 'SELECT * FROM feed_orders WHERE id=?', Number(r.lastInsertRowid));
  });
}
export function setFeedOrder(db, actor, id, status, now) {
  requireUser(actor);
  need(['picked_up', 'cancelled'].includes(status), 'INVALID', 'حالة غير صحيحة');
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM feed_orders WHERE id=?', id) ?? fail('NOT_FOUND', 'الحجز غير موجود', 404);
    const centerId = one(db, 'SELECT center_id FROM feed_stock WHERE id=?', o.stock_id).center_id;
    // الاستلام والدفع في مركز التجميع، ويسجله موظف المستودع
    if (status === 'picked_up') { need(ROLE.weigh.includes(actor.role), 'FORBIDDEN', 'الاستلام يسجله موظف المستودع في مركز التجميع.', 403); branchGuard(db, actor, centerId); }
    else need(o.user_id === actor.id || ROLE.manage.includes(actor.role) || ownsCenter(db, actor, centerId), 'FORBIDDEN', 'ليس حجزك', 403);
    need(o.status === 'reserved', 'BAD_STATE', 'الحجز ليس قائمًا');
    // العمولة تُحتسب عند الاستلام الفعلي فقط، بنسبة المركز وقتها
    const commission = status === 'picked_up' ? Math.round((o.total * one(db, 'SELECT commission_bps FROM feed_centers WHERE id=?', centerId).commission_bps) / 10000) : 0;
    run(db, 'UPDATE feed_orders SET status=?, commission=?, picked_at=? WHERE id=?', status, commission, status === 'picked_up' ? now : null, id);
    if (status === 'cancelled') run(db, 'UPDATE feed_stock SET bags=bags+? WHERE id=?', o.bags, o.stock_id); // تعود الأكياس إلى المخزون
    if (status === 'picked_up' && o.pay_mode === 'credit') CREDIT.openCreditBuy(db, o, now); // لا قبض: يُقيَّد أجلًا على المربي
    // المنصة قبضت الثمن في مركز التجميع: نسبتها تدخل الإيرادات فورًا، والباقي مستحق للتاجر
    if (commission > 0) move(db, { userId: REVENUE_ID, currency: o.currency, amount: commission, kind: 'feed_commission', refType: 'feed_order', refId: o.id, idem: `feed:${o.id}:commission`, now });
    audit(db, actor, `feed.order.${status}`, 'feed_order', id, { bags: o.bags, total: o.total }, now);
  });
}
export function listFeedCenters(db) {
  return all(db, 'SELECT c.*, u.name owner_name, (SELECT name FROM branches WHERE id=c.branch_id) branch FROM feed_centers c LEFT JOIN users u ON u.id=c.owner_id WHERE c.active=1 ORDER BY c.id').map((c) => ({ ...c,
    hours: c.owner_id == null ? centerHours(c) : c.hours, // ساعات مركز التجميع تتحكم بها الإدارة
    stock: all(db, 'SELECT s.*, COALESCE((SELECT SUM(bags) FROM feed_orders WHERE stock_id=s.id AND status=\'reserved\'),0) reserved FROM feed_stock s WHERE s.center_id=? ORDER BY s.category, s.product, s.bag_kg', c.id) }));
}
export function listFeedOrders(db, user) {
  requireUser(user);
  const staff = ROLE.staff.includes(user.role);
  return all(db, `SELECT o.*, s.product, s.bag_kg, s.unit, s.category, c.name center, c.location, c.owner_id center_owner, u.name buyer FROM feed_orders o JOIN feed_stock s ON s.id=o.stock_id
    JOIN feed_centers c ON c.id=s.center_id JOIN users u ON u.id=o.user_id ${staff ? '' : 'WHERE o.user_id=?1 OR c.owner_id=?1'} ORDER BY o.id DESC`, ...(staff ? [] : [user.id]))
    .map((o) => ({ ...o, at_my_center: !staff && o.user_id !== user.id }));
}

// ───────── التصنيع والتعبئة ─────────
export function listProduction(db, actor) {
  requireRole(actor, 'staff');
  return all(db, 'SELECT * FROM production_orders ORDER BY id');
}
export function recordProduction(db, actor, id, bags, now) {
  requireRole(actor, 'weigh');
  return tx(db, () => {
    const p = one(db, 'SELECT * FROM production_orders WHERE id=?', id) ?? fail('NOT_FOUND', 'أمر الإنتاج غير موجود', 404);
    need(isInt(bags) && bags > 0 && p.made_kg + bags * p.bag_kg <= p.planned_kg, 'EXCEEDS', 'عدد العبوات يتجاوز الكمية المتبقية.');
    run(db, 'UPDATE production_orders SET made_kg=made_kg+? WHERE id=?', bags * p.bag_kg, id);
    audit(db, actor, 'production.record', 'production_order', id, { bags, kg: bags * p.bag_kg }, now);
  });
}

// ───────── العرض ─────────
export function viewOpportunity(db, oppId, now) {
  const o = getOpp(db, oppId);
  const confirmed = confirmedShares(db, oppId);
  return {
    ...o, confirmed_shares: confirmed, available_shares: availableShares(db, oppId, now),
    asset: one(db, 'SELECT * FROM assets WHERE id=?', o.asset_id),
    events: all(db, 'SELECT status,note,at FROM opportunity_events WHERE opportunity_id=? ORDER BY id', oppId),
    expenses: all(db, 'SELECT kind,label,amount,created_at FROM expenses WHERE opportunity_id=? ORDER BY id', oppId),
    auctions: all(db, 'SELECT id,status,ends_at FROM auctions WHERE opportunity_id=? ORDER BY id', oppId),
    cash: opportunityCash(db, oppId),
  };
}
export function listOpportunities(db, now, { includeDrafts = false } = {}) {
  return all(db, `SELECT id FROM opportunities ${includeDrafts ? '' : "WHERE status<>'draft'"} ORDER BY id DESC`).map((r) => viewOpportunity(db, r.id, now));
}
export function viewAuction(db, auctionId, viewer) {
  const a = getAuction(db, auctionId);
  const bids = all(db, 'SELECT id,bidder_id,amount,total,created_at FROM bids WHERE auction_id=? ORDER BY amount DESC, id ASC', auctionId);
  const staff = viewer && ROLE.staff.includes(viewer.role);
  const orders = all(db, "SELECT * FROM orders WHERE auction_id=? AND status<>'void' ORDER BY id DESC", auctionId)
    .filter((o) => staff || viewer?.id === o.buyer_id || viewer?.id === o.seller_id);
  const order = orders[0] ?? null;
  return {
    ...a,
    reserve_price: viewer && (viewer.id === a.seller_id || staff) ? a.reserve_price : undefined, // الحد الأدنى لا يُكشف للمزايدين
    has_reserve: a.reserve_price != null,
    seller_name: one(db, 'SELECT name FROM users WHERE id=?', a.seller_id).name, seller_rating: sellerRating(db, a.seller_id),
    origin_village: a.origin_village_id ? one(db, 'SELECT name FROM transport_villages WHERE id=?', a.origin_village_id)?.name ?? null : null,
    center_name: a.center_id ? one(db, 'SELECT name FROM feed_centers WHERE id=?', a.center_id)?.name ?? null : null,
    top_amount: bids[0]?.amount ?? null, next_minimum: nextMinimum(db, a), bid_count: bids.length,
    bids: bids.map((b, i) => ({ amount: b.amount, total: b.total, at: b.created_at, mine: viewer?.id === b.bidder_id, label: `مزايد ${bids.length - i}` })),
    order, orders, remaining_milli: a.quantity_milli - a.sold_milli,
  };
}
export function listAuctions(db, viewer, { status } = {}) {
  const rows = status ? all(db, 'SELECT id FROM auctions WHERE status=? ORDER BY ends_at', status)
    : all(db, "SELECT id FROM auctions WHERE status NOT IN ('pending','cancelled') ORDER BY (status='open') DESC, (status='open' AND urgent=1) DESC, (status='open' AND featured_at IS NOT NULL) DESC, ends_at DESC");
  return rows.map((r) => viewAuction(db, r.id, viewer));
}

// «حصصي»: التكلفة، النسبة، حالة الأصل، السجل، المصاريف الفعلية، التوزيع والربح أو الخسارة
export function portfolio(db, userId, now) {
  expireHolds(db, now);
  const rows = all(db, `SELECT opportunity_id, status, SUM(shares) shares, SUM(shares * COALESCE(unit_cost, (SELECT share_price FROM opportunities WHERE id=reservations.opportunity_id))) cost_sum, MIN(expires_at) expires_at, MIN(id) reservation_id
    FROM reservations WHERE user_id=? AND status IN ('held','confirmed','refunded') GROUP BY opportunity_id, status ORDER BY opportunity_id DESC`, userId);
  return rows.map((r) => {
    const o = viewOpportunity(db, r.opportunity_id, now);
    const dist = one(db, 'SELECT payout,cost FROM distributions WHERE opportunity_id=? AND user_id=?', r.opportunity_id, userId);
    const cost = r.cost_sum; // من اشترى من مشارك آخر تكلفته سعر الشراء، لا سعر الاشتراك
    return {
      opportunity_id: o.id, title: o.title, currency: o.currency, state: r.status, reservation_id: r.reservation_id,
      hold_expires_at: r.status === 'held' ? r.expires_at : null,
      shares: r.shares, shares_total: o.shares_total, cost,
      opportunity_status: o.status, asset: o.asset, events: o.events,
      estimates: { expenses: o.est_expenses, sale: o.est_sale },                 // تقديرات
      actuals: { expenses: o.expenses, sale: o.sale_amount },                     // نتائج محققة
      auctions: o.auctions,                                                      // سجل البيع
      // المستحق بعد البيع وقبل التوزيع: نصيبه من صافي الحصيلة
      due: o.status === 'sold' ? Math.floor((Math.max(0, o.cash) * r.shares) / o.shares_total) : null,
      payout: dist?.payout ?? null, profit: dist ? dist.payout - cost : null,
    };
  });
}

// ───────── مركز الإدارة: كل الأقسام من مكان واحد ─────────
const ROLE_KIND = { user: null, warehouse: 'موظف مستودع', ops: 'مسؤول تشغيل', accountant: 'محاسب', admin: 'مدير' };
export function adminStats(db, actor, now) {
  requireRole(actor, 'staff');
  const n = (sql, ...p) => one(db, sql, ...p).n;
  return {
    users: n("SELECT COUNT(*) n FROM users WHERE role='user'"),
    users_by_type: all(db, "SELECT account_type, COUNT(*) n FROM users WHERE role='user' GROUP BY account_type ORDER BY n DESC"),
    staff: n("SELECT COUNT(*) n FROM users WHERE role IN ('warehouse','ops','accountant','admin')"),
    listings_open: n("SELECT COUNT(*) n FROM auctions WHERE status='open'"),
    listings_pending: n("SELECT COUNT(*) n FROM auctions WHERE status='pending'"),
    livestock_heads: n("SELECT COALESCE(SUM(quantity_milli - sold_milli),0) n FROM auctions WHERE status='open' AND category='livestock'") / 1000,
    orders: all(db, 'SELECT status, COUNT(*) n, COALESCE(SUM(total),0) total FROM orders GROUP BY status'),
    market_commission: n("SELECT COALESCE(SUM(commission),0) n FROM orders WHERE status IN ('paid','delivered')"),
    feed_reserved: n("SELECT COUNT(*) n FROM feed_orders WHERE status='reserved'"),
    feed_sales: n("SELECT COALESCE(SUM(total),0) n FROM feed_orders WHERE status='picked_up'"),
    trader_due: n("SELECT COALESCE(SUM(o.total - o.commission),0) n FROM feed_orders o JOIN feed_stock s ON s.id=o.stock_id JOIN feed_centers c ON c.id=s.center_id WHERE c.owner_id IS NOT NULL AND o.status='picked_up' AND o.commission_settled=0"),
    opps_open: n("SELECT COUNT(*) n FROM opportunities WHERE status NOT IN ('distributed','cancelled','draft')"),
    shipments_open: n('SELECT COUNT(*) n FROM shipments'),
  };
}
export function adminUsers(db, actor) {
  requireRole(actor, 'staff');
  const seePhone = ROLE.money.includes(actor.role) || actor.role === 'admin'; // رقم الجوال بيانات شخصية: للمدير والمحاسب فقط
  return all(db, `SELECT u.id, u.name, u.phone, u.role, u.kind, u.account_type, u.created_at, u.branch_id, (SELECT name FROM branches WHERE id=u.branch_id) branch,
      COALESCE((SELECT balance FROM wallets WHERE user_id=u.id AND currency='USD'),0) balance,
      (SELECT COUNT(*) FROM auctions WHERE seller_id=u.id) listings,
      (SELECT COUNT(*) FROM orders WHERE buyer_id=u.id AND status<>'void') purchases
    FROM users u WHERE u.role<>'system' ORDER BY (u.role='user'), u.id`).map((u) => (seePhone ? u : { ...u, phone: null }));
}
// تغيير دور مستخدم: للمدير فقط، لا يغيّر دوره هو، ولا يبقى النظام بلا مدير
export function setUserRole(db, actor, userId, role, now) {
  need(actor && actor.role === 'admin', 'FORBIDDEN', 'تغيير الأدوار للمدير فقط', 403);
  // مدير الفرع لا يغيّر الأدوار: موظفو فرعه يُضافون من «إضافة موظف» بقيودها
  need(actor.branch_id == null, 'FORBIDDEN', 'تغيير الأدوار للإدارة العامة فقط', 403);
  need(Object.hasOwn(ROLE_KIND, role), 'INVALID', 'دور غير معروف');
  return tx(db, () => {
    const u = one(db, "SELECT * FROM users WHERE id=? AND role<>'system'", userId) ?? fail('NOT_FOUND', 'المستخدم غير موجود', 404);
    need(u.id !== actor.id, 'BAD_STATE', 'لا تغيّر دورك بنفسك. يغيّره مدير آخر.');
    if (u.role === role) return;
    need(u.role !== 'admin' || one(db, "SELECT COUNT(*) n FROM users WHERE role='admin'").n > 1, 'BAD_STATE', 'لا يبقى النظام بلا مدير');
    run(db, 'UPDATE users SET role=?, kind=? WHERE id=?', role, ROLE_KIND[role] ?? (ACCOUNT_TYPES[u.account_type] || 'مستخدم'), userId);
    run(db, 'DELETE FROM sessions WHERE user_id=?', userId); // يدخل من جديد بصلاحياته الجديدة
    audit(db, actor, 'user.role', 'user', userId, { role, old_role: u.role }, now);
  });
}
// كل العروض للإدارة، ومنها ما ينتظر الاعتماد
export function adminListings(db, actor) {
  requireRole(actor, 'staff');
  return all(db, "SELECT id FROM auctions ORDER BY (status='pending') DESC, (status='open') DESC, id DESC").map((r) => viewAuction(db, r.id, actor));
}
// رفض عرض قبل نشره
export function rejectAuction(db, actor, auctionId, reason, now) {
  requireRole(actor, 'manage');
  return tx(db, () => {
    const a = getAuction(db, auctionId);
    need(a.status === 'pending', 'BAD_STATE', 'الرفض للعروض التي تنتظر الاعتماد');
    run(db, "UPDATE auctions SET status='cancelled' WHERE id=?", auctionId);
    audit(db, actor, 'auction.reject', 'auction', auctionId, { reason: String(reason ?? '').slice(0, 200) || null }, now);
  });
}

// ───────── الفروع في المحافظات، والموظفون ودخولهم ─────────
export const GOVERNORATES = ['دمشق', 'ريف دمشق', 'حلب', 'حمص', 'حماة', 'اللاذقية', 'طرطوس', 'إدلب', 'دير الزور', 'الرقة', 'الحسكة', 'درعا', 'السويداء', 'القنيطرة'];
const STAFF_ROLES = ['warehouse', 'ops', 'accountant', 'admin'];
const onlyAdmin = (actor) => need(actor && actor.role === 'admin', 'FORBIDDEN', 'للمدير فقط', 403);
const headOffice = (actor) => { onlyAdmin(actor); need(actor.branch_id == null, 'FORBIDDEN', 'للإدارة العامة فقط', 403); };
const cleanPhone = (p) => String(p ?? '').replace(/[\s-]/g, '');
export function listBranches(db, actor) {
  requireRole(actor, 'staff');
  return all(db, `SELECT b.*, (SELECT COUNT(*) FROM users WHERE branch_id=b.id AND role<>'user') staff, (SELECT COUNT(*) FROM feed_centers WHERE branch_id=b.id) centers
    FROM branches b ${actor.branch_id == null ? '' : 'WHERE b.id=?'} ORDER BY b.id`, ...(actor.branch_id == null ? [] : [actor.branch_id]));
}
export function createBranch(db, actor, d, now) {
  headOffice(actor);
  const name = String(d.name ?? '').trim();
  need(name.length >= 3 && name.length <= 60, 'INVALID', 'اكتب اسم الفرع.');
  need(GOVERNORATES.includes(d.governorate), 'INVALID', 'اختر المحافظة.');
  need(!one(db, 'SELECT id FROM branches WHERE name=?', name), 'DUPLICATE', 'يوجد فرع بهذا الاسم.', 409);
  const id = Number(run(db, 'INSERT INTO branches (name,governorate,address,phone,created_at) VALUES (?,?,?,?,?)', name, d.governorate, String(d.address ?? '').trim().slice(0, 120) || null, cleanPhone(d.phone).slice(0, 20) || null, now).lastInsertRowid);
  audit(db, actor, 'branch.create', 'branch', id, { name, governorate: d.governorate }, now);
  return id;
}
const branchOrNull = (db, v) => { if (v == null || v === '') return null; need(one(db, 'SELECT id FROM branches WHERE id=? AND active=1', v), 'INVALID', 'الفرع غير موجود.'); return Number(v); };
// إضافة موظف: المدير العام لأي فرع، ومدير الفرع لفرعه فقط ودون منح دور مدير
export function createStaff(db, actor, d, now) {
  onlyAdmin(actor);
  const name = String(d.name ?? '').trim().replace(/\s+/g, ' '), phone = cleanPhone(d.phone);
  need(name.length >= 3 && name.length <= 60, 'INVALID', 'اكتب اسم الموظف الكامل.');
  need(/^\+?\d{9,15}$/.test(phone), 'INVALID', 'رقم الجوال غير صحيح.');
  need(STAFF_ROLES.includes(d.role), 'INVALID', 'اختر دور الموظف.');
  const branch = actor.branch_id == null ? branchOrNull(db, d.branch_id) : actor.branch_id;
  need(actor.branch_id == null || d.role !== 'admin', 'FORBIDDEN', 'دور المدير تمنحه الإدارة العامة.', 403);
  return tx(db, () => {
    need(!one(db, 'SELECT id FROM users WHERE phone=?', phone), 'PHONE_TAKEN', 'هذا الرقم مسجّل لحساب آخر.', 409);
    const id = Number(run(db, 'INSERT INTO users (name,phone,role,kind,branch_id,created_at) VALUES (?,?,?,?,?,?)', name, phone, d.role, ROLE_KIND[d.role], branch, now).lastInsertRowid);
    audit(db, actor, 'staff.create', 'user', id, { role: d.role, branch_id: branch }, now);
    return id;
  });
}
export function setUserBranch(db, actor, userId, branchId, now) {
  headOffice(actor);
  const u = one(db, "SELECT * FROM users WHERE id=? AND role IN ('warehouse','ops','accountant','admin')", userId) ?? fail('NOT_FOUND', 'الموظف غير موجود', 404);
  need(u.id !== actor.id, 'BAD_STATE', 'لا تنقل نفسك إلى فرع.');
  const b = branchOrNull(db, branchId);
  run(db, 'UPDATE users SET branch_id=? WHERE id=?', b, userId);
  run(db, 'DELETE FROM sessions WHERE user_id=?', userId);
  audit(db, actor, 'staff.branch', 'user', userId, { branch_id: b, old_branch_id: u.branch_id }, now);
}
export function setCenterBranch(db, actor, centerId, branchId, now) {
  headOffice(actor);
  const c = one(db, 'SELECT * FROM feed_centers WHERE id=?', centerId) ?? fail('NOT_FOUND', 'المركز غير موجود', 404);
  const b = branchOrNull(db, branchId);
  run(db, 'UPDATE feed_centers SET branch_id=? WHERE id=?', b, centerId);
  audit(db, actor, 'center.branch', 'feed_center', centerId, { branch_id: b, old_branch_id: c.branch_id }, now);
}
// دخول الموظف: رقم الجوال ثم رمز من 6 أرقام. الرمز يُحفظ مجزَّأً، صالح 10 دقائق، و5 محاولات، وطلب واحد كل دقيقة
const hashCode = (userId, code) => createHash('sha256').update(`${userId}:${code}`).digest('hex');
export function requestStaffCode(db, phone, now) {
  const u = one(db, "SELECT id FROM users WHERE phone=? AND role IN ('warehouse','ops','accountant','admin')", cleanPhone(phone));
  if (!u) return { sent: true, code: null }; // الرد نفسه سواء وُجد الرقم أم لا
  const last = one(db, 'SELECT sent_at FROM staff_codes WHERE user_id=?', u.id);
  if (last && now - last.sent_at < 60_000) return { sent: true, code: null }; // رمز واحد في الدقيقة، بالرد نفسه كي لا يُعرف أن الرقم لموظف
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  run(db, 'INSERT INTO staff_codes (user_id,code_hash,expires_at,attempts,sent_at) VALUES (?,?,?,0,?) ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0, sent_at=excluded.sent_at',
    u.id, hashCode(u.id, code), now + 10 * 60_000, now);
  audit(db, { id: u.id }, 'staff.code.request', 'user', u.id, null, now);
  return { sent: true, code }; // الخادم يقرر: يرسله برسالة نصية، أو يعرضه في الوضع التجريبي
}
export function verifyStaffCode(db, phone, code, now) {
  const bad = () => fail('BAD_CODE', 'الرقم أو الرمز غير صحيح.', 401);
  const u = one(db, "SELECT * FROM users WHERE phone=? AND role IN ('warehouse','ops','accountant','admin')", cleanPhone(phone)) ?? bad();
  const row = one(db, 'SELECT * FROM staff_codes WHERE user_id=?', u.id) ?? bad();
  need(now < row.expires_at, 'CODE_EXPIRED', 'انتهت مدة الرمز. اطلب رمزًا جديدًا.', 401);
  need(row.attempts < 5, 'LOCKED', 'محاولات كثيرة. اطلب رمزًا جديدًا.', 429);
  if (hashCode(u.id, String(code ?? '')) !== row.code_hash) { run(db, 'UPDATE staff_codes SET attempts=attempts+1 WHERE user_id=?', u.id); audit(db, { id: u.id }, 'staff.login.failed', 'user', u.id, null, now); bad(); }
  run(db, 'DELETE FROM staff_codes WHERE user_id=?', u.id); // الرمز يُستعمل مرة واحدة
  audit(db, { id: u.id }, 'staff.login', 'user', u.id, null, now);
  return u;
}

// ───────── دخول المستخدمين وتسجيلهم برقم الجوال ورمز (واتساب أو رسالة نصية) ─────────
// الرمز 6 أرقام، يُحفظ مجزَّأً، صالح 10 دقائق، 5 محاولات، وطلب واحد كل دقيقة لكل رقم
const hashPhoneCode = (phone, code) => createHash('sha256').update(`u:${phone}:${code}`).digest('hex');
export function requestUserCode(db, phone, now) {
  const id = ident(phone), p = id.key;
  const last = one(db, 'SELECT sent_at FROM user_codes WHERE phone=?', p);
  need(!last || now - last.sent_at >= 60_000, 'TOO_SOON', 'أُرسل رمز قبل قليل. انتظر دقيقة ثم اطلب غيره.', 429);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  run(db, 'INSERT INTO user_codes (phone,code_hash,expires_at,attempts,sent_at) VALUES (?,?,?,0,?) ON CONFLICT(phone) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0, sent_at=excluded.sent_at',
    p, hashPhoneCode(p, code), now + 10 * 60_000, now);
  return { phone: p, kind: id.kind, code };
}
// يتحقق من الرمز. رقم مسجَّل: يدخل. رقم جديد بلا بيانات تسجيل: needs_signup والرمز يبقى صالحًا لإرسال النموذج.
// رقم جديد مع الاسم ونوع الحساب: يُنشأ الحساب. الرمز يُستهلك عند الدخول أو التسجيل فقط
export function verifyUserCode(db, phone, code, signup, now, { demo = true } = {}) {
  const id = ident(phone), p = id.key, col = id.kind === 'email' ? 'email' : 'phone';
  const bad = () => fail('BAD_CODE', 'الرمز غير صحيح.', 401);
  const row = one(db, 'SELECT * FROM user_codes WHERE phone=?', p) ?? fail('CODE_EXPIRED', 'اطلب رمزًا أولًا.', 401);
  need(now < row.expires_at, 'CODE_EXPIRED', 'انتهت مدة الرمز. اطلب رمزًا جديدًا.', 401);
  need(row.attempts < 5, 'LOCKED', 'محاولات كثيرة. اطلب رمزًا جديدًا.', 429);
  if (hashPhoneCode(p, String(code ?? '').trim()) !== row.code_hash) { run(db, 'UPDATE user_codes SET attempts=attempts+1 WHERE phone=?', p); bad(); }
  const staff = one(db, `SELECT id FROM users WHERE ${col}=? AND role IN ('warehouse','ops','accountant','admin')`, p);
  need(!staff, 'STAFF', 'هذا رقم موظف. ادخل من صفحة الموظفين.', 403);
  let u = one(db, `SELECT * FROM users WHERE ${col}=? AND role='user' AND deleted_at IS NULL`, p);
  if (!u) {
    if (!signup?.name && !signup?.account_type) return { needs_signup: true };
    u = registerUser(db, { ...signup, [col]: p }, now, { demo });
  } else audit(db, { id: u.id }, 'user.login', 'user', u.id, null, now);
  run(db, 'DELETE FROM user_codes WHERE phone=?', p); // الرمز يُستعمل مرة واحدة
  return { user: u };
}

// ساعات استلام وتسليم مركز التجميع: 24 ساعة، أو من وقت إلى وقت. تتحكم بها الإدارة من لوحتها
const centerHours = (c) => (c.open_24h ? 'يستلم ويسلّم 24 ساعة، كل الأيام' : `يستلم ويسلّم يوميًا من ${c.open_from} إلى ${c.open_to}`);
export function setCenterHours(db, actor, centerId, d, now) {
  requireRole(actor, 'manage');
  const c = one(db, 'SELECT * FROM feed_centers WHERE id=? AND owner_id IS NULL', centerId) ?? fail('NOT_FOUND', 'مركز التجميع غير موجود', 404);
  if (actor.branch_id != null) need(c.branch_id === actor.branch_id, 'FORBIDDEN', 'هذا المركز يتبع فرعًا آخر.', 403);
  const all24 = d.open_24h === true, hm = /^([01]\d|2[0-3]):[0-5]\d$/;
  need(all24 || (hm.test(d.open_from ?? '') && hm.test(d.open_to ?? '') && d.open_from !== d.open_to), 'INVALID', 'حدّد وقت الفتح ووقت الإغلاق.');
  run(db, 'UPDATE feed_centers SET open_24h=?, open_from=?, open_to=? WHERE id=?', all24 ? 1 : 0, all24 ? null : d.open_from, all24 ? null : d.open_to, centerId);
  audit(db, actor, 'center.hours', 'feed_center', centerId, { open_24h: all24, open_from: d.open_from ?? null, open_to: d.open_to ?? null, was_24h: !!c.open_24h }, now);
}

// ───────── الإشعارات ─────────
export function notify(db, userId, title, body, link, now) {
  run(db, 'INSERT INTO notifications (user_id,title,body,link,created_at) VALUES (?,?,?,?,?)', userId, title, body ?? null, link ?? null, now);
  // خارج التطبيق: رسالة نصية لمن وافق عليها. تُسجَّل في صندوق الصادر، ويرسلها مزوّد الرسائل عند ربطه
  const u = one(db, 'SELECT phone, notify_sms FROM users WHERE id=?', userId);
  if (u?.phone && u.notify_sms) run(db, "INSERT INTO outbox (user_id,channel,dest,text,created_at) VALUES (?, 'sms', ?,?,?)", userId, u.phone, `البيزار: ${title}${body ? `. ${body}` : ''}`.slice(0, 300), now);
}
export function setNotifySms(db, user, on, now) { requireUser(user); run(db, 'UPDATE users SET notify_sms=? WHERE id=?', on ? 1 : 0, user.id); audit(db, user, 'user.notify_sms', 'user', user.id, { on: !!on }, now); }
export function outboxStats(db, actor) {
  requireRole(actor, 'staff');
  return { queued: one(db, "SELECT COUNT(*) n FROM outbox WHERE status='queued'").n, sent: one(db, "SELECT COUNT(*) n FROM outbox WHERE status='sent'").n,
    recent: all(db, 'SELECT o.id, o.channel, o.text, o.status, o.created_at, u.name FROM outbox o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 20') };
}
export function listNotifications(db, user) {
  requireUser(user);
  return { unread: one(db, 'SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL', user.id).n,
    items: all(db, 'SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', user.id) };
}
export function readNotifications(db, user, now) { requireUser(user); run(db, 'UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', now, user.id); }

// ───────── طلبات الشراء: يطلب المستخدم صنفًا، فيصل طلبه إلى المسجلين من أصحابه، ويختار من عروضهم ─────────
// من يصله كل طلب: بحسب نوع حسابه
// زيت الزيتون لا نوع حساب له: يصل طلبه إلى كل من عرض زيتًا في المنصة من قبل
const REQ_TARGETS = { grain: ['grain_trader'], feed: ['feed_trader'], livestock: ['sheep_trader', 'breeder'], meat: ['butcher', 'sheep_trader', 'breeder'], oil: [] };
const REQ_UNITS = { grain: ['ton', 'bag'], feed: ['bag', 'ton'], livestock: ['head'], meat: ['carcass'], oil: ['tin'] };
const REQ_UNIT_AR = { head: 'رأس', carcass: 'ذبيحة', bag: 'كيس', ton: 'طن', tin: 'تنكة' };
export function createRequest(db, user, d, now) {
  requireUser(user);
  need(Object.hasOwn(REQ_TARGETS, d.category), 'INVALID', 'اختر نوع المنتج.');
  need(REQ_UNITS[d.category].includes(d.unit), 'INVALID', 'الوحدة لا تناسب هذا المنتج.');
  const product = String(d.product ?? '').trim(), note = String(d.note ?? '').trim().slice(0, 300) || null;
  need(product.length >= 2 && product.length <= 80, 'INVALID', 'اكتب المنتج المطلوب.');
  need(isInt(d.quantity_milli) && d.quantity_milli > 0 && (d.unit === 'ton' || d.quantity_milli % 1000 === 0), 'INVALID', 'أدخل كمية صحيحة.');
  need(d.unit !== 'bag' || (isInt(d.bag_kg) && d.bag_kg > 0 && d.bag_kg <= 100), 'INVALID', 'حدّد وزن الكيس.');
  need(d.unit !== 'tin' || (isInt(d.bag_kg) && d.bag_kg > 0 && d.bag_kg <= 30), 'INVALID', 'حدّد وزن التنكة بالكيلو.');
  need(d.category !== 'livestock' || SPECIES.includes(d.species), 'INVALID', 'اختر نوع المواشي.');
  need(d.category !== 'oil' || OIL_GRADES.includes(d.oil_grade), 'INVALID', 'اختر درجة الزيت.');
  need(d.category !== 'oil' || OIL_AGES.includes(d.oil_age), 'INVALID', 'حدّد الزيت المطلوب: جديد أم قديم.');
  need(one(db, 'SELECT id FROM feed_centers WHERE id=? AND owner_id IS NULL AND active=1', d.center_id), 'INVALID', 'اختر مركز التجميع الذي تستلم منه.');
  need(d.max_price == null || (isInt(d.max_price) && d.max_price > 0), 'INVALID', 'السعر الأقصى غير صحيح.');
  need(isInt(d.days) && d.days >= 1 && d.days <= 30, 'INVALID', 'مدة الطلب بين يوم و30 يومًا.');
  need(!d.repeat_weekly || d.days <= 7, 'INVALID', 'الطلب الأسبوعي مدته أسبوع أو أقل.');
  return tx(db, () => {
    need(one(db, "SELECT COUNT(*) n FROM requests WHERE user_id=? AND status='open'", user.id).n < 10, 'LIMIT', 'عندك 10 طلبات مفتوحة. أغلق بعضها أولًا.', 429);
    const id = Number(run(db, 'INSERT INTO requests (user_id,category,species,product,quantity_milli,unit,bag_kg,center_id,max_price,note,expires_at,created_at,repeat_weekly,next_at,oil_grade,oil_age) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      user.id, d.category, d.category === 'livestock' ? d.species : null, product, d.quantity_milli, d.unit, ['bag', 'tin'].includes(d.unit) ? d.bag_kg : null, d.center_id, d.max_price ?? null, note, now + d.days * 24 * 3600 * 1000, now,
      d.repeat_weekly ? 1 : 0, d.repeat_weekly ? now + 7 * 24 * 3600 * 1000 : null, d.category === 'oil' ? d.oil_grade : null, d.category === 'oil' ? d.oil_age : null).lastInsertRowid);
    // يصل الطلب إلى المسجلين من أصحاب هذا الصنف، عدا صاحبه
    const targets = d.category === 'oil'
      ? all(db, "SELECT DISTINCT u.id FROM users u JOIN auctions a ON a.seller_id=u.id WHERE a.category='oil' AND u.role='user' AND u.id<>? AND u.deleted_at IS NULL", user.id)
      : all(db, `SELECT id FROM users WHERE role='user' AND id<>? AND account_type IN (${REQ_TARGETS[d.category].map(() => '?').join(',')})`, user.id, ...REQ_TARGETS[d.category]);
    // وموظفو التشغيل يصلهم كل طلب، ليتابعوه أو يورّدوه من مخزون المنصة
    for (const t of all(db, "SELECT id FROM users WHERE role IN ('ops','admin')")) run(db, 'INSERT INTO notifications (user_id,title,body,link,created_at) VALUES (?,?,?,?,?)', t.id, 'طلب شراء جديد', product, `#/requests/${id}`, now);
    for (const t of targets) notify(db, t.id, 'طلب شراء جديد', `${product}، ${d.quantity_milli / 1000} ${REQ_UNIT_AR[d.unit]}`, `#/requests/${id}`, now);
    audit(db, user, 'request.create', 'request', id, { category: d.category, notified: targets.length }, now);
    return { id, notified: targets.length };
  });
}
const reqRow = (db, r, viewer) => {
  const mine = viewer && viewer.id === r.user_id, staff = viewer && ROLE.staff.includes(viewer.role);
  const offers = all(db, 'SELECT o.*, u.name seller_name FROM request_offers o JOIN users u ON u.id=o.seller_id WHERE o.request_id=? ORDER BY o.price, o.id', r.id);
  return { ...r, buyer_name: one(db, 'SELECT name FROM users WHERE id=?', r.user_id).name, center_name: one(db, 'SELECT name FROM feed_centers WHERE id=?', r.center_id)?.name ?? null,
    offers_count: offers.filter((o) => o.status !== 'withdrawn').length,
    // صاحب الطلب والموظفون يرون كل العروض؛ البائع يرى عرضه فقط، فلا يكسر أحد سعر غيره
    offers: mine || staff ? offers : offers.filter((o) => viewer && o.seller_id === viewer.id) };
};
export function expireRequests(db, now) {
  run(db, "UPDATE requests SET status='expired' WHERE status='open' AND expires_at<=?", now);
  // الطلب الأسبوعي: حين يحين موعده يُنشر من جديد بالبيانات نفسها، وينتقل التكرار إلى النسخة الجديدة
  for (const r of all(db, 'SELECT * FROM requests WHERE repeat_weekly=1 AND next_at<=?', now)) {
    const owner = one(db, 'SELECT * FROM users WHERE id=?', r.user_id);
    run(db, 'UPDATE requests SET repeat_weekly=0, next_at=NULL WHERE id=?', r.id);
    try { createRequest(db, owner, { category: r.category, species: r.species, product: r.product, quantity_milli: r.quantity_milli, unit: r.unit, bag_kg: r.bag_kg, center_id: r.center_id, max_price: r.max_price, note: r.note, oil_grade: r.oil_grade, oil_age: r.oil_age,
      days: Math.max(1, Math.min(7, Math.round((r.expires_at - r.created_at) / (24 * 3600 * 1000)))), repeat_weekly: true }, r.next_at); }
    catch (e) { notify(db, r.user_id, 'توقف طلبك الأسبوعي', `${r.product}: ${e.message}`, '#/requests', now); }
  }
}
export function stopRepeat(db, user, id, now) {
  requireUser(user);
  const r = one(db, 'SELECT * FROM requests WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
  need(r.user_id === user.id, 'FORBIDDEN', 'ليس طلبك', 403);
  run(db, 'UPDATE requests SET repeat_weekly=0, next_at=NULL WHERE id=?', id);
  audit(db, user, 'request.repeat.stop', 'request', id, null, now);
}
export function listRequests(db, viewer, { mine } = {}) {
  if (mine) requireUser(viewer);
  return all(db, `SELECT * FROM requests ${mine ? 'WHERE user_id=?' : "WHERE status='open'"} ORDER BY id DESC LIMIT 200`, ...(mine ? [viewer.id] : [])).map((r) => reqRow(db, r, viewer));
}
export const getRequest = (db, viewer, id) => reqRow(db, one(db, 'SELECT * FROM requests WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404), viewer);
export function cancelRequest(db, user, id, now) {
  requireUser(user);
  const r = one(db, 'SELECT * FROM requests WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
  need(r.user_id === user.id || ROLE.manage.includes(user.role), 'FORBIDDEN', 'ليس طلبك', 403);
  need(r.status === 'open', 'BAD_STATE', 'الطلب مغلق');
  run(db, "UPDATE requests SET status='cancelled', repeat_weekly=0, next_at=NULL WHERE id=?", id);
  for (const o of all(db, "SELECT seller_id FROM request_offers WHERE request_id=? AND status='pending'", id)) notify(db, o.seller_id, 'أُلغي طلب شراء', r.product, `#/requests/${id}`, now);
  audit(db, user, 'request.cancel', 'request', id, null, now);
}
// البائع يقدّم سعره للوحدة عن الكمية كاملة، ويعدّله ما دام الطلب مفتوحًا
export function offerOnRequest(db, user, id, d, now) {
  requireUser(user);
  need(isInt(d.price) && d.price > 0, 'INVALID', 'أدخل سعر الوحدة.');
  return tx(db, () => {
    const r = one(db, 'SELECT * FROM requests WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
    need(r.status === 'open' && now < r.expires_at, 'BAD_STATE', 'الطلب مغلق');
    need(r.user_id !== user.id, 'FORBIDDEN', 'لا تعرض على طلبك', 403);
    need(r.category !== 'livestock' || LIVESTOCK_SELLERS.includes(user.account_type), 'FORBIDDEN', 'عروض المواشي لتاجر الأغنام أو المربّي.', 403);
    need(r.max_price == null || d.price <= r.max_price, 'TOO_HIGH', 'السعر أعلى من الحد الذي وضعه صاحب الطلب.');
    const left = r.quantity_milli - r.filled_milli, qty = d.quantity_milli ?? left; // يعرض الكمية كلها أو جزءًا منها
    need(isInt(qty) && qty > 0 && qty <= left && (r.unit === 'ton' || qty % 1000 === 0), 'INVALID', `الكمية المتبقية في الطلب ${left / 1000}.`);
    const note = String(d.note ?? '').trim().slice(0, 200) || null, ex = one(db, 'SELECT * FROM request_offers WHERE request_id=? AND seller_id=?', id, user.id);
    need(!ex || ex.status !== 'accepted', 'BAD_STATE', 'قُبل عرضك على هذا الطلب.');
    if (ex) run(db, "UPDATE request_offers SET price=?, quantity_milli=?, note=?, status='pending', created_at=? WHERE id=?", d.price, qty, note, now, ex.id);
    else run(db, 'INSERT INTO request_offers (request_id,seller_id,price,quantity_milli,note,created_at) VALUES (?,?,?,?,?,?)', id, user.id, d.price, qty, note, now);
    notify(db, r.user_id, ex ? 'عُدّل عرض على طلبك' : 'عرض جديد على طلبك', `${r.product}: ${(d.price / 100).toLocaleString('en-US')} ${r.currency} لل${REQ_UNIT_AR[r.unit]}`, `#/requests/${id}`, now);
    audit(db, user, 'request.offer', 'request', id, { price: d.price }, now);
  });
}
export function withdrawOffer(db, user, id, now) {
  requireUser(user);
  const o = one(db, "SELECT * FROM request_offers WHERE request_id=? AND seller_id=? AND status='pending'", id, user.id) ?? fail('NOT_FOUND', 'لا عرض لك على هذا الطلب', 404);
  run(db, "UPDATE request_offers SET status='withdrawn' WHERE id=?", o.id);
  audit(db, user, 'request.offer.withdraw', 'request', id, null, now);
}
// صاحب الطلب يقبل عرضًا أو أكثر حتى تكتمل الكمية. كل قبول يُنشئ أمر تسليم وتسوية كأي بيع في السوق
export function acceptOffer(db, user, id, offerId, now) {
  requireUser(user);
  return tx(db, () => {
    const r = one(db, 'SELECT * FROM requests WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
    need(r.user_id === user.id, 'FORBIDDEN', 'ليس طلبك', 403);
    need(r.status === 'open', 'BAD_STATE', 'الطلب مغلق');
    const o = one(db, "SELECT * FROM request_offers WHERE id=? AND request_id=? AND status='pending'", offerId, id) ?? fail('NOT_FOUND', 'العرض غير متاح', 404);
    const left = r.quantity_milli - r.filled_milli;
    need(o.quantity_milli <= left, 'EXCEEDS', `كمية هذا العرض أكبر من المتبقي في طلبك (${left / 1000}). اطلب من البائع تعديلها.`);
    const basis = r.unit === 'ton' ? 'ton' : ['bag', 'tin'].includes(r.unit) ? 'bag' : 'head'; // التنكة تُسعَّر بالوحدة كالكيس
    const aid = insertAuction(db, o.seller_id, { mode: 'fixed', title: `${r.product} (طلب رقم ${r.id})`, category: r.category, species: r.species, sex: r.category === 'livestock' ? 'mixed' : undefined,
      quantity_milli: o.quantity_milli, unit: REQ_UNIT_AR[r.unit], price_basis: basis, bag_weight_kg: r.bag_kg, currency: r.currency, start_price: o.price, duration_ms: 24 * 3600 * 1000,
      location: 'بحسب البائع', inspection_at: 'عند التسليم في المركز', center_id: r.center_id, oil_grade: r.oil_grade, oil_age: r.oil_age }, 'sold', now);
    run(db, 'UPDATE auctions SET sold_milli=quantity_milli WHERE id=?', aid);
    const total = totalFor(basis, o.price, o.quantity_milli);
    const fee = orderFee(db, getAuction(db, aid), o.quantity_milli);
    const oid = Number(run(db, "INSERT INTO orders (auction_id,buyer_id,seller_id,currency,total,quantity_milli,idem_key,commission_bps,fee_fixed,fee_min,fee_cap_bps,fee_rule,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'awaiting_payment', ?)",
      aid, r.user_id, o.seller_id, r.currency, total, o.quantity_milli, `request:${r.id}:${o.id}`, fee.bps, fee.fixed, fee.min, fee.cap, fee.rule, now).lastInsertRowid);
    const filled = r.filled_milli + o.quantity_milli, done = filled === r.quantity_milli;
    run(db, 'UPDATE requests SET filled_milli=?, status=?, accepted_offer_id=?, order_id=? WHERE id=?', filled, done ? 'fulfilled' : 'open', o.id, oid, id);
    run(db, "UPDATE request_offers SET status='accepted', order_id=? WHERE id=?", oid, o.id);
    notify(db, o.seller_id, 'قُبل عرضك', `${r.product}. سلّم البضاعة لمركز التجميع.`, `#/auctions/${aid}`, now);
    if (done) { // اكتملت الكمية: الباقون يُبلَّغون
      const rest = all(db, "SELECT seller_id FROM request_offers WHERE request_id=? AND status='pending'", id);
      run(db, "UPDATE request_offers SET status='rejected' WHERE request_id=? AND status='pending'", id);
      for (const x of rest) notify(db, x.seller_id, 'اكتمل الطلب بعروض أخرى', r.product, `#/requests/${id}`, now);
    }
    audit(db, user, 'request.accept', 'request', id, { offer_id: o.id, order_id: oid, total, filled_milli: filled }, now);
    return { order_id: oid, auction_id: aid, total, remaining_milli: r.quantity_milli - filled };
  });
}

// ───────── حذف الحساب: يطلبه صاحبه من داخل التطبيق ─────────
// يُمنع ما دام له التزام مفتوح. عند الحذف تُمحى بياناته الشخصية وتبقى السجلات المكتملة بلا اسم
export function deletionBlockers(db, user, demo = false) {
  requireUser(user);
  const n = (sql, ...p) => one(db, sql, ...p).n, b = [];
  if (user.role !== 'user') return ['حسابات الموظفين تُحذف من مركز الإدارة.'];
  if (n("SELECT COUNT(*) n FROM orders WHERE (buyer_id=? OR seller_id=?) AND status IN ('awaiting_weight','awaiting_payment','paid')", user.id, user.id)) b.push('أوامر تسليم لم تكتمل. أكمِل السداد والتسليم أولًا.');
  if (n("SELECT COUNT(*) n FROM reservations r JOIN opportunities o ON o.id=r.opportunity_id WHERE r.user_id=? AND (r.status='held' OR (r.status='confirmed' AND o.status NOT IN ('distributed','cancelled')))", user.id)) b.push('حصص لم تُوزَّع حصيلتها بعد.');
  if (n("SELECT COUNT(*) n FROM feed_orders WHERE user_id=? AND status='reserved'", user.id)) b.push('حجوزات في مركز التجميع لم تُستلم. استلمها أو ألغها.');
  if (n("SELECT COUNT(*) n FROM feed_stock s JOIN feed_centers c ON c.id=s.center_id WHERE c.owner_id=? AND s.bags>0", user.id)) b.push('مخزون باسمك في مركز التجميع. بِعه أو اطلب إرجاعه.');
  if (n("SELECT COUNT(*) n FROM feed_orders f JOIN feed_stock s ON s.id=f.stock_id JOIN feed_centers c ON c.id=s.center_id WHERE c.owner_id=? AND f.status='reserved'", user.id)) b.push('حجوزات مشترين على مخزونك لم تُستلم بعد.');
  if (n("SELECT COUNT(*) n FROM auctions a WHERE a.seller_id=? AND a.status='open' AND EXISTS (SELECT 1 FROM bids WHERE auction_id=a.id)", user.id)) b.push('مزاد جارٍ عليه عروض. انتظر إغلاقه.');
  // الرصيد التجريبي افتراضي فيُصفَّر مع الحذف. في التشغيل الحقيقي يُصرف الرصيد أولًا
  if (!demo && n('SELECT COUNT(*) n FROM wallets WHERE user_id=? AND balance<>0', user.id)) b.push('في حسابك رصيد. راجع مركز حصاد البلد لصرفه قبل الحذف.');
  return b;
}
export function deleteAccount(db, user, confirm, now, demo = false) {
  requireUser(user);
  need(String(confirm ?? '').trim() === 'احذف', 'INVALID', 'للتأكيد اكتب كلمة: احذف');
  return tx(db, () => {
    const blockers = deletionBlockers(db, user, demo);
    need(!blockers.length, 'HAS_OPEN', 'لا يمكن الحذف الآن: ' + blockers.join(' '), 409);
    for (const r of all(db, "SELECT id, product FROM requests WHERE user_id=? AND status='open'", user.id)) {
      run(db, "UPDATE requests SET status='cancelled', repeat_weekly=0, next_at=NULL WHERE id=?", r.id);
      for (const o of all(db, "SELECT seller_id FROM request_offers WHERE request_id=? AND status='pending'", r.id)) notify(db, o.seller_id, 'أُلغي طلب شراء', r.product, `#/requests/${r.id}`, now);
    }
    run(db, "UPDATE requests SET repeat_weekly=0, next_at=NULL WHERE user_id=?", user.id);
    run(db, "UPDATE request_offers SET status='withdrawn' WHERE seller_id=? AND status='pending'", user.id);
    run(db, "UPDATE auctions SET status='cancelled' WHERE seller_id=? AND status IN ('pending','open')", user.id);
    for (const t of ['notifications', 'outbox', 'sessions']) run(db, `DELETE FROM ${t} WHERE user_id=?`, user.id);
    if (demo) run(db, 'UPDATE wallets SET balance=0 WHERE user_id=?', user.id);
    run(db, "UPDATE users SET name='حساب محذوف', phone=NULL, kind=NULL, account_type=NULL, notify_sms=0, deleted_at=? WHERE id=?", now, user.id);
    audit(db, user, 'account.delete', 'user', user.id, null, now);
    return { deleted: true };
  });
}

// ───────── المزايدون: من دخل مزادًا يظهر للإدارة باسمه ورقمه للتواصل معه ─────────
// رقم الجوال بيانات شخصية: للمدير ومسؤول التشغيل فقط، وكل فتح للقائمة يُسجَّل
export function adminBidders(db, actor, now) {
  requireRole(actor, 'manage');
  audit(db, actor, 'bidders.view', 'auction', null, null, now);
  return all(db, `SELECT a.id auction_id, a.title, a.status, a.currency, a.price_basis, a.ends_at, u.id user_id, u.name, u.phone, u.account_type,
      COUNT(b.id) bids, MAX(b.amount) top, MAX(b.created_at) last_at,
      (SELECT bidder_id FROM bids WHERE auction_id=a.id ORDER BY amount DESC, id ASC LIMIT 1) = u.id leading
    FROM bids b JOIN auctions a ON a.id=b.auction_id JOIN users u ON u.id=b.bidder_id
    GROUP BY a.id, u.id ORDER BY (a.status='open') DESC, a.ends_at DESC, top DESC LIMIT 500`);
}

// ───────── صور وفيديوهات العرض: يرفعها البائع أو الإدارة، ويراها كل زائر ─────────
export const MEDIA = { 'image/jpeg': ['image', '.jpg'], 'image/png': ['image', '.png'], 'image/webp': ['image', '.webp'], 'video/mp4': ['video', '.mp4'], 'video/quicktime': ['video', '.mov'], 'video/webm': ['video', '.webm'] };
export const MEDIA_LIMITS = { image: { bytes: 8 * 1024 * 1024, count: 8 }, video: { bytes: 60 * 1024 * 1024, count: 2 } };
// أقصى مدة للفيديو بالثواني، تحددها الإدارة من لوحتها
export const videoMaxSeconds = (db) => Number(one(db, "SELECT value FROM settings WHERE key='media_video_max_s'")?.value ?? 60);
export function setVideoMaxSeconds(db, actor, seconds, now) {
  requireUser(actor);
  need(actor.role === 'admin', 'FORBIDDEN', 'مدة الفيديو يغيّرها المدير فقط.', 403);
  need(isInt(seconds) && seconds >= 5 && seconds <= 600, 'INVALID', 'مدة الفيديو بين 5 ثوانٍ و10 دقائق.');
  const old = videoMaxSeconds(db);
  run(db, "INSERT INTO settings (key,value) VALUES ('media_video_max_s', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", String(seconds));
  audit(db, actor, 'media.video_max.set', 'settings', null, { seconds, old }, now);
  return { video_max_s: seconds };
}
const mediaCount = (db, auctionId, kind) => one(db, 'SELECT COUNT(*) n FROM media WHERE auction_id=? AND kind=?', auctionId, kind).n;
// المقيّم المعتمد الذي أعدّ العرض من حجز «احجز بيعك» يرفع صوره ووثائقه كصاحبه
export const isAssessorOf = (db, user, a) => !!user && !!one(db, 'SELECT 1 FROM bookings b JOIN assessors s ON s.id=b.assessor_id WHERE b.auction_id=? AND s.user_id=? AND s.active=1', a.id, user.id);
const mediaGuard = (db, user, a) => need(a.seller_id === user.id || ROLE.manage.includes(user.role) || isAssessorOf(db, user, a), 'FORBIDDEN', 'الصور والفيديو يرفعها صاحب العرض أو الإدارة.', 403);
export function mediaSlot(db, user, auctionId, mime) {
  requireUser(user);
  const a = getAuction(db, auctionId); mediaGuard(db, user, a);
  need(a.status !== 'cancelled', 'BAD_STATE', 'العرض ملغى');
  const t = MEDIA[String(mime ?? '').split(';')[0].trim().toLowerCase()] ?? fail('INVALID', 'نوع الملف غير مقبول. الصور JPG أو PNG أو WEBP، والفيديو MP4 أو MOV أو WEBM.');
  const lim = MEDIA_LIMITS[t[0]];
  need(mediaCount(db, auctionId, t[0]) < lim.count, 'LIMIT', t[0] === 'image' ? `أقصى عدد للصور ${lim.count}.` : `أقصى عدد للفيديوهات ${lim.count}.`);
  return { kind: t[0], ext: t[1], mime: Object.keys(MEDIA).find((k) => MEDIA[k] === t), max: lim.bytes, max_s: videoMaxSeconds(db) };
}
// الملف يُفحص من بدايته، ولا يُكتفى بما يدّعيه المتصفح
export function mediaMagicOk(mime, head) {
  const h = (i, n) => head.subarray(i, i + n).toString('latin1');
  if (mime === 'image/jpeg') return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (mime === 'image/png') return h(0, 8) === '\x89PNG\r\n\x1a\n';
  if (mime === 'image/webp') return h(0, 4) === 'RIFF' && h(8, 4) === 'WEBP';
  if (mime === 'video/mp4' || mime === 'video/quicktime') return h(4, 4) === 'ftyp';
  if (mime === 'video/webm') return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  return false;
}
export function addMedia(db, user, auctionId, m, now) {
  return tx(db, () => {
    need(mediaCount(db, auctionId, m.kind) < MEDIA_LIMITS[m.kind].count, 'LIMIT', 'بلغ العرض أقصى عدد من الملفات.');
    const status = mediaReview(db) && !ROLE.manage.includes(user.role) ? 'pending' : 'approved';
    const r = run(db, 'INSERT INTO media (auction_id,kind,mime,size,file,uploaded_by,created_at,status) VALUES (?,?,?,?,?,?,?,?)', auctionId, m.kind, m.mime, m.size, m.file, user.id, now, status);
    audit(db, user, 'media.add', 'auction', auctionId, { kind: m.kind, size: m.size }, now);
    return one(db, 'SELECT id, kind, mime, size, file, status FROM media WHERE id=?', Number(r.lastInsertRowid));
  });
}
export function listMedia(db, user, auctionId) {
  const a = getAuction(db, auctionId);
  if (a.status === 'pending' || a.status === 'cancelled') need(user && (a.seller_id === user.id || ROLE.staff.includes(user.role) || isAssessorOf(db, user, a)), 'NOT_FOUND', 'المزاد غير موجود', 404); // غير المعتمد لا يُعرض للعموم
  const inside = !!user && (a.seller_id === user.id || ROLE.staff.includes(user.role) || isAssessorOf(db, user, a)); // غير المعتمد يراه صاحبه والموظفون فقط
  return all(db, "SELECT id, kind, mime, size, status, '/media/' || file AS url FROM media WHERE auction_id=? ORDER BY (kind='video'), id", auctionId).filter((m) => inside || m.status === 'approved');
}
export const mediaByFile = (db, file) => one(db, 'SELECT m.mime, m.file, m.status, a.seller_id FROM media m JOIN auctions a ON a.id=m.auction_id WHERE m.file=?', file);
export function removeMedia(db, user, id, now) {
  requireUser(user);
  const m = one(db, 'SELECT * FROM media WHERE id=?', id) ?? fail('NOT_FOUND', 'الملف غير موجود', 404);
  mediaGuard(db, user, getAuction(db, m.auction_id));
  run(db, 'DELETE FROM media WHERE id=?', id);
  audit(db, user, 'media.remove', 'auction', m.auction_id, { kind: m.kind }, now);
  return { file: m.file };
}

// ───────── البيع المستعجل: يُبلَّغ به أقرب المشترين في المنطقة ─────────
// المواشي تذهب للجزارين، وغيرها لتجار صنفها. القرب بالمنطقة المسجلة لا بالمسافة: القرية، ثم قرى المركز نفسه، ثم المحافظة
const URGENT_TARGETS = { livestock: ['butcher'], feed: ['feed_trader'], grain: ['grain_trader'], oil: ['buyer'] }; // زيت الزيتون: يُبلَّغ المشترون
export const TIER = { 1: 'في القرية نفسها', 2: 'في منطقة المركز نفسه', 3: 'في المحافظة نفسها', 4: 'خارج المنطقة أو لم يحدد منطقته' };
export function setMyLocation(db, user, d, now) {
  requireUser(user);
  const gov = d.governorate ? String(d.governorate) : null;
  need(gov == null || GOVERNORATES.includes(gov), 'INVALID', 'اختر المحافظة من القائمة.');
  const v = d.village_id == null ? null : one(db, 'SELECT id, center_id FROM transport_villages WHERE id=? AND active=1', d.village_id) ?? fail('INVALID', 'اختر القرية من القائمة.');
  run(db, 'UPDATE users SET governorate=?, village_id=? WHERE id=?', v ? centerGov(db, v.center_id) ?? gov : gov, v?.id ?? null, user.id);
  audit(db, user, 'user.location', 'user', user.id, null, now);
  return one(db, 'SELECT governorate, village_id FROM users WHERE id=?', user.id);
}
function rankNearby(db, a) {
  const types = URGENT_TARGETS[a.category] ?? ['butcher'];
  const seller = one(db, 'SELECT village_id, governorate FROM users WHERE id=?', a.seller_id);
  const village = a.origin_village_id ?? seller?.village_id ?? null, gov = centerGov(db, a.center_id) ?? seller?.governorate ?? null;
  return all(db, `SELECT u.id, u.name, u.phone, u.account_type, u.governorate, u.village_id, v.name village, v.center_id vcenter, v.distance_km
      FROM users u LEFT JOIN transport_villages v ON v.id=u.village_id
      WHERE u.role='user' AND u.deleted_at IS NULL AND u.id<>? AND u.account_type IN (${types.map(() => '?').join(',')})`, a.seller_id, ...types)
    .map((u) => ({ ...u, tier: village && u.village_id === village ? 1 : a.center_id && u.vcenter === a.center_id ? 2 : gov && u.governorate === gov ? 3 : 4 }))
    .sort((x, y) => x.tier - y.tier || x.id - y.id);
}
function notifyUrgent(db, a, now) {
  const ranked = rankNearby(db, a), near = ranked.filter((u) => u.tier <= 3), to = near.length ? near : ranked; // لا أحد في المنطقة: يُبلَّغ الجميع حتى لا يضيع الطلب
  const place = [a.location, a.center_id && one(db, 'SELECT name FROM feed_centers WHERE id=?', a.center_id)?.name].filter(Boolean).join('، ');
  for (const u of to) {
    if (one(db, 'SELECT 1 FROM urgent_alerts WHERE auction_id=? AND user_id=?', a.id, u.id)) continue;
    run(db, 'INSERT INTO urgent_alerts (auction_id,user_id,tier,created_at) VALUES (?,?,?,?)', a.id, u.id, u.tier, now);
    notify(db, u.id, u.tier <= 3 ? 'بيع مستعجل قريب منك' : 'بيع مستعجل', `${a.title}${place ? `، ${place}` : ''}`, `#/auctions/${a.id}`, now);
  }
  return to.length;
}
// قائمة الأقربين لصاحب العرض وللموظفين. رقم الجوال للمدير ومسؤول التشغيل فقط
export function nearbyBuyers(db, user, auctionId) {
  requireUser(user);
  const a = getAuction(db, auctionId), manage = ROLE.manage.includes(user.role);
  need(a.seller_id === user.id || ROLE.staff.includes(user.role), 'FORBIDDEN', 'لصاحب العرض والإدارة.', 403);
  const told = new Map(all(db, 'SELECT user_id, opened_at FROM urgent_alerts WHERE auction_id=?', auctionId).map((r) => [r.user_id, r.opened_at]));
  return rankNearby(db, a).slice(0, 30).map((u) => ({ id: u.id, name: u.name, account_type: u.account_type, village: u.village, governorate: u.governorate, tier: u.tier, tier_label: TIER[u.tier], notified: told.has(u.id), opened: !!told.get(u.id), phone: manage ? u.phone : undefined }));
}

// من أُبلغ ببيع مستعجل ثم فتح العرض: يُسجَّل أول فتح، فيعرف البائع والإدارة من اهتم
export function markUrgentOpened(db, user, auctionId, now) {
  if (user) run(db, 'UPDATE urgent_alerts SET opened_at=? WHERE auction_id=? AND user_id=? AND opened_at IS NULL', now, auctionId, user.id);
}
// صفحة «بيع مستعجل قريب منك»: العروض المستعجلة المفتوحة مرتبة بقربها من منطقة المتصفح
export function urgentNearMe(db, user) {
  requireUser(user);
  const me = one(db, 'SELECT u.village_id, u.governorate, v.center_id vcenter FROM users u LEFT JOIN transport_villages v ON v.id=u.village_id WHERE u.id=?', user.id);
  return all(db, "SELECT id FROM auctions WHERE urgent=1 AND status='open' AND seller_id<>? ORDER BY created_at DESC", user.id).map((r) => {
    const a = viewAuction(db, r.id, user), sv = a.origin_village_id ?? one(db, 'SELECT village_id FROM users WHERE id=?', a.seller_id)?.village_id ?? null, gov = centerGov(db, a.center_id);
    const tier = sv && me.village_id === sv ? 1 : a.center_id && me.vcenter === a.center_id ? 2 : gov && me.governorate === gov ? 3 : 4;
    return { ...a, bids: undefined, orders: undefined, order: undefined, tier, tier_label: TIER[tier], governorate: gov };
  }).sort((x, y) => x.tier - y.tier || y.created_at - x.created_at);
}

// مراجعة الصور والفيديو قبل ظهورها للعموم: يفعّلها المدير أو يوقفها
export const mediaReview = (db) => (one(db, "SELECT value FROM settings WHERE key='media_review'")?.value ?? '1') === '1';
export function setMediaReview(db, actor, on, now) {
  requireUser(actor); need(actor.role === 'admin', 'FORBIDDEN', 'يغيّرها المدير فقط.', 403);
  run(db, "INSERT INTO settings (key,value) VALUES ('media_review', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", on ? '1' : '0');
  audit(db, actor, 'media.review.set', 'settings', null, { on: !!on }, now);
  return { review: !!on };
}
export function approveMedia(db, actor, id, now) {
  requireRole(actor, 'manage');
  const m = one(db, 'SELECT * FROM media WHERE id=?', id) ?? fail('NOT_FOUND', 'الملف غير موجود', 404);
  run(db, "UPDATE media SET status='approved' WHERE id=?", id);
  audit(db, actor, 'media.approve', 'auction', m.auction_id, { kind: m.kind }, now);
  return { ok: true };
}
export function pendingMedia(db, actor) {
  requireRole(actor, 'manage');
  return all(db, "SELECT m.id, m.kind, m.auction_id, a.title, u.name uploader, m.created_at, '/media/' || m.file AS url FROM media m JOIN auctions a ON a.id=m.auction_id JOIN users u ON u.id=m.uploaded_by WHERE m.status='pending' ORDER BY m.id");
}
// تقييم البائع بعد التسليم: من المشتري، مرة واحدة لكل أمر
export const sellerRating = (db, sellerId) => { const r = one(db, 'SELECT COUNT(*) n, AVG(stars) a FROM ratings WHERE seller_id=?', sellerId); return { count: r.n, avg: r.n ? Math.round(r.a * 10) / 10 : null }; };
export function rateOrder(db, user, orderId, d, now) {
  requireUser(user);
  const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId) ?? fail('NOT_FOUND', 'الأمر غير موجود', 404);
  need(o.buyer_id === user.id, 'FORBIDDEN', 'التقييم لمشتري هذا الأمر.', 403);
  need(o.status === 'delivered', 'BAD_STATE', 'تقيّم البائع بعد أن تستلم البضاعة.');
  need(isInt(d.stars) && d.stars >= 1 && d.stars <= 5, 'INVALID', 'اختر من نجمة إلى خمس.');
  need(!one(db, 'SELECT 1 FROM ratings WHERE order_id=?', orderId), 'DUPLICATE', 'قيّمت هذا الأمر من قبل.', 409);
  const comment = String(d.comment ?? '').trim().slice(0, 300) || null;
  run(db, 'INSERT INTO ratings (order_id,seller_id,buyer_id,stars,comment,created_at) VALUES (?,?,?,?,?,?)', orderId, o.seller_id, user.id, d.stars, comment, now);
  audit(db, user, 'order.rate', 'order', orderId, { stars: d.stars }, now);
  return sellerRating(db, o.seller_id);
}
export const sellerReviews = (db, sellerId) => all(db, 'SELECT stars, comment, created_at FROM ratings WHERE seller_id=? AND comment IS NOT NULL ORDER BY created_at DESC LIMIT 10', sellerId);

// ───────── حسابي: عروضي، بياناتي، وملخص نشاطي ─────────
export function myListings(db, user) {
  requireUser(user);
  return all(db, "SELECT id FROM auctions WHERE seller_id=? AND opportunity_id IS NULL ORDER BY (status='open') DESC, (status='pending') DESC, id DESC LIMIT 100", user.id).map((r) => {
    const a = viewAuction(db, r.id, user), o = one(db, "SELECT COUNT(*) n, SUM(status='awaiting_weight') w, SUM(status IN ('awaiting_payment','paid')) p, SUM(status='delivered') dl FROM orders WHERE auction_id=? AND status<>'void'", r.id);
    return { ...a, bids: undefined, orders: undefined, order: undefined, orders_count: o.n, awaiting_weight: o.w ?? 0, in_progress: o.p ?? 0, delivered: o.dl ?? 0 };
  });
}
export function updateProfile(db, user, d, now) {
  requireUser(user);
  const name = String(d.name ?? '').trim().replace(/\s+/g, ' ');
  need(name.length >= 3 && name.length <= 60, 'INVALID', 'اكتب اسمك الكامل.');
  if (user.role === 'user') {
    need(Object.hasOwn(ACCOUNT_TYPES, d.account_type), 'INVALID', 'اختر نوع الحساب.');
    run(db, 'UPDATE users SET name=?, account_type=?, kind=? WHERE id=?', name, d.account_type, ACCOUNT_TYPES[d.account_type], user.id);
  } else run(db, 'UPDATE users SET name=? WHERE id=?', name, user.id); // نوع حساب الموظف ودوره من مركز الإدارة
  audit(db, user, 'user.profile', 'user', user.id, { account_type: d.account_type ?? null }, now);
  return one(db, 'SELECT id, name, account_type, kind FROM users WHERE id=?', user.id);
}
export function meSummary(db, user) {
  requireUser(user);
  const n = (sql, ...p) => one(db, sql, ...p).n;
  return {
    requests: n("SELECT COUNT(*) n FROM requests WHERE user_id=? AND status='open'", user.id),
    holdings: n("SELECT COUNT(*) n FROM reservations WHERE user_id=? AND status='confirmed'", user.id),
    to_pay: n("SELECT COUNT(*) n FROM orders WHERE buyer_id=? AND status='awaiting_payment'", user.id),
    listings: n("SELECT COUNT(*) n FROM auctions WHERE seller_id=? AND opportunity_id IS NULL AND status IN ('pending','open')", user.id),
    reservations: n("SELECT COUNT(*) n FROM feed_orders WHERE user_id=? AND status='reserved'", user.id),
  };
}

// ───────── صفحة السداد ─────────
// ما يراه المشتري قبل الدفع: السلعة، الإجمالي، التوصيل، المطلوب، ورصيده
export function orderForPay(db, user, orderId) {
  requireUser(user);
  const o = one(db, `SELECT o.*, a.title, a.unit, a.price_basis, a.category, s.name seller_name, b.name buyer_name,
      (SELECT name FROM feed_centers WHERE id=COALESCE(o.dest_center_id, a.center_id)) center_name, (SELECT name FROM transport_villages WHERE id=o.dest_village_id) dest_village
    FROM orders o JOIN auctions a ON a.id=o.auction_id JOIN users s ON s.id=o.seller_id JOIN users b ON b.id=o.buyer_id WHERE o.id=?`, orderId);
  need(o && (o.buyer_id === user.id || ROLE.money.includes(user.role)), 'NOT_FOUND', 'أمر التسوية غير موجود', 404);
  const due = o.status === 'awaiting_weight' ? null : o.total + o.transport_buyer;
  return { id: o.id, auction_id: o.auction_id, title: o.title, unit: o.unit, price_basis: o.price_basis, quantity_milli: o.quantity_milli, weight_milli: o.weight_milli, currency: o.currency, status: o.status,
    total: o.status === 'awaiting_weight' ? null : o.total, transport_buyer: o.transport_buyer, due, seller_name: o.seller_name, buyer_name: o.buyer_name, center_name: o.center_name, dest_village: o.dest_village,
    balance: balance(db, o.buyer_id, o.currency), mine: o.buyer_id === user.id };
}
// الدفع نقدًا في مركز التجميع: المحاسب يستلم المبلغ ويسجّله، فيُقيَّد للمشتري ثم يُسدَّد الأمر في عملية واحدة
export function payOrderCash(db, actor, orderId, now) {
  requireRole(actor, 'money');
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM orders WHERE id=?', orderId) ?? fail('NOT_FOUND', 'أمر التسوية غير موجود', 404);
    need(o.status === 'awaiting_payment', 'BAD_STATE', o.status === 'awaiting_weight' ? 'الإجمالي يُحسب بعد تسجيل الوزن.' : 'الأمر ليس بانتظار السداد.');
    const due = o.total + o.transport_buyer;
    move(db, { userId: o.buyer_id, currency: o.currency, amount: due, kind: 'cash_in', refType: 'order', refId: o.id, idem: `order:${o.id}:cash`, now });
    const out = payOrderIn(db, one(db, 'SELECT * FROM users WHERE id=?', o.buyer_id), orderId, now);
    audit(db, actor, 'order.cash', 'order', o.id, { amount: due }, now);
    notify(db, o.buyer_id, 'سُجّل دفعك النقدي', `أمر التسليم رقم ${o.id}`, '#/mine', now);
    notify(db, o.seller_id, 'دفع المشتري ثمن بضاعتك', `أمر التسليم رقم ${o.id}. أحضرها إلى المركز إن لم تكن فيه.`, '#/account/listings', now);
    return { ...out, cash: due };
  });
}


// ───────── سوق الحصص بين المشاركين: يبيع المشارك حصته قبل بيع الأصل، بسعره، لمن يريد ─────────
export const TRADABLE = ['funded', 'asset_purchased', 'holding', 'listed'];
export const shareTradeFee = (db) => Number(one(db, "SELECT value FROM settings WHERE key='share_trade_fee_bps'")?.value ?? 100); // 1% على البائع افتراضيًا
const ownedShares = (db, userId, oppId) => one(db, "SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed'", oppId, userId).n;
const listedShares = (db, userId, oppId) => one(db, "SELECT COALESCE(SUM(remaining),0) n FROM share_listings WHERE opportunity_id=? AND seller_id=? AND status='open'", oppId, userId).n;

export function listShares(db, user, oppId, d, now) {
  requireUser(user);
  need(isInt(d.shares) && d.shares > 0 && isInt(d.price) && d.price > 0, 'INVALID', 'اكتب عدد الحصص وسعر الحصة');
  return tx(db, () => {
    const o = getOpp(db, oppId);
    need(TRADABLE.includes(o.status), 'BAD_STATE', 'بيع الحصص متاح بعد اكتمال التمويل وقبل بيع الأصل');
    need(d.shares <= ownedShares(db, user.id, oppId) - listedShares(db, user.id, oppId), 'INVALID', 'لا تملك هذا العدد من الحصص غير المعروضة');
    const id = Number(run(db, 'INSERT INTO share_listings (opportunity_id,seller_id,shares,remaining,price,created_at) VALUES (?,?,?,?,?,?)', oppId, user.id, d.shares, d.shares, d.price, now).lastInsertRowid);
    audit(db, user, 'share.list', 'share_listing', id, { shares: d.shares, price: d.price }, now);
    // إشعار فوري لمن يتابع الفرصة ولمن يملك فيها حصصًا، ما عدا البائع
    const to = all(db, `SELECT user_id FROM opp_watch WHERE opportunity_id=? UNION SELECT user_id FROM reservations WHERE opportunity_id=? AND status='confirmed'`, oppId, oppId)
      .map((r) => r.user_id).filter((u) => u !== user.id);
    const body = `${d.shares} حصة بسعر ${moneyText(db, d.price, o.currency)} للحصة (سعر الاشتراك كان ${moneyText(db, o.share_price, o.currency)}). اشترِ من تبويب «اشترِ من مشارك».`;
    for (const u of to) notify(db, u, `عرض حصص جديد: ${o.title}`, body, `#/opps/${oppId}`, now);
    return { id, notified: to.length };
  });
}
export function cancelListing(db, user, id, now) {
  requireUser(user);
  const l = one(db, 'SELECT * FROM share_listings WHERE id=?', id);
  need(l && (l.seller_id === user.id || ROLE.manage.includes(user.role)), 'NOT_FOUND', 'العرض غير موجود', 404);
  need(l.status === 'open', 'BAD_STATE', 'العرض ليس مفتوحًا');
  run(db, "UPDATE share_listings SET status='cancelled' WHERE id=?", id);
  audit(db, user, 'share.unlist', 'share_listing', id, null, now);
  return { ok: true };
}
export function shareListings(db, viewer, oppId) {
  return all(db, "SELECT id, seller_id, remaining, price, created_at FROM share_listings WHERE opportunity_id=? AND status='open' ORDER BY price, id", oppId)
    .map((l, i) => ({ id: l.id, shares: l.remaining, price: l.price, created_at: l.created_at, mine: viewer?.id === l.seller_id, seller: `مشارك ${i + 1}` }));
}
export function buyListing(db, user, listingId, shares, idem, now) {
  requireUser(user);
  need(isInt(shares) && shares > 0, 'INVALID', 'عدد الحصص غير صحيح');
  need(typeof idem === 'string' && idem.length >= 8, 'INVALID', 'مفتاح الطلب مفقود');
  return tx(db, () => {
    const dup = one(db, 'SELECT * FROM share_trades WHERE buyer_id=? AND idem_key=?', user.id, idem);
    if (dup) return { trade: dup, duplicate: true };
    const l = one(db, 'SELECT * FROM share_listings WHERE id=?', listingId);
    need(l && l.status === 'open', 'SOLD_OUT', 'هذا العرض لم يعد متاحًا');
    need(l.seller_id !== user.id, 'FORBIDDEN', 'لا تشترِ من عرضك', 403);
    need(shares <= l.remaining, 'SOLD_OUT', `المتاح في هذا العرض ${l.remaining} حصة`);
    const o = getOpp(db, l.opportunity_id);
    need(TRADABLE.includes(o.status), 'BAD_STATE', 'انتهى تداول حصص هذه الفرصة');
    if (ownedShares(db, l.seller_id, o.id) < shares) { run(db, "UPDATE share_listings SET status='cancelled' WHERE id=?", l.id); fail('SOLD_OUT', 'البائع لم يعد يملك هذه الحصص'); }
    const cost = shares * l.price, fee = Math.round((cost * shareTradeFee(db)) / 10000);
    const tid = Number(run(db, 'INSERT INTO share_trades (listing_id,opportunity_id,seller_id,buyer_id,shares,price,fee,idem_key,created_at) VALUES (?,?,?,?,?,?,?,?,?)', l.id, o.id, l.seller_id, user.id, shares, l.price, fee, idem, now).lastInsertRowid);
    move(db, { userId: user.id, currency: o.currency, amount: -cost, kind: 'share_trade', refType: 'share_trade', refId: tid, idem: `trade:${tid}:buy`, now });
    move(db, { userId: l.seller_id, currency: o.currency, amount: cost - fee, kind: 'share_trade', refType: 'share_trade', refId: tid, idem: `trade:${tid}:sell`, now });
    if (fee) move(db, { userId: REVENUE_ID, currency: o.currency, amount: fee, kind: 'share_trade_fee', refType: 'share_trade', refId: tid, idem: `trade:${tid}:fee`, now });
    // نقل الملكية: من أحدث حصص البائع، مع حفظ ما بِيع في سجل منفصل
    let left = shares, basis = 0;
    for (const r of all(db, "SELECT * FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed' ORDER BY id DESC", o.id, l.seller_id)) {
      if (!left) break;
      const k = Math.min(left, r.shares), uc = r.unit_cost ?? o.share_price;
      basis += k * uc; left -= k;
      if (k === r.shares) run(db, "UPDATE reservations SET status='sold' WHERE id=?", r.id);
      else {
        run(db, 'UPDATE reservations SET shares=shares-? WHERE id=?', k, r.id);
        run(db, "INSERT INTO reservations (opportunity_id,user_id,shares,status,expires_at,idem_key,created_at,unit_cost) VALUES (?,?,?, 'sold', ?,?,?,?)", o.id, l.seller_id, k, now, `sold:${tid}:${r.id}`, now, uc);
      }
    }
    run(db, "INSERT INTO reservations (opportunity_id,user_id,shares,status,expires_at,idem_key,created_at,unit_cost) VALUES (?,?,?, 'confirmed', ?,?,?,?)", o.id, user.id, shares, now, `trade:${tid}`, now, l.price);
    run(db, `UPDATE share_listings SET remaining=remaining-?, status=CASE WHEN remaining-?=0 THEN 'filled' ELSE status END WHERE id=?`, shares, shares, l.id);
    shareReceipt(db, user.id, o, 'buy', tid, [{ label: `ثمن ${shares} حصة × ${(l.price / 100).toLocaleString('en-US')} $ من مشارك`, amount: cost }, { label: 'رسوم المنصة على المشتري', amount: 0 }], cost, now);
    shareReceipt(db, l.seller_id, o, 'sell', tid, [{ label: `ثمن ${shares} حصة × ${(l.price / 100).toLocaleString('en-US')} $`, amount: cost }, { label: `رسوم المنصة على البيع ${shareTradeFee(db) / 100}%`, amount: -fee },
      { label: 'تكلفة هذه الحصص عليك', amount: basis, info: true }, { label: cost - fee >= basis ? 'ربحك من البيع' : 'خسارتك من البيع', amount: cost - fee - basis, info: true }], cost - fee, now);
    audit(db, user, 'share.buy', 'share_trade', tid, { listing: l.id, shares, price: l.price, fee }, now);
    return { trade: one(db, 'SELECT * FROM share_trades WHERE id=?', tid), duplicate: false };
  });
}

// ───────── الاستثمار الشهري التلقائي: مبلغ ثابت كل شهر في أقرب فرصة مفتوحة من النوع المختار ─────────
export const PLAN_KINDS = { any: 'أي فرصة', grain: 'الحبوب والأعلاف', sheep: 'المواشي', oil: 'زيت الزيتون' };
const PLAN_ASSET = { grain: ['grain', 'feed'], sheep: ['sheep', 'livestock'], oil: ['oil'] };
const monthKey = (ms) => { const t = new Date(ms + 3 * 3600_000); return [`${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`, t.getUTCDate()]; };
export function createPlan(db, user, d, now) {
  requireUser(user);
  need(isInt(d.amount) && d.amount >= 10_00, 'INVALID', 'أقل مبلغ شهري 10 $');
  need(isInt(d.day) && d.day >= 1 && d.day <= 28, 'INVALID', 'اختر يومًا من 1 إلى 28');
  need(PLAN_KINDS[d.kind || 'any'], 'INVALID', 'نوع غير معروف');
  need(one(db, "SELECT COUNT(*) n FROM invest_plans WHERE user_id=? AND status<>'deleted'", user.id).n < 3, 'INVALID', 'ثلاث خطط على الأكثر');
  const id = Number(run(db, 'INSERT INTO invest_plans (user_id,amount,day,kind,created_at) VALUES (?,?,?,?,?)', user.id, d.amount, d.day, d.kind || 'any', now).lastInsertRowid);
  audit(db, user, 'plan.create', 'invest_plan', id, d, now);
  return { id };
}
export function setPlanStatus(db, user, id, status, now) {
  requireUser(user);
  need(['active', 'paused', 'deleted'].includes(status), 'INVALID', 'حالة غير صحيحة');
  const p = one(db, 'SELECT * FROM invest_plans WHERE id=? AND user_id=?', id, user.id);
  need(p && p.status !== 'deleted', 'NOT_FOUND', 'الخطة غير موجودة', 404);
  run(db, 'UPDATE invest_plans SET status=? WHERE id=?', status, id);
  audit(db, user, 'plan.' + status, 'invest_plan', id, null, now);
  return { ok: true };
}
export const listPlans = (db, user) => (requireUser(user), all(db, "SELECT * FROM invest_plans WHERE user_id=? AND status<>'deleted' ORDER BY id", user.id).map((p) => ({ ...p, kind_name: PLAN_KINDS[p.kind] })));
export function runInvestPlans(db, now) {
  const [month, day] = monthKey(now);
  for (const p of all(db, "SELECT * FROM invest_plans WHERE status='active' AND day<=? AND (last_month IS NULL OR last_month<>?)", day, month)) {
    const user = one(db, 'SELECT * FROM users WHERE id=? AND deleted_at IS NULL', p.user_id);
    const done = (note) => { run(db, 'UPDATE invest_plans SET last_month=?, last_note=? WHERE id=?', month, note, p.id); if (user) notify(db, user.id, 'الاستثمار الشهري', note, '#/mine', now); };
    if (!user) { done('الحساب غير موجود'); continue; }
    try {
      const opps = all(db, `SELECT o.* FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.status='open' AND o.funding_deadline>? ${p.kind === 'any' ? '' : `AND a.kind IN (${PLAN_ASSET[p.kind].map((k) => `'${k}'`).join(',')})`} ORDER BY o.funding_deadline`, now)
        .filter((o) => availableShares(db, o.id, now) > 0 && o.share_price <= p.amount);
      if (!opps.length) { done(`لا فرصة مفتوحة من نوع «${PLAN_KINDS[p.kind]}» بسعر حصة ضمن ${moneyText(db, p.amount)} هذا الشهر. لم يُخصم شيء.`); continue; }
      const o = opps[0], bal = balance(db, user.id, o.currency);
      const n = Math.min(Math.floor(Math.min(p.amount, bal) / o.share_price), availableShares(db, o.id, now));
      if (n < 1) { done(`رصيدك لا يكفي لحصة واحدة في «${o.title}» (${moneyText(db, o.share_price, o.currency)}). اشحن محفظتك.`); continue; }
      const r = reserveShares(db, user, o.id, n, `plan:${p.id}:${month}`, now);
      confirmReservation(db, user, r.id, now);
      done(`اشتُريت ${n} حصة في «${o.title}» بـ ${moneyText(db, n * o.share_price, o.currency)}. الإيصال في الإشعارات.`);
    } catch (e) { done(`تعذّر تنفيذ الخطة هذا الشهر: ${e.message}`); }
  }
}
