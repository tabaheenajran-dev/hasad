// جداول الأقسام الجديدة (الأفكار الاثنتا عشرة). تُنشأ مع القاعدة، ولا تمس الجداول القديمة.
export const SCHEMA2 = `
-- مرفقات الأقسام الجديدة
CREATE TABLE IF NOT EXISTS xfiles (id INTEGER PRIMARY KEY, owner_type TEXT NOT NULL, owner_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','pdf')), mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL UNIQUE, note TEXT,
  by_id INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS xfiles_owner ON xfiles(owner_type, owner_id);

-- ١) الأضاحي والعقيقة والنذور
CREATE TABLE IF NOT EXISTS sac_programs (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('udhiya','aqiqa','nadhr')), title TEXT NOT NULL,
  currency TEXT NOT NULL, center_id INTEGER, event_date INTEGER, booking_until INTEGER NOT NULL, installments INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, note TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sac_options (id INTEGER PRIMARY KEY, program_id INTEGER NOT NULL REFERENCES sac_programs(id), label TEXT NOT NULL,
  species TEXT, price INTEGER NOT NULL CHECK (price > 0), stock INTEGER, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS sac_orders (id INTEGER PRIMARY KEY, program_id INTEGER NOT NULL REFERENCES sac_programs(id), option_id INTEGER NOT NULL REFERENCES sac_options(id),
  user_id INTEGER NOT NULL REFERENCES users(id), qty INTEGER NOT NULL CHECK (qty > 0), total INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL,
  niyyah TEXT NOT NULL, distribution TEXT NOT NULL CHECK (distribution IN ('family','needy','split')), recipient TEXT, recipient_phone TEXT, governorate TEXT, village TEXT,
  wanted_date INTEGER, schedule TEXT NOT NULL, tag_no TEXT,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','paid','slaughtered','distributed','cancelled')),
  refunded INTEGER NOT NULL DEFAULT 0, cancel_reason TEXT, slaughtered_at INTEGER, distributed_at INTEGER, distribution_note TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sac_payments (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES sac_orders(id), amount INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sac_updates (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES sac_orders(id), weight_g INTEGER, note TEXT, by_id INTEGER, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sac_reminders (order_id INTEGER NOT NULL, due INTEGER NOT NULL, PRIMARY KEY (order_id, due));
`;
