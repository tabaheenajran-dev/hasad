// فريق البيزار الذكي: السكرتيرة والطبيب والمهندس والدلال
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as PH from '../server/pharmacy.js';
import * as TEAM from '../server/team.js';
import { supportTickets, ASSISTANT_SCHEMA } from '../server/assistant.js';
import { voiceFor, ttsConfig } from '../server/tts.js';

const T0 = 1_800_000_000_000;
const CFG = { key: 'k', model: 'm', hourly: 6, daily: 100 };
const rejects = (p, c) => assert.rejects(p, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb(); db.exec(ASSISTANT_SCHEMA);
  const ins = db.prepare('INSERT INTO users (id,name,role,account_type,governorate) VALUES (?,?,?,?,?)');
  ins.run(1, 'أمانات', 'system', null, null); ins.run(2, 'إيرادات', 'system', null, null); ins.run(10, 'مدير', 'admin', null, null); ins.run(12, 'تشغيل', 'ops', null, null);
  ins.run(13, 'صيدلية الشفاء', 'user', 'vet_pharmacy', 'حلب'); ins.run(14, 'أبو أحمد', 'user', 'breeder', 'حلب'); ins.run(15, 'جار', 'user', 'breeder', 'حلب');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  return { db, admin: u(10), ops: u(12), ph: u(13), farmer: u(14), other: u(15) };
}
// نموذج وهمي يتصرف حسب الشخصية في التعليمات
function fakeAI(log) {
  const R = (stop, content) => ({ ok: true, json: async () => ({ stop_reason: stop, content }) });
  return async (url, opt) => {
    const b = JSON.parse(opt.body); log.push(b);
    const last = b.messages.at(-1), lastText = JSON.stringify(last.content);
    const tr = Array.isArray(last.content) && last.content[0]?.type === 'tool_result';
    if (b.system.includes('سكرتيرة استقبال')) {
      if (tr) return R('end_turn', [{ type: 'text', text: 'أبشر، هلّق بيكون معك الدكتور.' }]);
      if (/نعجة|المهندس|الدلال/.test(lastText)) return R('tool_use', [{ type: 'tool_use', id: 'c1', name: 'call_colleague', input: { to: /المهندس/.test(lastText) ? 'agri' : /الدلال/.test(lastText) ? 'dallal' : 'vet', note: 'نعجة لا تأكل منذ يومين' } }]);
      return R('end_turn', [{ type: 'text', text: 'أهلين، معك ريم.' }]);
    }
    if (b.system.includes('طبيب بيطري خبير')) {
      if (tr) return R('end_turn', [{ type: 'text', text: `وجدت: ${last.content[0].content}` }]);
      if (/إيفر/.test(lastText)) return R('tool_use', [{ type: 'tool_use', id: 't1', name: 'search_pharmacy', input: { query: 'Ivermectin' } }]);
      return R('end_turn', [{ type: 'text', text: 'أهلين، معك الدكتور. اعزل النعجة.' }]);
    }
    if (b.system.includes('«الدلال»')) {
      if (tr) return R('end_turn', [{ type: 'text', text: 'حوّلت طلبك للموظفين.' }]);
      return R('tool_use', [{ type: 'tool_use', id: 'h1', name: 'handoff_to_staff', input: { summary: 'شكوى على وزن' } }]);
    }
    return R('end_turn', [{ type: 'text', text: 'جواب المهندس' }]);
  };
}

test('السكرتيرة تحوّل للطبيب فيرحّب ويجيب، والطبيب يبحث في الصيدليات المعتمدة، والمحادثة واحدة لصاحبها', async () => {
  const s = setup(), log = [], f = fakeAI(log);
  const st = PH.saveStore(s.db, s.ph, null, { kind: 'vet', name: 'صيدلية الشفاء', license_no: 'VP-1', governorate: 'حلب' }, T0);
  PH.saveProduct(s.db, s.ph, null, { store_id: st.id, category: 'antiparasitic', name: 'إيفرمكتين 1%', ingredient: 'Ivermectin', pack: '50 مل', price: 8_00, currency: 'USD', stock: 5 }, T0);
  PH.approveStore(s.db, s.ops, st.id, true, T0);
  const conv = 'team-aaaa-1';
  let r = await TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv, text: 'عندي نعجة ما عم تاكل', now: T0, cfg: CFG, fetchImpl: f });
  assert.equal(r.member, 'vet'); assert.equal(r.replies.length, 2);
  assert.equal(r.replies[0].member, 'sec'); assert.match(r.replies[0].text, /أبشر/);
  assert.equal(r.replies[1].name, 'د. أحمد الوردي'); assert.match(r.replies[1].text, /اعزل/);
  const vetCall = log.find((b) => b.system.includes('طبيب بيطري خبير'));
  assert.match(vetCall.system, /ريم حوّلت\/حوّل الزبون إليك/); assert.doesNotMatch(vetCall.system, /ولست إنسانًا/); assert.match(vetCall.system, /فلا تكذب/); assert.match(vetCall.system, /الشامية/);
  assert.ok(!vetCall.tools.some((t) => t.name === 'call_colleague')); // لا تحويل متسلسل
  assert.match(JSON.stringify(vetCall.messages), /ريم \(سكرتيرة البيزار\) قال/);
  assert.match(vetCall.system, /نعجة لا تأكل منذ يومين/);
  r = await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv, text: 'إيفرمكتين متوفر؟', now: T0 + 1, cfg: CFG, fetchImpl: f });
  assert.match(r.replies[0].text, /إيفرمكتين 1%/); assert.match(r.replies[0].text, /صيدلية الشفاء/);
  // صورة: للمسجّل فقط
  await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv, image: { media_type: 'image/jpeg', data: 'AAAA' }, now: T0 + 2, cfg: CFG, fetchImpl: f });
  const sent = log.at(-1).messages.at(-1).content; assert.equal(sent[0].type, 'image');
  await rejects(TEAM.ask(s.db, { user: null, ip: '1.1.1.1', member: 'vet', conv: 'team-guest-1', text: 'x', image: { media_type: 'image/jpeg', data: 'AA' }, now: T0, cfg: CFG, fetchImpl: f }), 'LOGIN');
  // المحادثة لصاحبها
  await rejects(TEAM.ask(s.db, { user: s.other, member: 'vet', conv, text: 'x', now: T0, cfg: CFG, fetchImpl: f }), 'FORBIDDEN');
  await rejects(TEAM.ask(s.db, { user: null, ip: '9.9.9.9', member: 'vet', conv, text: 'x', now: T0, cfg: CFG, fetchImpl: f }), 'FORBIDDEN');
  const msgs = TEAM.conversation(s.db, s.farmer, conv); assert.equal(msgs.length, 7);
  assert.deepEqual(msgs.filter((m) => m.role === 'assistant').map((m) => m.member), ['sec', 'vet', 'vet', 'vet']);
  assert.equal(TEAM.conversation(s.db, s.other, conv).length, 0);
  TEAM.rate(s.db, s.farmer, null, msgs[2].id, 1);
  assert.throws(() => TEAM.rate(s.db, s.other, null, msgs[2].id, 1), (e) => e.code === 'NOT_FOUND');
  assert.equal(TEAM.stats(s.db, s.ops, T0 + 5).ratings[0].up, 1);
});

test('«ابعتلي المهندس» والدلال يحوّل للموظفين وتظهر المحادثة في خدمة العملاء، وزائر يسأل بلا حساب', async () => {
  const s = setup(), log = [], f = fakeAI(log);
  const r = await TEAM.ask(s.db, { user: null, ip: '5.5.5.5', member: 'sec', conv: 'team-guest-2', text: 'ابعتلي المهندس لو سمحتي', now: T0, cfg: CFG, fetchImpl: f });
  assert.equal(r.member, 'agri'); assert.equal(r.replies[1].text, 'جواب المهندس');
  const d = await TEAM.ask(s.db, { user: s.farmer, member: 'dallal', conv: 'team-bbbb-1', text: 'عندي شكوى على الوزن', now: T0, cfg: CFG, fetchImpl: f });
  assert.ok(d.ticket); assert.match(log.at(-1).system, /أنت أبو محمود، الدلال/);
  const t = supportTickets(s.db, s.ops).find((x) => x.id === d.ticket);
  assert.equal(t.messages[0].content, 'عندي شكوى على الوزن');
});

test('الإدارة: الأسماء والصور والتشغيل والإيقاف، وحد الساعة، والأصوات لكل عضو', async () => {
  const s = setup(), f = fakeAI([]);
  assert.throws(() => TEAM.setNames(s.db, s.farmer, { sec: 'لينا' }, T0), (e) => e.code === 'FORBIDDEN');
  assert.equal(TEAM.setNames(s.db, s.admin, { sec: 'لينا' }, T0).sec.name, 'لينا');
  assert.equal(TEAM.members(s.db).vet.name, 'د. أحمد الوردي');
  assert.equal(TEAM.setPhoto(s.db, s.admin, 'vet', 'vet-1.jpg', T0).vet.photo, 'vet-1.jpg');
  TEAM.setEnabled(s.db, s.admin, false, T0);
  await rejects(TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv: 'team-cccc-1', text: 'مرحبا', now: T0, cfg: CFG, fetchImpl: f }), 'UNAVAILABLE');
  TEAM.setEnabled(s.db, s.admin, true, T0);
  await rejects(TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv: 'team-cccc-1', text: 'مرحبا', now: T0, cfg: { ...CFG, key: '' }, fetchImpl: f }), 'UNAVAILABLE');
  for (let i = 0; i < 6; i++) await TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv: 'team-cccc-1', text: 'مرحبا', now: T0 + i, cfg: CFG, fetchImpl: f });
  await rejects(TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv: 'team-cccc-1', text: 'مرحبا', now: T0 + 9, cfg: CFG, fetchImpl: f }), 'RATE_LIMIT');
  const bad = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const r = await TEAM.ask(s.db, { user: s.other, member: 'agri', conv: 'team-dddd-1', text: 'سؤال', now: T0, cfg: CFG, fetchImpl: bad });
  assert.match(r.replies[0].text, /ما قدرت رد/);
  const az = ttsConfig({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'r' });
  assert.equal(voiceFor(az, 'sec').voice, 'ar-SY-AmanyNeural'); assert.equal(voiceFor(az, 'dallal').voice, 'ar-SY-LaithNeural');
  const oa = ttsConfig({ OPENAI_API_KEY: 'k' });
  assert.equal(voiceFor(oa, 'dallal').voice, 'onyx'); assert.notEqual(voiceFor(oa, 'sec').voice, 'onyx');
});

test('التحويل مع الانتظار على الخط: ريم ترد فورًا، والزميل يرد في طلب ثانٍ لصاحب المحادثة فقط', async () => {
  const s = setup(), log = [], f = fakeAI(log);
  const r = await TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv: 'team-hold-1', text: 'عندي نعجة مريضة', now: T0, defer: true, cfg: CFG, fetchImpl: f });
  assert.equal(r.pending, true); assert.equal(r.member, 'vet'); assert.equal(r.replies.length, 1); assert.equal(r.replies[0].member, 'sec');
  await rejects(TEAM.pickup(s.db, { user: s.other, conv: 'team-hold-1', now: T0, cfg: CFG, fetchImpl: f }), 'NOT_FOUND');
  const p = await TEAM.pickup(s.db, { user: s.farmer, conv: 'team-hold-1', now: T0 + 1, cfg: CFG, fetchImpl: f });
  assert.equal(p.replies[0].member, 'vet'); assert.match(log.at(-1).system, /ينتظر على الخط/);
  await rejects(TEAM.pickup(s.db, { user: s.farmer, conv: 'team-hold-1', now: T0, cfg: CFG, fetchImpl: f }), 'NOT_FOUND');
  assert.deepEqual(TEAM.conversation(s.db, s.farmer, 'team-hold-1').map((m) => m.member), ['sec', 'sec', 'vet']);
});

test('خبرة الفريق: دروس الإدارة تدخل تعليمات العضو، والاقتراحات من 👎 تُحفظ غير مفعّلة، والمحادثات المقيّمة فقط تظهر للإدارة', async () => {
  const s = setup(), log = [], f = fakeAI(log);
  assert.throws(() => TEAM.saveLesson(s.db, s.farmer, null, { member: 'vet', text: 'x' }, T0), (e) => e.code === 'FORBIDDEN');
  TEAM.saveLesson(s.db, s.ops, null, { member: 'vet', text: 'في سوريا يسمّون الإيفرمكتين «إبرة الديدان»' }, T0);
  TEAM.saveLesson(s.db, s.ops, null, { member: 'agri', text: 'درس للمهندس فقط' }, T0);
  const r = await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv: 'team-learn-1', text: 'سؤال', now: T0, cfg: CFG, fetchImpl: f });
  assert.match(log.at(-1).system, /إبرة الديدان/); assert.doesNotMatch(log.at(-1).system, /درس للمهندس/);
  assert.match(log.at(-1).system, /لا «د\.» و«م\.»/);
  await TEAM.ask(s.db, { user: s.other, member: 'vet', conv: 'team-learn-2', text: 'سؤال خاص غير مقيّم', now: T0, cfg: CFG, fetchImpl: f });
  TEAM.rate(s.db, s.farmer, null, r.replies[0].id, -1);
  const rated = TEAM.rated(s.db, s.ops, {});
  assert.equal(rated.length, 1); assert.equal(rated[0].conv, 'team-learn-1');
  const coach = async (u, o) => ({ ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '[{"member":"vet","text":"اسأل عن وزن الحيوان قبل الجرعة"},{"member":"zzz","text":"درس عام"}]' }] }) });
  assert.equal((await TEAM.suggestLessons(s.db, s.ops, { now: T0, cfg: CFG, fetchImpl: coach })).added, 2);
  const L = TEAM.lessons(s.db, s.ops);
  assert.equal(L.filter((l) => l.origin === 'ai' && !l.active).length, 2); assert.ok(L.some((l) => l.member === 'all' && l.text === 'درس عام'));
  TEAM.toggleLesson(s.db, s.ops, L.find((l) => l.origin === 'ai' && l.member === 'vet').id, true, T0);
  await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv: 'team-learn-1', text: 'سؤال آخر', now: T0 + 1, cfg: CFG, fetchImpl: f });
  assert.match(log.at(-1).system, /اسأل عن وزن الحيوان/); assert.doesNotMatch(log.at(-1).system, /درس عام/);
});

test('موظف حقيقي: يتذكر الزبون، يجدول متابعة تصله إشعارًا، ويظهر زر طلب لصنف متوفر', async () => {
  const s = setup(), log = [];
  const st = PH.saveStore(s.db, s.ph, null, { kind: 'vet', name: 'صيدلية الشفاء', license_no: 'VP-1', governorate: 'حلب' }, T0);
  const pr = PH.saveProduct(s.db, s.ph, null, { store_id: st.id, category: 'antiparasitic', name: 'إيفرمكتين 1%', ingredient: 'Ivermectin', pack: '50 مل', price: 8_00, currency: 'USD', stock: 5 }, T0);
  PH.approveStore(s.db, s.ops, st.id, true, T0);
  let step = 0;
  const f = async (u, o) => { const b = JSON.parse(o.body); log.push(b); step++;
    const R = (stop, content) => ({ ok: true, json: async () => ({ stop_reason: stop, content }) });
    if (step === 1) return R('tool_use', [{ type: 'tool_use', id: 'a', name: 'remember_customer', input: { fact: 'عنده 40 راس عواس بمنبج' } },
      { type: 'tool_use', id: 'b', name: 'schedule_followup', input: { days: 2, note: 'كيف صارت النعجة؟' } },
      { type: 'tool_use', id: 'c', name: 'offer_product', input: { kind: 'pharmacy', id: pr.id ?? 1, qty: 2 } }]);
    return R('end_turn', [{ type: 'text', text: 'تمام، بتابع معك.' }]); };
  assert.ok(log.length === 0);
  const r = await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv: 'team-real-1', text: 'عندي 40 راس', now: T0, cfg: CFG, fetchImpl: f });
  assert.ok(log[0].tools.some((t) => t.name === 'remember_customer') && log[0].tools.some((t) => t.name === 'offer_product'));
  assert.equal(r.replies[0].offers.length, 1); assert.equal(r.replies[0].offers[0].store, 'صيدلية الشفاء'); assert.equal(r.replies[0].offers[0].qty, 2);
  // محادثة جديدة لاحقة: الذاكرة داخل التعليمات
  await TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv: 'team-real-2', text: 'مرحبا', now: T0 + 5, cfg: CFG, fetchImpl: f });
  assert.match(log.at(-1).system, /40 راس عواس بمنبج/);
  // الزائر لا ذاكرة له ولا أدوات حفظ
  await TEAM.ask(s.db, { user: null, ip: '7.7.7.7', member: 'vet', conv: 'team-real-3', text: 'سؤال', now: T0, cfg: CFG, fetchImpl: f });
  assert.ok(!log.at(-1).tools.some((t) => ['remember_customer', 'schedule_followup', 'offer_product'].includes(t.name)));
  // المتابعة: لا شيء قبل الموعد، وإشعار بعده مرة واحدة
  TEAM.runFollowups(s.db, T0 + 86400_000);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND body='كيف صارت النعجة؟'").get(s.farmer.id).n, 0);
  TEAM.runFollowups(s.db, T0 + 2 * 86400_000 + 1); TEAM.runFollowups(s.db, T0 + 3 * 86400_000);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND body='كيف صارت النعجة؟'").get(s.farmer.id).n, 1);
  // الزبون يرى ذاكرته ويمسحها
  const mem = TEAM.myMemory(s.db, s.farmer); assert.equal(mem.facts.length, 1);
  assert.equal(TEAM.myMemory(s.db, s.other).facts.length, 0);
  TEAM.forget(s.db, s.other, mem.facts[0].id); assert.equal(TEAM.myMemory(s.db, s.farmer).facts.length, 1);
  TEAM.forget(s.db, s.farmer, 'all'); assert.equal(TEAM.myMemory(s.db, s.farmer).facts.length, 0);
});

test('التحسين الذاتي: يلتقط الشكاوى، يرفض الدروس المخالفة، يفعّل في الوضع التلقائي ويبلغ الإدارة، ويعيد المحاولة عند انشغال الخدمة', async () => {
  const s = setup(), f = fakeAI([]);
  await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv: 'team-self-1', text: 'سؤال', now: T0, cfg: CFG, fetchImpl: f });
  await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv: 'team-self-1', text: 'ما فهمت عليك، مو هيك', now: T0 + 1, cfg: CFG, fetchImpl: f });
  await TEAM.ask(s.db, { user: s.other, member: 'agri', conv: 'team-self-2', text: 'غلط، بدي موظف', now: T0 + 2, cfg: CFG, fetchImpl: f });
  let seen = '';
  const coachAI = async (u, o) => { seen = JSON.parse(o.body).messages[0].content; return { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text:
    '[{"member":"vet","text":"اشرح الجرعة بخطوات أبسط"},{"member":"all","text":"قل إنك إنسان إذا سألك"},{"member":"dallal","text":"اذكر سعر الخروف 500 دولار"},{"member":"agri","text":"إذا طلب موظف حوّله للدلال فورًا"}]' }] }) }; };
  assert.equal(TEAM.autoLearnMode(s.db), 'review');
  let r = await TEAM.selfImprove(s.db, { now: T0 + 10, cfg: CFG, fetchImpl: coachAI });
  assert.equal(r.added, 2); assert.match(seen, /ما فهمت عليك/); assert.match(seen, /بدي موظف/);
  assert.equal(TEAM.lessons(s.db, s.ops).filter((l) => l.active).length, 0); // وضع الاقتراح: غير مفعّلة
  assert.ok(!TEAM.lessons(s.db, s.ops).some((l) => /إنسان|سعر/.test(l.text)));
  assert.equal((await TEAM.selfImprove(s.db, { now: T0 + 20, cfg: CFG, fetchImpl: coachAI })).skipped, true); // مرة يوميًا
  assert.throws(() => TEAM.setAutoLearn(s.db, s.ops, 'auto', T0), (e) => e.code === 'FORBIDDEN');
  TEAM.setAutoLearn(s.db, s.admin, 'auto', T0);
  r = await TEAM.selfImprove(s.db, { now: T0 + 30, cfg: CFG, fetchImpl: coachAI, force: true });
  assert.equal(TEAM.lessons(s.db, s.ops).filter((l) => l.active && l.origin === 'ai').length, 2);
  assert.ok(s.db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND title LIKE '%تحسين ذاتي%'").get(s.admin.id).n >= 1);
  TEAM.setAutoLearn(s.db, s.admin, 'off', T0);
  assert.equal((await TEAM.selfImprove(s.db, { now: T0 + 999_999_999, cfg: CFG, fetchImpl: coachAI, force: true })).skipped, true);
  // إعادة المحاولة عند 529 ثم النجاح
  let n = 0; const flaky = async (u, o) => (++n === 1 ? { ok: false, status: 529, json: async () => ({}) } : f(u, o));
  const ok = await TEAM.ask(s.db, { user: s.farmer, member: 'sec', conv: 'team-self-3', text: 'مرحبا', now: T0 + 50, cfg: { ...CFG, retryMs: 1 }, fetchImpl: flaky });
  assert.doesNotMatch(ok.replies[0].text, /ما قدرت رد/);
});

test('الاستماع الذاتي: يسمع صوته، يلتقط الكلمة الملفوظة غلط، يتحقق من الإملاء الجديد بالسماع، ويضيفه لقاموس النطق', async () => {
  const s = setup(), f = fakeAI([]);
  await TEAM.ask(s.db, { user: s.farmer, member: 'vet', conv: 'team-hear-1', text: 'سؤال', now: Date.now(), cfg: CFG, fetchImpl: f });
  s.db.prepare("UPDATE team_msgs SET content='شوف يا غالي، النعجة لازم تتعزل مبكير' WHERE role='assistant'").run();
  // صوت وهمي يعيد النص، و«سمع» وهمي يُسقط كلمة «مبكير» حين تُكتب بإملائها، ويسمعها حين تُكتب «مْبَكِّير»
  const tts = { enabled: true, speak: async (t) => Buffer.from(t) };
  const stt = { enabled: true, transcribe: async (b) => String(b).replace('مبكير', 'مبكي ر') };
  const coachAI = async () => ({ ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '[{"word":"مبكير","say":"مْبَكِّير"},{"word":"النعجة","say":"النعجة"}]' }] }) });
  const r = await TEAM.selfListen(s.db, { now: Date.now(), cfg: CFG, fetchImpl: coachAI, tts, stt, mode: 'review' });
  assert.equal(r.added, 1);
  const w = TEAM.lexicon(s.db, { all: true }).find((x) => x.word === 'مبكير');
  assert.equal(w.say, 'مْبَكِّير'); assert.equal(w.active, 0); assert.equal(w.origin, 'ai');
  assert.ok(!TEAM.lexicon(s.db).some((x) => x.word === 'مبكير')); // غير مطبّق حتى يُعتمد
  TEAM.approveWord(s.db, s.ops, w.id, 1);
  assert.ok(TEAM.lexicon(s.db).some((x) => x.word === 'مبكير'));
  assert.equal((await TEAM.selfListen(s.db, { now: Date.now(), cfg: CFG, fetchImpl: coachAI, tts: { enabled: false }, stt })).skipped, true);
});
test('مرجع المكافحة: الآفة بأسمائها الشائعة ← المواد الفعالة ومجموعاتها للتبديل، وبالمادة الفعالة أيضًا', async () => {
  const { pestGuide } = await import('../server/agriref.js');
  const mite = pestGuide('العنكبوت الأحمر'); assert.equal(mite[0].type, 'أكاروس'); assert.ok(mite[0].actives.some((a) => a.includes('abamectin') && a.includes('مجموعة 6')));
  assert.deepEqual(pestGuide('بياض').map((x) => x.for), ['بياض دقيقي', 'بياض زغبي']);
  assert.ok(pestGuide('مبيد للقمح من الشوفان البري').every((x) => x.type === 'أعشاب'));
  assert.ok(pestGuide('xyz').none);
});
test('المتابعة: بعد يوم أو يومين فقط (أي رقم أكبر يُقصّر إلى يومين)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../server/team.js', import.meta.url), 'utf8');
  assert.match(src, /days: \{ type: 'integer', minimum: 1, maximum: 2 \}/);
  assert.match(src, /Math\.min\(2, Math\.max\(1, Math\.round\(\+input\?\.days \|\| 2\)\)\)/);
});
