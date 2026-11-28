// إثبات وجود الأصل وسجل أداء الفرص.
// كل فرصة لها سجل تحديثات من فريق التشغيل: فاتورة الشراء، الوزن، المعاينة الدورية، الجرد، البيع.
// كل تحديث فيه قراءات (العدد، الوزن) وملفات (صور، فيديو، PDF)، ويصل إشعارًا لمن يملك حصة أو يتابع الفرصة.
import * as d from './domain.js';
import { valuation } from './stake.js';

export const PROOF_SCHEMA = `
CREATE TABLE IF NOT EXISTS asset_proofs (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  kind TEXT NOT NULL CHECK (kind IN ('purchase','weigh','vet','inspect','count','sale','other')),
  title TEXT NOT NULL, note TEXT,
  count_n INTEGER, weight_g INTEGER,
  by_id INTEGER REFERENCES users(id), created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS asset_proofs_opp ON asset_proofs(opportunity_id, created_at);
CREATE TABLE IF NOT EXISTS proof_files (
  id INTEGER PRIMARY KEY,
  proof_id INTEGER NOT NULL REFERENCES asset_proofs(id),
  kind TEXT NOT NULL CHECK (kind IN ('image','video','pdf')),
  mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
);`;

export const PROOF_KINDS = { purchase: 'فاتورة وشراء', weigh: 'وزن وشهادة ميزان', vet: 'شهادة بيطرية', inspect: 'معاينة دورية', count: 'جرد وعدّ', sale: 'بيع وتسليم', other: 'تحديث' };
const TYPES = {
  'image/jpeg': ['image', '.jpg'], 'image/png': ['image', '.png'], 'image/webp': ['image', '.webp'],
  'video/mp4': ['video', '.mp4'], 'video/quicktime': ['video', '.mov'], 'video/webm': ['video', '.webm'],
  'application/pdf': ['pdf', '.pdf'],
};
const LIMIT = { image: 8 << 20, video: 60 << 20, pdf: 10 << 20 };
const MAX_FILES = 12;

const q = (db, sql, ...a) => db.prepare(sql).all(...a);
const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const opp = (db, id) => one(db, 'SELECT * FROM opportunities WHERE id=?', id) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);
const kg = (g) => `${(g / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} كغ`;
export const readings = (p) => [p.count_n != null && `العدد ${p.count_n.toLocaleString('en-US')}`, p.weight_g != null && `الوزن ${kg(p.weight_g)}`,
  p.count_n && p.weight_g != null && `المتوسط ${kg(Math.round(p.weight_g / p.count_n))}`].filter(Boolean).join('، ');

// من يملك حصة مؤكدة أو يتابع الفرصة
const audience = (db, oppId) => q(db, "SELECT user_id u FROM opp_watch WHERE opportunity_id=? UNION SELECT user_id u FROM reservations WHERE opportunity_id=? AND status='confirmed'", oppId, oppId).map((r) => r.u);

export function addProof(db, user, oppId, b, now) {
  d.requireRole(user, 'weigh');
  const o = opp(db, oppId);
  if (o.status === 'draft') fail('BAD_STATE', 'انشر الفرصة أولًا');
  const kind = String(b.kind || ''), title = String(b.title || '').trim(), note = String(b.note || '').trim();
  if (!PROOF_KINDS[kind]) fail('INVALID', 'اختر نوع التحديث');
  if (!title || title.length > 120) fail('INVALID', 'اكتب عنوانًا قصيرًا للتحديث');
  if (note.length > 1500) fail('INVALID', 'الملاحظة طويلة');
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const count = num(b.count), weight = num(b.weight_kg);
  if (count != null && !(Number.isInteger(count) && count >= 0 && count < 1e7)) fail('INVALID', 'العدد غير صحيح');
  if (weight != null && !(weight >= 0 && weight < 1e8)) fail('INVALID', 'الوزن غير صحيح');
  const p = { count_n: count, weight_g: weight == null ? null : Math.round(weight * 1000) };
  const id = Number(db.prepare('INSERT INTO asset_proofs (opportunity_id,kind,title,note,count_n,weight_g,by_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(oppId, kind, title, note || null, p.count_n, p.weight_g, user.id, now).lastInsertRowid);
  d.audit(db, user, 'proof.add', 'opportunity', oppId, { proof: id, kind }, now);
  const r = readings(p);
  for (const u of audience(db, oppId)) d.notify(db, u, `تحديث على الأصل: ${o.title}`, `${PROOF_KINDS[kind]}: ${title}${r ? `. ${r}` : ''}`, `#/opps/${oppId}`, now);
  return { id };
}

// نوع الملف وحدّه، لأي ملف إثبات (تسليم أو اعتراض)
export function proofSlotFor(mime) {
  const t = TYPES[String(mime ?? '').split(';')[0].trim().toLowerCase()] ?? fail('INVALID', 'نوع الملف غير مقبول. الصور JPG أو PNG أو WEBP، والفيديو MP4 أو MOV أو WEBM، والمستندات PDF.');
  return { kind: t[0], ext: t[1], mime: Object.keys(TYPES).find((k) => TYPES[k] === t), max: LIMIT[t[0]], max_s: 600 };
}
export function proofSlot(db, user, proofId, mime) {
  d.requireRole(user, 'weigh');
  const p = one(db, 'SELECT * FROM asset_proofs WHERE id=?', proofId) ?? fail('NOT_FOUND', 'التحديث غير موجود', 404);
  const t = TYPES[String(mime ?? '').split(';')[0].trim().toLowerCase()] ?? fail('INVALID', 'نوع الملف غير مقبول. الصور JPG أو PNG أو WEBP، والفيديو MP4 أو MOV أو WEBM، والمستندات PDF.');
  if (one(db, 'SELECT COUNT(*) n FROM proof_files WHERE proof_id=?', proofId).n >= MAX_FILES) fail('LIMIT', `أقصى عدد للملفات في التحديث الواحد ${MAX_FILES}.`);
  return { kind: t[0], ext: t[1], mime: Object.keys(TYPES).find((k) => TYPES[k] === t), max: LIMIT[t[0]], max_s: d.videoMaxSeconds(db), proof: p };
}
export const proofMagicOk = (mime, head) => (mime === 'application/pdf' ? head.subarray(0, 5).toString('latin1') === '%PDF-' : d.mediaMagicOk(mime, head));
export function addProofFile(db, user, proofId, f, now) {
  const r = db.prepare('INSERT INTO proof_files (proof_id,kind,mime,size,file,created_at) VALUES (?,?,?,?,?,?)').run(proofId, f.kind, f.mime, f.size, f.file, now);
  const p = one(db, 'SELECT opportunity_id FROM asset_proofs WHERE id=?', proofId);
  d.audit(db, user, 'proof.file', 'opportunity', p.opportunity_id, { proof: proofId, kind: f.kind, size: f.size }, now);
  return { id: Number(r.lastInsertRowid), kind: f.kind, url: `/proof/${f.file}` };
}
export const proofByFile = (db, file) => one(db, 'SELECT mime, file FROM proof_files WHERE file=?', file);

export function removeProof(db, user, id, now) {
  d.requireRole(user, 'manage');
  const p = one(db, 'SELECT * FROM asset_proofs WHERE id=?', id) ?? fail('NOT_FOUND', 'التحديث غير موجود', 404);
  const files = q(db, 'SELECT file FROM proof_files WHERE proof_id=?', id).map((x) => x.file);
  db.prepare('DELETE FROM proof_files WHERE proof_id=?').run(id);
  db.prepare('DELETE FROM asset_proofs WHERE id=?').run(id);
  d.audit(db, user, 'proof.remove', 'opportunity', p.opportunity_id, { proof: id }, now);
  return { files };
}

export function listProofs(db, oppId) {
  opp(db, oppId);
  const rows = q(db, 'SELECT p.*, u.name by_name FROM asset_proofs p LEFT JOIN users u ON u.id=p.by_id WHERE p.opportunity_id=? ORDER BY p.created_at DESC, p.id DESC', oppId);
  const files = q(db, 'SELECT f.* FROM proof_files f JOIN asset_proofs p ON p.id=f.proof_id WHERE p.opportunity_id=? ORDER BY f.id', oppId);
  const items = rows.map((p) => ({ id: p.id, kind: p.kind, kind_name: PROOF_KINDS[p.kind], title: p.title, note: p.note, count_n: p.count_n, weight_g: p.weight_g,
    readings: readings(p), by: p.by_name, at: p.created_at,
    files: files.filter((f) => f.proof_id === p.id).map((f) => ({ id: f.id, kind: f.kind, url: `/proof/${f.file}`, size: f.size })) }));
  const last = (k) => items.find((x) => x[k] != null);
  return { items, summary: { updates: items.length, last_at: items[0]?.at ?? null,
    images: files.filter((f) => f.kind === 'image').length, videos: files.filter((f) => f.kind === 'video').length, docs: files.filter((f) => f.kind === 'pdf').length,
    count: last('count_n') ? { n: last('count_n').count_n, at: last('count_n').at } : null,
    weight: last('weight_g') ? { g: last('weight_g').weight_g, at: last('weight_g').at } : null } };
}

// ───────── سجل الأداء: كل فرصة منتهية بنتيجتها الفعلية ─────────
const ACTIVE = ['open', 'funded', 'asset_purchased', 'holding', 'listed'];
const at = (db, oppId, status) => one(db, 'SELECT at FROM opportunity_events WHERE opportunity_id=? AND status=? ORDER BY id LIMIT 1', oppId, status)?.at ?? null;
export function trackRecord(db, now) {
  const done = q(db, "SELECT o.*, a.code, a.kind asset_kind, a.quantity_milli, a.unit FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.status IN ('sold','distributed','cancelled') ORDER BY o.id DESC");
  const rows = done.map((o) => {
    const v = valuation(db, o, now), start = at(db, o.id, 'funded') ?? o.created_at, end = at(db, o.id, o.status) ?? now;
    const n = one(db, "SELECT COUNT(DISTINCT user_id) n FROM reservations WHERE opportunity_id=? AND status IN ('confirmed','sold')", o.id).n;
    const proofs = one(db, 'SELECT COUNT(*) n FROM asset_proofs WHERE opportunity_id=?', o.id).n;
    return { id: o.id, code: o.code, title: o.title, kind: o.asset_kind, quantity_milli: o.quantity_milli, unit: o.unit, status: o.status, currency: o.currency,
      share_price: o.share_price, shares_total: o.shares_total, per_share: v.per_share, return_bps: o.status === 'cancelled' ? 0 : v.change_bps,
      days: Math.max(1, Math.round((end - start) / 86_400_000)), ended_at: end, participants: n, proofs };
  });
  const dist = rows.filter((r) => r.status === 'distributed');
  const invested = dist.reduce((t, r) => t + r.share_price * r.shares_total, 0), paid = dist.reduce((t, r) => t + r.per_share * r.shares_total, 0);
  const active = q(db, `SELECT o.id, o.share_price, (SELECT COALESCE(SUM(shares),0) FROM reservations WHERE opportunity_id=o.id AND status='confirmed') s FROM opportunities o WHERE o.status IN (${ACTIVE.map(() => '?').join(',')})`, ...ACTIVE);
  return { rows, summary: {
    completed: dist.length, cancelled: rows.filter((r) => r.status === 'cancelled').length, pending: rows.filter((r) => r.status === 'sold').length,
    profitable: dist.filter((r) => r.return_bps > 0).length, losing: dist.filter((r) => r.return_bps < 0).length,
    invested, paid, return_bps: invested ? Math.round(((paid - invested) / invested) * 10000) : null,
    avg_days: dist.length ? Math.round(dist.reduce((t, r) => t + r.days, 0) / dist.length) : null,
    best: dist.length ? Math.max(...dist.map((r) => r.return_bps)) : null, worst: dist.length ? Math.min(...dist.map((r) => r.return_bps)) : null,
    active: active.length, active_capital: active.reduce((t, o) => t + o.s * o.share_price, 0),
  } };
}
