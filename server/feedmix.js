// حاسبة خلطة العلف للأغنام: من عدد الرؤوس وعمرها أو وزنها والهدف، تختار أرخص خلطة من أصناف المركز
// تلبي البروتين والطاقة والحد الأدنى من العلف الخشن، وتعطي الكمية الأسبوعية بالكيلو والأكياس وتكلفتها.
// القيم تقريبية مأخوذة من جداول احتياجات الأغنام وتركيب الأعلاف الشائعة (NRC)، وليست بديلًا عن أخصائي التغذية أو الطبيب البيطري.
import * as d from './domain.js';

const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg) => { if (!c) fail(code, msg); };

// تركيب الأعلاف على أساس المادة الجافة: dm مادة جافة %، cp بروتين خام %، tdn مركبات غذائية مهضومة %، max أعلى نسبة من المادة الجافة
export const FEEDS = {
  barley: { name: 'شعير', dm: 89, cp: 12, tdn: 83, max: 70, grain: true, match: /شعير/ },
  corn: { name: 'ذرة صفراء', dm: 88, cp: 9, tdn: 88, max: 50, grain: true, match: /ذرة/ },
  wheat: { name: 'قمح', dm: 89, cp: 14, tdn: 86, max: 20, grain: true, match: /قمح(?!.*نخالة)/ },
  bran: { name: 'نخالة قمح', dm: 89, cp: 17, tdn: 70, max: 30, match: /نخالة/ },
  soy: { name: 'كسبة صويا', dm: 89, cp: 48, tdn: 84, max: 20, match: /صويا/ },
  cotton: { name: 'كسبة قطن', dm: 91, cp: 41, tdn: 75, max: 15, match: /كسبة قطن|بذر قطن/ },
  fattening: { name: 'علف تسمين أغنام', dm: 89, cp: 15, tdn: 72, max: 100, assumed: true, match: /علف تسمين أغنام|علف تسمين/ },
  hay: { name: 'دريس برسيم', dm: 90, cp: 18, tdn: 58, max: 60, rough: true, match: /دريس|برسيم|فصة/ },
  straw: { name: 'تبن', dm: 91, cp: 3.5, tdn: 42, max: 60, rough: true, match: /تبن/ },
};
const NOT_FOR_SHEEP = /دواجن|بيّاض|بياض|دجاج|أسماك/;

// الاحتياج اليومي: dmi مادة جافة % من وزن الجسم، والبروتين والطاقة % من المادة الجافة، وأدنى نسبة علف خشن
export const GOALS = {
  fatten: { name: 'تسمين خراف', bands: [[30, { dmi: 4.2, cp: 16, tdn: 74, rough: 10 }], [40, { dmi: 3.8, cp: 14, tdn: 75, rough: 10 }], [999, { dmi: 3.5, cp: 12.5, tdn: 76, rough: 10 }]], target: 'زيادة نحو 200 إلى 250 غرامًا يوميًا للرأس' },
  maint: { name: 'نعاج أو كباش للصيانة', bands: [[999, { dmi: 2.0, cp: 9.5, tdn: 55, rough: 40 }]], target: 'المحافظة على الوزن والحالة الجسمية' },
  preg: { name: 'نعاج حوامل (آخر ٦ أسابيع)', bands: [[999, { dmi: 2.6, cp: 11, tdn: 62, rough: 35 }]], target: 'نمو الجنين وتجنّب تسمم الحمل' },
  lact: { name: 'نعاج مرضعة', bands: [[999, { dmi: 3.5, cp: 13.5, tdn: 65, rough: 30 }]], target: 'إدرار الحليب لنمو الحملان' },
};
// وزن تقريبي لخروف العواس حسب العمر بالأشهر، يُستعمل إن لم يُدخَل الوزن
const AGE_W = [[3, 25], [4, 30], [5, 35], [6, 40], [8, 48], [12, 55], [999, 60]];
export const weightForAge = (m) => AGE_W.find(([a]) => m <= a)[1];

export function feedMix(db, b) {
  const goal = GOALS[b.goal] ? b.goal : null; need(goal, 'INVALID', 'اختر الهدف');
  const heads = Number(b.heads); need(Number.isInteger(heads) && heads > 0 && heads <= 5000, 'INVALID', 'عدد الرؤوس بين 1 و5000');
  const age = b.age_months === '' || b.age_months == null ? null : Number(b.age_months);
  let w = b.weight_kg === '' || b.weight_kg == null ? null : Number(b.weight_kg);
  need(age == null || (age > 0 && age < 120), 'INVALID', 'العمر بالأشهر غير صحيح');
  if (w == null) w = age ? weightForAge(age) : goal === 'fatten' ? 30 : 60;
  need(w >= 10 && w <= 150, 'INVALID', 'الوزن بالكيلو غير صحيح');
  const req = GOALS[goal].bands.find(([max]) => w <= max)[1], dmi = (w * req.dmi) / 100; // كغ مادة جافة للرأس يوميًا
  const center = db.prepare('SELECT * FROM feed_centers WHERE id=?').get(Number(b.center_id)) ?? fail('NOT_FOUND', 'اختر المركز', 404);
  // أصناف المركز المتاحة، الأرخص من كل نوع
  const stock = db.prepare("SELECT s.*, COALESCE((SELECT SUM(bags) FROM feed_orders WHERE stock_id=s.id AND status='reserved'),0) reserved FROM feed_stock s WHERE s.center_id=?").all(center.id).filter((s) => s.bags - s.reserved > 0 && ['feed', 'grain'].includes(s.category));
  const pick = new Map();
  for (const s of stock) {
    if (NOT_FOR_SHEEP.test(s.product)) continue;
    const key = Object.keys(FEEDS).find((k) => FEEDS[k].match.test(s.product) && !(k === 'wheat' && /نخالة/.test(s.product)));
    if (!key) continue;
    const kgPer = s.unit === 'ton' ? 1000 : s.bag_kg || 50, pkg = s.price / kgPer; // سنت لكل كغ كما هو
    const cur = pick.get(key); // الكيس أنسب للمربي من الطن، ثم الأرخص
    if (!cur || (cur.unit === 'ton' && s.unit !== 'ton') || (cur.unit === s.unit && pkg < cur.pkg)) pick.set(key, { key, stock_id: s.id, product: s.product, unit: s.unit, pack_kg: kgPer, price: s.price, currency: s.currency, pkg, available: s.bags - s.reserved });
  }
  const hasRough = [...pick.keys()].some((k) => FEEDS[k].rough);
  if (!hasRough) pick.set('straw_own', { key: 'straw', own: true, product: 'تبن أو قش من عندك', pkg: 0, pack_kg: null }); // لا خشن في المركز: يلزم من خارج المركز
  const ing = [...pick.values()].map((p) => ({ ...p, f: FEEDS[p.key] }));
  need(ing.some((i) => !i.f.rough), 'NO_FEED', 'لا أصناف علف مناسبة للأغنام في هذا المركز الآن');

  // بحث شبكي بخطوة 5٪ من المادة الجافة: أرخص خلطة تلبي الاحتياج، وإلا الأقرب إليه
  const n = ing.length, step = 5, best = { score: Infinity };
  const shares = new Array(n).fill(0);
  const evalMix = () => {
    let cp = 0, tdn = 0, cost = 0, rough = 0, grain = 0;
    for (let i = 0; i < n; i++) { const s = shares[i]; if (!s) continue; const f = ing[i].f;
      if (s > f.max) return; cp += (s * f.cp) / 100; tdn += (s * f.tdn) / 100; cost += (s / 100) * (ing[i].pkg / (f.dm / 100)); if (f.rough) rough += s; if (f.grain) grain += s; }
    if (rough < req.rough || (goal === 'fatten' && grain > 75)) return;
    const short = Math.max(0, req.cp - cp) * 3 + Math.max(0, req.tdn - tdn);
    const score = short > 0.3 ? 1e6 + short * 1000 + cost / 1e4 : cost + Math.max(0, cp - req.cp - 2) * 0.5; // لا بروتين زائد بلا داعٍ
    if (score < best.score) Object.assign(best, { score, cp, tdn, cost, rough, shares: [...shares], short });
  };
  const rec = (i, left) => { if (i === n - 1) { shares[i] = left; evalMix(); return; } for (let s = 0; s <= left; s += step) { shares[i] = s; rec(i + 1, left - s); } shares[i] = 0; };
  rec(0, 100);
  need(best.shares, 'NO_MIX', 'تعذّر تكوين خلطة بأصناف هذا المركز');

  const lines = ing.map((i, k) => ({ i, s: best.shares[k] })).filter((x) => x.s > 0).map(({ i, s }) => {
    const dayKg = (dmi * s) / 100 / (i.f.dm / 100), weekKg = dayKg * heads * 7;
    const packs = i.pack_kg ? Math.ceil(weekKg / i.pack_kg) : null;
    return { key: i.key, product: i.product, own: !!i.own, assumed: !!i.f.assumed, share_pct: s, per_head_day_kg: Math.round(dayKg * 100) / 100, week_kg: Math.round(weekKg),
      stock_id: i.stock_id ?? null, unit: i.unit ?? null, pack_kg: i.pack_kg, packs, price: i.price ?? null, currency: i.currency ?? 'USD', available: i.available ?? null,
      week_cost: i.own ? 0 : Math.round(weekKg * i.pkg), packs_cost: packs ? packs * i.price : 0 };
  });
  const weekCost = lines.reduce((t, l) => t + l.week_cost, 0);
  const notes = [];
  if (best.short > 0.3) notes.push(`أصناف هذا المركز لا تكفي لبلوغ الاحتياج كاملًا (البروتين ${best.cp.toFixed(1)}٪ من ${req.cp}٪ المطلوبة). أضف كسبة صويا أو دريس برسيم إن توفّرا.`);
  if (lines.some((l) => l.own)) notes.push('لا تبن ولا دريس في هذا المركز. أضف العلف الخشن المذكور من عندك أو من مركز آخر، فهو ضروري لصحة الكرش.');
  if (lines.some((l) => l.assumed)) notes.push('تركيب «علف تسمين أغنام» محسوب على متوسط شائع (بروتين نحو 15٪). راجع بطاقة الكيس، وأخبر المركز إن اختلف.');
  if (goal === 'fatten') notes.push('انقل القطيع إلى الخلطة تدريجيًا خلال 7 إلى 10 أيام، وقسّم العليقة على وجبتين أو أكثر، لتجنّب الحموضة والنفاخ.');
  if (goal === 'preg') notes.push('نقص الطاقة في آخر الحمل يسبب تسمم الحمل. راقب النعاج الهزيلة والحوامل بتوائم.');
  notes.push('مع الخلطة: ملح وخلطة أملاح معدنية للأغنام (بلا نحاس زائد)، وماء نظيف دائمًا. القيم تقريبية، وأخصائي التغذية أو الطبيب البيطري أعلم بحالة قطيعك.');
  return {
    center: { id: center.id, name: center.name }, goal, goal_name: GOALS[goal].name, target: GOALS[goal].target, heads, weight_kg: w, age_months: age,
    need: { dmi_kg: Math.round(dmi * 100) / 100, cp: req.cp, tdn: req.tdn, rough_min: req.rough },
    got: { cp: Math.round(best.cp * 10) / 10, tdn: Math.round(best.tdn * 10) / 10, rough: best.rough, ok: best.short <= 0.3 },
    lines, per_head_day_kg: Math.round(lines.reduce((t, l) => t + l.per_head_day_kg, 0) * 100) / 100,
    week_cost: weekCost, packs_cost: lines.reduce((t, l) => t + l.packs_cost, 0), per_head_day_cost: Math.round(weekCost / heads / 7), notes,
  };
}
