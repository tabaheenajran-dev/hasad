// اختبارات عبر الخادم الفعلي: طلبات متزامنة حقيقية على HTTP
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import * as d from '../server/domain.js';
import { ensureDocs, oppDocs } from './docs-helper.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const UP = mkdtempSync(path.join(tmpdir(), 'hasad-up-'));

let server, base, db, now = Date.now();
const H = 3600 * 1000;

before(async () => {
  db = openDb();
  seed(db, now); db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('contract_required','0')").run(); // عقد المشاركة له اختباره الخاص
  server = createApp(db, { clock: () => now, uploads: UP });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); rmSync(UP, { recursive: true, force: true }); });

const vetFile = (hid) => { if (db.prepare('SELECT vet_cert_no FROM order_handovers WHERE id=?').get(hid)?.vet_cert_no) db.prepare("INSERT INTO order_files (ref_type,ref_id,kind,mime,size,file,created_at,tag) VALUES ('handover',?,'pdf','application/pdf',10,?,?,'vet')").run(hid, `${crypto.randomUUID()}.pdf`, now); };
// الاستلام برمز المشتري ثم مرور مهلة الاعتراض: يصل الثمن للبائع
function settle(orderId) {
  const o = db.prepare('SELECT o.*, a.category FROM orders o JOIN auctions a ON a.id=o.auction_id WHERE o.id=?').get(orderId), admin = db.prepare('SELECT * FROM users WHERE id=10').get();
  if (o.category === 'livestock' && !o.arrived_at) d.recordArrival(db, admin, orderId, now);
  const r = d.markDelivered(db, admin, orderId, now, { code: o.handover_code, vet_cert_no: 'VT-T-1', vet_name: 'د. اختبار', vet_date: new Date(now).toISOString().slice(0, 10) });
  vetFile(r.handover_id);
  d.releaseDue(db, now + 25 * H, orderId);
}
async function login(id) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) });
  return r.headers.get('set-cookie').split(';')[0];
}
async function api(cookie, method, path, body) {
  // التسليم يحتاج رمز المشتري: الاختبارات تقرؤه من قاعدة البيانات ما لم تمرّر غيره
  const am = method === 'POST' && /^\/api\/auctions\/(\d+)\/approve$/.exec(path);
  if (am) await ensureDocs(db, base, cookie, +am[1], now);
  const om = method === 'POST' && /^\/api\/opportunities\/(\d+)\/distribute$/.exec(path);
  if (om) oppDocs(db, +om[1], now);
  const dm = method === 'POST' && /^\/api\/orders\/(\d+)\/deliver$/.exec(path);
  if (dm && !(body && ('code' in body || 'no_code_reason' in body))) body = { ...(body || {}), code: db.prepare('SELECT handover_code c FROM orders WHERE id=?').get(+dm[1])?.c };
  if (dm) body = { vet_cert_no: 'VT-T-1', vet_name: 'د. اختبار', vet_date: new Date(now).toISOString().slice(0, 10), ...body };
  // عروض الاختبار تُسلَّم من المركز الرئيسي ما لم يحدَّد غيره (center_id: null يختبر الغياب)
  if (method === 'POST' && path === '/api/auctions' && body && !('center_id' in body)) body = { ...body, center_id: 1 };
  const r = await fetch(base + path, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = { status: r.status, ...(await r.json()) };
  if (dm && j.ok) vetFile(j.data.handover_id);   // صورة الشهادة البيطرية للمواشي
  return j;
}
const key = () => `t-${Math.random().toString(36).slice(2)}-${Date.now()}`;

test('الزائر يتصفح ولا ينفّذ، والمستخدم العادي لا يدخل الإدارة', async () => {
  assert.equal((await api(null, 'GET', '/api/auctions')).ok, true);
  assert.equal((await api(null, 'GET', '/api/opportunities')).ok, true);
  assert.equal((await api(null, 'POST', '/api/opportunities/2/reserve', { shares: 1, idem: key() })).status, 401);
  const user = await login(25);
  assert.equal((await api(user, 'GET', '/api/admin/overview')).status, 403);
  assert.equal((await api(user, 'POST', '/api/opportunities/2/distribute')).status, 403);
  assert.equal((await api(user, 'POST', '/api/auctions/7/approve')).status, 403);
});

test('تزامن على آخر الحصص: عشرون طلبًا متزامنًا ولا تُباع حصة مرتين', async () => {
  const users = await Promise.all([21, 22, 23, 24, 25, 26].map(login));
  const before = (await api(null, 'GET', '/api/opportunities/3')).data.available_shares; // ١٠ حصص متاحة من ١٠٠
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    api(users[i % users.length], 'POST', '/api/opportunities/3/reserve', { shares: 3, idem: key() })));
  const okCount = results.filter((r) => r.ok).length;
  assert.equal(okCount, Math.floor(before / 3));
  assert.ok(results.filter((r) => !r.ok).every((r) => r.code === 'SOLD_OUT'));
  const left = (await api(null, 'GET', '/api/opportunities/3')).data.available_shares;
  assert.equal(left, before - okCount * 3);
  assert.equal(left, 1);
  // آخر حصة: طلبان متزامنان، ينجح واحد فقط
  const last = await Promise.all([api(users[0], 'POST', '/api/opportunities/3/reserve', { shares: 1, idem: key() }),
    api(users[1], 'POST', '/api/opportunities/3/reserve', { shares: 1, idem: key() })]);
  assert.equal(last.filter((r) => r.ok).length, 1);
  assert.equal((await api(null, 'GET', '/api/opportunities/3')).data.available_shares, 0);
});

test('عرضان متساويان متزامنان: يُقبل واحد فقط، وإعادة الإرسال لا تكرر العرض', async () => {
  const [a, b] = await Promise.all([login(24), login(26)]);
  const auc = (await api(null, 'GET', '/api/auctions/4')).data; // علف بالكيس، بلا عروض
  const amount = auc.next_minimum;
  const idem = key();
  const rs = await Promise.all([
    api(a, 'POST', '/api/auctions/4/bid', { amount, idem }),
    api(a, 'POST', '/api/auctions/4/bid', { amount, idem }),   // نفس الطلب أُعيد إرساله
    api(b, 'POST', '/api/auctions/4/bid', { amount, idem: key() }),
  ]);
  const after = (await api(null, 'GET', '/api/auctions/4')).data;
  assert.equal(after.bid_count, 1);
  assert.equal(after.top_amount, amount);
  assert.equal(after.bids[0].total, amount * 80, 'إجمالي الالتزام لـ٨٠ كيسًا');
  const rejected = rs.filter((r) => !r.ok);
  assert.ok(rejected.length >= 1 && rejected.every((r) => r.code === 'BID_TOO_LOW'));
});

test('وقت الخادم هو الحكم: بعد الانتهاء يُغلق المزاد تلقائيًا وتُرفض المزايدة', async () => {
  const buyer = await login(23);
  const before = (await api(buyer, 'GET', '/api/auctions/5')).data; // تبن، ينتهي بعد ساعة و٢٠ دقيقة
  assert.equal(before.status, 'open');
  now += 2 * H; // يتقدم وقت الخادم فقط؛ العميل لا يتحكم بالوقت
  const late = await api(buyer, 'POST', '/api/auctions/5/bid', { amount: before.next_minimum, idem: key() });
  assert.equal(late.code, 'AUCTION_CLOSED');
  const closed = (await api(await login(22), 'GET', '/api/auctions/5')).data;
  assert.equal(closed.status, 'sold');
  assert.equal(closed.order.status, 'awaiting_payment');
  // السداد المتكرر المتزامن يخصم مرة واحدة
  const winner = await login(22);
  const bal = async () => (await api(winner, 'GET', '/api/me')).data.wallets.find((w) => w.currency === 'USD').balance;
  const b0 = await bal();
  const pays = await Promise.all([1, 2, 3].map(() => api(winner, 'POST', `/api/orders/${closed.order.id}/pay`)));
  assert.ok(pays.every((p) => p.ok));
  assert.equal(await bal(), b0 - closed.order.total);
});

test('«حصصي» تعرض نتيجة الدورة المكتملة: تكلفة، مصاريف فعلية، توزيع وربح', async () => {
  const layla = await login(25);
  const p = (await api(layla, 'GET', '/api/portfolio')).data.find((x) => x.opportunity_id === 1);
  assert.equal(p.opportunity_status, 'distributed');
  assert.equal(p.cost, 8 * 105_00);
  assert.equal(p.actuals.sale, 2_260_00);
  assert.equal(p.actuals.expenses.length, 3); // مصروفان + رسوم المنصة مرة واحدة
  assert.equal(p.payout, Math.floor((2_239_80 * 8) / 20));
  assert.equal(p.profit, p.payout - p.cost);
});

test('«أكمل الشحنة»: شحنة الشعير من النموذج السابق حتى التسليم، بصلاحيات الخادم', async () => {
  const [ops, wh, user] = await Promise.all([login(11), login(12), login(23)]);
  const get = async () => (await api(ops, 'GET', '/api/shipments')).data.find((s) => s.id === 1041);
  let s = await get();
  assert.deepEqual([s.goal_milli, s.reserved_milli, s.accepted_milli, s.gap_milli, s.state_label], [20000, 16000, 6000, 4000, 'يحتاج استكمالًا']);
  assert.equal((await api(user, 'POST', '/api/shipments/1041/reserve', { qty_milli: 4000 })).status, 403);
  assert.equal((await api(ops, 'POST', '/api/shipments/1041/reserve', { qty_milli: 5000 })).code, 'EXCEEDS');
  assert.ok((await api(ops, 'POST', '/api/shipments/1041/reserve', { qty_milli: 4000, source: 'مورد آخر' })).ok);
  // الميزان: ١٤ طنًا من الموردين، يُقبل ١٣٫٨ ويُرفض ٠٫٢ فيظهر عجز ٢٠٠ كغ
  assert.equal((await api(wh, 'POST', '/api/shipments/1041/receive', { name: 'مزارعو السهل', qty_milli: 13800, rejected_milli: 300 })).code, 'EXCEEDS');
  assert.ok((await api(wh, 'POST', '/api/shipments/1041/receive', { name: 'مزارعو السهل', qty_milli: 13800, rejected_milli: 200 })).ok);
  s = await get();
  assert.deepEqual([s.accepted_milli, s.reserved_milli, s.gap_milli], [19800, 19800, 200]);
  await api(ops, 'POST', '/api/shipments/1041/reserve', { qty_milli: 200, source: 'مخزون المركز' });
  await api(wh, 'POST', '/api/shipments/1041/receive', { name: 'مخزون المركز', qty_milli: 200 });
  assert.equal((await get()).state_label, 'جاهز للتسليم');
  assert.equal((await api(wh, 'POST', '/api/shipments/1041/deliver', { qty_milli: 21000 })).code, 'EXCEEDS');
  await api(wh, 'POST', '/api/shipments/1041/deliver', { qty_milli: 12000 });
  assert.equal((await get()).state_label, 'تسليم جزئي');
  await api(wh, 'POST', '/api/shipments/1041/deliver', { qty_milli: 8000 });
  s = await get();
  assert.equal(s.state_label, 'تم التسليم'); assert.equal(s.receipts.length, 3);
  // العميل يرى طلباته فقط، والأعداد الصحيحة مفروضة لغير الحبوب
  assert.ok((await api(user, 'GET', '/api/shipments')).data.every((x) => x.user_id === 23));
  assert.equal((await api(user, 'POST', '/api/shipments', { category: 'sheep', title: 'خراف', goal_milli: 2500 })).code, 'INVALID');
  assert.ok((await api(user, 'POST', '/api/shipments', { category: 'grain', title: 'قمح قاسٍ', goal_milli: 2500 })).ok);
});

test('التصنيع والتعبئة: إنتاج جزئي لا يتجاوز المخطط', async () => {
  const [wh, user] = await Promise.all([login(12), login(23)]);
  assert.equal((await api(user, 'GET', '/api/production')).status, 403);
  const p0 = (await api(wh, 'GET', '/api/production')).data[0];
  assert.deepEqual([p0.planned_kg, p0.bag_kg, p0.made_kg], [1000, 20, 400]);
  assert.equal((await api(wh, 'POST', '/api/production/1/record', { bags: 31 })).code, 'EXCEEDS');
  assert.ok((await api(wh, 'POST', '/api/production/1/record', { bags: 30 })).ok);
  assert.equal((await api(wh, 'GET', '/api/production')).data[0].made_kg, 1000);
});

test('مراكز بيع العلف: آخر الأكياس لا تُباع مرتين، والإلغاء يعيد المخزون، والدفع عند الاستلام', async () => {
  const [a, b, wh] = await Promise.all([login(22), login(26), login(12)]);
  const centers = (await api(null, 'GET', '/api/feed/centers')).data;              // الزائر يتصفح المراكز والأسعار
  assert.equal(centers.length, 5);                                                // ثلاثة للعلف والحبوب، مخزون تاجر حبوب، ومركز حمص
  const last = centers[2].stock.find((x) => x.product === 'شعير علفي مجروش');      // ٨ أكياس فقط
  assert.equal(last.bags, 8);
  assert.equal((await api(null, 'POST', `/api/feed/stock/${last.id}/reserve`, { bags: 1, idem: key() })).status, 401);
  const rs = await Promise.all([a, b, a, b].map((u) => api(u, 'POST', `/api/feed/stock/${last.id}/reserve`, { bags: 5, idem: key() })));
  assert.equal(rs.filter((r) => r.ok).length, 1);                                    // ٥ + ٥ > ٨
  assert.ok(rs.filter((r) => !r.ok).every((r) => r.code === 'OUT_OF_STOCK'));
  const won = rs.find((r) => r.ok).data;
  assert.equal(won.total, 5 * last.price);
  const stockNow = async () => (await api(null, 'GET', '/api/feed/centers')).data[2].stock.find((x) => x.id === last.id).bags;
  assert.equal(await stockNow(), 3);
  const other = won.user_id === 22 ? b : a, owner = won.user_id === 22 ? a : b;
  assert.equal((await api(other, 'POST', `/api/feed/orders/${won.id}/cancelled`)).status, 403);  // لا يلغي حجز غيره
  assert.equal((await api(owner, 'POST', `/api/feed/orders/${won.id}/picked_up`)).status, 403); // الاستلام يسجله المستودع
  assert.ok((await api(owner, 'POST', `/api/feed/orders/${won.id}/cancelled`)).ok);
  assert.equal(await stockNow(), 8);
  assert.equal((await api(owner, 'POST', `/api/feed/orders/${won.id}/cancelled`)).code, 'BAD_STATE'); // لا يعود المخزون مرتين
  // إعادة الإرسال لا تحجز مرتين، والمستودع يسجل الاستلام
  const idem = key();
  const [r1, r2] = await Promise.all([1, 2].map(() => api(a, 'POST', `/api/feed/stock/${last.id}/reserve`, { bags: 2, idem })));
  assert.equal(r1.data.id, r2.data.id); assert.equal(await stockNow(), 6);
  assert.ok((await api(wh, 'POST', `/api/feed/orders/${r1.data.id}/picked_up`)).ok);
  assert.ok((await api(a, 'GET', '/api/feed/orders')).data.every((o) => o.user_id === 22));
  // التوريد إلى المركز وتعديل السعر للموظفين فقط
  assert.equal((await api(a, 'POST', '/api/feed/stock', { center_id: 3, product: 'شعير علفي مجروش', bag_kg: 50, price: 1400, add_bags: 10 })).status, 403);
  assert.ok((await api(wh, 'POST', '/api/feed/stock', { center_id: 3, product: 'شعير علفي مجروش', bag_kg: 50, price: 1400, add_bags: 10 })).ok);
  assert.equal(await stockNow(), 16);
});

test('التسجيل بأنواع الحسابات الخمسة، وتاجر العلف يدير مركزه فقط', async () => {
  const reg = async (body) => { const r = await fetch(`${base}/api/register`, { method: 'POST', body: JSON.stringify(body) }); return { cookie: r.headers.get('set-cookie')?.split(';')[0], ...(await r.json()) }; };
  assert.equal((await reg({ name: 'أحمد', phone: '0933111222', account_type: 'buyer' })).ok, true);
  assert.equal((await reg({ name: 'س', phone: '0933111223', account_type: 'buyer' })).code, 'INVALID');           // اسم قصير
  assert.equal((await reg({ name: 'سعيد العمر', phone: 'abc', account_type: 'buyer' })).code, 'INVALID');           // رقم غير صحيح
  assert.equal((await reg({ name: 'سعيد العمر', phone: '0933111224', account_type: 'admin' })).code, 'INVALID');    // لا يختار دورًا إداريًا
  assert.equal((await reg({ name: 'أحمد آخر', phone: '0933 111-222', account_type: 'butcher' })).code, 'PHONE_TAKEN'); // الرقم نفسه بتنسيق آخر
  const made = {};
  for (const [i, t] of ['feed_trader', 'grain_trader', 'sheep_trader', 'butcher', 'buyer'].entries()) {
    made[t] = await reg({ name: `حساب ${t}`, phone: `09441000${i}0`, account_type: t });
    const me = (await api(made[t].cookie, 'GET', '/api/me')).data;
    assert.equal(me.user.account_type, t); assert.equal(me.user.role, 'user');
    assert.equal(me.wallets[0].balance, 10_000_00);
  }
  // الدخول برقم الجوال
  const r = await fetch(`${base}/api/login-phone`, { method: 'POST', body: JSON.stringify({ phone: '0944100000' }) });
  assert.equal((await api(r.headers.get('set-cookie').split(';')[0], 'GET', '/api/me')).data.user.account_type, 'feed_trader');
  assert.equal((await api(null, 'POST', '/api/login-phone', { phone: '0999999999' })).status, 404);
  // تاجر العلف يضيف مركزه ويورّد إليه، ولا يمس مركز غيره، والمشتري لا يضيف مركزًا
  const ft = made.feed_trader.cookie, buyer = made.buyer.cookie;
  const c = await api(ft, 'POST', '/api/feed/centers', { name: 'علف الوادي', location: 'طريق الوادي' });
  assert.ok(c.ok);
  assert.equal((await api(buyer, 'POST', '/api/feed/centers', { name: 'مركز مشترٍ', location: 'هنا' })).status, 403);
  const wh0 = await login(12);
  assert.ok((await api(ft, 'POST', '/api/feed/stock', { center_id: c.data.id, product: 'علف تسمين', bag_kg: 50, price: 1900, add_bags: 0 })).ok);      // التاجر يعرّف صنفه وسعره
  assert.equal((await api(ft, 'POST', '/api/feed/stock', { center_id: c.data.id, product: 'علف تسمين', bag_kg: 50, price: 1900, add_bags: 30 })).status, 403); // والعدد يسجله المستودع
  assert.ok((await api(wh0, 'POST', '/api/feed/stock', { center_id: c.data.id, product: 'علف تسمين', bag_kg: 50, price: 1900, add_bags: 30 })).ok);     // عند استلام الأكياس في مركز التجميع
  assert.equal((await api(ft, 'POST', '/api/feed/stock', { center_id: 1, product: 'علف تسمين', bag_kg: 50, price: 100, add_bags: 0 })).status, 403);
  const stock = (await api(null, 'GET', '/api/feed/centers')).data.find((x) => x.id === c.data.id);
  assert.equal(stock.owner_name, 'حساب feed_trader');
  const order = await api(buyer, 'POST', `/api/feed/stock/${stock.stock[0].id}/reserve`, { bags: 4, idem: key() });
  assert.ok((await api(ft, 'GET', '/api/feed/orders')).data.some((o) => o.id === order.data.id && o.at_my_center)); // يرى حجوزات مركزه
  assert.equal((await api(made.butcher.cookie, 'POST', `/api/feed/orders/${order.data.id}/picked_up`)).status, 403);
  assert.equal((await api(ft, 'POST', `/api/feed/orders/${order.data.id}/picked_up`)).status, 403);  // الاستلام في مركز التجميع، يسجله المستودع
  assert.ok((await api(wh0, 'POST', `/api/feed/orders/${order.data.id}/picked_up`)).ok);
});

test('الاستلام في مركز التجميع: المنصة تقبض، تخصم نسبتها، وتصرف الباقي للتاجر مرة واحدة', async () => {
  const [trader, buyer, acc, wh] = await Promise.all([login(23), login(25), login(13), login(12)]);
  const rev = async () => (await api(acc, 'GET', '/api/admin/overview')).data.revenue.find((w) => w.currency === 'USD').balance;
  let c = (await api(trader, 'GET', '/api/feed/commissions')).data;
  assert.equal(c.default_bps, 200);
  assert.deepEqual(c.centers.map((x) => x.center_id), [2]);                        // التاجر يرى مخزونه فقط
  assert.deepEqual([c.centers[0].sales, c.centers[0].commission, c.centers[0].due], [200_00, 4_00, 196_00]); // ٢٠٠ مبيعات، ٢٪ = ٤، والمستحق للتاجر ١٩٦
  const st = (await api(null, 'GET', '/api/feed/centers')).data[1].stock.find((x) => x.product === 'علف تسمين أغنام'); // ٢٠ للكيس
  const o1 = (await api(buyer, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 10, idem: key() })).data;
  const o2 = (await api(buyer, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 3, idem: key() })).data;
  await api(buyer, 'POST', `/api/feed/orders/${o2.id}/cancelled`);                 // الملغى بلا عمولة ولا مستحق
  assert.equal((await api(trader, 'POST', `/api/feed/orders/${o1.id}/picked_up`)).status, 403); // التاجر لا يسجل الاستلام
  const r0 = await rev();
  const picks = await Promise.all([1, 2].map(() => api(wh, 'POST', `/api/feed/orders/${o1.id}/picked_up`)));
  assert.equal(picks.filter((x) => x.ok).length, 1);                                // استلام واحد
  assert.equal(await rev(), r0 + 4_00);                                             // النسبة تدخل الإيرادات عند الاستلام، مرة واحدة
  c = (await api(trader, 'GET', '/api/feed/commissions')).data.centers[0];
  assert.deepEqual([c.sales, c.commission, c.due], [400_00, 8_00, 392_00]);
  // النسبة والصرف للمحاسب والمدير فقط
  assert.equal((await api(trader, 'POST', '/api/feed/centers/2/commission', { bps: 0 })).status, 403);
  assert.equal((await api(trader, 'POST', '/api/feed/centers/2/settle')).status, 403);
  assert.equal((await api(wh, 'POST', '/api/feed/commission-default', { bps: 500 })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/feed/centers/2/commission', { bps: 5000 })).code, 'INVALID');
  assert.equal((await api(acc, 'POST', '/api/feed/centers/1/commission', { bps: 300 })).code, 'BAD_STATE'); // مخزون المنصة نفسها
  const paid = await Promise.all([1, 2].map(() => api(acc, 'POST', '/api/feed/centers/2/settle')));
  assert.deepEqual(paid.map((x) => x.data.total).sort((a, b) => a - b), [0, 392_00]); // طلبان متزامنان: صرف واحد
  assert.equal((await api(trader, 'GET', '/api/feed/commissions')).data.centers[0].due, 0);
  // تغيير النسبة يسري على المبيعات اللاحقة فقط
  assert.ok((await api(acc, 'POST', '/api/feed/centers/2/commission', { bps: 500 })).ok);
  const o3 = (await api(buyer, 'POST', `/api/feed/stock/${st.id}/reserve`, { bags: 5, idem: key() })).data;
  await api(wh, 'POST', `/api/feed/orders/${o3.id}/picked_up`);
  c = (await api(trader, 'GET', '/api/feed/commissions')).data.centers[0];
  assert.deepEqual([c.commission, c.due], [8_00 + 5_00, 95_00]);                   // ١٠٠ × ٥٪، والمستحق ٩٥
  // مخزون المنصة: استلام بلا عمولة
  const own = (await api(null, 'GET', '/api/feed/centers')).data[0].stock[0];
  const o4 = (await api(buyer, 'POST', `/api/feed/stock/${own.id}/reserve`, { bags: 2, idem: key() })).data;
  await api(wh, 'POST', `/api/feed/orders/${o4.id}/picked_up`);
  assert.equal((await api(acc, 'GET', '/api/feed/orders')).data.find((o) => o.id === o4.id).commission, 0);
});

test('مراكز بيع العلف والحبوب: الحبوب بالكيس أو بالطن، وتاجر الحبوب يفتح مخزونه', async () => {
  const [grainTrader, buyer, wh] = await Promise.all([login(21), login(25), login(12)]);
  const centers = (await api(null, 'GET', '/api/feed/centers')).data;
  const mine = centers.find((c) => c.name === 'حبوب أبو خالد');
  assert.equal(mine.owner_name, 'أبو خالد الحسن'); assert.equal(mine.commission_bps, 200);
  const ton = mine.stock.find((x) => x.unit === 'ton');
  assert.deepEqual([ton.category, ton.product, ton.bag_kg, ton.bags], ['grain', 'قمح طري', 1000, 12]);
  assert.ok(centers[0].stock.some((x) => x.category === 'grain') && centers[0].stock.some((x) => x.category === 'feed')); // المركز يبيع الصنفين
  // حجز بالطن: الإجمالي = عدد الأطنان × سعر الطن، ولا يتجاوز المتاح
  const o = await api(buyer, 'POST', `/api/feed/stock/${ton.id}/reserve`, { bags: 5, idem: key() });
  assert.equal(o.data.total, 5 * 290_00);
  const over = await api(buyer, 'POST', `/api/feed/stock/${ton.id}/reserve`, { bags: 8, idem: key() });
  assert.equal(over.code, 'OUT_OF_STOCK'); assert.match(over.message, /طنًا/);
  // تاجر الحبوب يضيف صنفًا بسعره، والعدد يسجله المستودع، والاستلام في مركز التجميع بنسبة المنصة
  assert.ok((await api(grainTrader, 'POST', '/api/feed/stock', { center_id: mine.id, product: 'عدس أحمر', category: 'grain', unit: 'bag', bag_kg: 25, price: 2800, add_bags: 0 })).ok);
  assert.equal((await api(grainTrader, 'POST', '/api/feed/stock', { center_id: mine.id, product: 'عدس أحمر', category: 'grain', unit: 'bag', bag_kg: 25, price: 2800, add_bags: 5 })).status, 403);
  assert.equal((await api(grainTrader, 'POST', '/api/feed/stock', { center_id: mine.id, product: 'س', category: 'meat', unit: 'bag', bag_kg: 25, price: 1, add_bags: 0 })).code, 'INVALID');
  await api(wh, 'POST', `/api/feed/orders/${o.data.id}/picked_up`);
  const c = (await api(grainTrader, 'GET', '/api/feed/commissions')).data.centers;
  assert.deepEqual(c.map((x) => [x.name, x.sales, x.commission, x.due]), [['حبوب أبو خالد', 1450_00, 29_00, 1421_00]]);
});

test('البيع العادي بسعر ثابت: شراء جزئي، آخر الكمية لا تُباع مرتين، ولا مزايدة عليه', async () => {
  const [seller, a, b, ops] = await Promise.all([login(22), login(25), login(26), login(11)]);
  let l = (await api(a, 'GET', '/api/auctions/9')).data;                           // خراف عواس: ١٥ رأسًا × ١٦٥
  assert.deepEqual([l.mode, l.status, l.remaining_milli, l.start_price], ['fixed', 'open', 15000, 165_00]);
  assert.equal((await api(a, 'POST', '/api/auctions/9/bid', { amount: 200_00, idem: key() })).code, 'NOT_AUCTION');
  assert.equal((await api(a, 'POST', '/api/auctions/2/buy', { quantity_milli: 1000, idem: key() })).code, 'NOT_FIXED'); // مزاد لا يُشترى مباشرة
  assert.equal((await api(null, 'POST', '/api/auctions/9/buy', { quantity_milli: 1000, idem: key() })).status, 401);
  assert.equal((await api(seller, 'POST', '/api/auctions/9/buy', { quantity_milli: 1000, idem: key() })).code, 'SELLER_CANNOT_BID');
  assert.equal((await api(a, 'POST', '/api/auctions/9/buy', { quantity_milli: 2500, idem: key() })).code, 'INVALID'); // الرؤوس بالعدد
  // شراء جزئي، وإعادة الإرسال لا تكرر الشراء
  const idem = key();
  const [r1, r2] = await Promise.all([1, 2].map(() => api(a, 'POST', '/api/auctions/9/buy', { quantity_milli: 5000, idem })));
  assert.equal(r1.data.order.id, r2.data.order.id);
  assert.equal(r1.data.order.total, 5 * 165_00);
  l = (await api(a, 'GET', '/api/auctions/9')).data;
  assert.deepEqual([l.remaining_milli, l.status], [10000, 'open']);
  // آخر ١٠ رؤوس: طلبان متزامنان على ٦ رؤوس، ينجح واحد
  const last = await Promise.all([a, b].map((u) => api(u, 'POST', '/api/auctions/9/buy', { quantity_milli: 6000, idem: key() })));
  assert.equal(last.filter((x) => x.ok).length, 1);
  assert.equal(last.find((x) => !x.ok).code, 'SOLD_OUT');
  const winner = last.find((x) => x.ok).data.order;
  // إلغاء لعدم السداد يعيد الكمية إلى العرض
  assert.ok((await api(ops, 'POST', `/api/orders/${winner.id}/void`)).ok);
  assert.equal((await api(a, 'GET', '/api/auctions/9')).data.remaining_milli, 10000);
  // شراء الباقي يغلق العرض، والسداد يخصم مرة واحدة ويصل للبائع
  const rest = (await api(b, 'POST', '/api/auctions/9/buy', { quantity_milli: 10000, idem: key() })).data.order;
  assert.equal((await api(b, 'GET', '/api/auctions/9')).data.status, 'sold');
  assert.equal((await api(a, 'POST', '/api/auctions/9/buy', { quantity_milli: 1000, idem: key() })).code, 'AUCTION_CLOSED');
  const bal = async (c) => (await api(c, 'GET', '/api/me')).data.wallets.find((w) => w.currency === 'USD').balance;
  const [b0, s0] = [await bal(b), await bal(seller)];
  await Promise.all([1, 2].map(() => api(b, 'POST', `/api/orders/${rest.id}/pay`)));
  settle(rest.id);
  assert.equal(await bal(b), b0 - 10 * 165_00); assert.equal(await bal(seller), s0 + 10 * 165_00 - 33_00); // البائع يقبض الثمن ناقص 2% نسبة المنصة
  // البيع بالطن يقبل الكسور، وعرض الدفعة الكاملة لا يُجزَّأ
  const w = await api(a, 'POST', '/api/auctions/8/buy', { quantity_milli: 2500, idem: key() });
  assert.equal(w.data.order.total, Math.round(310_00 * 2.5));
  const lot = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'تبن، حمولة', category: 'feed', quantity_milli: 1000, unit: 'دفعة', price_basis: 'lot', currency: 'USD', start_price: 300_00, duration_ms: 3 * 24 * 3600 * 1000 })).data.id;
  assert.equal((await api(a, 'POST', `/api/auctions/${lot}/buy`, { quantity_milli: 1000, idem: key() })).code, 'AUCTION_CLOSED'); // بانتظار الاعتماد
  await api(ops, 'POST', `/api/auctions/${lot}/approve`);
  assert.equal((await api(a, 'POST', `/api/auctions/${lot}/buy`, { quantity_milli: 1, idem: key() })).data.order.total, 300_00);
  // انتهاء المدة يغلق العرض بما بيع منه
  now += 8 * 24 * 3600 * 1000;
  assert.equal((await api(a, 'GET', '/api/auctions/8')).data.status, 'sold');
});

test('مركز التجميع: مهلة الاستلام، إعادة غير المباع، رسوم التخزين، وكشف الصرف والإيصال', async () => {
  const [trader, buyer, other, acc, wh] = await Promise.all([login(23), login(25), login(26), login(13), login(12)]);
  const D = 24 * H, dayIdx = (t) => Math.floor(t / D);
  const stockOf = async (product) => (await api(null, 'GET', '/api/feed/centers')).data[1].stock.find((x) => x.product === product);
  // الإعدادات للمحاسب والمدير فقط
  assert.equal((await api(trader, 'POST', '/api/feed/settings', { hold_hours: 1, storage_fee_bag: 0, storage_fee_ton: 0 })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/feed/settings', { hold_hours: 0, storage_fee_bag: 0, storage_fee_ton: 0 })).code, 'INVALID');
  assert.ok((await api(acc, 'POST', '/api/feed/settings', { hold_hours: 24, storage_fee_bag: 10, storage_fee_ton: 100 })).ok);
  const t0 = now;
  // مهلة الاستلام: ٢٤ ساعة ثم يعود المحجوز إلى المتاح
  const bran = await stockOf('نخالة قمح');
  const held = (await api(buyer, 'POST', `/api/feed/stock/${bran.id}/reserve`, { bags: 7, idem: key() })).data;
  assert.equal(held.expires_at, now + 24 * H);
  assert.deepEqual([(await stockOf('نخالة قمح')).bags, (await stockOf('نخالة قمح')).reserved], [bran.bags - 7, 7]);
  now += 25 * H;
  assert.equal((await api(buyer, 'GET', '/api/feed/orders')).data.find((o) => o.id === held.id).status, 'expired');
  assert.deepEqual([(await stockOf('نخالة قمح')).bags, (await stockOf('نخالة قمح')).reserved], [bran.bags, 0]);
  assert.equal((await api(wh, 'POST', `/api/feed/orders/${held.id}/picked_up`)).code, 'BAD_STATE');
  // إعادة غير المباع إلى التاجر: المستودع فقط، من المتاح فقط، ولا إعادة لبضاعة المنصة
  const keep = (await api(buyer, 'POST', `/api/feed/stock/${bran.id}/reserve`, { bags: 10, idem: key() })).data;
  assert.equal((await api(trader, 'POST', `/api/feed/stock/${bran.id}/return`, { qty: 5 })).status, 403);
  assert.equal((await api(wh, 'POST', `/api/feed/stock/${bran.id}/return`, { qty: bran.bags - 9 })).code, 'EXCEEDS'); // ١٠ محجوزة
  assert.ok((await api(wh, 'POST', `/api/feed/stock/${bran.id}/return`, { qty: 20, note: 'طلب التاجر' })).ok);
  assert.equal((await stockOf('نخالة قمح')).bags, bran.bags - 30);
  const own = (await api(null, 'GET', '/api/feed/centers')).data[0].stock[0];
  assert.equal((await api(wh, 'POST', `/api/feed/stock/${own.id}/return`, { qty: 1 })).code, 'BAD_STATE');
  // رسوم التخزين تتراكم يوميًا على بضاعة التاجر، وتُخصم في كشف الصرف
  now += 2 * D;
  await api(wh, 'POST', `/api/feed/orders/${keep.id}/picked_up`);                  // انتهت مهلته؟ حُجز بعد ٢٥ ساعة ومضى يومان
  assert.equal((await api(buyer, 'GET', '/api/feed/orders')).data.find((o) => o.id === keep.id).status, 'expired');
  const sale = (await api(buyer, 'POST', `/api/feed/stock/${bran.id}/reserve`, { bags: 40, idem: key() })).data; // ٤٠ × ٨٫٧٥ = ٣٥٠
  await api(wh, 'POST', `/api/feed/orders/${sale.id}/picked_up`);
  let c = (await api(trader, 'GET', '/api/feed/commissions')).data.centers[0];
  assert.ok(c.storage > 0);
  assert.equal(c.due, c.unpaid_net - c.storage);
  const rev = async () => (await api(acc, 'GET', '/api/admin/overview')).data.revenue.find((w) => w.currency === 'USD').balance;
  const r0 = await rev();
  const paid = (await api(acc, 'POST', '/api/feed/centers/2/settle')).data;
  assert.equal(paid.total, c.due);
  assert.equal(await rev(), r0 + c.storage);                                         // رسوم التخزين تدخل الإيرادات عند الصرف
  assert.equal((await api(acc, 'POST', '/api/feed/centers/2/settle')).data.orders, 0);  // لا صرف مرتين
  // كشف الصرف: سطور البيع وأيام التخزين ومجموعها
  const st = (await api(trader, 'GET', `/api/feed/payouts/${paid.payout_id}`)).data;
  assert.equal(st.net, st.sales - st.commission - st.storage);
  assert.equal(st.storage_days.length, dayIdx(now) - dayIdx(t0));                  // يوم لكل يوم اكتمل منذ تفعيل الرسوم
  assert.ok(st.storage_days.every((x) => x.fee === x.units_bag * 10 + x.units_ton * 100));
  assert.ok(st.lines.some((l) => l.id === sale.id && l.total === 40 * 8_75));
  assert.equal((await api(other, 'GET', `/api/feed/payouts/${paid.payout_id}`)).status, 403);
  // إيصال الاستلام: للمشتري دون نسبة المنصة، ولصاحب البضاعة دون رقم المشتري
  const rcp = (await api(buyer, 'GET', `/api/feed/orders/${sale.id}`)).data;
  assert.deepEqual([rcp.status, rcp.total, rcp.commission, !!rcp.picked_at], ['picked_up', 350_00, undefined, true]);
  const asTrader = (await api(trader, 'GET', `/api/feed/orders/${sale.id}`)).data;
  assert.equal(asTrader.buyer_phone, null); assert.ok(asTrader.commission > 0);
  assert.equal((await api(other, 'GET', `/api/feed/orders/${sale.id}`)).status, 403);
  // رسوم تتجاوز المبيعات: لا صرف بمبلغ سالب
  await api(acc, 'POST', '/api/feed/settings', { hold_hours: 24, storage_fee_bag: 1_000_00, storage_fee_ton: 0 });
  now += D;
  c = (await api(trader, 'GET', '/api/feed/commissions')).data.centers[0];
  assert.ok(c.due < 0);
  assert.equal((await api(acc, 'POST', '/api/feed/centers/2/settle')).code, 'NEGATIVE_DUE');
});

test('المواشي: إضافة بتفاصيلها، اعتماد، بيع بالرأس بعدد صحيح، ومزاد على القطيع كاملًا', async () => {
  const [seller, buyer, ops] = await Promise.all([login(22), login(25), login(11)]);
  const base$ = { category: 'livestock', title: 'خراف للتسمين', species: 'sheep', breed: 'عواس', sex: 'male', age_months: 10, avg_weight_kg: 45, quantity_milli: 8000,
    price_basis: 'head', currency: 'USD', start_price: 150_00, duration_ms: 72 * H, location: 'المزرعة', inspection_at: 'بعد العصر' };
  // التحقق من البيانات
  assert.equal((await api(null, 'POST', '/api/auctions', { ...base$, mode: 'fixed' })).status, 401);
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base$, mode: 'fixed', species: 'horse' })).code, 'INVALID');
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base$, mode: 'fixed', sex: null })).code, 'INVALID');
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base$, mode: 'fixed', quantity_milli: 2500 })).code, 'INVALID');   // لا نصف رأس
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base$, mode: 'fixed', price_basis: 'ton' })).code, 'INVALID');
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...base$, mode: 'fixed', avg_weight_kg: 5000 })).code, 'INVALID');
  // بيع عادي بالرأس: لا يظهر قبل الاعتماد
  const id = (await api(seller, 'POST', '/api/auctions', { ...base$, mode: 'fixed', unit: 'كيس' })).data.id;
  assert.ok(!(await api(null, 'GET', '/api/auctions')).data.some((a) => a.id === id));
  assert.equal((await api(buyer, 'POST', `/api/auctions/${id}/approve`)).status, 403);
  assert.ok((await api(ops, 'POST', `/api/auctions/${id}/approve`)).ok);
  const a = (await api(null, 'GET', `/api/auctions/${id}`)).data;
  assert.deepEqual([a.species, a.breed, a.sex, a.age_months, a.avg_weight_kg, a.unit, a.remaining_milli], ['sheep', 'عواس', 'male', 10, 45, 'رأس', 8000]);
  assert.equal((await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1500, idem: key() })).code, 'INVALID');
  assert.equal((await api(seller, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1000, idem: key() })).status, 403);
  const o = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 3000, idem: key() })).data.order;
  assert.equal(o.total, 3 * 150_00);
  assert.equal((await api(null, 'GET', `/api/auctions/${id}`)).data.remaining_milli, 5000);
  assert.equal((await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 6000, idem: key() })).code, 'SOLD_OUT');
  // مزاد على القطيع كاملًا
  const lot = (await api(seller, 'POST', '/api/auctions', { ...base$, mode: 'auction', species: 'goat', sex: 'mixed', price_basis: 'lot', start_price: 900_00, min_increment: 10_00, duration_ms: 2 * H })).data.id;
  await api(ops, 'POST', `/api/auctions/${lot}/approve`);
  assert.ok((await api(buyer, 'POST', `/api/auctions/${lot}/bid`, { amount: 900_00, idem: key() })).ok);
  // العروض التجريبية تحمل تفاصيلها، وغير المواشي بلا نوع
  const all = (await api(null, 'GET', '/api/auctions')).data;
  assert.ok(all.filter((x) => x.category === 'livestock').every((x) => x.species && x.sex && x.unit === 'رأس'));
  assert.ok(all.filter((x) => x.category === 'grain').every((x) => x.species == null));
});

test('المواشي بالكيلو قائمًا، حساب المربّي، ونسبة المنصة على السوق', async () => {
  const [breeder, grain, buyer, ops, wh, acc] = await Promise.all([login(27), login(21), login(25), login(11), login(12), login(13)]);
  const L = { mode: 'fixed', category: 'livestock', title: 'خراف بالكيلو', species: 'sheep', sex: 'male', avg_weight_kg: 50, quantity_milli: 10000, price_basis: 'kg', currency: 'USD', start_price: 4_00, duration_ms: 72 * H, location: 'الحظيرة', inspection_at: 'عند التسليم' };
  // من يضيف المواشي: تاجر الأغنام والمربّي فقط. والتسجيل يقبل نوع «مربّي»
  assert.equal((await api(grain, 'POST', '/api/auctions', L)).status, 403);
  assert.ok((await api(grain, 'POST', '/api/auctions', { ...L, category: 'grain', price_basis: 'ton', unit: 'طن' })).ok);   // غير المواشي متاح له
  const reg = await api(null, 'POST', '/api/register', { name: 'مربّي جديد', phone: '0933555777', account_type: 'breeder' });
  assert.ok(reg.ok && reg.data.id > 0);
  // شروط البيع بالكيلو
  assert.equal((await api(breeder, 'POST', '/api/auctions', { ...L, avg_weight_kg: null })).code, 'INVALID');
  assert.equal((await api(breeder, 'POST', '/api/auctions', { ...L, mode: 'auction', min_increment: 10, duration_ms: 2 * H })).code, 'INVALID');
  assert.equal((await api(breeder, 'POST', '/api/auctions', { ...L, category: 'grain', unit: 'طن' })).code, 'INVALID');
  const id = (await api(breeder, 'POST', '/api/auctions', L)).data.id;
  await api(ops, 'POST', `/api/auctions/${id}/approve`);
  // الشراء: الأمر بانتظار الوزن، ولا سداد قبله
  const o = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 4000, idem: key() })).data.order;
  assert.deepEqual([o.status, o.total, o.commission_bps], ['awaiting_weight', 0, 200]);
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/pay`)).code, 'BAD_STATE');
  // الوزن يسجله المستودع فقط، وبحدود معقولة
  assert.equal((await api(breeder, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 200_000 })).status, 403);
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 100_000 })).status, 403);
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 0 })).code, 'INVALID');
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 9_000_000 })).code, 'INVALID');
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 210_000 })).data.total, 840_00);
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 203_500 })).status, 403);  // الوزن محفوظ: أمين المستودع لا يعدّله
  const fixed = (await api(ops, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 203_500 })).data;  // مدير الفرع يصحّح قبل السداد
  assert.deepEqual([fixed.status, fixed.total, fixed.weight_milli], ['awaiting_payment', 814_00, 203_500]);
  // السداد: المشتري يدفع الإجمالي، البائع يقبض ناقص 2%، والنسبة تدخل الإيرادات مرة واحدة
  const bal = async (c) => (await api(c, 'GET', '/api/me')).data.wallets.find((w) => w.currency === 'USD').balance;
  const rev = async () => (await api(acc, 'GET', '/api/admin/overview')).data.revenue.find((w) => w.currency === 'USD').balance;
  const [b0, s0, r0] = [await bal(buyer), await bal(breeder), await rev()];
  await Promise.all([1, 2].map(() => api(buyer, 'POST', `/api/orders/${o.id}/pay`)));
  settle(o.id);
  assert.deepEqual([await bal(buyer), await bal(breeder), await rev()], [b0 - 814_00, s0 + 814_00 - 16_28, r0 + 16_28]);
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/weight`, { weight_milli: 100_000 })).code, 'BAD_STATE'); // لا تعديل بعد السداد
  // النسبة يغيّرها المحاسب أو المدير، وتسري على الأوامر اللاحقة فقط
  assert.equal((await api(ops, 'POST', '/api/market/commission', { bps: 0 })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/market/commission', { bps: 9000 })).code, 'INVALID');
  const o2 = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1000, idem: key() })).data.order;
  assert.ok((await api(acc, 'POST', '/api/market/commission', { bps: 500 })).ok);
  const o3 = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1000, idem: key() })).data.order;
  assert.deepEqual([o2.commission_bps, o3.commission_bps], [200, 500]);
  // إلغاء أمر بانتظار الوزن يعيد الرؤوس إلى العرض
  assert.ok((await api(ops, 'POST', `/api/orders/${o3.id}/void`)).ok);
  assert.equal((await api(null, 'GET', `/api/auctions/${id}`)).data.remaining_milli, 5000);
});

test('مركز الإدارة: الإحصاءات، المستخدمون والأدوار، كل العروض، ورفض عرض', async () => {
  const [admin, ops, acc, wh, user] = await Promise.all([login(10), login(11), login(13), login(12), login(26)]);
  // للموظفين فقط
  for (const p of ['/api/admin/stats', '/api/admin/users', '/api/admin/listings']) {
    assert.equal((await api(user, 'GET', p)).status, 403); assert.equal((await api(null, 'GET', p)).status, 401);
  }
  const st = (await api(wh, 'GET', '/api/admin/stats')).data;
  assert.ok(st.users >= 7 && st.staff === 4 && st.listings_open > 0 && st.livestock_heads > 0);
  // المستخدمون: رقم الجوال للمدير والمحاسب فقط
  const asAdmin = (await api(admin, 'GET', '/api/admin/users')).data, asWh = (await api(wh, 'GET', '/api/admin/users')).data;
  assert.ok(asAdmin.find((u) => u.id === 26).phone); assert.equal(asWh.find((u) => u.id === 26).phone, null);
  assert.ok(!asAdmin.some((u) => u.role === 'system'));
  // الأدوار: للمدير فقط، لا يغيّر دوره، ولا دور غير معروف
  assert.equal((await api(ops, 'POST', '/api/admin/users/26/role', { role: 'warehouse' })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/admin/users/26/role', { role: 'warehouse' })).status, 403);
  assert.equal((await api(admin, 'POST', '/api/admin/users/10/role', { role: 'user' })).code, 'BAD_STATE');
  assert.equal((await api(admin, 'POST', '/api/admin/users/26/role', { role: 'system' })).code, 'INVALID');
  assert.equal((await api(admin, 'POST', '/api/admin/users/1/role', { role: 'admin' })).status, 404);   // حساب النظام لا يُمسّ
  assert.ok((await api(admin, 'POST', '/api/admin/users/26/role', { role: 'warehouse' })).ok);
  assert.equal((await api(user, 'GET', '/api/me')).data.user, null);                                    // جلسته القديمة أُنهيت
  const again = await login(26);
  assert.equal((await api(again, 'GET', '/api/admin/stats')).ok, true);                                 // دخل بصلاحيته الجديدة
  assert.ok((await api(admin, 'POST', '/api/admin/users/26/role', { role: 'user' })).ok);
  assert.equal((await api(await login(26), 'GET', '/api/admin/stats')).status, 403);
  // كل العروض ومنها المنتظر، ورفض عرض قبل نشره
  const seller = await login(22);
  const id = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'عرض يُرفض', category: 'feed', quantity_milli: 5000, unit: 'كيس', price_basis: 'bag', bag_weight_kg: 50, currency: 'USD', start_price: 9_00, duration_ms: 72 * H, location: 'م', inspection_at: 'غدًا' })).data.id;
  assert.equal((await api(ops, 'GET', '/api/admin/listings')).data.find((a) => a.id === id).status, 'pending');
  assert.equal((await api(seller, 'POST', `/api/auctions/${id}/reject`, {})).status, 403);
  assert.ok((await api(ops, 'POST', `/api/auctions/${id}/reject`, { reason: 'بيانات ناقصة' })).ok);
  assert.equal((await api(ops, 'POST', `/api/auctions/${id}/approve`)).code, 'BAD_STATE');
  assert.equal((await api(ops, 'POST', `/api/auctions/${id}/reject`, {})).code, 'BAD_STATE');
  assert.ok(!(await api(null, 'GET', '/api/auctions')).data.some((a) => a.id === id && a.status === 'open'));
});

test('نسبة السوق: الإدارة تزيدها وتخفيها وتظهرها، والخصم يبقى ظاهرًا للبائع في الأمر', async () => {
  const [acc, ops, seller, buyer] = await Promise.all([login(13), login(11), login(22), login(25)]);
  assert.ok((await api(acc, 'POST', '/api/market/commission', { bps: 300, visible: true })).ok);                  // زيادة
  assert.deepEqual((await api(seller, 'GET', '/api/market/commission')).data, { visible: true, bps: 300 });
  assert.equal((await api(ops, 'POST', '/api/market/commission', { bps: 300, visible: false })).status, 403);
  assert.ok((await api(acc, 'POST', '/api/market/commission', { bps: 300, visible: false })).ok);                 // إخفاء
  assert.deepEqual((await api(seller, 'GET', '/api/market/commission')).data, { visible: false, bps: null });     // لا تُرسل للبائع
  assert.deepEqual((await api(null, 'GET', '/api/market/commission')).data, { visible: false, bps: null });
  assert.deepEqual((await api(ops, 'GET', '/api/market/commission')).data, { visible: false, bps: 300 });         // الموظف يراها
  // الخصم نفسه لا يتأثر بالإخفاء، ويظهر للبائع في أمره
  const id = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'تبن', category: 'feed', quantity_milli: 10000, unit: 'كيس', price_basis: 'bag', bag_weight_kg: 20, currency: 'USD', start_price: 5_00, duration_ms: 72 * H, location: 'م', inspection_at: 'غدًا' })).data.id;
  await api(ops, 'POST', `/api/auctions/${id}/approve`);
  const o = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 10000, idem: key() })).data.order;
  await api(buyer, 'POST', `/api/orders/${o.id}/pay`);
  assert.equal((await api(seller, 'GET', '/api/orders')).data.find((x) => x.id === o.id).commission, 1_50);       // 3% من 50
  assert.ok((await api(acc, 'POST', '/api/market/commission', { bps: 200 })).ok);                                 // تغيير النسبة وحدها يُبقي الإخفاء
  assert.equal((await api(seller, 'GET', '/api/market/commission')).data.visible, false);
  assert.ok((await api(acc, 'POST', '/api/market/commission', { bps: 200, visible: true })).ok);                  // إظهار
  assert.deepEqual((await api(seller, 'GET', '/api/market/commission')).data, { visible: true, bps: 200 });
});

test('الفروع والموظفون: فرع لكل محافظة، موظف الفرع على مراكز فرعه فقط، ودخول الموظف برمز', async () => {
  const [admin, acc, wh, user] = await Promise.all([login(10), login(13), login(12), login(25)]);
  // الفروع: تنشئها الإدارة العامة فقط، بمحافظة من القائمة
  const br = (await api(admin, 'GET', '/api/branches')).data;
  assert.equal(br.governorates.length, 14); assert.equal(br.branches.length, 2);
  assert.equal((await api(user, 'GET', '/api/branches')).status, 403);
  assert.equal((await api(acc, 'POST', '/api/branches', { name: 'فرع حماة', governorate: 'حماة' })).status, 403);
  assert.equal((await api(admin, 'POST', '/api/branches', { name: 'فرع ما', governorate: 'باريس' })).code, 'INVALID');
  assert.equal((await api(admin, 'POST', '/api/branches', { name: 'فرع منبج', governorate: 'حلب' })).code, 'DUPLICATE');
  const hama = (await api(admin, 'POST', '/api/branches', { name: 'فرع حماة', governorate: 'حماة', address: 'المنطقة الصناعية' })).data.id;
  assert.equal((await api(wh, 'GET', '/api/branches')).data.branches.length, 1);                       // موظف الفرع يرى فرعه فقط
  // إضافة موظفين
  assert.equal((await api(acc, 'POST', '/api/admin/staff', { name: 'موظف جديد', phone: '0944000111', role: 'warehouse', branch_id: hama })).status, 403);
  assert.equal((await api(admin, 'POST', '/api/admin/staff', { name: 'موظف جديد', phone: '0944000111', role: 'user', branch_id: hama })).code, 'INVALID');
  assert.equal((await api(admin, 'POST', '/api/admin/staff', { name: 'موظف جديد', phone: '0900000025', role: 'warehouse', branch_id: hama })).code, 'PHONE_TAKEN');
  const whHama = (await api(admin, 'POST', '/api/admin/staff', { name: 'أمين مستودع حماة', phone: '0944000111', role: 'warehouse', branch_id: hama })).data.id;
  const mgrHama = (await api(admin, 'POST', '/api/admin/staff', { name: 'مدير فرع حماة', phone: '0944000222', role: 'admin', branch_id: hama })).data.id;
  // دخول الموظف برمز: الرد واحد لرقم غير موجود، والرمز لمرة واحدة، وخمس محاولات
  assert.deepEqual((await api(null, 'POST', '/api/staff/code', { phone: '0999999999' })).data, { sent: true });
  assert.deepEqual((await api(null, 'POST', '/api/staff/code', { phone: '0900000025' })).data, { sent: true });    // مستخدم عادي: لا رمز
  const code = (await api(null, 'POST', '/api/staff/code', { phone: '0944 000-111' })).data.demo_code;
  assert.match(code, /^\d{6}$/);
  assert.deepEqual((await api(null, 'POST', '/api/staff/code', { phone: '0944000111' })).data, { sent: true });   // خلال الدقيقة: لا رمز جديد، والرد نفسه كرقم غير موجود
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await api(null, 'POST', '/api/staff/login', { phone: '0944000111', code: wrong })).code, 'BAD_CODE');
  const r = await fetch(`${base}/api/staff/login`, { method: 'POST', body: JSON.stringify({ phone: '0944000111', code }) });
  const sHama = r.headers.get('set-cookie').split(';')[0];
  const me = (await api(sHama, 'GET', '/api/me')).data.user;
  assert.deepEqual([me.id, me.role, me.branch], [whHama, 'warehouse', 'فرع حماة']);
  assert.equal((await api(null, 'POST', '/api/staff/login', { phone: '0944000111', code })).code, 'BAD_CODE');     // لا يُستعمل مرتين
  now += 61_000;
  const c2 = (await api(null, 'POST', '/api/staff/code', { phone: '0944000222' })).data.demo_code;
  for (let i = 0; i < 5; i++) await api(null, 'POST', '/api/staff/login', { phone: '0944000222', code: c2 === '000000' ? '111111' : '000000' });
  assert.equal((await api(null, 'POST', '/api/staff/login', { phone: '0944000222', code: c2 })).code, 'LOCKED');   // أُقفل بعد خمس محاولات
  now += 61_000;
  const c3 = (await api(null, 'POST', '/api/staff/code', { phone: '0944000222' })).data.demo_code;
  now += 11 * 60_000;
  assert.equal((await api(null, 'POST', '/api/staff/login', { phone: '0944000222', code: c3 })).code, 'CODE_EXPIRED');
  const c4 = (await api(null, 'POST', '/api/staff/code', { phone: '0944000222' })).data.demo_code;
  const r2 = await fetch(`${base}/api/staff/login`, { method: 'POST', body: JSON.stringify({ phone: '0944000222', code: c4 }) });
  const sMgr = r2.headers.get('set-cookie').split(';')[0];
  // موظف فرع حماة لا يعمل على مراكز فرع حلب
  const stock = (await api(null, 'GET', '/api/feed/centers')).data[0].stock[0];
  assert.equal((await api(sHama, 'POST', '/api/feed/stock', { center_id: 1, product: stock.product, bag_kg: stock.bag_kg, price: stock.price, add_bags: 5 })).status, 403);
  const res = (await api(user, 'POST', `/api/feed/stock/${stock.id}/reserve`, { bags: 1, idem: key() })).data;
  assert.equal((await api(sHama, 'POST', `/api/feed/orders/${res.id}/picked_up`)).status, 403);
  assert.ok((await api(wh, 'POST', `/api/feed/orders/${res.id}/picked_up`)).ok);                        // موظف فرع حلب ينفّذ
  // مدير الفرع: يضيف موظفًا لفرعه فقط ودون دور مدير، ولا ينشئ فروعًا ولا ينقل
  assert.equal((await api(sMgr, 'POST', '/api/branches', { name: 'فرع درعا', governorate: 'درعا' })).status, 403);
  assert.equal((await api(sMgr, 'POST', '/api/admin/staff', { name: 'مدير آخر', phone: '0944000333', role: 'admin' })).status, 403);
  const own = (await api(sMgr, 'POST', '/api/admin/staff', { name: 'محاسب حماة', phone: '0944000444', role: 'accountant', branch_id: 1 })).data.id;
  assert.equal((await api(admin, 'GET', '/api/admin/users')).data.find((u) => u.id === own).branch, 'فرع حماة'); // فُرض فرعه
  assert.equal((await api(sMgr, 'POST', `/api/admin/users/${whHama}/branch`, { branch_id: 1 })).status, 403);
  // الإدارة العامة تنقل مركزًا وموظفًا، وجلسة المنقول تنتهي
  assert.ok((await api(admin, 'POST', '/api/feed/centers/3/branch', { branch_id: hama })).ok);
  assert.equal((await api(null, 'GET', '/api/feed/centers')).data.find((c) => c.id === 3).branch, 'فرع حماة');
  assert.ok((await api(admin, 'POST', `/api/admin/users/${whHama}/branch`, { branch_id: 1 })).ok);
  assert.equal((await api(sHama, 'GET', '/api/me')).data.user, null);
  assert.equal(mgrHama > 0, true);
});

test('التسليم من مركز التجميع: كل عرض بمركز تسليم، وموظف فرع المركز يسلّم', async () => {
  const [seller, buyer, ops, wh, admin] = await Promise.all([login(22), login(25), login(11), login(12), login(10)]);
  const L = { mode: 'fixed', title: 'شعير للتسليم', category: 'grain', quantity_milli: 3000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 200_00, duration_ms: 72 * H, location: 'المزرعة', inspection_at: 'غدًا' };
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...L, center_id: null })).code, 'INVALID');     // بلا مركز تسليم
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...L, center_id: 2 })).code, 'INVALID');        // مخزون تاجر ليس مركز تجميع
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...L, center_id: 999 })).code, 'INVALID');
  const id = (await api(seller, 'POST', '/api/auctions', { ...L, center_id: 1 })).data.id;
  await api(ops, 'POST', `/api/auctions/${id}/approve`);
  assert.equal((await api(null, 'GET', `/api/auctions/${id}`)).data.center_name, 'مركز حصاد البلد، منبج');
  const o = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1000, idem: key() })).data.order;
  await api(buyer, 'POST', `/api/orders/${o.id}/pay`);
  // موظف فرع آخر لا يسلّم من هذا المركز، وموظف فرعه يسلّم
  const hama = (await api(admin, 'POST', '/api/branches', { name: 'فرع طرطوس', governorate: 'طرطوس' })).data.id;
  await api(admin, 'POST', '/api/admin/staff', { name: 'أمين مستودع طرطوس', phone: '0944777111', role: 'warehouse', branch_id: hama });
  const code = (await api(null, 'POST', '/api/staff/code', { phone: '0944777111' })).data.demo_code;
  const r = await fetch(`${base}/api/staff/login`, { method: 'POST', body: JSON.stringify({ phone: '0944777111', code }) });
  const other = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await api(other, 'POST', `/api/orders/${o.id}/deliver`)).status, 403);
  assert.equal((await api(seller, 'POST', `/api/orders/${o.id}/deliver`)).status, 403);                       // البائع لا يسجّل التسليم
  assert.ok((await api(wh, 'POST', `/api/orders/${o.id}/deliver`)).ok);
  assert.equal((await api(buyer, 'GET', '/api/orders')).data.find((x) => x.id === o.id).status, 'delivered');
  assert.ok((await api(null, 'GET', '/api/auctions')).data.filter((a) => !a.opportunity_id).every((a) => a.center_name));  // كل عروض السوق بمركز تسليم
});

test('إيواء المواشي: يُحسب بالمدة من وصولها إلى المركز حتى تسليمها، ويحصَّل من المشتري', async () => {
  const [seller, buyer, ops, wh, acc] = await Promise.all([login(22), login(25), login(11), login(12), login(13)]);
  const D = 24 * H;
  const S = { hold_hours: 48, storage_fee_bag: 0, storage_fee_ton: 0 };
  assert.equal((await api(wh, 'POST', '/api/feed/settings', { ...S, boarding_fee_head: 50, boarding_free_hours: 6 })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/feed/settings', { ...S, boarding_fee_head: -1, boarding_free_hours: 6 })).code, 'INVALID');
  assert.ok((await api(acc, 'POST', '/api/feed/settings', { ...S, boarding_fee_head: 1_50, boarding_free_hours: 6 })).ok);   // 1.50 للرأس في اليوم، و6 ساعات إعفاء
  const id = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', category: 'livestock', title: 'خراف للإيواء', species: 'sheep', sex: 'male', quantity_milli: 10000, price_basis: 'head', currency: 'USD', start_price: 100_00, duration_ms: 14 * D, location: 'المزرعة', inspection_at: 'غدًا' })).data.id;
  await api(ops, 'POST', `/api/auctions/${id}/approve`);
  const o = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 4000, idem: key() })).data.order;
  await api(buyer, 'POST', `/api/orders/${o.id}/pay`);
  // لا تسليم قبل تسجيل الوصول، والوصول يسجله المستودع مرة واحدة
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`)).code, 'BAD_STATE');
  assert.equal((await api(seller, 'POST', `/api/orders/${o.id}/arrived`)).status, 403);
  assert.ok((await api(wh, 'POST', `/api/orders/${o.id}/arrived`)).ok);
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/arrived`)).code, 'BAD_STATE');
  const due = async () => (await api(buyer, 'GET', '/api/orders')).data.find((x) => x.id === o.id).boarding_due;
  now += 5 * H;  assert.deepEqual(await due(), { days: 0, fee: 0 });                 // داخل ساعات الإعفاء
  now += 2 * H;  assert.deepEqual(await due(), { days: 1, fee: 4 * 1_50 });          // بدأ اليوم الأول
  now += 2 * D;  assert.deepEqual(await due(), { days: 3, fee: 3 * 4 * 1_50 });      // يومان وساعة بعد الإعفاء = 3 أيام
  const rev = async () => (await api(acc, 'GET', '/api/admin/overview')).data.revenue.find((w) => w.currency === 'USD').balance;
  const r0 = await rev();
  const done = await Promise.all([1, 2].map(() => api(wh, 'POST', `/api/orders/${o.id}/deliver`)));
  assert.equal(done.filter((x) => x.ok).length, 1);
  assert.equal(await rev(), r0 + 18_00);                                               // يدخل الإيرادات مرة واحدة
  const fin = (await api(buyer, 'GET', '/api/orders')).data.find((x) => x.id === o.id);
  assert.deepEqual([fin.status, fin.boarding_days, fin.boarding_fee], ['delivered', 3, 18_00]);
  // غير المواشي بلا إيواء
  assert.equal((await api(wh, 'POST', '/api/orders/1/arrived')).code, 'BAD_STATE');
});

test('النقل: كلٌّ يدفع نقلته، والإدارة تختار أساس الأجرة (قرية، كيلومتر، نقلة) وتتحكم بالتعرفة', async () => {
  const [seller, buyer, ops, acc, wh] = await Promise.all([login(22), login(25), login(11), login(13), login(12)]);
  const tr = (await api(null, 'GET', '/api/transport')).data;
  assert.equal(tr.mode, 'village'); assert.equal(tr.villages.length, 3);
  const [v1, v2] = tr.villages.filter((v) => v.center_id === 1).map((v) => v.id);                                        // قرية السهل (3 للرأس)، قرية المربين (2 للرأس) بترتيب الاسم
  const fee = Object.fromEntries(tr.villages.map((v) => [v.id, v]));
  // التحكم للمدير والمحاسب فقط
  assert.equal((await api(ops, 'POST', '/api/transport/settings', { mode: 'km', rate_km: 100 })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/transport/settings', { mode: 'plane', rate_km: 0 })).code, 'INVALID');
  assert.equal((await api(acc, 'POST', '/api/transport/villages', { name: 'فرس صغير', center_id: 1, fee_head: 0, fee_bag: 0, fee_ton: 0, distance_km: 0, fee_trip: 0 })).code, 'DUPLICATE');
  assert.equal((await api(acc, 'POST', '/api/transport/villages', { name: 'قرية جديدة', center_id: 2, fee_head: 0, fee_bag: 0, fee_ton: 0, distance_km: 0, fee_trip: 0 })).code, 'INVALID'); // مخزن تاجر ليس مركزًا
  const far = (await api(acc, 'POST', '/api/transport/villages', { name: 'قرية بعيدة', center_id: 3, fee_head: 1_00, fee_bag: 0, fee_ton: 0, distance_km: 5, fee_trip: 0 })).data.id;
  // البائع يطلب نقل بضاعته من قريته إلى المركز
  const L = { mode: 'fixed', category: 'livestock', title: 'خراف للنقل', species: 'sheep', sex: 'male', quantity_milli: 10000, price_basis: 'head', currency: 'USD', start_price: 100_00, duration_ms: 72 * H, location: 'القرية', inspection_at: 'غدًا', center_id: 1 };
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...L, origin_village_id: far })).code, 'INVALID');   // قرية تتبع مركزًا آخر
  const id = (await api(seller, 'POST', '/api/auctions', { ...L, origin_village_id: v1 })).data.id;
  await api(ops, 'POST', `/api/auctions/${id}/approve`);
  assert.equal((await api(null, 'GET', `/api/auctions/${id}`)).data.origin_village, fee[v1].name);
  const bal = async (c) => (await api(c, 'GET', '/api/me')).data.wallets.find((w) => w.currency === 'USD').balance;
  const rev = async () => (await api(acc, 'GET', '/api/admin/overview')).data.revenue.find((w) => w.currency === 'USD').balance;
  const bps = (await api(acc, 'GET', '/api/market/commission')).data.bps;
  // أساس «القرية»: بالرأس. ٤ رؤوس
  const o = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 4000, idem: key() })).data.order;
  assert.equal(o.transport_seller, 4 * fee[v1].fee_head);
  assert.equal((await api(seller, 'POST', `/api/orders/${o.id}/delivery`, { village_id: v2 })).status, 404);      // المشتري وحده يختار
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/delivery`, { village_id: far })).code, 'INVALID');
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/delivery`, { village_id: v2 })).data.transport_buyer, 4 * fee[v2].fee_head);
  const [b0, s0, r0] = [await bal(buyer), await bal(seller), await rev()];
  await Promise.all([1, 2].map(() => api(buyer, 'POST', `/api/orders/${o.id}/pay`)));
  const com = Math.round((400_00 * bps) / 10000), ts = 4 * fee[v1].fee_head, tb = 4 * fee[v2].fee_head;
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/delivery`, { village_id: null })).code, 'BAD_STATE');  // لا تغيير بعد السداد
  settle(o.id);
  assert.deepEqual([await bal(buyer), await bal(seller), await rev()], [b0 - 400_00 - tb, s0 + 400_00 - com - ts, r0 + com + ts + tb]);
  // أساس «الكيلومتر»: المسافة × أجرة الكيلومتر للنقلة، مهما كانت الكمية
  assert.ok((await api(acc, 'POST', '/api/transport/settings', { mode: 'km', rate_km: 50 })).ok);
  const o2 = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 2000, idem: key() })).data.order;
  assert.equal(o2.transport_seller, fee[v1].distance_km * 50);
  assert.equal((await api(buyer, 'POST', `/api/orders/${o2.id}/delivery`, { village_id: v2 })).data.transport_buyer, fee[v2].distance_km * 50);
  assert.equal((await api(buyer, 'POST', `/api/orders/${o2.id}/delivery`, { village_id: null })).data.transport_buyer, 0);  // عاد إلى الاستلام من المركز
  // أساس «النقلة»: مبلغ ثابت للقرية
  assert.ok((await api(acc, 'POST', '/api/transport/settings', { mode: 'trip', rate_km: 50 })).ok);
  const o3 = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1000, idem: key() })).data.order;
  assert.equal(o3.transport_seller, fee[v1].fee_trip);
  // إيقاف النقل: لا أجرة على أوامر جديدة، والقديمة تبقى بما ثُبّت عليها
  assert.ok((await api(acc, 'POST', '/api/transport/settings', { mode: 'off', rate_km: 0 })).ok);
  const o4 = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1000, idem: key() })).data.order;
  assert.equal(o4.transport_seller, 0);
  assert.equal((await api(buyer, 'GET', '/api/orders')).data.find((x) => x.id === o3.id).transport_seller, fee[v1].fee_trip);
  // تعديل تعرفة قرية وإيقافها
  assert.ok((await api(acc, 'POST', '/api/transport/villages', { id: v2, name: fee[v2].name, center_id: 1, fee_head: 5_00, fee_bag: 0, fee_ton: 0, distance_km: 9, fee_trip: 0, active: false })).ok);
  assert.ok(!(await api(null, 'GET', '/api/transport')).data.villages.some((v) => v.id === v2));       // لا تظهر للمستخدمين
  assert.ok((await api(acc, 'GET', '/api/transport')).data.villages.some((v) => v.id === v2 && v.fee_head === 5_00));
  assert.equal(wh !== null, true);
});

test('النقل بين المحافظات: خط بتعرفته، يُنقل المبيع إلى مركز محافظة المشتري، ويسلّمه فرعها', async () => {
  const [seller, buyer, ops, acc, wh, admin] = await Promise.all([login(22), login(25), login(11), login(13), login(12), login(10)]);
  const tr = (await api(null, 'GET', '/api/transport')).data;
  const homs = tr.centers.find((c) => c.governorate === 'حمص'), route = tr.routes[0], vHoms = tr.villages.find((v) => v.center_id === homs.id), vAleppo = tr.villages.find((v) => v.center_id === 1);
  assert.deepEqual([route.from_gov, route.to_gov], ['حلب', 'حمص']); assert.equal(tr.governorates.length, 14);
  // الخطوط للمدير والمحاسب، والخط واحد في الاتجاهين
  await api(acc, 'POST', '/api/transport/settings', { mode: 'village', rate_km: 0 });   // الاختبار السابق أوقف النقل
  const R = { fee_head: 1_00, fee_bag: 0, fee_ton: 0, distance_km: 100, fee_trip: 0 };
  assert.equal((await api(ops, 'POST', '/api/transport/routes', { from_gov: 'حلب', to_gov: 'حماة', ...R })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/transport/routes', { from_gov: 'حلب', to_gov: 'حلب', ...R })).code, 'INVALID');
  assert.equal((await api(acc, 'POST', '/api/transport/routes', { from_gov: 'حمص', to_gov: 'حلب', ...R })).code, 'DUPLICATE');
  // عرض في حلب، والمشتري يطلب نقله إلى مركز حمص ثم توصيله إلى قرية هناك
  const id = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', category: 'livestock', title: 'خراف إلى حمص', species: 'sheep', sex: 'male', quantity_milli: 10000, price_basis: 'head', currency: 'USD', start_price: 100_00, duration_ms: 72 * H, location: 'القرية', inspection_at: 'غدًا', center_id: 1 })).data.id;
  await api(ops, 'POST', `/api/auctions/${id}/approve`);
  const o = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 5000, idem: key() })).data.order;
  const hama = (await api(admin, 'POST', '/api/branches', { name: 'فرع حماة الجديد', governorate: 'حماة' })).data.id;
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/delivery`, { center_id: 3 })).code, 'INVALID');                    // لا خط نقل إلى محافظة ذلك المركز
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/delivery`, { center_id: homs.id, village_id: vAleppo.id })).code, 'INVALID'); // قرية لا تتبع مركز الوصول
  assert.ok((await api(acc, 'POST', '/api/transport/routes', { from_gov: 'حلب', to_gov: 'حماة', ...R })).ok);
  const d1 = (await api(buyer, 'POST', `/api/orders/${o.id}/delivery`, { center_id: homs.id })).data;
  assert.deepEqual([d1.dest_center_id, d1.transport_route, d1.transport_buyer], [homs.id, 5 * route.fee_head, 5 * route.fee_head]);
  const d2 = (await api(buyer, 'POST', `/api/orders/${o.id}/delivery`, { center_id: homs.id, village_id: vHoms.id })).data;
  assert.equal(d2.transport_buyer, 5 * route.fee_head + 5 * vHoms.fee_head);                                                  // الخط + التوصيل داخل المحافظة
  const bal = async (c) => (await api(c, 'GET', '/api/me')).data.wallets.find((w) => w.currency === 'USD').balance;
  const b0 = await bal(buyer);
  await api(buyer, 'POST', `/api/orders/${o.id}/pay`);
  assert.equal(await bal(buyer), b0 - 500_00 - d2.transport_buyer);
  // التسليم يسجله فرع حمص لا فرع حلب
  await api(wh, 'POST', `/api/orders/${o.id}/arrived`);
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`)).status, 403);
  const homsBranch = (await api(admin, 'GET', '/api/branches')).data.branches.find((b) => b.governorate === 'حمص').id;
  await api(admin, 'POST', '/api/admin/staff', { name: 'أمين مستودع حمص', phone: '0944888111', role: 'warehouse', branch_id: homsBranch });
  const code = (await api(null, 'POST', '/api/staff/code', { phone: '0944888111' })).data.demo_code;
  const r = await fetch(`${base}/api/staff/login`, { method: 'POST', body: JSON.stringify({ phone: '0944888111', code }) });
  assert.ok((await api(r.headers.get('set-cookie').split(';')[0], 'POST', `/api/orders/${o.id}/deliver`)).ok);
  // بالكيلومتر: مسافة الخط × أجرة الكيلومتر
  await api(acc, 'POST', '/api/transport/settings', { mode: 'km', rate_km: 20 });
  const o2 = (await api(buyer, 'POST', `/api/auctions/${id}/buy`, { quantity_milli: 1000, idem: key() })).data.order;
  assert.equal((await api(buyer, 'POST', `/api/orders/${o2.id}/delivery`, { center_id: homs.id })).data.transport_route, route.distance_km * 20);
  assert.equal((await api(buyer, 'POST', `/api/orders/${o2.id}/delivery`, {})).data.transport_buyer, 0);                         // عاد إلى الاستلام من مركز العرض
  await api(acc, 'POST', '/api/transport/settings', { mode: 'village', rate_km: 0 });
  assert.equal(hama > 0, true);
});

test('ساعات مركز التجميع: 24 ساعة افتراضيًا، والإدارة تتحكم بها من لوحتها', async () => {
  const [ops, user, acc] = await Promise.all([login(11), login(25), login(13)]);
  const main = async () => (await api(null, 'GET', '/api/feed/centers')).data.find((c) => c.id === 1);
  assert.equal((await main()).open_24h, 1); assert.match((await main()).hours, /24 ساعة/);
  assert.equal((await api(user, 'POST', '/api/feed/centers/1/hours', { open_24h: true })).status, 403);
  assert.equal((await api(acc, 'POST', '/api/feed/centers/1/hours', { open_24h: true })).status, 403);            // للمدير ومسؤول التشغيل
  assert.equal((await api(ops, 'POST', '/api/feed/centers/1/hours', { open_24h: false, open_from: '7', open_to: '17:00' })).code, 'INVALID');
  assert.equal((await api(ops, 'POST', '/api/feed/centers/2/hours', { open_24h: true })).status, 404);            // مخزن تاجر ليس مركز تجميع
  assert.ok((await api(ops, 'POST', '/api/feed/centers/1/hours', { open_24h: false, open_from: '06:00', open_to: '22:00' })).ok);
  assert.equal((await main()).hours, 'يستلم ويسلّم يوميًا من 06:00 إلى 22:00');
  assert.ok((await api(ops, 'POST', '/api/feed/centers/1/hours', { open_24h: true })).ok);
  assert.match((await main()).hours, /24 ساعة/);
});

test('طلبات الشراء: يطلب الجزار، يصل الطلب إلى المسجلين من أصحاب الصنف، ويقبل عرضًا فيُنشأ أمر', async () => {
  const [butcher, sheepTrader, breeder, grain, buyer, acc] = await Promise.all([login(24), login(22), login(27), login(21), login(25), login(13)]);
  const R = { category: 'livestock', species: 'sheep', product: 'خراف عواس للذبح', quantity_milli: 6000, unit: 'head', center_id: 1, max_price: 170_00, days: 3 };
  const unread = async (c) => (await api(c, 'GET', '/api/notifications')).data.unread;
  const [n22, n27, n21] = [await unread(sheepTrader), await unread(breeder), await unread(grain)];
  // التحقق من الطلب
  assert.equal((await api(null, 'POST', '/api/requests', R)).status, 401);
  assert.equal((await api(butcher, 'POST', '/api/requests', { ...R, unit: 'ton' })).code, 'INVALID');
  assert.equal((await api(butcher, 'POST', '/api/requests', { ...R, species: null })).code, 'INVALID');
  assert.equal((await api(butcher, 'POST', '/api/requests', { ...R, center_id: 2 })).code, 'INVALID');
  const made = (await api(butcher, 'POST', '/api/requests', R)).data;
  assert.ok(made.notified >= 2);                                                        // كل تجار الأغنام والمربّين المسجلين
  assert.deepEqual([await unread(sheepTrader), await unread(breeder), await unread(grain)], [n22 + 1, n27 + 1, n21]);  // تاجر الحبوب لا يصله
  assert.ok((await api(null, 'GET', '/api/requests')).data.some((r) => r.id === made.id)); // اللوحة علنية
  // العروض: صاحب الطلب لا يعرض، وتاجر الحبوب لا يعرض مواشي، والسعر لا يتجاوز الحد
  assert.equal((await api(butcher, 'POST', `/api/requests/${made.id}/offer`, { price: 150_00 })).status, 403);
  assert.equal((await api(grain, 'POST', `/api/requests/${made.id}/offer`, { price: 150_00 })).status, 403);
  assert.equal((await api(sheepTrader, 'POST', `/api/requests/${made.id}/offer`, { price: 180_00 })).code, 'TOO_HIGH');
  assert.ok((await api(sheepTrader, 'POST', `/api/requests/${made.id}/offer`, { price: 165_00 })).ok);
  assert.ok((await api(breeder, 'POST', `/api/requests/${made.id}/offer`, { price: 158_00, note: 'جاهزة غدًا' })).ok);
  assert.ok((await api(sheepTrader, 'POST', `/api/requests/${made.id}/offer`, { price: 162_00 })).ok);  // يعدّل عرضه ولا يكرره
  // البائع يرى عرضه فقط، وصاحب الطلب يرى الكل مرتبة بالسعر
  assert.deepEqual((await api(sheepTrader, 'GET', `/api/requests/${made.id}`)).data.offers.map((o) => o.price), [162_00]);
  assert.equal((await api(buyer, 'GET', `/api/requests/${made.id}`)).data.offers.length, 0);
  const seen = (await api(butcher, 'GET', `/api/requests/${made.id}`)).data;
  assert.deepEqual(seen.offers.map((o) => o.price), [158_00, 162_00]); assert.equal(seen.offers_count, 2);
  // القبول: لصاحب الطلب فقط، مرة واحدة، وينشئ أمرًا بنسبة المنصة والتسليم من المركز
  assert.equal((await api(buyer, 'POST', `/api/requests/${made.id}/accept`, { offer_id: seen.offers[0].id })).status, 403);
  const acc$ = await Promise.all([seen.offers[0].id, seen.offers[1].id].map((oid) => api(butcher, 'POST', `/api/requests/${made.id}/accept`, { offer_id: oid })));
  assert.equal(acc$.filter((x) => x.ok).length, 1);                                      // طلبان متزامنان: قبول واحد
  const win = acc$.find((x) => x.ok).data, winner = acc$[0].ok ? breeder : sheepTrader, price = acc$[0].ok ? 158_00 : 162_00;
  assert.equal(win.total, 6 * price);
  const order = (await api(butcher, 'GET', '/api/orders')).data.find((o) => o.id === win.order_id);
  const bps = (await api(acc, 'GET', '/api/market/commission')).data.bps;
  assert.deepEqual([order.status, order.total, order.commission_bps, order.center_id], ['awaiting_payment', 6 * price, bps, 1]);
  assert.equal((await api(null, 'GET', `/api/requests/${made.id}`)).data.status, 'fulfilled');
  assert.ok(!(await api(null, 'GET', '/api/requests')).data.some((r) => r.id === made.id));
  assert.equal((await api(sheepTrader, 'POST', `/api/requests/${made.id}/offer`, { price: 150_00 })).code, 'BAD_STATE');
  const bal = async (c) => (await api(c, 'GET', '/api/me')).data.wallets.find((w) => w.currency === 'USD').balance;
  const s0 = await bal(winner);
  await api(butcher, 'POST', `/api/orders/${win.order_id}/pay`);
  settle(win.order_id);
  assert.equal(await bal(winner), s0 + 6 * price - Math.round((6 * price * bps) / 10000));
  // الإشعارات تُقرأ
  assert.ok((await unread(butcher)) >= 2); await api(butcher, 'POST', '/api/notifications/read'); assert.equal(await unread(butcher), 0);
  // الإلغاء وانتهاء المدة
  const r2 = (await api(butcher, 'POST', '/api/requests', { category: 'feed', product: 'علف تسمين', quantity_milli: 20000, unit: 'bag', bag_kg: 50, center_id: 1, days: 1 })).data.id;
  assert.equal((await api(buyer, 'POST', `/api/requests/${r2}/cancel`)).status, 403);
  assert.ok((await api(butcher, 'POST', `/api/requests/${r2}/cancel`)).ok);
  const r3 = (await api(butcher, 'POST', '/api/requests', { category: 'meat', product: 'ذبائح خراف', quantity_milli: 9000, unit: 'carcass', center_id: 1, days: 1 })).data.id;
  now += 25 * H;
  assert.equal((await api(butcher, 'GET', `/api/requests/${r3}`)).data.status, 'expired');
});

test('طلبات الشراء: تقسيم الكمية على أكثر من بائع، الطلب الأسبوعي، والرسائل خارج التطبيق', async () => {
  const [butcher, t1, t2, grain, ops, acc] = await Promise.all([login(24), login(22), login(27), login(21), login(11), login(13)]);
  const out0 = (await api(acc, 'GET', '/api/admin/outbox')).data.queued;
  const opsN0 = (await api(ops, 'GET', '/api/notifications')).data.unread;
  const R = { category: 'livestock', species: 'sheep', product: 'خراف أسبوعية', quantity_milli: 10000, unit: 'head', center_id: 1, days: 3 };
  assert.equal((await api(butcher, 'POST', '/api/requests', { ...R, days: 14, repeat_weekly: true })).code, 'INVALID');   // الأسبوعي مدته أسبوع أو أقل
  const made = (await api(butcher, 'POST', '/api/requests', { ...R, repeat_weekly: true })).data;
  // الرسائل خارج التطبيق تُسجَّل في صندوق الصادر لمن وافق، وموظف التشغيل يصله الطلب
  assert.equal((await api(acc, 'GET', '/api/admin/outbox')).data.queued, out0 + made.notified);
  assert.equal((await api(ops, 'GET', '/api/notifications')).data.unread, opsN0 + 1);
  assert.equal((await api(butcher, 'GET', '/api/admin/outbox')).status, 403);
  await api(t1, 'POST', '/api/notifications/sms', { on: false });
  assert.equal((await api(t1, 'GET', '/api/me')).data.user.notify_sms, false);
  // بائعان يعرضان جزءًا من الكمية
  assert.equal((await api(t1, 'POST', `/api/requests/${made.id}/offer`, { price: 150_00, quantity_milli: 12000 })).code, 'INVALID');
  assert.equal((await api(t1, 'POST', `/api/requests/${made.id}/offer`, { price: 150_00, quantity_milli: 2500 })).code, 'INVALID');   // لا نصف رأس
  assert.ok((await api(t1, 'POST', `/api/requests/${made.id}/offer`, { price: 150_00, quantity_milli: 6000 })).ok);
  assert.ok((await api(t2, 'POST', `/api/requests/${made.id}/offer`, { price: 155_00, quantity_milli: 6000 })).ok);
  const q0 = (await api(acc, 'GET', '/api/admin/outbox')).data.queued;
  const offers = (await api(butcher, 'GET', `/api/requests/${made.id}`)).data.offers;
  const a1 = (await api(butcher, 'POST', `/api/requests/${made.id}/accept`, { offer_id: offers[0].id })).data;
  assert.deepEqual([a1.total, a1.remaining_milli], [6 * 150_00, 4000]);
  assert.equal((await api(acc, 'GET', '/api/admin/outbox')).data.queued, q0);                                    // t1 أوقف الرسائل النصية: لا رسالة له
  assert.equal((await api(null, 'GET', `/api/requests/${made.id}`)).data.status, 'open');                        // بقي ٤ رؤوس
  assert.equal((await api(butcher, 'POST', `/api/requests/${made.id}/accept`, { offer_id: offers[1].id })).code, 'EXCEEDS'); // ٦ أكبر من المتبقي
  assert.equal((await api(t1, 'POST', `/api/requests/${made.id}/offer`, { price: 140_00, quantity_milli: 4000 })).code, 'BAD_STATE'); // عرضه قُبل
  assert.ok((await api(t2, 'POST', `/api/requests/${made.id}/offer`, { price: 155_00, quantity_milli: 4000 })).ok);
  const a2 = (await api(butcher, 'POST', `/api/requests/${made.id}/accept`, { offer_id: offers[1].id })).data;
  assert.deepEqual([a2.total, a2.remaining_milli], [4 * 155_00, 0]);
  const fin = (await api(butcher, 'GET', `/api/requests/${made.id}`)).data;
  assert.deepEqual([fin.status, fin.filled_milli, fin.offers.filter((o) => o.status === 'accepted').length], ['fulfilled', 10000, 2]);
  assert.equal((await api(butcher, 'GET', '/api/orders')).data.filter((o) => [a1.order_id, a2.order_id].includes(o.id)).length, 2);  // أمران، لكل بائع أمره
  // بعد أسبوع يُنشر الطلب من جديد تلقائيًا، ويبقى أسبوعيًا حتى يوقفه صاحبه
  // الجلسة تنتهي بعد 7 أيام، فيُعاد الدخول بعد كل قفزة أسبوع
  let me = butcher;
  const mine = async () => (await api(me, 'GET', '/api/requests?mine=1')).data.filter((r) => r.product === 'خراف أسبوعية');
  assert.equal((await mine()).length, 1);
  now += 7 * 24 * H + 60_000;
  assert.equal((await api(butcher, 'GET', '/api/requests?mine=1')).status, 401);                               // الجلسة القديمة انتهت
  me = await login(24);
  let list = await mine();
  assert.equal(list.length, 2); assert.deepEqual([list[0].status, list[0].repeat_weekly, list[1].repeat_weekly], ['open', 1, 0]);
  assert.equal((await api(await login(21), 'POST', `/api/requests/${list[0].id}/stop-repeat`)).status, 403);
  assert.ok((await api(me, 'POST', `/api/requests/${list[0].id}/stop-repeat`)).ok);
  now += 7 * 24 * H + 60_000;
  me = await login(24);
  assert.equal((await mine()).length, 2);                                                                        // توقف التكرار
});

test('سعر الصرف: تحدده الإدارة، يُسجَّل كل تغيير، ويمكن إخفاؤه عن المستخدمين', async () => {
  const [acc, ops, user] = await Promise.all([login(13), login(11), login(25)]);
  assert.equal((await api(null, 'GET', '/api/fx')).data.rate, 13_200_00);                              // سعر تجريبي من بذور وضع التجربة؛ الوضع الحقيقي لا يُبذَر فيبدأ بلا سعر
  assert.equal((await api(user, 'POST', '/api/fx', { rate: 100_00 })).status, 403);
  assert.equal((await api(ops, 'POST', '/api/fx', { rate: 100_00 })).status, 403);                     // التشغيل لا يغيّر السعر
  assert.equal((await api(acc, 'POST', '/api/fx', { rate: 0 })).code, 'INVALID');
  assert.equal((await api(acc, 'POST', '/api/fx', { rate: 12.5 })).code, 'INVALID');
  assert.equal((await api(acc, 'POST', '/api/fx', { rate: 100_00 })).data.rate, 100_00);
  assert.equal((await api(null, 'GET', '/api/fx')).data.rate, 100_00);
  now += 60_000;
  assert.ok((await api(acc, 'POST', '/api/fx', { rate: 100_00 })).ok);                                 // السعر نفسه لا يضيف سطرًا
  assert.ok((await api(acc, 'POST', '/api/fx', { rate: 120_50, visible: false })).ok);
  assert.deepEqual((await api(user, 'GET', '/api/fx')).data, { rate: null, at: null, visible: false }); // مخفي عن المستخدم
  assert.equal((await api(ops, 'GET', '/api/fx')).data.rate, 120_50);                                  // والموظف يراه
  const h = (await api(ops, 'GET', '/api/admin/fx')).data;
  assert.deepEqual(h.map((x) => x.rate), [120_50, 100_00, 13_200_00]);
  assert.equal((await api(user, 'GET', '/api/admin/fx')).status, 403);
  assert.ok((await api(acc, 'POST', '/api/fx', { rate: 120_50, visible: true })).ok);
  assert.equal((await api(user, 'GET', '/api/fx')).data.rate, 120_50);
});

test('حذف الحساب: يُمنع مع التزام مفتوح، ويمحو البيانات الشخصية ويلغي الطلبات المفتوحة', async () => {
  const reg = async (body) => { const r = await fetch(`${base}/api/register`, { method: 'POST', body: JSON.stringify(body) }); return { cookie: r.headers.get('set-cookie')?.split(';')[0], ...(await r.json()) }; };
  const [admin, holder, wh] = await Promise.all([login(10), login(23), login(12)]);
  assert.equal((await api(null, 'POST', '/api/account/delete', { confirm: 'احذف' })).status, 401);
  assert.equal((await api(wh, 'POST', '/api/account/delete', { confirm: 'احذف' })).status, 409);               // الموظف لا يحذف نفسه
  const hb = (await api(holder, 'GET', '/api/account/delete-check')).data.blockers;
  assert.ok(hb.length >= 1);                                                                                    // له حصص ورصيد
  assert.equal((await api(holder, 'POST', '/api/account/delete', { confirm: 'احذف' })).code, 'HAS_OPEN');
  const u = await reg({ name: 'راحل قريبًا', phone: '0944111222', account_type: 'butcher' });
  assert.deepEqual((await api(u.cookie, 'GET', '/api/account/delete-check')).data.blockers, []);
  const rq = (await api(u.cookie, 'POST', '/api/requests', { category: 'livestock', species: 'sheep', product: 'خراف', quantity_milli: 3000, unit: 'head', center_id: 1, days: 3, repeat_weekly: true })).data;
  assert.equal((await api(u.cookie, 'POST', '/api/account/delete', { confirm: 'نعم' })).code, 'INVALID');
  assert.ok((await api(u.cookie, 'POST', '/api/account/delete', { confirm: 'احذف' })).data.deleted);
  assert.equal((await api(u.cookie, 'GET', '/api/me')).data.user, null);                                        // خرج من كل الجلسات
  assert.equal((await api(null, 'POST', '/api/login-phone', { phone: '0944111222' })).status, 404);             // الرقم لم يعد مسجلًا
  assert.equal((await api(null, 'POST', '/api/login', { user_id: u.data.id })).status, 404);
  const gone = (await api(admin, 'GET', `/api/requests/${rq.id}`)).data;
  assert.deepEqual([gone.status, gone.repeat_weekly], ['cancelled', 0]);
  assert.ok(!(await api(null, 'GET', '/api/demo-users')).data.some((x) => x.id === u.data.id));
  const again = await reg({ name: 'عائد', phone: '0944111222', account_type: 'buyer' });                        // الرقم يصلح لحساب جديد
  assert.ok(again.ok);
});

test('المزايدون: من زايد يظهر للإدارة باسمه ورقمه، ولا يراه غير المدير والتشغيل', async () => {
  const [admin, ops, wh, acc, seller] = await Promise.all([login(10), login(11), login(12), login(13), login(21)]);
  const mk = async (name, phone, type) => { const r = await fetch(`${base}/api/register`, { method: 'POST', body: JSON.stringify({ name, phone, account_type: type }) }); return r.headers.get('set-cookie').split(';')[0]; };
  const [b1, b2] = [await mk('مزايد أول', '0955000111', 'butcher'), await mk('مزايد ثانٍ', '0955000222', 'breeder')];   // أي نوع حساب يزايد
  const res = await api(seller, 'POST', '/api/auctions', { mode: 'auction', title: 'شعير للمزايدين', category: 'grain', quantity_milli: 5000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 200_00, min_increment: 1_00, duration_ms: 24 * H, location: 'منبج' });
  assert.ok(res.ok, JSON.stringify(res)); const made = res.data;
  await api(ops, 'POST', `/api/auctions/${made.id}/approve`);                                                    // إن احتاج اعتمادًا
  assert.ok((await api(b1, 'POST', `/api/auctions/${made.id}/bid`, { amount: 207_50, idem: key() })).ok);       // سعر من عنده فوق الحد الأدنى
  assert.ok((await api(b2, 'POST', `/api/auctions/${made.id}/bid`, { amount: 215_00, idem: key() })).ok);
  assert.ok((await api(b1, 'POST', `/api/auctions/${made.id}/bid`, { amount: 220_00, idem: key() })).ok);
  for (const c of [wh, acc, b1, null]) assert.ok([401, 403].includes((await api(c, 'GET', '/api/admin/bidders')).status));
  const rows = (await api(ops, 'GET', '/api/admin/bidders')).data.filter((r) => r.auction_id === made.id);
  assert.deepEqual(rows.map((r) => [r.name, r.phone, r.bids, r.top, r.leading]), [['مزايد أول', '0955000111', 2, 220_00, 1], ['مزايد ثانٍ', '0955000222', 1, 215_00, 0]]);
  assert.ok((await api(admin, 'GET', '/api/admin/bidders')).ok);
});

test('صور وفيديو العرض: يرفعها البائع أو الإدارة، تُفحص نوعًا وحجمًا وعددًا، ويراها الزائر', async () => {
  const [seller, other, ops, admin] = await Promise.all([login(21), login(25), login(11), login(10)]);
  const made = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'شعير مصوَّر', category: 'grain', quantity_milli: 5000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 200_00, duration_ms: 72 * H })).data;
  await api(ops, 'POST', `/api/auctions/${made.id}/approve`);
  assert.equal((await api(null, 'GET', '/api/media/settings')).data.review, true);                  // المراجعة مفعّلة افتراضيًا
  assert.equal((await api(ops, 'POST', '/api/media/review', { on: false })).status, 403);          // يغيّرها المدير فقط
  assert.ok((await api(admin, 'POST', '/api/media/review', { on: false })).ok);
  const up = async (cookie, type, bytes) => { const r = await fetch(`${base}/api/auctions/${made.id}/media`, { method: 'POST', headers: { ...(cookie ? { cookie } : {}), 'Content-Type': type }, body: bytes }); return { status: r.status, ...(await r.json()) }; };
  const pad = (head, n = 64) => Buffer.concat([Buffer.from(head, 'latin1'), Buffer.alloc(n, 7)]);
  // فيديو MP4 صغير: ftyp ثم بيانات ثم moov/mvhd في آخره بالمدة المطلوبة، كما تكتبه الهواتف
  const mp4 = (seconds) => { const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };
    return Buffer.concat([box('ftyp', Buffer.from('isom\x00\x00\x02\x00isomiso2', 'latin1')), box('mdat', Buffer.alloc(5000, 7)), box('moov', box('mvhd', u32(0), u32(0), u32(0), u32(1000), u32(Math.round(seconds * 1000))))]); };
  const PNG = pad('\x89PNG\r\n\x1a\n'), MP4 = mp4(20);
  assert.equal((await up(null, 'image/png', PNG)).status, 401);
  assert.equal((await up(other, 'image/png', PNG)).status, 403);                                   // ليس صاحب العرض
  assert.equal((await up(seller, 'application/pdf', PNG)).code, 'INVALID');                         // نوع غير مقبول
  assert.equal((await up(seller, 'image/png', pad('<html><script>'))).code, 'INVALID');             // يدّعي أنه صورة وليس صورة
  assert.equal((await up(seller, 'image/jpeg', Buffer.alloc(8 * 1024 * 1024 + 10, 0xff))).status, 413); // أكبر من الحد
  const img = (await up(seller, 'image/png', PNG)).data, vid = (await up(ops, 'video/mp4', MP4)).data;  // البائع يرفع، والإدارة ترفع
  assert.deepEqual([img.kind, vid.kind, vid.size], ['image', 'video', MP4.length]);
  const list = (await api(null, 'GET', `/api/auctions/${made.id}/media`)).data;                     // الزائر يراها
  assert.deepEqual(list.map((m) => m.kind), ['image', 'video']);
  const f = await fetch(base + list[1].url);
  assert.deepEqual([f.status, f.headers.get('content-type'), f.headers.get('x-content-type-options')], [200, 'video/mp4', 'nosniff']);
  assert.equal(Buffer.from(await f.arrayBuffer()).equals(MP4), true);
  const part = await fetch(base + list[1].url, { headers: { range: 'bytes=4-7' } });                // مقطع من الفيديو
  assert.deepEqual([part.status, part.headers.get('content-range'), await part.text()], [206, `bytes 4-7/${MP4.length}`, 'ftyp']);
  assert.equal((await fetch(`${base}/media/../server/db.js`)).status, 404);
  // مدة الفيديو: الافتراضي 60 ثانية، والإدارة تغيّره من لوحتها
  assert.equal((await api(null, 'GET', '/api/media/settings')).data.video_max_s, 60);
  assert.equal((await up(seller, 'video/mp4', mp4(61))).code, 'TOO_LONG');
  assert.equal((await up(seller, 'video/mp4', pad('\x00\x00\x00\x18ftypisom', 5000))).code, 'INVALID');   // لا مدة تُقرأ
  assert.equal((await api(seller, 'POST', '/api/media/settings', { video_max_s: 30 })).status, 403);
  assert.equal((await api(ops, 'POST', '/api/media/settings', { video_max_s: 30 })).status, 403);           // المدير فقط
  assert.equal((await api(admin, 'POST', '/api/media/settings', { video_max_s: 2 })).code, 'INVALID');
  assert.ok((await api(admin, 'POST', '/api/media/settings', { video_max_s: 15 })).ok);
  assert.equal((await up(seller, 'video/mp4', MP4)).code, 'TOO_LONG');                              // 20 ثانية والحد صار 15
  assert.ok((await api(admin, 'POST', '/api/media/settings', { video_max_s: 60 })).ok);
  assert.ok((await up(seller, 'video/mp4', MP4)).ok);
  assert.equal((await up(seller, 'video/mp4', MP4)).code, 'LIMIT');                                 // فيديوهان على الأكثر
  for (let i = 0; i < 7; i++) assert.ok((await up(seller, 'image/png', PNG)).ok);
  assert.equal((await up(seller, 'image/png', PNG)).code, 'LIMIT');                                 // ثماني صور على الأكثر
  assert.equal((await api(other, 'POST', `/api/media/${img.id}/delete`)).status, 403);
  assert.ok((await api(seller, 'POST', `/api/media/${img.id}/delete`)).ok);
  assert.equal((await fetch(base + list[0].url)).status, 404);                                      // حُذف الملف نفسه
  assert.equal((await api(null, 'GET', `/api/auctions/${made.id}/media`)).data.length, 9);
  // المراجعة قبل الظهور: ما يرفعه البائع ينتظر، وما ترفعه الإدارة يظهر
  assert.ok((await api(admin, 'POST', '/api/media/review', { on: true })).ok);
  const made2 = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'شعير للمراجعة', category: 'grain', quantity_milli: 5000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 200_00, duration_ms: 72 * H })).data;
  await api(ops, 'POST', `/api/auctions/${made2.id}/approve`);
  const up2 = async (cookie, bytes) => { const r = await fetch(`${base}/api/auctions/${made2.id}/media`, { method: 'POST', headers: { cookie, 'Content-Type': 'image/png' }, body: bytes }); return (await r.json()).data; };
  const p1 = await up2(seller, PNG), p2 = await up2(ops, PNG);
  assert.deepEqual([p1.status, p2.status], ['pending', 'approved']);
  const seen = async (c) => (await api(c, 'GET', `/api/auctions/${made2.id}/media`)).data.map((m) => m.id);
  assert.deepEqual([await seen(null), await seen(other), await seen(seller), await seen(ops)], [[p2.id], [p2.id], [p1.id, p2.id], [p1.id, p2.id]]);
  const url1 = `${base}/media/${p1.file}`;
  assert.equal((await fetch(url1)).status, 404);                                                    // الرابط المباشر لا يكشف غير المعتمد
  assert.equal((await fetch(url1, { headers: { cookie: other } })).status, 404);
  assert.equal((await fetch(url1, { headers: { cookie: seller } })).status, 200);
  assert.deepEqual((await api(ops, 'GET', '/api/admin/media')).data.map((m) => m.id), [p1.id]);
  assert.equal((await api(seller, 'POST', `/api/media/${p1.id}/approve`)).status, 403);
  assert.ok((await api(ops, 'POST', `/api/media/${p1.id}/approve`)).ok);
  assert.deepEqual(await seen(null), [p1.id, p2.id]);
  assert.equal((await fetch(url1)).status, 200);
});

test('تقييم البائع: من المشتري بعد التسليم، مرة واحدة لكل أمر، ويظهر متوسطه على العرض', async () => {
  const [seller, buyer, other, ops, wh] = await Promise.all([login(21), login(25), login(24), login(11), login(12)]);
  const made = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'شعير للتقييم', category: 'grain', quantity_milli: 4000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 100_00, duration_ms: 72 * H })).data;
  await api(ops, 'POST', `/api/auctions/${made.id}/approve`);
  const before = (await api(null, 'GET', `/api/auctions/${made.id}`)).data.seller_rating;
  const buy = await api(buyer, 'POST', `/api/auctions/${made.id}/buy`, { quantity_milli: 1000, idem: key() }); assert.ok(buy.ok, JSON.stringify(buy));
  const oid = (await api(buyer, 'GET', `/api/auctions/${made.id}`)).data.order.id;
  assert.equal((await api(buyer, 'POST', `/api/orders/${oid}/rate`, { stars: 5 })).code, 'BAD_STATE');             // لا تقييم قبل الاستلام
  assert.ok((await api(buyer, 'POST', `/api/orders/${oid}/pay`, { idem: key() })).ok);
  const del = await api(wh, 'POST', `/api/orders/${oid}/deliver`); assert.ok(del.ok, JSON.stringify(del));
  assert.equal((await api(other, 'POST', `/api/orders/${oid}/rate`, { stars: 1 })).status, 403);                    // غير المشتري
  assert.equal((await api(seller, 'POST', `/api/orders/${oid}/rate`, { stars: 5 })).status, 403);                   // البائع لا يقيّم نفسه
  assert.equal((await api(buyer, 'POST', `/api/orders/${oid}/rate`, { stars: 6 })).code, 'INVALID');
  const r = (await api(buyer, 'POST', `/api/orders/${oid}/rate`, { stars: 4, comment: 'بضاعة مطابقة للوصف' })).data;
  assert.equal(r.count, before.count + 1);
  assert.equal((await api(buyer, 'POST', `/api/orders/${oid}/rate`, { stars: 1 })).code, 'DUPLICATE');
  const after = (await api(null, 'GET', `/api/auctions/${made.id}`)).data.seller_rating;
  assert.equal(after.count, before.count + 1);
  assert.ok(after.avg >= 1 && after.avg <= 5);
  const rev = (await api(null, 'GET', `/api/sellers/${(await api(null, 'GET', `/api/auctions/${made.id}`)).data.seller_id}/reviews`)).data;
  assert.equal(rev.reviews[0].comment, 'بضاعة مطابقة للوصف');
  assert.equal(rev.reviews[0].buyer_id, undefined);                                                                 // التعليق بلا اسم صاحبه
});

test('البيع المستعجل: يُبلَّغ أقرب الجزارين في المنطقة عند الاعتماد، ويظهر أول السوق', async () => {
  const mk = async (name, phone, type) => { const r = await fetch(`${base}/api/register`, { method: 'POST', body: JSON.stringify({ name, phone, account_type: type }) }); return r.headers.get('set-cookie').split(';')[0]; };
  const [ops, wh] = await Promise.all([login(11), login(12)]);
  const made0 = await api(await login(13), 'POST', '/api/transport/villages', { name: 'قرية مجاورة للاختبار', center_id: 1, fee_head: 0, fee_bag: 0, fee_ton: 0, distance_km: 5, fee_trip: 0 });
  assert.ok(made0.ok, JSON.stringify(made0));
  const tr = (await api(null, 'GET', '/api/transport')).data, cid = 1, [v1, v2] = tr.villages.filter((v) => v.center_id === cid);
  assert.ok(v1 && v2);
  const gov = tr.centers.find((c) => c.id === cid).governorate, far = tr.governorates.find((g) => g !== gov);
  const [seller, bSame, bCenter, bGov, bFar, buyer] = [await mk('مربٍّ مستعجل', '0966000001', 'breeder'), await mk('جزار القرية', '0966000002', 'butcher'), await mk('جزار المركز', '0966000003', 'butcher'),
    await mk('جزار المحافظة', '0966000004', 'butcher'), await mk('جزار بعيد', '0966000005', 'butcher'), await mk('مشترٍ عادي', '0966000006', 'buyer')];
  assert.equal((await api(null, 'POST', '/api/me/location', { governorate: 'حلب' })).status, 401);
  assert.equal((await api(bGov, 'POST', '/api/me/location', { governorate: 'المريخ' })).code, 'INVALID');
  assert.equal((await api(seller, 'POST', '/api/me/location', { village_id: v1.id })).data.governorate, gov);     // المحافظة تُستنتج من القرية
  assert.ok((await api(bSame, 'POST', '/api/me/location', { village_id: v1.id })).ok);
  assert.ok((await api(bCenter, 'POST', '/api/me/location', { village_id: v2.id })).ok);
  assert.ok((await api(bGov, 'POST', '/api/me/location', { governorate: gov })).ok);
  assert.ok((await api(bFar, 'POST', '/api/me/location', { governorate: far })).ok);
  const L = { mode: 'fixed', category: 'livestock', species: 'sheep', sex: 'male', title: 'خراف للبيع المستعجل', quantity_milli: 5000, unit: 'رأس', price_basis: 'head', currency: 'USD', start_price: 150_00, duration_ms: 72 * H, location: v1.name, inspection_at: 'اليوم', urgent: true, center_id: cid };
  const made = await api(seller, 'POST', '/api/auctions', L); assert.ok(made.ok, JSON.stringify(made));
  const id = made.data.id, unread = async (c) => (await api(c, 'GET', '/api/notifications')).data.items.filter((n) => n.link === `#/auctions/${id}`).length;
  assert.equal(await unread(bSame), 0);                                                                              // لا إبلاغ قبل الاعتماد
  assert.equal((await api(buyer, 'GET', `/api/auctions/${id}/nearby`)).status, 403);
  assert.ok((await api(ops, 'POST', `/api/auctions/${id}/approve`)).ok);
  assert.deepEqual([await unread(bSame), await unread(bCenter), await unread(bGov), await unread(bFar), await unread(buyer)], [1, 1, 1, 0, 0]); // أهل المنطقة فقط، والجزارون فقط
  const mine = (await api(seller, 'GET', `/api/auctions/${id}/nearby`)).data, pick = (n) => mine.find((x) => x.name === n);
  assert.deepEqual(['جزار القرية', 'جزار المركز', 'جزار المحافظة', 'جزار بعيد'].map((n) => [pick(n).tier, pick(n).notified]), [[1, true], [2, true], [3, true], [4, false]]);
  assert.equal(mine[0].name, 'جزار القرية');                                                                         // الأقرب أولًا
  assert.equal(mine[0].phone, undefined);                                                                            // البائع لا يرى الأرقام
  assert.equal((await api(ops, 'GET', `/api/auctions/${id}/nearby`)).data[0].phone, '0966000002');                   // والتشغيل يراها للتواصل
  assert.equal((await api(wh, 'GET', `/api/auctions/${id}/nearby`)).data[0].phone, undefined);
  // من فتح العرض بعد إبلاغه يُسجَّل، وصفحة «قريب منك» ترتّب بقرب المتصفح
  assert.deepEqual(mine.map((x) => x.opened), mine.map(() => false));
  assert.ok((await api(bCenter, 'GET', `/api/auctions/${id}`)).ok);
  assert.ok((await api(buyer, 'GET', `/api/auctions/${id}`)).ok);                                                   // غير المُبلَّغ لا يُحسب
  const after = (await api(seller, 'GET', `/api/auctions/${id}/nearby`)).data;
  assert.deepEqual(after.filter((x) => x.opened).map((x) => x.name), ['جزار المركز']);
  assert.equal((await api(null, 'GET', '/api/urgent')).status, 401);
  const tierOf = async (c) => (await api(c, 'GET', '/api/urgent')).data.items.find((x) => x.id === id)?.tier;
  assert.deepEqual([await tierOf(bSame), await tierOf(bCenter), await tierOf(bGov), await tierOf(bFar), await tierOf(seller)], [1, 2, 3, 4, undefined]);
  assert.equal((await api(buyer, 'GET', '/api/urgent')).data.located, false);
  const open = (await api(null, 'GET', '/api/auctions')).data.filter((a) => a.status === 'open');
  assert.equal(open[0].id, id);                                                                                      // المستعجل أول السوق
  assert.ok((await api(seller, 'POST', '/api/auctions', { ...L, title: 'مستعجل ثانٍ' })).ok);
  assert.equal((await api(seller, 'POST', '/api/auctions', { ...L, title: 'مستعجل ثالث' })).code, 'LIMIT');          // عرضان مستعجلان على الأكثر
});

test('حسابي: عروضي تشمل ما ينتظر الاعتماد، وبياناتي تُحفظ، والملخص يعدّ نشاطي', async () => {
  const r = await fetch(`${base}/api/register`, { method: 'POST', body: JSON.stringify({ name: 'بائع يجرّب حسابه', phone: '0977000001', account_type: 'grain_trader' }) });
  const me = r.headers.get('set-cookie').split(';')[0], [other, ops] = await Promise.all([login(25), login(11)]);
  for (const p of ['/api/me/listings', '/api/me/summary']) assert.equal((await api(null, 'GET', p)).status, 401);
  assert.deepEqual((await api(me, 'GET', '/api/me/listings')).data, []);
  const made = (await api(me, 'POST', '/api/auctions', { mode: 'fixed', title: 'قمح من حسابي', category: 'grain', quantity_milli: 3000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 300_00, duration_ms: 72 * H })).data;
  let mine = (await api(me, 'GET', '/api/me/listings')).data;
  assert.deepEqual(mine.map((a) => [a.id, a.status]), [[made.id, 'pending']]);                      // يرى عرضه قبل اعتماده
  assert.ok(!(await api(other, 'GET', '/api/me/listings')).data.some((a) => a.id === made.id));     // وغيره لا يراه في عروضه
  assert.equal((await api(me, 'GET', '/api/me/summary')).data.listings, 1);
  await api(ops, 'POST', `/api/auctions/${made.id}/approve`);
  assert.ok((await api(other, 'POST', `/api/auctions/${made.id}/buy`, { quantity_milli: 1000, idem: key() })).ok);
  mine = (await api(me, 'GET', '/api/me/listings')).data;
  assert.deepEqual([mine[0].status, mine[0].orders_count, mine[0].in_progress], ['open', 1, 1]);
  assert.equal((await api(other, 'GET', '/api/me/summary')).data.to_pay >= 1, true);
  assert.equal((await api(me, 'POST', '/api/me/profile', { name: 'أ', account_type: 'butcher' })).code, 'INVALID');
  assert.equal((await api(me, 'POST', '/api/me/profile', { name: 'اسم جديد واضح', account_type: 'ملك' })).code, 'INVALID');
  assert.ok((await api(me, 'POST', '/api/me/profile', { name: 'اسم جديد واضح', account_type: 'butcher' })).ok);
  const u = (await api(me, 'GET', '/api/me')).data.user;
  assert.deepEqual([u.name, u.account_type, u.kind], ['اسم جديد واضح', 'butcher', 'جزار']);
  const staffName = (await api(ops, 'POST', '/api/me/profile', { name: 'مسؤول التشغيل', account_type: 'butcher' })).data;
  assert.equal(staffName.account_type ?? null, (await api(ops, 'GET', '/api/me')).data.user.account_type ?? null); // نوع حساب الموظف لا يتغير من هنا
});

test('صفحة السداد: ملخص الأمر للمشتري، والقبض النقدي يسجّله المحاسب مرة واحدة', async () => {
  const [seller, buyer, other, ops, acc] = await Promise.all([login(21), login(25), login(24), login(11), login(13)]);
  const made = (await api(seller, 'POST', '/api/auctions', { mode: 'fixed', title: 'شعير للسداد النقدي', category: 'grain', quantity_milli: 4000, unit: 'طن', price_basis: 'ton', currency: 'USD', start_price: 100_00, duration_ms: 72 * H })).data;
  await api(ops, 'POST', `/api/auctions/${made.id}/approve`);
  assert.ok((await api(buyer, 'POST', `/api/auctions/${made.id}/buy`, { quantity_milli: 2000, idem: key() })).ok);
  const oid = (await api(buyer, 'GET', `/api/auctions/${made.id}`)).data.order.id;
  const view = (await api(buyer, 'GET', `/api/orders/${oid}/pay`)).data;
  assert.deepEqual([view.total, view.due, view.status, view.mine], [200_00, 200_00 + view.transport_buyer, 'awaiting_payment', true]);
  assert.equal((await api(other, 'GET', `/api/orders/${oid}/pay`)).status, 404);                    // ليس أمره
  assert.equal((await api(null, 'GET', `/api/orders/${oid}/pay`)).status, 401);
  assert.equal((await api(acc, 'GET', `/api/orders/${oid}/pay`)).data.mine, false);                 // المحاسب يراه ليقبض
  for (const c of [buyer, ops, other]) assert.equal((await api(c, 'POST', `/api/orders/${oid}/cash`)).status, 403);
  const bal = async (c) => (await api(c, 'GET', '/api/me')).data.wallets.find((w) => w.currency === 'USD').balance;
  const [b0, s0] = [await bal(buyer), await bal(seller)];
  const paid = (await api(acc, 'POST', `/api/orders/${oid}/cash`)).data;
  assert.deepEqual([paid.order.status, paid.cash], ['paid', view.due]);
  assert.equal(await bal(buyer), b0);                                                               // النقد دخل وخرج: رصيد المشتري كما هو
  assert.equal(await bal(seller), s0, 'الثمن محجوز حتى الاستلام');
  assert.equal((await api(acc, 'POST', `/api/orders/${oid}/cash`)).code, 'BAD_STATE');              // لا قبض ثانٍ
  assert.equal((await api(buyer, 'GET', `/api/orders/${oid}/pay`)).data.status, 'paid');
  settle(oid);
  assert.equal(await bal(seller), s0 + 200_00 - paid.order.commission - paid.order.transport_seller);
  assert.ok((await api(buyer, 'GET', '/api/notifications')).data.items.some((n) => n.title === 'سُجّل دفعك النقدي'));
});
