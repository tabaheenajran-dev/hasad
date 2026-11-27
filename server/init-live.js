// تهيئة قاعدة بيانات حقيقية فارغة: الحسابات النظامية، المدير الأول، فرع منبج ومركزه الرئيسي، ونسبة المنصة.
// لا مستخدمين ولا عروض ولا أرصدة تجريبية. يُشغَّل مرة واحدة على قاعدة فارغة:
//   node server/init-live.js --name "اسم المدير" --phone 09XXXXXXXX
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openDb } from './db.js';
import * as d from './domain.js';

export function initLive(db, { name, phone }, now = Date.now()) {
  const nm = String(name ?? '').trim(), ph = String(phone ?? '').replace(/[\s-]/g, '');
  if (nm.length < 3) throw new Error('اكتب اسم المدير (--name)');
  if (!/^0\d{9}$/.test(ph) && !/^\+?\d{10,15}$/.test(ph)) throw new Error('رقم جوال المدير غير صحيح (--phone)');
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n) throw new Error('قاعدة البيانات ليست فارغة: التهيئة لمرة واحدة فقط');
  db.exec('BEGIN');
  try {
    const u = db.prepare('INSERT INTO users (id,name,phone,role,kind,created_at) VALUES (?,?,?,?,?,?)');
    u.run(d.ESCROW_ID, 'حساب أمانات الفرص', null, 'system', null, now);
    u.run(d.REVENUE_ID, 'إيرادات المنصة', null, 'system', null, now);
    u.run(10, nm, ph, 'admin', 'مدير', now);
    const admin = db.prepare('SELECT * FROM users WHERE id=10').get();
    // قرارات محمد في 26-11-2026: نسبة المراكز 2%، والمركز الرئيسي في منبج ويتبعه فرع منبج
    d.setDefaultFeedCommission(db, admin, 200, now);
    const branch = d.createBranch(db, admin, { name: 'فرع منبج', governorate: 'حلب', address: 'منبج، ريف حلب، على الطريق الدولي' }, now);
    const center = d.createFeedCenter(db, admin, { name: 'مركز حصاد البلد، منبج', location: 'منبج، ريف حلب، على الطريق الدولي', note: 'موقع مسوَّر مساحته 8000 متر مربع' }, now);
    db.prepare('UPDATE feed_centers SET branch_id=? WHERE id=?').run(branch, center);
    db.exec('COMMIT');
    return { admin_id: admin.id, branch_id: branch, center_id: center };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const dbPath = process.env.HASAD_DB || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hasad.sqlite');
  try {
    const r = initLive(openDb(dbPath), { name: arg('--name'), phone: arg('--phone') });
    console.log(`تمت التهيئة في ${dbPath}: المدير رقم ${r.admin_id}، فرع منبج، ومركز منبج. يدخل المدير من صفحة الموظفين #/staff برمز يصله.`);
  } catch (e) { console.error('تعذّرت التهيئة: ' + e.message); process.exit(1); }
}
