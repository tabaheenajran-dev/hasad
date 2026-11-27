// نسخة احتياطية متسقة من قاعدة البيانات أثناء عمل الخادم (VACUUM INTO)، وتحذف ما مضى عليه أكثر من HASAD_BACKUP_DAYS (14 افتراضيًا).
//   node server/backup.js
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, statSync, unlinkSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.env.HASAD_DB || path.join(root, 'hasad.sqlite');
const dir = process.env.HASAD_BACKUPS || path.join(path.dirname(src), 'backups');
const keepDays = Number(process.env.HASAD_BACKUP_DAYS || 14);

if (!existsSync(src)) { console.error('لا قاعدة بيانات في ' + src); process.exit(1); }
mkdirSync(dir, { recursive: true });
const out = path.join(dir, `hasad-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
const db = new DatabaseSync(src);
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
for (const f of readdirSync(dir)) {
  const p = path.join(dir, f);
  if (/^hasad-.*\.sqlite$/.test(f) && Date.now() - statSync(p).mtimeMs > keepDays * 86400_000) unlinkSync(p);
}
console.log('نسخة احتياطية: ' + out);
