// تمويل المزارعين بعقد السَّلَم: يدفع المشاركون ثمن كمية محددة من المحصول مقدمًا، فيزرع بها المزارع،
// ويسلّم المحصول بالمواصفة في موعده ومكانه، ثم يُباع ويوزَّع صافيه. إن نقص المحصول يردّ المزارع ثمن النقص بسعر السلم، والضمان يكفل ذلك.
import { tx } from './db.js';
import * as d from './domain.js';
import { addProof } from './proof.js';
import { addStrategy } from './oppx.js';

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
const isInt = Number.isInteger;
const DAY = 86_400_000;
export const GUARANTEES = { guarantor: 'كفيل ملتزم بالسداد', pledge: 'رهن (أرض أو آلية أو مواشٍ)', insurance: 'تأمين محصول' };
export const CROPS = { 'قمح قاسٍ': 'grain', 'قمح طري': 'grain', 'شعير': 'grain', 'ذرة صفراء': 'grain', 'عدس': 'grain', 'حمص': 'grain', 'قطن': 'other', 'زيتون للعصر': 'oil' };
const parseUses = (u) => { const a = Array.isArray(u) ? u : []; return a.map(([l, v]) => [String(l || '').trim().slice(0, 40), Number(v)]).filter(([l, v]) => l && isInt(v) && v > 0).slice(0, 8); };
const maskPhone = (p) => (p ? `${p.slice(0, 3)}****${p.slice(-3)}` : null);

// ───────── طلب المزارع ─────────
export function requestFinancing(db, user, b, now) {
  d.requireUser(user);
  const village = String(b.village || '').trim(), crop = String(b.crop || '').trim(), area = Number(b.area_dunum), amount = Number(b.amount), yld = b.yield_kg_dunum ? Number(b.yield_kg_dunum) : null;
  need(village && village.length <= 60, 'INVALID', 'اكتب اسم القرية');
  need(CROPS[crop], 'INVALID', 'اختر المحصول');
  need(area > 0 && area <= 10000, 'INVALID', 'المساحة بالدونم غير صحيحة');
  need(yld == null || (isInt(yld) && yld > 0 && yld < 5000), 'INVALID', 'إنتاج الدونم بالكيلو غير صحيح');
  need(isInt(amount) && amount >= 100_00 && amount <= 500_000_00, 'INVALID', 'المبلغ المطلوب بين 100 و500,000 $');
  const uses = parseUses(b.uses);
  need(uses.length, 'INVALID', 'اكتب فيمَ ستصرف التمويل: بذار، سماد، حراثة...');
  need(uses.reduce((t, [, v]) => t + v, 0) === amount, 'INVALID', 'مجموع بنود الصرف يجب أن يساوي المبلغ المطلوب');
  need(one(db, "SELECT COUNT(*) n FROM salam_requests WHERE user_id=? AND status='new'", user.id).n < 3, 'INVALID', 'لديك طلبات قيد المراجعة');
  const id = Number(run(db, 'INSERT INTO salam_requests (user_id,village,crop,area_dunum,yield_kg_dunum,amount,uses,guarantee,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    user.id, village, crop, area, yld, amount, JSON.stringify(uses), String(b.guarantee || '').trim().slice(0, 120) || null, String(b.note || '').trim().slice(0, 500) || null, now).lastInsertRowid);
  d.audit(db, user, 'salam.request', 'salam_request', id, { crop, amount }, now);
  for (const s of all(db, "SELECT id FROM users WHERE role IN ('admin','ops')")) d.notify(db, s.id, 'طلب تمويل موسم', `مزارع من ${village} يطلب تمويل ${crop} على ${area} دونم.`, '#/farm', now);
  return { id };
}
export function listRequests(db, user) {
  d.requireUser(user);
  const staff = ['admin', 'ops'].includes(user.role);
  return all(db, `SELECT r.*, u.name, u.phone FROM salam_requests r JOIN users u ON u.id=r.user_id ${staff ? '' : 'WHERE r.user_id=?'} ORDER BY r.id DESC LIMIT 100`, ...(staff ? [] : [user.id]))
    .map((r) => ({ ...r, uses: JSON.parse(r.uses), phone: staff ? r.phone : undefined }));
}
export function reviewRequest(db, user, id, b, now) {
  d.requireRole(user, 'manage');
  const r = one(db, 'SELECT * FROM salam_requests WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
  need(['approved', 'rejected'].includes(b.status), 'INVALID', 'اختر قبول الطلب أو رفضه');
  need(r.status === 'new' || r.status === 'approved', 'BAD_STATE', 'سبقت مراجعة هذا الطلب');
  const note = String(b.note || '').trim().slice(0, 300);
  need(b.status !== 'rejected' || note, 'INVALID', 'اكتب سبب الرفض ليعرفه المزارع');
  run(db, 'UPDATE salam_requests SET status=?, review_note=?, reviewed_at=? WHERE id=?', b.status, note || null, now, id);
  d.notify(db, r.user_id, b.status === 'approved' ? 'قُبل طلب تمويل موسمك' : 'لم يُقبل طلب تمويل موسمك', b.status === 'approved' ? 'سيتواصل معك فريق المركز لمعاينة الأرض وتوقيع عقد السلم.' : note, '#/farm', now);
  return { ok: true };
}

// ───────── فرصة السلم ─────────
export function createSalam(db, user, b, now) {
  d.requireRole(user, 'manage');
  const crop = String(b.crop || '').trim(), qty = Number(b.qty_tons), unitPrice = Number(b.unit_price), shares = Number(b.shares_total || 50);
  need(CROPS[crop], 'INVALID', 'اختر المحصول');
  need(qty > 0 && qty <= 100000, 'INVALID', 'الكمية بالطن غير صحيحة');
  need(isInt(unitPrice) && unitPrice > 0, 'INVALID', 'سعر السلم للطن غير صحيح');
  const farmer = String(b.farmer_name || '').trim(), grade = String(b.grade || '').trim(), place = String(b.delivery_place || '').trim();
  need(farmer && grade && place, 'INVALID', 'اسم المزارع والمواصفة ومكان التسليم مطلوبة');
  const from = Number(b.delivery_from), to = Number(b.delivery_to);
  need(from > now && to >= from, 'INVALID', 'موعد التسليم يجب أن يكون لاحقًا ومحددًا');
  need(GUARANTEES[b.guarantee_kind], 'INVALID', 'اختر نوع الضمان');
  const uses = parseUses(b.uses), cost = Math.round(qty * unitPrice), est = Number(b.est_expenses ?? Math.round(qty * 8_00));
  need(isInt(shares) && shares >= 5 && shares <= 1000, 'INVALID', 'عدد الحصص غير صحيح');
  const sharePrice = Math.ceil((cost + est) / shares / 100) * 100;
  const code = String(b.asset_code || `SL-${new Date(now).toISOString().slice(2, 4)}${String(new Date(now).getMonth() + 1).padStart(2, '0')}-${String(one(db, 'SELECT COUNT(*)+1 n FROM salam_terms').n).padStart(2, '0')}`);
  const oppId = d.createOpportunity(db, user, { asset_code: code, kind: CROPS[crop], title: b.title || `سَلَم ${crop} — ${qty} طن من ${b.village || farmer}`, asset_title: `${crop} سلم ${code}`, quantity_milli: Math.round(qty * 1000), unit: 'طن',
    location: b.village || null, currency: 'USD', asset_cost: cost, est_expenses: est, est_sale: b.est_sale_unit ? Math.round(qty * Number(b.est_sale_unit)) : null, shares_total: shares, share_price: sharePrice, fee_bps: Number(b.fee_bps ?? 100),
    description: b.description || `تمويل موسم ${crop} للمزارع ${farmer}${b.village ? ` في ${b.village}` : ''}. يدفع المشاركون ثمن ${qty} طن مقدمًا، ويسلّمها المزارع عند الحصاد.`,
    manager: 'مركز تشغيل البيزار', sale_method: 'يُسلَّم المحصول في المركز ويُوزن ويُفحص، ثم يُباع بالمزاد في سوق المنصة',
    distribution_rule: `يوزَّع صافي البيع بعد المصاريف الفعلية ورسوم المنصة ${Number(b.fee_bps ?? 100) / 100}٪ بنسبة عدد الحصص.`,
    if_not_funded: 'إذا لم يكتمل التمويل قبل الموعد تُعاد المبالغ كاملة، ولا يُوقَّع العقد.', funding_deadline: Number(b.funding_deadline) || now + 14 * DAY,
    ...(b.bulletin_item_id ? { bulletin_item_id: Number(b.bulletin_item_id), value_units_milli: Math.round(qty * 1000) } : {}) }, now);
  run(db, `INSERT INTO salam_terms (opportunity_id,farmer_name,farmer_user_id,village,area_dunum,yield_kg_dunum,crop,grade,unit_price,delivery_from,delivery_to,delivery_place,uses,guarantee_kind,guarantee_note,request_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    oppId, farmer, b.farmer_user_id ?? null, b.village || null, b.area_dunum ?? null, b.yield_kg_dunum ?? null, crop, grade, unitPrice, from, to, place, JSON.stringify(uses), b.guarantee_kind, String(b.guarantee_note || '').trim() || null, b.request_id ?? null);
  if (b.request_id) run(db, "UPDATE salam_requests SET status='funded', opportunity_id=? WHERE id=?", oppId, b.request_id);
  if (b.est_sale_unit) addStrategy(db, user, oppId, { label: 'البيع بالمزاد بعد الحصاد', description: `تقدير سعر ${crop} عند الحصاد ${(Number(b.est_sale_unit) / 100).toLocaleString('en-US')} $ للطن، مقابل سعر السلم ${(unitPrice / 100).toLocaleString('en-US')} $.`,
    est_sale: Math.round(qty * Number(b.est_sale_unit)), est_expenses: est, hold_days: Math.max(1, Math.round((to - now) / DAY)), is_default: true });
  if (b.publish) d.publishOpportunity(db, user, oppId, now);
  return { id: oppId };
}
const terms = (db, oppId) => one(db, 'SELECT * FROM salam_terms WHERE opportunity_id=?', oppId);
const opp = (db, id) => one(db, 'SELECT * FROM opportunities WHERE id=?', id) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);

// دفع ثمن السلم للمزارع بعد اكتمال التمويل
export function paySalam(db, user, oppId, now) {
  const t = terms(db, oppId) ?? fail('NOT_FOUND', 'ليست فرصة سلم', 404);
  d.purchaseAsset(db, user, oppId, { inspection: `عقد سلم مع ${t.farmer_name}: ${t.grade}` }, now);
  run(db, 'UPDATE salam_terms SET paid_at=? WHERE opportunity_id=?', now, oppId);
  d.event(db, oppId, 'asset_purchased', `دُفع ثمن السلم للمزارع ${t.farmer_name}، والتسليم بين ${new Date(t.delivery_from).toISOString().slice(0, 10)} و${new Date(t.delivery_to).toISOString().slice(0, 10)}`, now);
  if (t.farmer_user_id) d.notify(db, t.farmer_user_id, 'وصلك ثمن السلم', `استلمت ثمن ${t.crop}. موعد التسليم في ${t.delivery_place}.`, '#/farm', now);
  return { ok: true };
}
// تسليم المحصول في المركز: وزن قائم وفارغ وملاحظة الفحص، ويُحسب النقص إن وُجد
export function deliverSalam(db, user, oppId, b, now) {
  d.requireRole(user, 'weigh');
  const t = terms(db, oppId) ?? fail('NOT_FOUND', 'ليست فرصة سلم', 404), o = opp(db, oppId);
  need(['asset_purchased', 'holding'].includes(o.status), 'BAD_STATE', 'التسليم بعد دفع ثمن السلم وقبل البيع');
  const gross = Number(b.gross_kg), tare = Number(b.tare_kg), note = String(b.grade_note || '').trim();
  need(isInt(gross) && isInt(tare) && gross > tare && tare >= 0, 'INVALID', 'الوزن القائم يجب أن يزيد على الفارغ');
  need(note && note.length <= 200, 'INVALID', 'اكتب نتيجة فحص المواصفة: الرطوبة والشوائب...');
  const contracted = one(db, 'SELECT quantity_milli q FROM assets WHERE id=?', o.asset_id).q, add = gross - tare; // الكمية بالطن × 1000 = بالكيلو
  const delivered = Math.min(contracted, t.delivered_milli + Math.round(add)), short = contracted - delivered;
  const r = tx(db, () => {
    run(db, 'UPDATE salam_terms SET delivered_milli=?, delivered_at=?, grade_note=?, shortfall_milli=? WHERE opportunity_id=?', delivered, now, note, short, oppId);
    run(db, 'UPDATE assets SET weight_gross_kg=COALESCE(weight_gross_kg,0)+?, weight_tare_kg=COALESCE(weight_tare_kg,0)+?, weight_net_kg=COALESCE(weight_net_kg,0)+? WHERE id=?', gross, tare, gross - tare, o.asset_id);
    if (o.status === 'asset_purchased') { run(db, "UPDATE opportunities SET status='holding' WHERE id=?", oppId); run(db, "UPDATE assets SET status='holding' WHERE id=?", o.asset_id); }
    const msg = short > 0 ? `سُلّم ${(delivered / 1000).toLocaleString('en-US')} من ${(contracted / 1000).toLocaleString('en-US')} طن. النقص ${(short / 1000).toLocaleString('en-US')} طن يردّ المزارع ثمنه بسعر السلم.` : `سُلّم المحصول كاملًا: ${(delivered / 1000).toLocaleString('en-US')} طن.`;
    d.event(db, oppId, 'holding', `${msg} الفحص: ${note}`, now);
    for (const h of all(db, "SELECT user_id FROM reservations WHERE opportunity_id=? AND status='confirmed' GROUP BY user_id", oppId)) d.notify(db, h.user_id, `تسليم محصول ${t.crop}`, msg, `#/opps/${oppId}`, now);
    d.audit(db, user, 'salam.deliver', 'opportunity', oppId, { gross, tare, delivered, short }, now);
  });
  const p = addProof(db, user, oppId, { kind: 'weigh', title: 'وزن تسليم محصول السلم', note: `قائم ${gross} كغ، فارغ ${tare} كغ. ${note}`, weight_kg: gross - tare }, now); // تُرفق صورة وصل الميزان من «إثبات الأصل»
  return { ...salamInfo(db, oppId), proof_id: p.id };
}
// ردّ المزارع ثمن النقص (أو الكفيل عنه): يدخل حساب الفرصة
export function settleShortfall(db, user, oppId, b, now) {
  d.requireRole(user, 'money');
  const t = terms(db, oppId) ?? fail('NOT_FOUND', 'ليست فرصة سلم', 404), o = opp(db, oppId);
  const amount = Number(b.amount), idem = String(b.idem || '');
  need(isInt(amount) && amount > 0, 'INVALID', 'المبلغ غير صحيح'); need(idem.length >= 4, 'INVALID', 'مفتاح الطلب مفقود');
  if (one(db, 'SELECT id FROM salam_settle WHERE opportunity_id=? AND idem_key=?', oppId, idem)) return { duplicate: true };
  const due = Math.round((t.shortfall_milli / 1000) * t.unit_price), paid = one(db, 'SELECT COALESCE(SUM(amount),0) n FROM salam_settle WHERE opportunity_id=?', oppId).n;
  need(t.shortfall_milli > 0 && paid + amount <= due, 'INVALID', `المستحق عن النقص ${(due / 100).toLocaleString('en-US')} $، رُدّ منه ${(paid / 100).toLocaleString('en-US')} $`);
  return tx(db, () => {
    run(db, 'INSERT INTO salam_settle (opportunity_id,label,amount,idem_key,created_at) VALUES (?,?,?,?,?)', oppId, `ردّ ثمن نقص المحصول (${b.by === 'guarantor' ? 'من الكفيل' : 'من المزارع'})`, amount, idem, now);
    d.creditEscrow(db, o.currency, amount, oppId, `salam:${oppId}:${idem}`, now);
    d.event(db, oppId, o.status, `رُدّ ${(amount / 100).toLocaleString('en-US')} $ عن نقص المحصول`, now);
    d.audit(db, user, 'salam.settle', 'opportunity', oppId, { amount }, now);
    return { ok: true };
  });
}
export function salamInfo(db, oppId) {
  const t = terms(db, oppId);
  if (!t) return null;
  const q = one(db, 'SELECT a.quantity_milli q FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.id=?', oppId).q;
  const paid = one(db, 'SELECT COALESCE(SUM(amount),0) n FROM salam_settle WHERE opportunity_id=?', oppId).n;
  return { farmer_name: t.farmer_name, village: t.village, area_dunum: t.area_dunum, yield_kg_dunum: t.yield_kg_dunum, crop: t.crop, grade: t.grade, unit_price: t.unit_price,
    delivery_from: t.delivery_from, delivery_to: t.delivery_to, delivery_place: t.delivery_place, uses: JSON.parse(t.uses), guarantee_kind: t.guarantee_kind, guarantee_name: GUARANTEES[t.guarantee_kind], guarantee_note: t.guarantee_note,
    paid_at: t.paid_at, contracted_milli: q, delivered_milli: t.delivered_milli, delivered_at: t.delivered_at, grade_note: t.grade_note, shortfall_milli: t.shortfall_milli,
    refund_due: Math.round((t.shortfall_milli / 1000) * t.unit_price), refund_paid: paid, expected_tons: t.area_dunum && t.yield_kg_dunum ? Math.round((t.area_dunum * t.yield_kg_dunum) / 100) / 10 : null };
}
export const isSalam = (db, oppId) => !!one(db, 'SELECT 1 FROM salam_terms WHERE opportunity_id=?', oppId);
