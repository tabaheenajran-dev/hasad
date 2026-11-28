// وثائق مطلوبة في الاختبارات: شهادة بيطرية وشهادة ميزان للعروض، ووثائق الأصل قبل توزيع الفرصة
import { randomUUID } from 'node:crypto';
import * as d from '../server/domain.js';

export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
// عبر الخادم: يرفع ما ينقص العرض من وثائق قبل اعتماده
export async function ensureDocs(db, base, cookie, auctionId, now) {
  const a = db.prepare('SELECT * FROM auctions WHERE id=?').get(auctionId);
  if (!a || !cookie) return;
  for (const kind of d.requiredDocs(a)) {
    if (db.prepare('SELECT id FROM auction_docs WHERE auction_id=? AND kind=?').get(auctionId, kind)) continue;
    const q = new URLSearchParams({ kind, no: `${kind}-T1`, issuer: kind === 'vet' ? 'د. اختبار' : 'ميزان الاختبار', date: day(now), ...(kind === 'weigh' ? { weight: '1000' } : {}) });
    await fetch(`${base}/api/auctions/${auctionId}/docs?${q}`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/pdf' }, body: PDF });
  }
}
// مباشرة في القاعدة
export function insertDocs(db, auctionId, now) {
  const a = db.prepare('SELECT * FROM auctions WHERE id=?').get(auctionId);
  for (const kind of d.requiredDocs(a)) db.prepare("INSERT INTO auction_docs (auction_id,kind,cert_no,issuer,issued_date,file_kind,mime,size,file,created_at) VALUES (?,?,?,?,?,'pdf','application/pdf',10,?,?)")
    .run(auctionId, kind, `${kind}-T1`, 'اختبار', day(now), `${randomUUID()}.pdf`, now);
}
export function oppDocs(db, oppId, now) {
  const kind = db.prepare('SELECT a.kind FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.id=?').get(oppId)?.kind;
  for (const k of kind === 'sheep' ? ['weigh', 'vet'] : ['weigh']) {
    if (db.prepare('SELECT p.id FROM asset_proofs p JOIN proof_files f ON f.proof_id=p.id WHERE p.opportunity_id=? AND p.kind=?').get(oppId, k)) continue;
    const id = db.prepare('INSERT INTO asset_proofs (opportunity_id,kind,title,created_at) VALUES (?,?,?,?)').run(oppId, k, k === 'vet' ? 'الشهادة البيطرية' : 'شهادة الميزان', now).lastInsertRowid;
    db.prepare("INSERT INTO proof_files (proof_id,kind,mime,size,file,created_at) VALUES (?,'pdf','application/pdf',10,?,?)").run(id, `${randomUUID()}.pdf`, now);
  }
}
