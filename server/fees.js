// جدول رسوم البيزار. لا أرقام افتراضية: كل خانة فارغة تديرها الإدارة.
// ما دام الجدول غير مفعّل، أو خانة الحالة فارغة، تبقى نسبة السوق القديمة كما هي دون أي تغيير.
//  • المواشي التجارية: رسم ثابت عن كل رأس، يقل بشرائح عدد رؤوس العرض.
//  • مواشي التربية والسلالات: رسم ثابت أعلى عن كل رأس.
//  • البيع من سوق حلال مربوط بالتطبيق: رسم أقل عن كل رأس.
//  • الحبوب والأعلاف والزيت والذبائح والمعدات وغيرها: نسبة من ثمن البيع، لا تُدفع إلا عند البيع، مع حد أدنى اختياري.
//  • تمييز العرض: رسم ثابت يدفعه البائع عند التمييز، ولا ينتقل التمييز إلى إعادة الطرح.
//  • البائع وحده يدفع رسوم البيع، والعرض الذي لا يُباع لا رسم عليه، وللرسم حد أعلى نسبةً من ثمن الأمر.
export const CURRENCIES = ['USD', 'SYP'];
export const LIVE_GROUPS = { small: 'الأغنام والماعز', cattle: 'الأبقار والعجول', camel: 'الإبل' };
export const GOODS = { grain: 'الحبوب', feed: 'الأعلاف', oil: 'زيت الزيتون', meat: 'الذبائح', byproduct: 'الصوف والحليب والسماد', other: 'المعدات وغيرها' };
export const groupOf = (species) => (['sheep', 'goat'].includes(species) ? 'small' : ['cattle', 'calf'].includes(species) ? 'cattle' : species === 'camel' ? 'camel' : null);
export const MAX_TIERS = 4;

const EMPTY = () => ({
  active: false,
  cap_bps: null, // الحد الأعلى للرسم نسبةً من ثمن الأمر
  feature: { USD: null, SYP: null },
  live: Object.fromEntries(Object.keys(LIVE_GROUPS).map((g) => [g, { tiers: [], stud: { USD: null, SYP: null }, yard: { USD: null, SYP: null } }])),
  goods: Object.fromEntries(Object.keys(GOODS).map((k) => [k, { bps: null, min: { USD: null, SYP: null } }])),
});

export function getSchedule(db) {
  const raw = db.prepare("SELECT value FROM settings WHERE key='fee_schedule'").get()?.value;
  if (!raw) return EMPTY();
  try { return normalize(JSON.parse(raw)); } catch { return EMPTY(); }
}

const amt = (v) => (v === null || v === undefined || v === '' ? null : v);
const money = (o) => Object.fromEntries(CURRENCIES.map((c) => [c, amt(o?.[c])]));

// يرتّب المدخلات ويرفض غير الصحيح. يُرجع رسالة الخطأ أو الجدول المنظَّف
export function normalize(s) {
  const e = EMPTY();
  e.active = s?.active === true;
  e.cap_bps = amt(s?.cap_bps);
  e.feature = money(s?.feature);
  for (const g of Object.keys(LIVE_GROUPS)) {
    const x = s?.live?.[g] ?? {};
    e.live[g] = {
      tiers: (Array.isArray(x.tiers) ? x.tiers : []).slice(0, MAX_TIERS).map((t) => ({ upto: amt(t?.upto), ...money(t) })),
      stud: money(x.stud), yard: money(x.yard),
    };
  }
  for (const k of Object.keys(GOODS)) e.goods[k] = { bps: amt(s?.goods?.[k]?.bps), min: money(s?.goods?.[k]?.min) };
  return e;
}

const isAmt = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 1_000_000_000_00);
const isBps = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 3000);
export function validate(s) {
  const bad = [];
  if (!isBps(s.cap_bps)) bad.push('الحد الأعلى للرسم بين 0 و30%.');
  for (const c of CURRENCIES) if (!isAmt(s.feature[c])) bad.push('رسم التمييز غير صحيح.');
  for (const [g, name] of Object.entries(LIVE_GROUPS)) {
    const x = s.live[g];
    let prev = 0;
    x.tiers.forEach((t, i) => {
      const last = i === x.tiers.length - 1;
      if (!last && !(Number.isInteger(t.upto) && t.upto > prev)) bad.push(`${name}: حد كل شريحة رقم صحيح أكبر من الشريحة التي قبلها.`);
      if (last && t.upto !== null && !(Number.isInteger(t.upto) && t.upto > prev)) bad.push(`${name}: الشريحة الأخيرة تُترك بلا حد أو بحد أكبر مما قبلها.`);
      if (Number.isInteger(t.upto)) prev = t.upto;
      for (const c of CURRENCIES) if (!isAmt(t[c])) bad.push(`${name}: رسم الرأس غير صحيح.`);
    });
    for (const c of CURRENCIES) if (!isAmt(x.stud[c]) || !isAmt(x.yard[c])) bad.push(`${name}: رسم التربية أو سوق الحلال غير صحيح.`);
  }
  for (const [k, name] of Object.entries(GOODS)) {
    if (!isBps(s.goods[k].bps)) bad.push(`${name}: النسبة بين 0 و30%.`);
    for (const c of CURRENCIES) if (!isAmt(s.goods[k].min[c])) bad.push(`${name}: الحد الأدنى غير صحيح.`);
  }
  return [...new Set(bad)];
}

// شريحة المواشي التجارية بحسب عدد رؤوس العرض كله، لا الأمر وحده، فالعرض الكبير يأخذ سعر شريحته
export function tierFor(tiers, heads) {
  for (const t of tiers) if (t.upto === null || heads <= t.upto) return t;
  return null;
}

// رسم أمر واحد. null يعني: لا قاعدة في الجدول لهذه الحالة، فتبقى نسبة السوق القديمة
export function quote(s, a, qtyMilli) {
  if (!s.active || a.opportunity_id) return null;
  const cur = a.currency;
  if (a.category === 'livestock') {
    const g = groupOf(a.species);
    if (!g) return null;
    const x = s.live[g], heads = Math.round(qtyMilli / 1000), offer = Math.round(a.quantity_milli / 1000);
    let per = null, rule = null;
    if (a.yard) { per = x.yard[cur]; rule = `live:${g}:yard`; }
    else if (a.stud) { per = x.stud[cur]; rule = `live:${g}:stud`; }
    else { const t = tierFor(x.tiers, offer); per = t ? t[cur] : null; rule = `live:${g}:t${t ? x.tiers.indexOf(t) + 1 : 0}`; }
    if (per === null) return null;
    return { bps: 0, fixed: per * heads, min: 0, cap_bps: s.cap_bps, rule };
  }
  const k = a.category === 'sheep' ? null : a.category in GOODS ? a.category : null;
  if (!k || s.goods[k].bps === null) return null;
  return { bps: s.goods[k].bps, fixed: 0, min: s.goods[k].min[cur] ?? 0, cap_bps: s.cap_bps, rule: `goods:${k}` };
}

// المبلغ المخصوم عند السداد. الأوامر القديمة (لا ثابت ولا حد) تُحسب كما كانت تمامًا
export function commissionOf(o) {
  let c = Math.round((o.total * o.commission_bps) / 10000) + (o.fee_fixed ?? 0);
  if (o.fee_min && o.total > 0) c = Math.max(c, o.fee_min);
  if (o.fee_cap_bps !== null && o.fee_cap_bps !== undefined) c = Math.min(c, Math.round((o.total * o.fee_cap_bps) / 10000));
  return Math.max(0, Math.min(c, o.total));
}
