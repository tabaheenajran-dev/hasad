// بيع الحصة قبل بيع الأصل، والاستثمار الشهري التلقائي
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { oppDocs } from './docs-helper.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now); db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('contract_required','0')").run(); // عقد المشاركة له اختباره الخاص
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];

// الاستلام برمز المشتري ثم مرور مهلة الاعتراض (عبر الخادم)
const handOver = async (orderId) => {
  const wh = await login(10), o = db.prepare('SELECT o.*, a.category FROM orders o JOIN auctions a ON a.id=o.auction_id WHERE o.id=?').get(orderId);
  if (o.category === 'livestock' && !o.arrived_at) await api(wh, 'POST', `/api/orders/${orderId}/arrived`);
  const r = await api(wh, 'POST', `/api/orders/${orderId}/deliver`, { code: o.handover_code, vet_cert_no: 'VT-9', vet_name: 'د. اختبار', vet_date: new Date(T.now).toISOString().slice(0, 10) });
  if (r.ok && o.category === 'livestock') await fetch(`${base}/api/handovers/${r.data.handover_id}/file?tag=vet`, { method: 'POST', headers: { cookie: wh, 'Content-Type': 'application/pdf' }, body: Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1') });
  if (!r.ok) throw new Error(JSON.stringify(r));
  T.now += 25 * 3600_000; await api(null, 'GET', '/api/bulletin');
};
const oppId = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code).id;
const bal = (u) => db.prepare("SELECT balance FROM wallets WHERE user_id=? AND currency='USD'").get(u)?.balance ?? 0;
const owned = (u, o) => db.prepare("SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE user_id=? AND opportunity_id=? AND status='confirmed'").get(u, o).n;

test('سوق الحصص: عرض، شراء جزئي، نقل الملكية والمال والرسوم، وإيصالان', async () => {
  const id = oppId('CR-2611-05'), [khaled, firas] = await Promise.all([login(21), login(24)]);
  const L = (await api(firas, 'GET', `/api/opportunities/${id}/listings`)).data;
  assert.equal(L.tradable, true); assert.equal(L.listings.length, 1);
  const l = L.listings[0]; assert.deepEqual([l.shares, l.price, l.mine], [5, 90_00, false]);
  assert.equal((await api(khaled, 'POST', `/api/share-listings/${l.id}/buy`, { shares: 1, idem: 'own-buy-0001' })).status, 403);  // لا يشتري من نفسه
  const [b0, s0, k0, f0, rev0] = [bal(24), bal(21), owned(21, id), owned(24, id), bal(2)];
  const r = await api(firas, 'POST', `/api/share-listings/${l.id}/buy`, { shares: 3, idem: 'trade-buy-0001' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(bal(24), b0 - 270_00); assert.equal(bal(21), s0 + 270_00 - 270); assert.equal(bal(2), rev0 + 270);   // رسوم 1% على البائع
  assert.equal(owned(21, id), k0 - 3); assert.equal(owned(24, id), f0 + 3);
  const total = db.prepare("SELECT SUM(shares) n FROM reservations WHERE opportunity_id=? AND status='confirmed'").get(id).n;
  assert.equal(total, db.prepare('SELECT shares_total FROM opportunities WHERE id=?').get(id).shares_total);            // مجموع الحصص لا يتغير
  // تكرار الطلب لا يشتري مرتين
  assert.equal((await api(firas, 'POST', `/api/share-listings/${l.id}/buy`, { shares: 3, idem: 'trade-buy-0001' })).data.duplicate, true);
  assert.equal(owned(24, id), f0 + 3);
  // الباقي في العرض 2، وطلب 3 مرفوض
  assert.equal((await api(firas, 'POST', `/api/share-listings/${l.id}/buy`, { shares: 3, idem: 'trade-buy-0002' })).code, 'SOLD_OUT');
  // إيصالان: شراء وبيع
  assert.ok(db.prepare("SELECT id FROM share_receipts WHERE kind='buy' AND user_id=24").get());
  const sell = db.prepare("SELECT * FROM share_receipts WHERE kind='sell' AND user_id=21").get();
  assert.equal(sell.total, 270_00 - 270);
  // تكلفة المشتري سعر الشراء في حصصه، لا سعر الاشتراك
  const pf = (await api(firas, 'GET', '/api/portfolio')).data.find((p) => p.opportunity_id === id && p.state === 'confirmed');
  assert.equal(pf.cost, 3 * 90_00);
});

test('سوق الحصص: لا عرض أكثر مما تملك، ولا تداول قبل اكتمال التمويل، والإلغاء لصاحبه', async () => {
  const id = oppId('CR-2611-05'), [layla, maher] = await Promise.all([login(25), login(26)]);
  assert.equal((await api(layla, 'POST', `/api/opportunities/${id}/listings`, { shares: 21, price: 95_00 })).code, 'INVALID');      // تملك 20
  const r = await api(layla, 'POST', `/api/opportunities/${id}/listings`, { shares: 15, price: 95_00 }); assert.ok(r.ok);
  assert.equal((await api(layla, 'POST', `/api/opportunities/${id}/listings`, { shares: 6, price: 95_00 })).code, 'INVALID');       // 15 معروضة من 20
  assert.equal((await api(maher, 'POST', `/api/share-listings/${r.data.id}/cancel`)).status, 404);
  assert.ok((await api(layla, 'POST', `/api/share-listings/${r.data.id}/cancel`)).ok);
  const open = oppId('SH-2611-03');                                                                                                   // مفتوحة للاشتراك
  assert.equal((await api(await login(21), 'POST', `/api/opportunities/${open}/listings`, { shares: 1, price: 70_00 })).code, 'BAD_STATE');
});

test('التوزيع بعد التداول: لكل مالك نصيبه بحصصه الحالية وتكلفته الفعلية', async () => {
  const id = oppId('CR-2611-05'), [ops, acc, buyer] = await Promise.all([login(11), login(13), login(22)]);
  T.now += 60_000;
  const a = (await api(ops, 'POST', `/api/opportunities/${id}/list`, { price_basis: 'lot', start_price: 4_500_00, min_increment: 50_00, duration_ms: 86_400_000 })).data.id;
  await api(buyer, 'POST', `/api/auctions/${a}/bid`, { amount: 4_600_00, idem: 'tr-bid-00001' });
  T.now += 86_400_000 + 1000; await api(null, 'GET', `/api/auctions/${a}`);
  { const oid = db.prepare('SELECT id FROM orders WHERE auction_id=?').get(a).id; await api(buyer, 'POST', `/api/orders/${oid}/pay`); await handOver(oid); }
  assert.ok(((oppDocs(db, id, T.now), await api(acc, 'POST', `/api/opportunities/${id}/distribute`))).ok);
  const d = db.prepare('SELECT * FROM distributions WHERE opportunity_id=? AND user_id=24').get(id);
  assert.deepEqual([d.shares, d.cost], [3, 270_00]);
  assert.equal(db.prepare('SELECT SUM(shares) n FROM distributions WHERE opportunity_id=?').get(id).n, 50);
});

test('الاستثمار الشهري: خطة تشتري في يومها مرة واحدة، والإيقاف يمنعها، ونقص الرصيد يُبلَّغ', async () => {
  const u = await login(26);
  assert.equal((await api(u, 'POST', '/api/invest-plans', { amount: 5_00, day: 1, kind: 'any' })).code, 'INVALID');
  const p = (await api(u, 'POST', '/api/invest-plans', { amount: 200_00, day: 1, kind: 'grain' })).data;
  const before = owned(26, oppId('SH-2611-03'));
  await api(u, 'GET', '/api/invest-plans');                       // أي طلب يشغّل الخطط المستحقة
  assert.ok(owned(26, oppId('SH-2611-03')) > before, 'اشترى حصصًا في الشعير المفتوح');
  const once = owned(26, oppId('SH-2611-03'));
  await api(u, 'GET', '/api/invest-plans');
  assert.equal(owned(26, oppId('SH-2611-03')), once, 'مرة واحدة في الشهر');
  const plan = (await api(u, 'GET', '/api/invest-plans')).data.find((x) => x.id === p.id);
  assert.match(plan.last_note, /اشتُريت \d+ حصة/);
  assert.ok((await api(u, 'POST', `/api/invest-plans/${p.id}/paused`)).ok);
  // الشهر التالي: الخطة الموقوفة لا تُنفَّذ
  db.prepare('UPDATE invest_plans SET last_month=NULL WHERE id=?').run(p.id);
  await api(u, 'GET', '/api/invest-plans');
  assert.equal(owned(26, oppId('SH-2611-03')), once);
  // نقص الرصيد
  assert.ok((await api(u, 'POST', `/api/invest-plans/${p.id}/active`)).ok);
  db.prepare("UPDATE wallets SET balance=10 WHERE user_id=26 AND currency='USD'").run();
  await api(u, 'GET', '/api/invest-plans');
  assert.match((await api(u, 'GET', '/api/invest-plans')).data.find((x) => x.id === p.id).last_note, /رصيدك لا يكفي/);
  assert.equal((await api(await login(25), 'POST', `/api/invest-plans/${p.id}/paused`)).status, 404);
});

test('الاستثمار الشهري: خطة زيت الزيتون تشتري في فرصة الزيت وحدها', async () => {
  const u = await login(27);
  const o = oppId('OL-2611-07'), before = owned(27, o), grain = owned(27, oppId('SH-2611-03'));
  const p = (await api(u, 'POST', '/api/invest-plans', { amount: 100_00, day: 1, kind: 'oil' })).data;
  await api(u, 'GET', '/api/invest-plans');
  assert.equal(owned(27, o), before + 2, 'حصتان بسعر 50$');
  assert.equal(owned(27, oppId('SH-2611-03')), grain, 'لا يشتري في غير الزيت');
  assert.equal((await api(u, 'GET', '/api/invest-plans')).data.find((x) => x.id === p.id).kind_name, 'زيت الزيتون');
});

test('سوق الحصص: عرض جديد يصل إشعارًا لمن يتابع الفرصة ومن يملك فيها، لا للبائع', async () => {
  const id = oppId('GN-2611-06');
  const holders = db.prepare("SELECT DISTINCT user_id u FROM reservations WHERE opportunity_id=? AND status='confirmed'").all(id).map((x) => x.u);
  const seller = holders[0], other = holders.find((u) => u !== seller);
  const watcher = db.prepare('SELECT user_id u FROM opp_watch WHERE opportunity_id=?').all(id).map((x) => x.u).find((u) => u !== seller);
  const count = (u) => db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND title LIKE 'عرض حصص جديد:%'").get(u).n;
  const before = [seller, other, watcher].map(count);
  const r = await api(await login(seller), 'POST', `/api/opportunities/${id}/listings`, { shares: 1, price: 120_00 });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(count(seller), before[0], 'البائع لا يصله إشعار');
  assert.equal(count(other), before[1] + 1, 'مالك آخر يصله');
  if (watcher) assert.equal(count(watcher), before[2] + (watcher === other ? 1 : 1));
  const n = db.prepare("SELECT * FROM notifications WHERE user_id=? AND title LIKE 'عرض حصص جديد:%' ORDER BY id DESC").get(other);
  assert.match(n.body, /1 حصة بسعر/); assert.equal(n.link, `#/opps/${id}`);
});

test('إثبات الأصل: تحديث بقراءات وملفات يصل إشعارًا، وسجل الأداء يحسب النتائج الفعلية', async () => {
  const id = oppId('GN-2611-06'), wh = await login(12), user = await login(25);
  assert.equal((await api(user, 'POST', `/api/opportunities/${id}/proofs`, { kind: 'weigh', title: 'وزن' })).status, 403, 'المستخدم لا يضيف إثباتًا');
  const holder = db.prepare("SELECT user_id u FROM reservations WHERE opportunity_id=? AND status='confirmed' LIMIT 1").get(id).u;
  const before = db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND title LIKE 'تحديث على الأصل:%'").get(holder).n;
  const p = await api(wh, 'POST', `/api/opportunities/${id}/proofs`, { kind: 'weigh', title: 'الوزن الأسبوعي', count: 30, weight_kg: 1500 });
  assert.ok(p.ok, JSON.stringify(p));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND title LIKE 'تحديث على الأصل:%'").get(holder).n, before + 1);
  // ملف: الصيغة تُفحص من بدايته
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);
  const up = await (await fetch(`${base}/api/proofs/${p.data.id}/file`, { method: 'POST', headers: { cookie: wh, 'Content-Type': 'image/png' }, body: png })).json();
  assert.ok(up.ok, JSON.stringify(up));
  const bad = await (await fetch(`${base}/api/proofs/${p.data.id}/file`, { method: 'POST', headers: { cookie: wh, 'Content-Type': 'application/pdf' }, body: png })).json();
  assert.equal(bad.code, 'INVALID');
  assert.equal((await fetch(base + up.data.url)).status, 200);
  const L = (await api(null, 'GET', `/api/opportunities/${id}/proofs`)).data;
  assert.equal(L.items[0].readings, 'العدد 30، الوزن 1,500 كغ، المتوسط 50 كغ');
  assert.equal(L.items[0].files.length, 1); assert.equal(L.summary.weight.g, 1_500_000);
  // سجل الأداء
  const R = (await api(null, 'GET', '/api/track-record')).data;
  const done = R.rows.filter((r) => r.status === 'distributed');
  assert.equal(R.summary.completed, done.length);
  const inv = done.reduce((t, r) => t + r.share_price * r.shares_total, 0), paid = done.reduce((t, r) => t + r.per_share * r.shares_total, 0);
  assert.equal(R.summary.return_bps, Math.round(((paid - inv) / inv) * 10000));
  assert.ok(R.rows.some((r) => r.status === 'sold'), 'الفرصة المبيعة بانتظار التوزيع تظهر');
});
