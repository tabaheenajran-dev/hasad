// الطبيب البيطري والمهندس الزراعي بالذكاء الاصطناعي: يجيبان المربّي والمزارع عن أسئلته، ويفهمان صورة الحيوان أو النبات،
// ويدلّان على الدواء والعلف والمبيد المتوفر فعلًا في صيدليات البيزار ومراكزه. لا يحلّان محل المعاينة، وينبّهان إلى الحالات الطارئة.
// المفتاح على الخادم فقط (ANTHROPIC_API_KEY)، والمحادثات لا يراها إلا صاحبها.
import * as d from './domain.js';
import { callClaude } from './assistant.js';
import { one, all, run, fail, need, txt, isManage, setting, setSetting } from './xcommon.js';

export const EXPERTS = { vet: 'الطبيب البيطري الذكي', agri: 'المهندس الزراعي الذكي' };
export function expertConfig(env = process.env) {
  return { key: env.ANTHROPIC_API_KEY || '', model: env.EXPERT_MODEL || 'claude-sonnet-5-5', hourly: +(env.EXPERT_HOURLY_LIMIT || 20), daily: +(env.EXPERT_DAILY_LIMIT || 1500) };
}
export const enabled = (db) => setting(db, 'ai_experts_off') !== 1;
export function setEnabled(db, actor, on, now) { d.requireRole(actor, 'admin'); setSetting(db, 'ai_experts_off', on ? null : 1); d.audit(db, actor, 'experts.toggle', 'settings', null, { on }, now); return { on: enabled(db) }; }

const COMMON = `تكتب بالعربية الفصحى السهلة القريبة من لهجة الريف السوري، بجمل قصيرة واضحة، وبلا مصطلحات معقدة إلا مع شرحها. المستخدم مربٍّ أو مزارع في سوريا داخل تطبيق «البيزار».
قواعد ثابتة:
- اسأل سؤالًا أو سؤالين قبل الحكم إن نقصت معلومات مهمة (العمر، العدد، منذ متى، الأعراض، المحصول، المرحلة، الطقس).
- لا تجزم بتشخيص من وصف أو صورة؛ اذكر الاحتمالات الأرجح وكيف يُفرّق بينها، وما يؤكدها (فحص، تحليل، مختبر).
- إن كانت الحالة طارئة أو تهدد الحياة أو القطيع أو المحصول كله فقل ذلك في أول سطر، وانصح بطبيب أو مهندس يعاين في أقرب وقت.
- أسماء الأدوية والمبيدات: اذكر المادة الفعالة أولًا ثم أمثلة تجارية شائعة إن عرفتها، والجرعة كما في النشرة الرسمية مع التنبيه إلى قراءة النشرة والالتزام بها. لا تخترع منتجات.
- لا تذكر أسعارًا أو توفّرًا من عندك. للتوفّر والسعر استعمل الأدوات التي تبحث في صيدليات البيزار ومراكزه، واذكر النتيجة كما هي.
- أنت مساعد ذكاء اصطناعي، لا تحلّ محل المعاينة الفعلية. قل ذلك باختصار عند إعطاء علاج، لا في كل رسالة.
- لا تجب عن صحة البشر أو أدويتهم؛ وجّه لطبيب بشري. وإن كان المرض قد ينتقل إلى الإنسان فنبّه إلى الوقاية.
- إن خرج السؤال عن تخصصك فقل ذلك باختصار ودلّه على الزميل الآخر في التطبيق إن كان مناسبًا.
- اختصر: فقرات قصيرة ونقاط مرقّمة للخطوات، ولا تتجاوز ما يحتاجه السؤال.`;
const PROMPTS = {
  vet: `أنت «الطبيب البيطري الذكي» في تطبيق البيزار: خبير في صحة وتغذية وتربية الأغنام (خاصة العواس) والماعز (الشامي والجبلي) والأبقار والعجول والإبل في البيئة السورية.
تساعد في: تشخيص الأعراض وما تراه في الصور، الإسعافات الأولية، الأدوية البيطرية وجرعاتها بحسب الوزن وطريقة إعطائها وفترة السحب قبل الذبح أو بيع الحليب، برامج التلقيح ومواعيدها، مكافحة الطفيليات الداخلية والخارجية، الولادة ومشاكلها والعناية بالمواليد، التغذية وتركيب الخلطات العلفية وحساب الكميات حسب الوزن والمرحلة (تسمين، حمل، حلابة)، الحظائر والتهوية والماء، والأمن الحيوي.
تنبيهات خاصة بك:
- الأمراض الواجب الإبلاغ عنها (الحمى القلاعية، طاعون المجترات الصغيرة، جدري الأغنام والماعز، الجمرة الخبيثة، البروسيلا، داء الكلب): انصح بالعزل فورًا وإبلاغ دائرة الصحة الحيوانية أو الطبيب البيطري الرسمي في المنطقة.
- المضادات الحيوية: لا تنصح بها دون سبب واضح، واذكر إكمال المدة وفترة السحب، وحذّر من الاستعمال العشوائي.
- البروسيلا والجمرة والكلب تنتقل للإنسان: نبّه إلى غلي الحليب، والقفازات عند الولادة، وعدم ذبح الحيوان المريض أو أكله.
- أدوات متاحة لك: البحث في صيدليات البيزار البيطرية، والبحث في الأعلاف المتوفرة في مراكز البيزار، وملخص دفتر قطيع المستخدم إن كان يستعمل «دفتر المربّي».`,
  agri: `أنت «المهندس الزراعي الذكي» في تطبيق البيزار: خبير في زراعة القمح والشعير والعدس والحمّص والقطن والزيتون والأشجار المثمرة والخضار والبيوت البلاستيكية والمراعي والأعلاف الخضراء في البيئة السورية (البعل والمروي، ومناطق الاستقرار الزراعي).
تساعد في: مواعيد الزراعة والبذار ومعدلات البذار، تحضير التربة، التسميد وحساب الكميات للدونم بحسب المحصول والمرحلة وتحليل التربة إن وُجد، الري وجدولته وحاجة المحصول للماء، تشخيص الآفات والأمراض ونقص العناصر من الوصف أو الصورة، المكافحة المتكاملة، المبيدات (المادة الفعالة، التركيز، المعدل، فترة الأمان قبل الحصاد، وسائل الحماية الشخصية)، الحصاد والتخزين، والصقيع والجفاف وكيف يُحمى المحصول.
تنبيهات خاصة بك:
- المبيدات: قدّم المكافحة الزراعية والحيوية قبل الكيميائية حين تكفي، واذكر فترة الأمان، والكمامة والقفازات، وعدم الرش وقت الرياح أو قرب خلايا النحل وقت الإزهار، وعدم خلط مبيدات دون معرفة توافقها. لا تنصح بمبيد محظور.
- لا تعطِ نسبًا أو معدلات خارج المعتاد في النشرات الإرشادية؛ وإن لم تتأكد فقل ذلك.
- أدوات متاحة لك: البحث في صيدليات البيزار الزراعية (مبيدات وأسمدة وبذور)، وتقويم المزارع المنشور في البيزار لمحافظة المستخدم.`,
};

const TOOLS = {
  vet: [
    { name: 'search_pharmacy', description: 'ابحث في أصناف الصيدليات البيطرية المعتمدة في البيزار (أدوية، لقاحات، مضادات طفيليات، فيتامينات). يرجع الاسم والمادة الفعالة والعبوة والسعر والصيدلية ومحافظتها وإن كان يُصرف بوصفة.', input_schema: { type: 'object', properties: { query: { type: 'string', description: 'اسم الدواء أو المادة الفعالة أو الغرض' } }, required: ['query'] } },
    { name: 'search_feed', description: 'ابحث في الأعلاف والحبوب المتوفرة الآن في مراكز البيزار، بالسعر والمركز.', input_schema: { type: 'object', properties: { query: { type: 'string', description: 'مثل شعير، نخالة، كسبة، علف تسمين' } }, required: ['query'] } },
    { name: 'my_herd', description: 'ملخص دفتر قطيع المستخدم في البيزار: عدد الرؤوس بالنوع، الولادات والنفوق هذا العام، آخر اللقاحات والعلاجات والمواعيد القادمة.', input_schema: { type: 'object', properties: {} } },
  ],
  agri: [
    { name: 'search_pharmacy', description: 'ابحث في أصناف الصيدليات الزراعية المعتمدة في البيزار (مبيدات، أسمدة، بذور، منظمات نمو). يرجع الاسم والمادة الفعالة والعبوة والسعر والصيدلية ومحافظتها.', input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    { name: 'crop_calendar', description: 'مواعيد الأعمال الزراعية المنشورة في تقويم البيزار لمحافظة المستخدم (أو كل المحافظات)، مع مصدرها.', input_schema: { type: 'object', properties: { crop: { type: 'string', description: 'اختياري: wheat, barley, olive, cotton, lentil, chickpea, vegetables, fruit, pasture' } } } },
  ],
};
const money = (db, p, c) => d.moneyText(db, p, c);
function runTool(db, expert, name, input, user) {
  const q = `%${String(input?.query ?? '').trim().slice(0, 60)}%`;
  if (name === 'search_pharmacy') {
    const gov = one(db, 'SELECT governorate FROM users WHERE id=?', user.id)?.governorate;
    const rows = all(db, `SELECT p.name, p.ingredient, p.pack, p.price, p.currency, p.rx, p.withdrawal, p.stock, s.name store, s.governorate, s.village FROM ph_products p JOIN ph_stores s ON s.id=p.store_id
      WHERE s.kind=? AND s.approved=1 AND s.active=1 AND p.active=1 AND (p.stock IS NULL OR p.stock>0) AND (p.name LIKE ? OR p.ingredient LIKE ? OR p.usage LIKE ? OR p.category LIKE ?)
      ORDER BY (s.governorate=?) DESC, p.price LIMIT 8`, expert, q, q, q, q, gov ?? '');
    return rows.length ? rows.map((r) => ({ ...r, price: money(db, r.price, r.currency), currency: undefined, rx: !!r.rx, link: '#/pharmacy' })) : { none: 'لا يتوفر صنف مطابق في صيدليات البيزار الآن.' };
  }
  if (name === 'search_feed') {
    const rows = all(db, `SELECT s.product, s.price, s.currency, s.unit, s.bag_kg, s.bags, c.name center FROM feed_stock s JOIN feed_centers c ON c.id=s.center_id WHERE c.active=1 AND s.bags>0 AND s.product LIKE ? ORDER BY s.price LIMIT 8`, q);
    return rows.length ? rows.map((r) => ({ product: r.product, price: `${money(db, r.price, r.currency)} ${r.unit === 'ton' ? 'للطن' : `للكيس ${r.bag_kg} كغ`}`, available: r.bags, center: r.center, link: '#/feed' })) : { none: 'لا يتوفر صنف مطابق في مراكز البيزار الآن.' };
  }
  if (name === 'my_herd') {
    const alive = all(db, "SELECT species, COUNT(*) n FROM herd_animals WHERE owner_id=? AND status='alive' GROUP BY species", user.id);
    const ev = all(db, "SELECT kind, product, at, head_count, next_due FROM herd_events WHERE owner_id=? AND kind IN ('vaccine','treatment','death','birth') ORDER BY at DESC LIMIT 15", user.id)
      .map((e) => ({ ...e, at: new Date(e.at).toISOString().slice(0, 10), next_due: e.next_due ? new Date(e.next_due).toISOString().slice(0, 10) : null }));
    return alive.length || ev.length ? { alive, recent: ev } : { none: 'لا يستعمل المستخدم «دفتر المربّي» بعد.' };
  }
  if (name === 'crop_calendar') {
    const gov = one(db, 'SELECT governorate FROM cal_subs WHERE user_id=?', user.id)?.governorate ?? one(db, 'SELECT governorate FROM users WHERE id=?', user.id)?.governorate;
    const rows = all(db, `SELECT crop, governorate, month_from, month_to, task, note, source FROM cal_entries WHERE (governorate IS NULL OR governorate=?) ${input?.crop ? 'AND crop=?' : ''} LIMIT 40`, gov ?? '', ...(input?.crop ? [input.crop] : []));
    return rows.length ? { governorate: gov ?? null, entries: rows } : { none: 'التقويم فارغ لهذه المحافظة بعد.' };
  }
  return { error: 'أداة غير معروفة' };
}

// سؤال جديد ← رد الخبير. الصورة (إن وُجدت) تُرسل للنموذج ولا تُحفظ
export async function ask(db, { user, expert, conv, text, image, now, cfg = expertConfig(), fetchImpl = fetch }) {
  d.requireUser(user);
  need(expert in EXPERTS, 'INVALID', 'اختر الطبيب أو المهندس.');
  if (!cfg.key) fail('UNAVAILABLE', 'الخبير الذكي غير مفعّل بعد.', 503);
  need(enabled(db), 'UNAVAILABLE', 'أوقفت الإدارة الخبير الذكي مؤقتًا.', 503);
  need(/^[A-Za-z0-9-]{8,64}$/.test(String(conv || '')), 'INVALID', 'رقم المحادثة غير صحيح');
  const t = txt(text, 2000) ?? (image ? 'ماذا ترى في هذه الصورة؟' : null);
  need(t, 'INVALID', 'اكتب سؤالك.');
  const owner = one(db, 'SELECT user_id, expert FROM exp_msgs WHERE conv=? ORDER BY id LIMIT 1', conv);
  need(!owner || (owner.user_id === user.id && owner.expert === expert), 'FORBIDDEN', 'ابدأ محادثة جديدة.', 403);
  let img = null;
  if (image) {
    const mt = String(image.media_type || ''), data = String(image.data || '');
    need(['image/jpeg', 'image/png', 'image/webp'].includes(mt) && /^[A-Za-z0-9+/=]+$/.test(data) && data.length < 2_800_000, 'INVALID', 'الصورة غير صالحة أو كبيرة جدًا.');
    img = { type: 'image', source: { type: 'base64', media_type: mt, data } };
  }
  if (!isManage(user)) {
    need(one(db, "SELECT COUNT(*) n FROM exp_msgs WHERE user_id=? AND role='user' AND created_at>?", user.id, now - 3600_000).n < cfg.hourly, 'RATE_LIMIT', 'وصلت حد الأسئلة في الساعة. حاول بعد قليل.', 429);
    need(one(db, "SELECT COUNT(*) n FROM exp_msgs WHERE role='user' AND created_at>?", now - 86400_000).n < cfg.daily, 'RATE_LIMIT', 'الخبير مشغول اليوم. حاول غدًا.', 429);
  }
  const history = all(db, 'SELECT role, content, has_image FROM exp_msgs WHERE conv=? ORDER BY id DESC LIMIT 12', conv).reverse();
  run(db, 'INSERT INTO exp_msgs (user_id,expert,conv,role,content,has_image,created_at) VALUES (?,?,?,?,?,?,?)', user.id, expert, conv, 'user', t, img ? 1 : 0, now);
  const messages = history.map((m) => ({ role: m.role, content: m.has_image && m.role === 'user' ? `${m.content}\n(أرسل صورة في هذه الرسالة)` : m.content }));
  while (messages.length && messages[0].role !== 'user') messages.shift();
  messages.push({ role: 'user', content: img ? [img, { type: 'text', text: t }] : t });
  const name = one(db, 'SELECT name FROM users WHERE id=?', user.id)?.name;
  const system = `${PROMPTS[expert]}\n\n${COMMON}\nاسم المستخدم: ${name ?? 'غير معروف'}. اليوم ${new Date(now).toISOString().slice(0, 10)}.`;
  let reply = '';
  try {
    for (let round = 0; round < 5; round++) {
      const res = await callClaude(cfg, { model: cfg.model, max_tokens: 1500, system, tools: TOOLS[expert], messages }, fetchImpl);
      const blocks = res.content || [];
      reply = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      const uses = blocks.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) break;
      messages.push({ role: 'assistant', content: blocks });
      messages.push({ role: 'user', content: uses.map((u) => { let out; try { out = runTool(db, expert, u.name, u.input, user); } catch (e) { out = { error: e.message }; } return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out) }; }) });
    }
  } catch (e) {
    console.error('expert:', e.status || '', e.message);
    reply = 'تعذّر عليّ الرد الآن. حاول بعد قليل. وإن كانت الحالة طارئة فاتصل بأقرب طبيب أو مهندس.';
  }
  if (!reply) reply = 'لم أفهم سؤالك تمامًا، هل توضّحه أكثر؟';
  const id = Number(run(db, 'INSERT INTO exp_msgs (user_id,expert,conv,role,content,created_at) VALUES (?,?,?,?,?,?)', user.id, expert, conv, 'assistant', reply, now).lastInsertRowid);
  return { id, reply };
}
export function rate(db, user, id, stars) {
  const m = one(db, "SELECT * FROM exp_msgs WHERE id=? AND role='assistant'", id);
  need(m && user && m.user_id === user.id, 'NOT_FOUND', 'غير موجود', 404);
  need([1, -1].includes(stars), 'INVALID', 'قيّم بمفيد أو غير مفيد.');
  run(db, 'UPDATE exp_msgs SET rating=? WHERE id=?', stars, id);
  return { ok: true };
}
// محادثات المستخدم: آخرها أولًا، ومحتوى محادثة واحدة
export function conversations(db, user, expert) {
  d.requireUser(user);
  return all(db, `SELECT conv, MIN(created_at) started, MAX(created_at) last, (SELECT content FROM exp_msgs x WHERE x.conv=m.conv AND x.role='user' ORDER BY id LIMIT 1) first
    FROM exp_msgs m WHERE user_id=? AND expert=? GROUP BY conv ORDER BY last DESC LIMIT 30`, user.id, expert);
}
export function conversation(db, user, conv) {
  d.requireUser(user);
  return all(db, 'SELECT id, role, content, has_image, rating, created_at FROM exp_msgs WHERE conv=? AND user_id=? ORDER BY id', conv, user.id);
}
// للإدارة: الاستعمال والتقييمات (دون قراءة المحادثات)
export function stats(db, actor, now) {
  d.requireRole(actor, 'manage');
  return { on: enabled(db), today: all(db, "SELECT expert, COUNT(*) n FROM exp_msgs WHERE role='user' AND created_at>? GROUP BY expert", now - 86400_000),
    users: one(db, "SELECT COUNT(DISTINCT user_id) n FROM exp_msgs WHERE created_at>?", now - 30 * 86400_000).n,
    ratings: all(db, "SELECT expert, SUM(rating=1) up, SUM(rating=-1) down FROM exp_msgs WHERE rating IS NOT NULL GROUP BY expert") };
}
