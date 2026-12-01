// البث المباشر من المنصة إلى فيسبوك (بـ ffmpeg وفيسبوك مزيّفين)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as LP from '../server/livepush.js';
import * as EX from '../server/extras.js';
import { insertDocs } from './docs-helper.js';

const T0 = 1_800_000_000_000;
const rejects = (p, c) => assert.rejects(p, (e) => e.code === c, `expected ${c}`);
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function fakeSpawn(calls) {
  return (bin, args) => { const p = new EventEmitter(); p.written = []; p.stdin = { write: (c) => { p.written.push(c); return true; }, end: () => { p.ended = true; p.emit('exit', 0); }, on() {}, once() {} }; p.stderr = new EventEmitter(); p.kill = () => {}; calls.push({ bin, args, p }); return p; };
}
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role,account_type) VALUES (?,?,?,?)');
  ins.run(1, 'أمانات', 'system', null); ins.run(2, 'إيرادات', 'system', null); ins.run(10, 'مدير', 'admin', null); ins.run(12, 'تشغيل', 'ops', null); ins.run(13, 'مربّي', 'user', 'breeder');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  const id = d.createAuction(db, u(13), { mode: 'auction', category: 'livestock', species: 'sheep', sex: 'male', title: 'خراف عواس', quantity_milli: 30_000, unit: 'رأس', price_basis: 'lot', currency: 'USD', start_price: 1_000_00, min_increment: 10_00, duration_ms: 6 * 3600_000, location: 'سوق منبج', inspection_at: 'الآن' }, T0);
  insertDocs(db, id, T0); d.approveAuction(db, u(10), id, T0);
  return { db, admin: u(10), ops: u(12), me: u(13), id };
}
test('الربط التلقائي: ينشئ البث على صفحة فيسبوك، ويمرر مقاطع الكاميرا إلى ffmpeg، ويظهر في «مزاد مباشر»، ثم ينهيه', async () => {
  const s = setup(), calls = [], fb = [];
  let now = T0;
  const fetchFn = async (url) => { fb.push(String(url)); return { ok: true, json: async () => (String(url).includes('live_videos') ? { id: '987', secure_stream_url: 'rtmps://live-api-s.facebook.com:443/rtmp/FB-KEY' } : { success: true }) }; };
  const hub = LP.createLiveHub(s.db, { ffmpeg: 'ffmpeg', spawn: fakeSpawn(calls), fetchFn, clock: () => now });
  await rejects(hub.start(s.ops, s.id), 'UNAVAILABLE'); // غير مضبوط
  code(() => LP.saveSettings(s.db, s.ops, { mode: 'auto' }, T0), 'FORBIDDEN');
  LP.saveSettings(s.db, s.admin, { mode: 'auto', page_id: '12345', token: 'SECRET-TOKEN' }, T0);
  const st = LP.settings(s.db, s.ops);
  assert.equal(st.has_token, true); assert.equal(JSON.stringify(st).includes('SECRET'), false); // السر لا يخرج
  await rejects(hub.start(s.me, s.id), 'FORBIDDEN');
  const r = await hub.start(s.ops, s.id);
  assert.equal(r.permalink, 'https://www.facebook.com/12345/videos/987/');
  assert.match(fb[0], /12345\/live_videos/); assert.equal(calls[0].args.at(-1), 'rtmps://live-api-s.facebook.com:443/rtmp/FB-KEY');
  assert.equal(EX.liveAuctions(s.db, null)[0].live_embed.includes('facebook.com/plugins/video.php'), true);
  await hub.chunk(s.ops, s.id, r.token, Readable.from([Buffer.from('webm-1'), Buffer.from('webm-2')]));
  assert.equal(Buffer.concat(calls[0].p.written).toString(), 'webm-1webm-2');
  await rejects(hub.chunk(s.ops, s.id, 'wrong', Readable.from([Buffer.from('x')])), 'NOT_LIVE');
  now += 25_000; hub.sweep(); // انقطعت المقاطع
  assert.equal(calls[0].p.ended, true); assert.equal(hub.status(s.id).live, false);
  assert.ok(fb.some((u) => u.includes('987') && u.includes('end_live_video=true')));
});
test('الربط اليدوي بمفتاح البث، ولا بث بلا ffmpeg', async () => {
  const s = setup(), calls = [];
  await rejects(LP.createLiveHub(s.db, { ffmpeg: null }).start(s.ops, s.id), 'UNAVAILABLE');
  LP.saveSettings(s.db, s.admin, { mode: 'manual', key: 'FB-123-abc' }, T0);
  const hub = LP.createLiveHub(s.db, { ffmpeg: 'ffmpeg', spawn: fakeSpawn(calls) });
  await hub.start(s.ops, s.id);
  assert.equal(calls[0].args.at(-1), `${LP.DEFAULT_RTMP}FB-123-abc`);
  hub.stop(s.ops, s.id);
  assert.equal(s.db.prepare('SELECT live_push FROM auctions WHERE id=?').get(s.id).live_push, null);
});
test('البث العام من زر «بث مباشر»: غير مربوط بعرض، ويظهر وينتهي', async () => {
  const s = setup(), calls = [];
  LP.saveSettings(s.db, s.admin, { mode: 'manual', key: 'K' }, T0);
  const hub = LP.createLiveHub(s.db, { ffmpeg: 'ffmpeg', spawn: fakeSpawn(calls) });
  const r = await hub.start(s.ops, 0, 'سوق منبج صباح الجمعة');
  assert.equal(LP.general(s.db).live, true); assert.equal(LP.general(s.db).title, 'سوق منبج صباح الجمعة');
  await hub.chunk(s.ops, 0, r.token, Readable.from([Buffer.from('a')]));
  assert.equal(LP.setGeneralUrl(s.db, s.ops, 'https://www.facebook.com/albizar/videos/55/', T0).url, 'https://www.facebook.com/albizar/videos/55/');
  hub.stop(s.ops, 0);
  assert.equal(LP.general(s.db).live, false);
});
