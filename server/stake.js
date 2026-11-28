// الحصص مثل الأسهم (فكرة Stake): قيمة يومية لكل حصة، ربح وخسارة في المحفظة، رسم بياني، وقائمة متابعة.
// القيمة تقديرية من نشرة الأسعار اليومية وسعر الصرف، والنتيجة الملزمة هي صافي البيع الفعلي بعد المصاريف.
import * as d from './domain.js';

const PRE = ['draft', 'open', 'funded'];               // قبل شراء الأصل: الحصة تساوي ما دُفع فيها
const SOLD = ['sold', 'distributed'];

const fxAt = (db, at) => db.prepare('SELECT rate FROM fx_rates WHERE at<=? ORDER BY at DESC, id DESC LIMIT 1').get(at)?.rate
  ?? db.prepare('SELECT rate FROM fx_rates ORDER BY at ASC, id ASC LIMIT 1').get()?.rate ?? null;
const spentBy = (db, oppId, at) => db.prepare('SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE opportunity_id=? AND created_at<=?').get(oppId, at).s;
const eventAt = (db, oppId, status) => db.prepare('SELECT at FROM opportunity_events WHERE opportunity_id=? AND status=? ORDER BY id LIMIT 1').get(oppId, status)?.at ?? null;

// صافي قيمة الفرصة كلها بالأجزاء المئوية من الدولار، عند سعر نشرة معيّن
function navAt(db, o, priceSyp, at) {
  const rate = fxAt(db, at);
  if (!rate || !o.value_units_milli) return null;
  const market = Math.round((o.value_units_milli / 1000) * priceSyp * 10000 / rate);    // ليرة ← دولار حسب سعر الصرف يومها
  const raised = o.shares_total * o.share_price;
  const fee = Math.round((market * o.fee_bps) / 10000);
  return market + (raised - o.asset_cost) - spentBy(db, o.id, at) - fee;               // الأصل بسعر السوق + ما بقي من المال - المصاريف - رسوم المنصة
}

export function valuation(db, o, now) {
  const per = (nav) => Math.round(nav / o.shares_total);
  const item = o.bulletin_item_id ? db.prepare(`SELECT i.id, i.name, i.unit, i.price, m.name market, m.governorate FROM bulletin_items i JOIN bulletin_markets m ON m.id=i.market_id WHERE i.id=?`).get(o.bulletin_item_id) : null;
  const base = { cost_per_share: o.share_price, item: item ? { name: item.name, unit: item.unit, price: item.price, market: item.market, governorate: item.governorate } : null, units_milli: o.value_units_milli ?? null };
  if (o.status === 'cancelled') return { ...base, basis: 'cancelled', per_share: o.share_price, series: [], change_bps: 0 };
  if (o.status === 'distributed') {
    const r = db.prepare('SELECT SUM(payout) p FROM distributions WHERE opportunity_id=?').get(o.id);
    const v = r?.p != null ? per(r.p) : o.share_price;
    return { ...base, basis: 'payout', per_share: v, series: [], change_bps: Math.round(((v - o.share_price) / o.share_price) * 10000) };
  }
  if (o.status === 'sold') {
    const fee = Math.round(((o.sale_amount ?? 0) * o.fee_bps) / 10000);
    const v = per(Math.max(0, (o.sale_amount ?? 0) + o.shares_total * o.share_price - o.asset_cost - spentBy(db, o.id, now) - fee));
    return { ...base, basis: 'sale', per_share: v, series: [], change_bps: Math.round(((v - o.share_price) / o.share_price) * 10000) };
  }
  if (PRE.includes(o.status) || !item) return { ...base, basis: 'cost', per_share: o.share_price, series: [], change_bps: 0 };
  // الأصل مشترى ومرتبط بالنشرة: نقطة يوم الشراء بسعر الحصة، ثم كل تحديث للنشرة بعده
  const from = eventAt(db, o.id, 'asset_purchased') ?? o.created_at;
  const pts = db.prepare('SELECT price, at FROM bulletin_prices WHERE item_id=? AND at>=? ORDER BY at, id').all(item.id, from);
  const series = [{ at: from, per_share: o.share_price }];
  for (const p of pts) { const n = navAt(db, o, p.price, p.at); if (n != null) series.push({ at: p.at, per_share: per(n) }); }
  const nowNav = navAt(db, o, item.price, now);
  const v = nowNav != null ? per(nowNav) : o.share_price;
  if (series.at(-1).per_share !== v) series.push({ at: now, per_share: v });
  const prev = series.length > 1 ? series.at(-2).per_share : o.share_price;
  return { ...base, basis: 'market', per_share: v, series, change_bps: Math.round(((v - o.share_price) / o.share_price) * 10000),
    day_change_bps: prev ? Math.round(((v - prev) / prev) * 10000) : 0 };
}

export const withValue = (db, o, now) => ({ ...o, value: valuation(db, o, now) });

// المحفظة: لكل فرصة مؤكدة قيمتها اليوم وربحها أو خسارتها، ومجموع المحفظة
export function portfolioSummary(db, userId, now) {
  const rows = d.portfolio(db, userId, now).map((p) => {
    const o = db.prepare('SELECT * FROM opportunities WHERE id=?').get(p.opportunity_id);
    const v = valuation(db, o, now);
    const value = p.state === 'confirmed' ? (p.payout ?? p.due ?? v.per_share * p.shares) : null;
    return { ...p, value_now: value, pnl: value != null ? value - p.cost : null, pnl_bps: value != null && p.cost ? Math.round(((value - p.cost) / p.cost) * 10000) : null,
      basis: p.payout != null ? 'payout' : p.due != null ? 'sale' : v.basis, series: v.series.map((x) => x.per_share * p.shares), day_change_bps: v.day_change_bps ?? 0, watched: false };
  });
  const conf = rows.filter((r) => r.state === 'confirmed');
  const active = conf.filter((r) => r.payout == null);                   // ما زال في المحفظة (لم يُوزَّع)
  const invested = active.reduce((t, r) => t + r.cost, 0), value = active.reduce((t, r) => t + r.value_now, 0);
  const realized = conf.filter((r) => r.payout != null).reduce((t, r) => t + r.payout - r.cost, 0);
  const watch = db.prepare('SELECT opportunity_id FROM opp_watch WHERE user_id=? ORDER BY created_at DESC').all(userId).map((w) => {
    const o = db.prepare('SELECT * FROM opportunities WHERE id=?').get(w.opportunity_id);
    return o ? { id: o.id, title: o.title, status: o.status, currency: o.currency, value: valuation(db, o, now) } : null;
  }).filter(Boolean);
  return { holdings: rows, totals: { invested, value, pnl: value - invested, pnl_bps: invested ? Math.round(((value - invested) / invested) * 10000) : 0, realized, currency: 'USD' }, watch };
}

export function toggleWatch(db, user, oppId, now) {
  if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول لتتابع الفرصة', 401);
  const o = db.prepare("SELECT id FROM opportunities WHERE id=? AND status<>'draft'").get(oppId);
  if (!o) throw new d.AppError('NOT_FOUND', 'الفرصة غير موجودة', 404);
  const had = db.prepare('SELECT 1 FROM opp_watch WHERE user_id=? AND opportunity_id=?').get(user.id, oppId);
  if (had) db.prepare('DELETE FROM opp_watch WHERE user_id=? AND opportunity_id=?').run(user.id, oppId);
  else db.prepare('INSERT INTO opp_watch (user_id, opportunity_id, created_at) VALUES (?,?,?)').run(user.id, oppId, now);
  return { watching: !had };
}
export const isWatching = (db, user, oppId) => !!user && !!db.prepare('SELECT 1 FROM opp_watch WHERE user_id=? AND opportunity_id=?').get(user.id, oppId);
