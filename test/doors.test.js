// بابان منفصلان: تطبيق المستخدمين (sid) ولوحة التحكم للموظفين (asid)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';

const db = openDb(':memory:'); seed(db, Date.now());
const srv = createApp(db).listen(0); after(() => srv.close());
const base = `http://localhost:${srv.address().port}`;
const call = (path, { cookie, scope, method = 'GET', body } = {}) => fetch(base + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(scope ? { 'X-Scope': scope } : {}) }, body: body ? JSON.stringify(body) : undefined });
const staffId = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id, userId = 24;

test('جلسة الموظف في asid، وجلسة المستخدم في sid، ولا يعمل أحدهما من الباب الآخر', async () => {
  const s = (await call('/api/login', { method: 'POST', body: { user_id: staffId } })).headers.get('set-cookie').split(';')[0];
  const u = (await call('/api/login', { method: 'POST', body: { user_id: userId } })).headers.get('set-cookie').split(';')[0];
  assert.match(s, /^asid=/); assert.match(u, /^sid=/);
  const me = async (cookie, scope) => (await (await call('/api/me', { cookie, scope })).json()).data.user?.id ?? null;
  assert.equal(await me(s, 'panel'), staffId);
  assert.equal(await me(s, 'app'), null, 'جلسة الإدارة لا تعمل في تطبيق المستخدمين');
  assert.equal(await me(u, 'app'), userId);
  assert.equal(await me(u, 'panel'), null, 'حساب المستخدم لا يدخل لوحة التحكم');
  assert.equal(await me(`${u}; ${s}`, 'app'), userId); assert.equal(await me(`${u}; ${s}`, 'panel'), staffId);
});
test('الباب الخطأ يُرفض، وقائمة الحسابات التجريبية حسب الباب', async () => {
  assert.equal((await call('/api/login', { method: 'POST', scope: 'app', body: { user_id: staffId } })).status, 403);
  assert.equal((await call('/api/login', { method: 'POST', scope: 'panel', body: { user_id: userId } })).status, 403);
  const list = async (scope) => (await (await call('/api/demo-users', { scope })).json()).data;
  assert.ok((await list('panel')).every((x) => ['admin', 'ops', 'warehouse', 'accountant'].includes(x.role)));
  assert.ok((await list('app')).every((x) => x.role === 'user'));
});
test('الخروج من لوحة التحكم لا يُخرج حساب المستخدم، ولوحة التحكم تُخدم على /admin', async () => {
  const s = (await call('/api/login', { method: 'POST', body: { user_id: staffId } })).headers.get('set-cookie').split(';')[0];
  const u = (await call('/api/login', { method: 'POST', body: { user_id: userId } })).headers.get('set-cookie').split(';')[0];
  await call('/api/logout', { method: 'POST', scope: 'panel', cookie: `${u}; ${s}` });
  assert.equal((await (await call('/api/me', { cookie: u, scope: 'app' })).json()).data.user.id, userId);
  assert.equal((await (await call('/api/me', { cookie: s, scope: 'panel' })).json()).data.user, null);
  const r = await call('/admin'); assert.equal(r.status, 200); assert.match(await r.text(), /<div class="layout">/);
});
