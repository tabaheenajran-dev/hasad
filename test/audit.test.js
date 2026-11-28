// اختبارات انحدار لأخطاء التدقيق: كل اختبار يفشل على الكود قبل الإصلاح
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { ensureDocs } from './docs-helper.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const H = 3600 * 1000;
const servers = [], dirs = [];
after(() => { for (const s of servers) s.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

async function start({ live = false } = {}) {
  const old = process.env.HASAD_MODE;
  if (live) process.env.HASAD_MODE = 'live'; else delete process.env.HASAD_MODE;
  const db = openDb(), T = { now: Date.now() };
  seed(db, T.now);
  const up = mkdtempSync(path.join(tmpdir(), 'hasad-audit-')); dirs.push(up);
  const server = createApp(db, { clock: () => T.now, uploads: up });
  if (old === undefined) delete process.env.HASAD_MODE; else process.env.HASAD_MODE = old;
  await new Promise((r) => server.listen(0, r)); servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const raw = (method, p, body, cookie) => fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const api = async (cookie, method, p, body) => {
    const am = method === 'POST' && /^\/api\/auctions\/(\d+)\/approve$/.exec(p);
    if (am) await ensureDocs(db, base, cookie, +am[1], T.now);   // وثائق العرض المطلوبة قبل الاعتماد
    const r = await raw(method, p, body, cookie); return { status: r.status, ...(await r.json()) };
  };
  const cookieOf = (r) => r.headers.get('set-cookie')?.split(';')[0];
  const login = async (id) => cookieOf(await raw('POST', '/api/login', { user_id: id }));
  return { db, T, api, raw, login, cookieOf, key: () => 'k-' + Math.random().toString(36).slice(2) };
}

test('الوضع الحقيقي: لا دخول برقم الجوال وحده، ولا تسجيل بلا رمز، ولا رصيد تجريبي ولا قائمة مستخدمين', async () => {
  const s = await start({ live: true });
  assert.equal((await s.api(null, 'POST', '/api/login-phone', { phone: '0900000010' })).status, 403);
  assert.equal((await s.api(null, 'POST', '/api/register', { name: 'س', phone: '0933333333', account_type: 'buyer' })).status, 403);
  assert.deepEqual((await s.api(null, 'GET', '/api/demo-users')).data, []);
});

test('الوضع التجريبي: الدخول برقم الجوال للمستخدمين فقط، والموظف يدخل برمز', async () => {
  const s = await start();
  const staff = s.db.prepare("SELECT phone FROM users WHERE role='admin' LIMIT 1").get().phone;
  assert.equal((await s.api(null, 'POST', '/api/login-phone', { phone: staff })).status, 404);
});

test('مدير الفرع لا يغيّر الأدوار: لا يمنح دور مدير ولا يُنزل مدير الإدارة العامة', async () => {
  const s = await start();
  const hq = await s.login(10);
  await s.api(hq, 'POST', '/api/admin/staff', { name: 'مدير فرع حمص', phone: '0911111111', role: 'admin', branch_id: 2 });
  const code = (await s.api(null, 'POST', '/api/staff/code', { phone: '0911111111' })).data.demo_code;
  const br = s.cookieOf(await s.raw('POST', '/api/staff/login', { phone: '0911111111', code }));
  assert.equal((await s.api(br, 'POST', '/api/admin/users/25/role', { role: 'admin' })).status, 403);
  assert.equal((await s.api(br, 'POST', '/api/admin/users/10/role', { role: 'user' })).status, 403);
  assert.equal(s.db.prepare('SELECT role FROM users WHERE id=10').get().role, 'admin');
});

test('العملة دولار أو ليرة فقط: لا نص يُحقن في الصفحة', async () => {
  const s = await start();
  const samer = await s.login(23);
  const X = '"><img src=x onerror=alert(1)>';
  const r = await s.api(samer, 'POST', '/api/auctions', { mode: 'fixed', title: 'علف', category: 'feed', quantity_milli: 5000, unit: 'كيس', price_basis: 'bag', bag_weight_kg: 50, currency: X, start_price: 10_00, duration_ms: 24 * H, center_id: 1 });
  assert.equal(r.code, 'INVALID');
  assert.equal((await s.api(samer, 'POST', '/api/feed/stock', { center_id: 2, product: 'نخالة', bag_kg: 40, price: 9_00, add_bags: 0, currency: X })).code, 'INVALID');
});

test('إعادة طرح العرض غير المباع مرة واحدة فقط', async () => {
  const s = await start();
  const [adm, khaled] = await Promise.all([10, 21].map(s.login));
  const id = (await s.api(khaled, 'POST', '/api/auctions', { mode: 'fixed', title: 'قمح', category: 'grain', quantity_milli: 5000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 300_00, duration_ms: 2 * H, center_id: 1 })).data.id;
  await s.api(adm, 'POST', `/api/auctions/${id}/approve`); s.T.now += 3 * H; await s.api(null, 'GET', '/api/auctions');
  assert.ok((await s.api(khaled, 'POST', `/api/auctions/${id}/relist`, { duration_ms: 24 * H })).ok);
  assert.equal((await s.api(khaled, 'POST', `/api/auctions/${id}/relist`, { duration_ms: 24 * H })).code, 'BAD_STATE');
});

test('إلغاء أمر من طلب شراء: لا يُنشر عرض غير معتمد، وتعود الكمية إلى الطلب', async () => {
  const s = await start();
  const [adm, khaled, layla] = await Promise.all([10, 21, 25].map(s.login));
  const rq = (await s.api(layla, 'POST', '/api/requests', { category: 'grain', unit: 'ton', product: 'شعير', quantity_milli: 2000, center_id: 1, days: 3 })).data.id;
  await s.api(khaled, 'POST', `/api/requests/${rq}/offer`, { price: 250_00 });
  const offer = s.db.prepare('SELECT id FROM request_offers WHERE request_id=?').get(rq).id;
  const acc = (await s.api(layla, 'POST', `/api/requests/${rq}/accept`, { offer_id: offer })).data;
  const v = await s.api(adm, 'POST', `/api/orders/${acc.order_id}/void`); assert.ok(v.ok, JSON.stringify([acc, v]));
  assert.equal(s.db.prepare('SELECT status FROM auctions WHERE id=?').get(acc.auction_id).status, 'cancelled');
  assert.deepEqual({ ...s.db.prepare('SELECT status,filled_milli FROM requests WHERE id=?').get(rq) }, { status: 'open', filled_milli: 0 });
  assert.ok(!(await s.api(null, 'GET', '/api/auctions')).data.some((a) => a.id === acc.auction_id));
});

test('العروض غير المعتمدة لا يراها الزائر', async () => {
  const s = await start();
  const pending = s.db.prepare("SELECT id FROM auctions WHERE status='pending' LIMIT 1").get().id;
  assert.ok(!(await s.api(null, 'GET', '/api/auctions?status=pending')).data.some((a) => a.status === 'pending'));
  assert.equal((await s.api(null, 'GET', `/api/auctions/${pending}`)).status, 404);
  assert.equal((await s.api(await s.login(11), 'GET', `/api/auctions/${pending}`)).status, 200);
});

test('جسم الطلب: null يُرفض بـ400، والنص العربي لا يتشوّه بين القطع', async () => {
  const s = await start();
  const khaled = await s.login(21);
  for (const p of ['/api/login', '/api/auctions']) assert.equal((await s.api(khaled, 'POST', p, 'null')).status, 400);
  const title = 'ب'.repeat(20000); // ~40 كيلوبايت: تصل في أكثر من قطعة
  const r = await s.api(khaled, 'POST', '/api/auctions', { mode: 'fixed', title, category: 'grain', quantity_milli: 1000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 1_00, duration_ms: H, center_id: 1 });
  if (r.ok) assert.ok(!s.db.prepare('SELECT title FROM auctions WHERE id=?').get(r.data.id).title.includes('�'));
  else assert.notEqual(r.status, 500);
});

test('البيع بالطن: كمية صغيرة جدًا لا تُشترى بصفر', async () => {
  const s = await start();
  const [adm, khaled, layla] = await Promise.all([10, 21, 25].map(s.login));
  const id = (await s.api(khaled, 'POST', '/api/auctions', { mode: 'fixed', title: 'قمح', category: 'grain', quantity_milli: 5000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 4_99, duration_ms: 24 * H, center_id: 1 })).data.id;
  await s.api(adm, 'POST', `/api/auctions/${id}/approve`);
  assert.equal((await s.api(layla, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1, idem: s.key() })).code, 'INVALID');
});
