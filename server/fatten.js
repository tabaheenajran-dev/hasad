// أرقام التسمين لفرص المواشي، وقاعدة النفوق المعلنة قبل الاشتراك.
// المقاييس من أوزان «إثبات الأصل» وسجل العلف: الزيادة اليومية للرأس، معامل التحويل الغذائي، تكلفة الكيلو المكتسب، ونسبة النفوق.
import { tx } from './db.js';
import * as d from './domain.js';

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
const isInt = Number.isInteger;
const DAY = 86_400_000;
export const COVERS = { operator: 'يعوّضه المشغّل', insurance: 'يعوّضه التأمين', participants: 'يتحمله المشاركون من الصافي' };
const opp = (db, id) => one(db, 'SELECT o.*, a.kind asset_kind, a.quantity_milli, a.unit FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.id=?', id) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);
const isLive = (o) => ['sheep', 'livestock'].includes(o.asset_kind);
const DEFAULTS = { target_adg_g: null, target_fcr_x100: null, allow_mort_bps: 200, excess_cover: 'operator', insurer: null, policy_no: null };
export const settingsOf = (db, oppId) => one(db, 'SELECT * FROM opp_fatten WHERE opportunity_id=?', oppId) ?? { opportunity_id: oppId, ...DEFAULTS };

export function setFatten(db, user, oppId, b, now) {
  d.requireRole(user, 'manage');
  const o = opp(db, oppId); need(isLive(o), 'INVALID', 'أرقام التسمين لفرص المواشي فقط');
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const adg = num(b.target_adg_g), fcr = num(b.target_fcr), allow = num(b.allow_mort_pct), cover = String(b.excess_cover || 'operator');
  need(adg == null || (isInt(adg) && adg > 0 && adg < 2000), 'INVALID', 'الزيادة اليومية المستهدفة بالغرام غير صحيحة');
  need(fcr == null || (fcr > 1 && fcr < 30), 'INVALID', 'معامل التحويل المستهدف غير صحيح');
  need(allow != null && allow >= 0 && allow <= 20, 'INVALID', 'نسبة النفوق المقبولة بين 0 و20%');
  need(COVERS[cover], 'INVALID', 'اختر من يتحمل النفوق الزائد');
  need(cover !== 'insurance' || String(b.insurer || '').trim(), 'INVALID', 'اكتب اسم شركة التأمين');
  // القاعدة تُعلن قبل الاشتراك: بعد اكتمال التمويل لا تُغيَّر لغير صالح المشاركين
  const cur = settingsOf(db, oppId), locked = !['draft', 'open'].includes(o.status);
  need(!locked || (Math.round(allow * 100) <= cur.allow_mort_bps && (cover === cur.excess_cover || cur.excess_cover === 'participants')), 'LOCKED', 'قاعدة النفوق أُعلنت للمشاركين ولا تُغيَّر بعد اكتمال التمويل إلا لصالحهم', 409);
  run(db, `INSERT INTO opp_fatten (opportunity_id,target_adg_g,target_fcr_x100,allow_mort_bps,excess_cover,insurer,policy_no,updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(opportunity_id) DO UPDATE SET target_adg_g=excluded.target_adg_g, target_fcr_x100=excluded.target_fcr_x100, allow_mort_bps=excluded.allow_mort_bps, excess_cover=excluded.excess_cover, insurer=excluded.insurer, policy_no=excluded.policy_no, updated_at=excluded.updated_at`,
    oppId, adg, fcr == null ? null : Math.round(fcr * 100), Math.round(allow * 100), cover, String(b.insurer || '').trim() || null, String(b.policy_no || '').trim() || null, now);
  d.audit(db, user, 'fatten.settings', 'opportunity', oppId, { allow, cover }, now);
  return fattening(db, oppId, now);
}

// علف: الكمية بالكيلو، والتكلفة إن وُجدت تُقيَّد مصروفًا على الفرصة ويُبلَّغ المشاركون
export function addFeed(db, user, oppId, b, now) {
  d.requireRole(user, 'money');
  const o = opp(db, oppId); need(isLive(o), 'INVALID', 'سجل العلف لفرص المواشي فقط');
  const kg = Math.round(Number(b.kg)), cost = b.cost === '' || b.cost == null ? null : Number(b.cost), idem = String(b.idem || '');
  need(isInt(kg) && kg > 0 && kg < 1_000_000, 'INVALID', 'كمية العلف بالكيلو غير صحيحة');
  need(cost == null || (isInt(cost) && cost > 0), 'INVALID', 'تكلفة العلف غير صحيحة');
  need(idem.length >= 4, 'INVALID', 'مفتاح الطلب مفقود');
  if (one(db, 'SELECT id FROM opp_feed WHERE opportunity_id=? AND idem_key=?', oppId, idem)) return { duplicate: true };
  const at = b.at && Number(b.at) <= now ? Number(b.at) : now, note = String(b.note || '').trim().slice(0, 80);
  if (cost) d.addExpense(db, user, oppId, `علف تسمين: ${kg.toLocaleString('en-US')} كغ${note ? `، ${note}` : ''}`, cost, `feed:${idem}`, at);
  run(db, 'INSERT INTO opp_feed (opportunity_id,kg,cost,note,at,by_id,idem_key) VALUES (?,?,?,?,?,?,?)', oppId, kg, cost, note || null, at, user.id, idem);
  return { ok: true };
}

// النفوق: يُسجَّل بسببه واسم الطبيب البيطري، وتُطبَّق القاعدة المعلنة تلقائيًا
export function addDeath(db, user, oppId, b, now) {
  d.requireRole(user, 'manage');
  const o = opp(db, oppId); need(isLive(o), 'INVALID', 'النفوق لفرص المواشي فقط');
  need(['asset_purchased', 'holding', 'listed'].includes(o.status), 'BAD_STATE', 'يُسجَّل النفوق بعد شراء القطيع وقبل بيعه');
  const heads = Number(b.heads), cause = String(b.cause || '').trim(), vet = String(b.vet_name || '').trim(), idem = String(b.idem || '');
  const salvage = b.salvage === '' || b.salvage == null ? 0 : Number(b.salvage);
  need(isInt(heads) && heads > 0, 'INVALID', 'عدد الرؤوس غير صحيح');
  need(cause && cause.length <= 120 && vet && vet.length <= 80, 'INVALID', 'اكتب سبب النفوق واسم الطبيب البيطري الذي عاين');
  need(isInt(salvage) && salvage >= 0, 'INVALID', 'ثمن الذبيحة غير صحيح');
  need(idem.length >= 4, 'INVALID', 'مفتاح الطلب مفقود');
  const dup = one(db, 'SELECT id FROM opp_deaths WHERE opportunity_id=? AND idem_key=?', oppId, idem);
  if (dup) return { duplicate: true, id: dup.id };
  const heads0 = startHeads(db, o), dead0 = deadCount(db, oppId);
  need(dead0 + heads < heads0, 'INVALID', 'عدد النافق أكبر من عدد القطيع');
  const s = settingsOf(db, oppId), perHead = Math.round(o.asset_cost / heads0), at = b.at && Number(b.at) <= now ? Number(b.at) : now;
  const allowHeads = Math.floor((heads0 * s.allow_mort_bps) / 10000), excessBefore = Math.max(0, dead0 - allowHeads), excessAfter = Math.max(0, dead0 + heads - allowHeads), excess = excessAfter - excessBefore;
  return tx(db, () => {
    const id = Number(run(db, 'INSERT INTO opp_deaths (opportunity_id,heads,weight_g,cause,vet_name,tags,at,by_id,idem_key) VALUES (?,?,?,?,?,?,?,?,?)', oppId, heads, b.weight_kg ? Math.round(Number(b.weight_kg) * 1000) : null, cause, vet, String(b.tags || '').trim().slice(0, 60) || null, at, user.id, idem).lastInsertRowid);
    const comp = excess * perHead;
    if (salvage > 0) { run(db, "INSERT INTO opp_credits (opportunity_id,death_id,source,label,amount,status,created_at,received_at) VALUES (?,?,'salvage',?,?,'received',?,?)", oppId, id, 'ثمن ذبيحة ذُبحت اضطراريًا', salvage, now, now); d.creditEscrow(db, o.currency, salvage, oppId, `death:${id}:salvage`, now); }
    if (comp > 0 && s.excess_cover === 'operator') { run(db, "INSERT INTO opp_credits (opportunity_id,death_id,source,label,amount,status,created_at,received_at) VALUES (?,?,'operator',?,?,'received',?,?)", oppId, id, `تعويض المشغّل عن ${excess} رأس نافق فوق النسبة المقبولة`, comp, now, now); d.creditEscrow(db, o.currency, comp, oppId, `death:${id}:operator`, now); }
    if (comp > 0 && s.excess_cover === 'insurance') run(db, "INSERT INTO opp_credits (opportunity_id,death_id,source,label,amount,status,created_at) VALUES (?,?,'insurance',?,?,'pending',?)", oppId, id, `تعويض التأمين عن ${excess} رأس نافق`, comp, now);
    const outcome = excess === 0 ? `ضمن نسبة النفوق المقبولة (${s.allow_mort_bps / 100}%)، فيتحملها المشاركون كما أُعلن في التقديرات.`
      : s.excess_cover === 'operator' ? `${excess} رأس فوق النسبة المقبولة، فعوّضها المشغّل بسعر شراء الرأس: ${d.moneyText(db, comp, o.currency)} أُضيفت إلى حساب الفرصة.`
      : s.excess_cover === 'insurance' ? `${excess} رأس فوق النسبة المقبولة، ويُطالَب التأمين (${s.insurer}) بتعويض ${d.moneyText(db, comp, o.currency)}.`
      : `${excess} رأس فوق النسبة المقبولة، ويتحملها المشاركون من الصافي حسب قاعدة الفرصة.`;
    d.event(db, oppId, o.status, `نفوق ${heads} رأس: ${cause}. ${outcome}`, now);
    d.audit(db, user, 'fatten.death', 'opportunity', oppId, { heads, cause, excess, comp, salvage }, now);
    for (const h of all(db, "SELECT user_id FROM reservations WHERE opportunity_id=? AND status='confirmed' GROUP BY user_id", oppId))
      d.notify(db, h.user_id, `نفوق في ${o.title}`, `نفق ${heads} رأس (${cause})، بمعاينة ${vet}. ${outcome}${salvage ? ` وأُضيف ثمن الذبيحة ${d.moneyText(db, salvage, o.currency)}.` : ''}`, `#/opps/${oppId}`, now);
    return { id, excess, compensation: comp, outcome };
  });
}
export function receiveInsurance(db, user, creditId, b, now) {
  d.requireRole(user, 'money');
  const c = one(db, "SELECT * FROM opp_credits WHERE id=? AND source='insurance'", creditId) ?? fail('NOT_FOUND', 'المطالبة غير موجودة', 404);
  need(c.status === 'pending', 'BAD_STATE', 'سُجّل استلام هذا التعويض من قبل');
  const amount = Number(b.amount), o = opp(db, c.opportunity_id);
  need(isInt(amount) && amount > 0, 'INVALID', 'المبلغ المستلم غير صحيح');
  return tx(db, () => {
    run(db, "UPDATE opp_credits SET amount=?, status='received', received_at=? WHERE id=?", amount, now, creditId);
    d.creditEscrow(db, o.currency, amount, o.id, `credit:${creditId}:in`, now);
    d.audit(db, user, 'fatten.insurance', 'opportunity', o.id, { amount }, now);
    return { ok: true };
  });
}

function startHeads(db, o) { const w = one(db, "SELECT count_n FROM asset_proofs WHERE opportunity_id=? AND kind IN ('weigh','count') AND count_n IS NOT NULL ORDER BY created_at, id LIMIT 1", o.id); return w?.count_n || o.quantity_milli / 1000; }
const deadCount = (db, oppId) => one(db, 'SELECT COALESCE(SUM(heads),0) n FROM opp_deaths WHERE opportunity_id=?', oppId).n;

// كل الأرقام لصفحة الفرصة
export function fattening(db, oppId, now) {
  const o = opp(db, oppId);
  if (!isLive(o)) return null;
  const s = settingsOf(db, oppId), heads0 = startHeads(db, o), dead = deadCount(db, oppId), perHead = Math.round(o.asset_cost / heads0);
  const ws = all(db, "SELECT count_n, weight_g, created_at FROM asset_proofs WHERE opportunity_id=? AND kind IN ('weigh','count') AND weight_g IS NOT NULL AND count_n>0 ORDER BY created_at, id", oppId);
  const series = ws.map((w) => ({ at: w.created_at, heads: w.count_n, avg_kg: Math.round((w.weight_g / w.count_n) / 10) / 100 }));
  const out = { rule: { allow_mort_bps: s.allow_mort_bps, allow_heads: Math.floor((heads0 * s.allow_mort_bps) / 10000), excess_cover: s.excess_cover, cover_text: COVERS[s.excess_cover], insurer: s.insurer, policy_no: s.policy_no, per_head: perHead },
    targets: { adg_g: s.target_adg_g, fcr: s.target_fcr_x100 == null ? null : s.target_fcr_x100 / 100 }, heads0, dead, alive: heads0 - dead, mortality_bps: Math.round((dead / heads0) * 10000), series,
    deaths: all(db, 'SELECT id, heads, weight_g, cause, vet_name, tags, at FROM opp_deaths WHERE opportunity_id=? ORDER BY at', oppId),
    credits: all(db, 'SELECT id, source, label, amount, status, created_at, received_at FROM opp_credits WHERE opportunity_id=? ORDER BY id', oppId),
    feed_total_kg: one(db, 'SELECT COALESCE(SUM(kg),0) n FROM opp_feed WHERE opportunity_id=?', oppId).n, feed: all(db, 'SELECT kg, cost, note, at FROM opp_feed WHERE opportunity_id=? ORDER BY at DESC LIMIT 12', oppId) };
  if (series.length >= 2) {
    const a = series[0], b = series.at(-1), days = Math.max(1, (b.at - a.at) / DAY), gainHead = b.avg_kg - a.avg_kg, gain = gainHead * b.heads;
    const feed = one(db, 'SELECT COALESCE(SUM(kg),0) kg, COALESCE(SUM(cost),0) cost FROM opp_feed WHERE opportunity_id=? AND at>=? AND at<=?', oppId, a.at, b.at);
    const spent = one(db, "SELECT COALESCE(SUM(amount),0) n FROM expenses WHERE opportunity_id=? AND kind='expense' AND created_at>=? AND created_at<=?", oppId, a.at, b.at).n;
    Object.assign(out, { days: Math.round(days), adg_g: Math.round((gainHead / days) * 1000), gain_kg: Math.round(gain * 10) / 10,
      feed_kg: feed.kg, fcr: gain > 0 && feed.kg ? Math.round((feed.kg / gain) * 100) / 100 : null, feed_per_head_day: Math.round((feed.kg / ((a.heads + b.heads) / 2) / days) * 100) / 100,
      cost_per_kg_feed: gain > 0 && feed.cost ? Math.round(feed.cost / gain) : null, cost_per_kg_all: gain > 0 && spent ? Math.round(spent / gain) : null });
  }
  return out;
}
