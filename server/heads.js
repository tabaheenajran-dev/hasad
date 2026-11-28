// رؤوس المواشي في عرض السعر الثابت: لكل رأس رقم أذن ووزن وصورة، ويختار المشتري رؤوسه بأعينها قبل الشراء
import * as d from './domain.js';

export const HEADS_SCHEMA = `
CREATE TABLE IF NOT EXISTS listing_heads (
  id INTEGER PRIMARY KEY, auction_id INTEGER NOT NULL REFERENCES auctions(id),
  tag TEXT NOT NULL, weight_g INTEGER, note TEXT, photo TEXT, mime TEXT,
  order_id INTEGER REFERENCES orders(id), created_at INTEGER NOT NULL,
  UNIQUE (auction_id, tag)
);
CREATE INDEX IF NOT EXISTS listing_heads_order ON listing_heads(order_id);`;

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };

const canEdit = (user, a) => user && (a.seller_id === user.id || ['admin', 'ops'].includes(user.role));
const pub = (h) => ({ id: h.id, tag: h.tag, weight_kg: h.weight_g != null ? h.weight_g / 1000 : null, note: h.note, photo: h.photo ? `/hphoto/${h.photo}` : null, sold: !!h.order_id });
export const listHeads = (db, auctionId) => all(db, 'SELECT * FROM listing_heads WHERE auction_id=? ORDER BY CAST(tag AS INTEGER), tag', auctionId).map(pub);

export function addHead(db, user, auctionId, b, now) {
  d.requireUser(user);
  const a = d.getAuction(db, auctionId);
  need(canEdit(user, a), 'FORBIDDEN', 'يضيف الرؤوس البائع أو الإدارة', 403);
  need(a.category === 'livestock' && a.mode === 'fixed' && a.price_basis !== 'lot', 'INVALID', 'اختيار الرؤوس لعروض المواشي بسعر ثابت للرأس أو بالكيلو');
  need(['pending', 'open'].includes(a.status), 'BAD_STATE', 'العرض مغلق');
  const tag = String(b.tag ?? '').trim(), w = b.weight_kg === '' || b.weight_kg == null ? null : Number(b.weight_kg);
  need(tag && tag.length <= 20, 'INVALID', 'اكتب رقم الأذن');
  need(w == null || (w > 0 && w < 1500), 'INVALID', 'الوزن بالكيلو غير صحيح');
  const n = one(db, 'SELECT COUNT(*) n FROM listing_heads WHERE auction_id=?', auctionId).n;
  need(n < a.quantity_milli / 1000, 'INVALID', `عدد الرؤوس في العرض ${a.quantity_milli / 1000}، وسُجّلت كلها`);
  need(!one(db, 'SELECT 1 FROM listing_heads WHERE auction_id=? AND tag=?', auctionId, tag), 'INVALID', 'رقم الأذن مسجّل في هذا العرض');
  const id = Number(run(db, 'INSERT INTO listing_heads (auction_id,tag,weight_g,note,created_at) VALUES (?,?,?,?,?)', auctionId, tag, w == null ? null : Math.round(w * 1000), String(b.note ?? '').trim().slice(0, 120) || null, now).lastInsertRowid);
  d.audit(db, user, 'listing.head', 'auction', auctionId, { tag }, now);
  return { id, heads: listHeads(db, auctionId) };
}
export function removeHead(db, user, id, now) {
  const h = one(db, 'SELECT * FROM listing_heads WHERE id=?', id) ?? fail('NOT_FOUND', 'الرأس غير موجود', 404);
  need(canEdit(user, d.getAuction(db, h.auction_id)), 'FORBIDDEN', 'غير مسموح', 403);
  need(!h.order_id, 'BAD_STATE', 'بيع هذا الرأس، فلا يُحذف');
  run(db, 'DELETE FROM listing_heads WHERE id=?', id);
  d.audit(db, user, 'listing.head.remove', 'auction', h.auction_id, { tag: h.tag }, now);
  return { ok: true };
}
export function headPhotoSlot(db, user, id) {
  const h = one(db, 'SELECT * FROM listing_heads WHERE id=?', id) ?? fail('NOT_FOUND', 'الرأس غير موجود', 404);
  need(canEdit(user, d.getAuction(db, h.auction_id)), 'FORBIDDEN', 'غير مسموح', 403);
  return h;
}
export function setHeadPhoto(db, id, f) { run(db, 'UPDATE listing_heads SET photo=?, mime=? WHERE id=?', f.file, f.mime, id); return { url: `/hphoto/${f.file}` }; }
export const headByPhoto = (db, file) => one(db, 'SELECT photo file, mime FROM listing_heads WHERE photo=?', file);
// للشراء: يتحقق من الرؤوس المختارة ويعيد عددها، أو يختار أول المتاح إن لم يحدد المشتري
export function pickHeads(db, auctionId, ids, qtyMilli) {
  const total = one(db, 'SELECT COUNT(*) n FROM listing_heads WHERE auction_id=?', auctionId).n;
  if (!total) return null;
  if (Array.isArray(ids) && ids.length) {
    const u = [...new Set(ids.map(Number))];
    need(u.every(Number.isInteger) && u.length === ids.length, 'INVALID', 'اختيار الرؤوس غير صحيح');
    const rows = all(db, `SELECT id FROM listing_heads WHERE auction_id=? AND order_id IS NULL AND id IN (${u.map(() => '?').join(',')})`, auctionId, ...u);
    need(rows.length === u.length, 'HEAD_TAKEN', 'بعض الرؤوس التي اخترتها بيعت قبل قليل. حدّث الصفحة واختر غيرها.', 409);
    return u;
  }
  const free = all(db, 'SELECT id FROM listing_heads WHERE auction_id=? AND order_id IS NULL ORDER BY CAST(tag AS INTEGER), tag LIMIT ?', auctionId, qtyMilli / 1000).map((r) => r.id);
  return free.length === qtyMilli / 1000 ? free : null; // رؤوس بلا تسجيل كافٍ: يُكمَل الشراء بالعدد كالمعتاد
}
export const assignHeads = (db, ids, orderId) => ids?.length && run(db, `UPDATE listing_heads SET order_id=? WHERE id IN (${ids.map(() => '?').join(',')})`, orderId, ...ids);
export const releaseHeads = (db, orderId) => run(db, 'UPDATE listing_heads SET order_id=NULL WHERE order_id=?', orderId);
export const orderHeads = (db, orderId) => all(db, 'SELECT * FROM listing_heads WHERE order_id=? ORDER BY CAST(tag AS INTEGER), tag', orderId).map(pub);
