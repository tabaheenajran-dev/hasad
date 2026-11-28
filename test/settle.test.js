// الاستلام: الثمن محجوز حتى يستلم المشتري برمزه، ثم مهلة اعتراض 24 ساعة قبل وصوله للبائع
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';
import { oppDocs } from './docs-helper.js';
import * as d from '../server/domain.js';

const UP = mkdtempSync(path.join(tmpdir(), 'hasad-settle-'));
const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const server = createApp(db, { clock: () => T.now, assistant: { key: '' }, uploads: UP });
await new Promise((r) => server.listen(0, r));
after(() => { server.close(); rmSync(UP, { recursive: true, force: true }); });
const base = `http://127.0.0.1:${server.address().port}`;
const raw = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');
const VET = () => ({ vet_cert_no: 'VT-77', vet_name: 'د. سامي البيطري', vet_date: new Date(T.now).toISOString().slice(0, 10) });
const vetUp = (cookie, hid) => fetch(`${base}/api/handovers/${hid}/file?tag=vet`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/pdf' }, body: PDF }).then((r) => r.json());
// التسليم في الاختبارات: مع بيانات الشهادة البيطرية وصورتها، ما لم يُطلب غير ذلك بـ novet
const api = async (cookie, method, p, body) => {
  const dm = method === 'POST' && /\/deliver$/.test(p);
  if (dm && !body?.novet) body = { ...VET(), ...body };
  const j = await raw(cookie, method, p, body);
  if (dm && j.ok && !body?.novet) assert.ok((await vetUp(cookie, j.data.handover_id)).ok);
  return j;
};
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const bal = (u) => db.prepare("SELECT balance FROM wallets WHERE user_id=? AND currency='USD'").get(u)?.balance ?? 0;
const got = (orderId, user, kind) => db.prepare('SELECT COALESCE(SUM(amount),0) n FROM ledger WHERE user_id=? AND ref_type=\'order\' AND ref_id=? AND kind=?').get(user, orderId, kind).n;
const ord = (id) => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
let n = 0; const key = () => `settle-${++n}-00000000`;
const H = 3600_000, tick = async (h) => { T.now += h * H; await raw(null, 'GET', '/api/bulletin'); await relog(); };
let seller, buyer, other, ops, wh;
const relog = async () => { [seller, buyer, other, ops, wh] = await Promise.all([login(22), login(25), login(26), login(11), login(12)]); };
await relog();
const buy = async (heads, who = buyer) => {
  const bb = await api(who, 'POST', '/api/auctions/9/buy', { quantity_milli: heads * 1000, idem: key() }); assert.ok(bb.ok, JSON.stringify(bb)); const o = bb.data.order;
  assert.ok((await api(who, 'POST', `/api/orders/${o.id}/pay`)).ok);
  assert.ok((await api(ops, 'POST', `/api/orders/${o.id}/arrived`)).ok);
  return ord(o.id);
};

test('الشهادة البيطرية: المواشي لا تُسلَّم بلا شهادة، ولا يُحوَّل ثمنها قبل رفع صورتها، والمشتري يؤكد الاستلام فيُحوَّل فورًا', async () => {
  await relog();
  db.prepare("UPDATE auction_docs SET issued_date='2020-01-01' WHERE auction_id=9 AND kind='vet'").run();   // شهادة العرض قديمة: لا تكفي
  const o = await buy(1), got0 = () => got(o.id, 22, 'auction_proceeds');
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, novet: true })).code, 'VET_REQUIRED');
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, novet: true, ...VET(), vet_date: '2020-01-01' })).code, 'VET_REQUIRED', 'شهادة قديمة');
  const r = await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, novet: true, ...VET() });
  assert.ok(r.ok, JSON.stringify(r));
  const hid = r.data.handover_id;
  // قبل رفع صورة الشهادة: المشتري لا يؤكد، والمهلة لا تحوّل
  assert.equal((await api(buyer, 'POST', `/api/handovers/${hid}/confirm`)).code, 'VET_REQUIRED');
  assert.ok((await vetUp(wh, hid)).ok);
  const mine = (await raw(buyer, 'GET', '/api/orders')).data.find((x) => x.id === o.id);
  assert.equal(mine.handovers[0].vet_cert_no, 'VT-77'); assert.equal(mine.handovers[0].files[0].tag, 'vet');
  assert.equal((await api(other, 'POST', `/api/handovers/${hid}/confirm`)).status, 404, 'غير المشتري لا يؤكد');
  { const cf = await api(buyer, 'POST', `/api/handovers/${hid}/confirm`); assert.ok(cf.ok, JSON.stringify(cf)); }
  assert.equal(got0(), o.total - o.commission - o.transport_seller, 'يُحوَّل فور التأكيد');
  assert.equal(d.handoversOf(db, o.id)[0].confirm_kind, 'buyer');
  assert.equal((await api(buyer, 'POST', `/api/handovers/${hid}/confirm`)).code, 'BAD_STATE');
  // دفعة مواشٍ بلا صورة شهادة: لا يُحوَّل ثمنها حتى بعد المهلة
  const o2 = await buy(1);
  const r2 = await api(wh, 'POST', `/api/orders/${o2.id}/deliver`, { code: o2.handover_code, novet: true, ...VET() });
  await tick(25);
  assert.equal(got(o2.id, 22, 'auction_proceeds'), 0);
  assert.ok((await vetUp(wh, r2.data.handover_id)).ok);
  await tick(1);
  assert.equal(d.handoversOf(db, o2.id)[0].confirm_kind, 'auto');
  // شهادة العرض الحديثة تكفي للتسليم دون كتابة شهادة جديدة، والمشتري يراها ويؤكد
  db.prepare("UPDATE auction_docs SET issued_date=? WHERE auction_id=9 AND kind='vet'").run(new Date(T.now).toISOString().slice(0, 10));
  const o3 = await buy(1);
  const r3 = await api(wh, 'POST', `/api/orders/${o3.id}/deliver`, { code: o3.handover_code, novet: true });
  assert.ok(r3.ok, JSON.stringify(r3));
  const h3 = d.handoversOf(db, o3.id)[0];
  assert.ok(h3.vet_doc_id && h3.vet_cert_no);
  assert.ok((await api(buyer, 'POST', `/api/handovers/${h3.id}/confirm`)).ok);
});

test('تأكيد المشتري قبل انتهاء المهلة يحوّل الثمن دون انتظار، وبلا تأكيد ولا اعتراض يُعتبر مؤكدًا بعد 24 ساعة', async () => {
  await relog();
  const o = await buy(2), wh2 = await login(12);
  const r = await api(wh2, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, qty_milli: 1000 });
  assert.ok((await api(buyer, 'POST', `/api/handovers/${r.data.handover_id}/confirm`)).ok);
  const r2 = await api(wh2, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code });
  await tick(25);
  const hs = d.handoversOf(db, o.id);
  assert.deepEqual(hs.map((h) => [h.status, h.confirm_kind]), [['released', 'buyer'], ['released', 'auto']]);
  assert.equal(r2.data.handover_id, hs[1].id);
});

test('السداد يحجز الثمن، والرمز يراه المشتري وحده، والرمز الخاطئ يُقفل بعد 5 محاولات', async () => {
  const s0 = bal(22), H0 = bal(d.holdId(db));
  const o = await buy(2);
  assert.equal(bal(22), s0, 'البائع لا يقبض قبل الاستلام');
  assert.equal(bal(d.holdId(db)), H0 + o.hold_amount);
  assert.match(o.handover_code, /^\d{6}$/);
  const mine = (await api(buyer, 'GET', '/api/orders')).data.find((x) => x.id === o.id);
  assert.equal(mine.handover_code, o.handover_code);
  for (const c of [seller, ops, wh]) assert.equal((await api(c, 'GET', '/api/orders')).data.find((x) => x.id === o.id).handover_code, undefined, 'لا يراه البائع ولا الموظف');
  assert.ok(db.prepare('SELECT id FROM notifications WHERE user_id=25 AND title LIKE ?').get(`%${o.handover_code}%`), 'وصل الرمز للمشتري بإشعار');
  // رمز خاطئ
  const wrong = o.handover_code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: wrong })).code, 'BAD_CODE');
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code })).code, 'LOCKED');
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { no_code_reason: 'ضاع الجوال' })).status, 403, 'أمين المستودع لا يسلّم بلا رمز');
  const r = await api(ops, 'POST', `/api/orders/${o.id}/deliver`, { no_code_reason: 'المشتري حاضر بهويته وضاع جواله' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(ord(o.id).status, 'delivered');
  // قبل 24 ساعة لا يصل شيء، وبعدها يصل الصافي
  await tick(23); assert.equal(got(o.id, 22, 'auction_proceeds'), 0);
  await tick(2);
  assert.equal(got(o.id, 22, 'auction_proceeds'), o.total - o.commission - o.transport_seller);
  assert.equal(ord(o.id).released, o.hold_amount);
});

test('التسليم على دفعات: كل دفعة بنصيبها، والمجموع يساوي المحجوز بلا قرش زائد', async () => {
  const o = await buy(3);
  assert.equal((await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, qty_milli: 4000 })).code, 'INVALID', 'أكثر من المشترى');
  const r1 = await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, qty_milli: 1000, weight_milli: 44_000, note: 'الرأس الأول' });
  assert.ok(r1.ok, JSON.stringify(r1));
  assert.equal(ord(o.id).status, 'paid'); assert.equal(ord(o.id).delivered_milli, 1000);
  await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code, qty_milli: 2000 });
  assert.equal(ord(o.id).status, 'delivered');
  const hs = d.handoversOf(db, o.id);
  assert.equal(hs.length, 2);
  assert.equal(hs.reduce((t, h) => t + h.buyer_part, 0), o.hold_amount);
  assert.equal(hs[0].weight_milli, 44_000);
  await tick(25);
  assert.equal(ord(o.id).released, o.hold_amount);
});

test('الاعتراض يوقف التحويل، والإدارة تخصم جزءًا للمشتري والباقي للبائع', async () => {
  const o = await buy(2);
  await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code });
  assert.equal((await api(other, 'POST', `/api/orders/${o.id}/dispute`, { reason: 'ليس أمري' })).status, 404);
  assert.equal((await api(buyer, 'POST', `/api/orders/${o.id}/dispute`, { reason: 'قص' })).code, 'INVALID');
  const dsp = await api(buyer, 'POST', `/api/orders/${o.id}/dispute`, { reason: 'أحد الخروفين أعرج ووزنه أقل من المتفق' });
  assert.ok(dsp.ok, JSON.stringify(dsp));
  assert.ok(db.prepare("SELECT id FROM notifications WHERE user_id=22 AND title LIKE 'اعتراض من المشتري%'").get());
  // صورة مع الاعتراض: يراها المشتري والبائع والموظف، ولا يراها غيرهم
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);
  const up = await (await fetch(`${base}/api/disputes/${dsp.data.id}/file`, { method: 'POST', headers: { cookie: buyer, 'Content-Type': 'image/png' }, body: png })).json();
  assert.ok(up.ok, JSON.stringify(up));
  for (const [c, s] of [[buyer, 200], [seller, 200], [ops, 200], [other, 404], [null, 404]]) assert.equal((await fetch(base + up.data.url, { headers: c ? { cookie: c } : {} })).status, s);
  await tick(30);
  assert.equal(got(o.id, 22, 'auction_proceeds'), 0, 'لا تحويل والاعتراض مفتوح');
  assert.equal((await api(buyer, 'POST', `/api/disputes/${dsp.data.id}/resolve`, { decision: 'release' })).status, 403);
  const cut = 50_00, net = o.total - o.commission - o.transport_seller;
  assert.equal((await api(ops, 'POST', `/api/disputes/${dsp.data.id}/resolve`, { decision: 'partial', refund: net + 1 })).code, 'INVALID');
  assert.ok((await api(ops, 'POST', `/api/disputes/${dsp.data.id}/resolve`, { decision: 'partial', refund: cut, note: 'خصم ثمن العرج' })).ok);
  assert.equal(got(o.id, 25, 'dispute_refund'), cut);
  assert.equal(got(o.id, 22, 'auction_proceeds'), net - cut);
  assert.equal(ord(o.id).released + ord(o.id).refunded, o.hold_amount);
  assert.equal((await api(ops, 'POST', `/api/disputes/${dsp.data.id}/resolve`, { decision: 'refund' })).code, 'BAD_STATE', 'يُحسم مرة واحدة');
});

test('إعادة المبلغ كاملًا، والاعتراض بعد المهلة مرفوض', async () => {
  const o = await buy(2), b0 = bal(25), s0 = bal(22), r0 = bal(2);
  await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: o.handover_code });
  const dsp = (await api(buyer, 'POST', `/api/orders/${o.id}/dispute`, { reason: 'الخراف مريضة، أعيدها' })).data;
  assert.ok((await api(ops, 'POST', `/api/disputes/${dsp.id}/resolve`, { decision: 'refund' })).ok);
  assert.equal(bal(25), b0 + o.hold_amount);
  assert.deepEqual([bal(22), bal(2)], [s0, r0], 'لا ثمن للبائع ولا نسبة للمنصة');
  assert.equal(ord(o.id).status, 'refunded');
  // أمر آخر: الاعتراض بعد 24 ساعة لا يُقبل
  const o2 = await buy(1);
  await api(wh, 'POST', `/api/orders/${o2.id}/deliver`, { code: o2.handover_code });
  await tick(25);
  assert.equal((await api(buyer, 'POST', `/api/orders/${o2.id}/dispute`, { reason: 'تأخرت في الاعتراض' })).code, 'BAD_STATE');
});

test('بيع أصل الفرصة: التوزيع ينتظر الاستلام ومرور المهلة', async () => {
  const acc = await login(13), id = db.prepare("SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code='CR-2611-05'").get().id;
  const a = (await api(ops, 'POST', `/api/opportunities/${id}/list`, { price_basis: 'lot', start_price: 4_000_00, min_increment: 10_00, duration_ms: 86_400_000 })).data.id;
  await api(other, 'POST', `/api/auctions/${a}/bid`, { amount: 4_000_00, idem: key() });
  await tick(25);
  const o = ord(db.prepare('SELECT id FROM orders WHERE auction_id=?').get(a).id);
  assert.ok((await api(other, 'POST', `/api/orders/${o.id}/pay`)).ok);
  assert.equal(((oppDocs(db, id, T.now), await api(acc, 'POST', `/api/opportunities/${id}/distribute`))).code, 'BAD_STATE');
  await api(wh, 'POST', `/api/orders/${o.id}/deliver`, { code: ord(o.id).handover_code });
  assert.equal(((oppDocs(db, id, T.now), await api(acc, 'POST', `/api/opportunities/${id}/distribute`))).code, 'BAD_STATE', 'قبل انتهاء مهلة الاعتراض');
  await tick(25);
  const r = (oppDocs(db, id, T.now), await api(acc, 'POST', `/api/opportunities/${id}/distribute`));
  assert.ok(r.ok, JSON.stringify(r));
});

test('وثائق العرض عبر الخادم: البائع يرفع الشهادة البيطرية، والإدارة لا تعتمد قبلها، والزائر يراها', async () => {
  await relog();
  const made = await api(seller, 'POST', '/api/auctions', { category: 'livestock', title: 'خراف للتسمين', species: 'sheep', breed: 'عواس', sex: 'male', age_months: 10, avg_weight_kg: 45, quantity_milli: 8000,
    price_basis: 'head', currency: 'USD', start_price: 150_00, min_increment: 5_00, duration_ms: 24 * H, location: 'الحظيرة', inspection_at: 'غدًا', center_id: 1 });
  assert.ok(made.ok, JSON.stringify(made));
  const id = made.data.id;
  assert.equal((await api(ops, 'POST', `/api/auctions/${id}/approve`)).code, 'DOCS_REQUIRED');
  const q = (o) => new URLSearchParams({ kind: 'vet', no: 'VT-55', issuer: 'د. سامي', date: new Date(T.now).toISOString().slice(0, 10), ...o });
  const up = (cookie, o) => fetch(`${base}/api/auctions/${id}/docs?${q(o)}`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/pdf' }, body: PDF }).then((r) => r.json());
  assert.equal((await up(other, {})).code, 'FORBIDDEN');
  assert.equal((await up(seller, { no: '' })).code, 'INVALID');
  const ok = await up(seller, {});
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.ok((await api(ops, 'POST', `/api/auctions/${id}/approve`)).ok);
  const docs = (await raw(null, 'GET', `/api/auctions/${id}/docs`)).data;
  assert.deepEqual([docs.required, docs.docs[0].cert_no], [['vet'], 'VT-55']);
  assert.equal((await fetch(base + docs.docs[0].url)).status, 200, 'يراها الزائر');
});
