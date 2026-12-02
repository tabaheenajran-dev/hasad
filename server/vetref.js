// «المرجع البيطري للبيزار»: أدوية، أمراض، أعلاف، لكل الحيوانات (أغنام، ماعز، أبقار، إبل، دواجن، خيول، نحل).
// كل مدخل له مصدر وحالة: «مسودة» أو «راجعه طبيب». الطبيب الذكي لا يذكر رقم جرعة إلا من مدخل مُراجَع،
// وغير ذلك يذكر المادة الفعالة ويحيل إلى نشرة الدواء المسجّل. الإدارة ومن تسمّيهم «مراجعين بيطريين» يضيفون ويعدّلون ويعتمدون.
import * as d from './domain.js';
import { one, all, run, need, txt, isManage } from './xcommon.js';

export const SPECIES = { sheep: 'أغنام', goat: 'ماعز', cattle: 'أبقار وعجول', camel: 'إبل', poultry: 'دواجن', horse: 'خيول', bee: 'نحل' };
export const KINDS = {
  drug: { title: 'الأدوية', fields: { name: 'المادة الفعالة', name_en: 'الاسم العلمي', species: 'الأنواع', klass: 'الصنف الدوائي', uses: 'الاستعمالات', dose: 'الجرعة', route: 'طريقة الإعطاء', duration: 'المدة', wd_meat: 'فترة السحب للحم', wd_milk: 'فترة السحب للحليب/البيض/العسل', cautions: 'تحذيرات وموانع', rx: 'يحتاج وصفة (1/0)' } },
  disease: { title: 'الأمراض', fields: { name: 'المرض', name_en: 'الاسم العلمي', species: 'الأنواع', signs: 'الأعراض', diff: 'التشخيص التفريقي', first_aid: 'الإجراء السريع', treatment: 'العلاج', prevention: 'الوقاية والتلقيح', zoonotic: 'ينتقل للإنسان (1/0)', notifiable: 'يجب الإبلاغ عنه (1/0)' } },
  feed: { title: 'الأعلاف', fields: { name: 'العلف', name_en: 'الاسم العلمي', species: 'الأنواع', dm: 'المادة الجافة %', cp: 'البروتين الخام %', me: 'الطاقة الاستقلابية MJ/kg', ndf: 'الألياف NDF %', ca: 'الكالسيوم %', p: 'الفوسفور %', max_incl: 'الحد الأعلى في الخلطة', cautions: 'ملاحظات وتحذيرات' } },
};
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS vref (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('drug','disease','feed')), name TEXT NOT NULL, species TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}', source TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','reviewed')), reviewed_by INTEGER REFERENCES users(id), reviewed_at INTEGER,
  updated_by INTEGER REFERENCES users(id), updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS vref_key ON vref(kind, name, species);
`;
const reviewers = (db) => String(one(db, "SELECT value FROM settings WHERE key='vref_reviewers'")?.value || '').split(',').map(Number).filter(Boolean);
export const canEdit = (db, u) => !!u && (isManage(u) || reviewers(db).includes(u.id));
const row = (r, full) => r && { id: r.id, kind: r.kind, name: r.name, species: r.species, ...JSON.parse(r.data || '{}'), source: r.source, status: r.status, reviewed_at: r.reviewed_at, ...(full ? { updated_at: r.updated_at } : {}) };
const spc = (v) => String(v || '').split(/[,،\s]+/).filter((s) => s in SPECIES).join(',');

export function list(db, u, { kind, species, q, status } = {}) {
  need(!kind || kind in KINDS, 'INVALID', 'نوع غير معروف');
  const ed = canEdit(db, u), w = [], a = [];
  if (kind) { w.push('kind=?'); a.push(kind); }
  if (species && species in SPECIES) { w.push("(','||species||',') LIKE ?"); a.push(`%,${species},%`); }
  if (q) { w.push('(name LIKE ? OR data LIKE ?)'); a.push(`%${String(q).slice(0, 60)}%`, `%${String(q).slice(0, 60)}%`); }
  if (!ed) w.push("status='reviewed'"); else if (status === 'draft' || status === 'reviewed') { w.push('status=?'); a.push(status); }
  return { items: all(db, `SELECT * FROM vref ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY kind, name LIMIT 500`, ...a).map((r) => row(r)), canEdit: ed,
    counts: all(db, 'SELECT kind, status, COUNT(*) n FROM vref GROUP BY kind, status') };
}
export function save(db, u, id, b, now) {
  need(canEdit(db, u), 'FORBIDDEN', 'للإدارة والمراجعين البيطريين فقط', 403);
  const kind = id ? one(db, 'SELECT kind FROM vref WHERE id=?', id)?.kind : b.kind;
  need(kind in KINDS, 'INVALID', 'نوع غير معروف');
  const name = txt(b.name, 120); need(name, 'INVALID', 'اكتب الاسم');
  const species = spc(b.species); need(species, 'INVALID', 'اختر نوعًا واحدًا على الأقل من الحيوانات');
  const data = {};
  for (const f of Object.keys(KINDS[kind].fields)) if (!['name', 'species'].includes(f) && b[f] != null && String(b[f]).trim() !== '') data[f] = txt(b[f], 2000);
  // أي تعديل يُرجع المدخل مسودة حتى يعتمده مراجع من جديد، إلا إن اعتمده المراجع في الحفظ نفسه
  const approve = !!b.approve && canEdit(db, u);
  if (id) {
    need(one(db, 'SELECT id FROM vref WHERE id=?', id), 'NOT_FOUND', 'غير موجود', 404);
    run(db, `UPDATE vref SET name=?, species=?, data=?, source=?, status=?, reviewed_by=?, reviewed_at=?, updated_by=?, updated_at=? WHERE id=?`,
      name, species, JSON.stringify(data), txt(b.source, 300), approve ? 'reviewed' : 'draft', approve ? u.id : null, approve ? now : null, u.id, now, id);
  } else {
    id = Number(run(db, 'INSERT INTO vref (kind,name,species,data,source,status,reviewed_by,reviewed_at,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      kind, name, species, JSON.stringify(data), txt(b.source, 300), approve ? 'reviewed' : 'draft', approve ? u.id : null, approve ? now : null, u.id, now).lastInsertRowid);
  }
  d.audit(db, u, approve ? 'vref.approve' : 'vref.save', 'vref', id, { kind, name }, now);
  return row(one(db, 'SELECT * FROM vref WHERE id=?', id), true);
}
export function approve(db, u, id, now) {
  need(canEdit(db, u), 'FORBIDDEN', 'للإدارة والمراجعين البيطريين فقط', 403);
  need(one(db, 'SELECT id FROM vref WHERE id=?', id), 'NOT_FOUND', 'غير موجود', 404);
  run(db, "UPDATE vref SET status='reviewed', reviewed_by=?, reviewed_at=? WHERE id=?", u.id, now, id);
  d.audit(db, u, 'vref.approve', 'vref', id, null, now);
  return { ok: true };
}
export function remove(db, u, id, now) {
  need(isManage(u), 'FORBIDDEN', 'للإدارة فقط', 403);
  run(db, 'DELETE FROM vref WHERE id=?', id); d.audit(db, u, 'vref.delete', 'vref', id, null, now);
  return { ok: true };
}
export function setReviewers(db, u, ids, now) {
  d.requireRole(u, 'admin');
  const v = [...new Set(String(ids || '').split(/[,،\s]+/).map(Number).filter((n) => n > 0))].join(',');
  run(db, "INSERT INTO settings (key,value) VALUES ('vref_reviewers',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", v);
  d.audit(db, u, 'vref.reviewers', 'settings', null, { v }, now);
  return { reviewers: all(db, `SELECT id, name, phone FROM users WHERE id IN (${v || 0})`) };
}
export const reviewerList = (db) => { const v = reviewers(db); return v.length ? all(db, `SELECT id, name, phone FROM users WHERE id IN (${v.join(',')})`) : []; };

// استيراد CSV: السطر الأول أسماء الحقول (kind,name,species,... ,source). يُستورد كل شيء مسودة
export function importCsv(db, u, csv, now) {
  need(canEdit(db, u), 'FORBIDDEN', 'للإدارة والمراجعين البيطريين فقط', 403);
  const rows = parseCsv(String(csv || '').slice(0, 2_000_000));
  need(rows.length > 1, 'INVALID', 'الصق ملف CSV فيه سطر عناوين وسطر بيانات على الأقل');
  const head = rows[0].map((h) => h.trim());
  need(head.includes('kind') && head.includes('name') && head.includes('species'), 'INVALID', 'الأعمدة المطلوبة: kind, name, species');
  let added = 0, updated = 0; const errors = [];
  rows.slice(1).forEach((r, i) => {
    if (!r.some((c) => c.trim())) return;
    const b = Object.fromEntries(head.map((h, j) => [h, r[j] ?? '']));
    try {
      const ex = one(db, 'SELECT id FROM vref WHERE kind=? AND name=? AND species=?', b.kind, txt(b.name, 120), spc(b.species));
      save(db, u, ex?.id ?? null, { ...b, approve: false }, now); ex ? updated++ : added++;
    } catch (e) { errors.push(`سطر ${i + 2}: ${e.message}`); }
  });
  return { added, updated, errors: errors.slice(0, 20) };
}
function parseCsv(s) {
  const out = []; let row = [], f = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(f); out.push(row); row = []; f = ''; } else f += c;
  }
  if (f || row.length) { row.push(f); out.push(row); }
  return out;
}

// أداة الطبيب الذكي: يبحث في المرجع ويرجع المدخلات مع حالتها
export function lookup(db, { query, species, kind }) {
  const q = `%${String(query || '').trim().slice(0, 60)}%`;
  const w = ['(name LIKE ? OR data LIKE ?)'], a = [q, q];
  if (kind in KINDS) { w.push('kind=?'); a.push(kind); }
  if (species in SPECIES) { w.push("(','||species||',') LIKE ?"); a.push(`%,${species},%`); }
  const rows = all(db, `SELECT * FROM vref WHERE ${w.join(' AND ')} ORDER BY status='reviewed' DESC, name LIMIT 8`, ...a).map((r) => {
    const x = row(r); x.species = r.species.split(',').map((s) => SPECIES[s]).join('، ');
    if (x.status !== 'reviewed') { delete x.dose; x.note = 'مسودة لم يراجعها طبيب: لا تذكر منها أي رقم جرعة؛ اذكر المادة الفعالة وأحل إلى نشرة الدواء المسجّل.'; }
    return x;
  });
  return rows.length ? rows : { none: 'لا يوجد مدخل مطابق في المرجع البيطري للبيزار.' };
}

// بذرة أولى: أسماء وأوصاف عامة فقط، بلا جرعات ولا أرقام تركيب، كلها مسودات بانتظار المراجع البيطري
const SEED = [
  ['disease', 'الحمى القلاعية', 'sheep,goat,cattle,camel', { name_en: 'Foot-and-mouth disease', signs: 'حمى، سيلان لعاب، بثور وتقرحات في الفم والأظلاف والضرع، عرج، هبوط الحليب، نفوق مفاجئ في الصغار', first_aid: 'عزل فوري، منع الحركة والبيع، إبلاغ الطبيب البيطري الرسمي، تطهير', prevention: 'التلقيح الدوري بحسب برنامج الدولة، الحجر على الحيوانات الجديدة', notifiable: '1', zoonotic: '0' }],
  ['disease', 'طاعون المجترات الصغيرة', 'sheep,goat', { name_en: 'Peste des petits ruminants (PPR)', signs: 'حمى عالية، إفرازات من العين والأنف، تقرحات فموية، إسهال شديد، التهاب رئوي، نفوق مرتفع', first_aid: 'عزل، إبلاغ رسمي فوري، علاج داعم للعدوى الثانوية بإشراف طبيب', prevention: 'لقاح PPR', notifiable: '1', zoonotic: '0' }],
  ['disease', 'جدري الأغنام والماعز', 'sheep,goat', { name_en: 'Sheep and goat pox', signs: 'حمى، عقد وبثور جلدية خاصة في المناطق قليلة الصوف، إفرازات، ضعف', first_aid: 'عزل وإبلاغ رسمي', prevention: 'التلقيح', notifiable: '1', zoonotic: '0' }],
  ['disease', 'التهاب الجنب والرئة المعدي في الماعز', 'goat', { name_en: 'Contagious caprine pleuropneumonia (CCPP)', signs: 'حمى، سعال، صعوبة تنفس، نفوق سريع', first_aid: 'عزل وإبلاغ رسمي، علاج بإشراف طبيب', prevention: 'التلقيح حيث يتوفر', notifiable: '1', zoonotic: '0' }],
  ['disease', 'البروسيلا (الإجهاض المعدي)', 'sheep,goat,cattle,camel', { name_en: 'Brucellosis', signs: 'إجهاض في الثلث الأخير، احتباس مشيمة، التهاب خصية، عقم', first_aid: 'عزل المجهضة، دفن الأجنة والمشيمة بحذر، قفازات، غلي الحليب', prevention: 'فحص القطيع والتلقيح بحسب البرنامج الرسمي', notifiable: '1', zoonotic: '1' }],
  ['disease', 'الجمرة الخبيثة', 'sheep,goat,cattle,camel,horse', { name_en: 'Anthrax', signs: 'نفوق مفاجئ، نزف دم داكن لا يتخثر من الفتحات، انتفاخ سريع للجثة', first_aid: 'لا تفتح الجثة ولا تسلخها ولا تذبح المريض، إبلاغ فوري، حماية الناس', prevention: 'التلقيح في المناطق الموبوءة', notifiable: '1', zoonotic: '1' }],
  ['disease', 'التسمم المعوي (الكلوستريديا)', 'sheep,goat,cattle', { name_en: 'Enterotoxaemia (Clostridium perfringens)', signs: 'نفوق مفاجئ في الحملان السمينة، تشنجات، إسهال', first_aid: 'تقليل المركزات فورًا، استشارة طبيب', prevention: 'لقاح الكلوستريديا للأمهات والمواليد، تدرّج في تغيير العليقة' }],
  ['disease', 'الالتهاب الرئوي (الباستوريلا)', 'sheep,goat,cattle,camel', { name_en: 'Pneumonic pasteurellosis', signs: 'حمى، سعال، إفرازات أنفية، تنفس سريع، قلة أكل', first_aid: 'عزل، تهوية بلا تيارات، ماء نظيف، مراجعة طبيب لاختيار المضاد الحيوي', prevention: 'التلقيح، تجنب الازدحام والإجهاد' }],
  ['disease', 'الطفيليات الداخلية (الديدان المعدية المعوية)', 'sheep,goat,cattle,camel,horse', { name_en: 'Gastrointestinal nematodes', signs: 'هزال، فقر دم (شحوب الأغشية)، وذمة تحت الفك، إسهال، تراجع نمو', first_aid: 'فحص روث، تجريع بمضاد ديدان مناسب بحسب الوزن', prevention: 'برنامج تجريع حسب الموسم، تدوير المراعي، تجنب الإفراط لمنع المقاومة' }],
  ['disease', 'الكوكسيديا', 'sheep,goat,cattle,poultry', { name_en: 'Coccidiosis', signs: 'إسهال قد يكون دمويًا، جفاف، ضعف نمو خاصة في الصغار', first_aid: 'عزل، تعويض السوائل، دواء مضاد للكوكسيديا بإشراف طبيب', prevention: 'نظافة الحظائر، تجنب الرطوبة والازدحام' }],
  ['disease', 'الإكثيما المعدية (القرحة)', 'sheep,goat', { name_en: 'Orf (contagious ecthyma)', signs: 'قشور وتقرحات على الشفاه والفم والضرع', first_aid: 'عزل، تنظيف الجروح، منع العدوى الثانوية، قفازات', prevention: 'لقاح في القطعان الموبوءة', zoonotic: '1' }],
  ['disease', 'تسمم الحمل', 'sheep,goat', { name_en: 'Pregnancy toxaemia', signs: 'في آخر الحمل: خمول، عزلة، ارتجاف، عمى، رقاد', first_aid: 'مصدر طاقة سريع بإشراف طبيب، تحسين التغذية فورًا', prevention: 'تغذية جيدة في آخر الحمل خاصة للحوامل بتوائم' }],
  ['disease', 'التهاب الضرع', 'sheep,goat,cattle,camel', { name_en: 'Mastitis', signs: 'ضرع حار متورم مؤلم، حليب متغير (كتل، دم، مائي)، حمى أحيانًا', first_aid: 'حلب الربع المصاب مرارًا، نظافة، مراجعة طبيب للعلاج المناسب', prevention: 'نظافة الحلب والفرشة، علاج فترة الجفاف' }],
  ['disease', 'حمى الحليب (نقص الكالسيوم)', 'cattle,goat,sheep', { name_en: 'Milk fever (hypocalcaemia)', signs: 'بعد الولادة: ارتجاف، رقاد، برودة الأطراف، رأس ملتفّ على الجنب', first_aid: 'حالة طارئة: طبيب فورًا لإعطاء الكالسيوم', prevention: 'ضبط الكالسيوم في عليقة ما قبل الولادة' }],
  ['disease', 'النفاخ', 'cattle,sheep,goat', { name_en: 'Ruminal bloat', signs: 'انتفاخ الخاصرة اليسرى، ضيق تنفس، ألم', first_aid: 'حالة طارئة: إيقاف العلف، تحريك الحيوان، طبيب فورًا', prevention: 'تدرّج في الرعي على البرسيم والحبوب' }],
  ['disease', 'الجلد العقدي', 'cattle', { name_en: 'Lumpy skin disease', signs: 'حمى، عقد جلدية منتشرة، تضخم العقد اللمفاوية، هبوط الحليب', first_aid: 'عزل، مكافحة الحشرات، إبلاغ رسمي', prevention: 'التلقيح', notifiable: '1' }],
  ['disease', 'إسهال العجول', 'cattle', { name_en: 'Neonatal calf diarrhoea', signs: 'إسهال مائي، جفاف، ضعف، غور العينين', first_aid: 'تعويض السوائل والأملاح فورًا، استمرار الرضاعة، طبيب إن تدهور', prevention: 'اللبأ في الساعات الأولى، نظافة مكان الولادة' }],
  ['disease', 'الثيليريا', 'cattle', { name_en: 'Theileriosis', signs: 'حمى، تضخم العقد اللمفاوية، فقر دم، صعوبة تنفس', first_aid: 'طبيب لعلاج نوعي، مكافحة القراد', prevention: 'مكافحة القراد، التلقيح حيث يتوفر' }],
  ['disease', 'التريبانوسوما (المكلّف/السورا)', 'camel,horse', { name_en: 'Trypanosomiasis (Surra)', signs: 'حمى متقطعة، هزال، فقر دم، وذمات، إجهاض', first_aid: 'فحص دم وعلاج نوعي بإشراف طبيب', prevention: 'مكافحة الذباب الماص للدم' }],
  ['disease', 'جدري الإبل', 'camel', { name_en: 'Camelpox', signs: 'حمى، بثور على الشفاه والرأس ثم الجسم', first_aid: 'عزل، علاج داعم', prevention: 'التلقيح', zoonotic: '1' }],
  ['disease', 'الجرب', 'sheep,goat,camel,cattle', { name_en: 'Mange', signs: 'حكة شديدة، تساقط صوف أو وبر، قشور وتثخن الجلد', first_aid: 'عزل، علاج بمضاد طفيليات خارجية بإشراف طبيب، علاج كل القطيع', prevention: 'فحص الحيوانات الجديدة' }],
  ['disease', 'نيوكاسل', 'poultry', { name_en: 'Newcastle disease', signs: 'أعراض تنفسية وعصبية (التواء الرقبة)، إسهال أخضر، هبوط البيض، نفوق مرتفع', first_aid: 'عزل، إبلاغ رسمي، أمن حيوي صارم', prevention: 'برنامج تحصين', notifiable: '1' }],
  ['disease', 'إنفلونزا الطيور', 'poultry', { name_en: 'Avian influenza', signs: 'نفوق مفاجئ ومرتفع، تورم الرأس، ازرقاق العرف، أعراض تنفسية', first_aid: 'إبلاغ رسمي فوري، عدم لمس الطيور النافقة بلا حماية', prevention: 'أمن حيوي، منع اختلاط الطيور البرية', notifiable: '1', zoonotic: '1' }],
  ['disease', 'الجمبورو', 'poultry', { name_en: 'Infectious bursal disease (Gumboro)', signs: 'خمول، إسهال أبيض، نفوق في الصيصان، ضعف مناعة', first_aid: 'علاج داعم، ماء نظيف', prevention: 'برنامج تحصين' }],
  ['disease', 'المغص في الخيول', 'horse', { name_en: 'Equine colic', signs: 'تمرغ، نظر للخاصرة، ركل البطن، تعرق، قلة روث', first_aid: 'حالة طارئة: طبيب فورًا، منع الأكل، المشي الخفيف إن أمكن', prevention: 'ماء دائم، تغيير العلف بالتدريج، مكافحة الديدان' }],
  ['disease', 'الخناق (السقاوة)', 'horse', { name_en: 'Strangles', signs: 'حمى، إفرازات أنفية صديدية، تورم وخراريج العقد تحت الفك', first_aid: 'عزل، طبيب', prevention: 'عزل الخيول الجديدة' }],
  ['disease', 'الرعام', 'horse', { name_en: 'Glanders', signs: 'إفرازات أنفية، عقد وقرح جلدية، أعراض تنفسية', first_aid: 'إبلاغ رسمي فوري', notifiable: '1', zoonotic: '1' }],
  ['disease', 'الفاروا', 'bee', { name_en: 'Varroosis', signs: 'حلم على النحل والحضنة، نحل مشوه الأجنحة، ضعف الطائفة', first_aid: 'قياس الإصابة ومعالجة بمادة مسجلة خارج موسم العسل', prevention: 'مراقبة دورية ومعالجة موسمية' }],
  ['disease', 'تعفن الحضنة الأمريكي', 'bee', { name_en: 'American foulbrood', signs: 'حضنة متقطعة، أغطية غائرة مثقوبة، يرقات لزجة بنية برائحة كريهة', first_aid: 'إبلاغ الجهة المختصة، لا تنقل الإطارات بين الخلايا', notifiable: '1' }],
  ['drug', 'إيفرمكتين', 'sheep,goat,cattle,camel,horse', { name_en: 'Ivermectin', klass: 'مضاد طفيليات داخلية وخارجية (لاكتونات ماكروسيكلية)', uses: 'الديدان المعدية المعوية والرئوية، الجرب، القمل', cautions: 'فترة السحب حسب المستحضر المسجّل؛ بعض المستحضرات ممنوعة لإناث تُحلب لبنها للاستهلاك' }],
  ['drug', 'ألبندازول', 'sheep,goat,cattle,camel', { name_en: 'Albendazole', klass: 'مضاد ديدان (بنزيميدازول)', uses: 'الديدان المعدية المعوية والرئوية والشريطية والمتورقة البالغة', cautions: 'تجنّبه في أول الحمل بحسب النشرة' }],
  ['drug', 'فنبندازول', 'sheep,goat,cattle,horse,camel', { name_en: 'Fenbendazole', klass: 'مضاد ديدان (بنزيميدازول)', uses: 'الديدان المعدية المعوية والرئوية' }],
  ['drug', 'ليفاميزول', 'sheep,goat,cattle,camel', { name_en: 'Levamisole', klass: 'مضاد ديدان', uses: 'الديدان المعدية المعوية والرئوية', cautions: 'هامش أمان ضيق: الوزن الدقيق ضروري' }],
  ['drug', 'كلوسانتيل', 'sheep,goat,cattle', { name_en: 'Closantel', klass: 'مضاد طفيليات', uses: 'الديدان الماصة للدم ودودة الكبد وذباب الأنف', cautions: 'لا تكرر الجرعة بفاصل قصير؛ ممنوع لحيوانات حلوب للاستهلاك في مستحضرات كثيرة' }],
  ['drug', 'أوكسي تتراسيكلين طويل المفعول', 'sheep,goat,cattle,camel', { name_en: 'Oxytetracycline LA', klass: 'مضاد حيوي (تتراسيكلين)', uses: 'الالتهاب الرئوي، تعفن القدم، الأنابلازما، بعض الالتهابات', rx: '1' }],
  ['drug', 'بنسلين-ستربتومايسين', 'sheep,goat,cattle,camel,horse', { name_en: 'Penicillin + dihydrostreptomycin', klass: 'مضاد حيوي', uses: 'التهابات جرثومية حساسة', rx: '1' }],
  ['drug', 'فلورفينيكول', 'cattle,sheep,goat,poultry', { name_en: 'Florfenicol', klass: 'مضاد حيوي', uses: 'التهابات الجهاز التنفسي', rx: '1' }],
  ['drug', 'تايلوزين', 'cattle,sheep,goat,poultry', { name_en: 'Tylosin', klass: 'مضاد حيوي (ماكروليد)', uses: 'الميكوبلازما والتهابات تنفسية', rx: '1' }],
  ['drug', 'ميلوكسيكام', 'cattle,sheep,goat,camel,horse', { name_en: 'Meloxicam', klass: 'مسكن ومضاد التهاب غير ستيرويدي', uses: 'الألم والحمى والالتهاب', rx: '1' }],
  ['drug', 'فلونيكسين ميغلومين', 'cattle,horse', { name_en: 'Flunixin meglumine', klass: 'مسكن ومضاد التهاب غير ستيرويدي', uses: 'المغص، الحمى، الالتهاب', rx: '1' }],
  ['drug', 'بوروغلوكونات الكالسيوم', 'cattle,sheep,goat', { name_en: 'Calcium borogluconate', klass: 'محلول معادن', uses: 'حمى الحليب ونقص الكالسيوم', cautions: 'الحقن الوريدي ببطء وبإشراف طبيب لخطر توقف القلب' }],
  ['drug', 'بروبيلين غليكول', 'cattle,sheep,goat', { name_en: 'Propylene glycol', klass: 'مصدر طاقة فموي', uses: 'تسمم الحمل والكيتوزيس' }],
  ['drug', 'تولترازوريل', 'sheep,goat,cattle,poultry', { name_en: 'Toltrazuril', klass: 'مضاد كوكسيديا', uses: 'علاج ووقاية الكوكسيديا' }],
  ['drug', 'أمبروليوم', 'poultry,sheep,goat,cattle', { name_en: 'Amprolium', klass: 'مضاد كوكسيديا', uses: 'الكوكسيديا' }],
  ['drug', 'ديمينازين', 'cattle,camel,horse', { name_en: 'Diminazene aceturate', klass: 'مضاد أوالي', uses: 'التريبانوسوما والبابيزيا', rx: '1', cautions: 'حساسية خاصة عند الإبل والخيول: بإشراف طبيب فقط' }],
  ['drug', 'بوبارفاكون', 'cattle', { name_en: 'Buparvaquone', klass: 'مضاد أوالي', uses: 'الثيليريا', rx: '1' }],
  ['drug', 'فيتامين AD3E', 'sheep,goat,cattle,camel,poultry,horse', { name_en: 'Vitamins A, D3, E', klass: 'فيتامينات', uses: 'نقص الفيتامينات، دعم الخصوبة والمناعة' }],
  ['drug', 'سيلينيوم + فيتامين E', 'sheep,goat,cattle,camel', { name_en: 'Selenium + vitamin E', klass: 'معادن وفيتامينات', uses: 'مرض العضلات البيضاء', cautions: 'الجرعة الزائدة من السيلينيوم سامة' }],
  ['drug', 'حمض الأوكساليك', 'bee', { name_en: 'Oxalic acid', klass: 'معالجة الفاروا', uses: 'الفاروا في فترة غياب الحضنة', cautions: 'خارج موسم جني العسل، مع وسائل حماية' }],
  ['drug', 'أميتراز', 'bee,cattle,sheep,goat', { name_en: 'Amitraz', klass: 'مبيد حلم وقراد', uses: 'الفاروا (شرائط مسجلة) والقراد والجرب', cautions: 'سام للخيول؛ اتبع المستحضر المسجّل' }],
  ['feed', 'شعير حب', 'sheep,goat,cattle,camel,horse,poultry', { name_en: 'Barley grain', cautions: 'تدرّج في الإدخال لتجنب الحماض والنفاخ' }],
  ['feed', 'نخالة القمح', 'sheep,goat,cattle,camel,horse', { name_en: 'Wheat bran', cautions: 'غنية بالفوسفور: وازن الكالسيوم' }],
  ['feed', 'كسبة القطن', 'cattle,sheep,goat,camel', { name_en: 'Cottonseed meal', cautions: 'الغوسيبول: حدود للصغار والذكور المعدة للتربية' }],
  ['feed', 'كسبة فول الصويا', 'cattle,sheep,goat,poultry,horse', { name_en: 'Soybean meal' }],
  ['feed', 'كسبة دوار الشمس', 'cattle,sheep,goat,poultry', { name_en: 'Sunflower meal' }],
  ['feed', 'ذرة صفراء حب', 'cattle,sheep,goat,poultry,horse', { name_en: 'Maize grain' }],
  ['feed', 'تبن القمح', 'cattle,sheep,goat,camel', { name_en: 'Wheat straw', cautions: 'بروتين منخفض جدًا: يحتاج تكميلًا' }],
  ['feed', 'دريس البرسيم (الفصة)', 'cattle,sheep,goat,camel,horse', { name_en: 'Alfalfa hay' }],
  ['feed', 'دريس البيقية', 'cattle,sheep,goat', { name_en: 'Vetch hay' }],
  ['feed', 'لب الشوندر السكري', 'cattle,sheep,goat,horse', { name_en: 'Sugar beet pulp' }],
];
export function seed(db, now) {
  const ins = db.prepare("INSERT OR IGNORE INTO vref (kind,name,species,data,source,status,updated_at) VALUES (?,?,?,?,?,'draft',?)");
  for (const [k, n, s, data] of SEED) ins.run(k, n, s, JSON.stringify(data), 'بذرة أولى من البيزار — تحتاج مراجعة طبيب ومصدرًا رسميًا', now);
}
