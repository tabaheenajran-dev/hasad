// المنتجات الجانبية، والبث المباشر، والتقويم وتنبيهات الطقس
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as EX from '../server/extras.js';
import { insertDocs } from './docs-helper.js';

const T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role,account_type) VALUES (?,?,?,?)');
  ins.run(1, 'أمانات', 'system', null); ins.run(2, 'إيرادات', 'system', null); ins.run(10, 'مدير', 'admin', null); ins.run(12, 'تشغيل', 'ops', null); ins.run(13, 'مربّي', 'user', 'breeder');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  return { db, admin: u(10), ops: u(12), me: u(13) };
}
test('المنتجات الجانبية عروض في السوق بصنفها، والبث المباشر يقبل https فقط ويحوّل رابط يوتيوب', () => {
  const s = setup();
  const id = d.createAuction(s.db, s.me, { mode: 'fixed', category: 'byproduct', bp_kind: 'wool', title: 'صوف عواس مجزوز', quantity_milli: 500_000, unit: 'كغ', price_basis: 'head', currency: 'USD', start_price: 2_00, min_increment: 1, duration_ms: 86_400_000, location: 'منبج', inspection_at: 'صباحًا' }, T0);
  const a = d.getAuction(s.db, id);
  assert.equal(a.category, 'byproduct'); assert.equal(a.bp_kind, 'wool');
  const l = d.createAuction(s.db, s.me, { mode: 'auction', category: 'livestock', species: 'sheep', sex: 'male', title: 'خراف', quantity_milli: 20_000, unit: 'رأس', price_basis: 'lot', currency: 'USD', start_price: 1_000_00, min_increment: 10_00, duration_ms: 6 * 3600_000, location: 'السوق', inspection_at: 'الآن' }, T0);
  insertDocs(s.db, l, T0); d.approveAuction(s.db, s.admin, l, T0);
  code(() => EX.setLiveUrl(s.db, s.me, l, 'https://youtu.be/abcdefgh', T0), 'FORBIDDEN');
  code(() => EX.setLiveUrl(s.db, s.ops, l, 'http://x.com', T0), 'INVALID');
  assert.equal(EX.setLiveUrl(s.db, s.ops, l, 'https://www.youtube.com/watch?v=abcdefgh123', T0).live_embed, 'https://www.youtube.com/embed/abcdefgh123?autoplay=1&mute=1');
  assert.equal(EX.liveAuctions(s.db, null).length, 1);
});
test('التقويم: مهام الشهر للمحصول والمنطقة، وتنبيه الصقيع مرة واحدة لكل يوم من التوقعات', async () => {
  const s = setup();
  code(() => EX.saveEntry(s.db, s.me, null, { crop: 'wheat', month_from: 11, month_to: 12, task: 'زراعة' }, T0), 'FORBIDDEN');
  EX.saveEntry(s.db, s.ops, null, { crop: 'wheat', governorate: 'حلب', month_from: 11, month_to: 1, task: 'زراعة القمح البعل', source: 'مديرية الزراعة' }, T0);
  EX.saveEntry(s.db, s.ops, null, { crop: 'olive', month_from: 10, month_to: 11, task: 'قطاف الزيتون' }, T0);
  EX.subscribe(s.db, s.me, { governorate: 'حلب', crops: ['wheat'] }, T0);
  const dec = Date.UTC(2026, 11, 5);
  assert.deepEqual(EX.calendar(s.db, s.me, null, dec).now_tasks.map((e) => e.task), ['زراعة القمح البعل']);
  let calls = 0;
  const fake = async (url) => { calls++; assert.match(url, /latitude=36.2/); return { ok: true, json: async () => ({ daily: { time: ['2026-12-05', '2026-12-06'], temperature_2m_min: [3, -2], temperature_2m_max: [12, 9], precipitation_sum: [0, 25] } }) }; };
  await EX.refreshWeather(s.db, dec, fake); await EX.refreshWeather(s.db, dec + 3600_000, fake);
  assert.equal(calls, 1); // مرة كل 6 ساعات
  const notes = s.db.prepare('SELECT title FROM notifications WHERE user_id=13').all();
  assert.equal(notes.length, 1); assert.match(notes[0].title, /2026-12-06/); // الصقيع وحده، فعتبة المطر لم تُضبط
  EX.setThresholds(s.db, s.ops, { rain_mm: 20 }, dec);
  assert.equal(EX.calendar(s.db, s.me, null, dec).alerts.length, 2);
  code(() => EX.deleteEntry(s.db, s.ops, 1, T0), 'FORBIDDEN');
  EX.deleteEntry(s.db, s.admin, 1, T0);
});
