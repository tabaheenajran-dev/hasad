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

// ① شاشة المراجعة قبل تأكيد المشاركة: ما يُخصم الآن، وما يذهب للأصل وللاحتياط، والرسوم والمصاريف المتوقعة
export function reviewReservation(db, user, resId, now) {
  if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول أولًا', 401);
  const r = db.prepare('SELECT * FROM reservations WHERE id=? AND user_id=?').get(resId, user.id);
  if (!r) throw new d.AppError('NOT_FOUND', 'الحجز غير موجود', 404);
  const o = db.prepare('SELECT * FROM opportunities WHERE id=?').get(r.opportunity_id);
  const part = (x) => Math.round((x * r.shares) / o.shares_total);
  const cost = r.shares * o.share_price, bal = d.balance(db, user.id, o.currency);
  const estSale = o.est_sale != null ? part(o.est_sale) : null, estFee = o.est_sale != null ? part(Math.round((o.est_sale * o.fee_bps) / 10000)) : null, estExp = part(o.est_expenses);
  return { reservation_id: r.id, status: r.status, expires_at: r.expires_at, opportunity: { id: o.id, title: o.title, currency: o.currency, shares_total: o.shares_total, fee_bps: o.fee_bps },
    shares: r.shares, share_price: o.share_price, cost, to_asset: part(o.asset_cost), to_reserve: cost - part(o.asset_cost),
    est_expenses: estExp, fee_bps: o.fee_bps, est_sale: estSale, est_fee: estFee, est_net: estSale != null ? estSale + (cost - part(o.asset_cost)) - estExp - estFee : null,
    balance: bal, balance_after: bal - cost, enough: bal >= cost, ownership_bps: Math.round((r.shares / o.shares_total) * 10000) };
}

// ② الإيصال: لصاحبه وللموظفين
export function getShareReceipt(db, user, id) {
  if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول أولًا', 401);
  const r = db.prepare('SELECT s.*, o.title, u.name user_name FROM share_receipts s JOIN opportunities o ON o.id=s.opportunity_id JOIN users u ON u.id=s.user_id WHERE s.id=?').get(id);
  if (!r || (r.user_id !== user.id && !['admin', 'ops', 'accountant'].includes(user.role))) throw new d.AppError('NOT_FOUND', 'الإيصال غير موجود', 404);
  const fx = fxAt(db, r.created_at);
  const ref = db.prepare("SELECT id FROM ledger WHERE user_id=? AND ((kind='share_purchase' AND ref_type='reservation' AND ref_id=?) OR (kind='distribution' AND ref_type='opportunity' AND ref_id=?) OR (kind='share_trade' AND ref_type='share_trade' AND ref_id=?)) ORDER BY id LIMIT 1")
    .get(r.user_id, r.kind === 'join' ? r.ref_id : -1, r.kind === 'payout' ? r.opportunity_id : -1, ['buy', 'sell'].includes(r.kind) ? r.ref_id : -1)?.id ?? null;
  const o = db.prepare('SELECT o.status, a.code FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.id=?').get(r.opportunity_id);
  const phone = db.prepare('SELECT phone FROM users WHERE id=?').get(r.user_id)?.phone;
  return { ...r, lines: JSON.parse(r.lines), fx_rate: fx, ledger_ref: ref, asset_code: o?.code, opp_status: o?.status, phone_masked: phone ? phone.replace(/^(.{3}).*(.{3})$/, '$1•••••$2') : null };
}

// ③ كشف الحساب الشهري للحصص: المدفوع، نصيبك من كل مصروف ومن رسوم المنصة، والتوزيعات
export function shareStatement(db, user, month, now) {
  if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول أولًا', 401);
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  const dt = m ? new Date(Date.UTC(+m[1], +m[2] - 1, 1)) : new Date(now);
  const from = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1) - 3 * 3600_000;       // بتوقيت سوريا والسعودية (+3)
  const to = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) - 3 * 3600_000;
  const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
  const rows = [];
  // المشاركات المدفوعة
  for (const l of db.prepare(`SELECT l.amount, l.created_at, r.shares, o.id oid, o.title, o.currency FROM ledger l JOIN reservations r ON r.id=l.ref_id JOIN opportunities o ON o.id=r.opportunity_id
      WHERE l.user_id=? AND l.kind='share_purchase' AND l.ref_type='reservation' AND l.created_at>=? AND l.created_at<?`).all(user.id, from, to))
    rows.push({ at: l.created_at, kind: 'join', opp: l.oid, title: l.title, label: `مشاركة بـ ${l.shares} حصة`, amount: l.amount, currency: l.currency });
  // نصيبه من المصاريف ورسوم المنصة: على كل فرصة كان مشاركًا فيها وقت قيدها
  const mine = db.prepare(`SELECT r.opportunity_id oid, SUM(r.shares) shares, MIN(l.created_at) since FROM reservations r JOIN ledger l ON l.ref_type='reservation' AND l.ref_id=r.id AND l.user_id=r.user_id
      WHERE r.user_id=? AND r.status='confirmed' GROUP BY r.opportunity_id`).all(user.id);
  for (const h of mine) {
    const o = db.prepare('SELECT id, title, shares_total, currency FROM opportunities WHERE id=?').get(h.oid);
    for (const e of db.prepare('SELECT kind, label, amount, created_at FROM expenses WHERE opportunity_id=? AND created_at>=? AND created_at<? AND created_at>=? ORDER BY id').all(o.id, from, to, h.since))
      rows.push({ at: e.created_at, kind: e.kind === 'platform_fee' ? 'fee' : 'expense', opp: o.id, title: o.title, label: e.kind === 'platform_fee' ? 'نصيبك من رسوم المنصة' : `نصيبك من مصروف: ${e.label}`,
        amount: -Math.round((e.amount * h.shares) / o.shares_total), currency: o.currency, note: `${h.shares} من ${o.shares_total} حصة من ${(e.amount / 100).toLocaleString('en-US')} $` });
  }
  // البيع والشراء بين المشاركين
  for (const t of db.prepare(`SELECT l.amount, l.created_at, x.shares, x.price, x.fee, x.buyer_id, o.id oid, o.title, o.currency FROM ledger l JOIN share_trades x ON x.id=l.ref_id JOIN opportunities o ON o.id=x.opportunity_id
      WHERE l.user_id=? AND l.kind='share_trade' AND l.ref_type='share_trade' AND l.created_at>=? AND l.created_at<?`).all(user.id, from, to))
    rows.push({ at: t.created_at, kind: t.buyer_id === user.id ? 'buy' : 'sell', opp: t.oid, title: t.title, label: t.buyer_id === user.id ? `شراء ${t.shares} حصة من مشارك` : `بيع ${t.shares} حصة لمشارك`,
      amount: t.amount, currency: t.currency, note: `${(t.price / 100).toLocaleString('en-US')} $ للحصة${t.buyer_id === user.id ? '' : `، بعد رسوم ${(t.fee / 100).toLocaleString('en-US')} $`}` });
  // التوزيعات
  for (const x of db.prepare('SELECT x.payout, x.cost, x.created_at, o.id oid, o.title, o.currency FROM distributions x JOIN opportunities o ON o.id=x.opportunity_id WHERE x.user_id=? AND x.created_at>=? AND x.created_at<?').all(user.id, from, to))
    rows.push({ at: x.created_at, kind: 'payout', opp: x.oid, title: x.title, label: `توزيع صافي البيع (${x.payout >= x.cost ? 'ربح' : 'خسارة'} ${(Math.abs(x.payout - x.cost) / 100).toLocaleString('en-US')} $)`, amount: x.payout, currency: x.currency });
  rows.sort((a, b) => a.at - b.at);
  const sum = (k) => rows.filter((r) => r.kind === k).reduce((t, r) => t + r.amount, 0);
  // الأشهر التي فيها حركة، لاختيار الكشف
  const months = new Set(db.prepare("SELECT created_at FROM ledger WHERE user_id=? AND kind IN ('share_purchase','distribution','share_trade')").all(user.id).map((r) => { const t = new Date(r.created_at + 3 * 3600_000); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; }));
  months.add(key);
  return { month: key, name: user.name, fx_rate: fxAt(db, Math.min(to, now)), rows, totals: { paid: -sum('join') - sum('buy'), expenses: -sum('expense'), fees: -sum('fee'), payouts: sum('payout') + sum('sell') }, months: [...months].sort().reverse(), currency: 'USD' };
}
