// النمو والمكافآت: نماذج الاستثمار التلقائي، إعادة استثمار الأرباح، البداية السريعة، افتراضات حاسبة النمو،
// والإحالات ومسابقة توقع الأسعار الفصلية (بنقاط، لا بمال).
import { createHmac } from 'node:crypto';
import * as d from './domain.js';

export const GROW_SCHEMA = `
CREATE TABLE IF NOT EXISTS auto_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  reinvest TEXT NOT NULL DEFAULT 'off' CHECK (reinvest IN ('off','profit','all')),
  model TEXT NOT NULL DEFAULT 'any', since INTEGER, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reinvest_runs (
  distribution_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, amount INTEGER NOT NULL,
  invested INTEGER NOT NULL DEFAULT 0, note TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ref_codes (user_id INTEGER PRIMARY KEY REFERENCES users(id), code TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS referrals (
  referee_id INTEGER PRIMARY KEY REFERENCES users(id), referrer_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL, rewarded_at INTEGER
);
CREATE TABLE IF NOT EXISTS reward_points (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), points INTEGER NOT NULL,
  reason TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS contests (
  id INTEGER PRIMARY KEY, quarter TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES bulletin_items(id),
  start_price INTEGER NOT NULL, closes_at INTEGER NOT NULL, settles_at INTEGER NOT NULL,
  actual INTEGER, settled_at INTEGER, UNIQUE (quarter, item_id)
);
CREATE TABLE IF NOT EXISTS predictions (
  contest_id INTEGER NOT NULL REFERENCES contests(id), user_id INTEGER NOT NULL REFERENCES users(id),
  price INTEGER NOT NULL, created_at INTEGER NOT NULL, rank INTEGER, points INTEGER,
  PRIMARY KEY (contest_id, user_id)
);`;

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
const isInt = Number.isInteger;
const usd = (c) => `${(c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} $`;

// ───────── نماذج المحافظ: نسب التوزيع على الأقسام ─────────
export const GROUPS = { grain: ['grain', 'feed'], sheep: ['sheep', 'livestock'], oil: ['oil'] };
export const GROUP_NAMES = { grain: 'الحبوب والأعلاف', sheep: 'المواشي', oil: 'زيت الزيتون' };
export const MODELS = {
  balanced: { name: 'متوازن', desc: 'يوزّع المبلغ على الأقسام الثلاثة، فلا يعتمد على سوق واحد.', w: { grain: 40, sheep: 40, oil: 20 } },
  growth: { name: 'نمو', desc: 'وزن أكبر للمواشي، دوراتها أقصر وعائدها وتقلّبها أعلى.', w: { sheep: 60, grain: 30, oil: 10 } },
  steady: { name: 'هادئ', desc: 'حبوب وزيت، تتحرك أسعارها أبطأ من المواشي.', w: { grain: 70, oil: 30 } },
  livestock: { name: 'مواشٍ فقط', desc: 'كل المبلغ في فرص التسمين والقطعان.', w: { sheep: 100 } },
};
const weightsOf = (model) => (MODELS[model]?.w ?? (GROUPS[model] ? { [model]: 100 } : { any: 100 }));
export const modelName = (m) => MODELS[m]?.name ?? GROUP_NAMES[m] ?? 'أي فرصة';

// فرص مفتوحة لقسم، الأقرب إغلاقًا أولًا
function openOpps(db, group, now) {
  const kinds = group === 'any' ? null : GROUPS[group];
  return all(db, `SELECT o.*, a.kind asset_kind FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.status='open' AND o.funding_deadline>? ${kinds ? `AND a.kind IN (${kinds.map(() => '?').join(',')})` : ''} ORDER BY o.funding_deadline, o.id`, now, ...(kinds || []))
    .map((o) => ({ ...o, avail: d.availableShares(db, o.id, now) })).filter((o) => o.avail > 0);
}
// يوزّع مبلغًا على الأقسام حسب النموذج. dry=true يعيد الخطة دون تنفيذ
export function investSplit(db, user, amount, model, now, idem, { dry = false } = {}) {
  const w = weightsOf(model), keys = Object.keys(w), sumW = keys.reduce((t, k) => t + w[k], 0);
  let bal = dry ? Infinity : d.balance(db, user.id, 'USD'), left = amount;
  const buys = [], taken = new Map(), skipped = [];
  const buyIn = (group, budget) => {
    let spent = 0;
    for (const o of openOpps(db, group, now)) {
      const avail = o.avail - (taken.get(o.id) || 0), n = Math.min(Math.floor((budget - spent) / o.share_price), avail, Math.floor(Math.min(bal, budget - spent) / o.share_price));
      if (n < 1) continue;
      buys.push({ opportunity_id: o.id, title: o.title, group, shares: n, price: o.share_price, cost: n * o.share_price });
      taken.set(o.id, (taken.get(o.id) || 0) + n); spent += n * o.share_price; bal -= n * o.share_price;
      if (budget - spent < o.share_price) break;
    }
    return spent;
  };
  for (const k of keys) { const part = Math.floor((amount * w[k]) / sumW), s = buyIn(k, part); left -= s; if (s < part && k !== 'any') skipped.push(k); }
  if (left > 0 && keys[0] !== 'any') left -= buyIn('any', left); // ما لم يجد فرصة في قسمه يذهب لأقرب فرصة مفتوحة
  if (!dry) {
    buys.forEach((b, i) => { const r = d.reserveShares(db, user, b.opportunity_id, b.shares, `${idem}:${i}`, now); d.confirmReservation(db, user, r.id, now); });
  }
  return { buys, invested: amount - left, unused: left, skipped: skipped.map((k) => GROUP_NAMES[k]) };
}

// ───────── البداية السريعة: مبلغ واحد على عدة فرص الآن ─────────
export function quickStart(db, user, b, now) {
  d.requireUser(user);
  const amount = Number(b.amount), model = String(b.model || 'balanced');
  need(isInt(amount) && amount >= 50_00, 'INVALID', 'أقل مبلغ للبداية السريعة 50 $');
  need(MODELS[model] || model === 'any', 'INVALID', 'اختر نموذجًا');
  const dry = !!b.preview;
  if (!dry) { need(typeof b.idem === 'string' && b.idem.length >= 8, 'INVALID', 'مفتاح الطلب مفقود'); need(d.balance(db, user.id, 'USD') >= amount, 'NO_FUNDS', 'رصيدك لا يكفي لهذا المبلغ. اشحن محفظتك أو أنقص المبلغ.'); }
  if (!dry && one(db, "SELECT 1 FROM reservations WHERE user_id=? AND idem_key LIKE ?", user.id, `qs:${b.idem}:%`)) return { duplicate: true };
  const r = investSplit(db, user, amount, model, now, `qs:${b.idem}`, { dry });
  if (!dry) { need(r.buys.length, 'NO_OPPS', 'لا فرص مفتوحة تناسب هذا المبلغ الآن.'); d.audit(db, user, 'grow.quickstart', 'user', user.id, { amount, model, invested: r.invested }, now); }
  return r;
}

// ───────── إعادة استثمار الأرباح ─────────
export function getAuto(db, user) {
  d.requireUser(user);
  const s = one(db, 'SELECT * FROM auto_settings WHERE user_id=?', user.id) ?? { reinvest: 'off', model: 'any' };
  return { ...s, model_name: modelName(s.model), runs: all(db, 'SELECT r.*, o.title FROM reinvest_runs r JOIN distributions x ON x.id=r.distribution_id JOIN opportunities o ON o.id=x.opportunity_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 10', user.id) };
}
export function setAuto(db, user, b, now) {
  d.requireUser(user);
  const reinvest = String(b.reinvest || 'off'), model = String(b.model || 'any');
  need(['off', 'profit', 'all'].includes(reinvest), 'INVALID', 'اختيار غير صحيح');
  need(model === 'any' || MODELS[model] || GROUPS[model], 'INVALID', 'اختر نموذجًا');
  const cur = one(db, 'SELECT * FROM auto_settings WHERE user_id=?', user.id);
  const since = reinvest === 'off' ? null : cur?.reinvest !== 'off' && cur?.since ? cur.since : now; // لا يُعاد استثمار توزيعات سبقت التفعيل
  run(db, 'INSERT INTO auto_settings (user_id,reinvest,model,since,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET reinvest=excluded.reinvest, model=excluded.model, since=excluded.since, updated_at=excluded.updated_at', user.id, reinvest, model, since, now);
  d.audit(db, user, 'grow.reinvest', 'user', user.id, { reinvest, model }, now);
  return getAuto(db, user);
}
export function runReinvest(db, now) {
  const due = all(db, `SELECT x.*, s.reinvest, s.model FROM distributions x JOIN auto_settings s ON s.user_id=x.user_id
    WHERE s.reinvest<>'off' AND x.created_at>=s.since AND NOT EXISTS (SELECT 1 FROM reinvest_runs r WHERE r.distribution_id=x.id)`);
  for (const x of due) {
    const user = one(db, 'SELECT * FROM users WHERE id=? AND deleted_at IS NULL', x.user_id), title = one(db, 'SELECT title FROM opportunities WHERE id=?', x.opportunity_id).title;
    const amount = x.reinvest === 'all' ? x.payout : Math.max(0, x.payout - x.cost);
    let invested = 0, note;
    try {
      if (!user) note = 'الحساب غير موجود';
      else if (amount <= 0) note = `لا ربح في «${title}» يُعاد استثماره.`;
      else {
        const r = investSplit(db, user, Math.min(amount, d.balance(db, user.id, 'USD')), x.model, now, `ri:${x.id}`);
        invested = r.invested;
        note = r.buys.length ? `أُعيد استثمار ${usd(invested)} من «${title}» في: ${r.buys.map((b) => `${b.title} (${b.shares} حصة)`).join('، ')}.${r.unused >= 100 ? ` بقي ${usd(r.unused)} في محفظتك.` : ''}`
          : `لم نجد فرصة مفتوحة بسعر حصة ضمن ${usd(amount)}، فبقي المبلغ في محفظتك.`;
      }
    } catch (e) { note = `تعذّرت إعادة الاستثمار: ${e.message}`; }
    run(db, 'INSERT INTO reinvest_runs (distribution_id,user_id,amount,invested,note,created_at) VALUES (?,?,?,?,?,?)', x.id, x.user_id, amount, invested, note, now);
    if (user) d.notify(db, user.id, 'إعادة استثمار الأرباح', note, '#/grow', now);
  }
}
// خطط شهرية بنموذج (kind = m:<model>)
export function runModelPlans(db, now) {
  const t = new Date(now + 3 * 3600_000), month = `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`, day = t.getUTCDate();
  for (const p of all(db, "SELECT * FROM invest_plans WHERE status='active' AND kind LIKE 'm:%' AND day<=? AND (last_month IS NULL OR last_month<>?)", day, month)) {
    const user = one(db, 'SELECT * FROM users WHERE id=? AND deleted_at IS NULL', p.user_id), model = p.kind.slice(2);
    let note;
    try {
      if (!user) note = 'الحساب غير موجود';
      else { const r = investSplit(db, user, p.amount, model, now, `plan:${p.id}:${month}`);
        note = r.buys.length ? `نموذج «${modelName(model)}»: ${r.buys.map((b) => `${b.title} (${b.shares} حصة)`).join('، ')}، بـ ${usd(r.invested)}.` : `لم يُشترَ شيء هذا الشهر: لا فرص مناسبة أو الرصيد لا يكفي. لم يُخصم شيء.`; }
    } catch (e) { note = `تعذّر تنفيذ الخطة هذا الشهر: ${e.message}`; }
    run(db, 'UPDATE invest_plans SET last_month=?, last_note=? WHERE id=?', month, note, p.id);
    if (user) d.notify(db, user.id, 'الاستثمار الشهري', note, '#/grow', now);
  }
}

// ───────── افتراضات حاسبة النمو: من نتائج الفرص المكتملة فعلًا ─────────
export function growAssumptions(db, now) {
  const rows = all(db, "SELECT o.*, a.kind FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.status='distributed'").map((o) => {
    const paid = one(db, 'SELECT COALESCE(SUM(payout),0) p, COALESCE(SUM(shares),0) s FROM distributions WHERE opportunity_id=?', o.id);
    const ev = (st) => one(db, 'SELECT at FROM opportunity_events WHERE opportunity_id=? AND status=? ORDER BY id LIMIT 1', o.id, st)?.at;
    const per = paid.s ? paid.p / paid.s : o.share_price, a = ev('funded') ?? o.created_at, b = ev('distributed') ?? ev('sold') ?? now;
    return { group: Object.keys(GROUPS).find((g) => GROUPS[g].includes(o.kind)) ?? 'grain', ret: (per - o.share_price) / o.share_price, days: Math.max(7, Math.round((b - a) / 86_400_000)) };
  });
  const stat = (list) => list.length ? { n: list.length, avg_bps: Math.round((list.reduce((t, r) => t + r.ret, 0) / list.length) * 10000), best_bps: Math.round(Math.max(...list.map((r) => r.ret)) * 10000),
    worst_bps: Math.round(Math.min(...list.map((r) => r.ret)) * 10000), avg_days: Math.round(list.reduce((t, r) => t + r.days, 0) / list.length) } : null;
  return { overall: stat(rows), groups: Object.fromEntries(Object.keys(GROUPS).map((g) => [g, stat(rows.filter((r) => r.group === g))])), models: MODELS, group_names: GROUP_NAMES };
}

// ───────── الإحالات والنقاط ─────────
const REF_POINTS = { referrer: 500, referee: 250 }, CONTEST_POINTS = [1000, 500, 250], JOIN_POINTS = 50;
function secret(db) { return one(db, "SELECT value FROM settings WHERE key='cert_secret'")?.value || 'albizar'; }
export function refCode(db, userId) {
  let c = one(db, 'SELECT code FROM ref_codes WHERE user_id=?', userId)?.code;
  if (!c) { c = createHmac('sha256', secret(db)).update(`ref:${userId}`).digest('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase(); run(db, 'INSERT OR IGNORE INTO ref_codes (user_id,code) VALUES (?,?)', userId, c); c = one(db, 'SELECT code FROM ref_codes WHERE user_id=?', userId).code; }
  return c;
}
export function linkReferral(db, refereeId, code, now) {
  const r = one(db, 'SELECT user_id FROM ref_codes WHERE code=?', String(code || '').trim().toUpperCase());
  if (!r || r.user_id === refereeId) return false;
  run(db, 'INSERT OR IGNORE INTO referrals (referee_id,referrer_id,created_at) VALUES (?,?,?)', refereeId, r.user_id, now);
  return true;
}
const award = (db, userId, points, reason, ref, now) => run(db, 'INSERT OR IGNORE INTO reward_points (user_id,points,reason,ref,created_at) VALUES (?,?,?,?,?)', userId, points, reason, ref, now).changes > 0;
// المكافأة بعد أول مشاركة مؤكدة للصديق، لا بمجرد التسجيل
export function runReferrals(db, now) {
  for (const r of all(db, "SELECT f.*, u.name FROM referrals f JOIN users u ON u.id=f.referee_id WHERE f.rewarded_at IS NULL AND EXISTS (SELECT 1 FROM reservations x WHERE x.user_id=f.referee_id AND x.status='confirmed')")) {
    award(db, r.referrer_id, REF_POINTS.referrer, `دعوة ${r.name.split(' ')[0]}: أول مشاركة له`, `ref:${r.referee_id}:a`, now);
    award(db, r.referee_id, REF_POINTS.referee, 'مكافأة الانضمام بدعوة', `ref:${r.referee_id}:b`, now);
    run(db, 'UPDATE referrals SET rewarded_at=? WHERE referee_id=?', now, r.referee_id);
    d.notify(db, r.referrer_id, 'مكافأة دعوة', `انضم ${r.name.split(' ')[0]} وأكّد أول مشاركة، فأُضيفت لك ${REF_POINTS.referrer} نقطة.`, '#/rewards', now);
  }
}

// ───────── مسابقة التوقع الفصلية: سعر خروف العواس والشعير في نشرة آخر يوم من الفصل ─────────
const CONTEST_ITEMS = ['خروف عواس', 'شعير'];
const quarterOf = (now) => { const t = new Date(now + 3 * 3600_000), y = t.getUTCFullYear(), q = Math.floor(t.getUTCMonth() / 3);
  const end = Date.UTC(y, q * 3 + 3, 1) - 3 * 3600_000; // منتصف ليل نهاية الفصل بتوقيت دمشق
  return { key: `${y}-Q${q + 1}`, end, label: `الربع ${['الأول', 'الثاني', 'الثالث', 'الرابع'][q]} ${y}` }; };
export function ensureContests(db, now) {
  const q = quarterOf(now);
  for (const name of CONTEST_ITEMS) {
    const it = one(db, 'SELECT * FROM bulletin_items WHERE name=? AND active=1 ORDER BY sort, id LIMIT 1', name);
    if (it) run(db, 'INSERT OR IGNORE INTO contests (quarter,item_id,start_price,closes_at,settles_at) VALUES (?,?,?,?,?)', q.key, it.id, it.price, q.end - 14 * 86_400_000, q.end);
  }
}
export function settleContests(db, now) {
  for (const c of all(db, 'SELECT * FROM contests WHERE settled_at IS NULL AND settles_at<=?', now)) {
    const actual = one(db, 'SELECT price FROM bulletin_items WHERE id=?', c.item_id).price, name = one(db, 'SELECT name FROM bulletin_items WHERE id=?', c.item_id).name;
    const ps = all(db, 'SELECT * FROM predictions WHERE contest_id=? ORDER BY ABS(price-?), created_at', c.id, actual);
    ps.forEach((p, i) => { const pts = (CONTEST_POINTS[i] ?? 0) + JOIN_POINTS;
      run(db, 'UPDATE predictions SET rank=?, points=? WHERE contest_id=? AND user_id=?', i + 1, pts, c.id, p.user_id);
      award(db, p.user_id, pts, `مسابقة ${name} ${c.quarter}: المركز ${i + 1}`, `contest:${c.id}:${p.user_id}`, now);
      d.notify(db, p.user_id, 'نتيجة مسابقة التوقع', `سعر ${name} في نهاية الفصل ${actual.toLocaleString('en-US')} ل.س. توقعك ${p.price.toLocaleString('en-US')}، فجئت في المركز ${i + 1} وكسبت ${pts} نقطة.`, '#/rewards', now); });
    run(db, 'UPDATE contests SET actual=?, settled_at=? WHERE id=?', actual, now, c.id);
  }
}
export function predict(db, user, contestId, b, now) {
  d.requireUser(user);
  const c = one(db, 'SELECT * FROM contests WHERE id=?', contestId) ?? fail('NOT_FOUND', 'المسابقة غير موجودة', 404);
  need(now < c.closes_at, 'CLOSED', 'أُغلق باب التوقع لهذا الفصل. انتظر الفصل القادم.');
  const price = Math.round(Number(b.price));
  need(isInt(price) && price > 0 && price < c.start_price * 5, 'INVALID', 'اكتب سعرًا معقولًا بالليرة السورية');
  run(db, 'INSERT INTO predictions (contest_id,user_id,price,created_at) VALUES (?,?,?,?) ON CONFLICT(contest_id,user_id) DO UPDATE SET price=excluded.price, created_at=excluded.created_at', c.id, user.id, price, now);
  return { ok: true };
}
export function rewards(db, user, now) {
  d.requireUser(user);
  ensureContests(db, now);
  const q = quarterOf(now), code = refCode(db, user.id);
  const contests = all(db, 'SELECT c.*, i.name, i.unit, i.price now_price FROM contests c JOIN bulletin_items i ON i.id=c.item_id ORDER BY c.settles_at DESC, c.id LIMIT 6').map((c) => {
    const mine = one(db, 'SELECT price, rank, points FROM predictions WHERE contest_id=? AND user_id=?', c.id, user.id);
    const top = c.settled_at ? all(db, 'SELECT p.price, p.rank, u.name FROM predictions p JOIN users u ON u.id=p.user_id WHERE p.contest_id=? ORDER BY p.rank LIMIT 3', c.id).map((t) => ({ ...t, name: t.name.split(' ')[0] })) : [];
    return { id: c.id, quarter: c.quarter, name: c.name, unit: c.unit, start_price: c.start_price, now_price: c.now_price, closes_at: c.closes_at, settles_at: c.settles_at, actual: c.actual, settled: !!c.settled_at,
      entries: one(db, 'SELECT COUNT(*) n FROM predictions WHERE contest_id=?', c.id).n, mine, top };
  });
  return {
    points: one(db, 'SELECT COALESCE(SUM(points),0) n FROM reward_points WHERE user_id=?', user.id).n,
    history: all(db, 'SELECT points, reason, created_at FROM reward_points WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT 20', user.id),
    code, rules: { ...REF_POINTS, contest: CONTEST_POINTS, join: JOIN_POINTS },
    referrals: all(db, 'SELECT f.created_at, f.rewarded_at, u.name FROM referrals f JOIN users u ON u.id=f.referee_id WHERE f.referrer_id=? ORDER BY f.created_at DESC', user.id).map((r) => ({ ...r, name: r.name.split(' ')[0] })),
    quarter: q.label, contests,
  };
}
