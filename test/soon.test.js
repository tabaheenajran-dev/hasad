// الأسواق القادمة: التسجيل قبل الافتتاح، ولا يرى القائمة إلا الإدارة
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

test('الأسواق القادمة: الزائر يسجّل رقمه ونوعه، والتكرار يحدّث ولا يضاعف، والإدارة وحدها ترى القائمة', async () => {
  const r = await api(null, 'POST', '/api/waitlist', { market: 'veg', phone: '0933 111 222', role: 'farmer' });
  assert.ok(r.ok, JSON.stringify(r)); assert.equal(r.data.again, false);
  assert.equal((await api(null, 'POST', '/api/waitlist', { market: 'veg', phone: '0933111222', role: 'wholesale' })).data.again, true);
  await api(null, 'POST', '/api/waitlist', { market: 'export', phone: '0944555666', role: 'exporter' });
  assert.equal((await api(null, 'POST', '/api/waitlist', { market: 'veg', phone: '12', role: 'farmer' })).code, 'INVALID');
  assert.equal((await api(null, 'POST', '/api/waitlist', { market: 'veg', phone: '0933111222', role: 'exporter' })).code, 'INVALID');
  assert.equal((await api(null, 'POST', '/api/waitlist', { market: 'cars', phone: '0933111222', role: 'farmer' })).code, 'INVALID');
  assert.equal((await api(null, 'GET', '/api/waitlist')).status, 401);
  assert.equal((await api(await login(25), 'GET', '/api/waitlist')).status, 403);
  const wl = (await api(await login(10), 'GET', '/api/waitlist')).data;
  const veg = wl.find((w) => w.market === 'veg');
  assert.equal(veg.total, 1); assert.equal(veg.people[0].role_name, 'تاجر جملة');
  assert.equal(wl.find((w) => w.market === 'export').total, 1);
  assert.equal(wl.find((w) => w.market === 'fruits').total, 0);
});
