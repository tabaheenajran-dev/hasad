// النمو والمكافآت: البداية السريعة بنموذج، إعادة استثمار الأرباح بعد التوزيع، الإحالة، مسابقة التوقع، واختيار الرؤوس برقم الأذن
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { oppDocs } from './docs-helper.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const oppId = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code).id;
const bal = (u) => db.prepare("SELECT balance FROM wallets WHERE user_id=? AND currency='USD'").get(u)?.balance ?? 0;
const handOver = async (orderId) => {
  const wh = await login(10), o = db.prepare('SELECT o.*, a.category FROM orders o JOIN auctions a ON a.id=o.auction_id WHERE o.id=?').get(orderId);
  if (o.category === 'livestock' && !o.arrived_at) await api(wh, 'POST', `/api/orders/${orderId}/arrived`);
  const r = await api(wh, 'POST', `/api/orders/${orderId}/deliver`, { code: o.handover_code, vet_cert_no: 'VT-9', vet_name: 'د. اختبار', vet_date: new Date(T.now).toISOString().slice(0, 10) });
  if (r.ok && o.category === 'livestock') await fetch(`${base}/api/handovers/${r.data.handover_id}/file?tag=vet`, { method: 'POST', headers: { cookie: wh, 'Content-Type': 'application/pdf' }, body: Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1') });
  if (!r.ok) throw new Error(JSON.stringify(r));
  T.now += 25 * 3600_000; await api(null, 'GET', '/api/bulletin');
};

test('اختيار الرؤوس برقم الأذن: تُحجز الرؤوس المختارة، ولا تُباع مرتين، وتعود عند إلغاء الأمر', async () => {
  const seller = db.prepare("SELECT seller_id s, id FROM auctions WHERE category='livestock' AND mode='fixed' AND status='open' AND price_basis IN ('head','kg') AND NOT EXISTS (SELECT 1 FROM listing_heads h WHERE h.auction_id=auctions.id) ORDER BY id LIMIT 1").get();
  assert.ok(seller, 'يلزم عرض مواشٍ بسعر ثابت في البيانات');
  const s = await login(seller.s), aid = seller.id;
  const left = (await api(s, 'GET', `/api/auctions/${aid}`)).data.remaining_milli / 1000;
  for (let i = 1; i <= Math.min(3, left); i++) assert.ok((await api(s, 'POST', `/api/auctions/${aid}/heads`, { tag: String(100 + i), weight_kg: 40 + i })).ok);
  assert.equal((await api(s, 'POST', `/api/auctions/${aid}/heads`, { tag: '101' })).status, 400);
  const heads = (await api(null, 'GET', `/api/auctions/${aid}`)).data.heads; assert.equal(heads.length, Math.min(3, left));
  const buyer = await login(21), pick = [heads.at(-1).id];
  const b1 = await api(buyer, 'POST', `/api/auctions/${aid}/buy`, { quantity_milli: 5000, heads: pick, idem: 'heads-buy-0001' });
  assert.ok(b1.ok, JSON.stringify(b1)); assert.equal(b1.data.order.quantity_milli, 1000);
  assert.equal((await api(await login(25), 'POST', `/api/auctions/${aid}/buy`, { quantity_milli: 1000, heads: pick, idem: 'heads-buy-0002' })).status, 409);
  const a2 = (await api(buyer, 'GET', `/api/auctions/${aid}`)).data;
  assert.ok(a2.heads.find((h) => h.id === pick[0]).sold); assert.equal(a2.orders.find((o) => o.id === b1.data.order.id).heads[0].tag, heads.at(-1).tag);
  assert.equal((await api(s, 'POST', `/api/listing-heads/${pick[0]}/delete`)).status, 400);
});

test('البداية السريعة: المعاينة لا تخصم، والتنفيذ يوزّع على الأقسام ولا يتكرر', async () => {
  const uid = 26, u = await login(uid), before = bal(uid);
  const pv = await api(u, 'POST', '/api/grow/quick', { amount: 500_00, model: 'balanced', preview: true });
  assert.ok(pv.ok, JSON.stringify(pv)); assert.ok(pv.data.buys.length >= 1); assert.equal(bal(uid), before);
  assert.ok(pv.data.buys.every((b) => b.cost === b.shares * b.price)); assert.ok(pv.data.invested <= 500_00);
  const r = await api(u, 'POST', '/api/grow/quick', { amount: 500_00, model: 'balanced', idem: 'qs-test-0001' });
  assert.ok(r.ok, JSON.stringify(r)); assert.equal(before - bal(uid), r.data.invested);
  const again = await api(u, 'POST', '/api/grow/quick', { amount: 500_00, model: 'balanced', idem: 'qs-test-0001' });
  assert.ok(again.data.duplicate); assert.equal(before - bal(uid), r.data.invested);
  assert.equal((await api(u, 'POST', '/api/grow/quick', { amount: 10_00, model: 'balanced', idem: 'qs-test-0002' })).status, 400);
});

test('افتراضات الحاسبة من الفرص الموزعة فعلًا', async () => {
  const g = (await api(null, 'GET', '/api/grow')).data.assumptions;
  assert.ok(g.overall.n >= 1); assert.ok(g.overall.best_bps >= g.overall.avg_bps && g.overall.avg_bps >= g.overall.worst_bps); assert.ok(g.models.balanced);
});

test('إعادة استثمار الأرباح: تُستثمر بعد التوزيع مرة واحدة، ولا تمسّ توزيعات قبل التفعيل', async () => {
  const id = oppId('GN-2611-06');
  const holder = db.prepare("SELECT user_id u FROM reservations WHERE opportunity_id=? AND status='confirmed' GROUP BY user_id ORDER BY SUM(shares) DESC LIMIT 1").get(id).u;
  const hu = await login(holder);
  const s = await api(hu, 'POST', '/api/grow/auto', { reinvest: 'all', model: 'any' }); assert.ok(s.ok, JSON.stringify(s));
  const [ops, acc, buyer] = await Promise.all([login(11), login(13), login(21)]);
  T.now += 60_000;
  const a = (await api(ops, 'POST', `/api/opportunities/${id}/list`, { price_basis: 'lot', start_price: 5_200_00, min_increment: 50_00, duration_ms: 86_400_000 })).data.id;
  await api(ops, 'POST', `/api/auctions/${a}/approve`);
  assert.ok((await api(buyer, 'POST', `/api/auctions/${a}/bid`, { amount: 5_300_00, idem: 'gr-bid-0001' })).ok);
  T.now += 86_400_000 + 1000; await api(null, 'GET', `/api/auctions/${a}`);
  const ord = db.prepare('SELECT id FROM orders WHERE auction_id=?').get(a).id;
  assert.ok((await api(buyer, 'POST', `/api/orders/${ord}/pay`)).ok);
  await handOver(ord);
  oppDocs(db, id, T.now); assert.ok((await api(acc, 'POST', `/api/opportunities/${id}/distribute`)).ok);
  await api(null, 'GET', '/api/bulletin'); // التدبير الدوري
  const dist = db.prepare('SELECT * FROM distributions WHERE opportunity_id=? AND user_id=?').get(id, holder);
  const runs = db.prepare('SELECT * FROM reinvest_runs WHERE user_id=?').all(holder);
  assert.equal(runs.length, 1); assert.equal(runs[0].distribution_id, dist.id); assert.equal(runs[0].amount, dist.payout);
  assert.ok(runs[0].invested <= dist.payout);
  await api(null, 'GET', '/api/bulletin'); assert.equal(db.prepare('SELECT COUNT(*) n FROM reinvest_runs WHERE user_id=?').get(holder).n, 1);
  assert.ok(JSON.stringify((await api(hu, 'GET', '/api/notifications')).data).includes('إعادة استثمار الأرباح'));
});

test('الإحالة: النقاط بعد أول مشاركة مؤكدة للصديق، لا عند التسجيل', async () => {
  const me = await login(25), code = (await api(me, 'GET', '/api/rewards')).data.code;
  assert.match(code, /^[A-Z0-9]{6}$/);
  const phone = '0999' + String(T.now).slice(-6);
  const sc = await api(null, 'POST', '/api/auth/code', { phone, signup: true }); assert.ok(sc.ok, JSON.stringify(sc));
  const v = await fetch(`${base}/api/auth/verify`, { method: 'POST', body: JSON.stringify({ phone, code: sc.data.demo_code, name: 'سامي المدعو', account_type: 'buyer', ref: code }) });
  const cookie = v.headers.get('set-cookie').split(';')[0], vr = await v.json(); assert.ok(vr.ok, JSON.stringify(vr));
  const pts = async () => (await api(me, 'GET', '/api/rewards')).data.points;
  const p0 = await pts(); await api(null, 'GET', '/api/bulletin'); assert.equal(await pts(), p0);
  const id = oppId('SH-2611-03'), r = (await api(cookie, 'POST', `/api/opportunities/${id}/reserve`, { shares: 1, idem: 'ref-res-0001' })).data;
  assert.ok((await api(cookie, 'POST', `/api/reservations/${r.id}/confirm`)).ok);
  await api(null, 'GET', '/api/bulletin');
  assert.equal(await pts(), p0 + 500);
  assert.equal((await api(cookie, 'GET', '/api/rewards')).data.points, 250);
});

test('مسابقة التوقع: توقع قبل الإغلاق، والترتيب بالأقرب عند نهاية الفصل', async () => {
  const [a, b] = [await login(25), await login(26)];
  const cs = (await api(a, 'GET', '/api/rewards')).data.contests; assert.equal(cs.length, 2);
  const c = cs.find((x) => x.name === 'شعير');
  const cur = db.prepare('SELECT * FROM contests WHERE id=?').get(c.id);
  if (T.now >= cur.closes_at) db.prepare('UPDATE contests SET closes_at=?, settles_at=? WHERE id=?').run(T.now + 86_400_000, T.now + 2 * 86_400_000, c.id);
  assert.ok((await api(a, 'POST', `/api/contests/${c.id}/predict`, { price: c.now_price + 10_000 })).ok);
  assert.ok((await api(b, 'POST', `/api/contests/${c.id}/predict`, { price: c.now_price + 900_000 })).ok);
  assert.equal((await api(a, 'POST', `/api/contests/${c.id}/predict`, { price: -5 })).status, 400);
  T.now = db.prepare('SELECT settles_at FROM contests WHERE id=?').get(c.id).settles_at + 1000; await api(null, 'GET', '/api/bulletin');
  const r = db.prepare('SELECT user_id, rank, points FROM predictions WHERE contest_id=? ORDER BY rank').all(c.id);
  assert.deepEqual(r.map((x) => x.user_id), [25, 26]); assert.equal(r[0].points, 1050); assert.equal(r[1].points, 550);
  assert.equal((await api(await login(25), 'POST', `/api/contests/${c.id}/predict`, { price: 1 })).status, 400);
});

