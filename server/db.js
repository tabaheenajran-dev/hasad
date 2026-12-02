// نموذج البيانات: قاعدة علائقية واحدة مشتركة. كل المبالغ أعداد صحيحة بالوحدة الصغرى (سنت/قرش).
import { SCHEMA2 } from './schema2.js';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('user','warehouse','ops','accountant','admin','system')),
  kind TEXT,
  -- نوع الحساب عند التسجيل: تاجر علف، تاجر حبوب، تاجر أغنام، جزار، مشتري
  account_type TEXT CHECK (account_type IN ('feed_trader','grain_trader','sheep_trader','breeder','butcher','buyer','vet','agri','vet_pharmacy','agri_pharmacy')),
  notify_sms INTEGER NOT NULL DEFAULT 1,          -- يوافق على رسائل نصية بالطلبات والعروض
  deleted_at INTEGER,                             -- حذف صاحبه حسابه: تُمحى بياناته وتبقى السجلات المكتملة بلا اسم
  branch_id INTEGER,                              -- فرع الموظف؛ فارغ = الإدارة العامة
  created_at INTEGER
);
-- فروع الإدارة في المحافظات
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE, governorate TEXT NOT NULL,
  address TEXT, phone TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
-- قرى النقل التابعة لكل مركز تجميع، وتعرفتها. الإدارة تختار أساس الحساب: بالوحدة للقرية، بالكيلومتر، أو بالنقلة
CREATE TABLE IF NOT EXISTS transport_villages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, center_id INTEGER NOT NULL REFERENCES feed_centers(id),
  fee_head INTEGER NOT NULL DEFAULT 0, fee_bag INTEGER NOT NULL DEFAULT 0, fee_ton INTEGER NOT NULL DEFAULT 0,
  distance_km INTEGER NOT NULL DEFAULT 0, fee_trip INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
  UNIQUE (name, center_id)
);
-- النقل بين المحافظات: تعرفة لكل خط بين محافظتين، بالأسس الثلاثة نفسها
CREATE TABLE IF NOT EXISTS transport_routes (
  id INTEGER PRIMARY KEY,
  from_gov TEXT NOT NULL, to_gov TEXT NOT NULL,
  fee_head INTEGER NOT NULL DEFAULT 0, fee_bag INTEGER NOT NULL DEFAULT 0, fee_ton INTEGER NOT NULL DEFAULT 0,
  distance_km INTEGER NOT NULL DEFAULT 0, fee_trip INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
  UNIQUE (from_gov, to_gov)
);
-- طلبات الشراء: جزار أو أي مستخدم يطلب منتجًا، فيصل الطلب إلى المسجلين من أصحاب هذا الصنف ليقدّموا عروضهم
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL CHECK (category IN ('grain','feed','livestock','meat','oil')),
  species TEXT, product TEXT NOT NULL,
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0),
  unit TEXT NOT NULL CHECK (unit IN ('head','carcass','bag','ton','tin')), bag_kg INTEGER, -- tin: تنكة زيت، وزنها في bag_kg
  center_id INTEGER NOT NULL REFERENCES feed_centers(id),
  max_price INTEGER, currency TEXT NOT NULL DEFAULT 'USD', note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','fulfilled','cancelled','expired')),
  accepted_offer_id INTEGER, order_id INTEGER,
  filled_milli INTEGER NOT NULL DEFAULT 0,        -- ما قُبل من الكمية حتى الآن، من بائع أو أكثر
  repeat_weekly INTEGER NOT NULL DEFAULT 0, next_at INTEGER, -- طلب يتكرر كل أسبوع حتى يوقفه صاحبه
  expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  oil_grade TEXT,                                 -- درجة الزيت المطلوبة
  oil_age TEXT                                    -- زيت جديد (من موسم هذا العام) أو قديم
);
CREATE TABLE IF NOT EXISTS request_offers (
  id INTEGER PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES requests(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  price INTEGER NOT NULL CHECK (price > 0),
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0), -- ما يستطيع البائع توريده من الكمية
  order_id INTEGER,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','withdrawn')),
  created_at INTEGER NOT NULL,
  UNIQUE (request_id, seller_id)
);
-- إشعارات داخل التطبيق
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, body TEXT, link TEXT,
  read_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS notif_user ON notifications(user_id, read_at);
-- صندوق الرسائل الصادرة خارج التطبيق (رسالة نصية أو تنبيه هاتف): تُسجَّل هنا ويرسلها المزوّد عند ربطه
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id), channel TEXT NOT NULL CHECK (channel IN ('sms','push')),
  dest TEXT, text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  created_at INTEGER NOT NULL, sent_at INTEGER
);
-- رمز دخول الموظف: يُحفظ مجزَّأً، بمدة ومحاولات محدودة
CREATE TABLE IF NOT EXISTS staff_codes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL
);
-- رمز دخول المستخدم وتسجيله برقم الجوال: يُحفظ مجزَّأً، بمدة ومحاولات محدودة
CREATE TABLE IF NOT EXISTS user_codes (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wallets (
  user_id INTEGER NOT NULL REFERENCES users(id),
  currency TEXT NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  PRIMARY KEY (user_id, currency)
);
-- دفتر الحركات: كل حركة مالية مرة واحدة فقط (مفتاح عدم التكرار فريد)
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  currency TEXT NOT NULL,
  amount INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ref_type TEXT, ref_id INTEGER,
  idem_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
-- الدفعة/الأصل: دفعة حبوب مرقمة أو قطيع موثق
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('grain','sheep','feed','oil','other')),
  title TEXT NOT NULL,
  quantity_milli INTEGER NOT NULL,
  unit TEXT NOT NULL,
  location TEXT,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('platform','farmer','participants')),
  owner_user_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','purchased','holding','listed','sold')),
  weight_gross_kg INTEGER, weight_tare_kg INTEGER, weight_net_kg INTEGER,
  inspection TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS opportunities (
  id INTEGER PRIMARY KEY,
  asset_id INTEGER NOT NULL REFERENCES assets(id),
  title TEXT NOT NULL,
  description TEXT,
  currency TEXT NOT NULL,
  asset_cost INTEGER NOT NULL,
  shares_total INTEGER NOT NULL CHECK (shares_total > 0),
  share_price INTEGER NOT NULL CHECK (share_price > 0),
  est_expenses INTEGER NOT NULL DEFAULT 0,
  est_sale INTEGER,
  fee_bps INTEGER NOT NULL DEFAULT 0,
  manager TEXT, sale_method TEXT, distribution_rule TEXT, if_not_funded TEXT,
  funding_deadline INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','open','funded','asset_purchased','holding','listed','sold','distributed','cancelled')),
  sale_amount INTEGER,
  created_at INTEGER NOT NULL
);
-- أصل واحد لا يُخصَّص لفرصتين نشطتين
CREATE UNIQUE INDEX IF NOT EXISTS one_active_opp_per_asset ON opportunities(asset_id)
  WHERE status NOT IN ('cancelled','distributed');
CREATE TABLE IF NOT EXISTS opportunity_events (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  status TEXT NOT NULL, note TEXT, at INTEGER NOT NULL
);
-- الحصص: حجز مؤقت ثم مشاركة مؤكدة
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  shares INTEGER NOT NULL CHECK (shares > 0),
  status TEXT NOT NULL CHECK (status IN ('held','confirmed','expired','refunded','sold')),
  expires_at INTEGER NOT NULL,
  idem_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, idem_key)
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  kind TEXT NOT NULL CHECK (kind IN ('expense','platform_fee')),
  label TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  idem_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (opportunity_id, idem_key)
);
-- رسوم المنصة تُسجَّل مرة واحدة لكل فرصة
CREATE UNIQUE INDEX IF NOT EXISTS one_fee_per_opp ON expenses(opportunity_id) WHERE kind = 'platform_fee';
CREATE TABLE IF NOT EXISTS distributions (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  shares INTEGER NOT NULL, cost INTEGER NOT NULL, payout INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (opportunity_id, user_id)
);
CREATE TABLE IF NOT EXISTS auctions (
  id INTEGER PRIMARY KEY,
  seller_id INTEGER NOT NULL REFERENCES users(id),
  asset_id INTEGER REFERENCES assets(id),
  opportunity_id INTEGER REFERENCES opportunities(id),
  relisted_from INTEGER REFERENCES auctions(id),
  mode TEXT NOT NULL DEFAULT 'auction' CHECK (mode IN ('auction','fixed')),  -- مزاد، أو بيع عادي بسعر ثابت
  sold_milli INTEGER NOT NULL DEFAULT 0 CHECK (sold_milli >= 0),            -- المباع من عرض السعر الثابت
  title TEXT NOT NULL, category TEXT NOT NULL,
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0),
  unit TEXT NOT NULL,
  price_basis TEXT NOT NULL CHECK (price_basis IN ('ton','bag','head','lot','kg')),
  bag_weight_kg INTEGER,
  -- تفاصيل المواشي (فارغة لغير المواشي)
  species TEXT CHECK (species IN ('sheep','goat','cattle','calf','camel')),
  breed TEXT, sex TEXT CHECK (sex IN ('male','female','mixed')),
  age_months INTEGER, avg_weight_kg INTEGER, health_note TEXT,
  center_id INTEGER,                              -- مركز التجميع الذي يُسلَّم منه المبيع
  origin_village_id INTEGER,                      -- قرية البائع إن طلب أن تنقل المنصة بضاعته إلى المركز
  location TEXT, inspection_at TEXT,
  currency TEXT NOT NULL,
  start_price INTEGER NOT NULL CHECK (start_price > 0),
  reserve_price INTEGER,
  min_increment INTEGER NOT NULL CHECK (min_increment > 0),
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','open','sold','unsold','cancelled')),
  winner_bid_id INTEGER,
  created_at INTEGER NOT NULL
);
-- دفعة واحدة لا تُطرح في مزادين نشطين
CREATE UNIQUE INDEX IF NOT EXISTS one_active_auction_per_asset ON auctions(asset_id)
  WHERE asset_id IS NOT NULL AND status IN ('pending','open');
CREATE TABLE IF NOT EXISTS bids (
  id INTEGER PRIMARY KEY AUTOINCREMENT,   -- ترتيب الخادم
  auction_id INTEGER NOT NULL REFERENCES auctions(id),
  bidder_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,                -- حسب أساس السعر
  total INTEGER NOT NULL,                 -- إجمالي الالتزام
  idem_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,            -- وقت الخادم
  UNIQUE (auction_id, bidder_id, idem_key)
);
-- أمر التسليم والتسوية
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  auction_id INTEGER NOT NULL REFERENCES auctions(id),
  quantity_milli INTEGER,
  idem_key TEXT,
  buyer_id INTEGER NOT NULL REFERENCES users(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  currency TEXT NOT NULL,
  total INTEGER NOT NULL,                         -- صفر حتى يُسجَّل الوزن في البيع بالكيلو
  weight_milli INTEGER,                           -- الوزن القائم عند التسليم، بالغرام
  commission_bps INTEGER NOT NULL DEFAULT 0,      -- نسبة المنصة وقت إنشاء الأمر
  commission INTEGER NOT NULL DEFAULT 0,          -- ما خُصم من البائع عند السداد
  transport_seller INTEGER NOT NULL DEFAULT 0,    -- أجرة النقل من قرية البائع إلى المركز، تُخصم من ثمنه
  dest_village_id INTEGER,                        -- قرية المشتري إن طلب التوصيل من المركز
  dest_center_id INTEGER,                         -- مركز في محافظة أخرى يُنقل إليه المبيع ليستلمه المشتري هناك
  transport_route INTEGER NOT NULL DEFAULT 0,     -- أجرة النقل بين المحافظتين، ضمن ما يدفعه المشتري
  transport_buyer INTEGER NOT NULL DEFAULT 0,     -- أجرة التوصيل، يدفعها المشتري مع الثمن
  arrived_at INTEGER,                             -- وصول المواشي إلى مركز التجميع، ومنه تبدأ مدة الإيواء
  delivered_at INTEGER,
  boarding_days INTEGER NOT NULL DEFAULT 0,
  boarding_fee INTEGER NOT NULL DEFAULT 0,        -- رسم الإيواء المحصَّل من المشتري عند التسليم
  status TEXT NOT NULL CHECK (status IN ('awaiting_weight','awaiting_payment','paid','delivered','void','refunded')),
  created_at INTEGER NOT NULL
);
-- عملية التوريد «أكمل الشحنة»: مطلوب ← مؤكد من الموردين ← مقبول بعد الوزن والفحص ← مسلَّم
CREATE UNIQUE INDEX IF NOT EXISTS one_order_per_idem ON orders(buyer_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  category TEXT NOT NULL CHECK (category IN ('grain','feed','sheep','meat')),
  title TEXT NOT NULL, party TEXT NOT NULL,
  goal_milli INTEGER NOT NULL CHECK (goal_milli > 0),
  reserved_milli INTEGER NOT NULL DEFAULT 0 CHECK (reserved_milli >= 0),
  accepted_milli INTEGER NOT NULL DEFAULT 0 CHECK (accepted_milli >= 0),
  delivery_at TEXT, recurring INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  CHECK (reserved_milli <= goal_milli AND accepted_milli <= reserved_milli)
);
CREATE TABLE IF NOT EXISTS shipment_receipts (
  id INTEGER PRIMARY KEY,
  shipment_id INTEGER NOT NULL REFERENCES shipments(id),
  name TEXT NOT NULL,                     -- المورّد أو مرجع الدفعة: مستحق مستقل لكل مورد
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  rejected_milli INTEGER NOT NULL DEFAULT 0 CHECK (rejected_milli >= 0),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shipment_deliveries (
  id INTEGER PRIMARY KEY,
  shipment_id INTEGER NOT NULL REFERENCES shipments(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  created_at INTEGER NOT NULL
);
-- التصنيع والتعبئة: أمر إنتاج وإنتاج جزئي
CREATE TABLE IF NOT EXISTS production_orders (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL, bom TEXT NOT NULL,
  planned_kg INTEGER NOT NULL CHECK (planned_kg > 0),
  bag_kg INTEGER NOT NULL CHECK (bag_kg > 0),
  made_kg INTEGER NOT NULL DEFAULT 0 CHECK (made_kg >= 0 AND made_kg <= planned_kg)
);
-- مراكز بيع العلف والحبوب: مخزون كل مركز وسعر الوحدة (كيس أو طن)، وحجز الكمية للاستلام من مركز التجميع
CREATE TABLE IF NOT EXISTS feed_centers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE, location TEXT NOT NULL, hours TEXT, note TEXT,
  owner_id INTEGER REFERENCES users(id),           -- تاجر العلف صاحب المركز، أو فارغ لمراكز المنصة
  commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (commission_bps BETWEEN 0 AND 3000), -- نسبة المنصة من مبيعات المركز المستقل (بجزء من عشرة آلاف)
  branch_id INTEGER REFERENCES branches(id),      -- الفرع الذي يتبعه المركز
  open_24h INTEGER NOT NULL DEFAULT 1,            -- المركز يستلم ويسلّم 24 ساعة، أو بساعات تحددها الإدارة
  open_from TEXT, open_to TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS feed_stock (
  id INTEGER PRIMARY KEY,
  center_id INTEGER NOT NULL REFERENCES feed_centers(id),
  product TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'feed' CHECK (category IN ('feed','grain')),
  unit TEXT NOT NULL DEFAULT 'bag' CHECK (unit IN ('bag','ton')),   -- الحبوب تُباع بالكيس أو بالطن
  bag_kg INTEGER NOT NULL CHECK (bag_kg > 0),
  price INTEGER NOT NULL CHECK (price > 0),      -- سعر الكيس في المركز
  currency TEXT NOT NULL,
  bags INTEGER NOT NULL DEFAULT 0 CHECK (bags >= 0),  -- لا يُباع كيس غير موجود
  UNIQUE (center_id, product, bag_kg)
);
CREATE TABLE IF NOT EXISTS feed_orders (
  id INTEGER PRIMARY KEY,
  stock_id INTEGER NOT NULL REFERENCES feed_stock(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  bags INTEGER NOT NULL CHECK (bags > 0),
  unit_price INTEGER NOT NULL, total INTEGER NOT NULL, currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved','picked_up','cancelled','expired')),
  expires_at INTEGER,                             -- مهلة الاستلام؛ بعدها يعود المحجوز إلى المتاح
  picked_at INTEGER,
  payout_id INTEGER,                              -- كشف الصرف الذي سُوّي فيه
  commission INTEGER NOT NULL DEFAULT 0,          -- عمولة المنصة، تُحتسب عند الاستلام
  commission_settled INTEGER NOT NULL DEFAULT 0,  -- حُصّلت من التاجر
  idem_key TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE (user_id, idem_key)
);
-- حركة بضاعة التاجر في مركز التجميع: وارد، أو مرتجع إلى التاجر
CREATE TABLE IF NOT EXISTS feed_moves (
  id INTEGER PRIMARY KEY,
  stock_id INTEGER NOT NULL REFERENCES feed_stock(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','return')),
  qty INTEGER NOT NULL CHECK (qty > 0),
  note TEXT, actor_id INTEGER REFERENCES users(id), created_at INTEGER NOT NULL
);
-- رسوم تخزين بضاعة التاجر: سطر لكل مركز عن كل يوم
CREATE TABLE IF NOT EXISTS feed_storage (
  id INTEGER PRIMARY KEY,
  center_id INTEGER NOT NULL REFERENCES feed_centers(id),
  day TEXT NOT NULL,
  units_bag INTEGER NOT NULL, units_ton INTEGER NOT NULL,
  fee INTEGER NOT NULL CHECK (fee >= 0),
  payout_id INTEGER,
  UNIQUE (center_id, day)
);
-- كشف الصرف للتاجر: المبيعات ناقص نسبة المنصة ورسوم التخزين
CREATE TABLE IF NOT EXISTS feed_payouts (
  id INTEGER PRIMARY KEY,
  center_id INTEGER NOT NULL REFERENCES feed_centers(id),
  sales INTEGER NOT NULL, commission INTEGER NOT NULL, storage INTEGER NOT NULL, net INTEGER NOT NULL CHECK (net >= 0),
  orders INTEGER NOT NULL, actor_id INTEGER REFERENCES users(id), created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- تقييم البائع: تقييم واحد لكل أمر تسليم مكتمل، من مشتريه
CREATE TABLE IF NOT EXISTS ratings (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id), seller_id INTEGER NOT NULL REFERENCES users(id), buyer_id INTEGER NOT NULL REFERENCES users(id),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5), comment TEXT, created_at INTEGER NOT NULL
);
-- من أُبلغ ببيع مستعجل، ودرجة قربه من البائع
CREATE TABLE IF NOT EXISTS urgent_alerts (
  auction_id INTEGER NOT NULL REFERENCES auctions(id), user_id INTEGER NOT NULL REFERENCES users(id),
  tier INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (auction_id, user_id)
);
-- صور وفيديوهات العرض: الملف على القرص باسم عشوائي، والسجل هنا
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY,
  auction_id INTEGER NOT NULL REFERENCES auctions(id),
  kind TEXT NOT NULL CHECK (kind IN ('image','video')),
  mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL UNIQUE,
  uploaded_by INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL
);
-- سعر الصرف: كم ليرة سورية للدولار، بالقروش. كل تغيير سطر جديد فيبقى السجل
CREATE TABLE IF NOT EXISTS fx_rates (
  id INTEGER PRIMARY KEY,
  rate INTEGER NOT NULL CHECK (rate > 0),
  set_by INTEGER REFERENCES users(id),
  at INTEGER NOT NULL
);
-- نشرة الأسعار اليومية: أسواق، وأصناف بأسعار الليرة السورية تحدّثها الإدارة، وسجل لكل تغيير
CREATE TABLE IF NOT EXISTS bulletin_markets (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,                     -- الاسم يتكرر في محافظتين، ولا يتكرر في المحافظة نفسها
  governorate TEXT,                       -- محافظة السوق: تظهر مع اسمه في النشرة والشريط
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bulletin_items (
  id INTEGER PRIMARY KEY,
  market_id INTEGER NOT NULL REFERENCES bulletin_markets(id),
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('livestock','feed','grain','oil','other')),
  unit TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price > 0),          -- بالليرة السورية
  prev_price INTEGER,                                  -- السعر قبل آخر تحديث، لحساب التغير
  base_price INTEGER NOT NULL,                         -- أول سعر: أساس المؤشر = 100
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES users(id),
  updated_at INTEGER NOT NULL,
  UNIQUE (market_id, name)
);
CREATE TABLE IF NOT EXISTS bulletin_prices (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES bulletin_items(id),
  price INTEGER NOT NULL,
  set_by INTEGER REFERENCES users(id),
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  actor_id INTEGER, action TEXT NOT NULL,
  entity TEXT NOT NULL, entity_id INTEGER,
  detail TEXT, at INTEGER NOT NULL
);
`;

// توسيع قيد CHECK في قاعدة قائمة: SQLite لا يعدّل القيود، فيُعاد بناء الجدول بالتعريف الجديد وتُنقل صفوفه كما هي
function widenChecks(db, table, pairs) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table)?.sql;
  if (!sql) return;
  let next = sql;
  for (const [from, to] of pairs) if (next.includes(from)) next = next.replace(from, to);
  if (next === sql) return;
  const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL").all(table).map((r) => r.sql);
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(next.replace(/CREATE TABLE (IF NOT EXISTS )?"?\w+"?/, `CREATE TABLE ${table}__new`));
    db.exec(`INSERT INTO ${table}__new SELECT * FROM ${table}`);
    db.exec(`DROP TABLE ${table}`);
    db.exec(`ALTER TABLE ${table}__new RENAME TO ${table}`);
    for (const q of idx) db.exec(q);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
}

export function openDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  // زيت الزيتون في طلبات الشراء (بالتنكة) وفي نشرة الأسعار، لقواعد أُنشئت قبل ذلك
  widenChecks(db, 'users', [["CHECK (account_type IN ('feed_trader','grain_trader','sheep_trader','breeder','butcher','buyer'))", "CHECK (account_type IN ('feed_trader','grain_trader','sheep_trader','breeder','butcher','buyer','vet','agri','vet_pharmacy','agri_pharmacy'))"],
    ["CHECK (account_type IN ('feed_trader','grain_trader','sheep_trader','breeder','butcher','buyer','vet','agri'))", "CHECK (account_type IN ('feed_trader','grain_trader','sheep_trader','breeder','butcher','buyer','vet','agri','vet_pharmacy','agri_pharmacy'))"],
    ["CHECK (account_type IN ('feed_trader','grain_trader','sheep_trader','breeder','butcher','buyer','vet'))", "CHECK (account_type IN ('feed_trader','grain_trader','sheep_trader','breeder','butcher','buyer','vet','agri','vet_pharmacy','agri_pharmacy'))"]]); // الطبيب البيطري والمهندس الزراعي
  // حُذف الطبيب البيطري والمهندس الزراعي (قرار محمد 02-12-2026): حساباتهما تصير «مشتري»، وخدماتهما تُوقف
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get()) db.exec("UPDATE users SET account_type='buyer', kind='مشتري' WHERE account_type IN ('vet','agri')");
  widenChecks(db, 'svc_listings', [["CHECK (kind IN ('equipment','labor','vet'))", "CHECK (kind IN ('equipment','labor','vet','agri'))"]]);
  widenChecks(db, 'requests', [["CHECK (category IN ('grain','feed','livestock','meat'))", "CHECK (category IN ('grain','feed','livestock','meat','oil'))"], ["CHECK (unit IN ('head','carcass','bag','ton'))", "CHECK (unit IN ('head','carcass','bag','ton','tin'))"]]);
  widenChecks(db, 'bulletin_markets', [['name TEXT NOT NULL UNIQUE,', 'name TEXT NOT NULL,']]);
  if (!db.prepare('PRAGMA table_info(bulletin_markets)').all().some((c) => c.name === 'governorate')) db.exec('ALTER TABLE bulletin_markets ADD COLUMN governorate TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS bulletin_market_name_gov ON bulletin_markets(name, governorate)');
  widenChecks(db, 'bulletin_items', [["CHECK (category IN ('livestock','feed','grain','other'))", "CHECK (category IN ('livestock','feed','grain','oil','other'))"]]);
  if (!db.prepare('PRAGMA table_info(requests)').all().some((c) => c.name === 'oil_grade')) db.exec('ALTER TABLE requests ADD COLUMN oil_grade TEXT');
  if (!db.prepare('PRAGMA table_info(requests)').all().some((c) => c.name === 'oil_age')) db.exec('ALTER TABLE requests ADD COLUMN oil_age TEXT');
  // ترقية قاعدة أقدم: أعمدة المواشي
  const cols = db.prepare('PRAGMA table_info(auctions)').all().map((c) => c.name);
  for (const [c, t] of [['species', 'TEXT'], ['breed', 'TEXT'], ['sex', 'TEXT'], ['age_months', 'INTEGER'], ['avg_weight_kg', 'INTEGER'], ['health_note', 'TEXT']])
    if (!cols.includes(c)) db.exec(`ALTER TABLE auctions ADD COLUMN ${c} ${t}`);
  // زيت الزيتون: الدرجة، الموسم، الحموضة (بالمئة × 100)، المعصرة
  for (const [c, t] of [['oil_grade', 'TEXT'], ['oil_season', 'TEXT'], ['oil_acidity', 'INTEGER'], ['oil_press', 'TEXT'], ['oil_age', 'TEXT']])
    if (!cols.includes(c)) db.exec(`ALTER TABLE auctions ADD COLUMN ${c} ${t}`);
  if (!cols.includes('center_id')) db.exec('ALTER TABLE auctions ADD COLUMN center_id INTEGER');
  if (!cols.includes('urgent')) db.exec('ALTER TABLE auctions ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0');   // بيع مستعجل
  const ucols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);                                // منطقة المستخدم: لمعرفة الأقرب
  if (!db.prepare('PRAGMA table_info(urgent_alerts)').all().some((c) => c.name === 'opened_at')) db.exec('ALTER TABLE urgent_alerts ADD COLUMN opened_at INTEGER'); // متى فتح المُبلَّغ العرض
  if (!db.prepare('PRAGMA table_info(media)').all().some((c) => c.name === 'status')) db.exec("ALTER TABLE media ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'"); // approved | pending
  if (!ucols.includes('governorate')) db.exec('ALTER TABLE users ADD COLUMN governorate TEXT');
  if (!ucols.includes('village_id')) db.exec('ALTER TABLE users ADD COLUMN village_id INTEGER');
  if (!cols.includes('origin_village_id')) db.exec('ALTER TABLE auctions ADD COLUMN origin_village_id INTEGER');
  // جدول الرسوم: مواشي التربية، والبيع من سوق حلال مربوط، وتمييز العرض
  for (const [c, t] of [['stud', 'INTEGER NOT NULL DEFAULT 0'], ['yard', 'INTEGER NOT NULL DEFAULT 0'], ['featured_at', 'INTEGER'], ['feature_fee', 'INTEGER NOT NULL DEFAULT 0'], ['bp_kind', 'TEXT'], ['live_url', 'TEXT'], ['live_push', 'INTEGER']])
    if (!cols.includes(c)) db.exec(`ALTER TABLE auctions ADD COLUMN ${c} ${t}`);
  const oc = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
  for (const [c, t] of [['arrived_at', 'INTEGER'], ['delivered_at', 'INTEGER'], ['boarding_days', 'INTEGER NOT NULL DEFAULT 0'], ['boarding_fee', 'INTEGER NOT NULL DEFAULT 0'], ['transport_seller', 'INTEGER NOT NULL DEFAULT 0'], ['dest_village_id', 'INTEGER'], ['dest_center_id', 'INTEGER'], ['transport_route', 'INTEGER NOT NULL DEFAULT 0'], ['transport_buyer', 'INTEGER NOT NULL DEFAULT 0']])
    if (!oc.includes(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} ${t}`);
  // رسم الأمر من جدول الرسوم: مبلغ ثابت (للرأس × العدد)، وحد أدنى، وحد أعلى نسبةً من الثمن. فارغة في الأوامر القديمة
  for (const [c, t] of [['fee_fixed', 'INTEGER NOT NULL DEFAULT 0'], ['fee_min', 'INTEGER NOT NULL DEFAULT 0'], ['fee_cap_bps', 'INTEGER'], ['fee_rule', 'TEXT']])
    if (!oc.includes(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} ${t}`);
  // الحصص مثل الأسهم: ربط الفرصة بصنف من نشرة الأسعار لتُحسب قيمتها اليومية، وقائمة متابعة
  const opc = db.prepare('PRAGMA table_info(opportunities)').all().map((c) => c.name);
  if (!opc.includes('bulletin_item_id')) db.exec('ALTER TABLE opportunities ADD COLUMN bulletin_item_id INTEGER');
  if (!opc.includes('value_units_milli')) db.exec('ALTER TABLE opportunities ADD COLUMN value_units_milli INTEGER'); // كمية الأصل بوحدة صنف النشرة × 1000
  // إيصالات الحصص: عند المشاركة وعند التوزيع، كل رسم في سطر
  db.exec(`CREATE TABLE IF NOT EXISTS share_receipts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, opportunity_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('join','payout','buy','sell')), ref_id INTEGER, lines TEXT NOT NULL, total INTEGER NOT NULL, currency TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (kind, opportunity_id, user_id, ref_id))`);
  widenChecks(db, 'reservations', [["CHECK (status IN ('held','confirmed','expired','refunded'))", "CHECK (status IN ('held','confirmed','expired','refunded','sold'))"]]);
  widenChecks(db, 'assets', [["CHECK (kind IN ('grain','sheep','feed','other'))", "CHECK (kind IN ('grain','sheep','feed','oil','other'))"]]);
  widenChecks(db, 'orders', [["CHECK (status IN ('awaiting_weight','awaiting_payment','paid','delivered','void'))", "CHECK (status IN ('awaiting_weight','awaiting_payment','paid','delivered','void','refunded'))"]]);
  { // حجز ثمن البيع حتى الاستلام: الرمز، والمحجوز، وما خرج منه
    const oc = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
    for (const [c, t] of [['hold_amount', 'INTEGER NOT NULL DEFAULT 0'], ['released', 'INTEGER NOT NULL DEFAULT 0'], ['refunded', 'INTEGER NOT NULL DEFAULT 0'],
      ['handover_code', 'TEXT'], ['code_tries', 'INTEGER NOT NULL DEFAULT 0'], ['delivered_milli', 'INTEGER NOT NULL DEFAULT 0']])
      if (!oc.includes(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} ${t}`);
  }
  db.exec(`
CREATE TABLE IF NOT EXISTS order_handovers (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  qty_milli INTEGER NOT NULL, weight_milli INTEGER, note TEXT, no_code TEXT,
  seller_amount INTEGER NOT NULL, commission_part INTEGER NOT NULL, transport_part INTEGER NOT NULL, buyer_part INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','released','refunded')),
  by_id INTEGER REFERENCES users(id), at INTEGER NOT NULL, release_at INTEGER NOT NULL, released_at INTEGER);
CREATE INDEX IF NOT EXISTS order_handovers_due ON order_handovers(status, release_at);
CREATE TABLE IF NOT EXISTS order_disputes (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), by_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  decision TEXT CHECK (decision IN ('release','partial','refund')), refund INTEGER NOT NULL DEFAULT 0, note TEXT,
  created_at INTEGER NOT NULL, resolved_at INTEGER, resolved_by INTEGER);
CREATE TABLE IF NOT EXISTS order_files (
  id INTEGER PRIMARY KEY, ref_type TEXT NOT NULL CHECK (ref_type IN ('handover','dispute')), ref_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','pdf')), mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL UNIQUE,
  by_id INTEGER, created_at INTEGER NOT NULL);`);
  { // الشهادة البيطرية وتأكيد المشتري للاستلام
    const hc = db.prepare('PRAGMA table_info(order_handovers)').all().map((c) => c.name);
    for (const [c, t] of [['vet_cert_no', 'TEXT'], ['vet_name', 'TEXT'], ['vet_date', 'TEXT'], ['confirmed_at', 'INTEGER'], ['confirm_kind', 'TEXT']])
      if (!hc.includes(c)) db.exec(`ALTER TABLE order_handovers ADD COLUMN ${c} ${t}`);
    if (!db.prepare('PRAGMA table_info(order_files)').all().some((c) => c.name === 'tag')) db.exec('ALTER TABLE order_files ADD COLUMN tag TEXT');
  }
  { // إثبات الأصل في القاعدة نفسها (والشهادة البيطرية نوع منه)، ووثائق العرض: شهادة بيطرية وشهادة ميزان
    db.exec(`CREATE TABLE IF NOT EXISTS asset_proofs (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
      kind TEXT NOT NULL CHECK (kind IN ('purchase','weigh','vet','inspect','count','sale','other')), title TEXT NOT NULL, note TEXT, count_n INTEGER, weight_g INTEGER,
      by_id INTEGER REFERENCES users(id), created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS asset_proofs_opp ON asset_proofs(opportunity_id, created_at);
    CREATE TABLE IF NOT EXISTS proof_files (id INTEGER PRIMARY KEY, proof_id INTEGER NOT NULL REFERENCES asset_proofs(id), kind TEXT NOT NULL CHECK (kind IN ('image','video','pdf')),
      mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS auction_docs (id INTEGER PRIMARY KEY, auction_id INTEGER NOT NULL REFERENCES auctions(id),
      kind TEXT NOT NULL CHECK (kind IN ('vet','weigh')), cert_no TEXT NOT NULL, issuer TEXT NOT NULL, issued_date TEXT NOT NULL, weight_g INTEGER,
      file_kind TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL UNIQUE, by_id INTEGER, created_at INTEGER NOT NULL);`);
    widenChecks(db, 'asset_proofs', [["CHECK (kind IN ('purchase','weigh','inspect','count','sale','other'))", "CHECK (kind IN ('purchase','weigh','vet','inspect','count','sale','other'))"]]);
    if (!db.prepare('PRAGMA table_info(order_handovers)').all().some((c) => c.name === 'vet_doc_id')) db.exec('ALTER TABLE order_handovers ADD COLUMN vet_doc_id INTEGER');
  }
  widenChecks(db, 'feed_stock', [["CHECK (category IN ('feed','grain'))", "CHECK (category IN ('feed','grain','fertilizer','seed'))"]]); // سماد وبذار في مراكز البيزار
  widenChecks(db, 'share_receipts', [["CHECK (kind IN ('join','payout'))", "CHECK (kind IN ('join','payout','buy','sell'))"]]);
  // سوق الحصص بين المشاركين، وتكلفة الحصة لكل مالك (من اشترى من مشارك آخر دفع سعرًا غير سعر الاشتراك)
  if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'unit_cost')) db.exec('ALTER TABLE reservations ADD COLUMN unit_cost INTEGER');
  db.exec(`CREATE TABLE IF NOT EXISTS share_listings (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL, seller_id INTEGER NOT NULL, shares INTEGER NOT NULL CHECK (shares > 0),
    remaining INTEGER NOT NULL CHECK (remaining >= 0), price INTEGER NOT NULL CHECK (price > 0), status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','filled','cancelled')), created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS share_trades (id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL, opportunity_id INTEGER NOT NULL, seller_id INTEGER NOT NULL, buyer_id INTEGER NOT NULL,
    shares INTEGER NOT NULL, price INTEGER NOT NULL, fee INTEGER NOT NULL, idem_key TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (buyer_id, idem_key));
  CREATE TABLE IF NOT EXISTS invest_plans (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 28),
    kind TEXT NOT NULL DEFAULT 'any', status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','deleted')), last_month TEXT, last_note TEXT, created_at INTEGER NOT NULL);`);
  // التسمين: أهداف الفرصة وقاعدة النفوق، وسجل العلف، والنفوق، والتعويضات (تُنشأ هنا لأن البيانات التجريبية تحتاجها)
  db.exec(`CREATE TABLE IF NOT EXISTS opp_fatten (opportunity_id INTEGER PRIMARY KEY REFERENCES opportunities(id), target_adg_g INTEGER, target_fcr_x100 INTEGER,
      allow_mort_bps INTEGER NOT NULL DEFAULT 200, excess_cover TEXT NOT NULL DEFAULT 'operator' CHECK (excess_cover IN ('operator','insurance','participants')), insurer TEXT, policy_no TEXT, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS opp_feed (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL REFERENCES opportunities(id), kg INTEGER NOT NULL CHECK (kg > 0), cost INTEGER, note TEXT, at INTEGER NOT NULL, by_id INTEGER, idem_key TEXT NOT NULL, UNIQUE (opportunity_id, idem_key));
    CREATE TABLE IF NOT EXISTS opp_deaths (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL REFERENCES opportunities(id), heads INTEGER NOT NULL CHECK (heads > 0), weight_g INTEGER, cause TEXT NOT NULL, vet_name TEXT NOT NULL, tags TEXT, at INTEGER NOT NULL, by_id INTEGER, idem_key TEXT NOT NULL, UNIQUE (opportunity_id, idem_key));
    CREATE TABLE IF NOT EXISTS opp_credits (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL REFERENCES opportunities(id), death_id INTEGER, source TEXT NOT NULL CHECK (source IN ('operator','insurance','salvage')),
      label TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0), status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('pending','received')), created_at INTEGER NOT NULL, received_at INTEGER);`);
  db.exec(`CREATE TABLE IF NOT EXISTS opp_strategies (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL REFERENCES opportunities(id), label TEXT NOT NULL, description TEXT,
    hold_days INTEGER, est_sale INTEGER NOT NULL, est_expenses INTEGER NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0);`); // خطط البيع (أيضًا في oppx.js)
  // الشراء بالأجل حتى البيع: سقف لكل مربٍّ، ومشتريات العلف الآجلة، وسدادها من ثمن البيع أو نقدًا
  db.exec(`CREATE TABLE IF NOT EXISTS credit_lines (user_id INTEGER PRIMARY KEY REFERENCES users(id), limit_amount INTEGER NOT NULL DEFAULT 0, guarantor_name TEXT, guarantor_phone TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen')), frozen_reason TEXT, note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS credit_buys (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), feed_order_id INTEGER NOT NULL UNIQUE REFERENCES feed_orders(id), label TEXT NOT NULL,
      cash_price INTEGER NOT NULL, credit_price INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL, due_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid')), overdue_notified INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, paid_at INTEGER);
    CREATE TABLE IF NOT EXISTS credit_pays (id INTEGER PRIMARY KEY, credit_buy_id INTEGER NOT NULL REFERENCES credit_buys(id), amount INTEGER NOT NULL CHECK (amount > 0), source TEXT NOT NULL CHECK (source IN ('sale','cash','guarantor')),
      ref TEXT, created_at INTEGER NOT NULL);`);
  { const fo = db.prepare('PRAGMA table_info(feed_orders)').all().map((c) => c.name);
    if (!fo.includes('pay_mode')) db.exec("ALTER TABLE feed_orders ADD COLUMN pay_mode TEXT NOT NULL DEFAULT 'cash'");
    if (!fo.includes('credit_total')) db.exec('ALTER TABLE feed_orders ADD COLUMN credit_total INTEGER'); }
  // تمويل المزارعين بالسَّلَم: شروط العقد، وطلبات المزارعين، وتسوية نقص المحصول
  // عقود المشاركة الموقّعة إلكترونيًا، ورموز توقيعها، وحالة توثيقها لدى الكاتب بالعدل
  db.exec(`CREATE TABLE IF NOT EXISTS opp_contracts (id INTEGER PRIMARY KEY, contract_no TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE, opportunity_id INTEGER NOT NULL REFERENCES opportunities(id),
      user_id INTEGER NOT NULL REFERENCES users(id), version TEXT NOT NULL, body TEXT NOT NULL, body_hash TEXT NOT NULL, phone TEXT, ip TEXT, user_agent TEXT, method TEXT NOT NULL, signed_at INTEGER NOT NULL,
      notary_status TEXT NOT NULL DEFAULT 'none' CHECK (notary_status IN ('none','requested','scheduled','notarized','cancelled')), notary_requested_at INTEGER, notary_office TEXT, notary_at INTEGER,
      notary_ref TEXT, notary_done_at INTEGER, notary_note TEXT, UNIQUE (opportunity_id, user_id));
    CREATE TABLE IF NOT EXISTS contract_codes (user_id INTEGER NOT NULL, opportunity_id INTEGER NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, opportunity_id));`);
  db.exec(`CREATE TABLE IF NOT EXISTS salam_terms (opportunity_id INTEGER PRIMARY KEY REFERENCES opportunities(id), farmer_name TEXT NOT NULL, farmer_user_id INTEGER, village TEXT, area_dunum REAL, yield_kg_dunum INTEGER,
      crop TEXT NOT NULL, grade TEXT NOT NULL, unit_price INTEGER NOT NULL, delivery_from INTEGER NOT NULL, delivery_to INTEGER NOT NULL, delivery_place TEXT NOT NULL, uses TEXT NOT NULL DEFAULT '[]',
      guarantee_kind TEXT NOT NULL CHECK (guarantee_kind IN ('guarantor','pledge','insurance')), guarantee_note TEXT, request_id INTEGER,
      paid_at INTEGER, delivered_milli INTEGER NOT NULL DEFAULT 0, delivered_at INTEGER, grade_note TEXT, shortfall_milli INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS salam_requests (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), village TEXT NOT NULL, crop TEXT NOT NULL, area_dunum REAL NOT NULL, yield_kg_dunum INTEGER,
      amount INTEGER NOT NULL, uses TEXT NOT NULL DEFAULT '[]', guarantee TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','approved','rejected','funded')),
      review_note TEXT, opportunity_id INTEGER, created_at INTEGER NOT NULL, reviewed_at INTEGER);
    CREATE TABLE IF NOT EXISTS salam_settle (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL REFERENCES opportunities(id), label TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), idem_key TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (opportunity_id, idem_key));`);
  db.exec(SCHEMA2); // الأقسام الجديدة
  // الصيدليات كمتجر متكامل (على طريقة متاجر المبيدات والأسمدة): الآفة والمحصول للصنف، السعر قبل الخصم، واتساب الصيدلية، مدة الإرجاع، وتقييم الزبائن
  { const pc = db.prepare('PRAGMA table_info(ph_products)').all().map((c) => c.name);
    for (const [c, t] of [['targets', 'TEXT'], ['crops', 'TEXT'], ['old_price', 'INTEGER']]) if (!pc.includes(c)) db.exec(`ALTER TABLE ph_products ADD COLUMN ${c} ${t}`);
    const sc = db.prepare('PRAGMA table_info(ph_stores)').all().map((c) => c.name);
    for (const [c, t] of [['whatsapp', 'TEXT'], ['return_days', 'INTEGER NOT NULL DEFAULT 0']]) if (!sc.includes(c)) db.exec(`ALTER TABLE ph_stores ADD COLUMN ${c} ${t}`);
    db.exec(`CREATE TABLE IF NOT EXISTS ph_reviews (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL UNIQUE REFERENCES ph_orders(id), store_id INTEGER NOT NULL REFERENCES ph_stores(id),
      customer_id INTEGER NOT NULL REFERENCES users(id), stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5), comment TEXT, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`); }
  // «احجز بيعك»: المقيّمون المعتمدون، وطلبات حجز البيع التي يتابعها التشغيل ويعرضها المقيّم
  db.exec(`CREATE TABLE IF NOT EXISTS assessors (id INTEGER PRIMARY KEY, name TEXT NOT NULL, cert_no TEXT NOT NULL UNIQUE, phone TEXT, governorate TEXT NOT NULL, area TEXT,
      kinds TEXT NOT NULL DEFAULT '', user_id INTEGER UNIQUE REFERENCES users(id), active INTEGER NOT NULL DEFAULT 1, note TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS bookings (id INTEGER PRIMARY KEY, seller_id INTEGER REFERENCES users(id), seller_name TEXT NOT NULL, phone TEXT NOT NULL,
      sale_type TEXT NOT NULL CHECK (sale_type IN ('commercial','stud','special','yard')), category TEXT NOT NULL, species TEXT, quantity TEXT NOT NULL,
      governorate TEXT NOT NULL, village TEXT, preferred TEXT, note TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','assessing','assessed','cancelled')),
      assessor_id INTEGER REFERENCES assessors(id), sale_date TEXT, auction_id INTEGER REFERENCES auctions(id), staff_note TEXT, cancel_reason TEXT,
      created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS bookings_status ON bookings(status);`);
  db.exec('CREATE TABLE IF NOT EXISTS opp_watch (user_id INTEGER NOT NULL, opportunity_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, opportunity_id))');
  const fc = db.prepare('PRAGMA table_info(feed_centers)').all().map((c) => c.name);
  for (const [c, t] of [['open_24h', 'INTEGER NOT NULL DEFAULT 1'], ['open_from', 'TEXT'], ['open_to', 'TEXT']]) if (!fc.includes(c)) db.exec(`ALTER TABLE feed_centers ADD COLUMN ${c} ${t}`);
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'deleted_at')) db.exec('ALTER TABLE users ADD COLUMN deleted_at INTEGER');
  // كلمة مرور اختيارية للمستخدم (مجزّأة بـ scrypt)، وعداد المحاولات الخاطئة لكل رقم
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'password_hash')) db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT');
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL');
  db.exec('CREATE TABLE IF NOT EXISTS login_fails (phone TEXT PRIMARY KEY, fails INTEGER NOT NULL DEFAULT 0, first_at INTEGER NOT NULL, locked_until INTEGER)');
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'notify_sms')) db.exec('ALTER TABLE users ADD COLUMN notify_sms INTEGER NOT NULL DEFAULT 1');
  for (const t of ['users', 'feed_centers'])
    if (!db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'branch_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN branch_id INTEGER`);
  return db;
}

// معاملة ذرية: إمّا تكتمل كلها أو لا شيء
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
