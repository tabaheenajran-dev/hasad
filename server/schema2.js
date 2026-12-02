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

-- ٢) إيصالات المستودع، و٩) مختبر الحبوب، و١٠) الميزان العام
CREATE TABLE IF NOT EXISTS wr_receipts (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, center_id INTEGER NOT NULL, owner_id INTEGER NOT NULL REFERENCES users(id),
  commodity TEXT NOT NULL, commodity_note TEXT, grade TEXT, lab_id INTEGER, qty_kg INTEGER NOT NULL CHECK (qty_kg > 0),
  status TEXT NOT NULL DEFAULT 'stored' CHECK (status IN ('stored','listed','pledged','withdrawn','cancelled')),
  price INTEGER, currency TEXT, fee_from INTEGER NOT NULL, created_at INTEGER NOT NULL, by_id INTEGER, closed_at INTEGER, note TEXT);
CREATE TABLE IF NOT EXISTS wr_events (id INTEGER PRIMARY KEY, receipt_id INTEGER NOT NULL, kind TEXT NOT NULL, from_id INTEGER, to_id INTEGER,
  amount INTEGER, fee INTEGER, storage INTEGER, currency TEXT, note TEXT, by_id INTEGER, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS wr_pledges (id INTEGER PRIMARY KEY, receipt_id INTEGER NOT NULL, owner_id INTEGER NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','active','rejected','repaid')), note TEXT, requested_at INTEGER NOT NULL, decided_at INTEGER, repaid_at INTEGER);
CREATE TABLE IF NOT EXISTS lab_tests (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, center_id INTEGER NOT NULL, customer_id INTEGER, customer_name TEXT NOT NULL,
  commodity TEXT NOT NULL, sample_note TEXT, moisture INTEGER, impurities INTEGER, broken INTEGER, hectoliter INTEGER, protein INTEGER, grade TEXT, result_note TEXT,
  fee INTEGER NOT NULL DEFAULT 0, currency TEXT, paid TEXT NOT NULL DEFAULT 'none' CHECK (paid IN ('none','wallet','cash')), by_id INTEGER, at INTEGER NOT NULL, void INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS scale_tickets (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, center_id INTEGER NOT NULL, customer_id INTEGER, customer_name TEXT NOT NULL,
  plate TEXT, load TEXT, gross_kg INTEGER NOT NULL, tare_kg INTEGER NOT NULL, net_kg INTEGER NOT NULL,
  fee INTEGER NOT NULL DEFAULT 0, currency TEXT, paid TEXT NOT NULL DEFAULT 'none' CHECK (paid IN ('none','wallet','cash')), by_id INTEGER, at INTEGER NOT NULL, void INTEGER NOT NULL DEFAULT 0);

-- ٣) دفتر المربّي
CREATE TABLE IF NOT EXISTS herd_animals (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id), tag TEXT NOT NULL, name TEXT, species TEXT NOT NULL,
  sex TEXT, breed TEXT, birth_date INTEGER, dam_tag TEXT, sire_tag TEXT, origin TEXT NOT NULL DEFAULT 'born', status TEXT NOT NULL DEFAULT 'alive' CHECK (status IN ('alive','sold','dead')),
  note TEXT, created_at INTEGER NOT NULL, UNIQUE (owner_id, tag));
CREATE TABLE IF NOT EXISTS herd_events (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id), animal_id INTEGER, kind TEXT NOT NULL, at INTEGER NOT NULL,
  head_count INTEGER, weight_g INTEGER, product TEXT, dose TEXT, qty_kg INTEGER, cost INTEGER, currency TEXT, next_due INTEGER, withdrawal_until INTEGER, note TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS herd_events_owner ON herd_events(owner_id, at);
CREATE TABLE IF NOT EXISTS herd_reminded (event_id INTEGER PRIMARY KEY);

-- ٤) تأجير المعدات، ٥) العمالة الموسمية
CREATE TABLE IF NOT EXISTS svc_listings (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('equipment','labor','vet','agri')), owner_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, subtype TEXT NOT NULL, description TEXT, governorate TEXT NOT NULL, village TEXT, rate INTEGER NOT NULL CHECK (rate > 0), rate_unit TEXT NOT NULL,
  currency TEXT NOT NULL, with_operator INTEGER NOT NULL DEFAULT 0, license_no TEXT, phone TEXT, active INTEGER NOT NULL DEFAULT 1,
  approved INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS svc_bookings (id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES svc_listings(id), client_id INTEGER NOT NULL REFERENCES users(id),
  provider_id INTEGER NOT NULL, start_date INTEGER NOT NULL, units INTEGER NOT NULL CHECK (units > 0), total INTEGER NOT NULL, currency TEXT NOT NULL, place TEXT, note TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','accepted','paid','done','completed','rejected','cancelled','disputed','resolved')),
  fee_bps INTEGER NOT NULL DEFAULT 0, fee INTEGER NOT NULL DEFAULT 0, refund INTEGER NOT NULL DEFAULT 0, reason TEXT,
  created_at INTEGER NOT NULL, done_at INTEGER, closed_at INTEGER, stars INTEGER, review TEXT);

-- ٦) حملات التلقيح الجماعية، و٨) الشراء الجماعي للأعلاف
CREATE TABLE IF NOT EXISTS gd_deals (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('feed','vaccination','other')), title TEXT NOT NULL, organizer_id INTEGER NOT NULL,
  governorate TEXT NOT NULL, village TEXT, unit TEXT NOT NULL, unit_price INTEGER NOT NULL CHECK (unit_price > 0), currency TEXT NOT NULL, min_units INTEGER NOT NULL CHECK (min_units > 0),
  max_units INTEGER, deadline INTEGER NOT NULL, delivery_date INTEGER, description TEXT, fee_bps INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','confirmed','failed','delivered','cancelled')), note TEXT, created_at INTEGER NOT NULL, closed_at INTEGER);
CREATE TABLE IF NOT EXISTS gd_joins (id INTEGER PRIMARY KEY, deal_id INTEGER NOT NULL REFERENCES gd_deals(id), user_id INTEGER NOT NULL REFERENCES users(id), units INTEGER NOT NULL CHECK (units > 0),
  amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held','refunded','settled')), created_at INTEGER NOT NULL);

-- ١٢) تقويم المزارع وتنبيهات الطقس
CREATE TABLE IF NOT EXISTS cal_entries (id INTEGER PRIMARY KEY, crop TEXT NOT NULL, governorate TEXT, month_from INTEGER NOT NULL CHECK (month_from BETWEEN 1 AND 12),
  month_to INTEGER NOT NULL CHECK (month_to BETWEEN 1 AND 12), task TEXT NOT NULL, note TEXT, source TEXT, created_by INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cal_subs (user_id INTEGER PRIMARY KEY REFERENCES users(id), governorate TEXT NOT NULL, crops TEXT NOT NULL DEFAULT '[]', alerts INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cal_weather (governorate TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cal_alerted (governorate TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (governorate, day, kind));

-- طلبات المعدات والعمالة والبيطري من المزارع، وعروض الأسعار عليها
CREATE TABLE IF NOT EXISTS svc_requests (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, subtype TEXT NOT NULL, client_id INTEGER NOT NULL REFERENCES users(id),
  governorate TEXT NOT NULL, village TEXT, place TEXT, start_date INTEGER NOT NULL, units INTEGER NOT NULL, rate_unit TEXT NOT NULL, budget INTEGER, currency TEXT NOT NULL, note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','cancelled','expired')), booking_id INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS svc_offers (id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES svc_requests(id), provider_id INTEGER NOT NULL, listing_id INTEGER NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0), note TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','withdrawn')), created_at INTEGER NOT NULL,
  UNIQUE (request_id, provider_id));

-- الصيدليات البيطرية والزراعية
CREATE TABLE IF NOT EXISTS ph_stores (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('vet','agri')), owner_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  license_no TEXT NOT NULL, governorate TEXT NOT NULL, village TEXT, address TEXT, phone TEXT, hours TEXT, delivery INTEGER NOT NULL DEFAULT 0, delivery_note TEXT,
  approved INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ph_products (id INTEGER PRIMARY KEY, store_id INTEGER NOT NULL REFERENCES ph_stores(id), category TEXT NOT NULL, name TEXT NOT NULL, ingredient TEXT,
  maker TEXT, pack TEXT, price INTEGER NOT NULL CHECK (price > 0), currency TEXT NOT NULL, stock INTEGER, rx INTEGER NOT NULL DEFAULT 0, withdrawal TEXT, usage TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ph_orders (id INTEGER PRIMARY KEY, store_id INTEGER NOT NULL, customer_id INTEGER NOT NULL REFERENCES users(id), currency TEXT NOT NULL, total INTEGER NOT NULL,
  delivery INTEGER NOT NULL DEFAULT 0, address TEXT, note TEXT, rx_needed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'placed' CHECK (status IN ('placed','rx_rejected','paid','ready','received','cancelled')),
  fee_bps INTEGER NOT NULL DEFAULT 0, fee INTEGER NOT NULL DEFAULT 0, reason TEXT, created_at INTEGER NOT NULL, paid_at INTEGER, ready_at INTEGER, closed_at INTEGER, rx_ok INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS ph_items (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES ph_orders(id), product_id INTEGER NOT NULL, name TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL, rx INTEGER NOT NULL DEFAULT 0);

-- الكتابة أثناء البث المباشر: القناة 0 للبث العام، أو رقم العرض
CREATE TABLE IF NOT EXISTS live_msgs (id INTEGER PRIMARY KEY, channel INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), text TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS live_msgs_ch ON live_msgs(channel, id);
CREATE TABLE IF NOT EXISTS live_bans (user_id INTEGER PRIMARY KEY, by_id INTEGER, at INTEGER NOT NULL);
UPDATE svc_listings SET active=0, approved=0 WHERE kind IN ('vet','agri');
UPDATE svc_requests SET status='cancelled' WHERE status='open' AND kind IN ('vet','agri');

-- فريق البيزار الذكي: السكرتيرة والطبيب والمهندس والدلال في محادثة واحدة
CREATE TABLE IF NOT EXISTS team_msgs (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), ip TEXT, member TEXT NOT NULL CHECK (member IN ('sec','vet','agri','dallal')), conv TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL, has_image INTEGER NOT NULL DEFAULT 0, rating INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS team_conv ON team_msgs(conv, id);
CREATE INDEX IF NOT EXISTS team_user ON team_msgs(user_id, created_at);
CREATE INDEX IF NOT EXISTS team_time ON team_msgs(created_at);

-- خبرة فريق البيزار: دروس تكتبها الإدارة (أو يقترحها النظام من التقييمات) وتُضاف لتعليمات الأعضاء
CREATE TABLE IF NOT EXISTS team_lessons (id INTEGER PRIMARY KEY, member TEXT NOT NULL CHECK (member IN ('all','sec','vet','agri','dallal')), text TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, origin TEXT NOT NULL DEFAULT 'admin' CHECK (origin IN ('admin','ai')), created_by INTEGER REFERENCES users(id), created_at INTEGER NOT NULL);

-- ذاكرة الفريق عن الزبون (حقائق قالها هو: قطيعه، أرضه، حالاته السابقة) والمتابعات المجدولة
CREATE TABLE IF NOT EXISTS team_memory (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), member TEXT NOT NULL, fact TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS team_memory_user ON team_memory(user_id, id);
CREATE TABLE IF NOT EXISTS team_followups (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), member TEXT NOT NULL, conv TEXT NOT NULL, note TEXT NOT NULL,
  due_at INTEGER NOT NULL, sent_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS team_followups_due ON team_followups(sent_at, due_at);

-- قاموس النطق لأصوات الفريق: الكلمة كما تُكتب ← كيف تُرسل للصوت كي تُلفظ شاميًا صحيحًا
CREATE TABLE IF NOT EXISTS tts_lexicon (id INTEGER PRIMARY KEY, word TEXT NOT NULL UNIQUE, say TEXT NOT NULL, created_at INTEGER NOT NULL);
`;
