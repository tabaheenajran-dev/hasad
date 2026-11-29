// شهادة ملكية الحصص: تصدر لمن يملك، تتجدد إن تغيّر عدد حصصه، ويتحقق منها أي أحد برمزها
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';

const db = openDb(), T = { now: Date.now() }; seed(db, T.now); db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('contract_required','0')").run(); // عقد المشاركة له اختباره الخاص
const server = createApp(db, { clock: () => T.now, assistant: { key: '' } });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (cookie, method, p, body) => { const r = await fetch(base + p, { method, headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
const login = async (id) => (await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ user_id: id }) })).headers.get('set-cookie').split(';')[0];
const oppId = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code).id;
const held = (u, o) => db.prepare("SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed'").get(o, u).n;

test('شهادة ملكية الحصص: لمن يملك فقط، برقم ورمز، وتُستبدل حين يتغير عدد الحصص', async () => {
  const id = oppId('CR-2611-05');
  const owner = db.prepare("SELECT user_id u FROM reservations WHERE opportunity_id=? AND status='confirmed' GROUP BY user_id ORDER BY SUM(shares) DESC LIMIT 1").get(id).u;
  const nobody = db.prepare("SELECT id FROM users WHERE role='user' AND id NOT IN (SELECT user_id FROM reservations WHERE opportunity_id=? AND status='confirmed') LIMIT 1").get(id).id;
  assert.equal((await api(null, 'GET', `/api/opportunities/${id}/certificate`)).status, 401);
  assert.equal((await api(await login(nobody), 'GET', `/api/opportunities/${id}/certificate`)).status, 404);
  const me = await login(owner);
  const c1 = (await api(me, 'GET', `/api/opportunities/${id}/certificate`)).data;
  assert.equal(c1.shares, held(owner, id)); assert.match(c1.serial, /^CR-2611-05-\d{4}$/); assert.match(c1.code, /^[0-9A-F]{12}$/);
  assert.equal((await api(me, 'GET', `/api/opportunities/${id}/certificate`)).data.code, c1.code, 'نفس الشهادة ما دام العدد لم يتغير');
  // التحقق العام: الاسم مختصر
  const v = (await api(null, 'GET', `/api/verify/${c1.code}`)).data;
  assert.equal(v.valid, true); assert.equal(v.shares, c1.shares);
  assert.ok(!v.holder.includes(c1.holder.split(' ').at(-1)) || c1.holder.split(' ').length === 1, 'الاسم الأخير مختصر');
  assert.equal((await api(null, 'GET', '/api/verify/ZZZZZZZZZZZZ')).data.valid, false);
  // بيع حصة لمشارك آخر: الشهادة القديمة تُلغى وتصدر جديدة
  const L = await api(me, 'POST', `/api/opportunities/${id}/listings`, { shares: 1, price: 90_00 });
  assert.ok(L.ok, JSON.stringify(L));
  const buyer = await login(nobody);
  { const b = await api(buyer, 'POST', `/api/share-listings/${L.data.id}/buy`, { shares: 1, idem: 'cert-buy-0001' }); assert.ok(b.ok, JSON.stringify(b)); }
  const c2 = (await api(me, 'GET', `/api/opportunities/${id}/certificate`)).data;
  assert.equal(c2.shares, c1.shares - 1); assert.notEqual(c2.code, c1.code);
  const old = (await api(null, 'GET', `/api/verify/${c1.code}`)).data;
  assert.equal(old.valid, false); assert.ok(old.revoked_at);
  assert.equal((await api(buyer, 'GET', `/api/opportunities/${id}/certificate`)).data.shares, 1, 'المشتري تصله شهادته');
});

test('وثيقة ملكية الأصل: بيانات الشراء والوزن والشهادات بملفاتها', async () => {
  const id = oppId('GN-2611-06');
  const r = (await api(null, 'GET', `/api/opportunities/${id}/asset-document`)).data;
  assert.equal(r.asset.code, 'GN-2611-06');
  assert.ok(r.proofs.some((p) => p.kind === 'vet' && p.files.length));
  assert.ok(r.proofs.some((p) => p.kind === 'weigh' && p.files.length));
  assert.ok(r.dates.purchased && r.holders > 0 && r.shares_held > 0);
});
