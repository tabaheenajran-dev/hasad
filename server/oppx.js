// إضافات صفحة الفرصة بأسلوب Stake: صورة الغلاف والمعرض من إثبات الأصل، عدد المشاركين،
// «أقل من سعر السوق» من نشرة الأسعار، واستراتيجيات البيع بأرقامها التقديرية.
import * as d from './domain.js';

export const OPPX_SCHEMA = `
CREATE TABLE IF NOT EXISTS opp_strategies (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  label TEXT NOT NULL, description TEXT,
  hold_days INTEGER, est_sale INTEGER NOT NULL, est_expenses INTEGER NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0
);`;

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const fxNow = (db) => one(db, 'SELECT rate FROM fx_rates ORDER BY at DESC, id DESC LIMIT 1')?.rate ?? null;

// قيمة الأصل اليوم بسعر النشرة مقابل تكلفة شرائه: موجبة = اشتُري بأقل من السوق
export function marketDiscount(db, o) {
  if (!o.bulletin_item_id || !o.value_units_milli || !o.asset_cost) return null;
  const price = one(db, 'SELECT price FROM bulletin_items WHERE id=?', o.bulletin_item_id)?.price, rate = fxNow(db);
  if (!price || !rate) return null;
  const market = Math.round((o.value_units_milli / 1000) * price * 10000 / rate);
  return { market, discount_bps: Math.round(((market - o.asset_cost) / market) * 10000) };
}
// صافي الحصة المتوقع لخطة بيع معيّنة
const netPerShare = (o, estSale, estExp) => Math.round((estSale + o.shares_total * o.share_price - o.asset_cost - estExp - Math.round((estSale * o.fee_bps) / 10000)) / o.shares_total);
export function strategies(db, o) {
  const rows = all(db, 'SELECT * FROM opp_strategies WHERE opportunity_id=? ORDER BY sort, id', o.id);
  const list = rows.length ? rows : o.est_sale != null ? [{ id: 0, label: 'خطة الفرصة', description: o.sale_method, hold_days: null, est_sale: o.est_sale, est_expenses: o.est_expenses, is_default: 1 }] : [];
  return list.map((s) => { const net = netPerShare(o, s.est_sale, s.est_expenses);
    return { id: s.id, label: s.label, description: s.description, hold_days: s.hold_days, est_sale: s.est_sale, est_expenses: s.est_expenses, is_default: !!s.is_default,
      net_per_share: net, return_bps: Math.round(((net - o.share_price) / o.share_price) * 10000) }; });
}
const media = (db, oppId) => all(db, "SELECT f.kind, f.file, p.title, p.created_at FROM proof_files f JOIN asset_proofs p ON p.id=f.proof_id WHERE p.opportunity_id=? AND f.kind IN ('image','video') ORDER BY p.created_at DESC, f.id DESC LIMIT 24", oppId)
  .map((f) => ({ kind: f.kind, url: `/proof/${f.file}`, title: f.title, at: f.created_at }));

// للفرص المنتهية: المدة الفعلية من اكتمال التمويل إلى البيع
const actualDays = (db, o) => { if (!['sold', 'distributed'].includes(o.status)) return null;
  const ev = (st) => one(db, 'SELECT at FROM opportunity_events WHERE opportunity_id=? AND status=? ORDER BY id LIMIT 1', o.id, st)?.at;
  const a = ev('funded'), b = ev('sold'); return a && b ? Math.max(1, Math.round((b - a) / 86400000)) : null; };
// للبطاقات: خفيف
export function listExtras(db, o) {
  const st = strategies(db, o), def = st.find((s) => s.is_default) ?? st[0];
  const cover = one(db, "SELECT f.file FROM proof_files f JOIN asset_proofs p ON p.id=f.proof_id WHERE p.opportunity_id=? AND f.kind='image' ORDER BY p.created_at DESC, f.id DESC LIMIT 1", o.id)?.file;
  return {
    cover: cover ? `/proof/${cover}` : null,
    participants: one(db, "SELECT COUNT(DISTINCT user_id) n FROM reservations WHERE opportunity_id=? AND status='confirmed'", o.id).n,
    discount_bps: marketDiscount(db, o)?.discount_bps ?? null,
    salam: !!one(db, 'SELECT 1 FROM salam_terms WHERE opportunity_id=?', o.id),
    exp_return_bps: def ? def.return_bps : null, hold_days: def?.hold_days ?? actualDays(db, o),
  };
}
// للصفحة: كامل
export function pageExtras(db, o) {
  return { ...listExtras(db, o), gallery: media(db, o.id), strategies: strategies(db, o), market: marketDiscount(db, o) };
}

export function addStrategy(db, user, oppId, b) {
  d.requireRole(user, 'manage');
  const o = one(db, 'SELECT * FROM opportunities WHERE id=?', oppId) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);
  const label = String(b.label ?? '').trim(), sale = Number(b.est_sale), exp = Number(b.est_expenses), days = b.hold_days === '' || b.hold_days == null ? null : Number(b.hold_days);
  if (!label || label.length > 80) fail('INVALID', 'اكتب اسم الخطة');
  if (!Number.isInteger(sale) || sale <= 0 || !Number.isInteger(exp) || exp < 0) fail('INVALID', 'سعر البيع والمصاريف المقدرة غير صحيحة');
  if (days != null && !(Number.isInteger(days) && days > 0 && days < 1000)) fail('INVALID', 'المدة بالأيام غير صحيحة');
  const first = !one(db, 'SELECT id FROM opp_strategies WHERE opportunity_id=?', oppId);
  const id = Number(db.prepare('INSERT INTO opp_strategies (opportunity_id,label,description,hold_days,est_sale,est_expenses,is_default,sort) VALUES (?,?,?,?,?,?,?,?)')
    .run(oppId, label, String(b.description ?? '').trim().slice(0, 400) || null, days, sale, exp, first || b.is_default ? 1 : 0, Number(b.sort) || 0).lastInsertRowid);
  if (b.is_default && !first) db.prepare('UPDATE opp_strategies SET is_default=(id=?) WHERE opportunity_id=?').run(id, oppId);
  d.audit(db, user, 'opp.strategy', 'opportunity', oppId, { label }, Date.now());
  return { id, strategies: strategies(db, o) };
}
export function removeStrategy(db, user, id) {
  d.requireRole(user, 'manage');
  const s = one(db, 'SELECT * FROM opp_strategies WHERE id=?', id) ?? fail('NOT_FOUND', 'الخطة غير موجودة', 404);
  db.prepare('DELETE FROM opp_strategies WHERE id=?').run(id);
  if (s.is_default) db.prepare('UPDATE opp_strategies SET is_default=1 WHERE id=(SELECT id FROM opp_strategies WHERE opportunity_id=? ORDER BY sort, id LIMIT 1)').run(s.opportunity_id);
  return { ok: true };
}
