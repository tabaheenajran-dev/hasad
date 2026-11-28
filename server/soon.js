// أسواق قادمة: الخضار، الفواكه والثمار، والتصدير. قبل الافتتاح يسجّل الناس أرقامهم ليُبلَّغوا يوم الافتتاح.
import * as d from './domain.js';

export const SOON_SCHEMA = `
CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY,
  market TEXT NOT NULL CHECK (market IN ('veg','fruits','export')),
  phone TEXT NOT NULL,
  role TEXT NOT NULL,
  user_id INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (market, phone)
);`;
export const SOON_ROLES = {
  veg: { farmer: 'مزارع يبيع قطافه', wholesale: 'تاجر جملة', retail: 'تاجر مفرق' },
  fruits: { grower: 'صاحب بستان أو براد', wholesale: 'تاجر جملة', retail: 'تاجر مفرق' },
  export: { exporter: 'تاجر تصدير', seller: 'تاجر أو مزارع يبيع للتصدير', importer: 'مستورد خارج سوريا' },
};
export const SOON_NAMES = { veg: 'سوق الخضار', fruits: 'سوق الفواكه والثمار', export: 'التصدير' };

export function joinWaitlist(db, user, b, now) {
  const market = String(b.market || '');
  if (!SOON_ROLES[market]) throw new d.AppError('INVALID', 'السوق غير معروف');
  if (!SOON_ROLES[market][b.role]) throw new d.AppError('INVALID', 'اختر من أنت');
  const phone = String(b.phone || user?.phone || '').replace(/[\s-]/g, '');
  if (!/^\+?\d{9,15}$/.test(phone)) throw new d.AppError('INVALID', 'رقم الجوال غير صحيح. اكتبه بالأرقام فقط.');
  const had = db.prepare('SELECT id FROM waitlist WHERE market=? AND phone=?').get(market, phone);
  if (had) db.prepare('UPDATE waitlist SET role=?, user_id=COALESCE(?, user_id) WHERE id=?').run(b.role, user?.id ?? null, had.id);
  else db.prepare('INSERT INTO waitlist (market,phone,role,user_id,created_at) VALUES (?,?,?,?,?)').run(market, phone, b.role, user?.id ?? null, now);
  return { ok: true, again: !!had, market: SOON_NAMES[market] };
}

// للإدارة: من سجّل في كل سوق قادم، ليُبلَّغوا يوم الافتتاح
export function waitlist(db, actor) {
  d.requireRole(actor, 'manage');
  const rows = db.prepare('SELECT market, phone, role, user_id, created_at FROM waitlist ORDER BY id DESC').all();
  return Object.keys(SOON_ROLES).map((m) => {
    const rs = rows.filter((r) => r.market === m);
    return { market: m, name: SOON_NAMES[m], total: rs.length,
      by_role: Object.entries(SOON_ROLES[m]).map(([k, t]) => ({ role: k, name: t, count: rs.filter((r) => r.role === k).length })),
      people: rs.slice(0, 200).map((r) => ({ ...r, role_name: SOON_ROLES[m][r.role] })) };
  });
}
