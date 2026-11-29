// عقد المشاركة: لكل فرصة عقد مكتوب من بياناتها، يقرؤه المشارك ويوقّعه إلكترونيًا برمز يصل إلى جواله قبل أن يحجز حصصًا.
// يُحفظ نص العقد كما وُقِّع، ببصمته (SHA-256)، ووقت التوقيع والرقم والجهاز، ورقم عقد ورمز تحقق.
// خدمة التوثيق لدى الكاتب بالعدل: يطلبها المشارك، وتتابعها الإدارة حتى تسجّل رقم التوثيق.
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import * as d from './domain.js';

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
const sha = (s) => createHash('sha256').update(s).digest('hex');
export const VERSION = 'v1';
const nf = (n) => Number(n).toLocaleString('en-US');
const money = (minor, cur) => `${nf(minor / 100)} ${cur === 'USD' ? 'دولار أمريكي' : cur}`;
const maskPhone = (p) => (p ? `${p.slice(0, 4)}****${p.slice(-3)}` : '—');

function oppRow(db, oppId) {
  return one(db, `SELECT o.*, a.code asset_code, a.kind asset_kind, a.title asset_title, a.quantity_milli, a.unit, a.location
    FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE o.id=?`, oppId) ?? fail('NOT_FOUND', 'الفرصة غير موجودة', 404);
}

// بنود العقد من بيانات الفرصة. party: بيانات المشارك، أو null لنموذج العقد العام
export function contractArticles(db, o, party) {
  const qty = o.quantity_milli != null ? `${nf(o.quantity_milli / 1000)} ${o.unit || ''}`.trim() : '';
  const fat = one(db, 'SELECT * FROM opp_fatten WHERE opportunity_id=?', o.id);
  const salam = one(db, 'SELECT * FROM salam_terms WHERE opportunity_id=?', o.id);
  const A = [];
  A.push(['موضوع العقد', `يشترك الطرف الثاني مع غيره من المشاركين في ملكية الأصل «${o.asset_title}» رمز ${o.asset_code}${qty ? `، وكميته ${qty}` : ''}، ومكانه ${o.location || 'مركز التجميع'}، ملكيةً على الشيوع بعدد الحصص التي يؤكدها في المنصة، من أصل ${nf(o.shares_total)} حصة، وسعر الحصة الواحدة ${money(o.share_price, o.currency)}.`]);
  A.push(['إثبات الحصص', 'عدد الحصص المعتمد هو المسجّل باسم الطرف الثاني في المنصة بعد تأكيد الدفع. يصدر له بها شهادة ملكية تحمل رقم هذا العقد ورقمًا تسلسليًا ورمز تحقق، ويُتحقق منها في صفحة التحقق العامة. إن تغيّر عدد حصصه بالبيع أو الشراء تصدر شهادة جديدة وتُلغى السابقة.']);
  A.push(['التوكيل', `يوكّل الطرف الثاني الطرف الأول (${o.manager}) بشراء الأصل باسم المشاركين، ووزنه وفحصه وحفظه وتأمين ما يلزمه، ثم بيعه بطريقة: ${o.sale_method}. ويبقى التوكيل قائمًا حتى بيع الأصل وتوزيع صافي حصيلته، ولا يتصرف الطرف الأول في الأصل لغير مصلحة المشاركين.`]);
  A.push(['الأموال', `يُودع ثمن الحصص في حساب أمانات منفصل عن أموال المنصة، ولا يُصرف إلا في شراء الأصل ومصاريفه الموثقة بفواتير وإثباتات تُنشر في صفحة الفرصة. ${o.if_not_funded}`]);
  A.push(['المصاريف والرسوم', `تُقدَّر مصاريف الأصل بنحو ${money(o.est_expenses, o.currency)}، وتُحسب المصاريف الفعلية الموثقة عند التسوية. يتقاضى الطرف الأول رسومًا نسبتها ${(o.fee_bps / 100).toLocaleString('en-US')}٪ من حصيلة البيع، لا غير.`]);
  A.push(['التوزيع', o.distribution_rule]);
  A.push(['المخاطر', 'العائد المعروض في صفحة الفرصة تقدير مبني على أسعار السوق، وليس مضمونًا. إن بيع الأصل بأقل من تكلفته ومصاريفه يتحمل كل مشارك الخسارة بنسبة حصصه، ولا يضمن الطرف الأول رأس المال إلا عن تعدٍّ منه أو تقصير.']);
  if (fat) A.push(['أحكام المواشي', `النفوق المقبول ${(fat.allow_mort_bps / 100).toLocaleString('en-US')}٪ من عدد الرؤوس يتحمله المشاركون. ما زاد عليه ${fat.excess_cover === 'operator' ? 'يعوّضه الطرف الأول' : fat.excess_cover === 'insurance' ? `تعوّضه شركة التأمين${fat.insurer ? ` ${fat.insurer}` : ''}` : 'يتحمله المشاركون'}. لا يُقبل نفوق إلا بتقرير طبيب بيطري يذكر السبب، ويُفحص القطيع بشهادة بيطرية عند الشراء وعند البيع.`]);
  if (salam) A.push(['أحكام السَّلَم', `الأصل محصول ${salam.crop} (${salam.grade}) يُسلَّم مستقبلًا بعقد سَلَم مع المزارع ${salam.farmer_name}: الثمن مدفوع مقدمًا، والتسليم في ${salam.delivery_place} بين ${new Date(salam.delivery_from).toISOString().slice(0, 10)} و${new Date(salam.delivery_to).toISOString().slice(0, 10)}. إن نقص التسليم يُعوَّض النقص من الضمان وفق شروط السَّلَم المنشورة في صفحة الفرصة.`]);
  A.push(['التصرف بالحصص', 'للطرف الثاني أن يبيع حصصه لمشارك آخر في سوق الحصص بالمنصة وفق رسومها المعلنة. ينتقل إلى المشتري ما للبائع وما عليه بموجب هذا العقد، بعد أن يوقّع المشتري عقدًا مماثلًا.']);
  A.push(['الاطلاع والإثبات', 'للطرف الثاني حق الاطلاع على فاتورة الشراء وشهادة الميزان والشهادات البيطرية والمصاريف وتقارير الحفظ وحساب التوزيع، وكلها منشورة في صفحة الفرصة وفي سند ملكية الأصل.']);
  A.push(['التوقيع الإلكتروني', 'يقرّ الطرفان بأن قبول هذا العقد بإدخال رمز التحقق المرسل إلى جوال الطرف الثاني توقيعٌ إلكتروني ملزم له، وأن سجل المنصة (الوقت، ورقم الجوال، وبصمة نص العقد، ورقم العقد) دليل على التوقيع وعلى النص الموقَّع. ولأي من الطرفين أن يطلب توثيق هذا العقد لدى الكاتب بالعدل، ويحتفظ كل طرف بنسخة منه.']);
  A.push(['النزاعات', 'يحاول الطرفان حل أي خلاف وديًا خلال ثلاثين يومًا من إشعار الطرف الآخر به كتابيًا، فإن تعذّر فالمحاكم المختصة في مكان مركز التشغيل هي المرجع.']);
  return {
    title: 'عقد مشاركة في ملكية أصل وتوكيل بإدارته وبيعه',
    first: `${o.manager}، ممثلًا لمنصة البيزار، ومقره ${o.location || 'مركز حصاد البلد، منبج، ريف حلب'}`,
    second: party ? `${party.name}، ${party.phone ? `رقم الجوال ${party.phone}` : party.email ? `البريد الإلكتروني ${party.email}` : ''}` : 'المشارك الذي يوقّع هذا العقد إلكترونيًا',
    articles: A,
  };
}
const textOf = (c) => [c.title, `الطرف الأول: ${c.first}`, `الطرف الثاني: ${c.second}`, ...c.articles.map(([t, b], i) => `${i + 1}. ${t}: ${b}`)].join('\n');
// رقم نموذج العقد للفرصة وبصمته (بلا بيانات المشارك): يُطبع على سند ملكية الأصل
export function template(db, oppId) {
  const o = oppRow(db, oppId), c = contractArticles(db, o, null);
  return { no: `AG-${o.asset_code}-${VERSION}`, version: VERSION, hash: sha(textOf(c)), signed: one(db, 'SELECT COUNT(*) n FROM opp_contracts WHERE opportunity_id=?', oppId).n };
}

// يسجّل التوقيع بعد التحقق من الرمز (ويستعمله البذر والاختبارات مباشرة)
export function recordSignature(db, userId, oppId, meta, now) {
  const ex = one(db, 'SELECT * FROM opp_contracts WHERE opportunity_id=? AND user_id=?', oppId, userId);
  if (ex) return ex;
  const o = oppRow(db, oppId), u = one(db, 'SELECT id, name, phone, email FROM users WHERE id=?', userId);
  const c = contractArticles(db, o, u), text = textOf(c), seq = one(db, 'SELECT COUNT(*) n FROM opp_contracts WHERE opportunity_id=?', oppId).n + 1;
  let s = one(db, "SELECT value FROM settings WHERE key='cert_secret'")?.value;
  if (!s) { s = randomBytes(24).toString('hex'); run(db, "INSERT OR REPLACE INTO settings (key,value) VALUES ('cert_secret',?)", s); }
  const no = `AG-${o.asset_code}-${String(seq).padStart(4, '0')}`;
  const code = createHmac('sha256', s).update(`contract:${no}:${userId}:${now}`).digest('hex').slice(0, 12).toUpperCase();
  run(db, `INSERT INTO opp_contracts (contract_no, code, opportunity_id, user_id, version, body, body_hash, phone, ip, user_agent, method, signed_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, no, code, oppId, userId, VERSION, JSON.stringify(c), sha(text), u.phone, meta.ip ?? null, (meta.ua ?? '').slice(0, 200) || null, meta.method ?? 'otp', now);
  d.audit(db, { id: userId }, 'contract.signed', 'opportunity', oppId, JSON.stringify({ no }), now);
  return one(db, 'SELECT * FROM opp_contracts WHERE contract_no=?', no);
}

// شرط الحجز: عقد موقَّع لهذه الفرصة
export function requireSigned(db, user, oppId) {
  if (!user) return;
  if (one(db, "SELECT value FROM settings WHERE key='contract_required'")?.value === '0') return; // يُعطَّل في اختبارات لا تخص العقود فقط
  need(one(db, 'SELECT 1 FROM opp_contracts WHERE opportunity_id=? AND user_id=?', oppId, user.id), 'CONTRACT_REQUIRED', 'اقرأ عقد المشاركة ووقّعه أولًا، ثم احجز حصصك.', 409);
}

// رمز التوقيع: 6 أرقام، 10 دقائق، 5 محاولات، طلب واحد في الدقيقة
const hashCode = (u, o, code) => sha(`contract:${u}:${o}:${code}`);
export function requestCode(db, user, oppId, now) {
  d.requireUser(user);
  const o = oppRow(db, oppId);
  need(!one(db, 'SELECT 1 FROM opp_contracts WHERE opportunity_id=? AND user_id=?', oppId, user.id), 'SIGNED', 'وقّعت هذا العقد من قبل.');
  need(!['cancelled', 'distributed'].includes(o.status), 'BAD_STATE', 'الفرصة مغلقة، فلا يُوقَّع عقدها الآن.');
  const u = one(db, 'SELECT phone, email FROM users WHERE id=?', user.id);
  need(u?.phone || u?.email, 'NO_PHONE', 'أضف رقم واتساب أو بريدًا إلى حسابك أولًا، فالتوقيع برمز يصل إليه.');
  const last = one(db, 'SELECT sent_at FROM contract_codes WHERE user_id=? AND opportunity_id=?', user.id, oppId);
  need(!last || now - last.sent_at >= 60_000, 'TOO_SOON', 'أُرسل رمز قبل قليل. انتظر دقيقة ثم اطلب غيره.', 429);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  run(db, `INSERT INTO contract_codes (user_id, opportunity_id, code_hash, expires_at, attempts, sent_at) VALUES (?,?,?,?,0,?)
    ON CONFLICT(user_id, opportunity_id) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0, sent_at=excluded.sent_at`, user.id, oppId, hashCode(user.id, oppId, code), now + 10 * 60_000, now);
  return u.phone ? { phone: u.phone, masked: maskPhone(u.phone), code } : { email: u.email, masked: u.email.replace(/^(.).*(@.*)$/, '$1***$2'), code };
}
export function sign(db, user, oppId, code, meta, now) {
  d.requireUser(user);
  const row = one(db, 'SELECT * FROM contract_codes WHERE user_id=? AND opportunity_id=?', user.id, oppId) ?? fail('CODE_EXPIRED', 'اطلب رمز التوقيع أولًا.', 401);
  need(now < row.expires_at, 'CODE_EXPIRED', 'انتهت مدة الرمز. اطلب رمزًا جديدًا.', 401);
  need(row.attempts < 5, 'LOCKED', 'محاولات كثيرة. اطلب رمزًا جديدًا.', 429);
  if (hashCode(user.id, oppId, String(code ?? '').trim()) !== row.code_hash) { run(db, 'UPDATE contract_codes SET attempts=attempts+1 WHERE user_id=? AND opportunity_id=?', user.id, oppId); fail('BAD_CODE', 'الرمز غير صحيح.', 401); }
  run(db, 'DELETE FROM contract_codes WHERE user_id=? AND opportunity_id=?', user.id, oppId);
  return view(db, recordSignature(db, user.id, oppId, { ...meta, method: 'otp' }, now), true);
}

const NOTARY = { none: 'غير موثّق', requested: 'طلب التوثيق قيد المراجعة', scheduled: 'موعد التوثيق محدد', notarized: 'موثّق لدى الكاتب بالعدل', cancelled: 'أُلغي طلب التوثيق' };
function view(db, k, full) {
  if (!k) return null;
  const u = one(db, 'SELECT name FROM users WHERE id=?', k.user_id);
  const out = { id: k.id, no: k.contract_no, code: k.code, version: k.version, hash: k.body_hash, signed_at: k.signed_at, method: k.method, signer: u?.name, phone_masked: maskPhone(k.phone),
    notary: { status: k.notary_status, label: NOTARY[k.notary_status], office: k.notary_office, appointment_at: k.notary_at, ref: k.notary_ref, done_at: k.notary_done_at, note: k.notary_note, requested_at: k.notary_requested_at } };
  if (full) out.body = JSON.parse(k.body);
  return out;
}
export const mine = (db, user, oppId) => (user ? view(db, one(db, 'SELECT * FROM opp_contracts WHERE opportunity_id=? AND user_id=?', oppId, user.id), false) : null);

// صفحة العقد: النص الموقَّع إن وقّع، وإلا نص العقد ببياناته ليقرأه قبل التوقيع
export function contractPage(db, user, oppId) {
  const o = oppRow(db, oppId), k = user ? one(db, 'SELECT * FROM opp_contracts WHERE opportunity_id=? AND user_id=?', oppId, user.id) : null;
  const u = user ? one(db, 'SELECT name, phone, email FROM users WHERE id=?', user.id) : null;
  return { opportunity: { id: o.id, title: o.title, status: o.status, asset_code: o.asset_code, asset_kind: o.asset_kind, manager: o.manager },
    template: template(db, oppId), body: k ? JSON.parse(k.body) : contractArticles(db, o, u ? { name: u.name, phone: u.phone, email: u.email } : null), signed: view(db, k, false) };
}

// ───── خدمة التوثيق لدى الكاتب بالعدل ─────
export function requestNotary(db, user, contractId, b, now) {
  d.requireUser(user);
  const k = one(db, 'SELECT * FROM opp_contracts WHERE id=? AND user_id=?', contractId, user.id) ?? fail('NOT_FOUND', 'العقد غير موجود', 404);
  need(['none', 'cancelled'].includes(k.notary_status), 'BAD_STATE', 'طلب التوثيق قائم من قبل.');
  const city = String(b.city ?? '').trim().slice(0, 60);
  need(city, 'INVALID', 'اكتب المدينة التي تريد التوثيق فيها');
  run(db, "UPDATE opp_contracts SET notary_status='requested', notary_requested_at=?, notary_office=?, notary_note=?, notary_ref=NULL, notary_at=NULL, notary_done_at=NULL WHERE id=?",
    now, city, String(b.note ?? '').trim().slice(0, 300) || null, k.id);
  for (const s of all(db, "SELECT id FROM users WHERE role IN ('admin','ops') AND deleted_at IS NULL")) d.notify(db, s.id, 'طلب توثيق عقد لدى الكاتب بالعدل', `العقد ${k.contract_no} في ${city}.`, '#/notary', now);
  return view(db, one(db, 'SELECT * FROM opp_contracts WHERE id=?', k.id), false);
}
export function listNotary(db, user) {
  d.requireRole(user, 'manage');
  return all(db, `SELECT k.*, u.name user_name, o.title FROM opp_contracts k JOIN users u ON u.id=k.user_id JOIN opportunities o ON o.id=k.opportunity_id
    WHERE k.notary_status <> 'none' ORDER BY CASE k.notary_status WHEN 'requested' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, k.notary_requested_at DESC LIMIT 200`)
    .map((k) => ({ ...view(db, k, false), user_name: k.user_name, title: k.title, opportunity_id: k.opportunity_id }));
}
export function updateNotary(db, user, contractId, b, now) {
  d.requireRole(user, 'manage');
  const k = one(db, 'SELECT * FROM opp_contracts WHERE id=?', contractId) ?? fail('NOT_FOUND', 'العقد غير موجود', 404);
  const st = b.status;
  need(['scheduled', 'notarized', 'cancelled'].includes(st), 'INVALID', 'الحالة غير صحيحة');
  need(k.notary_status !== 'notarized', 'BAD_STATE', 'العقد موثّق، ولا يُعدَّل توثيقه.');
  const office = String(b.office ?? k.notary_office ?? '').trim().slice(0, 120);
  if (st === 'scheduled') {
    const at = Date.parse(b.appointment_at ?? '');
    need(office && Number.isFinite(at), 'INVALID', 'اكتب مكتب الكاتب بالعدل وموعد الحضور');
    run(db, "UPDATE opp_contracts SET notary_status='scheduled', notary_office=?, notary_at=? WHERE id=?", office, at, k.id);
    d.notify(db, k.user_id, 'موعد توثيق عقدك', `${office}، ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')}. أحضر هويتك.`, `#/print/contract/${k.opportunity_id}`, now);
  } else if (st === 'notarized') {
    const ref = String(b.ref ?? '').trim().slice(0, 60);
    need(ref && office, 'INVALID', 'اكتب رقم التوثيق ومكتب الكاتب بالعدل');
    run(db, "UPDATE opp_contracts SET notary_status='notarized', notary_office=?, notary_ref=?, notary_done_at=? WHERE id=?", office, ref, now, k.id);
    d.notify(db, k.user_id, 'وُثّق عقدك لدى الكاتب بالعدل', `رقم التوثيق ${ref}.`, `#/print/contract/${k.opportunity_id}`, now);
  } else {
    run(db, "UPDATE opp_contracts SET notary_status='cancelled', notary_note=? WHERE id=?", String(b.note ?? '').trim().slice(0, 300) || k.notary_note, k.id);
    d.notify(db, k.user_id, 'أُلغي طلب توثيق عقدك', String(b.note ?? '').trim() || 'تواصل معنا لتحديد موعد آخر.', `#/print/contract/${k.opportunity_id}`, now);
  }
  return view(db, one(db, 'SELECT * FROM opp_contracts WHERE id=?', k.id), false);
}

// التحقق العام من عقد برمز تحققه: لا يكشف إلا الاسم مختصرًا ورقم العقد وبصمته وحالة توثيقه
export function verifyContract(db, code) {
  const k = one(db, 'SELECT k.*, u.name, o.title FROM opp_contracts k JOIN users u ON u.id=k.user_id JOIN opportunities o ON o.id=k.opportunity_id WHERE k.code=?', String(code || '').trim().toUpperCase());
  if (!k) return null;
  const p = String(k.name || '').trim().split(/\s+/);
  return { valid: true, kind: 'contract', no: k.contract_no, holder: p.length > 1 ? `${p[0]} ${p.at(-1)[0]}.` : p[0], title: k.title, opportunity_id: k.opportunity_id, signed_at: k.signed_at, hash: k.body_hash, notary: { status: k.notary_status, label: NOTARY[k.notary_status], ref: k.notary_ref } };
}
