// صفحة الفرصة: الخطط وعائدها، «أقل من سعر السوق» من النشرة، وحصصك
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

test('القائمة تحمل العائد المتوقع والمشاركين والخصم، والصفحة الخطط وحصصك', async () => {
  const list = (await api(null, 'GET', '/api/opportunities')).data;
  for (const o of list) { assert.ok('exp_return_bps' in o && 'participants' in o && 'discount_bps' in o && 'cover' in o); }
  const id = oppId('CR-2611-05'), o = list.find((x) => x.id === id);
  const page = (await api(null, 'GET', `/api/opportunities/${id}`)).data;
  assert.ok(page.strategies.length >= 1); assert.equal(page.my_shares ?? 0, 0);
  const def = page.strategies.find((s) => s.is_default);
  assert.equal(o.exp_return_bps, def.return_bps);
  // الصافي = (البيع + رأس المال − التكلفة − المصاريف − الرسوم) ÷ الحصص
  const net = Math.round((def.est_sale + page.shares_total * page.share_price - page.asset_cost - def.est_expenses - Math.round((def.est_sale * page.fee_bps) / 10000)) / page.shares_total);
  assert.equal(def.net_per_share, net);
  if (page.market) assert.equal(page.discount_bps, Math.round(((page.market.market - page.asset_cost) / page.market.market) * 10000));
  const owner = db.prepare("SELECT user_id u, SUM(shares) n FROM reservations WHERE opportunity_id=? AND status='confirmed' GROUP BY user_id LIMIT 1").get(id);
  assert.equal((await api(await login(owner.u), 'GET', `/api/opportunities/${id}`)).data.my_shares, owner.n);
});

test('الإدارة فقط تضيف خطة وتحذفها، والخطة المعتمدة تنتقل', async () => {
  const id = oppId('CR-2611-05');
  const user = db.prepare("SELECT id FROM users WHERE role='user' LIMIT 1").get().id, admin = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;
  assert.equal((await api(await login(user), 'POST', `/api/opportunities/${id}/strategies`, { label: 'x', est_sale: 100, est_expenses: 0 })).status, 403);
  const A = await login(admin);
  assert.equal((await api(A, 'POST', `/api/opportunities/${id}/strategies`, { label: '', est_sale: 100, est_expenses: 0 })).status, 400);
  const r = await api(A, 'POST', `/api/opportunities/${id}/strategies`, { label: 'بيع مبكر', est_sale: 1_000_00, est_expenses: 10_00, hold_days: 20, is_default: true });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.data.strategies.filter((s) => s.is_default).length, 1);
  assert.equal(r.data.strategies.find((s) => s.is_default).label, 'بيع مبكر');
  await api(A, 'POST', `/api/strategies/${r.data.id}/delete`);
  const after2 = (await api(null, 'GET', `/api/opportunities/${id}`)).data.strategies;
  assert.ok(!after2.some((s) => s.label === 'بيع مبكر')); assert.equal(after2.filter((s) => s.is_default).length, 1);
});
