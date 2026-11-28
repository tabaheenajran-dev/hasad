// زيت الزيتون: صنف في السوق، يُباع بالتنكة بسعر ثابت أو بالمزاد
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const H = 3600 * 1000;
const up = mkdtempSync(path.join(tmpdir(), 'hasad-oil-'));
const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, uploads: up });
await new Promise((r) => server.listen(0, r));
after(() => { server.close(); rmSync(up, { recursive: true, force: true }); });
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];

test('زيت الزيتون: عرض بالتنكة بسعر ثابت، اعتماد، شراء جزئي، وظهوره بصنفه في السوق', async () => {
  const [adm, seller, buyer] = await Promise.all([10, 21, 25].map(login));
  const r = await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'زيت زيتون بكر، عفرين', category: 'oil', oil_grade: 'extra_virgin', oil_age: 'new', oil_season: '2025/2026', oil_acidity: 45, oil_press: 'معصرة عفرين الحديثة', quantity_milli: 40_000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, currency: 'USD', start_price: 95_00, duration_ms: 7 * 24 * H, location: 'معصرة القرية', center_id: 1 });
  assert.ok(r.ok, JSON.stringify(r));
  await api(adm, 'POST', `/api/auctions/${r.data.id}/approve`);
  const o = await api(buyer, 'POST', `/api/auctions/${r.data.id}/buy`, { quantity_milli: 3000, idem: 'oil-buy-0001' }); assert.ok(o.ok, JSON.stringify(o));
  assert.equal(o.data.order.total, 285_00); // 3 تنكات × 95
  const a = (await api(null, 'GET', '/api/auctions')).data.find((x) => x.id === r.data.id);
  assert.deepEqual([a.category, a.unit, a.bag_weight_kg, a.sold_milli], ['oil', 'تنكة', 16, 3000]);
  assert.deepEqual([a.oil_grade, a.oil_season, a.oil_acidity, a.oil_press, a.oil_age], ['extra_virgin', '2025/2026', 45, 'معصرة عفرين الحديثة', 'new']);
  assert.equal((await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'x', category: 'غير معروف', quantity_milli: 1000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, currency: 'USD', start_price: 1_00, duration_ms: H, center_id: 1 })).code, 'INVALID');
});

test('زيت الزيتون: الدرجة مطلوبة، والبيع بالتنكة أو الدفعة أو الطن فقط، والحموضة في حدودها', async () => {
  const seller = await login(22);
  const base = { mode: 'fixed', title: 'زيت', category: 'oil', oil_age: 'old', quantity_milli: 5000, unit: 'تنكة', price_basis: 'bag', currency: 'USD', start_price: 90_00, duration_ms: 24 * H, center_id: 1 };
  assert.equal((await api(seller, 'POST', '/api/auctions', base)).code, 'INVALID');
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin', oil_age: undefined })).code, 'INVALID'); // جديد أم قديم مطلوب
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin', oil_age: 'middle' })).code, 'INVALID');                                   // بلا درجة
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin', price_basis: 'head' })).code, 'INVALID');
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin', oil_acidity: 2000 })).code, 'INVALID');
  const r = await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin' });                             // وزن التنكة 16 افتراضيًا
  assert.ok(r.ok);
  assert.equal((await api(seller, 'GET', `/api/auctions/${r.data.id}`)).data.bag_weight_kg, 16);
});

test('زيت الزيتون: طلب شراء بالتنكة يصل لمن عرض زيتًا، ويُقبل عرضه فيصير أمر تسليم بشروط المنصة', async () => {
  const [seller, buyer] = await Promise.all([21, 25].map(login)); // البائع 21 عرض زيتًا في الاختبار الأول
  const r = await api(buyer, 'POST', '/api/requests', { category: 'oil', oil_grade: 'extra_virgin', oil_age: 'new', product: 'زيت زيتون بكر ممتاز', quantity_milli: 10_000, unit: 'tin', bag_kg: 16, center_id: 1, max_price: 100_00, days: 3 });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.data.notified >= 1);
  assert.equal((await api(buyer, 'POST', '/api/requests', { category: 'oil', oil_grade: 'virgin', oil_age: 'new', product: 'زيت', quantity_milli: 1000, unit: 'tin', center_id: 1, days: 3 })).code, 'INVALID'); // بلا وزن التنكة
  assert.equal((await api(buyer, 'POST', '/api/requests', { category: 'oil', oil_grade: 'virgin', oil_age: 'new', product: 'زيت', quantity_milli: 1000, unit: 'head', bag_kg: 16, center_id: 1, days: 3 })).code, 'INVALID');
  const of = await api(seller, 'POST', `/api/requests/${r.data.id}/offer`, { price: 92_00, quantity_milli: 4000 }); assert.ok(of.ok, JSON.stringify(of));
  const q = (await api(buyer, 'GET', `/api/requests/${r.data.id}`)).data;
  const acc = await api(buyer, 'POST', `/api/requests/${r.data.id}/accept`, { offer_id: q.offers[0].id }); assert.ok(acc.ok, JSON.stringify(acc));
  assert.equal(acc.data.total, 368_00); // 4 تنكات × 92
  const a = (await api(null, 'GET', `/api/auctions/${acc.data.auction_id}`)).data;
  assert.deepEqual([a.category, a.unit, a.bag_weight_kg, a.oil_grade, a.oil_age], ['oil', 'تنكة', 16, 'extra_virgin', 'new']);
  assert.equal((await api(buyer, 'POST', '/api/requests', { category: 'oil', oil_grade: 'virgin', product: 'زيت', quantity_milli: 1000, unit: 'tin', bag_kg: 16, center_id: 1, days: 3 })).code, 'INVALID'); // بلا جديد أو قديم
  assert.equal((await api(buyer, 'POST', '/api/requests', { category: 'oil', product: 'زيت', quantity_milli: 1000, unit: 'tin', bag_kg: 16, center_id: 1, days: 3 })).code, 'INVALID'); // بلا درجة
});

test('زيت الزيتون: بيع مستعجل ومزاد بنفس شروط المنصة (اعتماد ثم إبلاغ الأقرب)', async () => {
  const [adm, seller] = await Promise.all([10, 22].map(login));
  const r = await api(seller, 'POST', '/api/auctions', { mode: 'auction', title: 'زيت زيتون عادي مستعجل', category: 'oil', oil_grade: 'ordinary', oil_age: 'old', quantity_milli: 20_000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, currency: 'USD', start_price: 60_00, min_increment: 1_00, duration_ms: 24 * H, location: 'القرية', center_id: 1, urgent: true });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal((await api(null, 'GET', `/api/auctions/${r.data.id}`)).status, 404); // لا يظهر قبل الاعتماد
  await api(adm, 'POST', `/api/auctions/${r.data.id}/approve`);
  const a = (await api(null, 'GET', `/api/auctions/${r.data.id}`)).data;
  assert.deepEqual([a.status, a.urgent, a.category], ['open', 1, 'oil']);
});

test('ترقية قاعدة قديمة: طلبات الشراء تقبل زيت الزيتون بالتنكة دون فقد البيانات', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(path.join(tmpdir(), 'hasad-mig-')), f = path.join(dir, 'old.sqlite');
  const old = openDb(f);
  seed(old, T.now);
  old.exec("PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; ALTER TABLE requests RENAME TO requests_x; CREATE TABLE requests (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), category TEXT NOT NULL CHECK (category IN ('grain','feed','livestock','meat')), species TEXT, product TEXT NOT NULL, quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0), unit TEXT NOT NULL CHECK (unit IN ('head','carcass','bag','ton')), bag_kg INTEGER, center_id INTEGER NOT NULL REFERENCES feed_centers(id), max_price INTEGER, currency TEXT NOT NULL DEFAULT 'USD', note TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','fulfilled','cancelled','expired')), accepted_offer_id INTEGER, order_id INTEGER, filled_milli INTEGER NOT NULL DEFAULT 0, repeat_weekly INTEGER NOT NULL DEFAULT 0, next_at INTEGER, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL); INSERT INTO requests SELECT id,user_id,category,species,product,quantity_milli,unit,bag_kg,center_id,max_price,currency,note,status,accepted_offer_id,order_id,filled_milli,repeat_weekly,next_at,expires_at,created_at FROM requests_x; DROP TABLE requests_x; PRAGMA foreign_keys=ON;");
  assert.ok(old.prepare('SELECT COUNT(*) n FROM requests').get().n > 0);
  const before = old.prepare('SELECT COUNT(*) n FROM requests').get().n;
  assert.throws(() => old.prepare("INSERT INTO requests (user_id,category,product,quantity_milli,unit,center_id,expires_at,created_at) VALUES (25,'oil','x',1000,'tin',1,1,1)").run());
  old.close();
  const db2 = openDb(f);
  assert.equal(db2.prepare('SELECT COUNT(*) n FROM requests').get().n, before);
  db2.prepare("INSERT INTO requests (user_id,category,product,quantity_milli,unit,bag_kg,center_id,expires_at,created_at) VALUES (25,'oil','x',1000,'tin',16,1,1,1)").run();
  assert.equal(db2.prepare('PRAGMA foreign_key_check').all().length, 0);
  db2.close(); rmSync(dir, { recursive: true, force: true });
  void DatabaseSync;
});

test('شريط البورصة: أسعار السوق الآن بوحدة موحّدة، والزيت للتنكة بدرجته', async () => {
  const t = (await api(null, 'GET', '/api/ticker')).data;
  const sheep = t.find((g) => g.cat === 'livestock' && g.sub === 'sheep');
  assert.ok(sheep && sheep.unit === 'head' && sheep.min > 0 && sheep.max >= sheep.min);
  const oil = t.find((g) => g.cat === 'oil' && g.sub === 'extra_virgin');           // من العرض المعتمد في الاختبار الأول
  assert.deepEqual([oil.unit, oil.min], ['tin', 95_00]); assert.ok(oil.count >= 1); // ومعه عروض الزيت في البيانات التجريبية
  assert.ok(t.some((g) => g.cat === 'grain' && g.unit === 'ton') && t.some((g) => g.cat === 'feed' && g.unit === 'bag'));
  const virgin = t.find((g) => g.sub === 'virgin'); assert.ok(!virgin || virgin.count === 1, 'العرض غير المعتمد لا يظهر في الشريط'); // البكر الظاهر هو عرض البيانات التجريبية المعتمد فقط
});
