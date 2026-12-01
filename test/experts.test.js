// الطبيب البيطري والمهندس الزراعي بالذكاء الاصطناعي
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as PH from '../server/pharmacy.js';
import * as EX from '../server/experts.js';

const T0 = 1_800_000_000_000;
const CFG = { key: 'k', model: 'm', hourly: 3, daily: 100 };
const rejects = (p, c) => assert.rejects(p, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role,account_type,governorate) VALUES (?,?,?,?,?)');
  ins.run(1, 'أمانات', 'system', null, null); ins.run(2, 'إيرادات', 'system', null, null); ins.run(10, 'مدير', 'admin', null, null); ins.run(12, 'تشغيل', 'ops', null, null);
  ins.run(13, 'صيدلية الشفاء', 'user', 'vet_pharmacy', 'حلب'); ins.run(14, 'أبو أحمد', 'user', 'breeder', 'حلب'); ins.run(15, 'جار', 'user', 'breeder', 'حلب');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  return { db, admin: u(10), ops: u(12), ph: u(13), farmer: u(14), other: u(15) };
}
// نموذج وهمي: أول رد يطلب أداة البحث في الصيدليات، والثاني يجيب بما رجع
function fakeAI(log) {
  return async (url, opt) => {
    const body = JSON.parse(opt.body); log.push(body);
    const last = body.messages.at(-1);
    if (Array.isArray(last.content) && last.content[0]?.type === 'tool_result')
      return { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: `وجدت: ${last.content[0].content}` }] }) };
    if (body.tools.some((t) => t.name === 'search_pharmacy') && /دواء|إيفر/.test(JSON.stringify(last.content)))
      return { ok: true, json: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'search_pharmacy', input: { query: 'Ivermectin' } }] }) };
    return { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'جواب الخبير' }] }) };
  };
}

test('الطبيب البيطري الذكي: يجيب، يبحث في الصيدليات المعتمدة فقط، يحفظ المحادثة لصاحبها، ويقبل صورة', async () => {
  const s = setup(), log = [], f = fakeAI(log);
  const st = PH.saveStore(s.db, s.ph, null, { kind: 'vet', name: 'صيدلية الشفاء', license_no: 'VP-1', governorate: 'حلب' }, T0);
  PH.saveProduct(s.db, s.ph, null, { store_id: st.id, category: 'antiparasitic', name: 'إيفرمكتين 1%', ingredient: 'Ivermectin', pack: '50 مل', price: 8_00, currency: 'USD', stock: 5 }, T0);
  // قبل اعتماد الصيدلية لا يظهر صنفها
  let r = await EX.ask(s.db, { user: s.farmer, expert: 'vet', conv: 'conv-aaaa-1', text: 'أريد دواء للديدان', now: T0, cfg: CFG, fetchImpl: f });
  assert.match(r.reply, /لا يتوفر/);
  PH.approveStore(s.db, s.ops, st.id, true, T0);
  r = await EX.ask(s.db, { user: s.farmer, expert: 'vet', conv: 'conv-aaaa-1', text: 'وإيفرمكتين متوفر؟', now: T0 + 1, cfg: CFG, fetchImpl: f });
  assert.match(r.reply, /إيفرمكتين 1%/); assert.match(r.reply, /صيدلية الشفاء/);
  assert.match(log[0].system, /الطبيب البيطري الذكي/); assert.ok(!log[0].tools.some((t) => t.name === 'crop_calendar'));
  // التاريخ يُرسل مع السؤال التالي
  assert.equal(log.at(-1).messages[0].content, 'أريد دواء للديدان');
  // صورة
  await EX.ask(s.db, { user: s.farmer, expert: 'vet', conv: 'conv-aaaa-1', image: { media_type: 'image/jpeg', data: 'AAAA' }, now: T0 + 2, cfg: CFG, fetchImpl: f });
  const sent = log.at(-1).messages.at(-1).content; assert.equal(sent[0].type, 'image'); assert.equal(sent[1].text, 'ماذا ترى في هذه الصورة؟');
  await rejects(EX.ask(s.db, { user: s.farmer, expert: 'vet', conv: 'conv-aaaa-2', text: 'x', image: { media_type: 'image/gif', data: 'AA' }, now: T0, cfg: CFG, fetchImpl: f }), 'INVALID');
  // المحادثة لصاحبها وللخبير نفسه فقط
  await rejects(EX.ask(s.db, { user: s.other, expert: 'vet', conv: 'conv-aaaa-1', text: 'x', now: T0, cfg: CFG, fetchImpl: f }), 'FORBIDDEN');
  await rejects(EX.ask(s.db, { user: s.farmer, expert: 'agri', conv: 'conv-aaaa-1', text: 'x', now: T0, cfg: CFG, fetchImpl: f }), 'FORBIDDEN');
  assert.equal(EX.conversation(s.db, s.other, 'conv-aaaa-1').length, 0);
  const msgs = EX.conversation(s.db, s.farmer, 'conv-aaaa-1'); assert.equal(msgs.length, 6); assert.equal(msgs[4].has_image, 1);
  assert.equal(EX.conversations(s.db, s.farmer, 'vet').length, 1);
  // حد الساعة (3) ثم التقييم
  await rejects(EX.ask(s.db, { user: s.farmer, expert: 'vet', conv: 'conv-aaaa-3', text: 'سؤال', now: T0 + 3, cfg: CFG, fetchImpl: f }), 'RATE_LIMIT');
  EX.rate(s.db, s.farmer, msgs[1].id, 1);
  assert.throws(() => EX.rate(s.db, s.other, msgs[1].id, 1), (e) => e.code === 'NOT_FOUND');
  const st2 = EX.stats(s.db, s.ops, T0 + 5); assert.equal(st2.ratings[0].up, 1);
});

test('المهندس الزراعي الذكي: أدواته الزراعية، والإدارة توقفه وتشغّله، ولا يعمل دون مفتاح', async () => {
  const s = setup(), log = [], f = fakeAI(log);
  s.db.prepare('INSERT INTO cal_entries (crop,governorate,month_from,month_to,task,created_at) VALUES (?,?,?,?,?,?)').run('wheat', 'حلب', 11, 12, 'زراعة القمح البعل', T0);
  const r = await EX.ask(s.db, { user: s.farmer, expert: 'agri', conv: 'conv-bbbb-1', text: 'متى أزرع القمح؟', now: T0, cfg: CFG, fetchImpl: f });
  assert.equal(r.reply, 'جواب الخبير');
  assert.match(log[0].system, /المهندس الزراعي الذكي/); assert.ok(log[0].tools.some((t) => t.name === 'crop_calendar'));
  await rejects(EX.ask(s.db, { user: s.farmer, expert: 'agri', conv: 'conv-bbbb-2', text: 'x', now: T0, cfg: { ...CFG, key: '' }, fetchImpl: f }), 'UNAVAILABLE');
  assert.throws(() => EX.setEnabled(s.db, s.farmer, false, T0), (e) => e.code === 'FORBIDDEN');
  EX.setEnabled(s.db, s.admin, false, T0);
  await rejects(EX.ask(s.db, { user: s.farmer, expert: 'agri', conv: 'conv-bbbb-2', text: 'x', now: T0, cfg: CFG, fetchImpl: f }), 'UNAVAILABLE');
  EX.setEnabled(s.db, s.admin, true, T0); assert.equal(EX.enabled(s.db), true);
  // خطأ من الخدمة: رد مهذب دون انهيار
  const bad = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const r2 = await EX.ask(s.db, { user: s.farmer, expert: 'agri', conv: 'conv-bbbb-3', text: 'سؤال', now: T0, cfg: CFG, fetchImpl: bad });
  assert.match(r2.reply, /تعذّر/);
});
