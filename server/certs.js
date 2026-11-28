// شهادة ملكية الحصص لكل مشارك، ووثيقة ملكية الأصل لكل فرصة.
// الشهادة تصدر برقم تسلسلي ورمز تحقق؛ إن تغيّر عدد حصص صاحبها (شراء أو بيع) تُلغى القديمة وتصدر جديدة،
// ويستطيع أي أحد التحقق من الرمز في صفحة عامة لا تكشف إلا الاسم مختصرًا وعدد الحصص.
import { createHmac, randomBytes } from 'node:crypto';
import * as d from './domain.js';

export const CERT_SCHEMA = `
CREATE TABLE IF NOT EXISTS share_certs (
  id INTEGER PRIMARY KEY,
  serial TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  shares INTEGER NOT NULL,
  cost INTEGER NOT NULL,
  issued_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS share_certs_holder ON share_certs(opportunity_id, user_id, revoked_at);`;

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
function secret(db) {
  let s = one(db, "SELECT value FROM settings WHERE key='cert_secret'")?.value;
  if (!s) { s = randomBytes(24).toString('hex'); db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('cert_secret',?)").run(s); }
  return s;
}
// الاسم مختصرًا للعامة: «ليلى خ.»
export const maskName = (n) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p.at(-1)[0]}.` : p[0] || '—'; };
const holding = (db, oppId, userId) => one(db, "SELECT COALESCE(SUM(shares),0) n, COALESCE(SUM(shares * COALESCE(unit_cost, (SELECT share_price FROM opportunities WHERE id=?))),0) cost, MIN(created_at) since FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed'", oppId, oppId, userId);

// شهادة صاحب الحصص الحالية: تصدر أول مرة، وتُجدَّد إن تغيّر عدد الحصص
export function shareCertificate(db, user, oppId, now) {
  if (!user) fail('AUTH', 'سجّل الدخول', 401);
  const o = one(db, 'SELECT o.*, a.code asset_code, a.kind asset_kind, a.quantity_milli, a.unit, a.location FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.id=?', oppId) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);
  const h = holding(db, oppId, user.id);
  if (!h.n) fail('NOT_FOUND', 'لا تملك حصصًا مؤكدة في هذه الفرصة', 404);
  let c = one(db, 'SELECT * FROM share_certs WHERE opportunity_id=? AND user_id=? AND revoked_at IS NULL ORDER BY id DESC LIMIT 1', oppId, user.id);
  if (!c || c.shares !== h.n) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (c) db.prepare('UPDATE share_certs SET revoked_at=? WHERE id=?').run(now, c.id);
      const n = one(db, 'SELECT COUNT(*) n FROM share_certs WHERE opportunity_id=?', oppId).n + 1;
      const serial = `${o.asset_code}-${String(n).padStart(4, '0')}`;
      const code = createHmac('sha256', secret(db)).update(`${serial}:${user.id}:${h.n}:${now}`).digest('hex').slice(0, 12).toUpperCase();
      const id = db.prepare('INSERT INTO share_certs (serial,code,opportunity_id,user_id,shares,cost,issued_at) VALUES (?,?,?,?,?,?,?)').run(serial, code, oppId, user.id, h.n, h.cost, now).lastInsertRowid;
      db.exec('COMMIT');
      c = one(db, 'SELECT * FROM share_certs WHERE id=?', id);
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const u = one(db, 'SELECT name, phone FROM users WHERE id=?', user.id);
  return {
    serial: c.serial, code: c.code, issued_at: c.issued_at, since: h.since,
    holder: u.name, phone_masked: u.phone ? `${u.phone.slice(0, 3)}****${u.phone.slice(-3)}` : null,
    shares: c.shares, shares_total: o.shares_total, pct_bps: Math.round((c.shares / o.shares_total) * 10000), cost: c.cost, currency: o.currency,
    opportunity: { id: o.id, title: o.title, status: o.status, asset_code: o.asset_code, asset_kind: o.asset_kind, quantity_milli: o.quantity_milli, unit: o.unit, location: o.location, manager: o.manager, distribution_rule: o.distribution_rule },
    history: all(db, 'SELECT serial, shares, issued_at, revoked_at FROM share_certs WHERE opportunity_id=? AND user_id=? ORDER BY id DESC LIMIT 6', oppId, user.id),
  };
}

// التحقق العام من شهادة برمزها
export function verifyCertificate(db, code) {
  const c = one(db, 'SELECT c.*, u.name, o.title, o.shares_total, a.code asset_code FROM share_certs c JOIN users u ON u.id=c.user_id JOIN opportunities o ON o.id=c.opportunity_id JOIN assets a ON a.id=o.asset_id WHERE c.code=?', String(code || '').trim().toUpperCase());
  if (!c) return { valid: false };
  return { valid: !c.revoked_at, revoked_at: c.revoked_at, serial: c.serial, holder: maskName(c.name), shares: c.shares, shares_total: c.shares_total, title: c.title, asset_code: c.asset_code, opportunity_id: c.opportunity_id, issued_at: c.issued_at };
}

// وثيقة ملكية الأصل: ما يثبت أن الأصل اشتُري باسم الفرصة، ووزنه، وشهاداته، ومكان حفظه
export function assetDocument(db, oppId) {
  const o = one(db, 'SELECT o.*, a.code asset_code, a.kind asset_kind, a.title asset_title, a.quantity_milli, a.unit, a.location, a.status asset_status, a.weight_gross_kg, a.weight_tare_kg, a.weight_net_kg, a.inspection FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.id=?', oppId) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);
  const ev = (s) => one(db, 'SELECT at FROM opportunity_events WHERE opportunity_id=? AND status=? ORDER BY id LIMIT 1', oppId, s)?.at ?? null;
  const proofs = all(db, "SELECT p.id, p.kind, p.title, p.note, p.count_n, p.weight_g, p.created_at FROM asset_proofs p WHERE p.opportunity_id=? AND p.kind IN ('purchase','weigh','vet','count') ORDER BY p.created_at, p.id", oppId)
    .map((p) => ({ ...p, files: all(db, 'SELECT kind, file FROM proof_files WHERE proof_id=? ORDER BY id', p.id).map((f) => ({ kind: f.kind, url: `/proof/${f.file}` })) }));
  const holders = one(db, "SELECT COUNT(DISTINCT user_id) n, COALESCE(SUM(shares),0) s FROM reservations WHERE opportunity_id=? AND status='confirmed'", oppId);
  return {
    opportunity: { id: o.id, title: o.title, status: o.status, currency: o.currency, shares_total: o.shares_total, share_price: o.share_price, manager: o.manager, sale_method: o.sale_method, distribution_rule: o.distribution_rule },
    asset: { code: o.asset_code, kind: o.asset_kind, title: o.asset_title, quantity_milli: o.quantity_milli, unit: o.unit, location: o.location, status: o.asset_status, cost: o.asset_cost,
      weight_gross_kg: o.weight_gross_kg, weight_tare_kg: o.weight_tare_kg, weight_net_kg: o.weight_net_kg, inspection: o.inspection },
    dates: { funded: ev('funded'), purchased: ev('asset_purchased'), holding: ev('holding') },
    holders: holders.n, shares_held: holders.s, proofs,
  };
}
