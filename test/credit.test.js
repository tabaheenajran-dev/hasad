// علف بالأجل حتى البيع: سقف بكفيل، ثمن آجل معلن، دين عند الاستلام، خصم من ثمن البيع، وإيقاف بلا غرامة عند التأخير
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import * as d from '../server/domain.js';
import * as CR from '../server/credit.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const role = (r) => db.prepare('SELECT id FROM users WHERE role=? LIMIT 1').get(r).id;
const stock = (center, product) => db.prepare('SELECT s.* FROM feed_stock s JOIN feed_centers c ON c.id=s.center_id WHERE c.name=? AND s.product=?').get(center, product);
const bal = (u) => db.prepare("SELECT balance FROM wallets WHERE user_id=? AND currency='USD'").get(u)?.balance ?? 0;

test('السقف: بلا سقف لا أجل، وفوق الحد يلزم كفيل، والثمن الآجل معلن، ومخزون التجار نقدًا فقط', async () => {
  const u = await login(26), st = stock('مركز حصاد البلد، منبج', 'علف تسمين أغنام');
  assert.equal((await api(u, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 1, idem: 'cr-t-0001', pay: 'credit' })).status, 400);
  const A = await login(role('admin'));
  assert.equal((await api(A, 'POST', '/api/credit/26', { limit_amount: 900_00 })).status, 400);
  assert.ok((await api(A, 'POST', '/api/credit/26', { limit_amount: 300_00 })).ok);
  assert.equal((await api(u, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 20, idem: 'cr-t-0002', pay: 'credit' })).status, 400); // أكبر من المتاح
  const r = await api(u, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 2, idem: 'cr-t-0003', pay: 'credit' }); assert.ok(r.ok, JSON.stringify(r));
  const s = CR.creditSettings(db); assert.equal(r.data.credit_total, Math.round((2 * st.price * (10000 + s.markup_bps)) / 10000));
  assert.equal((await api(u, 'GET', '/api/credit/me')).data.available, 300_00 - r.data.credit_total);
  const tr = stock('مركز علف السوق الشرقي', 'علف تسمين أغنام');
  assert.equal((await api(u, 'POST', `/api/feed/stock/${tr.id}/reserve`, { bags: 1, idem: 'cr-t-0004', pay: 'credit' })).status, 400);
  // الاستلام يقيّد الدين بأجله
  const W = await login(role('warehouse')), before = bal(26);
  assert.ok((await api(W, 'POST', `/api/feed/orders/${r.data.id}/picked_up`)).ok);
  const b = db.prepare('SELECT * FROM credit_buys WHERE feed_order_id=?').get(r.data.id);
  assert.equal(b.credit_price, r.data.credit_total); assert.equal(b.due_at, T.now + s.term_days * 86_400_000); assert.equal(bal(26), before);
});

test('الخصم من ثمن البيع: الأقدم أولًا، ولا يتجاوز الدين', () => {
  const owed0 = CR.creditStatus(db, 26, T.now).owed; assert.ok(owed0 > 0);
  const w0 = bal(26), paid = d.tx ? null : null;
  const got = CR.collectFromSale(db, 26, owed0 + 50_00, 'USD', 'test-sale-1', T.now);
  assert.equal(got, owed0); assert.equal(bal(26), w0 - owed0); assert.equal(CR.creditStatus(db, 26, T.now).owed, 0);
  assert.equal(CR.collectFromSale(db, 26, 100_00, 'USD', 'test-sale-2', T.now), 0);
});

test('التأخير: يوقف الشراء بالأجل بلا غرامة، والسداد النقدي يعيده', async () => {
  const uid = 26, u = await login(uid), st = stock('مركز حصاد البلد، منبج', 'نخالة قمح');
  const r = (await api(u, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 2, idem: 'cr-t-0010', pay: 'credit' })).data;
  assert.ok((await api(await login(role('warehouse')), 'POST', `/api/feed/orders/${r.id}/picked_up`)).ok);
  const owed = CR.creditStatus(db, uid, T.now).owed; assert.equal(owed, r.credit_total);
  T.now += 100 * 86_400_000; assert.ok((await api(null, 'GET', '/api/bulletin')).ok);
  const st2 = CR.creditStatus(db, uid, T.now); assert.equal(st2.status, 'frozen'); assert.equal(st2.owed, owed, 'لا غرامة تأخير');
  const u2 = await login(uid);
  assert.equal((await api(u2, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 1, idem: 'cr-t-0011', pay: 'credit' })).status, 400);
  assert.ok(JSON.stringify((await api(u2, 'GET', '/api/notifications')).data).includes('حلّ موعد مشترياتك الآجلة'));
  const acc = await login(role('accountant'));
  assert.equal((await api(acc, 'POST', `/api/credit/${uid}/pay`, { amount: owed + 1, idem: 'cp-1' })).status, 400);
  assert.ok((await api(acc, 'POST', `/api/credit/${uid}/pay`, { amount: owed, source: 'guarantor', idem: 'cp-2' })).ok);
  assert.ok((await api(acc, 'POST', `/api/credit/${uid}/pay`, { amount: owed, idem: 'cp-2' })).data.duplicate);
  const after2 = CR.creditStatus(db, uid, T.now); assert.equal(after2.owed, 0); assert.equal(after2.status, 'active');
});

test('من ثمن البيع فعلًا: بيع المربي في المنصة يسدّد أجله عند تحويل الثمن', () => {
  const p = db.prepare("SELECT * FROM credit_pays WHERE source='sale' AND ref LIKE 'handover:%'").all();
  assert.ok(p.length >= 1, 'سُدّد أجل المربي حسن من ثمن بيع مواشيه بعد مرور مهلة الاعتراض');
});

test('سماد وبذار بالأجل: لكل قسم فرقه، والفرق ربح المركز يظهر للإدارة', async () => {
  const A = await login(role('admin'));
  assert.ok((await api(A, 'POST', '/api/credit/settings', { markups: { feed: 300, grain: 300, fertilizer: 500, seed: 400 }, term_days: 120 })).ok);
  assert.equal((await api(A, 'POST', '/api/credit/settings', { markups: { feed: 3000 }, term_days: 120 })).status, 400);
  const u = await login(26), st = stock('مركز حصاد البلد، منبج', 'سماد يوريا 46٪');
  assert.equal(st.category, 'fertilizer');
  const r = await api(u, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 2, idem: 'cr-fert-1', pay: 'credit' }); assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.data.credit_total, Math.round((2 * st.price * 10500) / 10000));
  assert.ok((await api(await login(role('warehouse')), 'POST', `/api/feed/orders/${r.data.id}/picked_up`)).ok);
  const sum = (await api(A, 'GET', '/api/credit')).data;
  assert.ok(sum.profit.expected >= r.data.credit_total - 2 * st.price);
  assert.ok(sum.profit.earned > 0, 'فرق ما سُدّد من قبل');
});
