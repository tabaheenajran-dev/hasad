// مرفقات الأقسام الجديدة (صور وفيديو وPDF): تحديثات الأضاحي، وإيصالات المستودع، وشهادات المختبر ووصولات الميزان، ودفتر المربّي، والخدمات.
// كل قسم يسجّل من يرفع ومن يرى مرفقاته.
import * as d from './domain.js';
import { proofSlotFor } from './proof.js';


const RULES = new Map();
// canAdd و canSee: (db, user, ownerId) => boolean
export const registerFiles = (type, rules) => RULES.set(type, rules);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const rule = (type) => RULES.get(type) ?? fail('NOT_FOUND', 'نوع المرفق غير معروف', 404);

export function xfileSlot(db, user, type, ownerId, mime) {
  d.requireUser(user);
  if (!rule(type).canAdd(db, user, ownerId)) fail('FORBIDDEN', 'لا تملك رفع مرفق هنا', 403);
  const s = proofSlotFor(mime);
  return { ...s, max_s: 180 };
}
export function addXFile(db, user, type, ownerId, f, note, now) {
  const r = db.prepare('INSERT INTO xfiles (owner_type,owner_id,kind,mime,size,file,note,by_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(type, ownerId, f.kind, f.mime, f.size, f.file, note ? String(note).slice(0, 200) : null, user.id, now);
  d.audit(db, user, 'xfile.add', type, ownerId, { file: f.file }, now);
  const after = rule(type).afterAdd; if (after) after(db, user, ownerId, now);
  return xfileRow(db, Number(r.lastInsertRowid));
}
const xfileRow = (db, id) => { const x = db.prepare('SELECT * FROM xfiles WHERE id=?').get(id); return x && { ...x, url: `/xf/${x.file}` }; };
export function listXFiles(db, user, type, ownerId) {
  if (!rule(type).canSee(db, user, ownerId)) fail('NOT_FOUND', 'غير موجود', 404);
  return db.prepare('SELECT * FROM xfiles WHERE owner_type=? AND owner_id=? ORDER BY id').all(type, ownerId).map((x) => ({ ...x, url: `/xf/${x.file}` }));
}
export const filesOf = (db, type, ownerId) => db.prepare('SELECT * FROM xfiles WHERE owner_type=? AND owner_id=? ORDER BY id').all(type, ownerId).map((x) => ({ ...x, url: `/xf/${x.file}` }));
export function xfileForServe(db, user, name) {
  const x = db.prepare('SELECT * FROM xfiles WHERE file=?').get(name);
  if (!x || !RULES.get(x.owner_type)?.canSee(db, user, x.owner_id)) return null;
  return x;
}
// يحذف المرفق من رفعه، أو المدير
export function removeXFile(db, user, id, now) {
  d.requireUser(user);
  const x = db.prepare('SELECT * FROM xfiles WHERE id=?').get(id) ?? fail('NOT_FOUND', 'المرفق غير موجود', 404);
  if (!(x.by_id === user.id || user.role === 'admin')) fail('FORBIDDEN', 'يحذف المرفق من رفعه أو المدير', 403);
  db.prepare('DELETE FROM xfiles WHERE id=?').run(id);
  d.audit(db, user, 'xfile.delete', x.owner_type, x.owner_id, { file: x.file }, now);
  return x;
}
