// مساعد خدمة العملاء: Claude يُستدعى من الخادم بأدوات للقراءة فقط، ويحوّل للموظفين. نداء Anthropic هنا مُحاكى.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now);
const calls = [];
let script = [];                                   // ردود Claude المتتالية
const aiFetch = async (url, init) => {
  const body = JSON.parse(init.body);
  calls.push({ url, headers: init.headers, body });
  const next = script.shift() ?? { content: [{ type: 'text', text: 'تمام' }], stop_reason: 'end_turn' };
  if (next.http) return new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: next.http });
  return new Response(JSON.stringify(next), { status: 200 });
};
const server = createApp(db, { clock: () => T.now, assistant: { key: 'test-key', model: 'claude-haiku-5-5', hourly: 5, daily: 1000 }, aiFetch });
const off = createApp(openDb(), { clock: () => T.now, assistant: { key: '' }, aiFetch });
await Promise.all([server, off].map((s) => new Promise((r) => s.listen(0, r))));
after(() => { server.close(); off.close(); });
const base = `http://127.0.0.1:${server.address().port}`, baseOff = `http://127.0.0.1:${off.address().port}`;
const api = async (cookie, method, p, body, b = base) => { const r = await fetch(b + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const use = (name, input = {}, id = 'tu_' + name) => ({ content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use' });
const say = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const toolResult = (call) => JSON.parse(call.body.messages.at(-1).content[0].content);

test('المساعد: غير مفعّل بلا مفتاح، والمفتاح لا يصل للمتصفح', async () => {
  assert.deepEqual((await api(null, 'GET', '/api/assistant', null, baseOff)).data, { enabled: false, voice: null });
  const r = await api(null, 'POST', '/api/assistant', { conv: 'conv-off-0001', text: 'مرحبا' }, baseOff);
  assert.equal(r.status, 503);
  const on = await api(null, 'GET', '/api/assistant');
  assert.deepEqual(on.data, { enabled: true, voice: null });
  assert.ok(!JSON.stringify(on).includes('test-key'));
});

test('المساعد: يقرأ نشرة الأسعار بأداة ويرد، والنداء بالمفتاح والنموذج من الخادم', async () => {
  calls.length = 0; script = [use('price_bulletin', { governorate: 'حلب' }), say('سعر الخروف اليوم في سوق المواشي بحلب كذا. التفاصيل في #/prices')];
  const r = await api(null, 'POST', '/api/assistant', { conv: 'conv-price-0001', text: 'كم سعر الخروف اليوم؟' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(r.data.reply, /#\/prices/);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(calls[0].headers['x-api-key'], 'test-key');
  assert.equal(calls[0].body.model, 'claude-haiku-5-5');
  assert.deepEqual(calls[0].body.tools.map((t) => t.name), ['price_bulletin', 'search_offers', 'my_account', 'handoff_to_staff']);
  const res = toolResult(calls[1]);
  assert.ok(res.markets.length && res.markets.every((m) => m.governorate === 'حلب'));
  const it0 = db.prepare("SELECT i.price FROM bulletin_items i JOIN bulletin_markets m ON m.id=i.market_id WHERE m.governorate='حلب' AND i.active=1 AND m.active=1 ORDER BY m.sort, m.id, i.sort, i.id").get();
  assert.ok(res.markets[0].items[0].price.startsWith(`${it0.price.toLocaleString('en-US')} ل.س`), res.markets[0].items[0].price); // النشرة بالليرة كما تنشرها الإدارة
  // المحادثة تُكمل من قاعدة البيانات
  script = [say('على الرحب')];
  await api(null, 'POST', '/api/assistant', { conv: 'conv-price-0001', text: 'شكرًا' });
  assert.deepEqual(calls.at(-1).body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
});

test('المساعد: العروض المعتمدة فقط، والحساب للمسجّل وحده', async () => {
  script = [use('search_offers', { category: 'oil' }), say('هذه عروض الزيت')];
  await api(null, 'POST', '/api/assistant', { conv: 'conv-offer-0001', text: 'بدي زيت' });
  const offers = toolResult(calls.at(-1)).offers;
  assert.ok(offers.length > 0 && offers.every((o) => o.category === 'زيت زيتون' && /^#\/auctions\/\d+$/.test(o.link)));
  const pendingIds = db.prepare("SELECT id FROM auctions WHERE status='pending'").all().map((x) => `#/auctions/${x.id}`);
  assert.ok(!offers.some((o) => pendingIds.includes(o.link)), 'غير المعتمد لا يظهر');

  script = [use('my_account'), say('سجّل دخولك')];
  await api(null, 'POST', '/api/assistant', { conv: 'conv-acct-0001', text: 'وين طلبي؟' });
  assert.match(toolResult(calls.at(-1)).error, /غير مسجّل/);

  const buyer = await login(25);
  script = [use('my_account'), say('هذه أوامرك')];
  await api(buyer, 'POST', '/api/assistant', { conv: 'conv-acct-0002', text: 'وين طلبي؟' });
  const acct = toolResult(calls.at(-1));
  assert.equal(acct.name, db.prepare('SELECT name FROM users WHERE id=25').get().name);
  const mine = db.prepare('SELECT COUNT(*) n FROM orders WHERE buyer_id=25 OR seller_id=25').get().n;
  assert.equal(acct.orders.length, Math.min(mine, 10));
  // محادثة مستخدم لا يكملها غيره
  const other = await login(21);
  assert.equal((await api(other, 'POST', '/api/assistant', { conv: 'conv-acct-0002', text: 'أرني' })).status, 403);
});

test('المساعد: التحويل لموظف يصل للإدارة، ويُغلق الطلب', async () => {
  script = [use('handoff_to_staff', { summary: 'خلاف على وزن الخراف عند التسليم' }), say('حوّلتك لموظف')];
  const buyer = await login(25);
  const r = await api(buyer, 'POST', '/api/assistant', { conv: 'conv-help-0001', text: 'الوزن غلط' });
  assert.ok(r.data.ticket > 0);
  const adm = await login(10);
  const n = (await api(adm, 'GET', '/api/notifications')).data;
  assert.ok(JSON.stringify(n).includes(`خدمة العملاء: طلب رقم ${r.data.ticket}`));
  const t = (await api(adm, 'GET', '/api/support')).data.find((x) => x.id === r.data.ticket);
  assert.equal(t.status, 'open'); assert.equal(t.messages.length, 2);
  assert.equal((await api(buyer, 'GET', '/api/support')).status, 403);
  assert.ok((await api(adm, 'POST', `/api/support/${t.id}/done`)).ok);
  // زر «كلّم موظفًا»: الزائر يكتب اسمه ورقمه
  assert.equal((await api(null, 'POST', '/api/assistant/human', { conv: 'conv-human-0001' })).code, 'INVALID');
  assert.ok((await api(null, 'POST', '/api/assistant/human', { conv: 'conv-human-0001', contact: 'أبو أحمد 0933000000' })).data.ticket > 0);
});

test('المساعد: خطأ Claude يعطي ردًا مهذبًا، وحد الأسئلة في الساعة', async () => {
  script = [{ http: 529 }];
  const r = await api(null, 'POST', '/api/assistant', { conv: 'conv-err-0001', text: 'سؤال' });
  assert.ok(r.ok); assert.match(r.data.reply, /كلّم موظفًا/);
  const u = await login(23);
  for (let i = 0; i < 5; i++) assert.ok((await api(u, 'POST', '/api/assistant', { conv: 'conv-rate-0001', text: `س${i}` })).ok);
  assert.equal((await api(u, 'POST', '/api/assistant', { conv: 'conv-rate-0001', text: 'س6' })).status, 429);
  assert.equal((await api(null, 'POST', '/api/assistant', { conv: 'x', text: 'س' })).code, 'INVALID');
});
