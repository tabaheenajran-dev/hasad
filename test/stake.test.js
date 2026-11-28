// الحصص مثل الأسهم: قيمة الحصة من النشرة وسعر الصرف، المحفظة بالربح والخسارة، والمتابعة بإشعار
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const oppId = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code).id;

test('قيمة الحصة: سعر الاشتراك قبل الشراء، ثم كمية الأصل × سعر النشرة ÷ سعر الصرف بعده', async () => {
  const list = (await api(null, 'GET', '/api/opportunities')).data;
  const open = list.find((o) => o.status === 'open');
  assert.equal(open.value.basis, 'cost'); assert.equal(open.value.per_share, open.share_price);
  const lambs = list.find((o) => o.id === oppId('GN-2611-06'));
  assert.equal(lambs.value.basis, 'market');
  // التحقق بالحساب: 1260 كغ × سعر الخروف ÷ سعر الصرف + الهامش - المصاريف - رسوم 1% ÷ 50 حصة
  const o = db.prepare('SELECT * FROM opportunities WHERE id=?').get(lambs.id);
  const price = db.prepare('SELECT price FROM bulletin_items WHERE id=?').get(o.bulletin_item_id).price, rate = db.prepare('SELECT rate FROM fx_rates ORDER BY id DESC LIMIT 1').get().rate;
  const market = Math.round(1260 * price * 10000 / rate), spent = db.prepare('SELECT SUM(amount) s FROM expenses WHERE opportunity_id=?').get(o.id).s;
  assert.equal(lambs.value.per_share, Math.round((market + o.shares_total * o.share_price - o.asset_cost - spent - Math.round(market / 100)) / 50));
  assert.ok(lambs.value.series.length > 5 && lambs.value.series[0].per_share === o.share_price);
  // النشرة ترتفع ← ترتفع قيمة الحصة
  const ops = await login(11);
  T.now += 60_000;
  await api(ops, 'POST', '/api/admin/bulletin/prices', { prices: [{ id: o.bulletin_item_id, price: price + 5_000 }] });
  const after1 = (await api(null, 'GET', `/api/opportunities/${o.id}`)).data.value;
  assert.ok(after1.per_share > lambs.value.per_share, `${after1.per_share} > ${lambs.value.per_share}`);
  assert.ok(after1.day_change_bps > 0);
});

test('المحفظة: القيمة اليوم والربح والخسارة لكل حصة، والمحقق بعد التوزيع', async () => {
  const layla = await login(25);
  const pf = (await api(layla, 'GET', '/api/portfolio/summary')).data;
  const corn = pf.holdings.find((h) => h.opportunity_id === oppId('CR-2611-05'));
  assert.equal(corn.shares, 20); assert.equal(corn.pnl, corn.value_now - corn.cost);
  const herd = pf.holdings.find((h) => h.opportunity_id === oppId('GN-2611-04'));
  assert.deepEqual([herd.basis, herd.value_now, herd.pnl], ['sale', 400_00, -50_00]);   // اختبار القبول: مستحق 400 وخسارة 50
  assert.ok(pf.totals.realized > 0);                                                      // الشعير الموزَّع
  assert.equal(pf.totals.value, pf.holdings.filter((h) => h.state === 'confirmed' && h.payout == null).reduce((t, h) => t + h.value_now, 0));
  assert.equal((await api(null, 'GET', '/api/portfolio/summary')).status, 401);
});

test('المتابعة: تابع وأوقف، ويصل المتابع إشعار حين تتغير مرحلة الفرصة', async () => {
  const firas = await login(24), ops = await login(11);
  const id = oppId('CR-2611-05');
  assert.equal((await api(firas, 'POST', `/api/opportunities/${id}/watch`)).data.watching, true);
  assert.equal((await api(firas, 'GET', `/api/opportunities/${id}`)).data.watching, true);
  T.now += 60_000;
  const r = await api(ops, 'POST', `/api/opportunities/${id}/list`, { price_basis: 'lot', start_price: 5_000_00, min_increment: 50_00, duration_ms: 86_400_000 });
  assert.ok(r.ok, JSON.stringify(r));
  const n = (await api(firas, 'GET', '/api/notifications')).data;
  assert.ok(JSON.stringify(n).includes('عُرض الأصل للبيع: دفعة ذرة صفراء'));
  assert.equal((await api(firas, 'POST', `/api/opportunities/${id}/watch`)).data.watching, false);
  assert.equal((await api(null, 'POST', `/api/opportunities/${id}/watch`)).status, 401);
});

test('ربط الفرصة بالنشرة للإدارة فقط، والكمية لازمة', async () => {
  const [ops, user] = await Promise.all([login(11), login(25)]);
  const id = oppId('GN-2611-02'), item = db.prepare('SELECT id FROM bulletin_items LIMIT 1').get().id;
  assert.equal((await api(user, 'POST', `/api/opportunities/${id}/price-link`, { bulletin_item_id: item, value_units_milli: 1000 })).status, 403);
  assert.equal((await api(ops, 'POST', `/api/opportunities/${id}/price-link`, { bulletin_item_id: item })).code, 'INVALID');
  assert.ok((await api(ops, 'POST', `/api/opportunities/${id}/price-link`, { bulletin_item_id: null })).ok);
  assert.equal(db.prepare('SELECT bulletin_item_id FROM opportunities WHERE id=?').get(id).bulletin_item_id, null);
});
