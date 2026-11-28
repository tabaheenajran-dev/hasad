// «علف بالأجل حتى البيع»: لكل مربٍّ سقف، يشتري به علف المركز بثمن آجل معلن عند الشراء،
// ويُخصم السداد تلقائيًا من ثمن أي بيع له في المنصة، أو يدفعه نقدًا في المركز. لا غرامة تأخير:
// إن حلّ الأجل ولم يُسدَّد يتوقف الشراء بالأجل ويُطالَب الكفيل. يموّله المركز في هذه المرحلة.
import { tx } from './db.js';
import * as d from './domain.js';

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
const isInt = Number.isInteger;
const DAY = 86_400_000;
const usd = (c) => `${(c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} $`;

export const DEFAULTS = { markup_bps: 300, term_days: 90, guarantor_over: 500_00, max_limit: 5_000_00 };
export function creditSettings(db) {
  const g = (k) => one(db, 'SELECT value FROM settings WHERE key=?', `credit_${k}`)?.value;
  const out = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, g(k) != null ? Number(g(k)) : v]));
  // فرق الأجل لكل قسم: ربح المركز من البيع الآجل = الثمن الآجل − الثمن النقدي (سعر شرائه وبيعه نقدًا)
  out.markups = Object.fromEntries(CATS.map((c) => [c, g(`markup_${c}`) != null ? Number(g(`markup_${c}`)) : out.markup_bps]));
  return out;
}
export const CATS = ['feed', 'grain', 'fertilizer', 'seed'];
export const CAT_NAMES = { feed: 'العلف', grain: 'الحبوب', fertilizer: 'السماد', seed: 'البذار' };
export function setCreditSettings(db, user, b, now) {
  d.requireRole(user, 'manage'); need(user.role === 'admin', 'FORBIDDEN', 'إعدادات الأجل للمدير فقط', 403);
  const t = Number(b.term_days), ms = b.markups || {};
  need(isInt(t) && t >= 15 && t <= 365, 'INVALID', 'مدة الأجل بين 15 و365 يومًا');
  const m = Object.fromEntries(CATS.map((c) => [c, Number(ms[c] ?? b.markup_bps)]));
  for (const c of CATS) need(isInt(m[c]) && m[c] >= 0 && m[c] <= 2000, 'INVALID', `فرق الأجل لـ${CAT_NAMES[c]} بين 0 و20٪`);
  for (const c of CATS) run(db, 'INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)', `credit_markup_${c}`, String(m[c]));
  run(db, 'INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)', 'credit_term_days', String(t));
  d.audit(db, user, 'credit.settings', 'settings', 0, { m, t }, now);
  return creditSettings(db);
}
// حساب الأجل: تدخله تسديدات الأجل، ويخرج منه ما يسلّمه المركز (يموّله المركز)
export function fundId(db) {
  const v = one(db, "SELECT value FROM settings WHERE key='credit_fund_id'")?.value;
  if (v) return Number(v);
  const id = Number(run(db, "INSERT INTO users (name, role) VALUES ('حساب البيع بالأجل', 'system')").lastInsertRowid);
  run(db, "INSERT OR REPLACE INTO settings (key, value) VALUES ('credit_fund_id', ?)", String(id));
  return id;
}

const outstanding = (db, userId) => one(db, "SELECT COALESCE(SUM(credit_price - paid),0) n FROM credit_buys WHERE user_id=? AND status='open'", userId).n;
const heldCredit = (db, userId) => one(db, "SELECT COALESCE(SUM(credit_total),0) n FROM feed_orders WHERE user_id=? AND pay_mode='credit' AND status='reserved'", userId).n;
const overdue = (db, userId, now) => all(db, "SELECT * FROM credit_buys WHERE user_id=? AND status='open' AND due_at<?", userId, now);

// سقف مقترح من سجل المربي في المنصة: ثلث ثمن ما باعه في آخر ستة أشهر، و50 $ لكل أجل سدّده في موعده
export function suggestLimit(db, userId, now) {
  const sales = one(db, "SELECT COALESCE(SUM(amount),0) n FROM ledger WHERE user_id=? AND kind='auction_proceeds' AND amount>0 AND created_at>=?", userId, now - 180 * DAY).n;
  const onTime = one(db, "SELECT COUNT(*) n FROM credit_buys WHERE user_id=? AND status='paid' AND paid_at<=due_at", userId).n;
  const s = creditSettings(db);
  return Math.min(s.max_limit, Math.floor((sales / 3 + onTime * 50_00) / 10_00) * 10_00);
}

export function creditStatus(db, userId, now) {
  const line = one(db, 'SELECT * FROM credit_lines WHERE user_id=?', userId), s = creditSettings(db);
  const owed = outstanding(db, userId), held = heldCredit(db, userId), late = overdue(db, userId, now);
  return { has_line: !!line, limit: line?.limit_amount ?? 0, status: line?.status ?? null, frozen_reason: line?.frozen_reason ?? null, guarantor: line?.guarantor_name ?? null,
    owed, held, available: line && line.status === 'active' && !late.length ? Math.max(0, line.limit_amount - owed - held) : 0, overdue: late.length, markup_bps: s.markup_bps, markups: s.markups, term_days: s.term_days,
    buys: all(db, 'SELECT id, label, cash_price, credit_price, paid, currency, due_at, status, created_at, paid_at FROM credit_buys WHERE user_id=? ORDER BY status=\'paid\', due_at LIMIT 40', userId),
    pays: all(db, 'SELECT p.amount, p.source, p.ref, p.created_at, b.label FROM credit_pays p JOIN credit_buys b ON b.id=p.credit_buy_id WHERE b.user_id=? ORDER BY p.id DESC LIMIT 20', userId) };
}
export const myCredit = (db, user, now) => (d.requireUser(user), creditStatus(db, user.id, now));

export function setLine(db, user, userId, b, now) {
  d.requireRole(user, 'manage');
  const u = one(db, "SELECT * FROM users WHERE id=? AND role='user' AND deleted_at IS NULL", userId) ?? fail('NOT_FOUND', 'المستخدم غير موجود', 404);
  const s = creditSettings(db), limit = Number(b.limit_amount), status = b.status === 'frozen' ? 'frozen' : 'active';
  need(isInt(limit) && limit >= 0 && limit <= s.max_limit, 'INVALID', `السقف بين 0 و${usd(s.max_limit)}`);
  const gn = String(b.guarantor_name || '').trim(), gp = String(b.guarantor_phone || '').replace(/[\s-]/g, '');
  need(limit <= s.guarantor_over || (gn && /^\+?\d{9,15}$/.test(gp)), 'INVALID', `سقف أعلى من ${usd(s.guarantor_over)} يلزمه كفيل باسمه ورقم جواله`);
  run(db, `INSERT INTO credit_lines (user_id,limit_amount,guarantor_name,guarantor_phone,status,frozen_reason,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET limit_amount=excluded.limit_amount, guarantor_name=excluded.guarantor_name, guarantor_phone=excluded.guarantor_phone, status=excluded.status, frozen_reason=excluded.frozen_reason, note=excluded.note, updated_at=excluded.updated_at`,
    userId, limit, gn || null, gp || null, status, status === 'frozen' ? 'manual' : null, String(b.note || '').trim().slice(0, 200) || null, now, now);
  d.audit(db, user, 'credit.line', 'user', userId, { limit, status }, now);
  d.notify(db, userId, 'الشراء بالأجل', status === 'active' ? `سقف الشراء بالأجل لك ${usd(limit)}. اشترِ علفك من المركز وادفع عند بيع قطيعك.` : 'أُوقف الشراء بالأجل في حسابك مؤقتًا.', '#/credit', now);
  return creditStatus(db, userId, now);
}
export function listLines(db, user, now) {
  d.requireRole(user, 'manage');
  const lines = all(db, 'SELECT l.*, u.name, u.phone, u.account_type FROM credit_lines l JOIN users u ON u.id=l.user_id ORDER BY l.updated_at DESC')
    .map((l) => ({ ...l, ...creditStatus(db, l.user_id, now), suggested: suggestLimit(db, l.user_id, now) }));
  // مربّون وتجار مواشٍ باعوا في المنصة ولا سقف لهم بعد
  const cands = all(db, "SELECT u.id, u.name, u.phone, u.account_type FROM users u WHERE u.role='user' AND u.deleted_at IS NULL AND u.account_type IN ('breeder','sheep_trader','grain_trader') AND NOT EXISTS (SELECT 1 FROM credit_lines l WHERE l.user_id=u.id)")
    .map((u) => ({ ...u, suggested: suggestLimit(db, u.id, now) }));
  const prof = one(db, "SELECT COALESCE(SUM(CASE WHEN status='paid' THEN credit_price-cash_price END),0) earned, COALESCE(SUM(CASE WHEN status='open' THEN credit_price-cash_price END),0) expected, COALESCE(SUM(cash_price),0) sold FROM credit_buys");
  return { settings: creditSettings(db), lines, candidates: cands, owed_total: lines.reduce((t, l) => t + l.owed, 0), overdue_total: lines.filter((l) => l.overdue).length, profit: prof };
}

// يُستدعى من حجز العلف: يتحقق من السقف ويعيد الثمن الآجل
export function quoteCredit(db, userId, stock, total, now) {
  const line = one(db, 'SELECT * FROM credit_lines WHERE user_id=?', userId);
  need(line && line.status === 'active', 'NO_CREDIT', 'لا شراء بالأجل في حسابك. اطلبه من المركز.');
  need(!overdue(db, userId, now).length, 'NO_CREDIT', 'عليك أجل حلّ موعده. سدّده ليعود الشراء بالأجل.');
  need(one(db, 'SELECT owner_id FROM feed_centers WHERE id=?', stock.center_id).owner_id == null, 'NO_CREDIT', 'الشراء بالأجل من أصناف مراكز البيزار فقط، لا من مخزون التجار.');
  const s = creditSettings(db), price = Math.round((total * (10000 + (s.markups[stock.category] ?? s.markup_bps))) / 10000);
  const avail = line.limit_amount - outstanding(db, userId) - heldCredit(db, userId);
  need(price <= avail, 'NO_CREDIT', `المتاح لك بالأجل ${usd(Math.max(0, avail))}، وهذه الكمية بالأجل ${usd(price)}.`);
  return price;
}
// يُستدعى عند استلام حجز آجل: يُقيَّد دينًا يُستحق بعد مدة الأجل
export function openCreditBuy(db, o, now) {
  const s = creditSettings(db), st = one(db, 'SELECT product, bag_kg, unit FROM feed_stock WHERE id=?', o.stock_id);
  const due = now + s.term_days * DAY;
  run(db, 'INSERT OR IGNORE INTO credit_buys (user_id,feed_order_id,label,cash_price,credit_price,currency,due_at,created_at) VALUES (?,?,?,?,?,?,?,?)',
    o.user_id, o.id, `${st.product}: ${o.bags} ${st.unit === 'ton' ? 'طن' : `كيس ${st.bag_kg} كغ`}`, o.total, o.credit_total, o.currency, due, now);
  d.notify(db, o.user_id, 'استلمت بالأجل', `${usd(o.credit_total)} تُستحق في ${new Date(due).toISOString().slice(0, 10)}، أو تُخصم من ثمن أول بيع لك في المنصة قبلها.`, '#/credit', now);
}
// توزيع مبلغ على الديون الأقدم استحقاقًا أولًا
function allocate(db, userId, amount, source, ref, now) {
  let left = amount; const done = [];
  for (const b of all(db, "SELECT * FROM credit_buys WHERE user_id=? AND status='open' ORDER BY due_at, id", userId)) {
    if (left <= 0) break;
    const pay = Math.min(left, b.credit_price - b.paid); left -= pay;
    run(db, 'INSERT INTO credit_pays (credit_buy_id,amount,source,ref,created_at) VALUES (?,?,?,?,?)', b.id, pay, source, ref, now);
    run(db, `UPDATE credit_buys SET paid=paid+?, status=CASE WHEN paid+?>=credit_price THEN 'paid' ELSE 'open' END, paid_at=CASE WHEN paid+?>=credit_price THEN ? ELSE paid_at END WHERE id=?`, pay, pay, pay, now, b.id);
    done.push(b.label);
  }
  // سُدّد المتأخر كله: يعود الشراء بالأجل إن كان أُوقف بسبب التأخير
  if (!overdue(db, userId, now).length) run(db, "UPDATE credit_lines SET status='active', frozen_reason=NULL WHERE user_id=? AND status='frozen' AND frozen_reason='overdue'", userId);
  return { paid: amount - left, labels: done };
}
// من ثمن البيع: يُستدعى داخل معاملة تحويل ثمن البضاعة للبائع
export function collectFromSale(db, sellerId, available, currency, ref, now) {
  const owed = outstanding(db, sellerId);
  if (!owed || available <= 0 || currency !== 'USD') return 0;
  const pay = Math.min(owed, available);
  d.moveFunds(db, sellerId, currency, -pay, 'credit_repay', `${ref}:credit-out`, now);
  d.moveFunds(db, fundId(db), currency, pay, 'credit_repay', `${ref}:credit-in`, now);
  const r = allocate(db, sellerId, pay, 'sale', ref, now);
  d.notify(db, sellerId, 'سداد من ثمن بيعك', `خُصم ${usd(r.paid)} من ثمن البيع سدادًا لمشترياتك الآجلة. ${outstanding(db, sellerId) ? `بقي عليك ${usd(outstanding(db, sellerId))}.` : 'لم يبقَ عليك شيء.'}`, '#/credit', now);
  return pay;
}
// نقدًا في المركز أو من الكفيل
export function cashPay(db, user, userId, b, now) {
  d.requireRole(user, 'money');
  const amount = Number(b.amount), idem = String(b.idem || ''), src = b.source === 'guarantor' ? 'guarantor' : 'cash';
  need(isInt(amount) && amount > 0, 'INVALID', 'المبلغ غير صحيح'); need(idem.length >= 4, 'INVALID', 'مفتاح الطلب مفقود');
  if (one(db, 'SELECT 1 FROM credit_pays WHERE ref=?', `cash:${idem}`)) return { duplicate: true };
  const owed = outstanding(db, userId);
  need(owed > 0 && amount <= owed, 'INVALID', `المستحق ${usd(owed)}`);
  return tx(db, () => {
    d.moveFunds(db, fundId(db), 'USD', amount, 'credit_cash', `credit-cash:${idem}`, now);
    const r = allocate(db, userId, amount, src, `cash:${idem}`, now);
    d.audit(db, user, 'credit.cash', 'user', userId, { amount, src }, now);
    d.notify(db, userId, 'سُجّل سدادك', `استلم المركز ${usd(amount)}${src === 'guarantor' ? ' من كفيلك' : ''} سدادًا لمشترياتك الآجلة.`, '#/credit', now);
    return { ok: true, ...r };
  });
}
// كل ساعة: ما حلّ أجله ولم يُسدَّد يوقف الشراء بالأجل، ويُبلَّغ المربي والإدارة مرة واحدة. لا غرامة
export function runCredit(db, now) {
  for (const b of all(db, "SELECT * FROM credit_buys WHERE status='open' AND due_at<? AND overdue_notified=0", now)) {
    run(db, 'UPDATE credit_buys SET overdue_notified=1 WHERE id=?', b.id);
    run(db, "UPDATE credit_lines SET status='frozen', frozen_reason='overdue' WHERE user_id=? AND status='active'", b.user_id);
    const l = one(db, 'SELECT * FROM credit_lines WHERE user_id=?', b.user_id), u = one(db, 'SELECT name FROM users WHERE id=?', b.user_id);
    d.notify(db, b.user_id, 'حلّ موعد مشترياتك الآجلة', `${b.label}: بقي ${usd(b.credit_price - b.paid)}. توقف الشراء بالأجل حتى السداد، بلا أي غرامة. سدّد نقدًا في المركز أو من ثمن بيعك.`, '#/credit', now);
    for (const s of all(db, "SELECT id FROM users WHERE role IN ('admin','accountant')")) d.notify(db, s.id, 'أجل متأخر', `${u.name}: ${usd(b.credit_price - b.paid)} حلّ موعدها.${l?.guarantor_name ? ` الكفيل: ${l.guarantor_name}.` : ''}`, '#/credit', now);
  }
}
