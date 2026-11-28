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
  const r = await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'زيت زيتون بكر، عفرين', category: 'oil', oil_grade: 'extra_virgin', oil_season: '2025/2026', oil_acidity: 45, oil_press: 'معصرة عفرين الحديثة', quantity_milli: 40_000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, currency: 'USD', start_price: 95_00, duration_ms: 7 * 24 * H, location: 'معصرة القرية', center_id: 1 });
  assert.ok(r.ok, JSON.stringify(r));
  await api(adm, 'POST', `/api/auctions/${r.data.id}/approve`);
  const o = await api(buyer, 'POST', `/api/auctions/${r.data.id}/buy`, { quantity_milli: 3000, idem: 'oil-buy-0001' }); assert.ok(o.ok, JSON.stringify(o));
  assert.equal(o.data.order.total, 285_00); // 3 تنكات × 95
  const a = (await api(null, 'GET', '/api/auctions')).data.find((x) => x.id === r.data.id);
  assert.deepEqual([a.category, a.unit, a.bag_weight_kg, a.sold_milli], ['oil', 'تنكة', 16, 3000]);
  assert.deepEqual([a.oil_grade, a.oil_season, a.oil_acidity, a.oil_press], ['extra_virgin', '2025/2026', 45, 'معصرة عفرين الحديثة']);
  assert.equal((await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'x', category: 'غير معروف', quantity_milli: 1000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, currency: 'USD', start_price: 1_00, duration_ms: H, center_id: 1 })).code, 'INVALID');
});

test('زيت الزيتون: الدرجة مطلوبة، والبيع بالتنكة أو الدفعة أو الطن فقط، والحموضة في حدودها', async () => {
  const seller = await login(22);
  const base = { mode: 'fixed', title: 'زيت', category: 'oil', quantity_milli: 5000, unit: 'تنكة', price_basis: 'bag', currency: 'USD', start_price: 90_00, duration_ms: 24 * H, center_id: 1 };
  assert.equal((await api(seller, 'POST', '/api/auctions', base)).code, 'INVALID');                                   // بلا درجة
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin', price_basis: 'head' })).code, 'INVALID');
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin', oil_acidity: 2000 })).code, 'INVALID');
  const r = await api(seller, 'POST', '/api/auctions', { ...base, oil_grade: 'virgin' });                             // وزن التنكة 16 افتراضيًا
  assert.ok(r.ok);
  assert.equal((await api(seller, 'GET', `/api/auctions/${r.data.id}`)).data.bag_weight_kg, 16);
});

test('شريط البورصة: أسعار السوق الآن بوحدة موحّدة، والزيت للتنكة بدرجته', async () => {
  const t = (await api(null, 'GET', '/api/ticker')).data;
  const sheep = t.find((g) => g.cat === 'livestock' && g.sub === 'sheep');
  assert.ok(sheep && sheep.unit === 'head' && sheep.min > 0 && sheep.max >= sheep.min);
  const oil = t.find((g) => g.cat === 'oil' && g.sub === 'extra_virgin');           // من العرض المعتمد في الاختبار الأول
  assert.deepEqual([oil.unit, oil.min, oil.count], ['tin', 95_00, 1]);
  assert.ok(t.some((g) => g.cat === 'grain' && g.unit === 'ton') && t.some((g) => g.cat === 'feed' && g.unit === 'bag'));
  assert.ok(!t.some((g) => g.sub === 'virgin'), 'العرض غير المعتمد لا يظهر في الشريط');
});
