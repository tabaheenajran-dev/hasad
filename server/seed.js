// بيانات تجريبية عربية. كل الأسعار والأرصدة هنا افتراضية للتجربة، وليست أسعار سوق.
import * as CR from './credit.js';
import * as SAL from './salam.js';
import * as FAT from './fatten.js';
import * as CT from './contracts.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { openDb } from './db.js';
import * as d from './domain.js';
import { PROOF_SCHEMA, addProof } from './proof.js';

const H = 3600 * 1000, DAY = 24 * H;
const k = (s) => `seed-${s}-000000`;

// شهادة بيطرية تجريبية: PDF صغير يُكتب في مجلد الرفع إن وُجد
function demoVetPdf(no, vet, date) { return demoPdf('Albizar - DEMO veterinary certificate', [`No: ${no}`, `Vet: ${vet}`, `Date: ${date}`]); }
function demoPdf(title, lines) {
  const text = `BT /F1 20 Tf 60 760 Td (${title}) Tj /F1 14 Tf ${lines.map((l) => `0 -26 Td (${l}) Tj`).join(' ')} 0 -26 Td (Demo data only, not a real document.) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
export function seed(db, now, opts = {}) {
  const demoFile = (title, lines) => { // ملف PDF تجريبي يُكتب في مجلد الرفع إن وُجد، ويعود اسمه وحجمه
    const pdf = demoPdf(title, lines), name = `${randomUUID()}.pdf`;
    if (opts.uploads) { mkdirSync(opts.uploads, { recursive: true }); writeFileSync(path.join(opts.uploads, name), pdf); }
    return { name, size: pdf.length };
  };
  const u = db.prepare('INSERT INTO users (id,name,phone,role,kind) VALUES (?,?,?,?,?)');
  u.run(1, 'حساب أمانات الفرص', null, 'system', null);
  u.run(2, 'إيرادات المنصة', null, 'system', null);
  u.run(10, 'مدير المنصة', '0900000010', 'admin', 'مدير');
  u.run(11, 'مسؤول التشغيل', '0900000011', 'ops', 'تشغيل');
  u.run(12, 'موظف المستودع', '0900000012', 'warehouse', 'مستودع وميزان');
  u.run(13, 'المحاسب', '0900000013', 'accountant', 'محاسبة');
  u.run(21, 'أبو خالد الحسن', '0900000021', 'user', 'مزارع حبوب');
  u.run(22, 'أم يوسف العلي', '0900000022', 'user', 'مربية أغنام');
  u.run(23, 'سامر الأحمد', '0900000023', 'user', 'تاجر حبوب وأعلاف');
  u.run(24, 'فراس النجار', '0900000024', 'user', 'جزار');
  u.run(25, 'ليلى الخطيب', '0900000025', 'user', 'مشاركة بالحصص');
  u.run(26, 'ماهر درويش', '0900000026', 'user', 'مربي دواجن');
  u.run(27, 'حسن العبدالله', '0900000027', 'user', 'مربّي');
  for (const [id, t] of [[21, 'grain_trader'], [22, 'sheep_trader'], [23, 'feed_trader'], [24, 'butcher'], [25, 'buyer'], [26, 'buyer'], [27, 'breeder']])
    db.prepare('UPDATE users SET account_type=?, kind=? WHERE id=?').run(t, d.ACCOUNT_TYPES[t], id);
  const get = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  const [admin, ops, wh, acc] = [10, 11, 12, 13].map(get);
  // سعر صرف تجريبي يحدده المحاسب: تُعرض به أسعار المنصة بالليرة السورية. رقم للتجربة، وليس سعر السوق
  d.setFxRate(db, acc, 13_200_00, now - 3 * H);
  const [khaled, yusuf, samer, firas, layla, maher] = [21, 22, 23, 24, 25, 26].map(get);
  for (const x of [khaled, yusuf, samer, firas, layla, maher]) d.topUpDemo(db, x.id, 'USD', 15_000_00, 'seed', now - 30 * DAY);
  // وثائق العرض قبل اعتماده: شهادة بيطرية للمواشي، وشهادة ميزان للحبوب والأعلاف بالطن أو دفعة كاملة
  let docN = 0;
  const listingDocs = (auctionId, at) => {
    const a = db.prepare('SELECT * FROM auctions WHERE id=?').get(auctionId), day = new Date(at - DAY).toISOString().slice(0, 10);
    for (const kind of d.requiredDocs(a)) {
      const no = `${kind === 'vet' ? 'VT' : 'WB'}-${String(++docN).padStart(4, '0')}`;
      const f = kind === 'vet' ? demoFile('Albizar - DEMO veterinary certificate', [`No: ${no}`, 'Vet: Dr. Ahmad Al-Khalaf', `Date: ${day}`])
        : demoFile('Albizar - DEMO weighbridge ticket', [`No: ${no}`, 'Weighbridge: Manbij center', `Net: ${a.quantity_milli} kg`, `Date: ${day}`]);
      db.prepare('INSERT INTO auction_docs (auction_id,kind,cert_no,issuer,issued_date,weight_g,file_kind,mime,size,file,by_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(auctionId, kind, no, kind === 'vet' ? 'د. أحمد الخلف، الطبيب البيطري لمركز منبج' : 'ميزان مركز منبج', day, kind === 'weigh' ? (a.unit === 'طن' ? a.quantity_milli * 1000 : null) : null, 'pdf', 'application/pdf', f.size, f.name, a.seller_id, at);
    }
  };
  // المواشي تُسلَّم بشهادة بيطرية: رقم وطبيب وتاريخ، وصورة الشهادة
  let vetN = 0;
  const vetOf = (o, at) => (o.category === 'livestock' ? { vet_cert_no: `VT-${String(++vetN).padStart(4, '0')}`, vet_name: 'د. أحمد الخلف، الطبيب البيطري لمركز منبج', vet_date: new Date(at).toISOString().slice(0, 10) } : {});
  const vetFile = (handoverId, o, at) => {
    const h = db.prepare('SELECT * FROM order_handovers WHERE id=?').get(handoverId);
    if (!h?.vet_cert_no) return;
    const pdf = demoVetPdf(h.vet_cert_no, 'Dr. Ahmad Al-Khalaf', h.vet_date), name = `${randomUUID()}.pdf`;
    if (opts.uploads) { mkdirSync(opts.uploads, { recursive: true }); writeFileSync(path.join(opts.uploads, name), pdf); }
    db.prepare("INSERT INTO order_files (ref_type,ref_id,kind,mime,size,file,by_id,created_at,tag) VALUES ('handover',?,'pdf','application/pdf',?,?,?,?,'vet')").run(handoverId, pdf.length, name, wh.id, at);
  };
  // الاستلام برمز المشتري، ثم يُحوَّل الثمن بعد مهلة الاعتراض
  const handOver = (auctionId, at) => { const o = db.prepare('SELECT o.*, a.category FROM orders o JOIN auctions a ON a.id=o.auction_id WHERE o.auction_id=?').get(auctionId);
    if (o.category === 'livestock' && !o.arrived_at) d.recordArrival(db, wh, o.id, at);
    const r = d.markDelivered(db, wh, o.id, at, { code: o.handover_code, ...vetOf(o, at) }); vetFile(r.handover_id, o, at); d.releaseDue(db, at + 25 * H); };
  db.exec(PROOF_SCHEMA);
  // تحديث على الأصل، ومعه ملف تجريبي إن طُلب: شهادة ميزان أو شهادة بيطرية
  const proof = (oppId, kind, title, note, at, r = {}) => {
    const { file, ...rest } = r, p = addProof(db, ['purchase', 'weigh', 'vet'].includes(kind) ? wh : ops, oppId, { kind, title, note, ...rest }, at);
    if (file) {
      const day = new Date(at).toISOString().slice(0, 10), f = file === 'vet' ? demoFile('Albizar - DEMO veterinary certificate', ['Vet: Dr. Ahmad Al-Khalaf', `Date: ${day}`])
        : demoFile('Albizar - DEMO weighbridge ticket', ['Weighbridge: Manbij center', `Net: ${rest.weight_kg ?? '-'} kg`, `Date: ${day}`]);
      db.prepare("INSERT INTO proof_files (proof_id,kind,mime,size,file,created_at) VALUES (?,'pdf','application/pdf',?,?,?)").run(p.id, f.size, f.name, at);
    }
    return p;
  };


  // ١) فرصة مكتملة الدورة (تظهر نتيجتها في «حصصي»)
  const t = now - 20 * DAY;
  const done = d.createOpportunity(db, admin, {
    asset_code: 'SH-2611-01', kind: 'grain', title: 'دفعة شعير علفي — ١٠ طن', asset_title: 'شعير علفي دفعة SH-2611-01',
    description: 'دفعة شعير موزونة ومفحوصة في مركز التجميع، تُخزَّن ثم تُباع بالمزاد.',
    quantity_milli: 10_000, unit: 'طن', location: 'مركز التجميع — المستودع ١', currency: 'USD',
    asset_cost: 2_000_00, est_expenses: 100_00, est_sale: 2_300_00, shares_total: 20, share_price: 105_00, fee_bps: 200,
    manager: 'مركز تشغيل البيزار', sale_method: 'مزاد علني في سوق المنصة',
    distribution_rule: 'يوزَّع صافي الحصيلة بعد المصاريف الفعلية ورسوم المنصة ٢٪ بنسبة عدد الحصص.',
    if_not_funded: 'إذا لم يكتمل التمويل قبل الموعد تُعاد المبالغ كاملة.', funding_deadline: t + 3 * DAY,
  }, t);
  d.publishOpportunity(db, admin, done, t);
  for (const [x, n] of [[layla, 8], [samer, 7], [maher, 5]]) d.confirmReservation(db, x, d.reserveShares(db, x, done, n, k(`d${x.id}`), t + H).id, t + H);
  d.purchaseAsset(db, wh, done, { weight_gross_kg: 14_180, weight_tare_kg: 4_150, inspection: 'رطوبة ١١٪ — شوائب ١٫٥٪ — مقبول' }, t + DAY);
  proof(done, 'weigh', 'شهادة الميزان عند الشراء', 'وزن قائم 14,180 كغ، فارغ 4,150 كغ.', t + DAY, { weight_kg: 10_030, file: 'weigh' });
  d.startHolding(db, ops, done, 'خُزّنت الدفعة في المستودع ١', t + DAY);
  d.addExpense(db, acc, done, 'تحميل ونقل إلى المستودع', 35_00, k('e1'), t + DAY);
  d.addExpense(db, acc, done, 'تخزين وتعقيم', 40_00, k('e2'), t + 8 * DAY);
  const a1 = d.listOpportunityForSale(db, ops, done, { price_basis: 'ton', start_price: 205_00, min_increment: 2_00, duration_ms: 24 * H, reserve_price: 210_00 }, t + 9 * DAY);
  d.placeBid(db, firas, a1, 212_00, k('b1'), t + 9 * DAY + H);
  d.placeBid(db, khaled, a1, 226_00, k('b2'), t + 9 * DAY + 2 * H);
  d.closeAuction(db, a1, t + 10 * DAY);
  d.payOrder(db, khaled, db.prepare('SELECT id FROM orders WHERE auction_id=?').get(a1).id, t + 10 * DAY + H);
  handOver(a1, t + 10 * DAY + 2 * H);
  d.distribute(db, acc, done, t + 11 * DAY + 4 * H);

  // ٢) و٣) فرصتا النموذج السابق كما هما: قطيع عواس (٨٠ حصة × ٩٠) ودفعة الشعير الموسمية (١٠٠ حصة × ٦٠)
  const mkOpp = (data, at) => { const id = d.createOpportunity(db, admin, { currency: 'USD', est_sale: null, fee_bps: 0,
    distribution_rule: 'حصة مالية في صافي بيع الدفعة: يوزَّع صافي البيع بعد المصاريف الفعلية بنسبة عدد الحصص.',
    if_not_funded: 'إذا لم يكتمل التمويل قبل الموعد تُعاد المبالغ كاملة.', ...data }, at); d.publishOpportunity(db, admin, id, at); return id; };
  const flock = mkOpp({ asset_code: 'GN-2611-02', kind: 'sheep', title: 'قطيع أغنام عواس', asset_title: 'قطيع أغنام عواس GN-2611-02',
    description: 'معاينة القطيع وشراؤه، ثم متابعة مصاريف الرعاية حتى البيع.', quantity_milli: 24_000, unit: 'رأس', location: 'مزرعة المربي',
    asset_cost: 7_200_00, est_expenses: 300_00, shares_total: 80, share_price: 90_00,
    manager: 'المربي بإشراف مسؤول التشغيل', sale_method: 'مزاد في سوق المنصة', funding_deadline: now + 5 * DAY }, now - DAY);
  for (const [x, n] of [[samer, 30], [maher, 25], [firas, 20]]) d.confirmReservation(db, x, d.reserveShares(db, x, flock, n, k(`f${x.id}`), now - 20 * H).id, now - 20 * H);
  const barley = mkOpp({ asset_code: 'SH-2611-03', kind: 'grain', title: 'دفعة الشعير الموسمية', asset_title: 'شعير موسمي دفعة SH-2611-03',
    description: 'شراء الدفعة ووزنها وتخزينها، ثم بيعها بالجملة.', quantity_milli: 20_000, unit: 'طن', location: 'مستودع التجميع',
    asset_cost: 6_000_00, est_expenses: 200_00, shares_total: 100, share_price: 60_00,
    manager: 'مركز تشغيل البيزار', sale_method: 'مزاد بالطن أو بيع بالجملة عبر سوق المنصة', funding_deadline: now + 3 * DAY }, now - 6 * H);
  for (const [x, n] of [[khaled, 40], [yusuf, 30], [firas, 20]]) d.confirmReservation(db, x, d.reserveShares(db, x, barley, n, k(`s${x.id}`), now - 5 * H).id, now - 5 * H);
  const oil = mkOpp({ asset_code: 'OL-2611-07', kind: 'oil', title: 'دفعة زيت زيتون بكر — ١٢٠ تنكة', asset_title: 'زيت زيتون بكر ممتاز، موسم هذا العام، دفعة OL-2611-07',
    description: 'شراء الزيت من المعصرة بالتنكة بعد فحص الحموضة، وتخزينه في مستودع المركز، ثم بيعه بالتنكة أو بالجملة.', quantity_milli: 120_000, unit: 'تنكة', location: 'معصرة عفرين — مستودع المركز',
    asset_cost: 2_700_00, est_expenses: 150_00, shares_total: 60, share_price: 50_00,
    manager: 'مركز تشغيل البيزار', sale_method: 'بيع بالتنكة أو مزاد بالجملة عبر سوق المنصة', funding_deadline: now + 7 * DAY }, now - 3 * H);
  for (const [x, n] of [[samer, 12], [yusuf, 8]]) d.confirmReservation(db, x, d.reserveShares(db, x, oil, n, k(`o${x.id}`), now - 2 * H).id, now - 2 * H);

  // مزادات مفتوحة: عيّنات النموذج السابق الثلاث ومعها مزادان إضافيان
  const mk = (seller, data, dur, bids = []) => {
    const id = d.createAuction(db, seller, { currency: 'USD', ...data, duration_ms: dur }, now - H);
    listingDocs(id, now - H);
    d.approveAuction(db, ops, id, now - H);
    bids.forEach(([x, amt], i) => d.placeBid(db, x, id, amt, k(`a${id}-${i}`), now - 50 * 60 * 1000 + i * 60000));
    return id;
  };
  mk(khaled, { title: 'شعير محلي جاهز للتحميل', category: 'grain', quantity_milli: 20_000, unit: 'طن', price_basis: 'ton', location: 'مركز حصاد البلد', inspection_at: 'دفعة مجمّعة. الوزن المسجل في مركز الاستلام ٢٠ طنًا.', start_price: 240_00, min_increment: 1_00, reserve_price: 245_00 }, 7 * H, [[samer, 244_00]]);
  mk(yusuf, { title: 'دفعة أغنام عواس', category: 'sheep', quantity_milli: 18_000, unit: 'رأس', price_basis: 'head', location: 'مزرعة المربي', inspection_at: 'المعاينة عند المربي. الوزن التقريبي ٤٠ إلى ٤٥ كغ للرأس.', start_price: 150_00, min_increment: 1_00 }, 3 * H);
  mk(samer, { title: 'علف دواجن مركّز', category: 'feed', quantity_milli: 80_000, unit: 'كيس', price_basis: 'bag', bag_weight_kg: 50, location: 'مستودع سامر الأحمد', inspection_at: 'الاستلام خلال يومين', start_price: 21_00, min_increment: 50 }, 25 * H);
  mk(khaled, { title: 'تبن قمح — حمولة كاملة', category: 'feed', quantity_milli: 1_000, unit: 'دفعة', price_basis: 'lot', location: 'مزرعة أبو خالد', inspection_at: 'المعاينة غدًا', start_price: 350_00, min_increment: 10_00 }, 2 * H + 20 * 60 * 1000, [[yusuf, 350_00], [maher, 360_00], [yusuf, 375_00]]);
  mk(samer, { title: 'أعلاف معبأة جاهزة للاستلام', category: 'feed', quantity_milli: 60_000, unit: 'كيس', price_basis: 'lot', location: 'مركز حصاد البلد', inspection_at: 'وزن الكيس ٢٠ كغ. السعر للدفعة كاملة.', start_price: 390_00, min_increment: 1_00 }, 25 * H);
  d.createAuction(db, maher, { title: 'ذرة صفراء علفية', category: 'grain', quantity_milli: 4_000, unit: 'طن', price_basis: 'ton', currency: 'USD', location: 'مدجنة ماهر درويش', inspection_at: 'الاستلام بعد غد', start_price: 240_00, min_increment: 2_00, duration_ms: 6 * H }, now - 10 * 60 * 1000);

  // عروض بيع عادي بسعر ثابت، دون مزاد: حبوب وأعلاف وأغنام
  const fx = (seller, data, days) => { const id = d.createAuction(db, seller, { currency: 'USD', mode: 'fixed', ...data, duration_ms: days * DAY }, now - 2 * H); listingDocs(id, now - 2 * H); d.approveAuction(db, ops, id, now - 2 * H); return id; };
  fx(khaled, { title: 'قمح قاسٍ نظيف', category: 'grain', quantity_milli: 12_000, unit: 'طن', price_basis: 'ton', location: 'مزرعة أبو خالد', inspection_at: 'الاستلام يوميًا من ٨ صباحًا', start_price: 310_00 }, 7);
  fx(yusuf, { title: 'خراف عواس، عمر سنة', category: 'livestock', species: 'sheep', breed: 'عواس', sex: 'male', age_months: 12, avg_weight_kg: 48, health_note: 'محصّنة، بطاقة بيطرية عند المعاينة', quantity_milli: 15_000, unit: 'رأس', price_basis: 'head', location: 'مزرعة أم يوسف', inspection_at: 'المعاينة عند المربية بعد العصر', start_price: 165_00 }, 7);
  fx(samer, { title: 'نخالة قمح', category: 'feed', quantity_milli: 200_000, unit: 'كيس', price_basis: 'bag', bag_weight_kg: 40, location: 'مستودع سامر الأحمد', inspection_at: 'الاستلام خلال أيام العمل', start_price: 8_25 }, 14);

  // زيت الزيتون في السوق بشروط المنصة نفسها: بيع مباشر بالتنكة، ومزاد، وبيع مستعجل
  fx(khaled, { title: 'زيت زيتون بكر ممتاز، موسم 2025/2026', category: 'oil', oil_grade: 'extra_virgin', oil_age: 'new', oil_season: '2025/2026', oil_acidity: 40, oil_press: 'معصرة منبج الحديثة', quantity_milli: 30_000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, location: 'مزرعة أبو خالد', inspection_at: 'التذوق والفحص عند الاستلام في المركز', start_price: 98_00 }, 10);
  mk(yusuf, { title: 'زيت زيتون بكر، عفرين', category: 'oil', oil_grade: 'virgin', oil_age: 'new', oil_season: '2025/2026', oil_acidity: 75, quantity_milli: 20_000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, location: 'مزرعة أم يوسف', inspection_at: 'عيّنة في المركز قبل المزاد', start_price: 80_00, min_increment: 1_00 }, 20 * H);
  { const id = d.createAuction(db, samer, { mode: 'fixed', currency: 'USD', title: 'زيت زيتون عادي، بيع مستعجل', category: 'oil', oil_grade: 'ordinary', oil_age: 'old', oil_season: '2024/2025', quantity_milli: 12_000, unit: 'تنكة', price_basis: 'bag', bag_weight_kg: 16, location: 'مستودع سامر الأحمد', inspection_at: 'الاستلام اليوم وغدًا', start_price: 62_00, duration_ms: 2 * DAY, urgent: true }, now - H); d.approveAuction(db, ops, id, now - H); }

  // ٤) اختبار القبول: قطيع ٧٬٢٠٠ على ٨٠ حصة، بيع بخسارة، بانتظار التوزيع (ليلى: ٥ حصص ← مستحق ٤٠٠ وخسارة ٥٠)
  const t2 = now - 12 * DAY;
  const herd = d.createOpportunity(db, admin, {
    asset_code: 'GN-2611-04', kind: 'sheep', title: 'قطيع أغنام للتسمين — ٤٠ رأسًا', asset_title: 'أغنام تسمين قطيع GN-2611-04',
    description: 'قطيع موثّق بالعدد والوزن. المصاريف الفعلية تُخصم من حصيلة البيع.',
    quantity_milli: 40_000, unit: 'رأس', location: 'حظيرة أم يوسف العلي', currency: 'USD',
    asset_cost: 7_200_00, est_expenses: 0, est_sale: 7_900_00, shares_total: 80, share_price: 90_00, fee_bps: 0,
    manager: 'أم يوسف العلي (المربية) بإشراف مسؤول التشغيل', sale_method: 'مزاد للدفعة كاملة في سوق المنصة',
    distribution_rule: 'يوزَّع صافي البيع بعد المصاريف الفعلية بنسبة عدد الحصص.',
    if_not_funded: 'إذا لم يكتمل التمويل قبل الموعد تُعاد المبالغ كاملة.', funding_deadline: t2 + 3 * DAY,
  }, t2);
  d.publishOpportunity(db, admin, herd, t2);
  for (const [x, n] of [[layla, 5], [samer, 40], [maher, 35]]) d.confirmReservation(db, x, d.reserveShares(db, x, herd, n, k(`h${x.id}`), t2 + H).id, t2 + H);
  d.purchaseAsset(db, wh, herd, { inspection: '٤٠ رأسًا — متوسط الوزن ٤٤ كغ — معاينة لدى المربي' }, t2 + DAY);
  d.startHolding(db, ops, herd, 'القطيع في الرعاية لدى المربية', t2 + DAY);
  d.addExpense(db, acc, herd, 'علف تسمين', 230_00, k('h-e1'), t2 + 3 * DAY);
  d.addExpense(db, acc, herd, 'رعاية بيطرية ولقاحات', 70_00, k('h-e2'), t2 + 4 * DAY);
  const a2 = d.listOpportunityForSale(db, ops, herd, { price_basis: 'lot', start_price: 6_500_00, min_increment: 50_00, duration_ms: 24 * H }, t2 + 5 * DAY);
  d.placeBid(db, firas, a2, 6_500_00, k('h-b1'), t2 + 5 * DAY + H);
  d.placeBid(db, khaled, a2, 6_600_00, k('h-b2'), t2 + 5 * DAY + 2 * H);
  d.placeBid(db, firas, a2, 6_700_00, k('h-b3'), t2 + 5 * DAY + 3 * H);
  d.closeAuction(db, a2, t2 + 6 * DAY);
  d.payOrder(db, firas, db.prepare('SELECT id FROM orders WHERE auction_id=?').get(a2).id, t2 + 6 * DAY + H);

  // عمليات «أكمل الشحنة» من النموذج السابق، بأرقامها نفسها
  const sh = db.prepare('INSERT INTO shipments (id,user_id,category,title,party,goal_milli,reserved_milli,accepted_milli,delivery_at,recurring,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  sh.run(1041, samer.id, 'grain', 'شحنة شعير للتاجر', 'تاجر الحبوب', 20_000, 16_000, 6_000, 'الخميس', 0, now - 3 * DAY);
  sh.run(1042, yusuf.id, 'feed', 'طلبية أعلاف جماعية', 'مجموعة المربين', 100_000, 80_000, 0, 'السبت', 0, now - 2 * DAY);
  sh.run(1043, firas.id, 'meat', 'جولة الذبائح للجزارين', 'أربعة محلات جزارة', 9_000, 9_000, 9_000, 'الثلاثاء', 1, now - 2 * DAY);
  sh.run(1044, yusuf.id, 'sheep', 'دفعة أغنام للمعاينة', 'مربٍّ محلي', 30_000, 24_000, 0, 'الأحد', 0, now - DAY);
  const rc = db.prepare('INSERT INTO shipment_receipts (shipment_id,name,qty_milli,rejected_milli,created_at) VALUES (?,?,?,0,?)');
  rc.run(1041, 'دفعة من مخزون المركز', 6_000, now - 2 * DAY);
  rc.run(1043, 'دفعة المسلخ', 9_000, now - DAY);
  // مراكز بيع العلف (أسماء وأسعار تجريبية). نسبة المنصة هنا ٣٪ قيمة تجريبية فقط، يحددها المدير من صفحة المراكز
  d.setDefaultFeedCommission(db, admin, 200, now - 10 * DAY); // 2% نسبة مبدئية حددها محمد في 26-11-2026
  const c1 = d.createFeedCenter(db, ops, { name: 'مركز حصاد البلد، منبج', location: 'منبج، ريف حلب، على الطريق الدولي', note: 'موقع مسوَّر مساحته 8000 متر مربع' }, now - 9 * DAY);
  const c2 = d.createFeedCenter(db, samer, { name: 'مركز علف السوق الشرقي', location: 'السوق الشرقي، قرب ساحة المواشي', hours: 'يوميًا ٦ صباحًا إلى ٢ ظهرًا' }, now - 9 * DAY); // مركز تاجر علف مستقل
  const c3 = d.createFeedCenter(db, ops, { name: 'نقطة بيع قرية المربين', location: 'طريق المراعي، مقابل البئر', hours: 'السبت والثلاثاء والخميس صباحًا' }, now - 4 * DAY);
  for (const [center_id, product, bag_kg, price, add_bags] of [
    [c1, 'علف تسمين أغنام', 50, 19_50, 240], [c1, 'علف دواجن بيّاض', 50, 22_00, 160], [c1, 'شعير علفي مجروش', 50, 13_00, 300], [c1, 'نخالة قمح', 40, 8_50, 120], [c1, 'علف معبأ', 20, 8_00, 20],
    [c2, 'علف تسمين أغنام', 50, 20_00, 90], [c2, 'تبن مكبوس', 20, 4_00, 200], [c2, 'نخالة قمح', 40, 8_75, 60],
    [c3, 'علف تسمين أغنام', 50, 20_50, 40], [c3, 'شعير علفي مجروش', 50, 13_50, 8],
  ]) d.stockFeed(db, wh, { center_id, product, bag_kg, price, add_bags, currency: 'USD' }, now - 2 * DAY);
  // الحبوب: بالكيس أو بالطن، من مخزون المنصة ومن تاجر حبوب مستقل
  const c4 = d.createFeedCenter(db, khaled, { name: 'حبوب أبو خالد', location: 'مزرعة أبو خالد', hours: 'يوميًا ٧ صباحًا إلى ٥ مساءً، عدا الجمعة' }, now - 3 * DAY);
  for (const [center_id, product, unit, bag_kg, price, add_bags] of [
    [c1, 'قمح قاسٍ', 'bag', 50, 16_00, 180], [c1, 'شعير حب', 'ton', 1000, 245_00, 35], [c1, 'ذرة صفراء', 'bag', 50, 14_50, 90],
    [c4, 'قمح طري', 'ton', 1000, 290_00, 12], [c4, 'شعير حب', 'bag', 50, 12_50, 150],
  ]) d.stockFeed(db, wh, { center_id, product, category: 'grain', unit, bag_kg, price, add_bags, currency: 'USD' }, now - DAY);
  d.reserveFeed(db, yusuf, 1, 12, k('feed-y1'), now - 5 * H);
  // الشراء بالأجل: سقف للمربي حسن بكفيل، وعلف استلمه بالأجل قبل شهر
  { const hasan = get(27); CR.setLine(db, admin, hasan.id, { limit_amount: 800_00, guarantor_name: 'سامر الأحمد', guarantor_phone: '0933000111', note: 'مربٍّ يبيع قطيعه في المنصة' }, now - 40 * DAY);
    const st = db.prepare("SELECT id FROM feed_stock WHERE center_id=? AND product='شعير علفي مجروش'").get(c1).id;
    const fo = d.reserveFeed(db, hasan, st, 10, k('cr-y1'), now - 30 * DAY, 'credit'); d.setFeedOrder(db, wh, fo.id, 'picked_up', now - 30 * DAY + H); }
  // مكمّل بروتين وعلف خشن في مركز حصاد البلد، لتكتمل خلطات حاسبة العلف
  for (const [product, bag_kg, price, add_bags] of [['كسبة صويا', 50, 27_00, 60], ['تبن مكبوس', 20, 4_25, 150]]) d.stockFeed(db, wh, { center_id: c1, product, bag_kg, price, add_bags, currency: 'USD' }, now - DAY);
  // مستلزمات المزارعين في مركز حصاد البلد: سماد وبذار، تُشترى نقدًا أو بالأجل حتى الحصاد
  for (const [product, category, bag_kg, price, add_bags] of [['سماد يوريا 46٪', 'fertilizer', 50, 32_00, 120], ['سماد سوبر فوسفات', 'fertilizer', 50, 28_00, 80], ['بذار قمح قاسٍ محسّن', 'seed', 50, 38_00, 60], ['بذار شعير', 'seed', 50, 24_00, 70]])
    d.stockFeed(db, wh, { center_id: c1, product, category, bag_kg, price, add_bags, currency: 'USD' }, now - DAY);
  // بيع من مخزون التاجر استُلم في مركز التجميع، ليظهر مستحق التاجر بعد خصم النسبة
  const tibn = db.prepare("SELECT id FROM feed_stock WHERE center_id=? AND product='تبن مكبوس'").get(c2).id;
  d.setFeedOrder(db, wh, d.reserveFeed(db, maher, tibn, 50, k('feed-m1'), now - DAY).id, 'picked_up', now - 20 * H);

  // المواشي: عروض تجريبية أخرى بالرأس وبالمزاد على القطيع كاملًا (أرقام تجريبية، ليست أسعار سوق)
  fx(yusuf, { title: 'عجول تسمين', category: 'livestock', species: 'calf', breed: 'شامي', sex: 'male', age_months: 8, avg_weight_kg: 210, quantity_milli: 6_000, price_basis: 'head', location: 'مزرعة أم يوسف', inspection_at: 'المعاينة يوميًا قبل الظهر', start_price: 980_00 }, 14);
  const hasan = get(27); d.topUpDemo(db, 27, 'USD', 15_000_00, 'seed-27', now - 30 * DAY);
  fx(hasan, { title: 'خراف تسمين بالكيلو قائمًا', category: 'livestock', species: 'sheep', breed: 'عواس', sex: 'male', age_months: 9, avg_weight_kg: 45, quantity_milli: 30_000, price_basis: 'kg', location: 'حظيرة حسن العبدالله', inspection_at: 'الوزن عند التسليم في مركز التجميع', start_price: 3_60 }, 14);
  fx(hasan, { title: 'نعاج عواس ولّادة', category: 'livestock', species: 'sheep', breed: 'عواس', sex: 'female', age_months: 30, avg_weight_kg: 55, quantity_milli: 20_000, price_basis: 'head', location: 'حظيرة حسن العبدالله', inspection_at: 'المعاينة بعد العصر', start_price: 190_00 }, 14);
  d.setMarketCommission(db, acc, 200, now); // 2% على السوق والمزادات والمواشي، قرار محمد في 26-11-2026. تسري على الأوامر اللاحقة
  { const id = d.createAuction(db, yusuf, { title: 'قطيع ماعز شامي', category: 'livestock', species: 'goat', breed: 'شامي', sex: 'mixed', age_months: 18, avg_weight_kg: 42, quantity_milli: 12_000, price_basis: 'lot', currency: 'USD', location: 'مزرعة أم يوسف', inspection_at: 'المعاينة غدًا ٩ صباحًا', start_price: 1_900_00, min_increment: 25_00, duration_ms: 24 * H }, now - H); listingDocs(id, now - H); d.approveAuction(db, ops, id, now - H); }

  // فروع تجريبية في محافظتين: مراكز التجميع الحالية وموظفا التشغيل والمستودع يتبعون الفرع الأول، والمدير والمحاسب في الإدارة العامة
  const b1 = d.createBranch(db, admin, { name: 'فرع منبج', governorate: 'حلب', address: 'منبج، ريف حلب، على الطريق الدولي' }, now - 20 * DAY);
  d.createBranch(db, admin, { name: 'فرع حمص', governorate: 'حمص' }, now - 20 * DAY);
  db.prepare('UPDATE feed_centers SET branch_id=?').run(b1);
  db.prepare('UPDATE users SET branch_id=? WHERE id IN (11,12)').run(b1);

  db.prepare('UPDATE auctions SET center_id=? WHERE opportunity_id IS NULL').run(c1); // التسليم من مركز التجميع الرئيسي

  // مركز تجميع تجريبي في محافظة ثانية، وخط نقل تجريبي بين المحافظتين (أرقام تجريبية، ليست أجور سوق)
  const cHoms = d.createFeedCenter(db, ops, { name: 'مركز تجميع حمص', location: 'حمص، المنطقة الصناعية' }, now - 10 * DAY);
  db.prepare('UPDATE feed_centers SET branch_id=(SELECT id FROM branches WHERE governorate=?) WHERE id=?').run('حمص', cHoms);
  // النقل: قريتا فرس صغير والكرسان التابعتان لمركز منبج (اسمان من محمد، 26-11-2026). التعرفة والمسافات أرقام تجريبية حتى يحددها (ليست أجور سوق) وأساس الحساب «بالوحدة لكل قرية». الإدارة تغيّر الأساس والأرقام من اللوحة
  d.setTransportSettings(db, acc, { mode: 'village', rate_km: 0 }, now);
  d.saveVillage(db, acc, { name: 'فرس صغير', center_id: c1, fee_head: 2_00, fee_bag: 30, fee_ton: 6_00, distance_km: 12, fee_trip: 25_00 }, now);
  // منطقة تجريبية للجزار والمربّي، ليظهر البيع المستعجل وترتيب الأقرب في العرض
  db.prepare("UPDATE users SET governorate='حلب', village_id=(SELECT id FROM transport_villages WHERE name='فرس صغير') WHERE id IN (24, 27)").run();
  d.saveRoute(db, acc, { from_gov: 'حلب', to_gov: 'حمص', fee_head: 6_00, fee_bag: 80, fee_ton: 15_00, distance_km: 190, fee_trip: 150_00 }, now);
  d.saveVillage(db, acc, { name: 'قرية الوعر', center_id: cHoms, fee_head: 2_50, fee_bag: 35, fee_ton: 7_00, distance_km: 8, fee_trip: 20_00 }, now);
  d.saveVillage(db, acc, { name: 'الكرسان', center_id: c1, fee_head: 3_00, fee_bag: 45, fee_ton: 9_00, distance_km: 20, fee_trip: 40_00 }, now);

  // طلب شراء تجريبي من الجزار، يصل إلى تاجر الأغنام والمربّي، وعليه عرض واحد
  const rq = d.createRequest(db, firas, { category: 'livestock', species: 'sheep', product: 'خراف للذبح', quantity_milli: 8000, unit: 'head', center_id: c1, note: 'وزن الرأس بين 40 و50 كغ', days: 5 }, now - 3 * H);
  d.offerOnRequest(db, yusuf, rq.id, { price: 160_00, note: 'عواس، جاهزة خلال يومين' }, now - 2 * H);

  // نشرة الأسعار التجريبية بالليرة السورية: نشرة أمس ثم نشرة اليوم، ليظهر التغير والمؤشر. أرقام للتجربة فقط وليست أسعار سوق
  // أصناف العلف والحبوب سمّاها محمد (26-11-2026): تبن، ذرة صفراء، سمسم، جلبان، علف كبسة — والعلف بالطن
  {
    const mL = d.addBulletinMarket(db, ops, 'سوق المواشي', now - 2 * DAY, 'حلب').id, mF = d.addBulletinMarket(db, ops, 'مركز الأعلاف والحبوب', now - 2 * DAY, 'حلب').id;
    const mO = d.addBulletinMarket(db, ops, 'سوق زيت الزيتون', now - 2 * DAY, 'حلب').id;
    const mH = d.addBulletinMarket(db, ops, 'سوق المواشي', now - 2 * DAY, 'حمص').id; // السوق نفسه في محافظة أخرى، بسعره
    const rows = [[mL, 'خروف عواس', 'livestock', 'كغ قائم', 52_000, 53_500], [mL, 'نعجة عواس', 'livestock', 'رأس', 2_900_000, 2_850_000], [mL, 'جدي ماعز شامي', 'livestock', 'رأس', 1_600_000, 1_600_000], [mL, 'عجل تسمين', 'livestock', 'كغ قائم', 48_000, 49_000],
      [mF, 'تبن', 'feed', 'طن', 1_800_000, 1_850_000], [mF, 'ذرة صفراء', 'grain', 'طن', 3_900_000, 3_800_000], [mF, 'سمسم', 'grain', 'طن', 14_500_000, 15_000_000], [mF, 'جلبان', 'grain', 'طن', 4_200_000, 4_200_000],
      [mF, 'علف كبسة', 'feed', 'طن', 3_600_000, 3_700_000], [mF, 'شعير', 'grain', 'طن', 3_300_000, 3_350_000], [mF, 'قمح', 'grain', 'طن', 4_000_000, 4_100_000],
      [mO, 'زيت زيتون بكر ممتاز، جديد', 'oil', 'تنكة 16 كغ', 1_250_000, 1_300_000], [mO, 'زيت زيتون بكر، جديد', 'oil', 'تنكة 16 كغ', 1_150_000, 1_150_000], [mO, 'زيت زيتون بكر، قديم', 'oil', 'تنكة 16 كغ', 1_000_000, 980_000], [mO, 'زيت زيتون عادي، قديم', 'oil', 'تنكة 16 كغ', 950_000, 920_000],
      [mH, 'خروف عواس', 'livestock', 'كغ قائم', 54_000, 54_500], [mH, 'نعجة عواس', 'livestock', 'رأس', 2_950_000, 2_900_000], [mH, 'عجل تسمين', 'livestock', 'كغ قائم', 49_500, 50_000]];
    const ids = rows.map(([market_id, name, category, unit, price]) => d.addBulletinItem(db, ops, { market_id, name, category, unit, price }, now - DAY - 6 * H).id);
    d.setBulletinPrices(db, ops, rows.map((r, i) => ({ id: ids[i], price: r[5] })), now - 2 * H);
    // سجل تجريبي لأسبوعين قبل نشرة أمس، ليظهر الرسم الصغير لحركة السعر (تذبذب ثابت محسوب، ليس من السوق)
    const hist = db.prepare('INSERT INTO bulletin_prices (item_id,price,set_by,at) VALUES (?,?,?,?)');
    rows.forEach((r, i) => { for (let k = 12; k >= 1; k--) hist.run(ids[i], Math.round(r[4] * (1 + (Math.sin(k * 0.55 + i) * 0.025) - k * 0.002) / 500) * 500, ops.id, now - DAY - 6 * H - k * DAY); });
  }

  // ٥) الحصص مثل الأسهم: فرصتان مرتبطتان بنشرة الأسعار، اشتُري أصلهما قبل أسبوعين، فتتحرك قيمة الحصة مع النشرة
  {
    const item = (name, gov = 'حلب') => db.prepare('SELECT i.id, i.price FROM bulletin_items i JOIN bulletin_markets m ON m.id=i.market_id WHERE i.name=? AND m.governorate=?').get(name, gov);
    const firstPrice = (id, from) => db.prepare('SELECT price FROM bulletin_prices WHERE item_id=? AND at>=? ORDER BY at LIMIT 1').get(id, from)?.price;
    const rate = 13_200_00, tB = now - 13 * DAY;
    const stakeOpp = (code, kind, title, assetTitle, qtyMilli, unit, it, unitsMilli, buyers, extra) => {
      const p0 = firstPrice(it.id, tB) ?? it.price;
      const cost = Math.round((unitsMilli / 1000) * p0 * 10000 / rate);            // تكلفة الأصل = قيمته بسعر النشرة يوم الشراء
      const shares = 50, price = Math.ceil((cost + 150_00) / shares / 100) * 100;     // وهامش للمصاريف
      const id = d.createOpportunity(db, admin, { asset_code: code, kind, title, asset_title: assetTitle, quantity_milli: qtyMilli, unit, location: 'مركز حصاد البلد، منبج',
        currency: 'USD', asset_cost: cost, est_expenses: 150_00, est_sale: null, shares_total: shares, share_price: price, fee_bps: 100,
        manager: 'مركز تشغيل البيزار', sale_method: 'مزاد في سوق المنصة حين يناسب السعر', distribution_rule: 'يوزَّع صافي البيع بعد المصاريف الفعلية ورسوم المنصة ١٪ بنسبة عدد الحصص.',
        if_not_funded: 'إذا لم يكتمل التمويل قبل الموعد تُعاد المبالغ كاملة.', funding_deadline: tB + 3 * DAY, bulletin_item_id: it.id, value_units_milli: unitsMilli, ...extra }, tB - DAY);
      d.publishOpportunity(db, admin, id, tB - DAY);
      buyers.forEach(([x, n]) => d.confirmReservation(db, x, d.reserveShares(db, x, id, n, k(`st${id}-${x.id}`), tB - 12 * H).id, tB - 12 * H));
      d.purchaseAsset(db, wh, id, { inspection: extra?.inspection ?? 'موزون ومفحوص في المركز' }, tB);
      d.startHolding(db, ops, id, 'في مستودع المركز حتى البيع', tB);
      return id;
    };
    const corn = stakeOpp('CR-2611-05', 'grain', 'دفعة ذرة صفراء — ١٥ طن', 'ذرة صفراء دفعة CR-2611-05', 15_000, 'طن', item('ذرة صفراء'), 15_000, [[layla, 20], [khaled, 15], [yusuf, 15]],
      { description: 'دفعة ذرة صفراء علفية مخزّنة في المركز. قيمة الحصة تتحرك يوميًا مع سعر الذرة في نشرة حلب.', inspection: 'رطوبة ١٣٪، شوائب ١٪، مقبول' });
    d.addExpense(db, acc, corn, 'تحميل ونقل إلى المستودع', 60_00, k('cr-e1'), tB + DAY);
    const lambs = stakeOpp('GN-2611-06', 'sheep', 'قطيع عواس للتسمين — ٣٠ رأسًا', 'خراف عواس قطيع GN-2611-06', 30_000, 'رأس', item('خروف عواس'), 1_260_000, [[samer, 20], [firas, 15], [maher, 15]],
      { description: 'ثلاثون خروف عواس بمتوسط ٤٢ كغ قائم، في حظيرة المركز. قيمة الحصة = الوزن القائم × سعر الكيلو في نشرة حلب.', inspection: '٣٠ رأسًا، متوسط الوزن ٤٢ كغ، بطاقة بيطرية' });
    // الفرصتان المفتوحتان للاشتراك مرتبطتان أيضًا: الشعير بالطن، والقطيع بالكيلو القائم
    d.linkOpportunityPrice(db, admin, barley, { bulletin_item_id: item('شعير').id, value_units_milli: 20_000 }, now);
    d.linkOpportunityPrice(db, admin, flock, { bulletin_item_id: item('خروف عواس').id, value_units_milli: 24 * 45 * 1000 }, now);
    // تمويل مزارع بالسلم: قمح قاسٍ يُسلَّم في حزيران، وطلب تمويل جديد من مزارع
    { const wheat = item('قمح'), est = Math.round((wheat.price * 100) / (rate / 100));
      const sl = SAL.createSalam(db, admin, { crop: 'قمح قاسٍ', qty_tons: 20, unit_price: 250_00, est_sale_unit: est, farmer_name: 'أبو محمود العلي', village: 'قرية الحمرا، ريف منبج', area_dunum: 60, yield_kg_dunum: 400,
        grade: 'قمح قاسٍ، رطوبة لا تزيد على 12٪، شوائب لا تزيد على 2٪، وزن الهكتوليتر 78 كغ على الأقل', delivery_from: now + 190 * DAY, delivery_to: now + 215 * DAY, delivery_place: 'مركز حصاد البلد، منبج',
        uses: [['بذار محسّن', 1_400_00], ['سماد يوريا وسوبر فوسفات', 1_700_00], ['حراثة وبذر', 900_00], ['ري تكميلي', 1_000_00]], guarantee_kind: 'guarantor', guarantee_note: 'كفيل: تاجر حبوب معروف في منبج، يلتزم بردّ ثمن أي نقص', funding_deadline: now + 10 * DAY, bulletin_item_id: wheat.id, publish: true }, now - 2 * DAY).id;
      const r1 = d.reserveShares(db, firas, sl, 12, k('sl-f'), now - DAY); d.confirmReservation(db, firas, r1.id, now - DAY);
      const r2 = d.reserveShares(db, layla, sl, 8, k('sl-l'), now - 20 * H); d.confirmReservation(db, layla, r2.id, now - 20 * H);
      SAL.requestFinancing(db, khaled, { village: 'قرية العريمة', crop: 'شعير', area_dunum: 40, yield_kg_dunum: 300, amount: 2_200_00, uses: [['بذار', 700_00], ['سماد', 900_00], ['حراثة', 600_00]], guarantee: 'رهن جرار زراعي', note: 'أرض بعل، أزرع الشعير كل عام.' }, now - 6 * H); }
    db.prepare('INSERT INTO opp_watch (user_id, opportunity_id, created_at) VALUES (?,?,?)').run(layla.id, lambs, now - DAY);
    // سوق الحصص: أبو خالد يعرض 5 من حصصه في الذرة بسعره، والمشتري يرى العرض في صفحة الفرصة
    d.listShares(db, khaled, corn, { shares: 5, price: 90_00 }, now - 3 * H);
    // استثمار شهري لليلى: 300 $ كل شهر يوم 1 في الحبوب والأعلاف (نُفّذ هذا الشهر، والتالي أول الشهر القادم)
    { const t = new Date(now + 3 * H); const pid = d.createPlan(db, layla, { amount: 300_00, day: 1, kind: 'grain' }, now - 2 * DAY).id;
      db.prepare('UPDATE invest_plans SET last_month=?, last_note=? WHERE id=?').run(`${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`, 'نُفّذت هذا الشهر في دفعة الشعير الموسمية.', pid); }
  }

  // ٠) دورات سابقة مكتملة (بيانات تجريبية) تظهر في «سجل الأداء»: شراء، رعاية أو تخزين، بيع، توزيع
  {
    const PAST = [
      ['SH-2606-01', 'grain', 'دفعة شعير — ٨ طن', 8_000, 'طن', 1_600_00, 80_00, 20, 90_00, 1_840_00, 150, 46],
      ['GN-2607-01', 'sheep', 'قطيع عواس للتسمين — ٢٠ رأسًا', 20_000, 'رأس', 4_400_00, 260_00, 50, 100_00, 5_350_00, 130, 58],
      ['CR-2608-01', 'grain', 'دفعة ذرة صفراء — ١٢ طن', 12_000, 'طن', 3_000_00, 120_00, 40, 80_00, 3_060_00, 105, 41],
      ['GN-2609-01', 'sheep', 'قطيع أغنام للتسمين — ٢٥ رأسًا', 25_000, 'رأس', 5_250_00, 310_00, 60, 95_00, 6_180_00, 80, 49],
    ];
    const buyers = [samer, maher, firas, yusuf];
    for (const x of buyers) d.topUpDemo(db, x.id, 'USD', 6_000_00, 'seed-past', now - 200 * DAY);
    d.topUpDemo(db, khaled.id, 'USD', 25_000_00, 'seed-past', now - 200 * DAY);
    PAST.forEach(([code, kind, title, q, unit, cost, exp, shares, price, sale, ago, len], i) => {
      const t0 = now - ago * DAY;
      const id = d.createOpportunity(db, admin, { asset_code: code, kind, title, asset_title: `${title} ${code}`, description: 'دورة سابقة مكتملة.', quantity_milli: q, unit,
        location: 'مركز حصاد البلد، منبج', currency: 'USD', asset_cost: cost, est_expenses: exp, est_sale: null, shares_total: shares, share_price: price, fee_bps: 100,
        manager: 'مركز تشغيل البيزار', sale_method: 'مزاد في سوق المنصة', distribution_rule: 'يوزَّع صافي البيع بعد المصاريف الفعلية ورسوم المنصة ١٪ بنسبة عدد الحصص.',
        if_not_funded: 'إذا لم يكتمل التمويل قبل الموعد تُعاد المبالغ كاملة.', funding_deadline: t0 + 3 * DAY }, t0);
      d.publishOpportunity(db, admin, id, t0);
      let left = shares; buyers.forEach((x, j) => { const n = j === buyers.length - 1 ? left : Math.floor(shares / buyers.length); left -= n; d.confirmReservation(db, x, d.reserveShares(db, x, id, n, k(`p${i}-${x.id}`), t0 + H).id, t0 + H); });
      d.purchaseAsset(db, wh, id, { inspection: kind === 'sheep' ? `${q / 1000} رأسًا، بطاقة بيطرية` : 'رطوبة ١٢٪، مقبول' }, t0 + DAY);
      proof(id, 'weigh', 'شهادة الميزان عند الشراء', 'استلام الأصل في المركز ووزنه على ميزان المركز.', t0 + DAY, kind === 'sheep' ? { count: q / 1000, weight_kg: (q / 1000) * 38, file: 'weigh' } : { weight_kg: q, file: 'weigh' });
      if (kind === 'sheep') proof(id, 'vet', 'الشهادة البيطرية', 'فحص القطيع ولقاحاته عند الشراء.', t0 + DAY, { count: q / 1000, file: 'vet' });
      d.startHolding(db, ops, id, kind === 'sheep' ? 'القطيع في الرعاية' : 'في مستودع المركز', t0 + DAY);
      proof(id, 'inspect', 'معاينة دورية', kind === 'sheep' ? 'القطيع بصحة جيدة، لا نفوق.' : 'الأكياس سليمة، لا رطوبة ظاهرة.', t0 + Math.round(len / 2) * DAY, kind === 'sheep' ? { count: q / 1000, weight_kg: (q / 1000) * 44 } : {});
      d.addExpense(db, acc, id, kind === 'sheep' ? 'علف ورعاية بيطرية' : 'تخزين ونقل', exp, k(`p${i}-e`), t0 + 2 * DAY);
      const a = d.listOpportunityForSale(db, ops, id, { price_basis: 'lot', start_price: sale, min_increment: 10_00, duration_ms: 24 * H }, t0 + (len - 2) * DAY);
      d.placeBid(db, khaled, a, sale, k(`p${i}-b`), t0 + (len - 2) * DAY + H);
      d.closeAuction(db, a, t0 + (len - 1) * DAY);
      { const o = db.prepare('SELECT * FROM orders WHERE auction_id=?').get(a); d.payOrder(db, khaled, o.id, t0 + (len - 1) * DAY + H); handOver(a, t0 + (len - 1) * DAY + 2 * H); }
      proof(id, 'sale', 'البيع والتسليم', 'سُلّم الأصل للمشتري بعد السداد.', t0 + (len - 1) * DAY + 2 * H);
      d.distribute(db, acc, id, t0 + len * DAY + 4 * H);
    });
  }

  // الاستلام برمز المشتري: ليلى اشترت ٤ نعاج عواس بسعر ثابت وسددت، واستلمت رأسين قبل ٣ ساعات، فالمبلغ محجوز ومهلة الاعتراض جارية
  {
    const fixed = db.prepare("SELECT id FROM auctions WHERE mode='fixed' AND title='نعاج عواس ولّادة' AND status='open'").get();
    if (fixed) {
      const o = d.buyFixed(db, layla, fixed.id, 4000, k('ly-buy'), now - 6 * H).order;
      d.payOrder(db, layla, o.id, now - 5 * H);
      d.recordArrival(db, ops, o.id, now - 4 * H);
      const code = db.prepare('SELECT handover_code c FROM orders WHERE id=?').get(o.id).c;
      const r = d.markDelivered(db, ops, o.id, now - 3 * H, { code, qty_milli: 2000, weight_milli: 88_000, note: 'رأسان بحالة جيدة، والباقي غدًا', ...vetOf({ category: 'livestock' }, now - 3 * H) });
      vetFile(r.handover_id, o, now - 3 * H);
    }
  }

  // استراتيجيات البيع: أرقام تقديرية تعرضها صفحة الفرصة
  {
    db.exec("CREATE TABLE IF NOT EXISTS opp_strategies (id INTEGER PRIMARY KEY, opportunity_id INTEGER NOT NULL, label TEXT NOT NULL, description TEXT, hold_days INTEGER, est_sale INTEGER NOT NULL, est_expenses INTEGER NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0)");
    const id = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code)?.id;
    const st = db.prepare('INSERT INTO opp_strategies (opportunity_id,label,description,hold_days,est_sale,est_expenses,is_default,sort) VALUES (?,?,?,?,?,?,?,?)');
    const L = id('GN-2611-06'), C = id('CR-2611-05'), O = id('OL-2611-07'), B = id('SH-2611-03');
    if (L) { st.run(L, 'تسمين 60 يومًا ثم البيع', 'نرعى القطيع حتى يقترب متوسط الوزن من 60 كغ، ثم نبيعه بالمزاد في سوق المنصة.', 75, 6_300_00, 600_00, 1, 1);
      st.run(L, 'البيع عند انتهاء الرعاية الأولى', 'نبيع بالمزاد بعد شهر. مدة أقصر وعائد أقل، وتعرّض أقل لتقلب الأسعار.', 30, 5_350_00, 250_00, 0, 2); }
    if (C) st.run(C, 'تخزين ثم البيع في موسم الطلب', 'نخزن الذرة في مستودع المركز ونبيعها حين يرتفع طلب المداجن.', 60, 4_900_00, 180_00, 1, 1);
    if (O) { st.run(O, 'البيع بالتنكة على مدار الموسم', 'نبيع التنكات تدريجيًا لتجار التجزئة.', 90, 3_300_00, 150_00, 1, 1);
      st.run(O, 'البيع بالجملة دفعة واحدة', 'مزاد واحد لكامل الكمية بعد شهر.', 30, 3_120_00, 80_00, 0, 2); }
    if (B) st.run(B, 'خطة الفرصة', 'شراء من المزارعين وبيع بالجملة للمداجن.', 45, 6_550_00, 200_00, 1, 1);
  }

  // إثبات وجود الأصل للفرص الحالية: فواتير، أوزان، معاينات دورية
  {
    const id = (code) => db.prepare('SELECT o.id FROM opportunities o JOIN assets a ON a.id=o.asset_id WHERE a.code=?').get(code).id;
    const tB = now - 13 * DAY, corn = id('CR-2611-05'), lambs = id('GN-2611-06'), oil = id('OL-2611-07');
    proof(corn, 'weigh', 'شهادة الميزان عند الشراء', 'وزن قائم 22,180 كغ، فارغ 7,160 كغ. رطوبة ١٣٪، شوائب ١٪.', tB, { weight_kg: 15_020, file: 'weigh' });
    proof(corn, 'inspect', 'معاينة المستودع', 'الأكياس مرصوصة على منصات، لا رطوبة ولا آفات. رطوبة العيّنة ١٢٫٨٪.', tB + 6 * DAY);
    proof(corn, 'count', 'جرد نصف شهري', 'أعيد وزن عيّنة من ٢٠ كيسًا وجُرد العدد.', now - 2 * DAY, { count: 300, weight_kg: 14_990 });
    proof(lambs, 'weigh', 'شهادة الميزان وعدّ القطيع', 'الخراف موسومة بأرقام الأذن ١ إلى ٣٠.', tB, { count: 30, weight_kg: 1_260, file: 'weigh' });
    proof(lambs, 'vet', 'الشهادة البيطرية', 'فحص القطيع ولقاحاته عند الشراء.', tB, { count: 30, file: 'vet' });
    proof(lambs, 'weigh', 'الوزن الأسبوعي', 'وزن جماعي على ميزان الحظيرة.', tB + 7 * DAY, { count: 30, weight_kg: 1_302 });
    proof(lambs, 'inspect', 'زيارة بيطرية', 'بعد نفوق رأس يوم ٩: لقاح التسمم المعوي لبقية القطيع، لا إصابات جديدة.', tB + 10 * DAY, { count: 29 });
    proof(lambs, 'weigh', 'الوزن الأسبوعي', 'وزن جماعي على ميزان الحظيرة.', now - DAY, { count: 29, weight_kg: 1_296 });
    // التسمين: الأهداف وقاعدة النفوق، والعلف المصروف، ورأس نافق عوّضه المشغّل
    for (const o of [lambs, id('GN-2611-02')].filter(Boolean)) FAT.setFatten(db, admin, o, { target_adg_g: 220, target_fcr: 6.5, allow_mort_pct: 2, excess_cover: 'operator' }, tB);
    [[tB, 260, 83_20, 'شعير مجروش ونخالة'], [tB + 5 * DAY, 140, 44_80, 'علف تسمين مركّب'], [tB + 9 * DAY, 120, 38_40, 'علف تسمين مركّب']]
      .forEach(([at, kg, cost, note], i) => FAT.addFeed(db, acc, lambs, { kg, cost, note, at, idem: `seed-feed-${i}` }, at));
    FAT.addDeath(db, admin, lambs, { heads: 1, cause: 'التهاب رئوي حاد', vet_name: 'د. أحمد الخلف', tags: '17', weight_kg: 41, idem: 'seed-death-1', at: tB + 9 * DAY }, tB + 9 * DAY);
    proof(oil, 'inspect', 'فحص عيّنة الزيت في المعصرة', 'حموضة ٠٫٤٪، طعم ورائحة سليمة. يُشترى بعد اكتمال التمويل.', now - 2 * H);
    proof(herd, 'weigh', 'شهادة الميزان وعدّ القطيع', 'معاينة لدى المربية.', t2 + DAY, { count: 40, weight_kg: 1_760, file: 'weigh' });
    proof(herd, 'vet', 'الشهادة البيطرية', 'فحص القطيع عند الشراء.', t2 + DAY, { count: 40, file: 'vet' });
    proof(herd, 'sale', 'البيع بالمزاد', 'بيع القطيع كاملًا، بانتظار التوزيع.', t2 + 6 * DAY);
    proof(done, 'sale', 'البيع والتسليم', 'بيع بالمزاد بسعر 226 $ للطن.', t + 10 * DAY + 2 * H);
  }

  // عقود المشاركة: كل مشارك وقّع عقد فرصته إلكترونيًا قبل حجزه، وأحدها موثّق لدى الكاتب بالعدل وآخر بموعد توثيق
  for (const r of db.prepare("SELECT opportunity_id o, user_id u, MIN(created_at) at FROM reservations WHERE status IN ('confirmed','held') GROUP BY opportunity_id, user_id ORDER BY MIN(created_at)").all())
    CT.recordSignature(db, r.u, r.o, { method: 'otp', ip: '0.0.0.0', ua: 'بيانات تجريبية' }, r.at - 60_000);
  { const k = db.prepare('SELECT id FROM opp_contracts WHERE user_id=24 ORDER BY id LIMIT 2').all();
    if (k[0]) db.prepare("UPDATE opp_contracts SET notary_status='notarized', notary_requested_at=signed_at+3600000, notary_office='الكاتب بالعدل الأول في منبج', notary_ref='م/1487/2026', notary_done_at=signed_at+2*86400000 WHERE id=?").run(k[0].id);
    if (k[1]) db.prepare("UPDATE opp_contracts SET notary_status='requested', notary_requested_at=?, notary_office='منبج' WHERE id=?").run(now - 3 * H, k[1].id); }

  // أمر تعبئة العلف من النموذج السابق: ١٬٠٠٠ كغ في أكياس ٢٠ كغ، أُنتج منها ٤٠٠ كغ
  db.prepare('INSERT INTO production_orders (id,title,bom,planned_kg,bag_kg,made_kg) VALUES (1,?,?,1000,20,400)').run('أمر تعبئة العلف', '١٬٠٠٠ كغ علف و٥٠ عبوة فارغة');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const p = process.env.HASAD_DB || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hasad-demo.sqlite');
  if (existsSync(p)) rmSync(p);
  seed(openDb(p), Date.now(), { uploads: process.env.HASAD_UPLOADS || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'uploads') });
  console.log('أُعيدت تهيئة البيانات التجريبية:', p);
}
