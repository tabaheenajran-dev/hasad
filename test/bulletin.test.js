// نشرة الأسعار اليومية: يقرؤها الجميع، ويضعها موظف الإدارة بالليرة السورية، وتحسب التغير ومؤشر كل سوق
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const up = mkdtempSync(path.join(tmpdir(), 'hasad-bul-'));
const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, uploads: up });
await new Promise((r) => server.listen(0, r));
after(() => { server.close(); rmSync(up, { recursive: true, force: true }); });
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];

test('النشرة: يقرؤها الزائر، وفيها أصناف محمد والتغير ومؤشر لكل سوق', async () => {
  const b = (await api(null, 'GET', '/api/bulletin')).data;
  const names = b.markets.flatMap((m) => m.items.map((i) => i.name));
  for (const n of ['تبن', 'ذرة صفراء', 'سمسم', 'جلبان', 'علف كبسة', 'خروف عواس']) assert.ok(names.includes(n), n);
  const feed = b.markets.find((m) => m.name === 'مركز الأعلاف والحبوب');
  const tbn = feed.items.find((i) => i.name === 'تبن');
  assert.deepEqual([tbn.unit, tbn.price, tbn.prev_price, tbn.change_bps], ['طن', 1_850_000, 1_800_000, 278]); // +2.78%
  assert.ok(feed.index > 100 && feed.change_bps > 0);
  assert.ok(b.markets.every((x) => b.governorates.includes(x.governorate))); // كل سوق بمحافظته
  assert.deepEqual(b.markets.filter((x) => x.name === 'سوق المواشي').map((x) => x.governorate), ['حلب', 'حمص']); // الاسم نفسه في محافظتين
  assert.equal(feed.items.find((i) => i.name === 'جلبان').change_bps, null); // لم يتغير
});

test('النشرة: موظف الإدارة يضيف سوقًا وصنفًا وينشر أسعار اليوم؛ المستخدم العادي لا يستطيع', async () => {
  const [ops, user] = await Promise.all([11, 25].map(login));
  assert.equal((await api(user, 'POST', '/api/admin/bulletin/markets', { name: 'سوق الباب' })).status, 403);
  assert.equal((await api(user, 'POST', '/api/admin/bulletin/prices', { prices: [{ id: 1, price: 1 }] })).status, 403);
  assert.equal((await api(ops, 'POST', '/api/admin/bulletin/markets', { name: 'سوق الباب للمواشي' })).code, 'INVALID'); // المحافظة مطلوبة
  const m = await api(ops, 'POST', '/api/admin/bulletin/markets', { name: 'سوق الباب للمواشي', governorate: 'حلب' }); assert.ok(m.ok, JSON.stringify(m));
  assert.equal((await api(ops, 'POST', '/api/admin/bulletin/markets', { name: 'سوق الباب للمواشي', governorate: 'حلب' })).code, 'DUPLICATE');
  assert.ok((await api(ops, 'POST', '/api/admin/bulletin/markets', { name: 'سوق الباب للمواشي', governorate: 'حماة' })).ok); // الاسم نفسه في محافظة أخرى
  assert.equal((await api(ops, 'POST', `/api/admin/bulletin/markets/${m.data.id}`, { governorate: 'غير موجودة' })).code, 'INVALID');
  const it = await api(ops, 'POST', '/api/admin/bulletin/items', { market_id: m.data.id, name: 'خروف نعيمي', category: 'livestock', unit: 'كغ قائم', price: 50_000 }); assert.ok(it.ok, JSON.stringify(it));
  assert.equal((await api(ops, 'POST', '/api/admin/bulletin/items', { market_id: m.data.id, name: 'x y', category: 'livestock', unit: 'رأس', price: 0 })).code, 'INVALID');
  T.now += 24 * 3600 * 1000;
  const p = await api(ops, 'POST', '/api/admin/bulletin/prices', { prices: [{ id: it.data.id, price: 45_000 }] });
  assert.equal(p.data.changed, 1);
  const mk = (await api(null, 'GET', '/api/bulletin')).data.markets.find((x) => x.id === m.data.id);
  assert.deepEqual([mk.items[0].price, mk.items[0].prev_price, mk.items[0].change_bps, mk.index], [45_000, 50_000, -1000, 90]);
  assert.equal((await api(null, 'GET', `/api/bulletin/items/${it.data.id}/history`)).data.length, 2);
  // الإخفاء يخرجه من نشرة المستخدمين ويبقى في لوحة الإدارة، والحذف نهائي
  await api(ops, 'POST', `/api/admin/bulletin/items/${it.data.id}`, { active: false });
  assert.equal((await api(null, 'GET', '/api/bulletin')).data.markets.find((x) => x.id === m.data.id).items.length, 0);
  assert.equal((await api(ops, 'GET', '/api/admin/bulletin')).data.markets.find((x) => x.id === m.data.id).items.length, 1);
  assert.ok((await api(ops, 'POST', `/api/admin/bulletin/items/${it.data.id}/delete`)).ok);
  assert.equal((await api(ops, 'GET', '/api/admin/bulletin')).data.markets.find((x) => x.id === m.data.id).items.length, 0);
});
