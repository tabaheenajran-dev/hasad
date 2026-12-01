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
test('الكتابة أثناء البث والعرض الحالي للمزايدة: رسائل بحد سرعة، إخفاء وإيقاف من الإدارة', () => {
  const s = setup();
  s.db.prepare("INSERT INTO users (id,name,role) VALUES (20,'مشاهد','user')").run();
  const v = s.db.prepare('SELECT * FROM users WHERE id=20').get();
  code(() => LP.postMsg(s.db, null, 0, 'مرحبا', T0), 'UNAUTHENTICATED');
  const m1 = LP.postMsg(s.db, v, 0, 'كم وزن الخروف الأبيض؟', T0);
  code(() => LP.postMsg(s.db, v, 0, 'ثانية', T0 + 1000), 'SLOW');
  LP.postMsg(s.db, s.ops, 0, 'نحو 55 كغ', T0 + 1000);
  LP.postMsg(s.db, v, s.id, 'على العرض نفسه', T0 + 5000);
  assert.deepEqual(LP.listMsgs(s.db, null, 0).map((x) => x.text), ['كم وزن الخروف الأبيض؟', 'نحو 55 كغ']);
  assert.equal(LP.listMsgs(s.db, null, 0, m1.id).length, 1);
  code(() => LP.hideMsg(s.db, v, m1.id, T0), 'FORBIDDEN');
  LP.hideMsg(s.db, s.ops, m1.id, T0);
  assert.equal(LP.listMsgs(s.db, null, 0).length, 1); assert.equal(LP.listMsgs(s.db, s.ops, 0).length, 2);
  LP.banUser(s.db, s.ops, 20, true, T0);
  code(() => LP.postMsg(s.db, v, 0, 'x', T0 + 99_000), 'BANNED');
  assert.equal(LP.setGeneralLot(s.db, s.ops, s.id, T0).lot, s.id);
  assert.equal(LP.setGeneralLot(s.db, s.ops, null, T0).lot, null);
});
