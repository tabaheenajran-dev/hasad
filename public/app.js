// واجهة البيزار. العرض فقط هنا؛ كل الحسابات الملزمة والوقت والصلاحيات على الخادم.
import { speechText, applyLexicon } from './speechnorm.js';
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { me: null, wallets: [], offset: 0, users: [], ships: [], ops: { st: 'all', cat: 'all', q: '' }, step: 0, feedCat: 'all', mkt: 'all', sellMode: 'auction' };
// بابان منفصلان: تطبيق المستخدمين على albizar.com، ولوحة التحكم للموظفين والإدارة على albizar.com/admin بدخول وجلسة مستقلين
const PANEL = /^\/admin\/?$/.test(location.pathname), SCOPE = PANEL ? 'panel' : 'app';
{ const f0 = window.fetch.bind(window); window.fetch = (u, o = {}) => (typeof u === 'string' && u.startsWith('/api/') ? f0(u, { ...o, headers: { ...(o.headers || {}), 'X-Scope': SCOPE } }) : f0(u, o)); }
const serverNow = () => Date.now() + S.offset;
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-xxxx`);

async function api(method, path, body) {
  let r;
  try { r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); }
  catch { const e = new Error('لا اتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.'); e.code = 'OFFLINE'; throw e; }
  const j = await r.json();
  if (j.now) S.offset = j.now - Date.now();
  if (!j.ok) { const e = new Error(j.message || 'تعذّر تنفيذ الطلب'); e.code = j.code; throw e; }
  return j.data;
}
function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3800); }

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const SYM = { USD: '$', SYP: 'ل.س' };
// المقابل بالليرة حسب سعر الصرف الذي تحدده الإدارة. لا يظهر ما لم يُدخل السعر
// الأسعار تُعرض بالليرة السورية حسب سعر صرف اليوم الذي تحدده الإدارة، ومعها قيمتها بالدولار.
// إن لم تحدد الإدارة سعرًا، أو أخفته، يظهر السعر بالدولار كما سُجّل
const sypOn = () => !!(S.fx?.rate && S.fx.visible !== false);
const fxEq = () => '';
const money = (minor, cur = 'USD') => (minor == null ? '—'
  : cur === 'USD' && sypOn() ? `<span class="num">${nf.format(Math.round((minor * S.fx.rate) / 10000))} ل.س</span><small class="usd num" dir="ltr">${nf.format(minor / 100)} $</small>`
  : `<span class="num">${nf.format(minor / 100)} ${SYM[cur] || esc(cur)}</span>`);
const qty = (milli, unit) => `<span class="num">${nf.format(milli / 1000)}</span> ${esc(unit)}`;
const toMinor = (v) => Math.round(parseFloat(v) * 100);
const dt = (ms) => new Date(ms).toLocaleString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const BASIS = { ton: 'للطن', bag: 'للكيس', head: 'للرأس', lot: 'للدفعة كاملة', kg: 'للكيلو قائمًا' };
// البيع بالعبوة يُسمّى بوحدة البائع: «للتنكة» لزيت الزيتون بدل «للكيس»
const basisOf = (a) => { const u = String(a.unit || '').trim(); if (a.price_basis !== 'bag' || !u || u === 'كيس') return BASIS[a.price_basis]; return esc(u.startsWith('ال') ? 'ل' + u : 'لل' + u); };
const IC = {
  chart: '<path d="M4 19h16M6 16l4-5 3 3 5-7"/><path d="M15 7h3v3"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
  gavel: '<path d="m13.5 3.5 7 7-2.5 2.5-7-7zM12.5 9.5 4 18l2 2 8.5-8.5M3 21h9"/>',
  shares: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" fill="currentColor"/>',
  slip: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3"/>',
  truck: '<path d="M2.5 6h11v10h-11zM13.5 10h4l3.5 3.5V16h-7.5zM6.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>',
  board: '<path d="M9 4h6v3H9zM9 5.5H5V20h14V5.5h-4M8.5 13.5l2.5 2.5 4.5-5"/>',
  factory: '<path d="M3 20V10l6 4v-4l6 4V5h4v15zM7 17h2M12 17h2"/>',
  shield: '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6zM9 12l2 2 4-4"/>',
  pharm: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/>',
  vet: '<path d="M6 3v5a4 4 0 0 0 8 0V3"/><path d="M10 12v3a4 4 0 0 0 8 0v-2"/><circle cx="18" cy="11" r="2"/><path d="M5 3h2M13 3h2"/>',
  route: '<path d="M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6"/>',
  grain: '<path d="M12 21V8M12 8c-1.8-.8-2.8-2.6-2.8-4.8C11 3.4 12 5.4 12 8zM12 8c1.8-.8 2.8-2.6 2.8-4.8C13 3.4 12 5.4 12 8zM12 13c-1.6-1.6-3.6-1.8-5.2-3.4 2.4-.8 4.4.4 5.2 3.4zM12 13c1.6-1.6 3.6-1.8 5.2-3.4-2.4-.8-4.4.4-5.2 3.4zM12 18c-1.6-1.6-3.6-1.8-5.2-3.4 2.4-.8 4.4.4 5.2 3.4zM12 18c1.6-1.6 3.6-1.8 5.2-3.4-2.4-.8-4.4.4-5.2 3.4z"/>',
  feed: '<path d="M8 3.5h8L14.5 7h-5zM9.5 7C6.2 9 5 12.8 5 16a4 4 0 0 0 4 4h6a4 4 0 0 0 4-4c0-3.2-1.2-7-4.5-9M9 13.5h6"/>',
  sheep: '<path d="M8.5 9.5a3 3 0 0 1 5-2 3 3 0 0 1 4.8 2.3 3 3 0 0 1-.8 5.7H9a3 3 0 0 1-.5-6zM10 15.5V20M16 15.5V20"/><path d="M8.5 10.5 5 9.5 3.5 11.5l1.5 2 3-.5"/>',
  meat: '<path d="M14.5 4a5.5 5.5 0 0 1 3.9 9.4c-2 2-4.9 2-6.9 4l-3 2.1-2-2 2.1-3c2-2 2-4.9 4-6.9A5.5 5.5 0 0 1 14.5 4z"/><circle cx="14.5" cy="9.5" r="1.6"/>',
  other: '<path d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8"/>',
  leaf: '<path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14zM5 19l7-7"/>',
  fruit: '<path d="M12 7.5c-2-1.6-6.5-1.2-6.5 4 0 4.4 3 8.5 5 8.5.7 0 1-.4 1.5-.4s.8.4 1.5.4c2 0 5-4.1 5-8.5 0-5.2-4.5-5.6-6.5-4z"/><path d="M12 7.5c0-2 .8-3.5 2.5-4.5"/>',
  ship: '<path d="M3 15.5l1.8 4h14.4l1.8-4zM5.5 15.5V10h13v5.5M9 10V6.5h6V10M12 3.5v3"/>',
  oil: '<path d="M12 3.5c3.2 4.2 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.8-6.8 6-11z"/><path d="M9.3 15.2a2.8 2.8 0 0 0 2.7 2.6"/>',
};
const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${IC[n] || IC.other}</svg>`;
const CAT = { grain: 'الحبوب', livestock: 'المواشي', sheep: 'الأغنام الحية', feed: 'الأعلاف', meat: 'الذبائح', oil: 'زيت الزيتون', byproduct: 'المنتجات الجانبية', other: 'أخرى' };
const SHIP_UNIT = { grain: 'طن', feed: 'كيس', sheep: 'رأس', meat: 'ذبيحة' };
const SHIP_DESC = { grain: 'طلب التاجر، دفعات المزارعين، الوزن والفحص.', feed: 'طلبات المربين، حد الشراء الجماعي، توزيع الحصص.', sheep: 'مطابقة القطيع، المعاينة، البيع بالرأس أو بالوزن.', meat: 'طلبات الجزارين، وزن الذبائح، جولة التسليم.' };
const SHIP_ACT = { grain: 'تسجيل وزن وفحص', feed: 'تسجيل حصة مورد', sheep: 'تسجيل نتيجة المعاينة', meat: 'تسجيل تجهيز الذبائح' };
const TYPES = {
  feed_trader: ['تاجر علف', 'feed', 'اعرض أصنافك وأسعارك، وسلّم أكياسك لمركز التجميع ليستلمها المربّون.'],
  grain_trader: ['تاجر حبوب', 'grain', 'اعرض حبوبك بالكيس أو بالطن في مركز التجميع، واطلب توريدًا بمواصفاتك.'],
  sheep_trader: ['تاجر أغنام', 'sheep', 'اعرض قطيعك في المزاد وحدّد موعد المعاينة.'],
  breeder: ['مربّي', 'sheep', 'أضف مواشيك وبعها بالرأس أو بالكيلو قائمًا، واحجز علفك من المركز.'],
  butcher: ['جزار', 'meat', 'سجّل طلب ذبائح أسبوعيًا بالعدد ونطاق الوزن وموعد التسليم.'],
  buyer: ['مشتري', 'other', 'زايد، احجز علفًا، وشارك بحصة في دفعة أو قطيع.'],
  vet_pharmacy: ['صيدلية بيطرية', 'pharm', 'اعرض أدويتك ولقاحاتك ومستلزماتك البيطرية لمربّي محافظتك، واستلم الطلبات والوصفات.'],
  agri_pharmacy: ['صيدلية زراعية', 'pharm', 'اعرض مبيداتك وأسمدتك وبذورك لمزارعي محافظتك، واستلم الطلبات والوصفات.'],
};
const START = {
  feed_trader: [['#/feed', 'افتح مخزونك وأضف أصنافك'], ['#/auctions/new', 'اعرض علفًا في المزاد'], ['#/requests/new', 'اطلب حبوبًا للتصنيع']],
  grain_trader: [['#/feed', 'افتح مخزونك وأضف أصنافك'], ['#/requests/new', 'اطلب حبوبًا'], ['#/auctions/new', 'اعرض دفعة في المزاد']],
  sheep_trader: [['#/livestock/new', 'أضف مواشيك للبيع'], ['#/feed', 'احجز علفًا من مركز'], ['#/opps', 'فرص الحصص']],
  breeder: [['#/livestock/new', 'أضف مواشيك للبيع'], ['#/feed', 'احجز علفًا من مركز'], ['#/livestock', 'تصفح المواشي']],
  butcher: [['#/requests/new', 'اطلب مواشي أو ذبائح'], ['#/livestock', 'اشترِ مواشي'], ['#/mine', 'متابعة التسليم']],
  buyer: [['#/auctions', 'تصفح المزادات'], ['#/feed', 'مراكز العلف والحبوب'], ['#/opps', 'فرص الحصص']],
  vet_pharmacy: [['#/pharmacy', 'سجّل صيدليتك وترخيصها'], ['#/pharmacy', 'أضف أصنافك'], ['#/herd', 'دفتر المربّي']],
  agri_pharmacy: [['#/pharmacy', 'سجّل صيدليتك وترخيصها'], ['#/pharmacy', 'أضف أصنافك'], ['#/calendar', 'تقويم المزارع']],
};
const unitOf = (x) => (x.unit === 'ton' ? 'طن' : 'كيس'), packOf = (x) => (x.unit === 'ton' ? 'بالطن' : `كيس <span class="num">${x.bag_kg}</span> كغ`);
const FEED_ST = { reserved: ['محجوز بانتظار الاستلام', 'warn'], picked_up: ['استُلم', 'ok'], cancelled: ['ملغى', 'done'], expired: ['انتهت مهلة الاستلام', 'bad'] };
const SHIP_TAG = { need: 'warn', ready: 'ok', done: 'done' };
const mark = (c) => { if (c === 'oil') return `<span class="mark oil" aria-hidden="true">${ic('oil')}</span>`; if (c === 'livestock') c = 'sheep'; return `<span class="mark ${SHIP_UNIT[c] ? c : 'other'}" aria-hidden="true">${ic(SHIP_UNIT[c] ? c : 'other')}</span>`; };
const SPECIES = { sheep: 'أغنام', goat: 'ماعز', cattle: 'أبقار', calf: 'عجول', camel: 'إبل' }, SEX = { male: 'ذكور', female: 'إناث', mixed: 'ذكور وإناث' };
const kgOf = (milli) => `<span class="num">${nf.format(milli / 1000)}</span> كغ`;
// جدول الرسوم: خانة فارغة = لا قاعدة، فتبقى نسبة السوق
const optMinor = (v) => (v == null || String(v).trim() === '' ? null : Math.round(parseFloat(v) * 100));
const optInt = (v) => (v == null || String(v).trim() === '' ? null : Math.round(+v));
const optBps = (v) => (v == null || String(v).trim() === '' ? null : Math.round(parseFloat(v) * 100));
const minorIn = (v) => (v == null ? '' : v / 100);
const FEE_CUR = ['USD', 'SYP'];
const feeAmt = (o) => FEE_CUR.filter((c) => o?.[c] != null).map((c) => money(o[c], c)).join(' أو ') || '<span class="muted">نسبة السوق</span>';
const feeNote = (bps) => (bps == null ? '' : bps > 0 ? `نسبة المنصة <span class="num">${nf.format(bps / 100)}%</span> تُخصم من ثمن البيع عند سداد المشتري.` : 'لا نسبة للمنصة على هذا البيع الآن.');
const TR_MODE = { off: 'النقل متوقف', village: 'بالوحدة لكل قرية', km: 'بالكيلومتر للنقلة', trip: 'مبلغ ثابت للنقلة' };
const trLines = (o, me) => `${o.transport_buyer > 0 ? `<div class="tk"><span>النقل والتوصيل إلى ${esc(o.dest_village || 'وجهتك')}</span><b>+ ${money(o.transport_buyer, o.currency)}</b></div>` : ''}${o.transport_seller > 0 && (me === o.seller_id || isStaff()) ? `<div class="tk"><span>النقل من قرية البائع إلى المركز، من ثمنه</span><b>− ${money(o.transport_seller, o.currency)}</b></div>` : ''}`;
const boardLine = (o) => (o.boarding_fee > 0 ? `رسم الإيواء ${money(o.boarding_fee, o.currency)} عن <span class="num">${o.boarding_days}</span> يوم` : o.boarding_due?.fee > 0 ? `رسم الإيواء حتى الآن ${money(o.boarding_due.fee, o.currency)} عن <span class="num">${o.boarding_due.days}</span> يوم، يُدفع عند الاستلام` : o.arrived_at && o.status !== 'delivered' ? 'المواشي في المركز' : '');
const weighForm = (o) => `<form data-form="weigh" data-id="${o.id}" class="row"><input name="kg" type="number" step="0.1" min="0.1" placeholder="الوزن القائم كغ" style="width:150px" required aria-label="الوزن القائم بالكيلو"><button class="btn sm">${o.weight_milli ? 'صحّح الوزن' : 'سجّل الوزن'}</button></form>`;
const isLive = (a) => a.category === 'livestock' || a.category === 'sheep';
const isOil = (a) => a.category === 'oil';
const OIL_GRADE = { extra_virgin: 'بكر ممتاز', virgin: 'بكر', ordinary: 'عادي' };
const OIL_AGE = { new: 'جديد', old: 'قديم' };
const oilAgeSel = `<label>جديد أم قديم<select name="oil_age" required><option value="">اختر</option><option value="new">جديد، من موسم هذا العام</option><option value="old">قديم، من موسم سابق</option></select></label>`;
const acid = (v) => `${nf.format(v / 100)}%`;
const oilLine = (a) => [a.oil_age && `<b>زيت ${OIL_AGE[a.oil_age]}</b>`, a.oil_grade && OIL_GRADE[a.oil_grade], a.oil_acidity != null && `حموضة <bdi class="num" dir="ltr">${acid(a.oil_acidity)}</bdi>`, a.oil_season && `موسم <span class="num">${esc(a.oil_season)}</span>`, a.oil_press && esc(a.oil_press)].filter(Boolean).join('، ');
const ageOf = (m) => (m >= 24 && m % 12 === 0 ? `<span class="num">${m / 12}</span> سنوات` : m === 12 ? 'سنة' : `<span class="num">${m}</span> شهرًا`);
const liveLine = (a) => [a.species && SPECIES[a.species], a.breed && esc(a.breed), a.sex && SEX[a.sex], a.age_months && ageOf(a.age_months), a.avg_weight_kg && `متوسط الوزن <span class="num">${a.avg_weight_kg}</span> كغ`].filter(Boolean).join('، ');
const A_ST = { pending: ['بانتظار الاعتماد', 'warn'], open: ['مفتوح', 'ok'], sold: ['أُرسي', 'info'], unsold: ['أُغلق دون بيع', 'bad'], cancelled: ['ملغى', 'bad'] };
const O_ST = { draft: ['مسودة', 'warn'], open: ['مفتوحة للمشاركة', 'ok'], funded: ['اكتمل التمويل', 'info'], asset_purchased: ['اشتُري الأصل', 'info'], holding: ['تخزين أو رعاية', 'info'], listed: ['معروض للبيع', 'warn'], sold: ['تم البيع', 'ok'], distributed: ['وُزّعت الحصيلة', 'ok'], cancelled: ['ملغاة', 'bad'] };
const FLOW = ['open', 'funded', 'asset_purchased', 'holding', 'listed', 'sold', 'distributed'];
const R_ST = { held: ['حجز مؤقت', 'warn'], confirmed: ['مشاركة مؤكدة', 'ok'], refunded: ['أُعيد المبلغ', 'bad'] };
const ORD = { awaiting_weight: ['بانتظار الوزن عند التسليم', 'warn'], awaiting_payment: ['بانتظار السداد', 'warn'], paid: ['مسدَّد ومحجوز — بانتظار الاستلام', 'info'], delivered: ['سُلِّم', 'ok'], void: ['ملغى', 'bad'], refunded: ['أُعيد المبلغ', 'bad'] };
const tag = ([t, c]) => `<span class="tag ${c}">${t}</span>`;
const isStaff = () => S.me && ['admin', 'ops', 'warehouse', 'accountant'].includes(S.me.role);
const can = (...roles) => S.me && roles.includes(S.me.role);

function countdown(ends) { return `<span class="num clock" data-ends="${ends}"></span>`; }
function tick() {
  for (const el of document.querySelectorAll('[data-ends]')) {
    const left = +el.dataset.ends - serverNow();
    if (left <= 0) { el.textContent = 'انتهى'; if (!el.dataset.fired) { el.dataset.fired = 1; setTimeout(route, 1200); } continue; }
    el.classList.toggle('soon', left < 30 * 60 * 1000);
    const s = Math.floor(left / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    el.textContent = h >= 24 ? `${Math.floor(h / 24)} يوم ${h % 24} س` : `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
}
setInterval(tick, 1000);

// ───────── الهيكل ─────────
const phone = matchMedia('(max-width: 860px)'); // صفحة الإدارة للكمبيوتر فقط
phone.addEventListener('change', () => { if ((location.hash || '') === '#/admin') route(); });
const NAV = PANEL ? [
  ['التشغيل', [['#/admin', 'الإدارة والتسويات', 'shield'], ['#/ops', 'أكمل الشحنة', 'board'], ['#/supply', 'توريد المنصة', 'truck'], ['#/make', 'التصنيع والتعبئة', 'factory'], ['#/support', 'خدمة العملاء', 'slip']]],
  ['السوق والتمويل', [['#/auctions', 'العروض والاعتماد', 'gavel'], ['#/livestock', 'المواشي', 'sheep'], ['#/opps', 'فرص الحصص', 'shares'], ['#/farm', 'تمويل الموسم', 'leaf'], ['#/credit', 'الشراء بالأجل', 'slip'], ['#/feed', 'مراكز العلف والحبوب', 'feed'], ['#/requests', 'طلبات الشراء', 'slip'], ['#/prices', 'نشرة الأسعار', 'chart']]],
  ['الأقسام الجديدة', [['#/sacrifice', 'أضحيتك من البيزار', 'sheep'], ['#/book', 'احجز بيعك', 'board'], ['#/warehouse', 'إيصال المستودع', 'feed'], ['#/herd', 'دفتر المربّي', 'slip'], ['#/services', 'المعدات والعمالة', 'truck'], ['#/team', 'فريق البيزار', 'vet'], ['#/pharmacy', 'الصيدليات البيطرية والزراعية', 'pharm'], ['#/group', 'الشراء الجماعي والحملات', 'feed'], ['#/live', 'بث مباشر', 'gavel'], ['#/byproducts', 'المنتجات الجانبية', 'board'], ['#/calendar', 'تقويم المزارع', 'leaf']]],
  ['النماذج', [['#/notary', 'توثيق العقود لدى الكاتب بالعدل', 'slip'], ['#/print/vet', 'نموذج الشهادة البيطرية', 'slip'], ['#/verify', 'التحقق من شهادة أو عقد', 'shield']]],
] : [
  ['السوق', [['#/', 'الرئيسية', 'home'], ['#/auctions', 'السوق والمزادات', 'gavel'], ['#/livestock', 'المواشي', 'sheep'], ['#/oil', 'زيت الزيتون', 'oil'], ['#/opps', 'فرص الحصص', 'shares'], ['#/mine', 'حصصي', 'slip'], ['#/record', 'سجل الأداء', 'chart'], ['#/requests', 'طلبات الشراء', 'slip'], ['#/urgent', 'بيع مستعجل', 'truck'], ['#/feed', 'مراكز العلف والحبوب', 'feed'], ['#/feed/mix', 'حاسبة خلطة العلف', 'feed'], ['#/credit', 'الشراء بالأجل', 'slip'], ['#/farm', 'تمويل الموسم', 'leaf'], ['#/prices', 'نشرة الأسعار', 'chart']]],
  ['خدمات المزارع والمربّي', [['#/sacrifice', 'أضحيتك من البيزار', 'sheep'], ['#/book', 'احجز بيعك', 'board'], ['#/warehouse', 'إيصال المستودع', 'feed'], ['#/herd', 'دفتر المربّي', 'slip'], ['#/services', 'المعدات والعمالة', 'truck'], ['#/team', 'فريق البيزار', 'vet'], ['#/pharmacy', 'الصيدليات البيطرية والزراعية', 'pharm'], ['#/group', 'الشراء الجماعي والحملات', 'feed'], ['#/live', 'بث مباشر', 'gavel'], ['#/byproducts', 'المنتجات الجانبية', 'board'], ['#/calendar', 'تقويم المزارع', 'leaf']]],
  ['قريبًا', [['#/veg', 'سوق الخضار', 'leaf'], ['#/fruits', 'سوق الفواكه والثمار', 'fruit'], ['#/export', 'التصدير', 'ship']]],
  ['عن التطبيق', [['#/scenario', 'كيف يعمل التطبيق', 'route']]],
];
// زر «بث مباشر» في أعلى التطبيق: يحمرّ وينبض حين يعمل بث من السوق
async function liveTick() { try { const g = await api('GET', '/api/live/general'), l = await api('GET', '/api/live'); const on = g.live || l.some((a) => a.live_push); if (on !== !!S.liveOn) { S.liveOn = on; document.querySelectorAll('.livebtn').forEach((b) => b.classList.toggle('on', on)); } } catch {} }
setTimeout(liveTick, 1500); setInterval(liveTick, 30_000);
function chrome() {
  const h = location.hash || '#/';
  const hrefs = NAV.flatMap(([, l]) => l.map(([x]) => x)).filter((x) => x !== '#/' && h.startsWith(x)), act = hrefs.sort((a, b) => b.length - a.length)[0];
  const on = (href) => (href === '#/' ? h === '#/' : href === act) ? 'on' : '';
  const groups = NAV;
  const glyph = ic;
  $('#nav').innerHTML = groups.map(([g, links]) => `<p class="navlabel">${g}</p>` + links.map(([href, t, i]) => `<a class="nav-button ${on(href)}" href="${href}">${glyph(i)}${t}</a>`).join('')).join('');
  const flat = groups.flatMap(([, links]) => links).filter(([href]) => href !== '#/scenario');
  // الشريط السفلي على الجوال: ستة أزرار ثابتة بسطر واحد، والباقي في «المزيد»
  const TABS5 = PANEL ? [['#/ops', 'الشحنات', 'board'], ['#/auctions', 'العروض', 'gavel'], ['#/supply', 'التوريد', 'truck'], ['#/feed', 'العلف', 'feed'], ['#/support', 'العملاء', 'slip'], ['#/more', 'المزيد', 'board']]
    : [['#/', 'الرئيسية', 'home'], ['#/auctions', 'السوق', 'gavel'], ['#/livestock', 'المواشي', 'sheep'], ['#/oil', 'الزيت', 'oil'], ['#/urgent', 'مستعجل', 'truck'], ['#/more', 'المزيد', 'board']];
  const inTabs = TABS5.slice(0, -1).some(([href]) => on(href));
  $('#tabbar').innerHTML = TABS5.map(([href, t, i]) => `<a class="${href === '#/more' ? (inTabs ? '' : 'on') : on(href)}" href="${href}">${glyph(i)}<span>${t}</span></a>`).join('');
  $('#crumb').textContent = groups.flatMap(([, l]) => l).find(([href]) => on(href))?.[1] || 'البيزار';
  const usd = S.wallets.find((w) => w.currency === 'USD')?.balance ?? 0;
  $('#who').innerHTML = `<a class="livebtn ${S.liveOn ? 'on' : ''}" href="#/live" aria-label="بث مباشر${S.liveOn ? '، يعمل الآن' : ''}"><i></i>بث مباشر</a>${S.fx?.rate ? `<span class="fxchip" title="سعر الصرف الذي حددته الإدارة">الدولار <b class="num">${nf.format(S.fx.rate / 100)}</b> ل.س</span>` : ''}${S.me ? '' : PANEL ? '' : '<a class="btn sm" href="#/register">سجّل حسابًا</a>'}${S.me ? `<a class="bell" href="#/notifications" aria-label="الإشعارات${S.unread ? `، ${S.unread} جديدة` : ''}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/></svg>${S.unread ? `<b class="num">${S.unread}</b>` : ''}</a>` : ''}${S.me ? `<span class="muted wl">رصيد تجريبي</span><span class="wallet">${money(usd)}</span>` : ''}
    ${S.me ? '<button type="button" class="btn sm ghost" data-act="logout">خروج</button>' : ''}${S.users.length ? `<select id="userSel" aria-label="تبديل الحساب التجريبي"><option value="">${PANEL ? 'خروج' : 'زائر'}</option>
    ${S.users.map((u) => `<option value="${u.id}" ${S.me?.id === u.id ? 'selected' : ''}>${esc(u.name)} — ${esc(u.kind || '')}</option>`).join('')}</select>` : ''}`;
  document.body.classList.toggle('panel', PANEL);
  for (const b of document.querySelectorAll('.brand')) { b.href = PANEL ? '#/admin' : '#/'; const sm = b.querySelector('small'); if (sm) sm.textContent = PANEL ? 'لوحة التحكم' : 'مركز التوريد والتجميع'; }
  ticker();
  $('#sidefoot').innerHTML = `<span class="avatar">${esc((S.me?.name || 'ز')[0])}</span><div><b>${esc(S.me?.name || 'زائر')}</b><small>${esc(S.me?.kind || (PANEL ? 'لوحة التحكم' : 'مساحة العمل التجريبية'))}</small></div>`;
}
async function sendAuthCode(phone, signup, via, needs = false) {
  const r = await api('POST', '/api/auth/code', { phone, via });
  S.auth = { phone: String(phone).trim(), signup, needs, channel: r.channel, sms_button: !!r.sms_button, demo: r.demo_code || null };
  route();
}
async function refreshMe() { const d = await api('GET', '/api/me'); S.me = d.user; S.wallets = d.wallets; S.unread = d.user ? (await api('GET', '/api/notifications')).unread : 0; try { S.fx = await api('GET', '/api/fx'); } catch { S.fx = null; } try { S.bul = await api('GET', '/api/bulletin'); } catch { S.bul = null; } }

// ───────── البطاقات ─────────
function auctionRow(a) {
  const open = a.status === 'open', fixed = a.mode === 'fixed';
  return `<a class="lrow" href="#/auctions/${a.id}">${mark(a.category)}
    <div><h3>${esc(a.title)}</h3><div class="sub">${a.urgent && open ? '<span class="tag warn">مستعجل</span> ' : ''}${fixed ? '<span class="tag info">بيع مباشر</span> ' : ''}${qty(a.quantity_milli, a.unit)}، ${esc(a.location || '')}${a.species ? `<br>${liveLine(a)}` : ''}${isOil(a) ? `<br>${oilLine(a)}` : ''}</div></div>
    <div><span class="lbl">${fixed ? 'السعر' : a.top_amount ? 'أعلى عرض' : 'سعر البداية'} ${basisOf(a)}</span><span class="val">${money(a.top_amount ?? a.start_price, a.currency)}</span>${fxEq(a.top_amount ?? a.start_price, a.currency)}</div>
    <div class="time">${!open ? tag(A_ST[a.status]) : fixed ? `<span class="lbl">المتاح</span><b>${qty(a.remaining_milli, a.unit)}</b>` : `<span class="lbl">يُغلق خلال</span>${countdown(a.ends_at)}`}</div>
    <span class="go btn sm ${open ? '' : 'ghost'}">${!open ? 'النتيجة' : fixed ? 'اشترِ' : 'زايد'}</span></a>`;
}
// تقييم البائع: المتوسط وعدد التقييمات
const starsOf = (r) => (r?.count ? `<span class="stars" title="${r.avg} من 5"><span aria-hidden="true">★</span> <b class="num">${nf.format(r.avg)}</b> <span class="small muted">(${r.count} تقييم)</span></span>` : '<span class="small muted">لا تقييم بعد</span>');
// بطاقة العرض على الجوال، كما في الشاشات المعتمدة: العنوان والوصف والوسم، ثم السعر والمدة تحت خط متقطع
const CAT_TAG = { grain: ['حبوب', 'g'], feed: ['أعلاف', 'f'], livestock: ['مواشٍ', 'l'], sheep: ['مواشٍ', 'l'], meat: ['ذبائح', 'l'], oil: ['زيت زيتون', 'o'], other: ['أخرى', 'g'] };
function mcard(a, extra = '') {
  const open = a.status === 'open', fixed = a.mode === 'fixed', price = a.top_amount ?? a.start_price;
  const tagEl = a.urgent && open ? '<span class="mtag u">مستعجل</span>' : fixed ? '<span class="mtag d">بيع مباشر</span>' : '<span class="mtag a">مزاد</span>';
  return `<a class="mc lrow-s" href="#/auctions/${a.id}"><div class="mc-top"><div class="mc-t"><b>${esc(a.title)}</b><span>${qty(a.quantity_milli, a.unit)}${a.location ? `، ${esc(a.location)}` : ''}${a.species ? `. ${liveLine(a)}` : ''}${isOil(a) ? `. ${oilLine(a)}` : ''}</span>${extra}</div>${tagEl}</div>
    <div class="mc-foot"><div><span class="lbl">${fixed ? 'السعر' : a.top_amount ? 'أعلى عرض' : 'سعر البداية'} ${basisOf(a)}</span><b class="mprice num">${money(price, a.currency)}</b>${fxEq(price, a.currency)}</div>
    <div class="mc-meta">${!open ? tag(A_ST[a.status]) : fixed ? `<span class="lbl">المتاح</span><b>${qty(a.remaining_milli, a.unit)}</b>` : `<span class="lbl">يُغلق خلال</span><b>${countdown(a.ends_at)}</b>`}</div>
    ${open ? `<span class="mc-go">${fixed ? 'اشترِ' : 'زايد'}</span>` : ''}</div></a>`;
}
// بطاقة صغيرة للشبكة ذات العمودين في الرئيسية
const mtile = (a) => `<a class="mt lrow-s" href="#/auctions/${a.id}"><span class="mtag ${CAT_TAG[a.category]?.[1] || 'g'}">${CAT_TAG[a.category]?.[0] || ''}</span><b>${esc(a.title)}</b><span class="sub">المتاح ${qty(a.remaining_milli, a.unit)}${a.location ? `، ${esc(a.location)}` : ''}</span><span class="mprice"><b class="num">${money(a.start_price, a.currency)}</b> <small>${basisOf(a)}</small></span></a>`;
const ledger = (list, empty) => (list.length ? (phone.matches ? `<div class="mlist">${list.map((a) => mcard(a)).join('')}</div>` : `<div class="ledger">${list.map(auctionRow).join('')}</div>`) : `<div class="card empty">${empty}</div>`);
// حقل الحصص: كل حصة خانة. الأخضر مؤكد، الرملي محجوز مؤقتًا، الليموني اختيارك، القمحي حصصك
function shareGrid(o, { mine = 0, pick = 0, lg = false } = {}) {
  const n = o.shares_total;
  if (n > 240) return `<div class="bar"><i style="width:${Math.round(((o.confirmed_shares ?? mine) / n) * 100)}%"></i></div>`;
  const conf = o.confirmed_shares ?? mine, held = o.available_shares == null ? 0 : n - conf - o.available_shares;
  let h = '';
  for (let i = 0; i < n; i++) h += `<i class="${i < mine ? 'm' : i < conf ? 'c' : i < conf + held ? 'h' : i < conf + held + pick ? 'p' : ''}" style="--i:${i}"></i>`;
  return `<div class="sg ${lg ? 'lg' : ''}" role="img" aria-label="${conf} حصة مؤكدة من ${n}">${h}</div>`;
}
// ───────── الحصص مثل الأسهم: قيمة اليوم، التغير، والرسم ─────────
const VAL_NOTE = { market: 'تقدير يومي من نشرة الأسعار وسعر الصرف', cost: 'سعر الاشتراك، قبل شراء الأصل', sale: 'صافي البيع الفعلي، بانتظار التوزيع', payout: 'ما وُزّع فعلًا', cancelled: 'أُلغيت، وأعيدت المبالغ' };
const pctTxt = (bps) => `${bps > 0 ? '+' : bps < 0 ? '−' : ''}${nf.format(Math.abs(bps) / 100)}%`;
// مبلغ مختصر للشارات: بالليرة وحدها إن حُدد سعر الصرف، وإلا بالدولار
const moneyShort = (minor, cur = 'USD') => (cur === 'USD' && sypOn() ? `${nf.format(Math.round((minor * S.fx.rate) / 10000))} ل.س` : `${nf.format(minor / 100)} ${SYM[cur] || cur}`);
const pnlChip = (bps, amt, cur) => `<span class="chg ${bps > 0 ? 'up' : bps < 0 ? 'down' : 'flat'}">${amt != null ? `<span class="num">${bps < 0 ? '−' : bps > 0 ? '+' : ''}${moneyShort(Math.abs(amt), cur)}</span> ` : ''}<span class="num" dir="ltr">${pctTxt(bps)}</span></span>`;
// رسم القيمة: خط فوق مساحة خفيفة، وخط متقطع عند سعر الاشتراك
function lineChart(vals, base, { h = 180 } = {}) {
  if (!vals || vals.length < 2) return '';
  const w = 600, lo = Math.min(...vals, base), hi = Math.max(...vals, base), span = hi - lo || 1, n = vals.length - 1;
  const X = (i) => 8 + (i / n) * (w - 16), Y = (v) => h - 14 - ((v - lo) / span) * (h - 28);
  const up = vals.at(-1) >= base, color = up ? UP : DOWN;
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  return `<svg class="vchart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="حركة قيمة الحصة من يوم الشراء حتى اليوم">
    <path d="${line}L${X(n).toFixed(1)},${h}L${X(0).toFixed(1)},${h}Z" fill="${color}" opacity=".08"/>
    <line x1="0" x2="${w}" y1="${Y(base).toFixed(1)}" y2="${Y(base).toFixed(1)}" stroke="#55675d" stroke-dasharray="4 5" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    <circle cx="${X(n).toFixed(1)}" cy="${Y(vals.at(-1)).toFixed(1)}" r="4.5" fill="${color}"/></svg>`;
}
// صورة الصنف: صورة توضيحية للقسم حين لا توجد صورة حقيقية من إثبات الأصل
const catImg = (o) => { const k = o.asset?.kind; return k === 'sheep' ? '/assets/cat/sheep.webp' : k === 'oil' ? '/assets/cat/olive.webp' : k === 'feed' ? '/assets/cat/feed.webp'
  : /ذرة/.test(o.title || '') ? '/assets/cat/corn.webp' : '/assets/cat/barley.webp'; };
const pctB = (bps, sign = true) => `<span class="num" dir="ltr">${sign && bps > 0 ? '+' : bps < 0 ? '−' : ''}${nf.format(Math.abs(bps) / 100)}%</span>`;
const daysTxt = (d) => (d ? `<span class="num">${d}</span> يومًا` : '—');
function oppCard(o) {
  const v = o.value, live = v && v.basis !== 'cost', series = live ? v.series.map((x) => x.per_share) : [];
  const n = o.shares_total, conf = o.confirmed_shares || 0, pct = n ? Math.round((conf / n) * 100) : 0;
  const val = live ? v.per_share : o.share_price, done = ['sold', 'distributed'].includes(o.status);
  const deal = o.discount_bps > 100 && !done ? `<span class="oc-deal">أقل من سعر السوق ${pctB(o.discount_bps, false)}</span>` : '';
  return `<a class="card opp ocard" href="#/opps/${o.id}">
    <div class="oc-img"><img src="${o.cover || catImg(o)}" alt="" loading="lazy">${o.cover ? '' : '<span class="oc-ill">صورة توضيحية</span>'}<span class="oc-st">${tag(O_ST[o.status])}</span>${deal}${o.salam ? '<span class="oc-salam">ادعم مزارعًا</span>' : ''}${o.watching ? '<span class="star on" title="تتابعها" aria-label="تتابعها">★</span>' : ''}</div>
    <div class="oc-body">
    <div class="oc-t"><h3>${esc(o.title)}</h3><div class="muted small"><span class="num" dir="ltr">${esc(o.asset.code)}</span>، ${esc(o.asset.location || '')}</div></div>
    <div class="oc-p"><div class="ostrip bar1" role="img" aria-label="${conf} حصة مؤكدة من ${n}"><i class="c" style="width:${pct}%"></i></div>
      <div class="row between small"><span class="muted">مؤكد <b class="num">${conf}</b> من <b class="num">${n}</b>${o.participants ? `، <span class="num">${o.participants}</span> مشاركين` : ''}</span><b class="num">${pct}%</b></div></div>
    <div class="oc-k"><div><span>${done ? 'عاد للحصة' : 'العائد المتوقع'}</span><b>${done ? pctB(v.change_bps) : o.exp_return_bps != null ? pctB(o.exp_return_bps) : '—'}</b></div><div><span>المدة</span><b>${daysTxt(o.hold_days)}</b></div><div><span>${o.status === 'open' ? 'يُغلق خلال' : 'الحصة'}</span><b>${o.status === 'open' ? countdown(o.funding_deadline) : moneyShort(o.share_price, o.currency)}</b></div></div>
    <div class="oc-f"><div class="oc-v"><span class="muted small">${live ? 'قيمة الحصة اليوم' : 'سعر الحصة'}</span>${series.length > 1 ? spark(series, 84, 26, sparkColor(v.change_bps)) : ''}</div>
      <b class="oc-big num">${o.currency === 'USD' && sypOn() ? moneyShort(val, o.currency) : money(val, o.currency)}</b>
      <div class="oc-s">${o.currency === 'USD' && sypOn() ? `<span class="num" dir="ltr">${nf.format(val / 100)} $</span>` : ''}${live ? `${pnlChip(v.change_bps)}<small class="muted">من ${moneyShort(o.share_price, o.currency)}</small>` : ''}</div></div></div></a>`;
}

// ───────── الشاشات ─────────
const V = {};
// ───────── نشرة الأسعار وشريطها المتحرك ─────────
const chg = (bps, big, dark) => (bps == null ? `<span class="chg flat${big ? ' big' : ''}">ثابت</span>` : `<span class="chg ${bps > 0 ? 'up' : bps < 0 ? 'down' : 'flat'}${big ? ' big' : ''}${dark ? ' dark' : ''}"><i aria-hidden="true">${bps > 0 ? '▲' : bps < 0 ? '▼' : '■'}</i><b class="num">${bps > 0 ? '+' : ''}${(bps / 100).toFixed(2)}%</b><span class="sr">${bps > 0 ? 'ارتفاع' : bps < 0 ? 'انخفاض' : 'ثابت'}</span></span>`);
const UP = '#1b6a35', DOWN = '#9a2f22';
// رسم صغير لحركة السعر من آخر التسجيلات
function spark(series, w = 84, h = 30, color = '#55675d') {
  if (!series || series.length < 2) return `<svg class="spark" width="${w}" height="${h}" aria-hidden="true"></svg>`;
  const lo = Math.min(...series), hi = Math.max(...series), span = hi - lo || 1, n = series.length - 1;
  const pts = series.map((v, i) => [w - 4 - (i / n) * (w - 8), h - 3 - ((v - lo) / span) * (h - 6)]); // من اليمين إلى اليسار
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const [lx, ly] = pts[pts.length - 1];
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3" fill="${color}"/></svg>`;
};
const sparkColor = (bps) => (bps == null || bps === 0 ? '#55675d' : bps > 0 ? UP : DOWN);
function ticker() {
  const el = $('#ticker'), b = S.bul;
  const ms = b ? b.markets.filter((m) => m.items.length) : [];
  if (!ms.length || (location.hash || '').startsWith('#/print')) { el.hidden = true; return; }
  const seg = ms.map((m) => `<span class="tm">${esc(mName(m))}${m.index != null ? ` <b class="num">${m.index.toFixed(2)}</b>` : ''}</span>` + m.items.map((i) => `<span class="ti"><span class="tn">${esc(i.name)}</span><span class="tp"><b class="num">${nf.format(i.price)}</b><small>ل.س/${esc(i.unit)}</small></span>${chg(i.change_bps, false, true)}</span>`).join('')).join('');
  const sig = JSON.stringify(ms.map((m) => [m.index, m.items.map((i) => i.price)]));
  if (el.dataset.sig === sig && !el.hidden) return; // لا يعيد الحركة من البداية مع كل تنقل
  el.dataset.sig = sig;
  const secs = Math.max(30, ms.reduce((n, m) => n + m.items.length + 1, 0) * 5);
  el.innerHTML = `<span class="track" style="animation-duration:${secs}s"><span class="seg">${seg}</span><span class="seg" aria-hidden="true">${seg}</span></span>`;
  el.hidden = false;
}
setInterval(async () => { try { S.bul = await api('GET', '/api/bulletin'); ticker(); } catch {} }, 5 * 60 * 1000); // يتحدث كل 5 دقائق
const mName = (m) => (m.governorate ? `${m.name}، ${m.governorate}` : m.name); // اسم السوق مع محافظته
const bulShare = (m) => `نشرة أسعار ${mName(m)}\n${S.bul?.updated_at ? dt(S.bul.updated_at) : ''}\n${[['livestock', 'المواشي'], ['feed', 'الأعلاف'], ['grain', 'الحبوب'], ['oil', 'زيت الزيتون'], ['other', 'أخرى']].map(([k, t]) => { const xs = m.items.filter((i) => i.category === k); return xs.length ? `\n${t}\n${xs.map((i) => `${i.name} (${i.unit}): ${nf.format(i.price)} ل.س${i.change_bps ? ` ${i.change_bps > 0 ? '▲' : '▼'} ${Math.abs(i.change_bps / 100).toFixed(2)}%` : ''}`).join('\n')}` : ''; }).join('\n')}\n\nالبيزار`;
V.prices = async () => {
  const b = S.bul = await api('GET', '/api/bulletin');
  const ms = b.markets.filter((m) => m.items.length);
  if (!ms.length) return `<div><h1 class="title">نشرة الأسعار</h1></div><div class="card empty">لم تُنشر أسعار بعد. تضعها إدارة البيزار كل يوم.${can('admin', 'ops') ? ' <a href="#/admin" data-act="admTab" data-id="bulletin">أضف أول سوق</a>' : ''}</div>`;
  const govs = [...new Set(ms.map((x) => x.governorate).filter(Boolean))], gov = govs.includes(S.bulGov) ? S.bulGov : 'all';
  const inGov = ms.filter((x) => gov === 'all' || x.governorate === gov);
  const m = inGov.find((x) => x.id === S.bulMarket) || inGov[0], cat = S.bulCat || 'all';
  const fxr = b.fx?.visible && b.fx?.rate ? b.fx.rate / 100 : null, demo = !!document.querySelector('.demo-bar');
  const h = m.items.find((i) => i.category === 'livestock') || m.items[0]; // الصنف المرجعي للسوق
  const govChips = govs.length > 1 ? `<div class="mchips" aria-label="المحافظة">${[['all', 'كل المحافظات'], ...govs.map((g) => [g, g])].map(([k, t]) => `<button type="button" class="chip ${gov === k ? 'on' : ''}" aria-pressed="${gov === k}" data-act="bulGov" data-id="${esc(k)}">${esc(t)}</button>`).join('')}</div>` : '';
  const chips = govChips + (inGov.length > 1 ? `<div class="mchips">${inGov.map((x) => `<button type="button" class="chip ${x.id === m.id ? 'on' : ''}" aria-pressed="${x.id === m.id}" data-act="bulMarket" data-id="${x.id}">${esc(govs.length > 1 && gov === 'all' ? mName(x) : x.name)}</button>`).join('')}</div>` : '');
  const CATS = [['all', 'الكل'], ['livestock', 'المواشي'], ['feed', 'الأعلاف'], ['grain', 'الحبوب'], ['oil', 'زيت الزيتون'], ['other', 'أخرى']].filter(([k]) => k === 'all' || m.items.some((i) => i.category === k));
  const seg = `<div class="mseg" role="tablist" aria-label="قسم النشرة" style="grid-template-columns:repeat(${CATS.length},minmax(0,1fr))">${CATS.map(([k, t]) => `<button type="button" role="tab" aria-selected="${k === cat}" class="${k === cat ? 'on' : ''}" data-act="bulCat" data-id="${k}">${t}</button>`).join('')}</div>`;
  const row = (i) => `<div class="pr"><div class="pn"><b>${esc(i.name)}</b><small>لكل ${esc(i.unit)}${i.prev_price && i.prev_price !== i.price ? `، كان <span class="num">${nf.format(i.prev_price)}</span>` : ''}</small></div><div class="ps">${spark(i.series, 84, 30, sparkColor(i.change_bps))}</div><div class="pv"><b><span class="num">${nf.format(i.price)}</span> ل.س</b>${fxr ? `<small class="num muted">≈ ${(i.price / fxr).toFixed(2)} $</small>` : ''}${chg(i.change_bps)}</div></div>`;
  const secs = [['livestock', 'المواشي'], ['feed', 'الأعلاف'], ['grain', 'الحبوب'], ['oil', 'زيت الزيتون'], ['other', 'أخرى']].filter(([k]) => cat === 'all' || k === cat)
    .map(([k, t]) => { const rs = m.items.filter((i) => i.category === k && i !== h); return rs.length ? `<section class="sec"><h2>${t}</h2><div class="card plist">${rs.map(row).join('')}</div></section>` : ''; }).join('');
  const cmp = ms.map((x) => ({ m: x, i: x.items.find((y) => y.name === h.name) })).filter((c) => c.i);
  return `<div class="head"><div><h1 class="title">نشرة الأسعار</h1></div>${can('admin', 'ops') ? '<a class="btn sm ghost" href="#/admin" data-act="admTab" data-id="bulletin">حدّث النشرة</a>' : ''}</div>${chips}
    <section class="phero"><div class="row between"><span class="pm">${esc(m.name)}${m.governorate ? `<small class="pgov">محافظة ${esc(m.governorate)}</small>` : ''}</span>${demo ? '<span class="tag warn">أسعار تجريبية</span>' : ''}</div>
      <span class="pd">نشرة ${b.updated_at ? dt(b.updated_at) : ''}</span>
      <div class="ph"><div><span class="pl">${esc(h.name)}، لكل ${esc(h.unit)}</span><b class="pbig"><span class="num">${nf.format(h.price)}</span> <small>ل.س</small></b><span class="pr2">${h.prev_price && h.prev_price !== h.price ? `كان <span class="num">${nf.format(h.prev_price)}</span> ل.س` : 'لم يتغير عن النشرة السابقة'}${fxr ? ` · <span class="fxeq num">≈ ${(h.price / fxr).toFixed(2)} $</span>` : ''}</span></div>
        <div class="phs">${chg(h.change_bps, true, true)}${spark(h.series, 150, 56, '#dbefa9')}</div></div>
      <span class="pf">مؤشر ${esc(m.name)}: <b class="num">${m.index?.toFixed(2) ?? '—'}</b> (أساس 100) ${chg(m.change_bps, false, true)}</span></section>
    ${seg}${secs}
    ${cmp.length > 1 ? `<section class="sec"><h2>${esc(h.name)} في الأسواق</h2><div class="card plist">${cmp.map((c) => `<div class="pr"><div class="pn"><b>${esc(c.m.name)}</b><small>لكل ${esc(c.i.unit)}</small></div><div class="ps">${spark(c.i.series, 84, 30, sparkColor(c.i.change_bps))}</div><div class="pv"><b><span class="num">${nf.format(c.i.price)}</span> ل.س</b>${chg(c.i.change_bps)}</div></div>`).join('')}</div></section>` : ''}
    <div class="row">${typeof waBtn === 'function' ? waBtn(`https://wa.me/?text=${encodeURIComponent(bulShare(m))}`, 'أرسل النشرة على واتساب', 'btn') : `<a class="btn" href="https://wa.me/?text=${encodeURIComponent(bulShare(m))}" target="_blank" rel="noopener">أرسل النشرة على واتساب</a>`}</div>
    <p class="small muted" style="margin:0">${demo ? 'هذه أسعار تجريبية للعرض، ليست من السوق. ' : ''}الأسعار بالليرة السورية، تضعها إدارة البيزار كل يوم حسب سعر الصرف. التغير محسوب عن النشرة السابقة، ومؤشر السوق يبدأ من 100. النشرة للاستئناس، والسعر يتحدد بين البائع والمشتري.</p>`;
};

// ───────── موقع المنصة: الصفحة التي يراها الزائر على الكمبيوتر ─────────
// بلا القائمة الجانبية: رأس بأقسام المنصة، ثم النشرة الحية، ثم العروض المعتمدة، وخطوات البيع
const SITE_CAT = { grain: 'حبوب', feed: 'أعلاف', livestock: 'مواشٍ', sheep: 'مواشٍ', meat: 'ذبائح', oil: 'زيت زيتون', byproduct: 'منتجات جانبية', other: 'أخرى' };
V.site = async () => {
  const [b, all] = await Promise.all([api('GET', '/api/bulletin'), api('GET', '/api/auctions')]); S.bul = b;
  const ms = b.markets.filter((m) => m.items.length), m = ms.find((x) => x.id === S.siteM) || ms[0];
  const cat = S.siteCat || 'all', group = (a) => (a.category === 'sheep' ? 'livestock' : a.category);
  const open = all.filter((a) => a.status === 'open'), list = open.filter((a) => cat === 'all' || group(a) === cat).sort((x, y) => (y.urgent || 0) - (x.urgent || 0)).slice(0, 8);
  const fxOn = b.fx?.visible && b.fx?.rate;
  const card = (a) => { const fixed = a.mode === 'fixed', price = fixed ? a.start_price : a.top_amount ?? a.start_price;
    return `<a class="scard" href="#/auctions/${a.id}"><div class="row between"><span class="tag">${SITE_CAT[a.category] || ''}</span>${a.urgent ? '<span class="tag warn">مستعجل</span>' : fixed ? '<span class="tag ok">بيع مباشر</span>' : '<span class="tag info">مزاد</span>'}</div>
      <b class="st">${esc(a.title)}</b><span class="ss">${isOil(a) ? oilLine(a) + '. ' : ''}${qty(fixed ? a.remaining_milli : a.quantity_milli, a.unit)}${a.location ? `، ${esc(a.location)}` : ''}</span>
      <div class="sf"><div><span class="lbl">${fixed ? 'السعر' : a.top_amount ? 'أعلى عرض' : 'سعر البداية'} ${basisOf(a)}</span><b class="sp">${money(price, a.currency)}</b></div>${fixed ? '' : `<div><span class="lbl">يُغلق خلال</span><b>${countdown(a.ends_at)}</b></div>`}</div></a>`; };
  const steps = [['اعرض أو اطلب', 'اعرض بضاعتك بسعر ثابت أو بالمزاد أو مستعجلًا، أو اطلب ما تحتاجه فتصلك عروض البائعين.'], ['تعتمد الإدارة العرض', 'يراجع موظف البيزار العرض والصور قبل نشره، ويُبلَّغ الأقربون إن كان مستعجلًا.'],
    ['ادفع من محفظتك', 'يُحفظ المبلغ لدى المنصة، ولا يصل للبائع قبل التسليم. عمولة المنصة معلنة قبل الدفع.'], ['استلم من المركز', 'يسلّم البائع البضاعة للمركز، فتُوزن وتُفحص، وتستلمها أو تُوصَل إلى قريتك بأجرة.']];
  const MAIN = WEB.map(([h, t]) => [`#${h}`, t]);
  const SOONS = [['#/veg', 'سوق الخضار', 'leaf'], ['#/fruits', 'سوق الفواكه والثمار', 'fruit'], ['#/export', 'التصدير', 'ship']];
  return `<header class="shead"><div class="shead-top"><a class="sbrand" href="#/site"><span class="brandmark" aria-hidden="true">${ic('grain')}</span><span><b>البيزار</b><small>سوق الأعلاف والحبوب والمواشي والزيت</small></span></a>
    <div class="sacts">${fxOn ? `<span class="fxchip" title="سعر الصرف الذي حددته الإدارة اليوم">سعر صرف اليوم: الدولار <b class="num">${nf.format(b.fx.rate / 100)}</b> ل.س</span>` : ''}${S.me ? `<a class="btn sm" href="#/">ادخل إلى حسابك</a>` : `<a class="btn sm ghost" href="#/login">دخول</a><a class="btn sm" href="#/register">سجّل حسابًا</a>`}</div></div>
    <nav class="snav" aria-label="أقسام المنصة"><div class="snav-in">${MAIN.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}
      <details class="smore"><summary>أسواق قادمة <span class="soontag">قريبًا</span></summary><div class="smenu">${SOONS.map(([h, t, i]) => `<a href="${h}">${ic(i)}<span>${t}</span></a>`).join('')}</div></details>
      ${SOONS.map(([h, t]) => `<a class="soon-inline" href="${h}">${t} <span class="soontag">قريبًا</span></a>`).join('')}</div></nav></header>
  <section class="shero"><div class="shero-in">
    <div class="shero-t"><span class="sloc">مركز حصاد البلد، منبج، ريف حلب</span>
      <h1>بِع واشترِ العلف والحبوب والمواشي وزيت الزيتون، وادفع واستلم من مركز موثوق.</h1>
      <p>بيع مباشر بسعر ثابت، أو مزاد، أو بيع مستعجل لأقرب المشترين. كل عرض تعتمده الإدارة قبل نشره، والمال محفوظ حتى يستلم المشتري بضاعته في المركز.</p>
      <form class="ssearch" data-form="siteSearch" role="search"><label class="sr" for="sq">ابحث في السوق</label>${ic('search')}<input id="sq" name="q" type="search" placeholder="ابحث عن شعير، علف تسمين، خراف عواس، زيت بكر جديد"><button class="btn">ابحث</button></form>
      <div class="row"><a class="btn gold" href="#/auctions/new">اعرض للبيع</a><a class="btn ghost on-dark" href="#/requests/new">اطلب منتجًا</a></div></div>
    ${m ? `<div class="sbul"><div class="row between"><b class="sbt">نشرة أسعار اليوم</b><div class="row" role="tablist" aria-label="السوق">${ms.map((x) => `<button type="button" role="tab" aria-selected="${x.id === m.id}" class="chip ${x.id === m.id ? 'on' : ''}" data-act="siteM" data-id="${x.id}">${esc(mName(x))}</button>`).join('')}</div></div>
      <span class="small">${m.governorate ? `<b class="lime">محافظة ${esc(m.governorate)}</b>. ` : ''}${b.updated_at ? dt(b.updated_at) : ''}. بالليرة السورية. مؤشر السوق <b>${m.index?.toFixed(2) ?? '—'}</b></span>
      <div class="sbrows">${m.items.slice(0, 6).map((i) => `<div class="sbr"><span><b>${esc(i.name)}</b><small>لكل ${esc(i.unit)}</small></span>${spark(i.series, 90, 30, i.change_bps > 0 ? '#a8eab0' : i.change_bps < 0 ? '#ffb3a6' : '#93a999')}<span class="sbv"><b class="num">${nf.format(i.price)}</b>${chg(i.change_bps, false, true)}</span></div>`).join('')}</div>
      <a class="lime" href="#/site/prices">النشرة كاملة</a></div>` : ''}
  </div></section>
  <section class="sec"><div class="head"><div><h2>في السوق الآن</h2><p class="lead">عروض معتمدة من الإدارة.${fxOn ? ' الأسعار بالليرة السورية حسب سعر صرف اليوم الذي تحدده الإدارة، ومعها قيمتها بالدولار.' : ''}</p></div>
    <div class="mchips">${[['all', 'الكل'], ['grain', 'حبوب'], ['feed', 'أعلاف'], ['livestock', 'مواشٍ'], ['oil', 'زيت زيتون']].map(([k, t]) => `<button type="button" class="chip ${cat === k ? 'on' : ''}" aria-pressed="${cat === k}" data-act="siteCat" data-id="${k}">${t}</button>`).join('')}</div></div>
    ${list.length ? `<div class="sgrid">${list.map(card).join('')}</div>` : '<div class="card empty">لا عروض مفتوحة في هذا القسم الآن.</div>'}
    <p style="text-align:center;margin:14px 0 0"><a class="btn ghost" href="#/site/market">افتح السوق كاملًا</a></p></section>
  <section class="sec"><h2>كيف يتم البيع في البيزار</h2><ol class="ssteps">${steps.map(([t, d], i) => `<li><span class="sn"><span class="num">${i + 1}</span></span><b>${t}</b><span>${d}</span></li>`).join('')}</ol></section>
  <section class="sec spromo"><h2>استثمر في محصول البلد وقطيعه</h2><div class="spromo-g">${[['/site/grow', 'كيف تنمو أموالك', 'حاسبة تريك أين يصل مبلغ شهري صغير.', 'barley'], ['/site/auto', 'الاستثمار التلقائي', 'أرباحك تُستثمر وحدها في فرص جديدة.', 'corn'], ['/site/pick', 'اختر رأسك قبل الحجز', 'رقم الأذن والوزن والصورة لكل رأس.', 'sheep'], ['/site/rewards', 'المكافآت', 'ادعُ صديقًا وتوقّع أسعار الفصل.', 'olive']].map(([h, t, d, img]) => `<a href="#${h}"><img src="/assets/cat/${img}.webp" alt="" loading="lazy"><b>${t}</b><span>${d}</span></a>`).join('')}</div></section>
  <section class="sfeat"><a href="#/site/oil" class="f-oil"><b>زيت الزيتون بالتنكة</b><span>كل عرض يحدد الزيت جديدًا أم قديمًا، ودرجته وحموضته وموسمه. بيع مباشر أو مزاد أو مستعجل، وطلب شراء يصل لمن يبيع الزيت.</span><em>تصفح الزيت</em></a>
    <a href="#/urgent" class="f-urg"><b>بيع مستعجل لأقرب المشترين</b><span>تحتاج أن تبيع اليوم؟ يصل عرضك أولًا إلى من في قريتك، ثم منطقة مركزك، ثم محافظتك.</span><em>شاهد العروض المستعجلة</em></a>
    <a href="#/site/feed" class="f-feed"><b>مراكز العلف والحبوب</b><span>احجز علفك من المركز وادفع عند الاستلام خلال ٤٨ ساعة. والتاجر يفتح مخزونه في المركز ويبيع منه.</span><em>اعرف أقرب مركز</em></a></section>
  <footer class="sfoot"><div><b class="sfb">البيزار</b><span>مركز حصاد البلد، منبج، ريف حلب، على الطريق الدولي.</span></div>
    <div><b>السوق</b>${WEB.map(([h, t]) => `<a href="#${h}">${t}</a>`).join('')}</div>
    <div><b>اكتشف</b>${PROMO.map(([h, t]) => `<a href="#${h}">${t}</a>`).join('')}</div>
    <div><b>حسابك</b><a href="#/register">سجّل حسابًا</a><a href="#/requests">طلبات الشراء</a><a href="#/mine">حصصي وأوامر التسليم</a><a href="#/staff">دخول الموظفين</a></div>
    <div><b>قبل أن تشتري</b><span>النشرة للاستئناس، والسعر يتحدد بين البائع والمشتري. عاين البضاعة في المركز قبل الاستلام، واعترض خلال مدة الاعتراض إن وجدت فرقًا.</span></div></footer>`;
};

// ===== صفحات تعريفية لموقع الويب (للزوار، خارج المنصة وبلا تسجيل دخول) =====
// أرقامها أمثلة توضيحية ثابتة، لا تقرأ حسابًا ولا تنفّذ شيئًا
const PROMO = [['/site/grow', 'كيف تنمو أموالك'], ['/site/auto', 'الاستثمار التلقائي'], ['/site/pick', 'اختر رأسك قبل الحجز'], ['/site/rewards', 'المكافآت']];
const promoHead = (cur) => webHead(cur);
const promoNext = (cur) => { const i = PROMO.findIndex(([h]) => h === cur), n = PROMO[(i + 1) % PROMO.length];
  return `<section class="pnext"><a href="#${n[0]}"><span>التالي</span><b>${n[1]}</b></a></section>`; };
const promoCta = (t, d) => `<section class="pcta"><div><h2>${t}</h2><p>${d}</p></div><a class="btn gold" href="#/register">سجّل حسابًا</a></section>`;
const usdF = (c) => `${Math.round(c).toLocaleString('en-US')} $`;

// ① كيف تنمو أموالك
const PMODELS = {
  steady: { name: 'هادئ', d: 'حبوب وزيت، أسعارها أبطأ حركة.', w: { grain: 70, oil: 30 }, r: [-3, 5, 9] },
  balanced: { name: 'متوازن', d: 'الأقسام الثلاثة معًا، فلا يعتمد على سوق واحد.', w: { grain: 40, sheep: 40, oil: 20 }, r: [-6, 7, 13] },
  growth: { name: 'نمو', d: 'وزن أكبر للمواشي: دورات أقصر وتقلّب أعلى.', w: { sheep: 60, grain: 30, oil: 10 }, r: [-12, 9, 18] },
  livestock: { name: 'مواشٍ فقط', d: 'كل المبلغ في التسمين والقطعان.', w: { sheep: 100 }, r: [-18, 10, 22] },
};
const PG = { grain: 'الحبوب والأعلاف', sheep: 'المواشي', oil: 'زيت الزيتون' };
const pBars = (w) => `<div class="gm-bar">${Object.keys(PG).filter((k) => w[k]).map((k) => `<i class="g-${k}" style="width:${w[k]}%"></i>`).join('')}</div>
  <div class="gm-leg">${Object.keys(PG).filter((k) => w[k]).map((k) => `<span><i class="g-${k}"></i>${PG[k]} <b class="num">${w[k]}%</b></span>`).join('')}</div>`;
function promoCalc(f) {
  const init = Math.max(0, +f.init.value || 0), add = Math.max(0, +f.add.value || 0), years = +f.years.value, months = years * 12, M = PMODELS[f.model.value], re = f.reinvest.checked;
  const sim = (annual) => { const m = Math.pow(1 + annual / 100, 1 / 12) - 1, out = [init]; let v = init, p = init, e = 0;
    for (let i = 1; i <= months; i++) { if (re) v = v * (1 + m) + add; else { e += p * m; p += add; v = p + e; } out.push(v); } return out; };
  const [worst, base, best] = M.r.map(sim), paid = Array.from({ length: months + 1 }, (_, i) => init + add * i);
  const W = 640, H = 230, P = 6, max = Math.max(...best, 1), min = Math.min(0, ...worst);
  const x = (i) => P + (i / months) * (W - 2 * P), y = (v) => H - P - ((v - min) / (max - min)) * (H - 2 * P);
  const line = (a) => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const band = `${line(best)}${worst.map((v, i) => [i, v]).reverse().map(([i, v]) => `L${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')}Z`;
  const fin = base.at(-1), put = paid.at(-1);
  $('#pcYears').textContent = years;
  $('#pcOut').innerHTML = `<div class="pc-big"><span>بعد <span class="num">${years}</span> ${years > 2 && years < 11 ? 'سنوات' : 'سنة'}، في المثال المتوسط</span><b class="num">${usdF(fin)}</b>
      <span>بين <b class="num">${usdF(worst.at(-1))}</b> في مثال سيئ و<b class="num">${usdF(best.at(-1))}</b> في مثال جيد</span></div>
    <div class="pc-k"><div><span>ما تضعه</span><b class="num">${usdF(put)}</b></div><div><span>الفرق في المثال المتوسط</span><b class="num ${fin >= put ? 'up' : 'down'}">${fin >= put ? '+' : '−'}${usdF(Math.abs(fin - put))}</b></div></div>
    <svg class="gc-chart" viewBox="0 0 ${W} ${H + 20}" role="img" aria-label="المثال على ${years} سنوات"><path d="${band}" fill="#dbefa9" opacity=".55"/><path d="${line(paid)}" fill="none" stroke="#b57a12" stroke-width="1.6" stroke-dasharray="5 4"/><path d="${line(base)}" fill="none" stroke="#142a21" stroke-width="2.8"/><circle cx="${x(months)}" cy="${y(fin)}" r="5" fill="#142a21"/>
      ${Array.from({ length: years + 1 }, (_, i) => `<text x="${x(i * 12)}" y="${H + 15}" font-size="11" fill="#55675d" text-anchor="${i === 0 ? 'end' : i === years ? 'start' : 'middle'}">${i ? `${i} س` : 'اليوم'}</text>`).join('')}</svg>
    <div class="gc-leg"><span><i class="l"></i>المثال المتوسط</span><span><i class="b" style="background:#dbefa9;opacity:1"></i>بين المثال السيئ والجيد</span><span><i class="d"></i>ما تضعه</span></div>`;
}
V.promoGrow = async () => `${promoHead('/site/grow')}
  <section class="phero ph-grow"><img src="/assets/cat/barley.webp" alt=""><div class="phero-in"><span class="pkick">حاسبة النمو</span><h1>مئة دولار كل شهر.<br>أين تصل بعد خمس سنوات؟</h1>
    <p>حين تُعاد أرباح كل دفعة شعير أو قطيع إلى دفعة جديدة، يكبر المبلغ مع كل دورة. جرّب الأرقام بنفسك.</p><button type="button" class="btn gold" data-act="oppTab" data-id="pcalc">جرّب الحاسبة</button></div></section>
  <section class="psec" id="pcalc"><div class="pcalc"><form data-form="promoCalc" class="pc-in" onsubmit="return false">
      <label>تبدأ بـ ($)<input name="init" type="number" min="0" step="50" value="1000"></label>
      <label>وتضيف كل شهر ($)<input name="add" type="number" min="0" step="10" value="100"></label>
      <label><span>المدة: <b id="pcYears">5</b> سنوات</span><input name="years" type="range" min="1" max="10" value="5"></label>
      <fieldset><legend>النموذج</legend><div class="gc-models">${Object.entries(PMODELS).map(([k, m]) => `<label class="chip ${k === 'balanced' ? 'on' : ''}"><input type="radio" name="model" value="${k}" ${k === 'balanced' ? 'checked' : ''}>${m.name}</label>`).join('')}</div></fieldset>
      <label class="gc-sw"><input type="checkbox" name="reinvest" checked><span>أعد استثمار الأرباح</span></label></form>
    <div class="pc-out" id="pcOut" aria-live="polite"></div></div>
    <p class="pnote">مثال توضيحي بعوائد سنوية افتراضية لكل نموذج (مثلًا المتوازن: ${PMODELS.balanced.r[0]}% في المثال السيئ، و${PMODELS.balanced.r[1]}% في المتوسط، و${PMODELS.balanced.r[2]}% في الجيد). ليست نتائج المنصة ولا وعدًا بعائد. قد تخسر جزءًا من مالك، والنتيجة الفعلية صافي بيع كل أصل.</p></section>
  <section class="psec"><h2 class="ph2">لماذا يكبر المبلغ أسرع مع إعادة الاستثمار؟</h2><div class="pwhy">
    <div><b>دورات قصيرة</b><span>دفعة الشعير أو قطيع التسمين تُشترى وتُباع خلال أسابيع أو أشهر، لا سنوات.</span></div>
    <div><b>الربح يعمل أيضًا</b><span>بإعادة الاستثمار يدخل ربح الدورة الأولى في الثانية، فيكسب هو أيضًا.</span></div>
    <div><b>مبلغ شهري صغير</b><span>الحصة تبدأ من عشرات الدولارات، فتضيف كل شهر ما يناسبك.</span></div></div></section>
  ${promoCta('ابدأ بأول حصة', 'سجّل حسابك، وتصفّح فرص الحبوب والمواشي والزيت المفتوحة الآن.')}${promoNext('/site/grow')}${webFoot}`;

// ② الاستثمار التلقائي: إعادة الاستثمار، النماذج، الشهري، البداية السريعة
V.promoAuto = async () => `${promoHead('/site/auto')}
  <section class="phero ph-auto"><img src="/assets/cat/sheep.webp" alt=""><div class="phero-in"><span class="pkick">الاستثمار التلقائي</span><h1>اختر مرة واحدة،<br>ودَع أرباحك تعمل.</h1>
    <p>حين تُوزَّع أرباح فرصة على محفظتك، تُستثمر تلقائيًا في فرصة جديدة حسب النموذج الذي اخترته.</p></div></section>
  <section class="psec"><h2 class="ph2">إعادة استثمار الأرباح</h2><div class="ploop" aria-label="دورة إعادة الاستثمار">
    ${[['grain', 'تشترك في دفعة شعير'], ['factory', 'تُباع الدفعة'], ['slip', 'يُوزَّع الصافي عليك'], ['grow', 'يُستثمر الربح في فرصة جديدة']].map(([i, t], n) => `<div class="pl-s"><span class="pl-i">${ic(i === 'grow' ? 'chart' : i)}</span><b>${t}</b>${n < 3 ? '<i class="pl-a" aria-hidden="true"></i>' : '<i class="pl-back" aria-hidden="true">↺</i>'}</div>`).join('')}</div>
    <div class="pchoice">${[['الربح فقط', 'يعود رأس مالك إلى محفظتك، ويُستثمر الربح.'], ['كل المبلغ', 'رأس المال والربح معًا في فرصة جديدة.'], ['لا شيء', 'تبقى الأرباح في محفظتك، وتوقفها متى شئت.']].map(([t, d]) => `<div><b>${t}</b><span>${d}</span></div>`).join('')}</div></section>
  <section class="psec pband"><h2 class="ph2">نماذج جاهزة</h2><p class="plead">النموذج يحدد كيف يُوزَّع المبلغ على الأقسام. إن لم تكن هناك فرصة مفتوحة في قسم، يذهب نصيبه إلى أقرب فرصة.</p>
    <div class="gmodels">${Object.entries(PMODELS).map(([, m]) => `<article class="gmodel"><h3>${m.name}</h3><p>${m.d}</p>${pBars(m.w)}</article>`).join('')}</div></section>
  <section class="psec"><div class="ptwo">
    <div class="pcard"><span class="pkick dark">الاستثمار الشهري</span><h3>مبلغ ثابت في يوم تختاره</h3><p>في يومه يشتري التطبيق بالمبلغ حصصًا في أقرب فرص مفتوحة حسب نموذجك، ويصلك إيصال. إن لم يكفِ رصيدك يصلك إشعار ولا يُخصم شيء.</p>
      <div class="pmonth">${['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو'].map((t, i) => `<span style="--h:${36 + i * 9}px"><i></i><small>${t}</small></span>`).join('')}</div></div>
    <div class="pcard"><span class="pkick dark">محفظة البداية السريعة</span><h3>مبلغ واحد على عدة فرص الآن</h3><p>ضع مثلًا 600 $، فتراها موزّعة على الفرص قبل أن تؤكد:</p>
      <ul class="psplit"><li><span>دفعة شعير</span><i style="width:40%" class="g-grain"></i><b class="num">240 $</b></li><li><span>قطيع عواس</span><i style="width:40%" class="g-sheep"></i><b class="num">240 $</b></li><li><span>زيت زيتون</span><i style="width:20%" class="g-oil"></i><b class="num">120 $</b></li></ul>
      <small class="muted">مثال بالنموذج المتوازن.</small></div></div></section>
  ${promoCta('اجعل استثمارك يعمل وحده', 'سجّل حسابك، واختر النموذج الذي يناسبك من صفحة حصصك.')}${promoNext('/site/auto')}${webFoot}`;

// ③ اختر رأسك قبل الحجز
const PHEADS = [[201, 44, 'ذكر'], [202, 45], [203, 46], [204, 47], [205, 48, 'ذكر'], [206, 49], [207, 50], [208, 51], [209, 52, 'ذكر'], [210, 43], [211, 46], [212, 47]];
V.promoPick = async () => `${promoHead('/site/pick')}
  <section class="phero ph-pick"><img src="/assets/cat/sheep.webp" alt=""><div class="phero-in"><span class="pkick">سوق المواشي</span><h1>لا تشترِ «رأسًا».<br>اشترِ رأسك أنت.</h1>
    <p>كل رأس معروض برقم أذنه ووزنه وصورته. تختار الرؤوس التي تريدها بأعينها، فتُحجز باسمك قبل أن تدفع.</p></div></section>
  <section class="psec"><div class="ppick"><div><h2 class="ph2">جرّب: اضغط الرؤوس التي تعجبك</h2><p class="plead">مثال توضيحي لعرض خراف عواس بسعر <b class="num">165 $</b> للرأس.</p>
      <div class="hgrid">${PHEADS.map(([t, w, n], i) => `<button type="button" class="hcard ${i === 10 ? 'sold' : ''}" data-act="promoHead" data-id="${t}" aria-pressed="false" ${i === 10 ? 'disabled' : ''}><span class="hph" aria-hidden="true">${ic('sheep')}</span><span class="htag">أذن <b class="num" dir="ltr">${t}</b></span><span class="hw"><span class="num">${w}</span> كغ${n ? `، ${n}` : ''}</span>${i === 10 ? '<span class="hs">محجوز</span>' : ''}</button>`).join('')}</div></div>
    <aside class="ticket pp-t"><h3>قسيمة الشراء</h3><div class="tk"><span>الرؤوس المختارة</span><b id="ppN" class="num">0</b></div><div class="tk"><span>أرقام الأذن</span><b id="ppTags">—</b></div><div class="tk total"><span>الإجمالي</span><b id="ppSum" class="num">0 $</b></div>
      <a class="btn wide" href="#/register">سجّل لتشتري</a><p class="small muted" style="margin:8px 0 0">مثال فقط، لا يُحجز شيء من هذه الصفحة.</p></aside></div></section>
  <section class="psec pband"><h2 class="ph2">كيف يعمل</h2><ol class="ssteps">${[['يسجّل البائع رؤوسه', 'رقم الأذن والوزن والصورة لكل رأس، ويراجعها موظف المركز.'], ['تختار بعينك', 'تضغط الرؤوس التي تريدها، فتُحسب الكمية والإجمالي.'], ['تُحجز باسمك', 'لا يستطيع غيرك شراء الرؤوس نفسها بعد اختيارك.'], ['تستلم ما اخترته', 'يُطابق رقم الأذن عند التسليم في المركز مع الشهادة البيطرية.']].map(([t, d], i) => `<li><span class="sn"><span class="num">${i + 1}</span></span><b>${t}</b><span>${d}</span></li>`).join('')}</ol></section>
  ${promoCta('اختر قطيعك بنفسك', 'سجّل حسابك، وتصفّح عروض المواشي في سوق البيزار.')}${promoNext('/site/pick')}${webFoot}`;

// ④ المكافآت
V.promoRewards = async () => {
  const b = await api('GET', '/api/bulletin').catch(() => null), items = b ? b.markets.flatMap((m) => m.items) : [];
  const it = (n) => items.find((i) => i.name === n);
  const contest = [['خروف عواس', 'sheep'], ['شعير', 'barley']].map(([n, img]) => { const i = it(n);
    return `<div class="prc"><img src="/assets/cat/${img}.webp" alt=""><div><b>${n}</b>${i ? `<span>في نشرة اليوم <b class="num">${nf.format(i.price)}</b> ل.س / ${esc(i.unit)}</span>` : ''}<em>كم سيكون في آخر يوم من الفصل؟</em></div></div>`; }).join('');
  return `${promoHead('/site/rewards')}
  <section class="phero ph-rew"><img src="/assets/cat/olive.webp" alt=""><div class="phero-in"><span class="pkick">المكافآت</span><h1>ادعُ أصدقاءك،<br>وتوقّع السوق، واكسب.</h1>
    <p>نقاط لكل صديق ينضم ويبدأ أول مشاركة، ومسابقة كل فصل لمن يقرأ أسعار الخراف والشعير أفضل من غيره.</p></div></section>
  <section class="psec"><div class="ptwo">
    <div class="pcard"><span class="pkick dark">ادعُ صديقًا</span><h3>نقاط لك ولصديقك</h3><p>تشارك رابط دعوتك. حين ينضم صديقك ويؤكد أول مشاركة في فرصة، تُضاف النقاط لكما.</p>
      <div class="pref"><div><b class="num">500</b><span>نقطة لك</span></div><i aria-hidden="true">+</i><div><b class="num">250</b><span>نقطة لصديقك</span></div></div></div>
    <div class="pcard"><span class="pkick dark">مسابقة كل فصل</span><h3>توقّع سعر الخروف والشعير</h3><p>سجّل توقعك قبل نهاية الفصل بأسبوعين. الأقرب إلى سعر النشرة في آخر يوم يفوز.</p>
      <div class="ppod">${[[2, 500], [1, 1000], [3, 250]].map(([r, p]) => `<div class="pp-${r}"><b class="num">${p}</b><span>المركز ${r}</span></div>`).join('')}</div><small class="muted">ولكل مشارك 50 نقطة.</small></div></div></section>
  <section class="psec pband"><h2 class="ph2">مسابقة هذا الفصل</h2><div class="prcs">${contest}</div></section>
  ${promoCta('احصل على رابط دعوتك', 'سجّل حسابك، فيصلك رابط دعوتك ورمزك، وتدخل مسابقة الفصل.')}${promoNext('/site/rewards')}${webFoot}`;
};
function promoPickSync() {
  const on = [...document.querySelectorAll('.ppick .hcard.on')], tags = on.map((b) => b.dataset.id);
  $('#ppN').textContent = on.length; $('#ppTags').innerHTML = tags.length ? tags.map((t) => `<span class="num">${t}</span>`).join('، ') : '—'; $('#ppSum').textContent = `${(on.length * 165).toLocaleString('en-US')} $`;
}

// ===== صفحات أقسام السوق لموقع الويب (للزوار): بيانات حية للقراءة، والشراء والبيع داخل المنصة =====
const WEB = [['/site/market', 'السوق والمزادات'], ['/site/livestock', 'المواشي'], ['/site/oil', 'زيت الزيتون'], ['/site/feed', 'العلف والحبوب'], ['/site/requests', 'طلبات الشراء'], ['/site/prices', 'نشرة الأسعار'], ['/site/opps', 'فرص الحصص']];
const webHead = (cur) => `<header class="shead"><div class="shead-top"><a class="sbrand" href="#/site"><span class="brandmark" aria-hidden="true">${ic('grain')}</span><span><b>البيزار</b><small>سوق الأعلاف والحبوب والمواشي والزيت</small></span></a>
    <div class="sacts">${S.me ? '<a class="btn sm" href="#/">ادخل إلى حسابك</a>' : '<a class="btn sm ghost" href="#/login">دخول</a><a class="btn sm" href="#/register">سجّل حسابًا</a>'}</div></div>
    <nav class="snav" aria-label="أقسام البيزار"><div class="snav-in">${WEB.map(([h, t]) => `<a href="#${h}" class="${h === cur ? 'on' : ''}" ${h === cur ? 'aria-current="page"' : ''}>${t}</a>`).join('')}
      <details class="smore"><summary class="${PROMO.some(([h]) => h === cur) ? 'on' : ''}">اكتشف</summary><div class="smenu">${PROMO.map(([h, t]) => `<a href="#${h}">${ic('shares')}<span>${t}</span></a>`).join('')}</div></details></div></nav></header>`;
const webFoot = `<footer class="sfoot"><div><b class="sfb">البيزار</b><span>مركز حصاد البلد، منبج، ريف حلب، على الطريق الدولي.</span></div>
    <div><b>السوق</b>${WEB.map(([h, t]) => `<a href="#${h}">${t}</a>`).join('')}</div>
    <div><b>اكتشف</b>${PROMO.map(([h, t]) => `<a href="#${h}">${t}</a>`).join('')}</div>
    <div><b>قبل أن تشتري</b><span>النشرة للاستئناس، والسعر يتحدد بين البائع والمشتري. عاين البضاعة في المركز قبل الاستلام. الاستثمار في الحصص يحتمل الربح والخسارة.</span><a href="#/register">سجّل حسابًا</a></div></footer>`;
const webHero = (img, kick, h1, p, stats = [], extra = '') => `<section class="phero whero"><img src="/assets/cat/${img}.webp" alt=""><div class="phero-in"><span class="pkick">${kick}</span><h1>${h1}</h1><p>${p}</p>${extra}
    ${stats.length ? `<div class="wstats">${stats.map(([v, t]) => `<div><b>${v}</b><span>${t}</span></div>`).join('')}</div>` : ''}</div></section>`;
const webCard = (a) => { const fixed = a.mode === 'fixed', price = fixed ? a.start_price : a.top_amount ?? a.start_price;
  return `<a class="scard wcard" href="#/auctions/${a.id}"><div class="row between"><span class="tag">${SITE_CAT[a.category] || ''}</span>${a.urgent ? '<span class="tag warn">مستعجل</span>' : fixed ? '<span class="tag ok">سعر ثابت</span>' : '<span class="tag info">مزاد</span>'}</div>
    <b class="st">${esc(a.title)}</b><span class="ss">${isOil(a) ? oilLine(a) + '. ' : ''}${a.species ? `${SPECIES[a.species] || ''}${a.breed ? `، ${esc(a.breed)}` : ''}${a.avg_weight_kg ? `، نحو <span class="num">${a.avg_weight_kg}</span> كغ للرأس` : ''}. ` : ''}${qty(fixed ? a.remaining_milli : a.quantity_milli, a.unit)}${a.location ? `، ${esc(a.location)}` : ''}</span>
    <div class="sf"><div><span class="lbl">${fixed ? 'السعر' : a.top_amount ? 'أعلى عرض' : 'سعر البداية'} ${basisOf(a)}</span><b class="sp">${money(price, a.currency)}</b></div>${fixed ? '' : `<div><span class="lbl">يُغلق خلال</span><b>${countdown(a.ends_at)}</b></div>`}</div></a>`; };
const webGrid = (list, empty) => (list.length ? `<div class="sgrid">${list.map(webCard).join('')}</div>` : `<div class="card empty">${empty}</div>`);
const webCta = (t, d, btn = 'سجّل حسابًا', href = '#/register') => `<section class="pcta"><div><h2>${t}</h2><p>${d}</p></div><a class="btn gold" href="${href}">${btn}</a></section>`;
const webSteps = (title, steps) => `<section class="psec"><h2 class="ph2">${title}</h2><ol class="ssteps">${steps.map(([t, d], i) => `<li><span class="sn"><span class="num">${i + 1}</span></span><b>${t}</b><span>${d}</span></li>`).join('')}</ol></section>`;
const webChips = (key, opts, cur) => `<div class="mchips">${opts.map(([k, t, n]) => `<button type="button" class="chip ${cur === k ? 'on' : ''}" aria-pressed="${cur === k}" data-act="webF" data-id="${key}:${k}">${t}${n != null ? ` <span class="num">${n}</span>` : ''}</button>`).join('')}</div>`;
const bulStrip = (items, title, note = '') => (items.length ? `<section class="psec"><div class="row between" style="flex-wrap:wrap;gap:8px"><h2 class="ph2">${title}</h2><a href="#/site/prices">النشرة كاملة</a></div>
  <div class="wbul">${items.map((i) => `<div><span><b>${esc(i.name)}</b><small>لكل ${esc(i.unit)}${i.market ? `، ${esc(i.market)}` : ''}</small></span>${spark(i.series, 90, 30, i.change_bps > 0 ? UP : i.change_bps < 0 ? DOWN : '#93a999')}<span class="wbv"><b class="num">${nf.format(i.price)}</b>${chg(i.change_bps)}</span></div>`).join('')}</div>${note ? `<p class="small muted" style="margin:8px 0 0">${note}</p>` : ''}</section>` : '');
const bulItems = (b, cats) => b.markets.flatMap((m) => m.items.filter((i) => cats.includes(i.category)).map((i) => ({ ...i, market: mName(m) })));
S.wf ||= {};

// ① السوق والمزادات
V.webMarket = async () => {
  const all = (await api('GET', '/api/auctions')).filter((a) => a.status === 'open'), grp = (a) => (a.category === 'sheep' ? 'livestock' : a.category);
  const mode = S.wf.mode || 'all', cat = S.wf.cat || 'all';
  const byMode = (a, k) => k === 'all' || (k === 'auction' && a.mode !== 'fixed' && !a.urgent) || (k === 'fixed' && a.mode === 'fixed' && !a.urgent) || (k === 'urgent' && a.urgent);
  const list = all.filter((a) => byMode(a, mode) && (cat === 'all' || grp(a) === cat)).sort((x, y) => (y.urgent || 0) - (x.urgent || 0));
  return `${webHead('/site/market')}${webHero('barley', 'السوق والمزادات', 'بِع بسعرك، أو دَع المزاد يحدد السعر.', 'عروض حبوب وأعلاف ومواشٍ وزيت، تعتمدها الإدارة قبل نشرها. والمال محفوظ لدى المنصة حتى يستلم المشتري في المركز.',
    [[`<span class="num">${all.length}</span>`, 'عرضًا مفتوحًا'], [`<span class="num">${all.filter((a) => a.mode !== 'fixed').length}</span>`, 'مزادًا'], [`<span class="num">${all.filter((a) => a.mode === 'fixed').length}</span>`, 'بسعر ثابت'], [`<span class="num">${all.filter((a) => a.urgent).length}</span>`, 'مستعجلًا']])}
  <section class="psec"><div class="wtools">${webChips('mode', [['all', 'كل العروض', all.length], ['auction', 'مزادات', all.filter((a) => byMode(a, 'auction')).length], ['fixed', 'سعر ثابت', all.filter((a) => byMode(a, 'fixed')).length], ['urgent', 'مستعجل', all.filter((a) => a.urgent).length]], mode)}
    ${webChips('cat', [['all', 'الكل'], ['grain', 'حبوب'], ['feed', 'أعلاف'], ['livestock', 'مواشٍ'], ['oil', 'زيت زيتون']], cat)}</div>${webGrid(list, 'لا عروض مفتوحة بهذا الاختيار الآن.')}</section>
  <section class="psec pband"><h2 class="ph2">ثلاث طرق للبيع</h2><div class="wthree">
    <div><b>بيع مباشر بسعر ثابت</b><span>تحدد السعر للكيس أو الطن أو الرأس، ويشتري من يريد بالكمية التي يحتاجها.</span></div>
    <div><b>مزاد</b><span>تحدد سعر البداية والزيادة وحدًّا أدنى لا يراه غيرك، ويرسو على أعلى عرض عند الإغلاق.</span></div>
    <div><b>بيع مستعجل</b><span>يصل عرضك أولًا إلى من في قريتك، ثم منطقة مركزك، ثم محافظتك.</span></div></div></section>
  ${webSteps('كيف تشتري', [['اختر العرض', 'عاين الصور والوثائق، وموعد المعاينة في المركز.'], ['اشترِ أو زايد', 'العمولة معلنة قبل الدفع، ولا رسوم خفية.'], ['ادفع من محفظتك', 'يبقى المبلغ لدى المنصة، ولا يصل للبائع قبل التسليم.'], ['استلم برمزك', 'تستلم من المركز برمز تسليم، ولك مهلة اعتراض إن وجدت فرقًا.']])}
  ${webCta('عندك بضاعة تبيعها؟', 'سجّل حسابك، واعرضها بسعر ثابت أو بالمزاد أو مستعجلة.', 'اعرض للبيع')}${webFoot}`;
};

// ② المواشي
V.webLivestock = async () => {
  const [all, b] = await Promise.all([api('GET', '/api/auctions'), api('GET', '/api/bulletin')]);
  const live = all.filter((a) => a.status === 'open' && ['livestock', 'sheep'].includes(a.category)), sp = S.wf.sp || 'all';
  const heads = live.reduce((t, a) => t + (a.mode === 'fixed' ? a.remaining_milli : a.quantity_milli), 0) / 1000;
  const list = live.filter((a) => sp === 'all' || a.species === sp || (sp === 'sheep' && a.category === 'sheep'));
  const sps = [['all', 'الكل', live.length], ...['sheep', 'goat', 'calf', 'cattle'].map((k) => [k, SPECIES[k], live.filter((a) => a.species === k || (k === 'sheep' && a.category === 'sheep')).length]).filter(([, , n]) => n)];
  return `${webHead('/site/livestock')}${webHero('sheep', 'سوق المواشي', 'أغنام وماعز وعجول،<br>بشهادة بيطرية ووزن.', 'كل عرض يذكر النوع والسلالة والعمر ومتوسط الوزن، ومعه الشهادة البيطرية. تعاين في المركز، وتستلم برمز.',
    [[`<span class="num">${nf.format(heads)}</span>`, 'رأسًا معروضًا'], [`<span class="num">${live.length}</span>`, 'عرضًا مفتوحًا']])}
  <section class="psec">${webChips('sp', sps, sp)}${webGrid(list, 'لا مواشٍ معروضة في هذا النوع الآن.')}</section>
  <section class="psec pband"><h2 class="ph2">ما تعرفه قبل أن تشتري</h2><div class="wcheck">${[['النوع والسلالة', 'عواس، شامي، وغيرها، والجنس ذكور أو إناث.'], ['العمر والوزن', 'متوسط وزن الرأس، أو البيع بالكيلو قائمًا بعد الوزن عند التسليم.'], ['الشهادة البيطرية', 'شرط لاعتماد العرض، تُرفع صورتها وتُطابق عند التسليم.'], ['رقم الأذن', 'تختار رأسك بعينه قبل الحجز في عروض الرأس.']].map(([t, d]) => `<div><i aria-hidden="true">✓</i><b>${t}</b><span>${d}</span></div>`).join('')}</div>
    <p style="margin:14px 0 0"><a href="#/site/pick">كيف تختار رأسك قبل الحجز</a></p></section>
  ${bulStrip(bulItems(b, ['livestock']), 'أسعار المواشي في النشرة', 'بالليرة السورية. النشرة للاستئناس، والسعر يتحدد بين البائع والمشتري.')}
  ${webCta('تبيع قطيعك؟', 'اعرضه بالرأس أو بالكيلو أو دفعة كاملة، ويصل إلى المشترين القريبين أولًا.', 'اعرض مواشيك')}${webFoot}`;
};

// ③ زيت الزيتون
V.webOil = async () => {
  const [all, b] = await Promise.all([api('GET', '/api/auctions'), api('GET', '/api/bulletin')]);
  const oil = all.filter((a) => a.status === 'open' && a.category === 'oil'), age = S.wf.age || 'all';
  const list = oil.filter((a) => age === 'all' || a.oil_age === age);
  return `${webHead('/site/oil')}${webHero('olive', 'زيت الزيتون', 'زيت بالتنكة،<br>تعرف درجته وحموضته.', 'كل عرض يقول هل الزيت جديد أم قديم، ودرجته، وحموضته، وموسمه، والمعصرة. بيع مباشر أو مزاد أو مستعجل.',
    [[`<span class="num">${oil.length}</span>`, 'عرض زيت مفتوح']])}
  <section class="psec">${webChips('age', [['all', 'الكل', oil.length], ['new', 'زيت جديد', oil.filter((a) => a.oil_age === 'new').length], ['old', 'زيت قديم', oil.filter((a) => a.oil_age === 'old').length]], age)}${webGrid(list, 'لا عروض زيت بهذا الاختيار الآن.')}</section>
  <section class="psec pband"><h2 class="ph2">اقرأ عرض الزيت</h2><div class="woil">
    <div class="wgrades">${[['بكر ممتاز', 'حتى 0.8%', 'g1'], ['بكر', 'حتى 2%', 'g2'], ['عادي', 'أعلى من 2%', 'g3']].map(([t, a, c]) => `<div class="${c}"><b>${t}</b><span>حموضة ${a}</span></div>`).join('')}</div>
    <div class="wacid" role="img" aria-label="سلّم الحموضة"><i style="--p:0"></i><span class="num" dir="ltr">0%</span><span class="num" dir="ltr">0.8%</span><span class="num" dir="ltr">2%</span><span class="num" dir="ltr">3.3%</span></div>
    <p class="plead" style="margin:10px 0 0">كلما قلّت الحموضة كان الزيت أجود. الأرقام تقريبية للتعريف، والمرجع ما يكتبه البائع ونتيجة الفحص.</p>
    <div class="wthree" style="margin-top:14px"><div><b>جديد أم قديم</b><span>الجديد من عصر الموسم الحالي، والقديم من مواسم سابقة.</span></div><div><b>الموسم والمعصرة</b><span>مكتوبان في العرض لتعرف مصدر الزيت.</span></div><div><b>التنكة ووزنها</b><span>السعر للتنكة، ووزنها مذكور في كل عرض.</span></div></div></div></section>
  ${bulStrip(bulItems(b, ['oil']), 'أسعار الزيت في النشرة', 'بالليرة السورية، للتنكة.')}
  ${webCta('تحتاج زيتًا بمواصفة محددة؟', 'اطلبه، فيصل طلبك إلى من يبيع الزيت، وتختار من عروضهم.', 'اطلب زيتًا')}${webFoot}`;
};

// ④ العلف والحبوب
V.webFeed = async () => {
  const [centers, b] = await Promise.all([api('GET', '/api/feed/centers'), api('GET', '/api/bulletin')]);
  const cs = centers.filter((c) => c.active !== 0);
  return `${webHead('/site/feed')}${webHero('corn', 'مراكز العلف والحبوب', 'احجز علفك من المركز،<br>وادفع عند الاستلام.', 'شعير وذرة ونخالة وأعلاف مركّبة في مراكز معروفة. تحجز الأكياس من هاتفك، وتستلمها وتدفع خلال 48 ساعة.',
    [[`<span class="num">${cs.length}</span>`, 'مراكز'], [`<span class="num">${nf.format(cs.reduce((t, c) => t + c.stock.reduce((s, x) => s + Math.max(0, x.bags - x.reserved), 0), 0))}</span>`, 'كيسًا متاحًا']])}
  <section class="psec"><h2 class="ph2">المراكز وما فيها اليوم</h2><div class="wcenters">${cs.map((c) => `<article class="wcenter"><div class="wc-h"><b>${esc(c.name)}</b><span>${esc(c.location || '')}</span><small>${c.open_24h ? 'مفتوح على مدار اليوم' : c.open_from ? `من <span class="num">${esc(c.open_from)}</span> إلى <span class="num">${esc(c.open_to)}</span>` : esc(c.hours || '')}</small></div>
      ${c.stock.length ? `<ul>${c.stock.slice(0, 5).map((x) => `<li><span>${esc(x.product)}<small>${packOf(x)}</small></span><b>${money(x.price, x.currency)}</b><em class="${x.bags - x.reserved > 0 ? '' : 'out'}">${x.bags - x.reserved > 0 ? `<span class="num">${nf.format(x.bags - x.reserved)}</span> ${unitOf(x)}` : 'نفد'}</em></li>`).join('')}</ul>` : '<p class="muted small">لا مخزون معروض الآن.</p>'}</article>`).join('')}</div></section>
  ${webSteps('كيف تحجز', [['اختر المركز والصنف', 'ترى السعر والكمية المتاحة قبل الحجز.'], ['احجز من هاتفك', 'تُحجز الأكياس باسمك 48 ساعة.'], ['استلم وادفع', 'تدفع في المركز عند الاستلام، أو من محفظتك.'], ['أو بِع من مخزونك', 'التاجر يفتح مخزونه في المركز ويبيع منه بعمولة معلنة.']])}
  ${bulStrip(bulItems(b, ['feed', 'grain']), 'أسعار العلف والحبوب في النشرة', 'بالليرة السورية.')}
  ${webCta('تاجر علف أو حبوب؟', 'افتح مخزونك في أقرب مركز، وبِع للمربين بالكيس أو بالطن.', 'سجّل كتاجر')}${webFoot}`;
};

// ⑤ طلبات الشراء
V.webRequests = async () => {
  const reqs = (await api('GET', '/api/requests').catch(() => [])).filter((r) => r.status === 'open');
  const unitAr = (r) => (r.unit === 'head' ? 'رأس' : r.unit === 'ton' ? 'طن' : r.unit === 'bag' ? 'كيس' : r.unit === 'tin' ? 'تنكة' : esc(r.unit));
  return `${webHead('/site/requests')}${webHero('feed', 'طلبات الشراء', 'لا تبحث عن البائع.<br>اطلب، والعروض تأتيك.', 'اكتب ما تحتاجه والكمية والمركز، فيصل طلبك إلى البائعين المناسبين، وتقارن عروضهم وتقبل أفضلها.',
    [[`<span class="num">${reqs.length}</span>`, 'طلبًا مفتوحًا']])}
  <section class="psec"><h2 class="ph2">طلبات مفتوحة الآن</h2>${reqs.length ? `<div class="wreqs">${reqs.map((r) => `<article class="wreq"><div class="row between"><span class="tag">${SITE_CAT[r.category] || ''}</span><span class="small muted">ينتهي خلال ${countdown(r.expires_at)}</span></div>
      <b>${esc(r.product)}</b><span class="wr-q"><span class="num">${nf.format(r.quantity_milli / 1000)}</span> ${unitAr(r)}${r.center_name ? `، التسليم في ${esc(r.center_name)}` : ''}</span>${r.note ? `<small>${esc(r.note)}</small>` : ''}
      <div class="wr-f"><span><b class="num">${r.offers_count}</b> ${r.offers_count === 1 ? 'عرض' : 'عروض'} حتى الآن</span>${r.max_price ? `<span>حتى ${money(r.max_price, r.currency)}</span>` : ''}<a href="#/register">قدّم عرضك</a></div></article>`).join('')}</div>` : '<div class="card empty">لا طلبات مفتوحة الآن.</div>'}</section>
  <section class="psec pband"><div class="wflow">${[['المشتري', 'يكتب الطلب: الصنف والكمية والمركز وأعلى سعر إن أراد.'], ['البائعون', 'يصلهم الطلب، فيقدّم كل منهم سعره وكميته.'], ['المشتري', 'يقارن العروض ويقبل أنسبها، فيُنشأ أمر شراء.'], ['المركز', 'يستلم البضاعة ويسلّمها، والمال محفوظ حتى الاستلام.']].map(([w, t], i) => `<div><span class="num">${i + 1}</span><b>${w}</b><p>${t}</p></div>`).join('')}</div>
    <p class="plead" style="margin:14px 0 0">تحتاج الكمية نفسها كل أسبوع؟ اجعل الطلب متكررًا، فيُنشر تلقائيًا كل أسبوع.</p></section>
  ${webCta('ماذا تحتاج هذا الأسبوع؟', 'سجّل حسابك واكتب طلبك، فتصلك عروض البائعين.', 'اطلب منتجًا')}${webFoot}`;
};

// ⑥ نشرة الأسعار
V.webPrices = async () => {
  const b = await api('GET', '/api/bulletin'); S.bul = b;
  const ms = b.markets.filter((m) => m.items.length), m = ms.find((x) => x.id === S.wf.m) || ms[0];
  const up = m.items.filter((i) => i.change_bps > 0).length, down = m.items.filter((i) => i.change_bps < 0).length;
  return `${webHead('/site/prices')}${webHero('barley', 'نشرة الأسعار', 'أسعار اليوم في أسواقنا،<br>بالليرة السورية.', `تحدّثها الإدارة من الأسواق والمراكز. ${b.updated_at ? `آخر تحديث ${dt(b.updated_at)}.` : ''}${b.fx?.visible && b.fx?.rate ? ` سعر صرف الدولار اليوم <b class="num">${nf.format(b.fx.rate / 100)}</b> ل.س.` : ''}`, [])}
  <section class="psec"><div class="wtools">${webChips('m', ms.map((x) => [x.id, mName(x)]), m.id)}</div>
    <div class="wpx"><div class="wpx-h"><div><b>${esc(mName(m))}</b><span>مؤشر السوق <b class="num">${m.index?.toFixed(2) ?? '—'}</b> ${chg(m.change_bps)}</span></div><div class="wpx-c"><span class="up">▲ <b class="num">${up}</b> ارتفع</span><span class="down">▼ <b class="num">${down}</b> انخفض</span><span>■ <b class="num">${m.items.length - up - down}</b> ثابت</span></div></div>
      <div class="wpx-rows">${m.items.map((i) => `<div class="wpx-r"><span class="n"><b>${esc(i.name)}</b><small>لكل ${esc(i.unit)}</small></span>${spark(i.series, 140, 38, i.change_bps > 0 ? UP : i.change_bps < 0 ? DOWN : '#93a999')}<span class="v"><b class="num">${nf.format(i.price)}</b><small>ل.س</small></span>${chg(i.change_bps)}</div>`).join('')}</div></div>
    <p class="small muted" style="margin:10px 0 0">النشرة للاستئناس. السعر الفعلي يتحدد بين البائع والمشتري، ويختلف بالجودة والكمية ومكان التسليم.</p></section>
  ${webCta('تابع الأسعار كل يوم', 'سجّل حسابك، وتصلك النشرة وتنبيه حين يتغير سعر صنف تتابعه.')}${webFoot}`;
};

// ⑦ فرص الحصص
V.webOpps = async () => {
  const [list, rec] = await Promise.all([api('GET', '/api/opportunities'), api('GET', '/api/track-record').catch(() => null)]);
  const sm = rec?.summary, open = list.filter((o) => o.status === 'open'), live = list.filter((o) => ['funded', 'asset_purchased', 'holding', 'listed'].includes(o.status));
  return `${webHead('/site/opps')}${webHero('sheep', 'فرص الحصص', 'امتلك حصة من<br>محصول البلد وقطيعه.', 'شارك في دفعة شعير أو قطيع عواس أو زيت زيتون. المركز يشتري ويرعى ويبيع، وأنت ترى الأوزان والشهادات، وتستلم نصيبك من صافي البيع، ربحًا أو خسارة.',
    [[`<span class="num">${open.length}</span>`, 'مفتوحة للمشاركة'], [`<span class="num">${live.length}</span>`, 'قيد الرعاية أو البيع'], ...(sm?.completed ? [[`<span class="num">${sm.profitable} من ${sm.completed}</span>`, 'انتهت بربح']] : [])])}
  <section class="psec"><div class="row between" style="flex-wrap:wrap;gap:8px"><h2 class="ph2">الفرص الآن</h2><a href="#/record">سجل الأداء كاملًا</a></div>
    <div class="grid g3" style="margin-top:12px">${[...open, ...live].slice(0, 6).map(oppCard).join('') || '<div class="card empty">لا فرص مفتوحة الآن.</div>'}</div></section>
  ${webSteps('كيف تعمل الحصص', [['تشترك', 'تختار عدد الحصص، وتصلك شهادة ملكية برمز تحقق.'], ['نشتري ونحفظ', 'بفاتورة وشهادة ميزان وشهادة بيطرية، في مستودع المركز.'], ['ترى كل تحديث', 'أوزان وصور ومصاريف تُنشر في صفحة الفرصة.'], ['نبيع ونوزّع', 'مزاد على المنصة، ثم الصافي إلى محفظتك بنسبة حصصك.']])}
  <section class="psec"><div class="ptwo"><div class="pcard"><span class="pkick dark">قبل أن تشارك</span><h3>العائد غير مضمون</h3><p>العائد المعروض تقدير من أسعار اليوم. قد يُباع الأصل بأقل من تكلفته فتخسر جزءًا من رأس مالك. تستطيع الخروج قبل البيع ببيع حصصك لمشارك آخر.</p></div>
    <div class="pcard"><span class="pkick dark">اكتشف أكثر</span><h3>استثمر بطريقتك</h3><p><a href="#/site/grow">كيف تنمو أموالك</a>، <a href="#/site/auto">الاستثمار التلقائي</a>، <a href="#/site/rewards">المكافآت</a></p></div></div></section>
  ${webCta('ابدأ بحصتك الأولى', 'سجّل حسابك، وراجع الفرصة وأرقامها قبل أن تؤكد.')}${webFoot}`;
};

V.home = async () => {
  const [aucs, opps, centers] = await Promise.all([api('GET', '/api/auctions?status=open'), api('GET', '/api/opportunities'), api('GET', '/api/feed/centers')]);
  const open = opps.filter((o) => o.status === 'open');
  if (phone.matches) { // الشاشة ١ المعتمدة
    const auc = aucs.filter((a) => a.mode !== 'fixed').sort((x, y) => x.ends_at - y.ends_at), fx = aucs.filter((a) => a.mode === 'fixed'), c0 = centers[0];
    const low = c0?.stock.filter((x) => x.bags > 0).sort((x, y) => x.price - y.price)[0];
    return `<section class="mhero"><div class="hi"><span>${S.me ? `أهلًا ${esc(S.me.name.trim().split(' ').slice(0, 2).join(' '))}` : 'أهلًا بك في البيزار'}</span><b>ماذا تريد أن تبيع أو تشتري اليوم؟</b></div>
      <form data-form="homeSearch" class="msearch" role="search">${ic('search')}<label class="sr" for="hq">ابحث</label><input id="hq" name="q" type="search" placeholder="ابحث عن شعير، زيت زيتون، خراف عواس" autocomplete="off"></form></section>
      <div class="mtiles"><a class="p" href="#/auctions/new">${ic('gavel')}<b>بع بسرعة</b><span>بسعر ثابت أو بالمزاد</span></a><a href="#/opps">${ic('shares')}<b>فرص الحصص</b><span>شارك في دفعة أو قطيع</span></a><a href="#/requests/new">${ic('board')}<b>اطلب منتجًا</b><span>يصل إلى البائعين</span></a></div>
      <div class="mchips">${[['all', 'الكل'], ['grain', 'حبوب'], ['feed', 'أعلاف'], ['oil', 'زيت زيتون'], ['livestock', 'مواشٍ'], ['auction', 'مزادات']].map(([k, t], i) => `<button type="button" class="chip ${i ? '' : 'on'}" data-act="homeCat" data-id="${k}">${t}</button>`).join('')}</div>
      <section class="msec"><div class="mh"><h2>مزاد يُغلق قريبًا</h2><a href="#/auctions">كل المزادات</a></div>${auc.length ? `<div class="mlist">${auc.slice(0, 2).map((a) => mcard(a)).join('')}</div>` : '<div class="card empty">لا مزادات مفتوحة الآن. اطرح سلعتك لتكون الأول.</div>'}</section>
      <section class="msec"><div class="mh"><h2>بيع مباشر بسعر ثابت</h2><a href="#/auctions">كل السوق</a></div>${fx.length ? `<div class="mgrid">${fx.slice(0, 4).map(mtile).join('')}</div>` : '<div class="card empty">لا عروض بسعر ثابت الآن.</div>'}</section>
      ${c0 ? `<section class="msec"><div class="mh"><h2>أقرب مركز علف وحبوب</h2><a href="#/feed">كل المراكز</a></div><a class="mcenter" href="#/feed"><div><b>${esc(c0.name)}</b><span>${esc(c0.location || '')}${c0.hours ? `. ${esc(c0.hours)}` : ''}</span></div>${low ? `<div class="pr"><span>${esc(low.product)}</span><b class="num">${money(low.price, low.currency)}</b></div>` : ''}</a></section>` : ''}
      <p class="mnote">وضع تجريبي: الأسعار والأرصدة أرقام للتجربة، وليست أسعار سوق.</p>`;
  }
  return `<div><section class="hero"><h1>البيزار</h1><p>سوق الحبوب والأعلاف والأغنام في منطقتك. بع بالمزاد، شارك بحصة، أو اطلب توريدًا من مركز التجميع.</p></section>
    <div class="actions">
      <a class="action" href="#/auctions/new"><span class="mark">${ic('gavel')}</span><b>بع بسرعة</b><span>بمزاد أو بسعر ثابت، من جوالك</span></a>
      <a class="action" href="#/opps"><span class="mark sheep">${ic('shares')}</span><b>استكشف فرص الحصص</b><span>شارك في دفعة حبوب أو قطيع أغنام</span></a>
      <a class="action" href="#/requests/new"><span class="mark feed">${ic('truck')}</span><b>اطلب توريدًا</b><span>حبوب، أعلاف، أغنام حية أو ذبائح</span></a>
    </div></div>
    ${S.me?.account_type ? `<div class="card row between"><span><b>أهلًا ${esc(S.me.name)}</b> <span class="tag info">${TYPES[S.me.account_type][0]}</span><br><span class="muted small">ابدأ من هنا</span></span><span class="row">${START[S.me.account_type].map(([h, t], i) => `<a class="btn sm ${i ? 'ghost' : ''}" href="${h}">${t}</a>`).join('')}</span></div>` : ''}
    <section class="sec"><div class="head"><h2>مزادات تُغلق قريبًا</h2><a href="#/auctions">كل السوق</a></div>${ledger(aucs.filter((a) => a.mode !== 'fixed').slice(0, 4), 'لا مزادات مفتوحة الآن. اطرح سلعتك لتكون الأول.')}</section>
    <section class="sec"><div class="head"><h2>بيع مباشر بسعر ثابت</h2><a href="#/auctions">كل العروض</a></div>${ledger(aucs.filter((a) => a.mode === 'fixed').slice(0, 4), 'لا عروض بسعر ثابت الآن.')}</section>
    <section class="sec"><div class="head"><h2>فرص الحصص المفتوحة</h2><a href="#/opps">كل الفرص</a></div><div class="grid g3">${open.slice(0, 3).map(oppCard).join('') || '<div class="card empty">لا فرص مفتوحة الآن.</div>'}</div></section>
    <section class="sec"><div class="head"><h2>مراكز بيع العلف والحبوب</h2><a href="#/feed">كل الأصناف والأسعار</a></div><div class="ledger">${centers.map((c) => { const low = c.stock.filter((x) => x.bags > 0).sort((x, y) => x.price - y.price)[0]; return `<a class="lrow" href="#/feed">${mark(c.stock.length && c.stock.every((x) => x.category === 'grain') ? 'grain' : 'feed')}<div><h3>${esc(c.name)}</h3><div class="sub">${c.owner_name ? `تاجر مستقل، ${[...new Set(c.stock.map((x) => ({ grain: 'حبوب', feed: 'علف', fertilizer: 'سماد', seed: 'بذار' }[x.category])))].join(' و')}` : `البيزار، ${[...new Set(c.stock.map((x) => ({ grain: 'حبوب', feed: 'علف', fertilizer: 'سماد', seed: 'بذار' }[x.category])))].join(' و')}`}</div></div>
      <div><span class="lbl">${low ? `${esc(low.product)}، ${low.unit === 'ton' ? 'بالطن' : `كيس ${low.bag_kg} كغ`}` : 'المخزون'}</span><span class="val">${low ? money(low.price, low.currency) : '—'}</span></div><div class="time"><span class="lbl">أوقات العمل</span><span class="small">${esc(c.hours || '—')}</span></div><span class="go btn sm ghost">الأصناف</span></a>`; }).join('') || '<div class="empty">لا مراكز بعد.</div>'}</div></section>
    <p class="small muted">أول مرة هنا؟ <a href="#/scenario">تابع شحنة شعير من الطلب حتى التسوية</a>.</p>`;
};

V.auctions = async () => {
  const all = await api('GET', '/api/auctions');
  const cat = S.mktCat || 'all', catOf = (a) => (['sheep', 'meat'].includes(a.category) ? 'livestock' : a.category);
  const list = all.filter((a) => (S.mkt === 'all' || a.mode === S.mkt) && (cat === 'all' || catOf(a) === cat));
  const open = list.filter((a) => a.status === 'open'), closed = list.filter((a) => a.status !== 'open');
  if (phone.matches) return `<div class="mtop"><h1>السوق</h1><a class="msell" href="#/auctions/new">${ic('gavel')}اعرض للبيع</a></div>
    <label class="msearch line">${ic('search')}<span class="sr">ابحث في السوق</span><input type="search" data-search value="${esc(S.mktQ || '')}" placeholder="ابحث باسم الصنف أو البائع" autocomplete="off"></label><p class="card empty" data-nohit style="display:none">لا عرض يطابق بحثك. جرّب كلمة أقصر، أو اطلب المنتج من «طلبات الشراء».</p>
    <div class="mseg" role="tablist" aria-label="طريقة البيع">${[['all', 'الكل'], ['fixed', 'بيع مباشر'], ['auction', 'مزادات']].map(([k, t]) => `<button type="button" role="tab" aria-selected="${S.mkt === k}" class="${S.mkt === k ? 'on' : ''}" data-act="mkt" data-id="${k}">${t}</button>`).join('')}</div>
    <div class="mchips">${[['all', 'الكل'], ['grain', 'حبوب'], ['feed', 'أعلاف'], ['oil', 'زيت زيتون'], ['livestock', 'مواشٍ']].map(([k, t]) => `<button type="button" class="chip ${cat === k ? 'on' : ''}" aria-pressed="${cat === k}" data-act="mktCat" data-id="${k}">${t}</button>`).join('')}</div>
    <p class="mcount">${open.length ? `${nf.format(open.length)} عرض متاح الآن` : ''}</p>
    ${open.length ? `<div class="mlist">${open.map((a) => mcard(a)).join('')}</div>` : '<div class="card empty dashed">لا عروض في هذا القسم الآن. غيّر التصفية، أو كن أول من يعرض.</div>'}
    ${closed.length ? `<section class="msec"><div class="mh"><h2>النتائج</h2></div><div class="mlist">${closed.map((a) => mcard(a)).join('')}</div></section>` : ''}`;
  return `<div class="head"><div><h1>السوق</h1><p class="lead">الحبوب والأعلاف والأغنام، بالمزاد أو بسعر ثابت دون مزايدة.</p></div><a class="btn gold" href="#/auctions/new">اعرض للبيع</a></div>
    <div class="row">${[['all', 'الكل'], ['auction', 'مزادات'], ['fixed', 'بيع مباشر']].map(([k, t]) => `<button type="button" class="chip ${S.mkt === k ? 'on' : ''}" data-act="mkt" data-id="${k}">${t}</button>`).join('')}</div>
    <label class="search"><span class="sr">ابحث في العروض</span><input type="search" data-search placeholder="ابحث: شعير، خراف، منبج، اسم البائع" autocomplete="off"></label><p class="card empty" data-nohit style="display:none">لا عرض يطابق بحثك. جرّب كلمة أقصر، أو اطلب المنتج من «طلبات الشراء».</p>
    <section class="sec"><h2>المتاح الآن</h2>${ledger(open, 'لا عروض مفتوحة في هذا القسم.')}</section>
    ${closed.length ? `<section class="sec"><h2>النتائج</h2>${ledger(closed, '')}</section>` : ''}`;
};

V.livestock = async () => {
  const all = (await api('GET', '/api/auctions')).filter(isLive);
  const sp = S.liveSp || 'all', list = all.filter((a) => sp === 'all' || (a.species || 'sheep') === sp);
  const open = list.filter((a) => a.status === 'open'), closed = list.filter((a) => a.status !== 'open');
  const heads = open.reduce((t, a) => t + (a.mode === 'fixed' ? a.remaining_milli : a.quantity_milli), 0) / 1000;
  return `<div class="head"><div><h1>المواشي</h1><p class="lead">أغنام وماعز وأبقار وعجول وإبل من المربين والتجار، بالرأس بسعر ثابت أو بالمزاد. عاين قبل الشراء في الموعد الذي يحدده البائع.</p></div><span class="row" style="gap:8px"><a class="btn ghost" href="#/print/vet">${ic('slip')} نموذج الشهادة البيطرية</a><a class="btn gold" href="#/livestock/new">أضف مواشيك للبيع</a></span></div>
    <div class="row">${[['all', 'الكل'], ...Object.entries(SPECIES)].map(([k, t]) => `<button type="button" class="chip ${sp === k ? 'on' : ''}" data-act="liveSp" data-id="${k}">${t}</button>`).join('')}</div>
    <label class="search"><span class="sr">ابحث في العروض</span><input type="search" data-search placeholder="ابحث: شعير، خراف، منبج، اسم البائع" autocomplete="off"></label><p class="card empty" data-nohit style="display:none">لا عرض يطابق بحثك. جرّب كلمة أقصر، أو اطلب المنتج من «طلبات الشراء».</p>
    <section class="sec"><div class="head"><h2>المعروض الآن</h2><span class="muted small"><span class="num">${nf.format(heads)}</span> رأسًا في <span class="num">${open.length}</span> عروض</span></div>${ledger(open, 'لا مواشٍ معروضة في هذا النوع الآن.')}</section>
    ${closed.length ? `<section class="sec"><h2>ما بيع أو أُغلق</h2>${ledger(closed, '')}</section>` : ''}`;
};
// ───────── زيت الزيتون: صفحة مستقلة مثل المواشي ─────────
V.oil = async () => {
  const all = (await api('GET', '/api/auctions')).filter(isOil);
  const g = S.oilGrade || 'all', ag = S.oilAge || 'all', list = all.filter((a) => (g === 'all' || a.oil_grade === g) && (ag === 'all' || a.oil_age === ag));
  const open = list.filter((a) => a.status === 'open'), closed = list.filter((a) => a.status !== 'open');
  const tins = open.filter((a) => a.price_basis === 'bag').reduce((t, a) => t + (a.mode === 'fixed' ? a.remaining_milli : a.quantity_milli), 0) / 1000;
  return `<div class="head"><div><h1>زيت الزيتون</h1><p class="lead">زيت زيتون من المعاصر والمزارعين، بالتنكة بسعر ثابت أو بالمزاد. اطّلع على الدرجة والحموضة والموسم، وعاين قبل الشراء.</p></div><a class="btn gold" href="#/oil/new">أضف زيتك للبيع</a></div>
    <div class="row">${[['all', 'الكل'], ...Object.entries(OIL_GRADE)].map(([k, t]) => `<button type="button" class="chip ${g === k ? 'on' : ''}" data-act="oilGrade" data-id="${k}">${t}</button>`).join('')}</div>
    <div class="row">${[['all', 'جديد وقديم'], ['new', 'جديد'], ['old', 'قديم']].map(([k, t]) => `<button type="button" class="chip ${ag === k ? 'on' : ''}" aria-pressed="${ag === k}" data-act="oilAge" data-id="${k}">${t}</button>`).join('')}</div>
    <label class="search"><span class="sr">ابحث في العروض</span><input type="search" data-search placeholder="ابحث: بكر، عفرين، اسم المعصرة" autocomplete="off"></label><p class="card empty" data-nohit style="display:none">لا عرض يطابق بحثك. جرّب كلمة أقصر.</p>
    <section class="sec"><div class="head"><h2>المعروض الآن</h2><span class="muted small">${tins ? `<span class="num">${nf.format(tins)}</span> تنكة في ` : ''}<span class="num">${open.length}</span> عروض</span></div>${ledger(open, 'لا زيت معروض في هذه الدرجة الآن.')}</section>
    ${closed.length ? `<section class="sec"><h2>ما بيع أو أُغلق</h2>${ledger(closed, '')}</section>` : ''}`;
};
V.oilNew = async () => {
  if (!S.me) return needLogin();
  const fixed = S.oilMode !== 'auction', fee = (await api('GET', '/api/market/commission')).bps, dcs = (await api('GET', '/api/feed/centers')).filter((c) => !c.owner_id), tr = await api('GET', '/api/transport');
  return `<div><h1>أضف زيتك للبيع</h1><p class="lead">سجّل الزيت بدرجته وحموضته وموسمه. يراجع مسؤول التشغيل العرض ثم يُنشر في قسم زيت الزيتون.</p></div>
  <fieldset class="types" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))"><legend>طريقة البيع</legend>
    <label class="type"><input type="radio" name="oilMode" value="fixed" ${fixed ? 'checked' : ''} data-oilmode><span class="mark oil">${ic('slip')}</span><span><b>بيع عادي بسعر ثابت</b><span class="muted small">تحدد سعر التنكة، ويشتري كل مشترٍ العدد الذي يريده.</span></span></label>
    <label class="type"><input type="radio" name="oilMode" value="auction" ${fixed ? '' : 'checked'} data-oilmode><span class="mark">${ic('gavel')}</span><span><b>مزاد</b><span class="muted small">تحدد سعر البداية والمدة، ويرسو على أعلى عرض.</span></span></label></fieldset>
  <form class="card f" data-form="oilNew" data-mode="${fixed ? 'fixed' : 'auction'}">
    <label>الدرجة<select name="oil_grade">${Object.entries(OIL_GRADE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    ${oilAgeSel}
    <label>الحموضة % (اختياري)<input name="oil_acidity" type="number" step="0.01" min="0" max="10" placeholder="مثال: 0.6"></label>
    <label>الموسم<input name="oil_season" maxlength="20" placeholder="مثال: 2025/2026"></label>
    <label>المعصرة (اختياري)<input name="oil_press" maxlength="60" placeholder="مثال: معصرة القرية"></label>
    <label>عدد التنكات<input name="quantity" type="number" step="1" min="1" required></label>
    <label>وزن التنكة (كغ)<input name="bag_weight_kg" type="number" step="1" min="1" max="50" value="16" required></label>
    <label class="full">عنوان العرض<input name="title" required maxlength="80" placeholder="مثال: زيت زيتون بكر من عفرين"></label>
    <label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>
    ${fixed ? '<label>سعر التنكة<input name="start_price" type="number" step="0.01" min="0.01" required></label>'
    : `<label>المزايدة على<select name="price_basis"><option value="lot">الكمية كاملة</option><option value="bag">سعر التنكة</option></select></label>
    <label>سعر البداية<input name="start_price" type="number" step="0.01" min="0.01" required></label>
    <label>الزيادة المطلوبة<input name="min_increment" type="number" step="0.01" min="0.01" required></label>
    <label>الحد الأدنى للبيع (اختياري، لا يظهر للمزايدين)<input name="reserve_price" type="number" step="0.01" min="0.01"></label>`}
    <label>${fixed ? 'مدة العرض' : 'مدة المزاد'}<select name="hours">${fixed ? '<option value="72">٣ أيام</option><option value="168" selected>أسبوع</option><option value="336">أسبوعان</option>' : '<option value="2">ساعتان</option><option value="6">٦ ساعات</option><option value="24" selected>٢٤ ساعة</option>'}</select></label>
    <label>مكان الزيت الآن، للمعاينة<input name="location" required placeholder="مثال: المعصرة، أو مستودعي في القرية"></label>
    <label>مركز التسليم<select name="center_id" required>${dcs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select><span class="small muted">تسلّم زيتك للمركز، ومنه يستلم المشتري.</span></label>
    ${tr.mode !== 'off' && tr.villages.length ? `<label>نقل الزيت إلى المركز<select name="origin_village_id"><option value="">أسلّمه بنفسي في المركز</option>${tr.villages.map((v) => `<option value="${v.id}">تنقله البيزار من ${esc(v.name)}، ${esc(v.center)}</option>`).join('')}</select><span class="small muted">أجرة النقل تُخصم من ثمن بيعك.</span></label>` : ''}
    <label class="full row" style="gap:8px"><input type="checkbox" name="urgent" style="width:22px;height:22px"> <span><b>بيع مستعجل</b>: يُبلَّغ المشترون في منطقتك فور اعتماد العرض، ويظهر أول السوق.</span></label>
    <label>موعد المعاينة والتذوق<input name="inspection_at" required placeholder="مثال: يوميًا بعد العصر"></label>
    <p class="full small muted">${feeNote(fee)}</p>
    <div class="full"><button class="btn">أرسل للاعتماد</button></div>
  </form>`;
};
V.livestockNew = async () => {
  if (!S.me) return needLogin();
  if (!['sheep_trader', 'breeder'].includes(S.me.account_type) && !can('admin', 'ops')) return `<div><h1>أضف مواشيك للبيع</h1><p class="lead">إضافة المواشي لحساب تاجر الأغنام أو المربّي.</p></div><div class="card empty">حسابك من نوع آخر. تصفح <a href="#/livestock">المواشي المعروضة</a>، أو سجّل حساب مربّي من <a href="#/register">صفحة التسجيل</a>.</div>`;
  const fixed = S.liveMode !== 'auction', fee = (await api('GET', '/api/market/commission')).bps, dcs = (await api('GET', '/api/feed/centers')).filter((c) => !c.owner_id), tr = await api('GET', '/api/transport');
  return `<div><h1>أضف مواشيك للبيع</h1><p class="lead">سجّل الرؤوس بتفاصيلها. يراجع مسؤول التشغيل العرض ثم يُنشر في قسم المواشي.</p></div>
  <fieldset class="types" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))"><legend>طريقة البيع</legend>
    <label class="type"><input type="radio" name="liveMode" value="fixed" ${fixed ? 'checked' : ''} data-live><span class="mark sheep">${ic('slip')}</span><span><b>بيع عادي بسعر ثابت</b><span class="muted small">تحدد سعر الرأس أو الكيلو، ويشتري كل مشترٍ العدد الذي يريده.</span></span></label>
    <label class="type"><input type="radio" name="liveMode" value="auction" ${fixed ? '' : 'checked'} data-live><span class="mark">${ic('gavel')}</span><span><b>مزاد</b><span class="muted small">تحدد سعر البداية والمدة، ويرسو على أعلى عرض.</span></span></label></fieldset>
  <form class="card f" data-form="livestockNew" data-mode="${fixed ? 'fixed' : 'auction'}">
    <label>النوع<select name="species">${Object.entries(SPECIES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label>السلالة<input name="breed" maxlength="40" placeholder="مثال: عواس"></label>
    <label>الجنس<select name="sex">${Object.entries(SEX).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label>عدد الرؤوس<input name="quantity" type="number" step="1" min="1" required></label>
    <label>العمر بالأشهر<input name="age_months" type="number" step="1" min="1" max="300"></label>
    <label>متوسط وزن الرأس (كغ)<input name="avg_weight_kg" type="number" step="1" min="1" max="1500"></label>
    <label class="full">عنوان العرض<input name="title" required maxlength="80" placeholder="مثال: خراف عواس للتسمين"></label>
    <label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>
    ${fixed ? '<label>التسعير<select name="price_basis"><option value="head">بالرأس</option><option value="kg">بالكيلو قائمًا، والوزن عند التسليم</option></select></label><label>السعر، للرأس أو للكيلو<input name="start_price" type="number" step="0.01" min="0.01" required></label>'
    : `<label>المزايدة على<select name="price_basis"><option value="lot">القطيع كاملًا</option><option value="head">سعر الرأس</option></select></label>
    <label>سعر البداية<input name="start_price" type="number" step="0.01" min="0.01" required></label>
    <label>الزيادة المطلوبة<input name="min_increment" type="number" step="0.01" min="0.01" required></label>
    <label>الحد الأدنى للبيع (اختياري، لا يظهر للمزايدين)<input name="reserve_price" type="number" step="0.01" min="0.01"></label>`}
    <label>${fixed ? 'مدة العرض' : 'مدة المزاد'}<select name="hours">${fixed ? '<option value="72">٣ أيام</option><option value="168" selected>أسبوع</option><option value="336">أسبوعان</option>' : '<option value="2">ساعتان</option><option value="6">٦ ساعات</option><option value="24" selected>٢٤ ساعة</option>'}</select></label>
    <label>مكان المواشي الآن، للمعاينة<input name="location" required></label>
    <label>مركز التسليم<select name="center_id" required>${dcs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select><span class="small muted">تسلّم بضاعتك للمركز، ومنه يستلم المشتري.</span></label>
    ${tr.mode !== 'off' && tr.villages.length ? `<label>نقل بضاعتي إلى المركز<select name="origin_village_id"><option value="">أسلّمها بنفسي في المركز</option>${tr.villages.map((v) => `<option value="${v.id}">تنقلها البيزار من ${esc(v.name)}، ${esc(v.center)}</option>`).join('')}</select><span class="small muted">أجرة النقل تُخصم من ثمن بيعك. القرية يجب أن تتبع مركز التسليم المختار.</span></label>` : ''}
    <label class="full row" style="gap:8px"><input type="checkbox" name="urgent" style="width:22px;height:22px"> <span><b>بيع مستعجل</b>: يُبلَّغ أقرب الجزارين والتجار في منطقتك فور اعتماد العرض، ويظهر أول السوق.</span></label>
    <label>موعد المعاينة<input name="inspection_at" required placeholder="مثال: يوميًا بعد العصر"></label>
    <label class="full">الحالة الصحية والتحصين (اختياري)<input name="health_note" maxlength="200" placeholder="مثال: محصّنة، بطاقة بيطرية عند المعاينة"></label>
    <label class="full row" style="gap:8px"><input type="checkbox" name="stud" style="width:22px;height:22px"> <span><b>مواشي للتربية والسلالات</b>: فحول أو إناث منتقاة للتربية، ولها رسمها في <a href="#/fees">جدول الرسوم</a>.</span></label>
    <p class="full small muted">${feeNote(fee)} <a href="#/fees">جدول الرسوم كاملًا</a>. في البيع بالكيلو يلزم متوسط وزن الرأس، ويسجل موظف المستودع الوزن القائم عند التسليم فيُحسب الإجمالي. الصور تُضاف في المرحلة التالية.</p>
    <div class="full"><button class="btn">أرسل للاعتماد</button></div>
  </form>`;
};

// ───────── أدوات الأقسام الجديدة: المرفقات، والتواريخ ─────────
const dateMs = (v) => (v ? Date.parse(`${v}T12:00:00`) : null);
const dateIn = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const dOnly = (ms) => (ms ? new Date(ms).toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'long', year: 'numeric' }) : '—');
const xGallery = (files, del) => (files?.length ? `<div class="gallery" style="margin-top:8px">${files.map((m) => `<figure>${m.kind === 'video' ? `<video controls preload="metadata" playsinline src="${m.url}"></video>` : m.kind === 'pdf' ? `<a class="btn sm ghost" href="${m.url}" target="_blank" rel="noopener">ملف PDF</a>` : `<a href="${m.url}" target="_blank" rel="noopener"><img loading="lazy" src="${m.url}" alt="مرفق"></a>`}${m.note ? `<span class="small muted">${esc(m.note)}</span>` : ''}${del && (S.me?.id === m.by_id || can('admin')) ? `<button type="button" class="btn sm ghost" data-act="xDel" data-id="${m.id}">احذف</button>` : ''}</figure>`).join('')}</div>` : '');
const xUpForm = (type, id, label = 'ارفع صورًا أو فيديو') => `<form data-form="xUp" data-type="${type}" data-id="${id}" class="row" style="margin-top:8px"><input name="files" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,application/pdf" multiple required aria-label="${label}" style="flex:1;min-width:180px"><input name="note" maxlength="200" placeholder="وصف قصير (اختياري)" style="flex:1;min-width:140px"><button class="btn sm">${label}</button></form>`;
const isOps = () => can('admin', 'ops'), isWh = () => can('admin', 'ops', 'warehouse');

// ───────── ١) أضحيتك من البيزار ─────────
const SAC_ST = { booked: 'info', paid: 'ok', slaughtered: 'ok', distributed: 'ok', cancelled: 'bad' };
const sacProgForm = (r, p = {}) => `<form data-form="sacProg" data-id="${p.id ?? ''}" class="f" style="margin-top:8px">
  <label>النوع<select name="kind">${opts(r.kinds, p.kind ?? 'udhiya')}</select></label><label>العنوان<input name="title" required maxlength="80" value="${esc(p.title ?? '')}" placeholder="أضاحي عيد الأضحى"></label>
  <label>العملة<select name="currency">${['USD', 'SYP'].map((c) => `<option ${c === p.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
  <label>آخر موعد للحجز<input name="booking_until" type="date" required value="${dateIn(p.booking_until)}"></label>
  <label>موعد العيد (للأضحية)<input name="event_date" type="date" value="${dateIn(p.event_date)}"></label>
  <label>عدد الأقساط الشهرية<input name="installments" type="number" min="1" max="12" value="${p.installments ?? 1}" required></label>
  <label class="row" style="margin:0;gap:6px"><input type="checkbox" name="active" ${p.active === 0 ? '' : 'checked'} style="width:20px;height:20px"> مفتوح للحجز</label>
  <label class="full">ملاحظة للحاجزين<input name="note" maxlength="300" value="${esc(p.note ?? '')}"></label>
  <div class="full row"><button class="btn sm">${p.id ? 'احفظ' : 'أضف البرنامج'}</button>${p.id && can('admin') ? `<button type="button" class="btn sm danger" data-act="sacProgDel" data-id="${p.id}">احذف البرنامج</button>` : ''}</div></form>`;
const sacOptForm = (pid, o = {}) => `<form data-form="sacOpt" data-id="${o.id ?? ''}" data-pid="${pid}" class="row" style="margin-top:6px">
  <input name="label" required maxlength="120" value="${esc(o.label ?? '')}" placeholder="خروف عواس فوق 45 كغ" style="flex:2;min-width:180px">
  <input name="price" type="number" min="0.01" step="0.01" required value="${o.price ? o.price / 100 : ''}" placeholder="السعر" style="width:100px">
  <input name="stock" type="number" min="0" step="1" value="${o.stock ?? ''}" placeholder="العدد (فارغ: بلا حد)" style="width:130px">
  <label class="row small" style="margin:0;gap:4px"><input type="checkbox" name="active" ${o.active === 0 ? '' : 'checked'}> متاح</label>
  <button class="btn sm ghost">${o.id ? 'احفظ' : 'أضف خيارًا'}</button>${o.id && can('admin') ? `<button type="button" class="btn sm danger" data-act="sacOptDel" data-id="${o.id}">احذف</button>` : ''}</form>`;
const sacOrderCard = (o, r) => { const own = S.me?.id === o.user_id, wh = isWh(), open = ['booked', 'paid'].includes(o.status);
  return `<div class="card"><div class="row between"><b>${esc(o.program.kind_label)} رقم ${o.id}: ${esc(o.option.label)} × ${o.qty}</b><span class="tag ${SAC_ST[o.status]}">${esc(o.status_label)}</span></div>
  <div class="small">عن: <b>${esc(o.niyyah)}</b>، ${esc(o.dist_label)}${o.recipient ? `، يستلم ${esc(o.recipient)} <bdi dir="ltr">${esc(o.recipient_phone || '')}</bdi>` : ''}، ${esc([o.village, o.governorate].filter(Boolean).join('، '))}</div>
  <div class="small muted">${wh && !own ? `الحاجز: ${esc(o.buyer)}، ` : ''}${o.program.event_date ? `العيد ${dOnly(o.program.event_date)}` : o.wanted_date ? `الموعد ${dOnly(o.wanted_date)}` : ''}${o.tag_no ? `، رقم الأذن <b>${esc(o.tag_no)}</b>` : ''}</div>
  <div class="tk"><span>المدفوع</span><b>${money(o.paid, o.currency)} من ${money(o.total, o.currency)}</b></div>
  ${o.status === 'booked' && o.next_due ? `<div class="tk"><span>القسط التالي ${o.next_due.due <= Date.now() ? '<span class="tag warn">مستحق</span>' : dOnly(o.next_due.due)}</span><b>${money(o.next_due.amount, o.currency)}</b></div>` : ''}
  ${own && o.status === 'booked' ? `<div class="row" style="margin-top:6px"><button type="button" class="btn sm" data-act="sacPay" data-id="${o.id}">ادفع القسط</button><button type="button" class="btn sm ghost" data-act="sacPayAll" data-id="${o.id}">ادفع الباقي كله</button></div>` : ''}
  ${o.updates.length ? `<h3 style="margin:10px 0 4px">التحديثات</h3>${o.updates.map((u) => `<div class="small" style="border-top:1px solid var(--line);padding-top:6px;margin-top:6px"><b>${dOnly(u.at)}</b>${u.weight_g ? `، الوزن <b class="num">${u.weight_g / 1000}</b> كغ` : ''}${u.note ? `، ${esc(u.note)}` : ''}${xGallery(u.files, wh)}${wh && open ? xUpForm('sac_update', u.id, 'أرفق بالتحديث') : ''}</div>`).join('')}` : ''}
  ${o.files.length ? `<h3 style="margin:10px 0 4px">الذبح والتوزيع</h3>${xGallery(o.files, wh)}` : ''}${o.distribution_note ? `<p class="small">${esc(o.distribution_note)}</p>` : ''}
  ${o.cancel_reason ? `<p class="small muted">${esc(o.cancel_reason)}، رُدّ ${money(o.refunded, o.currency)}</p>` : ''}
  ${own && open && !o.tag_no ? `<button type="button" class="btn sm ghost" style="margin-top:6px" data-act="sacCancel" data-id="${o.id}">ألغِ الحجز واسترد المدفوع</button>` : ''}
  ${wh ? `<details style="margin-top:8px"><summary class="small"><b>إدارة الحجز</b></summary>
    ${open ? `<form data-form="sacTag" data-id="${o.id}" class="row" style="margin-top:6px"><input name="tag" maxlength="40" value="${esc(o.tag_no ?? '')}" placeholder="رقم أذن الحيوان" style="width:180px"><button class="btn sm ghost">احفظ الرقم</button></form>
    <form data-form="sacUpd" data-id="${o.id}" class="row" style="margin-top:6px"><input name="weight" type="number" step="0.1" min="0" placeholder="الوزن كغ" style="width:110px"><input name="note" maxlength="300" placeholder="ملاحظة التحديث الشهري" style="flex:1;min-width:160px"><button class="btn sm ghost">أضف تحديثًا</button></form>` : ''}
    ${o.status === 'paid' ? `<button type="button" class="btn sm" style="margin-top:6px" data-act="sacSlaughter" data-id="${o.id}">سجّل الذبح</button>` : ''}
    ${o.status === 'slaughtered' ? `${xUpForm('sac_order', o.id, 'ارفع فيديو الذبح والتوزيع')}<form data-form="sacDist" data-id="${o.id}" class="row" style="margin-top:6px"><input name="note" maxlength="300" placeholder="ملاحظة التوزيع: لمن وكيف" style="flex:1"><button class="btn sm">سجّل التوزيع</button></form>` : ''}
    ${isOps() ? `<form data-form="sacEdit" data-id="${o.id}" class="f" style="margin-top:8px"><label>عن<input name="niyyah" value="${esc(o.niyyah)}"></label><label>التوزيع<select name="distribution">${opts(r.dist, o.distribution)}</select></label>
      <label>المستلم<input name="recipient" value="${esc(o.recipient ?? '')}"></label><label>جواله<input name="recipient_phone" value="${esc(o.recipient_phone ?? '')}" dir="ltr"></label>
      <label>المحافظة<select name="governorate">${govOpts(r.governorates, o.governorate)}</select></label><label>القرية<input name="village" value="${esc(o.village ?? '')}"></label>
      <div class="full row"><button class="btn sm ghost">احفظ البيانات</button>
      ${open ? `<button type="button" class="btn sm danger" data-act="sacCancelStaff" data-id="${o.id}" data-paid="${o.paid}">ألغِ ${can('admin') ? 'وحدد الرد' : 'مع رد كامل'}</button>` : ''}
      ${can('admin') && ['cancelled', 'distributed'].includes(o.status) ? `<button type="button" class="btn sm danger" data-act="sacDel" data-id="${o.id}">احذف نهائيًا</button>` : ''}</div></form>` : ''}</details>` : ''}</div>`; };
V.sacrifice = async () => {
  const r = await api('GET', '/api/sacrifice'), wh = S.me && isWh();
  return `<div><h1>أضحيتك من البيزار</h1><p class="lead">احجز أضحيتك أو عقيقتك أو نذرك من أي مكان، وادفع على أقساط شهرية من محفظتك. يُسمَّن الحيوان في المركز ويصلك وزنه وصوره كل شهر، ثم يُذبح في موعده ويُوزَّع على أهلك أو على المحتاجين في قريتك، مع فيديو الذبح والتوزيع. المال محجوز لدى البيزار حتى التوزيع.</p></div>
  ${r.programs.length ? r.programs.map((p) => `<div class="card"><div class="row between"><h2 style="margin:0">${esc(p.title)}</h2><span class="tag">${esc(p.kind_label)}</span></div>
    <p class="small muted">${p.event_date ? `العيد ${dOnly(p.event_date)}، ` : ''}الحجز حتى ${dOnly(p.booking_until)}، ${p.installments > 1 ? `حتى ${p.installments} أقساط شهرية` : 'دفعة واحدة'}${p.active ? '' : ' <span class="tag">مغلق</span>'}${wh ? `، ${p.orders_count} حجز` : ''}</p>${p.note ? `<p class="small">${esc(p.note)}</p>` : ''}
    ${p.options.length ? `<div class="scroll"><table><tr><th>الخيار</th><th>السعر</th><th>المتاح</th></tr>${p.options.map((o) => `<tr><td>${esc(o.label)}${o.active ? '' : ' <span class="tag">موقوف</span>'}</td><td>${money(o.price, p.currency)}</td><td>${o.left == null ? '—' : `<span class="num">${o.left}</span>`}</td></tr>`).join('')}</table></div>` : '<p class="small muted">لم تُضف الخيارات والأسعار بعد.</p>'}
    ${S.me && p.active && p.options.some((o) => o.active && o.left !== 0) ? `<details style="margin-top:8px"><summary><b>احجز الآن</b></summary><form data-form="sacBook" data-kind="${p.kind}" class="f" style="margin-top:8px">
      <label>الخيار<select name="option_id">${p.options.filter((o) => o.active && o.left !== 0).map((o) => `<option value="${o.id}">${esc(o.label)}، ${money(o.price, p.currency)}</option>`).join('')}</select></label>
      <label>العدد<input name="qty" type="number" min="1" max="50" value="1" required></label>
      <label>تُذبح عن (الاسم)<input name="niyyah" required maxlength="120" placeholder="عني وعن أهل بيتي"></label>
      <label>لمن تُوزَّع<select name="distribution">${opts(r.dist, 'family')}</select></label>
      <label>اسم من يستلم من أهلك<input name="recipient" maxlength="80"></label><label>جواله<input name="recipient_phone" maxlength="30" dir="ltr"></label>
      <label>المحافظة<select name="governorate">${govOpts(r.governorates)}</select></label><label>القرية أو الحي<input name="village" required maxlength="80"></label>
      ${p.kind === 'udhiya' ? '' : '<label>موعد الذبح<input name="wanted_date" type="date" required></label>'}
      <p class="full small muted">يُدفع القسط الأول الآن من محفظتك، والباقي شهريًا ويصلك تذكير بكل قسط. تستطيع الإلغاء واسترداد كل ما دفعت ما دام الحيوان لم يُختر بعد.</p>
      <div class="full"><button class="btn">احجز وادفع القسط الأول</button></div></form></details>` : !S.me ? '<p class="small"><a href="#/login">سجّل الدخول لتحجز</a></p>' : ''}
    ${isOps() ? `<details style="margin-top:8px"><summary class="small"><b>إدارة البرنامج والخيارات</b></summary>${sacProgForm(r, p)}${p.options.map((o) => sacOptForm(p.id, o)).join('')}${sacOptForm(p.id)}</details>` : ''}</div>`).join('')
  : '<div class="card empty">لا برامج مفتوحة الآن. تُعلن البرامج قبل المواسم بأشهر.</div>'}
  ${isOps() ? `<details class="card"><summary><b>برنامج جديد</b> (أضحية، عقيقة، نذر)</summary>${sacProgForm(r)}</details>` : ''}
  ${S.me ? `<h2>${wh ? 'كل الحجوزات' : 'حجوزاتي'}</h2>${r.orders.length ? r.orders.map((o) => sacOrderCard(o, r)).join('') : '<div class="card empty">لا حجوزات بعد.</div>'}` : ''}`;
};

// ───────── ٢) إيصال المستودع، ٩) المختبر، ١٠) الميزان ─────────
const kgT = (kg) => `<span class="num">${nf.format(kg)}</span> كغ${kg >= 1000 ? ` (<span class="num">${nf.format(kg / 1000)}</span> طن)` : ''}`;
const pct = (v) => (v == null ? '—' : `<span class="num">${nf.format(v / 100)}</span>%`);
const WR_ST = { stored: 'info', listed: 'ok', pledged: 'warn', withdrawn: '', cancelled: 'bad' };
const wrCard = (r, R) => { const own = S.me?.id === r.owner_id, staff = isStaff(), wh = isWh();
  return `<div class="card"><div class="row between"><b>${esc(r.commodity_label)}${r.commodity_note ? `، ${esc(r.commodity_note)}` : ''}: ${kgT(r.qty_kg)}</b><span class="tag ${WR_ST[r.status]}">${esc(r.status_label)}</span></div>
  <div class="small">إيصال <b class="num">${esc(r.code)}</b>، ${esc(r.center || '')}${r.grade ? `، الدرجة <b>${esc(r.grade)}</b>` : ''}${staff || own ? `، المالك ${esc(r.owner || '')}` : ''}</div>
  ${r.lab ? `<div class="small muted">فحص ${esc(r.lab.code)}: رطوبة ${pct(r.lab.moisture)}، شوائب ${pct(r.lab.impurities)}${r.lab.hectoliter != null ? `، وزن هكتوليتري <span class="num">${nf.format(r.lab.hectoliter / 100)}</span> كغ/هل` : ''}</div>` : ''}
  ${r.status === 'listed' ? `<div class="tk"><span>السعر</span><b class="big">${money(r.price, r.currency)}</b></div>` : ''}
  ${r.mine && ['stored', 'listed', 'pledged'].includes(r.status) ? `<div class="small muted">أجرة التخزين المستحقة: ${CURS_F.map((c) => r.storage_due[c] ? money(r.storage_due[c], c) : '').filter(Boolean).join(' أو ') || 'لا شيء'}</div>` : ''}
  ${r.pledge ? `<div class="small"><span class="tag warn">تمويل ${r.pledge.status === 'requested' ? 'مطلوب' : 'قائم'}</span> ${money(r.pledge.amount, r.pledge.currency)}${own && r.pledge.status === 'active' ? ` <button type="button" class="btn sm" data-act="wrRepay" data-id="${r.pledge.id}">سدّد التمويل</button>` : ''}</div>` : ''}
  ${S.me && !own && r.status === 'listed' ? `<button type="button" class="btn sm" style="margin-top:8px" data-act="wrBuy" data-id="${r.id}" data-price="${esc(money(r.price, r.currency).replace(/<[^>]+>/g, ''))}">اشترِ الإيصال</button><p class="small muted">تملك الحبوب في المركز دون نقلها، وتسحبها أو تعيد بيعها متى شئت.</p>` : ''}
  ${own && r.status === 'stored' ? `<form data-form="wrList" data-id="${r.id}" class="row" style="margin-top:8px"><input name="price" type="number" min="0.01" step="0.01" required placeholder="سعر الإيصال كاملًا" style="width:160px"><select name="currency" style="width:auto"><option>USD</option><option>SYP</option></select><button class="btn sm">اعرضه للبيع</button></form>
    ${R.settings.wr_pledge_max_bps ? `<form data-form="wrPledge" data-id="${r.id}" class="row" style="margin-top:6px"><input name="amount" type="number" min="0.01" step="0.01" required placeholder="التمويل المطلوب" style="width:160px"><select name="currency" style="width:auto"><option>USD</option><option>SYP</option></select><input name="note" maxlength="300" placeholder="لماذا تحتاجه" style="flex:1;min-width:120px"><button class="btn sm ghost">اطلب تمويلًا مقابله</button></form>` : ''}` : ''}
  ${(own || isOps()) && r.status === 'listed' ? `<button type="button" class="btn sm ghost" style="margin-top:6px" data-act="wrUnlist" data-id="${r.id}">اسحبه من العرض</button>` : ''}
  ${r.files?.length ? xGallery(r.files, wh) : ''}
  ${wh && r.mine ? `<details style="margin-top:8px"><summary class="small"><b>إدارة الإيصال</b></summary>
    ${r.status === 'stored' ? `<form data-form="wrWithdraw" data-id="${r.id}" class="row" style="margin-top:6px"><select name="currency" style="width:auto"><option>USD</option><option>SYP</option></select><button class="btn sm">سجّل سحب الحبوب وتحصيل التخزين</button></form>` : ''}
    ${xUpForm('wr_receipt', r.id, 'أرفق صورة الوصل')}
    ${isOps() ? `<form data-form="wrEdit" data-id="${r.id}" class="f" style="margin-top:8px"><label>الدرجة<input name="grade" value="${esc(r.grade ?? '')}"></label><label>وصف الصنف<input name="commodity_note" value="${esc(r.commodity_note ?? '')}"></label>
      <label>الكمية كغ${can('admin') ? '' : ' (تعديلها للمدير)'}<input name="qty_kg" type="number" min="1" value="${r.qty_kg}" ${can('admin') ? '' : 'readonly'}></label><label class="full">ملاحظة<input name="note" value="${esc(r.note ?? '')}"></label>
      <div class="full row"><button class="btn sm ghost">احفظ</button>${can('admin') && ['stored', 'listed'].includes(r.status) ? `<button type="button" class="btn sm danger" data-act="wrCancel" data-id="${r.id}">ألغِ الإيصال</button>` : ''}</div></form>` : ''}
    ${r.events?.length ? `<div class="small muted" style="margin-top:6px">${r.events.map((e) => `${dt(e.at)}: ${esc({ issue: 'إصدار', list: 'عرض للبيع', unlist: 'سحب من العرض', sale: 'بيع', withdraw: 'سحب الحبوب', pledge: 'رهن', repay: 'سداد التمويل', edit: 'تعديل', cancel: 'إلغاء' }[e.kind] || e.kind)}${e.amount ? ` ${money(e.amount, e.currency)}` : ''}${e.note ? `، ${esc(e.note)}` : ''}`).join('<br>')}</div>` : ''}</details>` : ''}</div>`; };
const CURS_F = ['USD', 'SYP'];
V.warehouse = async () => {
  const R = await api('GET', '/api/warehouse'), wh = S.me && isWh(), money$ = S.me && can('admin', 'accountant');
  const dcs = wh ? (await api('GET', '/api/feed/centers')).filter((c) => !c.owner_id) : [];
  const cOpts = dcs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join(''), comm = opts(R.commodities, 'wheat'), st = R.settings;
  const payPick = '<label>الأجرة<select name="pay"><option value="cash">نقدًا في المركز</option><option value="wallet">من محفظة صاحب الحساب</option></select></label>';
  return `<div><h1 class="title">إيصال المستودع</h1><p class="lead">خزّن قمحك أو شعيرك في مركز البيزار وخذ إيصالًا رقميًا بالكمية والدرجة. بِعه في المنصة حين يرتفع السعر دون أن تنقل حبة، أو خذ تمويلًا مقابله. وافحص عيّنتك في المختبر، وزِن حمولتك على الميزان المعتمد.</p></div>
  <form data-form="verifyDoc" class="card row"><label style="margin:0">تحقّق من شهادة أو وصل أو إيصال<input name="code" required placeholder="مثال: LAB-123456 أو WT-… أو WR-…" style="width:240px" dir="ltr"></label><button class="btn sm">تحقّق</button><div id="verifyOut" class="full small"></div></form>
  <h2>إيصالات معروضة للبيع</h2>${R.market.filter((r) => r.owner_id !== S.me?.id).length ? R.market.filter((r) => r.owner_id !== S.me?.id).map((r) => wrCard(r, R)).join('') : '<div class="card empty">لا إيصالات معروضة من غيرك الآن.</div>'}
  ${S.me ? `<h2>${wh ? 'كل الإيصالات' : 'إيصالاتي'}</h2>${R.mine.length ? R.mine.map((r) => wrCard(r, R)).join('') : '<div class="card empty">لا إيصالات. خزّن حبوبك في أقرب مركز وخذ إيصالك.</div>'}
  <h2>${wh ? 'شهادات المختبر ووصولات الميزان' : 'شهاداتي ووصولاتي'}</h2>
  ${R.docs.labs.length || R.docs.tickets.length ? `<div class="scroll"><table><tr><th>الرقم</th><th>النوع</th><th>الصاحب</th><th>النتيجة</th><th>التاريخ</th>${can('admin') ? '<th></th>' : ''}</tr>
    ${R.docs.labs.map((l) => `<tr${l.void ? ' style="opacity:.5"' : ''}><td class="num">${esc(l.code)}</td><td>فحص ${esc(l.commodity_label)}</td><td>${esc(l.customer_name)}</td><td class="small">${l.grade ? `<b>${esc(l.grade)}</b>، ` : ''}رطوبة ${pct(l.moisture)}، شوائب ${pct(l.impurities)}${l.broken != null ? `، كسر ${pct(l.broken)}` : ''}${l.hectoliter != null ? `، هكتوليتري ${nf.format(l.hectoliter / 100)}` : ''}${l.void ? ' <span class="tag bad">ملغى</span>' : ''}</td><td class="small">${dt(l.at)}</td>${can('admin') ? `<td>${l.void ? '' : `<button type="button" class="btn sm ghost" data-act="docVoid" data-id="lab/${l.id}">ألغِ</button>`}</td>` : ''}</tr>`).join('')}
    ${R.docs.tickets.map((t) => `<tr${t.void ? ' style="opacity:.5"' : ''}><td class="num">${esc(t.code)}</td><td>وصل وزن</td><td>${esc(t.customer_name)}${t.plate ? ` <bdi class="small">${esc(t.plate)}</bdi>` : ''}</td><td class="small">${esc(t.load || '')} الصافي ${kgT(t.net_kg)}${t.void ? ' <span class="tag bad">ملغى</span>' : ''}</td><td class="small">${dt(t.at)}</td>${can('admin') ? `<td>${t.void ? '' : `<button type="button" class="btn sm ghost" data-act="docVoid" data-id="scale/${t.id}">ألغِ</button>`}</td>` : ''}</tr>`).join('')}</table></div>` : '<div class="card empty">لا شيء بعد.</div>'}` : '<p><a href="#/login">سجّل الدخول</a> لترى إيصالاتك وتشتري.</p>'}
  ${wh ? `<h2>عمل المركز</h2>
  <details class="card"><summary><b>إصدار إيصال مستودع</b></summary><form data-form="wrIssue" class="f" style="margin-top:8px"><label>المركز<select name="center_id">${cOpts}</select></label><label>رقم حساب المالك<input name="owner_id" type="number" min="1" required></label>
    <label>الصنف<select name="commodity">${comm}</select></label><label>وصف الصنف<input name="commodity_note" maxlength="80" placeholder="قمح قاسي حوراني"></label><label>الكمية الصافية كغ (من وصل الميزان)<input name="qty_kg" type="number" min="1" required></label>
    <label>رقم شهادة المختبر (اختياري)<input name="lab_code" dir="ltr"></label><label>الدرجة (إن لم تُرفق شهادة)<input name="grade" maxlength="40"></label><label class="full">ملاحظة<input name="note" maxlength="300"></label><div class="full"><button class="btn sm">أصدر الإيصال</button></div></form></details>
  <details class="card"><summary><b>فحص عيّنة في المختبر</b></summary><form data-form="labAdd" class="f" style="margin-top:8px"><label>المركز<select name="center_id">${cOpts}</select></label><label>رقم حساب الزبون (اختياري)<input name="customer_id" type="number" min="1"></label><label>اسم الزبون<input name="customer_name" maxlength="80"></label>
    <label>الصنف<select name="commodity">${comm}</select></label><label>الرطوبة %<input name="moisture" type="number" step="0.01" min="0" max="100"></label><label>الشوائب %<input name="impurities" type="number" step="0.01" min="0" max="100"></label>
    <label>الحبوب المكسورة %<input name="broken" type="number" step="0.01" min="0" max="100"></label><label>الوزن الهكتوليتري كغ/هل<input name="hectoliter" type="number" step="0.01" min="0" max="200"></label><label>البروتين %<input name="protein" type="number" step="0.01" min="0" max="100"></label>
    <label>الدرجة<input name="grade" maxlength="40"></label><label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>${payPick}<label class="full">وصف العيّنة والنتيجة<input name="result_note" maxlength="300"></label><div class="full"><button class="btn sm">سجّل الفحص وأصدر الشهادة</button></div></form></details>
  <details class="card"><summary><b>وزن على الميزان العام</b></summary><form data-form="scaleAdd" class="f" style="margin-top:8px"><label>المركز<select name="center_id">${cOpts}</select></label><label>رقم حساب الزبون (اختياري)<input name="customer_id" type="number" min="1"></label><label>اسم صاحب الحمولة<input name="customer_name" maxlength="80"></label>
    <label>رقم المركبة<input name="plate" maxlength="20"></label><label>الحمولة<input name="load" maxlength="80" placeholder="شعير، تبن، مواشٍ…"></label><label>الوزن القائم كغ<input name="gross_kg" type="number" min="1" required></label><label>وزن الفارغ كغ<input name="tare_kg" type="number" min="0" required></label>
    <label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>${payPick}<div class="full"><button class="btn sm">أصدر وصل الوزن</button></div></form></details>` : ''}
  ${money$ ? `<h2>الأجور والتمويل</h2><form data-form="wrSettings" class="card f"><p class="full small muted">كل خانة فارغة تعني: لا أجرة، أو الخدمة غير مفعّلة (التمويل). لا أرقام افتراضية.</p>
    ${[['wr_fee_ton_month', 'أجرة تخزين الطن في الشهر'], ['lab_fee', 'أجرة فحص العيّنة'], ['scale_fee', 'أجرة الوزنة']].map(([k, l]) => CURS_F.map((c) => `<label>${l} (${c === 'USD' ? 'دولار' : 'ليرة'})<input name="${k}_${c}" type="number" min="0" step="0.01" value="${st[`${k}_${c}`] == null ? '' : st[`${k}_${c}`] / 100}"></label>`).join('')).join('')}
    <label>نسبة المنصة من بيع الإيصال %<input name="wr_trade_bps" type="number" min="0" max="90" step="0.01" value="${st.wr_trade_bps == null ? '' : st.wr_trade_bps / 100}"></label>
    <label>أقصى تمويل % من قيمة الإيصال (فارغ: التمويل متوقف)<input name="wr_pledge_max_bps" type="number" min="0" max="90" step="0.01" value="${st.wr_pledge_max_bps == null ? '' : st.wr_pledge_max_bps / 100}"></label>
    <div class="full"><button class="btn sm">احفظ</button></div></form>
    ${R.pledges.length ? R.pledges.map((p) => `<div class="card"><div class="row between"><b>تمويل رقم ${p.id}: ${esc(p.owner)}</b><span class="tag">${{ requested: 'مطلوب', active: 'قائم', rejected: 'مرفوض', repaid: 'مسدَّد' }[p.status]}</span></div>
      <div class="small">الإيصال ${esc(p.code)}، ${kgT(p.qty_kg)}، المطلوب ${money(p.amount, p.currency)}${p.note ? `، ${esc(p.note)}` : ''}</div>
      ${p.status === 'requested' ? `<form data-form="wrDecide" data-id="${p.id}" class="row" style="margin-top:6px"><input name="amount" type="number" min="0.01" step="0.01" value="${p.amount / 100}" style="width:130px"><input name="note" placeholder="ملاحظة" style="flex:1"><button class="btn sm">وافق واصرف</button><button type="button" class="btn sm danger" data-act="wrReject" data-id="${p.id}">ارفض</button></form>
        <p class="small muted">يُصرف من إيرادات المنصة. حدد المبلغ بحسب قيمة الإيصال اليوم ونسبة التمويل القصوى ${st.wr_pledge_max_bps ? `${st.wr_pledge_max_bps / 100}%` : ''}.</p>` : ''}
      ${p.status === 'active' ? `<button type="button" class="btn sm ghost" data-act="wrRepay" data-id="${p.id}">سجّل السداد من محفظة صاحبه</button>` : ''}</div>`).join('') : ''}` : ''}`;
};

// ───────── ٣) دفتر المربّي ─────────
V.herd = async () => {
  if (!S.me) return needLogin('سجّل الدخول لتفتح دفتر قطيعك');
  const uq = isStaff() && S.herdUser ? `?user=${S.herdUser}` : '', h = await api('GET', `/api/herd${uq}`), mine = h.owner.id === S.me.id;
  const stats = isStaff() && !uq ? await api('GET', '/api/herd/stats') : null, sm = h.summary;
  const aOpts = `<option value="">القطيع كله أو مجموعة</option>${h.animals.filter((a) => a.status === 'alive').map((a) => `<option value="${a.id}">${esc(a.tag)}${a.name ? ` ${esc(a.name)}` : ''}، ${h.species_map[a.species]}</option>`).join('')}`;
  return `<div><h1>دفتر المربّي</h1><p class="lead">${mine ? 'سجّل ما يحدث في قطيعك: الولادات واللقاحات والأوزان والعلف والعلاج والنفوق. يصلك تذكير قبل كل موعد لقاح أو جرعة. الدفتر مجاني، وبياناتك لا يراها إلا أنت وإدارة البيزار.' : `دفتر ${esc(h.owner.name)} (للاطلاع)`}</p></div>
  ${uq ? '<button type="button" class="btn sm ghost" data-act="herdUser" data-id="">عُد إلى الإجماليات</button>' : ''}
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">${[['رأس حي', sm.alive], ['ولادة هذا العام', sm.births], ['نفوق هذا العام', sm.deaths], ['بيع هذا العام', sm.sales], ['علف هذا العام كغ', sm.feed_kg]].map(([l, v]) => `<div class="card kpi"><span class="muted small">${l}</span><b class="big num">${nf.format(v)}</b></div>`).join('')}</div>
  ${Object.keys(sm.by_species).length ? `<p class="small">${Object.entries(sm.by_species).map(([k, n]) => `${h.species_map[k]} <b class="num">${n}</b>`).join('، ')}${sm.costs.length ? `. المصاريف المسجلة هذا العام: ${sm.costs.map((c) => money(c.total, c.currency)).join(' و')}` : ''}</p>` : ''}
  ${h.upcoming.length ? `<div class="card"><h2 style="margin-bottom:6px">المواعيد القادمة</h2>${h.upcoming.map((e) => `<div class="tk"><span>${esc(h.events_map[e.kind])}${e.product ? `: ${esc(e.product)}` : ''}، ${e.tag ? `الرأس ${esc(e.tag)}` : e.head_count ? `${e.head_count} رأسًا` : 'القطيع'}</span><b>${dOnly(e.next_due)}</b></div>`).join('')}</div>` : ''}
  ${mine ? `<details class="card" open><summary><b>سجّل حدثًا</b></summary><form data-form="herdEvent" class="f" style="margin-top:8px">
    <label>الحدث<select name="kind">${opts(h.events_map, 'vaccine')}</select></label><label>الرأس<select name="animal_id">${aOpts}</select></label><label>عدد الرؤوس (للحدث الجماعي)<input name="head_count" type="number" min="1"></label>
    <label>التاريخ<input name="at" type="date" value="${dateIn(Date.now())}"></label><label>اللقاح أو الدواء أو العلف<input name="product" maxlength="80"></label><label>الجرعة<input name="dose" maxlength="40"></label>
    <label>الوزن كغ (للوزن)<input name="weight_kg" type="number" step="0.1" min="0"></label><label>كمية العلف كغ<input name="qty_kg" type="number" min="0"></label>
    <label>التكلفة<input name="cost" type="number" step="0.01" min="0"></label><label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>
    <label>الموعد التالي (يصلك تذكير)<input name="next_due" type="date"></label><label>نهاية فترة السحب<input name="withdrawal_until" type="date"></label>
    <label>رقم المولود (للولادة)<input name="newborn_tag" maxlength="30"></label><label>جنس المولود<select name="newborn_sex"><option value="">—</option><option value="male">ذكر</option><option value="female">أنثى</option></select></label>
    <label class="full">ملاحظة<input name="note" maxlength="300"></label><div class="full"><button class="btn sm">سجّل</button></div></form></details>
  <details class="card"><summary><b>أضف رأسًا</b></summary><form data-form="herdAnimal" class="f" style="margin-top:8px">
    <label>رقم الأذن أو العلامة<input name="tag" required maxlength="30"></label><label>اسم (اختياري)<input name="name" maxlength="40"></label><label>النوع<select name="species">${opts(h.species_map, 'sheep')}</select></label>
    <label>الجنس<select name="sex"><option value="">—</option><option value="female">أنثى</option><option value="male">ذكر</option></select></label><label>السلالة<input name="breed" maxlength="40"></label><label>تاريخ الولادة<input name="birth_date" type="date"></label>
    <label>رقم الأم<input name="dam_tag" maxlength="30"></label><label>رقم الأب<input name="sire_tag" maxlength="30"></label><label>المصدر<select name="origin"><option value="born">مولود عندي</option><option value="bought">مشترى</option></select></label>
    <div class="full"><button class="btn sm">أضف</button></div></form></details>` : ''}
  <h2>القطيع (${h.animals.length})</h2>${h.animals.length ? `<div class="scroll"><table><tr><th>الرقم</th><th>النوع</th><th>الجنس</th><th>العمر</th><th>آخر وزن</th><th>الحالة</th><th></th></tr>${h.animals.map((a) => `<tr${a.status !== 'alive' ? ' style="opacity:.55"' : ''}><td><b>${esc(a.tag)}</b>${a.name ? ` <span class="small">${esc(a.name)}</span>` : ''}${a.dam_tag ? `<div class="small muted">الأم ${esc(a.dam_tag)}</div>` : ''}</td><td>${h.species_map[a.species]}${a.breed ? `، ${esc(a.breed)}` : ''}</td><td>${a.sex === 'male' ? 'ذكر' : a.sex === 'female' ? 'أنثى' : '—'}</td><td class="small">${a.birth_date ? ageOf(Math.max(0, Math.round((Date.now() - a.birth_date) / (30 * 86_400_000)))) : '—'}</td><td class="small">${a.last_weight ? `<span class="num">${a.last_weight.weight_g / 1000}</span> كغ، ${dOnly(a.last_weight.at)}` : '—'}</td><td>${{ alive: 'حي', sold: 'بيع', dead: 'نفق' }[a.status]}${a.withdrawal ? `<div class="tag warn small">سحب حتى ${dOnly(a.withdrawal)}</div>` : ''}</td><td>${mine || can('admin') ? `<button type="button" class="btn sm ghost" data-act="herdAnimalDel" data-id="${a.id}">احذف</button>` : ''}</td></tr>`).join('')}</table></div>` : '<div class="card empty">لا رؤوس بعد. أضف رؤوسك، أو سجّل أحداثًا جماعية بعدد الرؤوس.</div>'}
  <h2>السجل</h2>${h.events.length ? h.events.map((e) => `<div class="card" style="padding:10px 14px"><div class="row between"><b>${esc(h.events_map[e.kind])}${e.product ? `: ${esc(e.product)}` : ''}</b><span class="small muted">${dOnly(e.at)}</span></div>
    <div class="small">${e.tag ? `الرأس ${esc(e.tag)}` : e.head_count ? `${e.head_count} رأسًا` : 'القطيع'}${e.weight_g ? `، الوزن <span class="num">${e.weight_g / 1000}</span> كغ` : ''}${e.dose ? `، الجرعة ${esc(e.dose)}` : ''}${e.qty_kg ? `، <span class="num">${nf.format(e.qty_kg)}</span> كغ` : ''}${e.cost != null ? `، ${money(e.cost, e.currency)}` : ''}${e.next_due ? `، الموعد التالي ${dOnly(e.next_due)}` : ''}${e.withdrawal_until ? `، سحب حتى ${dOnly(e.withdrawal_until)}` : ''}${e.note ? `<br>${esc(e.note)}` : ''}</div>
    ${xGallery(e.files, true)}${mine ? `<div class="row">${xUpForm('herd_event', e.id, 'أرفق صورة')}<button type="button" class="btn sm ghost" data-act="herdEventDel" data-id="${e.id}">احذف الحدث</button></div>` : can('admin') ? `<button type="button" class="btn sm ghost" data-act="herdEventDel" data-id="${e.id}">احذف الحدث</button>` : ''}</div>`).join('') : '<div class="card empty">لا أحداث بعد.</div>'}
  ${stats ? `<h2>دفاتر المربّين (للإدارة)</h2><p class="small muted">تُستخدم لمراجعة طلبات العلف بالأجل ولمشروع الهوية الرقمية للأغنام. ${stats.by_species.map((x) => `${h.species_map[x.species] || x.species} <b class="num">${x.n}</b>`).join('، ')}</p>
    ${stats.books.length ? `<div class="scroll"><table><tr><th>المربّي</th><th>المحافظة</th><th>رؤوس حية</th><th>آخر تسجيل</th><th></th></tr>${stats.books.map((b) => `<tr><td>${esc(b.name)}</td><td>${esc(b.governorate || '—')}</td><td class="num">${b.alive}</td><td class="small">${b.last_at ? dOnly(b.last_at) : '—'}</td><td><button type="button" class="btn sm ghost" data-act="herdUser" data-id="${b.id}">افتح الدفتر</button></td></tr>`).join('')}</table></div>` : '<div class="card empty">لا دفاتر بعد.</div>'}` : ''}`;
};

// ───────── ٤) المعدات، ٥) العمالة، ٦) البيطري ─────────
const SV_ST = { requested: 'warn', accepted: 'info', paid: 'info', done: 'warn', completed: 'ok', rejected: 'bad', cancelled: 'bad', disputed: 'bad', resolved: '' };
const LIC = {};
const svListForm = (R, kind, l = {}) => `<form data-form="svListing" data-id="${l.id ?? ''}" data-kind="${kind}" class="f" style="margin-top:8px">
  <label>التصنيف<select name="subtype">${opts(R.subtypes[kind], l.subtype)}</select></label><label>العنوان<input name="title" required maxlength="80" value="${esc(l.title ?? '')}" placeholder="${kind === 'equipment' ? 'حصادة جون دير مع سائق' : kind === 'labor' ? 'فريق قطاف زيتون من 6 عمال' : kind === 'agri' ? 'م. فلان، زيارة ميدانية وتوصية تسميد' : 'د. فلان، زيارة ومعاينة'}"></label>
  <label>${LIC[kind] ? 'محافظة عملك (تصلك طلباتها فقط)' : 'المحافظة'}<select name="governorate" required>${govOpts(R.governorates, l.governorate)}</select></label><label>${LIC[kind] ? 'المناطق والقرى التي تغطيها' : 'القرية أو المنطقة'}<input name="village" maxlength="80" value="${esc(l.village ?? '')}"></label>
  <label>السعر<input name="rate" type="number" min="0.01" step="0.01" required value="${l.rate ? l.rate / 100 : ''}"></label><label>عن كل<select name="rate_unit">${opts(R.units, l.rate_unit ?? (LIC[kind] ? 'visit' : 'day'))}</select></label>
  <label>العملة<select name="currency">${['USD', 'SYP'].map((c) => `<option ${c === l.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>جوال التواصل (يظهر بعد القبول)<input name="phone" maxlength="30" dir="ltr" value="${esc(l.phone ?? '')}"></label>
  ${kind === 'equipment' ? `<label class="row" style="margin:0;gap:6px"><input type="checkbox" name="with_operator" ${l.with_operator ? 'checked' : ''} style="width:20px;height:20px"> مع سائق أو مشغّل</label>` : ''}
  ${LIC[kind] ? `<label>${LIC[kind]}<input name="license_no" required maxlength="40" value="${esc(l.license_no ?? '')}"></label>` : ''}
  ${l.id ? `<label class="row" style="margin:0;gap:6px"><input type="checkbox" name="active" ${l.active ? 'checked' : ''} style="width:20px;height:20px"> متاحة للحجز</label>` : ''}
  <label class="full">وصف<input name="description" maxlength="600" value="${esc(l.description ?? '')}" placeholder="الطراز، القدرة، الخبرة، ما يشمله السعر"></label>
  <div class="full row"><button class="btn sm">${l.id ? 'احفظ' : 'اعرض خدمتك'}</button>${l.id && (l.owner_id === S.me?.id || can('admin')) ? `<button type="button" class="btn sm danger" data-act="svDel" data-id="${l.id}">احذف</button>` : ''}</div>
  ${LIC[kind] && !l.id ? `<p class="full small muted">تظهر خدمتك بعد أن تتحقق الإدارة من ${kind === 'vet' ? 'ترخيصك' : 'عضويتك في النقابة'}. تصلك طلبات محافظتك فقط${kind === 'vet' ? '، وتعلن حملات التلقيح فيها' : ''}. إن كنت تعمل في أكثر من محافظة فسجّل خدمة لكل محافظة.</p>` : ''}</form>`;
const svCard = (l, R) => { const mine = l.owner_id === S.me?.id;
  return `<div class="card"><div class="row between"><b>${esc(l.title)}</b><span class="row">${l.approved ? '' : `<span class="tag warn">بانتظار اعتماد ${l.kind === 'agri' ? 'العضوية' : 'الترخيص'}</span>`}${l.active ? '' : '<span class="tag">موقوفة</span>'}<span class="tag">${esc(l.subtype_label)}</span></span></div>
  <div class="small">${esc(l.owner)}، ${esc([l.village, l.governorate].filter(Boolean).join('، '))}${l.with_operator ? '، مع سائق' : ''}${l.license_no && (mine || isOps()) ? `، ${l.kind === 'agri' ? 'عضوية' : 'ترخيص'} ${esc(l.license_no)}` : LIC[l.kind] && l.approved ? `، <span class="tag ok">${l.kind === 'agri' ? 'عضو النقابة' : 'مرخّص'}</span>` : ''}</div>
  ${l.description ? `<p class="small muted" style="margin:4px 0">${esc(l.description)}</p>` : ''}
  <div class="tk"><span>السعر عن ${esc(l.unit_label)}</span><b class="big">${money(l.rate, l.currency)}</b></div>
  <div class="small muted">${l.rating ? `التقييم <b>${l.rating}</b> من 5 (${l.ratings})، ` : ''}${l.completed} عمل مكتمل</div>
  ${S.me && !mine && l.active && l.approved ? `<details style="margin-top:6px"><summary><b>احجز</b></summary><form data-form="svBook" data-id="${l.id}" class="f" style="margin-top:6px"><label>من تاريخ<input name="start" type="date" required value="${dateIn(Date.now() + 86_400_000)}"></label><label>العدد (${esc(l.unit_label)})<input name="units" type="number" min="1" value="1" required></label><label class="full">المكان<input name="place" maxlength="120" placeholder="القرية والأرض أو الحظيرة"></label><label class="full">ملاحظة<input name="note" maxlength="300"></label><p class="full small muted">يقبل صاحب الخدمة أولًا، ثم تدفع ويُحجز المبلغ لدى البيزار حتى تؤكد إنجاز العمل.</p><div class="full"><button class="btn sm">أرسل الطلب</button></div></form></details>` : ''}
  ${isOps() && !mine ? `<div class="row" style="margin-top:6px">${l.approved ? `<button type="button" class="btn sm ghost" data-act="svApprove" data-id="${l.id}" data-ok="0">أوقفها</button>` : `<button type="button" class="btn sm" data-act="svApprove" data-id="${l.id}" data-ok="1">اعتمد${l.kind === 'vet' ? ' الترخيص' : l.kind === 'agri' ? ' العضوية' : ''}</button>`}${can('admin') ? `<button type="button" class="btn sm danger" data-act="svDel" data-id="${l.id}">احذف</button>` : ''}</div>` : ''}
  ${mine || isOps() ? `<details style="margin-top:6px"><summary class="small">عدّل</summary>${svListForm(R, l.kind, l)}</details>` : ''}</div>`; };
const svBookingCard = (b) => `<div class="card"><div class="row between"><b>حجز ${b.id}: ${esc(b.listing.title)}</b><span class="tag ${SV_ST[b.status]}">${esc(b.status_label)}</span></div>
  <div class="small">${b.mine_as === 'provider' ? `الزبون ${esc(b.client)}` : `صاحب الخدمة ${esc(b.provider)}`}${b.mine_as === 'staff' ? `، الزبون ${esc(b.client)}` : ''}، ${b.units} × ${esc(b.listing.unit_label)} من ${dOnly(b.start_date)}${b.place ? `، ${esc(b.place)}` : ''}</div>
  ${b.provider_phone && b.mine_as !== 'provider' ? `<div class="small">جوال صاحب الخدمة: <bdi dir="ltr">${esc(b.provider_phone)}</bdi></div>` : ''}${b.note ? `<div class="small muted">${esc(b.note)}</div>` : ''}
  <div class="tk"><span>الإجمالي</span><b>${money(b.total, b.currency)}</b></div>${b.fee ? `<div class="small muted">نسبة المنصة ${money(b.fee, b.currency)}</div>` : ''}${b.refund ? `<div class="small muted">رُدّ للزبون ${money(b.refund, b.currency)}</div>` : ''}${b.reason ? `<div class="small muted">${esc(b.reason)}</div>` : ''}
  ${b.stars ? `<div class="small">التقييم ${'★'.repeat(b.stars)}${b.review ? `، ${esc(b.review)}` : ''}</div>` : ''}
  <div class="row" style="margin-top:6px">
  ${b.mine_as === 'provider' && b.status === 'requested' ? `<button type="button" class="btn sm" data-act="svResp" data-id="${b.id}/accept">اقبل</button><button type="button" class="btn sm ghost" data-act="svResp" data-id="${b.id}/reject">اعتذر</button>` : ''}
  ${b.mine_as === 'client' && b.status === 'accepted' ? `<button type="button" class="btn sm" data-act="svPay" data-id="${b.id}">ادفع الحجز</button>` : ''}
  ${b.mine_as === 'provider' && b.status === 'paid' ? `<button type="button" class="btn sm" data-act="svDone" data-id="${b.id}">أنجزت العمل</button>` : ''}
  ${b.mine_as === 'client' && b.status === 'done' ? `<button type="button" class="btn sm" data-act="svConfirm" data-id="${b.id}">أكّد الإنجاز وقيّم</button>` : ''}
  ${b.mine_as !== 'staff' && ['requested', 'accepted', 'paid'].includes(b.status) ? `<button type="button" class="btn sm ghost" data-act="svCancel" data-id="${b.id}">ألغِ</button>` : ''}
  ${b.mine_as !== 'staff' && ['paid', 'done'].includes(b.status) ? `<button type="button" class="btn sm ghost" data-act="svDispute" data-id="${b.id}">اعترض</button>` : ''}
  ${can('admin') && b.status === 'disputed' ? `<button type="button" class="btn sm danger" data-act="svResolve" data-id="${b.id}" data-total="${b.total}">احسم الاعتراض</button>` : ''}</div></div>`;
V.services = async () => {
  const k = S.svKind || 'equipment', R = await api('GET', `/api/services?kind=${k}${S.svGov ? `&gov=${encodeURIComponent(S.svGov)}` : ''}`);
  const intro = { equipment: 'جرارات وحصادات ومكابس تبن وغيرها بالحجز اليومي في الموسم. أصحاب المعدات يعرضونها بسعرهم.', labor: 'رعاة وحصّادون وجزّازو صوف وعمال قطاف زيتون، بالأجرة اليومية والتقييم.',  }[k];
  return `<div><h1 class="title">الخدمات الزراعية</h1><p class="lead">${intro} المال يُحجز لدى البيزار حتى تؤكد إنجاز العمل.</p></div>
  <div class="row tabs">${Object.entries(R.kinds).map(([x, t]) => `<button type="button" class="chip ${x === k ? 'on' : ''}" data-act="svKind" data-id="${x}">${t}</button>`).join('')}
    <select data-change="svGov" style="width:auto" aria-label="المحافظة"><option value="">كل المحافظات</option>${R.governorates.map((g) => `<option ${g === S.svGov ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
  ${S.me ? `<details class="card" ${S.svReqOpen ? 'open' : ''}><summary><b>${{ equipment: 'اطلب حصادة أو جرارًا أو أي معدّة', labor: 'اطلب عمالًا' }[k]}</b></summary>${svReqForm(R, k)}</details>` : ''}
  ${R.requests.filter((r) => r.kind === k).length ? `<h2>الطلبات${R.requests.some((r) => !r.mine && r.status === 'open' && r.kind === k) ? ' (أرسل عرض سعرك)' : ''}</h2>${R.requests.filter((r) => r.kind === k).map(svReqCard).join('')}` : ''}
  <h2>العروض المتاحة</h2>
  ${R.listings.length ? R.listings.map((l) => svCard(l, R)).join('') : '<div class="card empty">لا عروض هنا بعد.</div>'}
  ${S.me ? `<details class="card"><summary><b>اعرض خدمتك في ${R.kinds[k]}</b></summary>${svListForm(R, k)}</details>
  <h2>حجوزاتي${isOps() ? ' وكل الحجوزات' : ''}</h2>${R.bookings.length ? R.bookings.map(svBookingCard).join('') : '<div class="card empty">لا حجوزات.</div>'}` : '<p><a href="#/login">سجّل الدخول</a> لتحجز أو تعرض خدمتك.</p>'}
  ${can('admin', 'accountant') ? `<form data-form="svFees" class="card f"><b class="full">نسبة المنصة من كل حجز مكتمل (فارغ = صفر)</b>${Object.entries(R.kinds).map(([x, t]) => `<label>${t} %<input name="${x}" type="number" min="0" max="30" step="0.01" value="${R.fees[x] ? R.fees[x] / 100 : ''}"></label>`).join('')}<div class="full"><button class="btn sm">احفظ</button></div></form>` : ''}`;
};

// ───────── ٦) حملات التلقيح و٨) الشراء الجماعي ─────────
const GD_ST = { open: 'info', confirmed: 'ok', failed: 'bad', delivered: 'ok', cancelled: 'bad' };
const gdForm = (R, g = {}) => `<form data-form="gdSave" data-id="${g.id ?? ''}" class="f" style="margin-top:8px">
  ${g.id ? '' : `<label>النوع<select name="kind">${opts(R.kinds, 'feed')}</select></label>`}
  <label class="full">العنوان والمواصفة<input name="title" required maxlength="100" value="${esc(g.title ?? '')}" placeholder="نخالة قمح، كيس 40 كغ، شاملًا النقل إلى القرية"></label>
  <label>المحافظة<select name="governorate" required>${govOpts(R.governorates, g.governorate)}</select></label><label>القرية<input name="village" maxlength="80" value="${esc(g.village ?? '')}"></label>
  <label>الوحدة<input name="unit" required maxlength="20" value="${esc(g.unit ?? '')}" placeholder="كيس، رأس، طن"></label><label>سعر الوحدة شاملًا النقل<input name="unit_price" type="number" min="0.01" step="0.01" required value="${g.unit_price ? g.unit_price / 100 : ''}"></label>
  <label>العملة<select name="currency">${['USD', 'SYP'].map((c) => `<option ${c === g.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
  <label>الحد الأدنى (حمولة الشاحنة)<input name="min_units" type="number" min="1" required value="${g.min_units ?? ''}"></label><label>الحد الأقصى (اختياري)<input name="max_units" type="number" min="1" value="${g.max_units ?? ''}"></label>
  <label>آخر موعد للانضمام<input name="deadline" type="date" required value="${dateIn(g.deadline)}"></label><label>موعد التسليم<input name="delivery_date" type="date" value="${dateIn(g.delivery_date)}"></label>
  <label class="full">تفاصيل<input name="description" maxlength="600" value="${esc(g.description ?? '')}" placeholder="المصدر، مكان التسليم، ما يشمله السعر"></label>
  <div class="full"><button class="btn sm">${g.id ? 'احفظ' : 'أعلن'}</button></div></form>`;
const gdCard = (g, R) => `<div class="card"><div class="row between"><b>${esc(g.title)}</b><span class="row"><span class="tag">${esc(g.kind_label)}</span><span class="tag ${GD_ST[g.status]}">${esc(g.status_label)}</span></span></div>
  <div class="small">${esc([g.village, g.governorate].filter(Boolean).join('، '))}، ينظّمها ${esc(g.organizer)}${g.delivery_date ? `، التسليم ${dOnly(g.delivery_date)}` : ''}</div>${g.description ? `<p class="small muted" style="margin:4px 0">${esc(g.description)}</p>` : ''}
  <div class="tk"><span>سعر ${esc(g.unit)}</span><b class="big">${money(g.unit_price, g.currency)}</b></div>
  <div class="tk"><span>انضم حتى الآن</span><b><span class="num">${g.joined}</span> من <span class="num">${g.min_units}</span> ${esc(g.unit)} مطلوبة${g.max_units ? `، والأقصى ${g.max_units}` : ''}</b></div>
  <div style="height:8px;border-radius:6px;background:var(--line);overflow:hidden"><div style="height:100%;width:${Math.min(100, Math.round((g.joined / g.min_units) * 100))}%;background:var(--green,#235641)"></div></div>
  ${g.status === 'open' ? `<p class="small muted">آخر موعد ${dOnly(g.deadline)}. إن لم يكتمل العدد يُرد المال لكل مشارك.</p>` : ''}${g.note ? `<p class="small">${esc(g.note)}</p>` : ''}
  ${g.mine.length ? `<div class="small">مشاركتك: ${g.mine.map((j) => `${j.units} ${esc(g.unit)} (${money(j.amount, g.currency)})${j.status === 'refunded' ? ' <span class="tag">رُدّت</span>' : ''}${j.status === 'held' && g.status === 'open' ? ` <button type="button" class="btn sm ghost" data-act="gdLeave" data-id="${j.id}">انسحب</button>` : ''}`).join('، ')}</div>` : ''}
  ${S.me && g.status === 'open' ? `<form data-form="gdJoin" data-id="${g.id}" class="row" style="margin-top:6px"><input name="units" type="number" min="1" required placeholder="العدد" style="width:110px"><span class="small">${esc(g.unit)}</span><button class="btn sm">انضم وادفع حصتك</button></form>` : ''}
  ${g.can_manage ? `<details style="margin-top:8px"><summary class="small"><b>إدارة الصفقة</b></summary>
    ${g.participants?.length ? `<div class="scroll"><table><tr><th>المشارك</th><th>الجوال</th><th>العدد</th></tr>${g.participants.map((p) => `<tr><td>${esc(p.name)}</td><td><bdi dir="ltr">${esc(p.phone || '—')}</bdi></td><td class="num">${p.units}</td></tr>`).join('')}</table></div>` : '<p class="small muted">لا مشاركين بعد.</p>'}
    ${g.status === 'open' ? gdForm(R, g) : ''}
    <div class="row" style="margin-top:6px">${g.status === 'confirmed' ? `<button type="button" class="btn sm" data-act="gdDeliver" data-id="${g.id}">سجّل التسليم</button>` : ''}${['open', 'confirmed'].includes(g.status) ? `<button type="button" class="btn sm danger" data-act="gdCancel" data-id="${g.id}">ألغِ ورُدّ المال</button>` : ''}${can('admin') && ['failed', 'delivered', 'cancelled'].includes(g.status) ? `<button type="button" class="btn sm danger" data-act="gdDel" data-id="${g.id}">احذف</button>` : ''}</div></details>` : ''}</div>`;
V.group = async () => {
  const R = await api('GET', `/api/group${S.gdGov ? `?gov=${encodeURIComponent(S.gdGov)}` : ''}`);
  return `<div><h1 class="title">الشراء الجماعي وحملات التلقيح</h1><p class="lead">أهل القرية يجمعون طلباتهم في شاحنة كاملة بسعر الجملة شاملًا النقل، أو ينضمون إلى حملة تلقيح جماعية بسعر أقل للرأس. تدفع حصتك فتُحجز لدى البيزار؛ إن اكتمل العدد في الموعد ثبتت الصفقة، وإلا يُرد مالك كاملًا.</p></div>
  <div class="row"><select data-change="gdGov" style="width:auto" aria-label="المحافظة"><option value="">كل المحافظات</option>${R.governorates.map((g) => `<option ${g === S.gdGov ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
  ${R.deals.length ? R.deals.map((g) => gdCard(g, R)).join('') : '<div class="card empty">لا صفقات مفتوحة في هذه المنطقة الآن.</div>'}
  ${R.can_organize ? `<details class="card"><summary><b>أعلن شراءً جماعيًا أو حملة تلقيح</b></summary>${gdForm(R)}</details>` : ''}`;
};

// ───────── ٧) المنتجات الجانبية ─────────
const BP = { wool: 'صوف', milk: 'حليب', cheese: 'جبن ولبنة بلدية', manure: 'سماد عضوي (روث)', hides: 'جلود', other: 'أخرى' };
V.byproducts = async () => {
  const [list, dcs] = await Promise.all([api('GET', '/api/byproducts'), S.me ? api('GET', '/api/feed/centers').then((c) => c.filter((x) => !x.owner_id)) : []]);
  const fee = S.me ? (await api('GET', '/api/market/commission')).bps : null;
  return `<div><h1 class="title">سوق المنتجات الجانبية</h1><p class="lead">الصوف والحليب والجبن البلدي والسماد العضوي والجلود: منتجات تُرمى اليوم أو تُباع بلا سعر واضح. اعرضها بسعرك للكيلو أو اللتر، ويشتري منها من يحتاجها.</p></div>
  ${list.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${list.map((a) => `<a class="card" href="#/auctions/${a.id}"><div class="row between"><b>${esc(a.title)}</b><span class="tag">${BP[a.bp_kind] || 'أخرى'}</span></div>
    <div class="small muted">${esc(a.location || '')}، ${esc(a.seller_name)}</div><div class="tk"><span>السعر لكل ${esc(a.unit)}</span><b class="big">${money(a.start_price, a.currency)}</b></div><div class="small">المتاح ${qty(a.remaining_milli, a.unit)}</div>${a.status !== 'open' ? `<span class="tag">${A_ST[a.status] || ''}</span>` : ''}</a>`).join('')}</div>` : '<div class="card empty">لا عروض بعد. كن أول من يعرض.</div>'}
  ${S.me ? `<details class="card"><summary><b>اعرض منتجك</b></summary><form data-form="bpNew" class="f" style="margin-top:8px">
    <label>المنتج<select name="bp_kind">${opts(BP, 'wool')}</select></label><label>العنوان<input name="title" required maxlength="80" placeholder="صوف عواس مجزوز هذا الموسم"></label>
    <label>الكمية<input name="quantity" type="number" min="1" step="1" required></label><label>الوحدة<select name="unit"><option>كغ</option><option>لتر</option><option>طن</option><option>قطعة</option><option>نقلة</option></select></label>
    <label>السعر لكل وحدة<input name="start_price" type="number" min="0.01" step="0.01" required></label><label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>
    <label>مدة العرض<select name="hours"><option value="72">٣ أيام</option><option value="168" selected>أسبوع</option><option value="336">أسبوعان</option></select></label>
    <label>مركز التسليم<select name="center_id">${dcs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>مكان البضاعة للمعاينة<input name="location" required></label><label>موعد المعاينة<input name="inspection_at" required placeholder="يوميًا صباحًا"></label>
    <p class="full small muted">${feeNote(fee)} يراجع مسؤول التشغيل العرض ثم يُنشر.</p><div class="full"><button class="btn">أرسل للاعتماد</button></div></form></details>` : '<p><a href="#/login">سجّل الدخول</a> لتعرض منتجك.</p>'}`;
};
// ───────── ١١) المزاد المباشر من سوق الغنم ─────────
const liveFrame = (a) => (a.live_embed ? `<div style="position:relative;padding-top:56.25%;border-radius:12px;overflow:hidden;background:#000"><iframe src="${esc(a.live_embed)}" title="بث مباشر من السوق" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen style="position:absolute;inset:0;width:100%;height:100%;border:0"></iframe></div>` : a.live_url ? `<a class="btn sm" href="${esc(a.live_url)}" target="_blank" rel="noopener">افتح البث المباشر</a>` : '');
V.live = async () => {
  const [list, g] = await Promise.all([api('GET', '/api/live'), api('GET', '/api/live/general')]), ops = S.me && isOps(), me = LV.on && LV.id === 0;
  if (ops && g.live) S.openLive = (await api('GET', '/api/auctions')).filter((a) => a.status === 'open' && a.category === 'livestock');
  const gFrame = g.embed ? `<div style="position:relative;padding-top:56.25%;border-radius:12px;overflow:hidden;background:#000"><iframe src="${esc(g.embed)}" title="بث مباشر من السوق" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen style="position:absolute;inset:0;width:100%;height:100%;border:0"></iframe></div>` : g.url ? `<a class="btn" href="${esc(g.url)}" target="_blank" rel="noopener">شاهد البث على فيسبوك</a>` : g.page_url ? `<a class="btn" href="${esc(g.page_url)}" target="_blank" rel="noopener">شاهد البث على صفحتنا في فيسبوك</a>` : '';
  return `<div><h1 class="title"><span class="livedot ${g.live ? 'on' : ''}"></span> بث مباشر</h1><p class="lead">بث فيديو من سوق الغنم ومراكز البيزار، على التطبيق وعلى صفحتنا في فيسبوك. شاهد المواشي وزايد عليها من التطبيق لو لم تستطع الحضور، والمال محجوز لدى البيزار حتى الاستلام.</p></div>
  ${g.live ? `<div class="split"><div class="grid"><div class="card"><div class="row between"><b>${esc(g.title || 'بث مباشر من السوق')}</b><span class="tag bad">● مباشر الآن</span></div><div style="margin-top:8px">${gFrame || '<p class="small muted">يبدأ عرض البث هنا خلال لحظات.</p>'}</div></div></div>
    <div class="side">${g.lot ? `<div class="ticket"><h3>المعروض الآن على الشاشة</h3><b><a href="#/auctions/${g.lot.id}">${esc(g.lot.title)}</a></b><div class="small">${qty(g.lot.quantity_milli, g.lot.unit)}، ينتهي ${countdown(g.lot.ends_at)}</div><div class="tk"><span>أعلى عرض</span><b class="big">${g.lot.top_amount ? money(g.lot.top_amount, g.lot.currency) : 'لا عروض بعد'}</b></div>${bidForm(g.lot)}</div>` : ''}${chatPanel(0)}</div></div>`
    : !ops ? '<div class="card empty">لا بث الآن. تابع صفحتنا، ويصلك البث هنا حين يبدأ.</div>' : ''}
  ${ops ? `<div class="card"><h2 style="margin-bottom:6px">${me ? 'أنت تبث الآن' : 'ابدأ بثًا مباشرًا'}</h2>
    <video id="lvPrev" muted playsinline autoplay style="width:100%;max-height:360px;border-radius:12px;background:#000;${me ? '' : 'display:none'}"></video>
    ${me ? `<div class="row" style="margin-top:8px"><span class="tag bad" id="lvState">● مباشر</span><button type="button" class="btn danger" data-act="lvStop" data-id="0">أوقف البث</button></div>`
    : g.live && g.pushing ? '<p class="small"><span class="tag warn">يُبث الآن من جهاز آخر</span></p>'
    : `<div class="row" style="margin-top:6px"><input id="lvTitle" maxlength="120" placeholder="عنوان البث: سوق منبج صباح الجمعة" style="flex:1;min-width:200px"><button type="button" class="btn" data-act="lvStart" data-id="0"><span class="livedot on"></span> ابدأ البث من هذا الهاتف</button></div>
      <p class="small muted">يُبث من كاميرا هاتفك إلى صفحة البيزار في فيسبوك ويظهر هنا. أبقِ الصفحة مفتوحة والهاتف موصولًا بالشحن والإنترنت. لبث عرض بعينه افتح صفحة العرض.</p>`}
    ${g.live ? `<form data-form="lotSet" class="row" style="margin-top:8px"><label style="margin:0;flex:1">العرض المعروض الآن للمزايدة تحت البث<select name="lot"><option value="">لا شيء</option>${(S.openLive || []).map((x) => `<option value="${x.id}" ${g.lot?.id === x.id ? 'selected' : ''}>${esc(x.title)}، ${esc(x.location || '')}</option>`).join('')}</select></label><button class="btn sm">اعرضه</button></form>` : ''}
    ${g.live ? `<form data-form="lvGenUrl" class="row" style="margin-top:8px"><input name="url" value="${esc(g.url || '')}" placeholder="رابط البث على فيسبوك (للربط اليدوي)" dir="ltr" style="flex:1"><button class="btn sm ghost">احفظ الرابط</button></form>` : ''}</div>` : ''}
  ${list.length ? `<h2>عروض تُبث الآن</h2>${list.map((a) => `<div class="card">${liveFrame(a)}<div class="row between" style="margin-top:10px"><b>${esc(a.title)}</b><span class="tag warn">مباشر</span></div><div class="small">${qty(a.quantity_milli, a.unit)}، ${esc(a.location || '')}، ينتهي ${countdown(a.ends_at)}</div><div class="tk"><span>أعلى عرض</span><b>${a.top_amount ? money(a.top_amount, a.currency) : 'لا عروض بعد'}</b></div>${a.mode === 'fixed' ? `<a class="btn" href="#/auctions/${a.id}">اشترِ</a>` : bidForm(a)}<a class="small" href="#/auctions/${a.id}">صفحة العرض والتعليقات</a></div>`).join('')}` : ''}`;
};
// ───────── ١٢) تقويم المزارع ─────────
const MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
V.calendar = async () => {
  const c = await api('GET', `/api/calendar${S.calGov ? `?gov=${encodeURIComponent(S.calGov)}` : ''}`), w = c.weather?.daily, mine = c.sub ? JSON.parse(c.sub.crops) : [];
  return `<div><h1 class="title">تقويم المزارع</h1><p class="lead">مواعيد الزراعة والسقاية والتسميد لمحاصيلك في منطقتك، وتنبيه بالصقيع والأمطار الغزيرة من توقعات الطقس المجانية (Open-Meteo).</p></div>
  ${S.me ? `<form data-form="calSub" class="card f"><label>محافظتي<select name="governorate" required>${govOpts(c.governorates, c.sub?.governorate ?? c.governorate)}</select></label>
    <fieldset class="full" style="border:0;padding:0;margin:0"><legend class="small"><b>محاصيلي</b></legend><div class="row">${Object.entries(c.crops_map).map(([k, v]) => `<label class="row small" style="margin:0;gap:4px"><input type="checkbox" name="crop" value="${k}" ${mine.includes(k) ? 'checked' : ''}> ${v}</label>`).join('')}</div></fieldset>
    <label class="row" style="margin:0;gap:6px"><input type="checkbox" name="alerts" ${c.sub?.alerts === 0 ? '' : 'checked'} style="width:20px;height:20px"> أرسل لي تنبيهات الطقس</label><div class="full"><button class="btn sm">احفظ</button></div></form>`
  : `<div class="row"><select data-change="calGov" style="width:auto" aria-label="المحافظة">${govOpts(c.governorates, c.governorate)}</select><a href="#/login" class="small">سجّل الدخول لتصلك التنبيهات</a></div>`}
  ${c.alerts.length ? `<div class="card" style="border-color:#c9a227"><h2 style="margin-bottom:6px">تنبيهات الأيام القادمة</h2>${c.alerts.map((a) => `<div class="tk"><span>${esc(a.day)}</span><b>${esc(a.text)}</b></div>`).join('')}</div>` : ''}
  ${w ? `<div class="card"><h2 style="margin-bottom:6px">الطقس في ${esc(c.governorate)}</h2><div class="scroll"><table><tr><th>اليوم</th><th>الصغرى</th><th>العظمى</th><th>المطر</th></tr>${w.time.map((t, i) => `<tr><td>${esc(t)}</td><td class="num">${w.temperature_2m_min[i]}°</td><td class="num">${w.temperature_2m_max[i]}°</td><td class="num">${w.precipitation_sum[i]} مم</td></tr>`).join('')}</table></div><p class="small muted">آخر تحديث ${dt(c.weather.fetched_at)}. المصدر: Open-Meteo.</p></div>` : c.governorate ? '<p class="small muted">يُجلب الطقس لمحافظتك خلال نصف ساعة من الاشتراك.</p>' : ''}
  <h2>أعمال ${MONTHS[c.month - 1]}${c.governorate ? ` في ${esc(c.governorate)}` : ''}</h2>${c.now_tasks.length ? c.now_tasks.map((e) => `<div class="card" style="padding:10px 14px"><b>${esc(c.crops_map[e.crop])}: ${esc(e.task)}</b><div class="small muted">${MONTHS[e.month_from - 1]} إلى ${MONTHS[e.month_to - 1]}${e.governorate ? `، ${esc(e.governorate)}` : '، كل المناطق'}${e.source ? `، المصدر: ${esc(e.source)}` : ''}</div>${e.note ? `<div class="small">${esc(e.note)}</div>` : ''}</div>`).join('') : '<div class="card empty">لا أعمال مسجلة لهذا الشهر بعد.</div>'}
  ${isOps() ? `<h2>إدارة التقويم</h2><p class="small muted">تُكتب المواعيد من مصادر معتمدة (مديريات الزراعة، الإرشاد الزراعي) ويُذكر المصدر. فريق البيزار يضيف ويعدّل، والحذف للمدير.</p>
    <details class="card"><summary><b>أضف موعدًا</b></summary>${calForm(c)}</details>
    ${c.entries.map((e) => `<details class="card" style="padding:8px 14px"><summary class="small">${esc(c.crops_map[e.crop])}: ${esc(e.task)}، ${MONTHS[e.month_from - 1]} إلى ${MONTHS[e.month_to - 1]}${e.governorate ? `، ${esc(e.governorate)}` : ''}</summary>${calForm(c, e)}</details>`).join('')}
    <form data-form="calThr" class="card f"><b class="full">عتبات التنبيه</b><label>الصقيع: الصغرى أقل من أو تساوي °م<input name="frost_c" type="number" step="0.1" value="${c.thresholds.frost_c}"></label><label>أمطار غزيرة: أكثر من مم في اليوم (فارغ: بلا تنبيه)<input name="rain_mm" type="number" step="0.1" min="0" value="${c.thresholds.rain_mm ?? ''}"></label><label>حر شديد: العظمى أكثر من °م (فارغ: بلا تنبيه)<input name="heat_c" type="number" step="0.1" value="${c.thresholds.heat_c ?? ''}"></label><div class="full"><button class="btn sm">احفظ</button></div></form>` : ''}`;
};
const calForm = (c, e = {}) => `<form data-form="calEntry" data-id="${e.id ?? ''}" class="f" style="margin-top:8px"><label>المحصول<select name="crop">${opts(c.crops_map, e.crop)}</select></label><label>المحافظة<select name="governorate"><option value="">كل المحافظات</option>${c.governorates.map((g) => `<option ${g === e.governorate ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
  <label>من شهر<select name="month_from">${MONTHS.map((m, i) => `<option value="${i + 1}" ${e.month_from === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label><label>إلى شهر<select name="month_to">${MONTHS.map((m, i) => `<option value="${i + 1}" ${e.month_to === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
  <label class="full">العمل<input name="task" required maxlength="200" value="${esc(e.task ?? '')}"></label><label class="full">تفاصيل<input name="note" maxlength="500" value="${esc(e.note ?? '')}"></label><label class="full">المصدر<input name="source" maxlength="200" value="${esc(e.source ?? '')}" placeholder="مديرية زراعة حلب، نشرة 2026"></label>
  <div class="full row"><button class="btn sm">احفظ</button>${e.id && can('admin') ? `<button type="button" class="btn sm danger" data-act="calDel" data-id="${e.id}">احذف</button>` : ''}</div></form>`;

// ───────── طلب حصادة أو جرار أو عامل أو بيطري، وعروض الأسعار ─────────
const svReqForm = (R, k) => `<form data-form="svReq" data-kind="${k}" class="f" style="margin-top:8px">
  <label>ماذا تحتاج<select name="subtype">${opts(R.subtypes[k], k === 'equipment' ? 'harvester' : undefined)}</select></label>
  <label>المحافظة<select name="governorate" required>${govOpts(R.governorates, S.me?.governorate)}</select></label><label>القرية<input name="village" maxlength="80" required></label>
  <label>المكان بالتفصيل<input name="place" maxlength="120" placeholder="أرض أبو علي شرق القرية"></label><label>من تاريخ<input name="start" type="date" required value="${dateIn(Date.now() + 3 * 86_400_000)}"></label>
  <label>المدة أو العدد<input name="units" type="number" min="1" value="1" required></label><label>الوحدة<select name="rate_unit">${opts(R.units, LIC[k] ? 'visit' : 'day')}</select></label>
  <label>سعرك المقترح للطلب كله (اختياري)<input name="budget" type="number" min="0.01" step="0.01"></label><label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>
  <label class="full">تفاصيل<input name="note" maxlength="300" placeholder="${k === 'equipment' ? 'مساحة الأرض، المحصول، مع سائق ومازوت؟' : k === 'labor' ? 'عدد العمال، ساعات العمل، النقل' : k === 'agri' ? 'المحصول، المساحة، المشكلة التي تراها' : 'عدد الرؤوس، الأعراض أو اللقاح المطلوب'}"></label>
  <p class="full small muted">يصل طلبك لأصحاب الخدمة في محافظتك فيرسلون عروض أسعار، وتختار أنسبها. لا تدفع شيئًا قبل أن تختار.</p><div class="full"><button class="btn sm">أرسل الطلب</button></div></form>`;
const svReqCard = (r) => `<div class="card"><div class="row between"><b>${r.mine ? 'طلبك' : `طلب ${esc(r.client)}`}: ${esc(r.subtype_label)}</b><span class="tag ${r.status === 'open' ? 'info' : r.status === 'accepted' ? 'ok' : ''}">${esc(r.status_label)}</span></div>
  <div class="small">${esc([r.village, r.governorate].filter(Boolean).join('، '))}${r.place ? `، ${esc(r.place)}` : ''}، ${r.units} × ${esc(r.unit_label)} من ${dOnly(r.start_date)}${r.budget ? `، السعر المقترح ${money(r.budget, r.currency)}` : ''}</div>${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}
  ${r.mine ? (r.offers.length ? `<h3 style="margin:8px 0 4px">عروض الأسعار (${r.offers.length})</h3>${r.offers.map((o) => `<div class="tk"><span>${esc(o.provider)}، ${esc(o.listing.title)}${o.listing.rating ? `، ★ ${o.listing.rating}` : ''}${o.note ? `<br><span class="small muted">${esc(o.note)}</span>` : ''}</span><b>${money(o.total, r.currency)} ${r.status === 'open' && o.status === 'pending' ? `<button type="button" class="btn sm" data-act="svAccept" data-id="${o.id}">اختر هذا العرض</button>` : o.status === 'accepted' ? '<span class="tag ok">المختار</span>' : ''}</b></div>`).join('')}` : r.status === 'open' ? '<p class="small muted">لم تصل عروض بعد. يصلك إشعار عند كل عرض.</p>' : '')
    : r.status === 'open' && S.me ? `<form data-form="svOffer" data-id="${r.id}" class="row" style="margin-top:6px"><input name="total" type="number" min="0.01" step="0.01" required placeholder="سعرك للطلب كله (${r.currency})" style="width:190px" value="${r.my_offer ? r.my_offer.total / 100 : ''}"><input name="note" maxlength="300" placeholder="ما يشمله السعر" style="flex:1;min-width:140px" value="${esc(r.my_offer?.note ?? '')}"><button class="btn sm">${r.my_offer?.status === 'pending' ? 'عدّل عرضك' : 'أرسل عرض سعر'}</button>${r.my_offer?.status === 'pending' ? `<button type="button" class="btn sm ghost" data-act="svWithdraw" data-id="${r.my_offer.id}">اسحب عرضك</button>` : ''}</form>${r.offers_count ? `<p class="small muted">${r.offers_count} عرض حتى الآن.</p>` : ''}` : ''}
  ${r.mine && r.status === 'open' ? `<button type="button" class="btn sm ghost" style="margin-top:6px" data-act="svReqCancel" data-id="${r.id}">ألغِ الطلب</button>` : ''}${can('admin') && r.status !== 'accepted' ? `<button type="button" class="btn sm danger" style="margin-top:6px" data-act="svReqDel" data-id="${r.id}">احذف</button>` : ''}</div>`;

// ───────── الصيدليات البيطرية والزراعية ─────────
const PH_ST = { placed: 'warn', rx_rejected: 'bad', paid: 'info', ready: 'ok', received: 'ok', cancelled: 'bad' };
const phStoreForm = (R, k, st = {}) => `<form data-form="phStore" data-id="${st.id ?? ''}" data-kind="${k}" class="f" style="margin-top:8px">
  <label>اسم الصيدلية<input name="name" required maxlength="80" value="${esc(st.name ?? '')}"></label><label>رقم ترخيص الصيدلية<input name="license_no" required maxlength="40" value="${esc(st.license_no ?? '')}"></label>
  <label>المحافظة<select name="governorate" required>${govOpts(R.governorates, st.governorate)}</select></label><label>المدينة أو القرية<input name="village" maxlength="80" value="${esc(st.village ?? '')}"></label>
  <label class="full">العنوان<input name="address" maxlength="160" value="${esc(st.address ?? '')}"></label><label>الجوال<input name="phone" maxlength="30" dir="ltr" value="${esc(st.phone ?? '')}"></label><label>ساعات العمل<input name="hours" maxlength="80" value="${esc(st.hours ?? '')}"></label>
  <label class="row" style="margin:0;gap:6px"><input type="checkbox" name="delivery" ${st.delivery ? 'checked' : ''} style="width:20px;height:20px"> أوصل الطلبات</label><label>شروط التوصيل<input name="delivery_note" maxlength="160" value="${esc(st.delivery_note ?? '')}" placeholder="مجاني فوق 50$، يصل خلال يومين…"></label>
  <label>واتساب للاستشارة<input name="whatsapp" maxlength="20" dir="ltr" value="${esc(st.whatsapp ?? '')}" placeholder="+963…"></label><label>الإرجاع خلال (أيام، 0 = لا إرجاع)<input name="return_days" type="number" min="0" max="30" value="${st.return_days ?? 0}"></label>
  ${st.id ? `<label class="row" style="margin:0;gap:6px"><input type="checkbox" name="active" ${st.active ? 'checked' : ''} style="width:20px;height:20px"> مفتوحة للطلبات</label>` : ''}
  <div class="full row"><button class="btn sm">${st.id ? 'احفظ' : 'سجّل صيدليتك'}</button>${st.id && can('admin') ? `<button type="button" class="btn sm danger" data-act="phStoreDel" data-id="${st.id}">احذف الصيدلية</button>` : ''}</div>
  ${st.id ? '' : '<p class="full small muted">تظهر صيدليتك للمربّين والمزارعين بعد أن تتحقق الإدارة من ترخيصها.</p>'}</form>`;
const phProdForm = (R, st, p = {}) => `<form data-form="phProd" data-id="${p.id ?? ''}" data-store="${st.id}" class="f" style="margin-top:6px">
  <label>التصنيف<select name="category">${opts(R.categories[st.kind], p.category)}</select></label><label>الاسم التجاري<input name="name" required maxlength="100" value="${esc(p.name ?? '')}"></label>
  <label>المادة الفعالة<input name="ingredient" maxlength="120" value="${esc(p.ingredient ?? '')}"></label><label>الشركة المصنّعة<input name="maker" maxlength="80" value="${esc(p.maker ?? '')}"></label>
  <label>العبوة<input name="pack" maxlength="60" value="${esc(p.pack ?? '')}" placeholder="100 مل، 1 كغ…"></label><label>السعر<input name="price" type="number" min="0.01" step="0.01" required value="${p.price ? p.price / 100 : ''}"></label>
  <label>العملة<select name="currency">${['USD', 'SYP'].map((c) => `<option ${c === p.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>المخزون (فارغ: بلا حد)<input name="stock" type="number" min="0" value="${p.stock ?? ''}"></label>
  <label>${st.kind === 'vet' ? 'فترة السحب' : 'فترة الأمان قبل الحصاد'}<input name="withdrawal" maxlength="80" value="${esc(p.withdrawal ?? '')}"></label><label class="full">${st.kind === 'vet' ? 'الاستعمال (أو محتويات الباقة)' : 'طريقة الاستعمال والمعدل (أو محتويات الباقة)'}<input name="usage" maxlength="300" value="${esc(p.usage ?? '')}"></label>
  <label class="full">${st.kind === 'vet' ? 'يعالج أو يقي من' : 'الآفات أو الأمراض المستهدفة'}<input name="targets" maxlength="200" value="${esc(p.targets ?? '')}" placeholder="${st.kind === 'vet' ? 'الديدان، القراد، التهاب رئوي…' : 'من، ذبابة بيضاء، بياض دقيقي…'}"></label>
  <label class="full">${st.kind === 'vet' ? 'الحيوانات' : 'المحاصيل'}<input name="crops" maxlength="160" value="${esc(p.crops ?? '')}" placeholder="${st.kind === 'vet' ? 'أغنام، أبقار، دواجن…' : 'بندورة، خيار، زيتون، قمح…'}"></label>
  <label>السعر قبل الخصم (اختياري)<input name="old_price" type="number" min="0.01" step="0.01" value="${p.old_price ? p.old_price / 100 : ''}"></label>
  <label class="row" style="margin:0;gap:6px"><input type="checkbox" name="rx" ${p.rx ? 'checked' : ''} style="width:20px;height:20px"> يُصرف بوصفة ${st.kind === 'vet' ? 'طبيب بيطري' : 'مهندس زراعي'}</label>
  ${p.id ? `<label class="row" style="margin:0;gap:6px"><input type="checkbox" name="active" ${p.active ? 'checked' : ''} style="width:20px;height:20px"> متاح</label>` : ''}
  <div class="full row"><button class="btn sm ghost">${p.id ? 'احفظ' : 'أضف الصنف'}</button>${p.id ? `<button type="button" class="btn sm danger" data-act="phProdDel" data-id="${p.id}">احذف</button>` : ''}</div></form>`;
const phPrice = (p) => `${money(p.price, p.currency)}${p.old_price ? `<div class="small"><s class="muted">${money(p.old_price, p.currency)}</s> <span class="tag ok">−${Math.round((1 - p.price / p.old_price) * 100)}%</span></div>` : ''}`;
const phStars = (r) => (r?.count ? `<span class="tag" title="${r.count} تقييم">★ ${r.avg} <span class="small muted">(${r.count})</span></span>` : '');
const waLink = (n, text) => `https://wa.me/${String(n).replace(/[^0-9]/g, '')}?text=${encodeURIComponent(text)}`;
const phProdInfo = (p, kind) => `<div class="small muted">${esc(p.category_label || '')}${p.ingredient ? `، ${esc(p.ingredient)}` : ''}${p.maker ? `، ${esc(p.maker)}` : ''}${p.withdrawal ? `، ${kind === 'vet' ? 'السحب' : 'الأمان'}: ${esc(p.withdrawal)}` : ''}</div>${p.targets ? `<div class="small">🎯 ${esc(p.targets)}</div>` : ''}${p.crops ? `<div class="small muted">${kind === 'vet' ? '🐑' : '🌱'} ${esc(p.crops)}</div>` : ''}${p.usage ? `<div class="small muted">${esc(p.usage)}</div>` : ''}`;
const phStoreCard = (st, R) => `<div class="card"><div class="row between"><b>${esc(st.name)}</b><span class="row">${phStars(st.rating)}${st.approved ? '<span class="tag ok">مرخّصة</span>' : '<span class="tag warn">بانتظار اعتماد الترخيص</span>'}${st.active ? '' : '<span class="tag">مغلقة</span>'}<span class="tag">${esc(st.kind_label)}</span></span></div>
  <div class="small">${esc([st.address, st.village, st.governorate].filter(Boolean).join('، '))}${st.hours ? `، ${esc(st.hours)}` : ''}${st.delivery ? `، <span class="tag info">توصيل</span> ${esc(st.delivery_note || '')}` : ''}${st.mine && st.license_no ? `، ترخيص ${esc(st.license_no)}` : ''}${st.return_days ? `، <span class="tag">إرجاع خلال ${st.return_days} أيام إن لم يُفتح</span>` : ''}</div>
  ${st.whatsapp && !st.mine ? `<a class="btn sm ghost" style="margin-top:6px" target="_blank" rel="noopener" href="${waLink(st.whatsapp, `مرحبا ${st.name}، عندي سؤال عن صنف من البيزار`)}">💬 اسأل الصيدلية على واتساب</a>` : ''}
  ${st.rating?.recent?.length ? `<div class="small muted" style="margin-top:6px">${st.rating.recent.map((r) => `${'★'.repeat(r.stars)} «${esc(r.comment)}» — ${esc(r.name)}`).join('<br>')}</div>` : ''}
  ${st.products.length ? `<form data-form="phOrder" data-store="${st.id}" style="margin-top:8px"><div class="scroll"><table><tr><th>الصنف</th><th>العبوة</th><th>السعر</th><th>المتوفر</th>${S.me && st.owner_id !== S.me.id ? '<th>الكمية</th>' : ''}</tr>${st.products.filter((p) => !S.phCat || p.category === S.phCat).map((p) => `<tr${p.active ? '' : ' style="opacity:.5"'}><td><b>${esc(p.name)}</b>${p.rx ? ' <span class="tag warn">بوصفة</span>' : ''}${p.category === 'bundle' ? ' <span class="tag info">باقة</span>' : ''}${phProdInfo(p, st.kind)}</td><td class="small">${esc(p.pack || '—')}</td><td>${phPrice(p)}</td><td class="num">${p.stock ?? '—'}</td>${S.me && st.owner_id !== S.me.id ? `<td><input name="q_${p.id}" type="number" min="0" ${p.stock != null ? `max="${p.stock}"` : ''} value="0" style="width:70px"></td>` : ''}</tr>`).join('')}</table></div>
    ${S.me && st.owner_id !== S.me.id && st.approved && st.active ? `<div class="row" style="margin-top:6px">${st.delivery ? '<label class="row small" style="margin:0;gap:4px"><input type="checkbox" name="delivery"> توصيل إلى</label><input name="address" maxlength="160" placeholder="العنوان" style="flex:1;min-width:140px">' : ''}<input name="note" maxlength="300" placeholder="ملاحظة للصيدلية" style="flex:1;min-width:140px"><button class="btn sm">اطلب</button></div><p class="small muted">الأصناف التي تحتاج وصفة: ترفع صورة الوصفة بعد الطلب، وتدفع بعد موافقة الصيدلية.</p>` : ''}</form>` : '<p class="small muted">لا أصناف معروضة بعد.</p>'}
  ${isOps() && st.owner_id !== S.me?.id ? `<div class="row" style="margin-top:6px">${st.approved ? `<button type="button" class="btn sm ghost" data-act="phApprove" data-id="${st.id}" data-ok="0">أوقفها</button>` : `<button type="button" class="btn sm" data-act="phApprove" data-id="${st.id}" data-ok="1">اعتمد الترخيص</button>`}</div>` : ''}
  ${st.mine ? `<details style="margin-top:8px"><summary class="small"><b>إدارة الصيدلية والأصناف</b></summary>${phStoreForm(R, st.kind, st)}<h3 style="margin:10px 0 0">الأصناف</h3>${st.products.map((p) => `<details style="margin-top:4px"><summary class="small">${esc(p.name)}</summary>${phProdForm(R, st, p)}</details>`).join('')}<h3 style="margin:10px 0 0">صنف جديد</h3>${phProdForm(R, st)}</details>` : ''}</div>`;
const phOrderCard = (o) => `<div class="card"><div class="row between"><b>طلب ${o.id}: ${esc(o.store.name)}</b><span class="tag ${PH_ST[o.status]}">${esc(o.status_label)}</span></div>
  <div class="small">${o.items.map((i) => `${esc(i.name)} × ${i.qty}${i.rx ? ' <span class="tag warn">بوصفة</span>' : ''}`).join('، ')}</div>
  <div class="small muted">${o.mine_as === 'store' ? `الزبون ${esc(o.customer.name)} <bdi dir="ltr">${esc(o.customer.phone || '')}</bdi>، ` : o.store.phone ? `جوال الصيدلية <bdi dir="ltr">${esc(o.store.phone)}</bdi>، ` : ''}${o.delivery ? `توصيل إلى ${esc(o.address)}` : 'استلام من الصيدلية'}${o.note ? `، ${esc(o.note)}` : ''}</div>
  <div class="tk"><span>الإجمالي</span><b>${money(o.total, o.currency)}</b></div>${o.reason ? `<div class="small muted">${esc(o.reason)}</div>` : ''}
  ${o.rx_needed ? `<div class="small"><b>الوصفة</b> ${o.rx_ok ? '<span class="tag ok">مقبولة</span>' : o.status === 'rx_rejected' ? '<span class="tag bad">مرفوضة</span>' : '<span class="tag warn">بانتظار المراجعة</span>'}</div>${xGallery(o.rx_files)}${o.mine_as === 'customer' && o.status === 'placed' && !o.rx_ok ? xUpForm('ph_rx', o.id, 'ارفع صورة الوصفة') : ''}
    ${o.mine_as === 'store' && o.status === 'placed' && !o.rx_ok && o.rx_files.length ? `<div class="row"><button type="button" class="btn sm" data-act="phRx" data-id="${o.id}" data-ok="1">اقبل الوصفة</button><button type="button" class="btn sm ghost" data-act="phRx" data-id="${o.id}" data-ok="0">ارفضها</button></div>` : ''}` : ''}
  <div class="row" style="margin-top:6px">
  ${o.mine_as === 'customer' && o.status === 'placed' && (!o.rx_needed || o.rx_ok) ? `<button type="button" class="btn sm" data-act="phPay" data-id="${o.id}">ادفع الطلب</button>` : ''}
  ${o.mine_as === 'store' && o.status === 'paid' ? `<button type="button" class="btn sm" data-act="phReady" data-id="${o.id}">جاهز للاستلام</button>` : ''}
  ${o.mine_as === 'customer' && o.status === 'ready' ? `<button type="button" class="btn sm" data-act="phRecv" data-id="${o.id}">استلمت الطلب</button>` : ''}
  ${['placed', 'rx_rejected', 'paid'].includes(o.status) || (can('admin') && o.status === 'ready') ? `<button type="button" class="btn sm ghost" data-act="phCancel" data-id="${o.id}">ألغِ</button>` : ''}</div>
  ${o.review ? `<div class="small">تقييمك: ${'★'.repeat(o.review.stars)}${'☆'.repeat(5 - o.review.stars)}${o.review.comment ? ` «${esc(o.review.comment)}»` : ''}</div>`
    : o.mine_as === 'customer' && o.status === 'received' ? `<form data-form="phReview" data-id="${o.id}" class="row" style="margin-top:6px"><select name="stars" aria-label="التقييم" style="width:auto">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select><input name="comment" maxlength="300" placeholder="رأيك بالصيدلية والطلب (اختياري)" style="flex:1;min-width:140px"><button class="btn sm">قيّم</button></form>` : ''}</div>`;
V.pharmacy = async () => {
  const k = S.phKind || (S.me?.account_type === 'agri_pharmacy' ? 'agri' : 'vet'), R = await api('GET', `/api/pharmacy?kind=${k}${S.phGov ? `&gov=${encodeURIComponent(S.phGov)}` : ''}`);
  const acct = { vet: 'vet_pharmacy', agri: 'agri_pharmacy' }[k], mineStore = R.stores.find((x) => x.mine && x.owner_id === S.me?.id);
  const found = S.phQ ? await api('GET', `/api/pharmacy/search?kind=${k}&q=${encodeURIComponent(S.phQ)}`) : null;
  const expert = k === 'vet' ? { m: 'vet', t: 'محتار شو تشتري؟ اسأل الدكتور أحمد الوردي' } : { m: 'agri', t: 'محتار بأي مبيد أو سماد؟ اسأل المهندس خالد' };
  return `<div><h1 class="title">الصيدليات البيطرية والزراعية</h1><p class="lead">${k === 'vet' ? 'أدوية مواشيك ولقاحاتها ومضادات الطفيليات والفيتامينات' : 'المبيدات والأسمدة والبذور والمرشات وكل لوازم أرضك'} من صيدلية مرخّصة في محافظتك.</p>
  <div class="row small" style="gap:6px;flex-wrap:wrap;margin-bottom:8px"><span class="tag ok">✔ صيدليات مرخّصة تعتمدها الإدارة</span><span class="tag">🔒 مالك محجوز لدى البيزار حتى تستلم</span><span class="tag">🚚 توصيل من الصيدليات التي توصّل</span><span class="tag">★ تقييمات زبائن حقيقيين</span></div>
  <div class="row tabs">${Object.entries(R.kinds).map(([x, t]) => `<button type="button" class="chip ${x === k ? 'on' : ''}" data-act="phKind" data-id="${x}">${t}</button>`).join('')}
    <select data-change="phGov" style="width:auto" aria-label="المحافظة"><option value="">كل المحافظات</option>${R.governorates.map((g) => `<option ${g === S.phGov ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
  <form data-form="phSearch" class="row card" style="margin-top:8px"><input name="q" value="${esc(S.phQ || '')}" maxlength="60" placeholder="${k === 'vet' ? 'ابحث: قراد، ديدان، التهاب رئوي، إيفرمكتين…' : 'ابحث بالآفة أو المرض أو المحصول: من، بياض دقيقي، زيتون، أبامكتين…'}" style="flex:1;min-width:180px" aria-label="بحث"><button class="btn sm">ابحث</button>${S.phQ ? '<button type="button" class="btn sm ghost" data-act="phClearQ">مسح</button>' : ''}</form>
  <a class="card row between" href="#/team/${expert.m}" style="text-decoration:none"><span>🩺 <b>${expert.t}</b><span class="small muted"> — يدلّك على المادة الفعالة المناسبة والمتوفر منها هنا</span></span><span class="btn sm">اسأله الآن</span></a>
  ${found ? `<h2>نتائج «${esc(S.phQ)}»</h2>${found.length ? `<div class="card"><div class="scroll"><table><tr><th>الصنف</th><th>الصيدلية</th><th>السعر</th><th></th></tr>${found.map((p) => `<tr><td><b>${esc(p.name)}</b>${p.rx ? ' <span class="tag warn">بوصفة</span>' : ''}${p.category === 'bundle' ? ' <span class="tag info">باقة</span>' : ''}${phProdInfo(p, k)}<div class="small muted">${esc(p.pack || '')}</div></td><td class="small">${esc(p.store_name)}<div class="muted">${esc([p.village, p.governorate].filter(Boolean).join('، '))}${p.delivery ? '، توصيل' : ''}</div></td><td>${phPrice(p)}</td><td>${p.stock === 0 ? '<span class="tag">نفد</span>' : `<button type="button" class="btn sm" data-act="phQuick" data-id="${p.id}" data-store="${p.store_id}">اطلب</button>`}</td></tr>`).join('')}</table></div></div>` : `<div class="card empty">لا يوجد صنف مطابق الآن. <a href="#/team/${expert.m}">اسأل ${k === 'vet' ? 'الدكتور' : 'المهندس'}</a> عن بديل بنفس المادة الفعالة.</div>`}` : ''}
  <div class="row" style="gap:6px;flex-wrap:wrap;margin:10px 0">${Object.entries(R.categories[k]).map(([c, t]) => `<button type="button" class="chip ${S.phCat === c ? 'on' : ''}" data-act="phCat" data-id="${c}">${t}</button>`).join('')}</div>
  ${S.me && (S.me.account_type === acct || isOps()) && !mineStore ? `<details class="card" ${S.me.account_type === acct ? 'open' : ''}><summary><b>سجّل ${R.kinds[k]}</b></summary>${phStoreForm(R, k)}</details>` : ''}
  ${R.stores.length ? R.stores.map((st) => phStoreCard(st, R)).join('') : '<div class="card empty">لا صيدليات معتمدة هنا بعد.</div>'}
  ${S.me ? `<h2>الطلبات</h2>${R.orders.length ? R.orders.map(phOrderCard).join('') : '<div class="card empty">لا طلبات.</div>'}` : '<p><a href="#/login">سجّل الدخول</a> لتطلب.</p>'}
  ${can('admin', 'accountant') ? `<form data-form="phFee" class="row card"><label style="margin:0">نسبة المنصة من طلبات الصيدليات % (فارغ = صفر)<input name="pct" type="number" min="0" max="30" step="0.01" value="${R.fee_bps ? R.fee_bps / 100 : ''}" style="width:100px"></label><button class="btn sm">احفظ</button></form>` : ''}`;
};

// ───────── البث من كاميرا الهاتف إلى فيسبوك ─────────
const LV = { on: false };
const lvMime = () => ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
const lvCard = (a) => (can('admin', 'ops') && a.category === 'livestock' && ['pending', 'open'].includes(a.status) ? `<div class="card" id="lvCard"><h2 style="margin-bottom:6px">البث المباشر إلى فيسبوك</h2>
  <p class="small muted">من هاتفك في السوق: يُبث الفيديو على صفحة البيزار في فيسبوك، ويظهر هنا وفي «مزاد مباشر» ليزايد الناس من التطبيق. أبقِ الصفحة مفتوحة والهاتف موصولًا بالشحن والإنترنت.</p>
  <video id="lvPrev" muted playsinline autoplay style="width:100%;max-height:320px;border-radius:12px;background:#000;${LV.on && LV.id === a.id ? '' : 'display:none'}"></video>
  <div class="row" style="margin-top:8px">${LV.on && LV.id === a.id ? `<span class="tag bad" id="lvState">● مباشر</span><button type="button" class="btn sm danger" data-act="lvStop" data-id="${a.id}">أوقف البث</button>` : `<button type="button" class="btn sm" data-act="lvStart" data-id="${a.id}">ابدأ البث من هذا الهاتف</button>`}${a.live_push && !(LV.on && LV.id === a.id) ? '<span class="tag warn">يُبث الآن من جهاز آخر</span>' : ''}</div></div>` : '');
async function lvStart(id) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('هذا المتصفح لا يدعم البث من الكاميرا. استخدم Chrome على أندرويد أو Safari على آيفون.', true);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true }); }
  catch { return toast('اسمح للتطبيق باستخدام الكاميرا والميكروفون.', true); }
  let r;
  try { r = await api('POST', `/api/live/${id}/start`, id === 0 ? { title: $('#lvTitle')?.value || '' } : {}); } catch (e) { stream.getTracks().forEach((t) => t.stop()); return toast(e.message, true); }
  Object.assign(LV, { on: true, id, stream, token: r.token, queue: [], sending: false });
  const v = $('#lvPrev'); if (v) { v.srcObject = stream; v.style.display = ''; }
  const rec = new MediaRecorder(stream, { mimeType: lvMime() || undefined, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 });
  LV.rec = rec;
  rec.ondataavailable = (e) => { if (e.data?.size) { LV.queue.push(e.data); lvSend(); } };
  rec.start(1000);
  toast(r.permalink ? 'بدأ البث على صفحة فيسبوك.' : 'بدأ البث. الصق رابط البث من فيسبوك في العرض ليظهر هنا.');
  if (id === 0) { S.liveOn = true; route(); return; }
  const c = $('#lvCard'); if (c) c.querySelector('.row').innerHTML = `<span class="tag bad" id="lvState">● مباشر</span><button type="button" class="btn sm danger" data-act="lvStop" data-id="${id}">أوقف البث</button>`;
}
async function lvSend() {
  if (LV.sending) return; LV.sending = true;
  while (LV.on && LV.queue.length) {
    const v = $('#lvPrev'); if (v && v.srcObject !== LV.stream) { v.srcObject = LV.stream; v.style.display = ''; } // بعد إعادة رسم الصفحة
    const blob = LV.queue.shift();
    try { const res = await fetch(`/api/live/${LV.id}/chunk?s=${LV.token}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }); const j = await res.json(); if (!j.ok) { toast(j.message, true); lvEnd(false); break; } }
    catch { const s = $('#lvState'); if (s) s.textContent = '● الاتصال ضعيف…'; await new Promise((r) => setTimeout(r, 1000)); LV.queue.unshift(blob); }
  }
  LV.sending = false;
}
function lvEnd(callServer = true) {
  const id = LV.id;
  try { LV.rec?.state !== 'inactive' && LV.rec?.stop(); } catch {}
  LV.stream?.getTracks().forEach((t) => t.stop());
  Object.assign(LV, { on: false, stream: null, rec: null, queue: [] });
  if (callServer && id) api('POST', `/api/live/${id}/stop`).catch(() => {});
  route();
}

// ───────── الكتابة والمزايدة أثناء البث ─────────
const bidForm = (a) => (a.status === 'open' && S.me?.id !== a.seller_id ? (S.me ? `<form data-form="bid" data-id="${a.id}" data-basis="${a.price_basis}" data-qty="${a.quantity_milli}" data-cur="${esc(a.currency)}" data-unit="${esc(a.unit)}" style="margin-top:8px">
  <label>عرضك ${basisOf(a)}، وأقل عرض مقبول ${money(a.next_minimum, a.currency)}<input name="amount" type="number" step="0.01" min="${a.next_minimum / 100}" value="${a.next_minimum / 100}" required></label>
  <div class="confirm" hidden></div><button class="btn wide" style="margin-top:8px">راجع المزايدة</button></form>` : needLogin('سجّل الدخول لتزايد')) : '');
const CH = { ch: null, last: 0, t: null };
const chatPanel = (ch) => `<div class="card chatcard"><div class="row between"><h2 style="margin:0">تعليقات البث</h2><span class="small muted">يراها كل المشاهدين في التطبيق</span></div>
  <div id="chatBox" data-ch="${ch}" style="height:260px;overflow-y:auto;margin:8px 0;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--bg,#fafaf7)"><p class="small muted">جارٍ التحميل…</p></div>
  ${S.me ? `<form data-form="chatSend" data-ch="${ch}" class="row"><input name="text" maxlength="200" required placeholder="اكتب سؤالك أو تعليقك…" style="flex:1" autocomplete="off"><button class="btn sm">أرسل</button></form>` : '<p class="small"><a href="#/login">سجّل الدخول</a> لتكتب وتزايد.</p>'}</div>`;
const chatLine = (m) => `<div class="chatmsg${m.hidden ? ' hid' : ''}" data-id="${m.id}"><b${m.staff ? ' class="stf"' : ''}>${esc(m.name)}${m.staff ? ' (البيزار)' : ''}</b> ${esc(m.text)} <span class="small muted">${new Date(m.at).toLocaleTimeString('ar', { numberingSystem: 'latn', hour: '2-digit', minute: '2-digit' })}</span>${isOps() && !m.staff ? ` <button type="button" class="linkbtn" data-act="chatHide" data-id="${m.id}">إخفاء</button> <button type="button" class="linkbtn" data-act="chatBan" data-id="${m.user_id}">إيقاف الكاتب</button>` : ''}</div>`;
async function chatPoll() {
  const box = $('#chatBox');
  if (!box) { CH.ch = null; return; }
  const ch = +box.dataset.ch;
  if (CH.ch !== ch || !box.dataset.ready) { CH.ch = ch; CH.last = 0; box.innerHTML = ''; box.dataset.ready = 1; }
  try {
    const list = await api('GET', `/api/live/chat/${ch}?after=${CH.last}`);
    if (!list.length && !CH.last) { box.innerHTML = '<p class="small muted">لا تعليقات بعد. اسأل عن الوزن أو العمر أو الحالة الصحية.</p>'; return; }
    if (list.length) { if (!CH.last) box.innerHTML = ''; const near = box.scrollHeight - box.scrollTop - box.clientHeight < 60; box.insertAdjacentHTML('beforeend', list.map(chatLine).join('')); CH.last = list[list.length - 1].id; if (near || list.some((m) => m.mine)) box.scrollTop = box.scrollHeight; }
  } catch {}
}
setInterval(chatPoll, 3000);
new MutationObserver(() => { const b = $('#chatBox'); if (b && !b.dataset.ready) chatPoll(); }).observe(document.body, { childList: true, subtree: true });

// ───────── صفحة فريق البيزار ─────────
const TEAM_ABOUT = { sec: 'تستقبلك وتفهم حاجتك وتوصلك للمختص.', vet: 'صحة مواشيك: الأمراض والأدوية وجرعاتها وفترة السحب، اللقاحات، الولادة، والأعلاف والخلطات.', agri: 'أرضك ومحصولك: مواعيد الزراعة، التسميد، الري، الآفات والأمراض، المبيدات وفترة الأمان.', dallal: 'الأسعار والعروض، البيع والشراء، حالة طلبك، ويحوّلك لموظف عند الحاجة.' };
V.team = async () => {
  const R = await api('GET', '/api/team'), ord = ['sec', 'vet', 'agri', 'dallal'];
  const av = (k) => (R.members[k].photo ? `/team-av/${R.members[k].photo}` : k === 'dallal' ? '/assets/assistant.webp' : `/assets/team/${k}.svg`);
  const mg = S.me && ['admin', 'ops'].includes(S.me.role);
  const MEM = S.me && !mg ? await api('GET', '/api/team/memory').catch(() => null) : null;
  const [LR, RT] = mg ? await Promise.all([api('GET', '/api/team/lessons'), api('GET', '/api/team/rated')]) : [{ lessons: [] }, []];
  const LS = LR.lessons || [];
  const MN = { all: 'كل الفريق', ...Object.fromEntries(ord.map((k) => [k, R.members[k].name])) };
  const learn = mg ? `<details class="card"><summary><b>خبرة الفريق وتحسينه</b> <span class="small muted">(${LS.filter((l) => l.active).length} درسًا فعّالًا)</span></summary>
    <p class="small">الفريق لا يتعلّم وحده. أنت تعلّمه: كل «درس» تكتبه هنا يُضاف لتعليمات العضو فورًا ويلتزم به في كل محادثة. تقدر تقرأ المحادثات التي قيّمها أصحابها 👍👎، وتطلب من النظام اقتراح دروس من التقييمات السلبية، ثم تفعّل ما يعجبك منها.</p>
    <form data-form="teamLesson" class="row" style="gap:8px;flex-wrap:wrap"><select name="member" style="width:auto">${Object.entries(MN).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select>
      <input name="text" maxlength="400" required placeholder="مثال: إذا سأل عن جرعة، اسأله عن وزن الحيوان أولًا" style="flex:1;min-width:220px"><button class="btn">أضف الدرس</button></form>
    <div class="card" style="background:#f6faf3;margin:10px 0"><b>🔧 الإصلاح الذاتي</b>
      <p class="small">كل يوم يراجع الفريق نفسه: <b>يسمع صوته</b> في عيّنة من ردوده ويصحّح الكلمات التي لفظها غلط (يتحقق بسماعها مرة ثانية قبل إضافتها لقاموس النطق)، ويقرأ المحادثات التي قيّمها الزبون 👎 أو اشتكى فيها («ما فهمت»، «غلط»، «بدي موظف»)، ويستخرج دروسًا تمنع تكرار الخطأ. كل درس يمرّ بحارس يرفض ما يخالف الصدق والأمان (ادعاء أنه إنسان، أسعار من عنده، إلغاء تحذيرات الطبيب). وفي الأعطال المؤقتة يعيد المحاولة وحده.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><select data-change="teamAutoLearn" style="width:auto" ${S.me?.role === 'admin' ? '' : 'disabled'}>
        ${[['off', 'إيقاف'], ['review', 'يقترح وأنا أوافق'], ['auto', 'تلقائي بالكامل (يفعّل ويبلغني)']].map(([k, t]) => `<option value="${k}" ${LR.mode === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <button type="button" class="btn sm ghost" data-act="teamSelfRun">راجع الآن</button>
        <span class="small muted">${LR.last ? `آخر مراجعة: ${new Date(LR.last).toLocaleString('ar', { numberingSystem: 'latn' })}` : 'لم تُجرَ مراجعة بعد'}</span></div>
      <p class="small muted" style="margin:6px 0 0">الدروس التلقائية تنتهي بعد 60 يومًا ما لم تثبّتها بتعديلها، وأقصى عدد فعّال 25.</p></div>
    <div class="row" style="gap:8px;margin:8px 0"><button type="button" class="btn sm ghost" data-act="teamSuggest">اقترح دروسًا من التقييمات 👎</button></div>
    ${LS.length ? LS.map((l) => `<div class="row between" style="border-top:1px solid var(--line);padding:6px 0;gap:8px;${l.active ? '' : 'opacity:.6'}"><div class="small"><b>${esc(MN[l.member] || l.member)}:</b> ${esc(l.text)} ${l.origin === 'ai' ? '<span class="chip sm">مقترح</span>' : ''}</div>
      <div class="row" style="gap:6px;flex-shrink:0"><button type="button" class="btn sm ${l.active ? 'ghost' : ''}" data-act="teamLessonToggle" data-id="${l.id}:${l.active ? 0 : 1}">${l.active ? 'إيقاف' : 'تفعيل'}</button><button type="button" class="linkbtn" data-act="teamLessonDel" data-id="${l.id}">حذف</button></div></div>`).join('') : '<p class="small muted">لا دروس بعد.</p>'}
    <h3 style="margin-top:14px">قاموس النطق الشامي</h3>
    <p class="small">إذا لفظ الصوت كلمة غلط، اكتبها هنا كما تُكتب، واكتب بجانبها كيف تُلفظ بالحركات (مثل: هلّق ← هَلَّأ، قديش ← أَدِّيش). يُطبَّق فورًا على كل الأصوات.</p>
    <form data-form="lexSave" class="row" style="gap:8px;flex-wrap:wrap"><input name="word" maxlength="40" required placeholder="الكلمة كما تُكتب" style="flex:1;min-width:120px"><input name="say" maxlength="60" required placeholder="كيف تُلفظ" style="flex:1;min-width:120px">
      <select name="m" style="width:auto">${ord.map((k) => `<option value="${k}">${esc(R.members[k].name)}</option>`).join('')}</select><button type="button" class="btn sm ghost" data-act="lexTry">جرّب 🔊</button><button class="btn sm">احفظ</button></form>
    <div style="max-height:260px;overflow-y:auto;margin-top:6px">${(R.lexiconAll || R.lexicon || []).map((w) => `<div class="row between small" style="border-top:1px solid var(--line);padding:4px 0;${w.active ? '' : 'background:#fff7e6'}"><span>${esc(w.word)} ← <b>${esc(w.say)}</b>${w.origin === 'ai' ? ' <span class="chip sm">سمعه الفريق</span>' : ''}</span><span class="row" style="gap:8px">${w.active ? '' : `<button type="button" class="linkbtn" data-act="lexApprove" data-id="${w.id}">اعتمد</button>`}<button type="button" class="linkbtn" data-act="lexPlay" data-id="${esc(w.say)}">🔊</button><button type="button" class="linkbtn" data-act="lexDel" data-id="${w.id}">حذف</button></span></div>`).join('')}</div>
    <h3 style="margin-top:14px">محادثات قيّمها أصحابها</h3>
    ${RT.length ? RT.map((c) => `<details style="border-top:1px solid var(--line);padding:6px 0"><summary class="small">${c.down ? `👎 ${c.down}` : ''} ${c.up ? `👍 ${c.up}` : ''} · ${new Date(c.last).toLocaleString('ar', { numberingSystem: 'latn' })}</summary>
      ${c.msgs.map((m) => `<p class="small" style="margin:4px 0;${m.rating === -1 ? 'background:#fdecea;padding:4px;border-radius:6px' : ''}"><b>${m.role === 'user' ? 'الزبون' : esc(MN[m.member] || '')}:</b> ${esc(m.content)}</p>`).join('')}</details>`).join('') : '<p class="small muted">لا تقييمات بعد.</p>'}
  </details>` : '';
  return `<div><h1 class="title">فريق البيزار</h1><p class="lead">سكرتيرة وطبيب بيطري ومهندس زراعي ودلّال، بالذكاء الاصطناعي، يردّون عليك بالكتابة وبالصوت في أي وقت. تستقبلك السكرتيرة وتحوّلك لمن تحتاج.</p>
  <div class="card teamcard" style="max-width:420px;margin-inline:auto"><img src="${av('sec')}" alt="${esc(R.members.sec.name)}"><h2 style="margin:8px 0 0">${esc(R.members.sec.name)}</h2><p class="small muted" style="margin:2px 0 6px">${esc(R.members.sec.role)}</p>
    <p class="small">تستقبلك وتسمع طلبك، وتحوّلك للشخص المناسب في الفريق: ${ord.filter((k) => k !== 'sec').map((k) => `${esc(R.members[k].name)} (${esc(R.members[k].role)})`).join('، ')}.</p>
    ${R.ready ? '<button type="button" class="btn wide" data-act="teamOpen" data-id="sec">تكلّم مع ${esc(R.members.sec.name)}</button>' : ''}</div>
  ${R.ready ? '' : '<div class="card empty">الفريق غير متاح الآن.</div>'}
  ${MEM ? `<details class="card"><summary><b>ما يتذكره الفريق عنك</b> <span class="small muted">(${MEM.facts.length})</span></summary>
    <p class="small">يحفظ الفريق ما تخبره به عن حلالك وأرضك وحالاتك، ليخدمك في المرة القادمة دون أن تعيد. تقدر تحذف أي شيء.</p>
    ${MEM.facts.length ? MEM.facts.map((f) => `<div class="row between" style="border-top:1px solid var(--line);padding:6px 0;gap:8px"><span class="small">${esc(f.fact)} <span class="muted">· ${new Date(f.created_at).toLocaleDateString('ar', { numberingSystem: 'latn' })}</span></span><button type="button" class="linkbtn" data-act="teamForget" data-id="${f.id}">حذف</button></div>`).join('') + '<button type="button" class="btn sm ghost" data-act="teamForget" data-id="all" style="margin-top:8px">امسح كل ما يتذكره</button>' : '<p class="small muted">لا شيء بعد.</p>'}
    ${MEM.followups.filter((x) => !x.sent_at).length ? `<p class="small" style="margin-top:8px">متابعات قادمة: ${MEM.followups.filter((x) => !x.sent_at).map((x) => `«${esc(x.note)}» ${new Date(x.due_at).toLocaleDateString('ar', { numberingSystem: 'latn' })}`).join('، ')}</p>` : ''}</details>` : ''}
  ${learn}
  <p class="small muted">إجابات الذكاء الاصطناعي إرشادية ولا تغني عن معاينة الطبيب البيطري أو المهندس الزراعي. اقرأ نشرة الدواء أو المبيد والتزم بها، وفي الحالات الطارئة أو عند الاشتباه بمرض معدٍ اتصل بالطبيب البيطري الرسمي في منطقتك فورًا.</p>
  ${S.me?.role === 'admin' || isOps() ? `<details class="card" open><summary><b>إدارة الفريق</b></summary>
    <p class="small">${R.ready ? 'يعمل الآن.' : R.on ? 'متوقف: لم يُضبط مفتاح ANTHROPIC_API_KEY على الخادم.' : 'أوقفته الإدارة.'} ${R.voice ? `الصوت الطبيعي مفعّل (${esc(R.voice.provider)})، ولكل عضو صوته.` : 'الصوت من المتصفح (لم يُضبط مزوّد صوت على الخادم).'}
    ${R.stats ? `ردود آخر 24 ساعة: ${R.stats.today.map((x) => `${esc(R.members[x.member]?.name)} ${x.n}`).join('، ') || '0'}. مستخدمون في 30 يومًا: ${R.stats.users}. التقييم: ${R.stats.ratings.map((x) => `${esc(R.members[x.member]?.name)} 👍${x.up} 👎${x.down}`).join('، ') || 'لا تقييمات'}.` : ''} المحادثات خاصة بأصحابها، إلا ما حوّله الدلال لخدمة العملاء.</p>
    ${S.me?.role === 'admin' ? `<button type="button" class="btn sm ${R.on ? 'ghost' : ''}" data-act="teamToggle" data-id="${R.on ? 0 : 1}">${R.on ? 'إيقاف الفريق مؤقتًا' : 'تشغيل الفريق'}</button>
    <form data-form="teamNames" class="grid2" style="margin-top:10px">${ord.map((k) => `<label>اسم ${esc(R.members[k].role)}<input name="${k}" maxlength="30" value="${esc(R.members[k].name)}"></label>`).join('')}<button class="btn">احفظ الأسماء</button></form>
    <h3>الصور</h3><div class="row" style="flex-wrap:wrap;gap:12px">${ord.map((k) => `<form data-form="teamPhoto" data-id="${k}" class="card" style="margin:0;text-align:center;min-width:180px"><img src="${av(k)}" alt="" width="72" height="72" style="border-radius:50%;object-fit:cover"><br><span class="small">${esc(R.members[k].role)}</span>
      <input name="f" type="file" accept="image/*" required style="margin:6px 0"><button class="btn sm">غيّر الصورة</button>${R.members[k].photo ? ` <button type="button" class="linkbtn" data-act="teamPhotoReset" data-id="${k}">الصورة الأصلية</button>` : ''}</form>`).join('')}</div>` : ''}</details>` : ''}</div>`;
};


// ───────── «احجز بيعك» ─────────
const STG_TONE = { new: 'warn', contacted: 'info', assessing: 'info', assessed: 'info', listed: 'ok', sold: 'ok', unsold: '', cancelled: 'bad' };
const opts = (o, sel) => Object.entries(o).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${v}</option>`).join('');
const govOpts = (gs, sel) => `<option value="">اختر</option>${gs.map((g) => `<option ${g === sel ? 'selected' : ''}>${g}</option>`).join('')}`;
const bookFields = (r, b = {}) => `<label>نوع البيع<select name="sale_type" required>${opts(r.sale_types, b.sale_type)}</select></label>
    <label>ماذا تبيع<select name="category" required>${opts(r.categories, b.category ?? 'livestock')}</select></label>
    <label>نوع المواشي (للمواشي)<select name="species"><option value="">—</option>${opts(SPECIES, b.species)}</select></label>
    <label>العدد أو الكمية<input name="quantity" required maxlength="60" value="${esc(b.quantity ?? '')}" placeholder="مثال: 120 رأسًا، أو 30 طنًا"></label>
    <label>المحافظة<select name="governorate" required>${govOpts(r.governorates, b.governorate)}</select></label>
    <label>القرية أو المنطقة<input name="village" maxlength="80" value="${esc(b.village ?? '')}"></label>
    <label>الموعد الذي تفضله<input name="preferred" maxlength="80" value="${esc(b.preferred ?? '')}" placeholder="مثال: بعد العيد، أو أي يوم صباحًا"></label>
    <label class="full">ملاحظات<input name="note" maxlength="500" value="${esc(b.note ?? '')}" placeholder="السلالة، الحالة، أي شيء يفيد المقيّم"></label>`;
const bookBody = (f) => ({ sale_type: f.sale_type.value, category: f.category.value, species: f.species.value || null, quantity: f.quantity.value, governorate: f.governorate.value,
  village: f.village.value, preferred: f.preferred.value, note: f.note.value, ...(f.seller_name ? { seller_name: f.seller_name.value, phone: f.phone.value } : {}) });
const bookLine = (b) => `<div class="row between"><b>حجز رقم ${b.id}: ${esc(b.sale_type_label)}</b><span class="tag ${STG_TONE[b.stage] || ''}">${b.stage_label}</span></div>
  <div class="small" style="margin-top:4px">${esc(b.category_label)}${b.species ? `، ${SPECIES[b.species]}` : ''}، ${esc(b.quantity)}، ${esc(b.governorate)}${b.village ? `، ${esc(b.village)}` : ''}</div>
  <div class="small muted">${esc(b.seller_name)}، <bdi dir="ltr">${esc(b.phone)}</bdi>${b.preferred ? `، يفضّل: ${esc(b.preferred)}` : ''}</div>
  ${b.assessor_name ? `<div class="small">المقيّم: <b>${esc(b.assessor_name)}</b> (${esc(b.assessor_cert)})${b.assessor_phone ? `، <bdi dir="ltr">${esc(b.assessor_phone)}</bdi>` : ''}</div>` : ''}
  ${b.sale_date ? `<div class="small">موعد البيع: <b>${esc(b.sale_date)}</b></div>` : ''}${b.note ? `<div class="small muted">${esc(b.note)}</div>` : ''}
  ${b.cancel_reason ? `<div class="small muted">سبب الإلغاء: ${esc(b.cancel_reason)}</div>` : ''}${b.auction_id ? `<div class="small"><a href="#/auctions/${b.auction_id}">صفحة العرض رقم ${b.auction_id}</a></div>` : ''}`;
const assessForm = (b, dcs) => { const live = b.category === 'livestock';
  return `<details class="card" style="margin-top:8px" open><summary><b>ارفع بيانات المعاينة</b></summary><form data-form="bookAssess" data-id="${b.id}" data-cat="${b.category}" class="f" style="margin-top:8px">
    <label class="full">عنوان العرض<input name="title" required maxlength="80" placeholder="مثال: كباش عواس للتربية"></label>
    <label>طريقة البيع<select name="mode"><option value="fixed">سعر ثابت</option><option value="auction">مزاد</option></select></label>
    <label>التسعير<select name="price_basis">${live ? '<option value="head">بالرأس</option><option value="kg">بالكيلو قائمًا</option><option value="lot">الدفعة كاملة</option>' : '<option value="ton">بالطن</option><option value="bag">بالكيس</option><option value="lot">الدفعة كاملة</option>'}</select></label>
    <label>${live ? 'عدد الرؤوس' : 'الكمية'}<input name="quantity" type="number" min="${live ? 1 : 0.001}" step="${live ? 1 : 0.001}" required></label>
    ${live ? `<label>السلالة<input name="breed" maxlength="40"></label><label>الجنس<select name="sex">${opts(SEX, 'mixed')}</select></label>
      <label>العمر بالأشهر<input name="age_months" type="number" min="1" max="300"></label><label>متوسط وزن الرأس (كغ)<input name="avg_weight_kg" type="number" min="1" max="1500"></label>
      <label class="full">الحالة الصحية والتحصين<input name="health_note" maxlength="200"></label>` : '<label>الوحدة<input name="unit" required maxlength="20" placeholder="طن، كيس، قطعة"></label><label>وزن الكيس (كغ، للكيس)<input name="bag_weight_kg" type="number" min="1"></label>'}
    <label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>
    <label>السعر الذي طلبه البائع (أو سعر البدء)<input name="start_price" type="number" min="0.01" step="0.01" required></label>
    <label>الزيادة في المزاد<input name="min_increment" type="number" min="0.01" step="0.01"></label>
    <label>المدة<select name="hours"><option value="24">٢٤ ساعة</option><option value="72" selected>٣ أيام</option><option value="168">أسبوع</option></select></label>
    <label>مركز التسليم<select name="center_id">${dcs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>مكان البضاعة للمعاينة<input name="location" required value="${esc([b.village, b.governorate].filter(Boolean).join('، '))}"></label>
    <label>موعد المعاينة<input name="inspection_at" required placeholder="مثال: يوميًا بعد العصر"></label>
    <p class="full small muted">يُنشأ العرض باسم البائع وينتظر اعتماد التشغيل. بعدها ارفع الصور والفيديو والشهادة البيطرية أو شهادة الميزان من صفحة العرض. واملأ نموذج التقييم الورقي المناسب وصوّره مع الوثائق.</p>
    <div class="full"><button class="btn">أنشئ العرض</button></div></form></details>`; };

V.book = async () => {
  if (!S.me) return needLogin('سجّل الدخول لتحجز بيعك');
  const r = await api('GET', '/api/bookings'), as = r.assessor;
  const dcs = as || can('admin', 'ops') ? (await api('GET', '/api/feed/centers')).filter((c) => !c.owner_id) : [];
  const mine = r.bookings.filter((b) => b.seller_id === S.me.id), jobs = r.bookings.filter((b) => b.mine_as_assessor);
  return `<div><h1>احجز بيعك</h1><p class="lead">لا تعرف كيف تعرض، أو عندك قطيع كبير؟ احجز، ونتصل بك، ويعاين مقيّم معتمد بضاعتك ويعرضها عنك. ${can('admin', 'ops') ? '<a href="#/admin" data-act="admTab" data-id="bookings">كل الحجوزات في الإدارة</a>' : ''}</p></div>
  ${jobs.length ? `<h2>حجوزات أُسندت إليك (${esc(as?.name || '')}، اعتماد ${esc(as?.cert_no || '')})</h2>${jobs.map((b) => `<div class="card">${bookLine(b)}${b.stage === 'assessing' ? assessForm(b, dcs) : ''}</div>`).join('')}` : ''}
  <form data-form="bookNew" class="card f"><h2 class="full" style="margin:0">طلب حجز جديد</h2>
    <label>اسمك<input name="seller_name" required maxlength="80" value="${esc(S.me.name || '')}"></label>
    <label>جوالك ليتصل بك الفريق<input name="phone" required maxlength="30" value="${esc(S.me.phone || '')}" dir="ltr"></label>
    ${bookFields(r)}
    <p class="full small muted">التربية وسوق الحلال للمواشي فقط. الرسوم حسب <a href="#/fees">جدول الرسوم</a> ونوع البيع، ولا تُدفع إلا إذا بيعت بضاعتك.</p>
    <div class="full"><button class="btn">أرسل الحجز</button></div></form>
  <h2>حجوزاتي</h2>${mine.length ? mine.map((b) => `<div class="card">${bookLine(b)}${['new', 'contacted', 'assessing'].includes(b.stage) ? `<button type="button" class="btn sm ghost" style="margin-top:8px" data-act="bookCancel" data-id="${b.id}">ألغِ الحجز</button>` : ''}</div>`).join('') : '<div class="card empty">لا حجوزات بعد.</div>'}`;
};

V.fees = async () => {
  const f = await api('GET', '/api/fees'), s = f.schedule, mk = f.market_bps;
  const mkLine = mk == null ? 'نسبة السوق' : `نسبة السوق <span class="num">${nf.format(mk / 100)}%</span>`;
  const tiers = (x) => x.tiers.length ? x.tiers.map((t, i) => `<div class="tk"><span>${i === 0 ? 'حتى' : t.upto == null ? 'أكثر من' : 'حتى'} <span class="num">${t.upto ?? x.tiers[i - 1]?.upto ?? ''}</span> رأس في العرض</span><b>${feeAmt(t)} للرأس</b></div>`).join('') : `<div class="tk"><span>المواشي التجارية</span><b>${mkLine}</b></div>`;
  return `<div><h1>رسوم البيزار</h1><p class="lead">ما يدفعه البائع عند البيع، وما لا يدفعه.</p></div>
  <div class="card"><h2>القواعد</h2><ul class="small" style="line-height:2">
    <li><b>البائع وحده يدفع</b> رسوم البيع، وتُخصم من ثمنه عند سداد المشتري. المشتري لا يدفع رسمًا للمنصة.</li>
    <li><b>العرض الذي لا يُباع لا رسم عليه</b>، ويمكن إعادة طرحه مجانًا. الرسم الوحيد غير المرتبط بالبيع هو تمييز العرض إن طلبه البائع.</li>
    ${s?.cap_bps != null ? `<li><b>للرسم حد أعلى</b>: لا يتجاوز <span class="num">${nf.format(s.cap_bps / 100)}%</span> من ثمن الأمر مهما كان.</li>` : ''}
    <li>الرسم يُثبَّت على أمر البيع وقت إنشائه، وأي تعديل في الجدول يسري على الأوامر اللاحقة فقط.</li></ul></div>
  ${!f.active || !s ? `<div class="card"><p>${mk == null ? 'الرسوم تظهر للبائع في أمر التسوية.' : `يُطبَّق الآن ${mkLine} من ثمن البيع على السوق والمزادات والمواشي.`}</p></div>` : `
  ${Object.entries(f.groups).map(([g, name]) => `<div class="card"><h2>${name}</h2>${tiers(s.live[g])}
    <div class="tk"><span>مواشي التربية والسلالات</span><b>${s.live[g].stud.USD != null || s.live[g].stud.SYP != null ? `${feeAmt(s.live[g].stud)} للرأس` : mkLine}</b></div>
    <div class="tk"><span>البيع من سوق حلال مربوط بالتطبيق</span><b>${s.live[g].yard.USD != null || s.live[g].yard.SYP != null ? `${feeAmt(s.live[g].yard)} للرأس` : mkLine}</b></div></div>`).join('')}
  <div class="card"><h2>الحبوب والأعلاف والزيت والذبائح والمعدات</h2><p class="small muted">نسبة من ثمن البيع، لا تُدفع إلا إذا بيع العرض.</p>
    ${Object.entries(f.goods).map(([k, name]) => `<div class="tk"><span>${name}</span><b>${s.goods[k].bps == null ? mkLine : `<span class="num">${nf.format(s.goods[k].bps / 100)}%</span>${s.goods[k].min.USD != null || s.goods[k].min.SYP != null ? `، بحد أدنى ${feeAmt(s.goods[k].min)}` : ''}`}</b></div>`).join('')}</div>
  <div class="card"><h2>تمييز العرض</h2><p>${s.feature.USD != null || s.feature.SYP != null ? `${feeAmt(s.feature)} للعرض الواحد. يظهر العرض المميّز أول القائمة، ويُدفع الرسم عند التمييز ولا يُرد، ولا ينتقل التمييز إلى إعادة الطرح.` : 'غير متاح الآن.'}</p></div>`}`;
};

V.auctionNew = async () => {
  if (!S.me) return needLogin();
  const fixed = S.sellMode === 'fixed', fee = (await api('GET', '/api/market/commission')).bps, dcs = (await api('GET', '/api/feed/centers')).filter((c) => !c.owner_id), tr = await api('GET', '/api/transport');
  return `<div><h1>بع بسرعة</h1><p class="lead">يُراجَع العرض ثم يُنشر، وتبدأ مدته من لحظة الاعتماد.</p></div>
  <fieldset class="types" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))"><legend>طريقة البيع</legend>
    <label class="type"><input type="radio" name="sellMode" value="auction" ${fixed ? '' : 'checked'} data-sell><span class="mark">${ic('gavel')}</span><span><b>مزاد</b><span class="muted small">تحدد سعر البداية والمدة، ويرسو على أعلى عرض.</span></span></label>
    <label class="type"><input type="radio" name="sellMode" value="fixed" ${fixed ? 'checked' : ''} data-sell><span class="mark feed">${ic('slip')}</span><span><b>بيع عادي بسعر ثابت</b><span class="muted small">تحدد السعر، ويشتري المشتري الكمية التي يريدها مباشرة.</span></span></label></fieldset>
  <form class="card f" data-form="auctionNew" data-mode="${fixed ? 'fixed' : 'auction'}">
    <label class="full">اسم السلعة<input name="title" required maxlength="80" placeholder="مثال: شعير علفي نظيف"></label>
    <label>الصنف<select name="category">${['grain', 'feed', 'other'].map((c) => `<option value="${c}">${CAT[c]}</option>`).join('')}</select><span class="small muted">للمواشي: <a href="#/livestock/new">أضف مواشيك من قسم المواشي</a>. ولزيت الزيتون: <a href="#/oil/new">أضف زيتك</a></span></label>
    <label>أساس السعر<select name="price_basis">${Object.entries(BASIS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label>الكمية<input name="quantity" type="number" step="0.001" min="0.001" required></label>
    <label>الوحدة<input name="unit" required placeholder="طن / كيس / دفعة"></label>
    <label>وزن الكيس (كغ)، للبيع بالكيس<input name="bag_weight_kg" type="number" min="1"></label>
    <label>العملة<select name="currency"><option>USD</option><option>SYP</option></select></label>
    <label>${fixed ? 'السعر' : 'سعر البداية'}<input name="start_price" type="number" step="0.01" min="0.01" required></label>
    ${fixed ? '' : `<label>الزيادة المطلوبة<input name="min_increment" type="number" step="0.01" min="0.01" required></label>
    <label>الحد الأدنى للبيع (اختياري، لا يظهر للمزايدين)<input name="reserve_price" type="number" step="0.01" min="0.01"></label>`}
    <label>${fixed ? 'مدة العرض' : 'مدة المزاد'}<select name="hours">${fixed ? '<option value="72">٣ أيام</option><option value="168" selected>أسبوع</option><option value="336">أسبوعان</option>' : '<option value="2">ساعتان</option><option value="6">٦ ساعات</option><option value="24" selected>٢٤ ساعة</option>'}</select></label>
    <label>مكان البضاعة الآن، للمعاينة<input name="location" required></label>
    <label>مركز التسليم<select name="center_id" required>${dcs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select><span class="small muted">تسلّم بضاعتك للمركز، ومنه يستلم المشتري.</span></label>
    ${tr.mode !== 'off' && tr.villages.length ? `<label>نقل بضاعتي إلى المركز<select name="origin_village_id"><option value="">أسلّمها بنفسي في المركز</option>${tr.villages.map((v) => `<option value="${v.id}">تنقلها البيزار من ${esc(v.name)}، ${esc(v.center)}</option>`).join('')}</select><span class="small muted">أجرة النقل تُخصم من ثمن بيعك. القرية يجب أن تتبع مركز التسليم المختار.</span></label>` : ''}
    <label class="full row" style="gap:8px"><input type="checkbox" name="urgent" style="width:22px;height:22px"> <span><b>بيع مستعجل</b>: يُبلَّغ أقرب الجزارين والتجار في منطقتك فور اعتماد العرض، ويظهر أول السوق.</span></label>
    <label>موعد المعاينة<input name="inspection_at" required placeholder="مثال: الاستلام غدًا ٨ صباحًا"></label>
    <p class="full small muted">${feeNote(fee)} بعد إرسال العرض ارفع الصور والفيديو من صفحته.</p>
    <div class="full"><button class="btn">أرسل للاعتماد</button></div>
  </form>`;
};

// ───────── وثائق العرض: الشهادة البيطرية وشهادة الميزان ─────────
const DOCK = { vet: 'الشهادة البيطرية', weigh: 'شهادة الميزان' };
function auctionDocsCard(a, docs, canUp) {
  const { docs: list = [], required = [] } = docs || {};
  if (!list.length && !required.length && !canUp) return '';
  const missing = required.filter((k) => !list.some((x) => x.kind === k));
  const day = new Date().toISOString().slice(0, 10);
  const row = (x) => `<li class="adoc"><span class="tag ${x.kind === 'vet' ? 'info' : 'ok'}">${DOCK[x.kind]}</span><span>رقم <b class="num" dir="ltr">${esc(x.cert_no)}</b>، ${esc(x.issuer)}، بتاريخ <span class="num">${esc(x.issued_date)}</span>${x.weight_g ? `، الوزن الصافي ${kgOf(x.weight_g)}` : ''}</span><a class="pf-doc" href="${x.url}" target="_blank" rel="noopener">${ic('slip')}<span>اعرض الوثيقة</span></a>
    ${can('admin', 'ops') || (S.me?.id === a.seller_id && a.status === 'pending') ? `<button class="lnk bad small" data-act="adocDel" data-id="${x.id}">احذف</button>` : ''}</li>`;
  const kinds = [...new Set([...required, 'vet', 'weigh'])].filter((k) => a.category === 'livestock' || k === 'weigh');
  const form = canUp ? `<details class="pf-add" ${missing.length ? 'open' : ''}><summary>ارفع وثيقة</summary><form class="f" data-form="adocUp" data-id="${a.id}">
    <label>الوثيقة<select name="kind">${kinds.map((k) => `<option value="${k}" ${k === missing[0] ? 'selected' : ''}>${DOCK[k]}</option>`).join('')}</select></label>
    <label>رقم الشهادة أو الوصل<input name="no" required maxlength="60"></label><label>الطبيب البيطري أو الميزان<input name="issuer" required maxlength="120" placeholder="د. ... / ميزان مركز منبج"></label>
    <label>التاريخ<input name="date" type="date" required value="${day}"></label><label>الوزن الصافي كغ (لشهادة الميزان)<input name="weight" type="number" min="0" step="0.1"></label>
    <label class="full">صورة الوثيقة أو PDF<input name="file" type="file" required accept="image/jpeg,image/png,image/webp,application/pdf"></label>
    <div class="full"><button class="btn sm">ارفع الوثيقة</button> <span class="muted small">صادرة خلال آخر 30 يومًا. يراها كل من يتصفح العرض.</span></div></form></details>` : '';
  const vetForm = a.category === 'livestock' && canUp ? `<a class="btn sm ghost" href="#/print/vet/${a.id}">${ic('slip')} اطبع نموذج الشهادة البيطرية</a>` : '';
  return `<div class="card adocs"><div class="row between"><h2 style="margin:0">الوثائق</h2>${vetForm}${missing.length ? `<span class="tag warn">ينقص: ${missing.map((k) => DOCK[k]).join(' و')}</span>` : required.length ? '<span class="tag ok">الوثائق المطلوبة مرفوعة</span>' : ''}</div>
    ${missing.length && a.status === 'pending' ? `<p class="small muted">لا يُعتمد العرض ولا يُنشر قبل رفع ${missing.map((k) => DOCK[k]).join(' و')}.</p>` : ''}
    ${list.length ? `<ul class="hlist">${list.map(row).join('')}</ul>` : '<p class="muted small">لم تُرفع وثائق بعد.</p>'}${form}</div>`;
}
V.auction = async (id) => {
  const [a, tr, media, docs] = await Promise.all([api('GET', `/api/auctions/${id}`), api('GET', '/api/transport'), api('GET', `/api/auctions/${id}/media`).catch(() => []), api('GET', `/api/auctions/${id}/docs`).catch(() => ({ docs: [], required: [] }))]);
  const vmax = (await api('GET', '/api/media/settings').catch(() => ({ video_max_s: 60 }))).video_max_s;
  const fees = await api('GET', '/api/fees').catch(() => ({ active: false })), featFee = fees.schedule?.feature?.[a.currency];
  const live = ['pending', 'open'].includes(a.status), isMine = S.me?.id === a.seller_id;
  const feeCard = (isMine || can('admin', 'ops')) && (a.stud || a.yard || a.featured_at || (isMine && live && featFee != null) || (can('admin', 'ops') && a.category === 'livestock' && live)) ? `<div class="card"><h2 style="margin-bottom:8px">الرسوم والتمييز</h2>
    <div class="row">${a.featured_at ? `<span class="tag ok">مميّز منذ ${dt(a.featured_at)}</span>` : ''}${a.stud ? '<span class="tag info">للتربية والسلالات</span>' : ''}${a.yard ? '<span class="tag info">بيع من سوق حلال مربوط</span>' : ''}</div>
    ${isMine && live && !a.featured_at && featFee != null ? `<p class="small muted" style="margin:8px 0">ميّز عرضك ليظهر أول القائمة. الرسم ${money(featFee, a.currency)} يُخصم من محفظتك الآن ولا يُرد، ولا ينتقل التمييز إلى إعادة الطرح.</p><button type="button" class="btn sm" data-act="featureAuc" data-id="${a.id}">ميّز عرضي</button>` : ''}
    ${can('admin', 'ops') && a.category === 'livestock' && live ? `<form data-form="auFlags" data-id="${a.id}" class="row" style="margin-top:8px"><label class="row" style="margin:0;gap:6px"><input type="checkbox" name="stud" ${a.stud ? 'checked' : ''} style="width:20px;height:20px"> للتربية والسلالات</label><label class="row" style="margin:0;gap:6px"><input type="checkbox" name="yard" ${a.yard ? 'checked' : ''} style="width:20px;height:20px"> يُباع من سوق حلال مربوط</label><button class="btn sm ghost">احفظ</button><span class="small muted">يسري على الأوامر التي تنشأ بعد الحفظ.</span></form>` : ''}
    ${can('admin') && a.featured_at ? `<button type="button" class="btn sm danger" style="margin-top:8px" data-act="unfeature" data-id="${a.id}">ألغِ التمييز</button>` : ''}
    <p class="small muted" style="margin:8px 0 0"><a href="#/fees">جدول الرسوم</a></p></div>` : '';
  const near = a.urgent && S.me && (S.me.id === a.seller_id || isStaff()) ? await api('GET', `/api/auctions/${id}/nearby`).catch(() => []) : [];
  const waN = (r) => { let p = String(r.phone || '').replace(/\D/g, ''); if (p.startsWith('00')) p = p.slice(2); else if (p.startsWith('0')) p = '963' + p.slice(1); return p ? `https://wa.me/${p}?text=${encodeURIComponent(`مرحبًا ${r.name}، معك إدارة البيزار. عندنا بيع مستعجل: ${a.title}.`)}` : ''; };
  const nearCard = a.urgent && near.length ? `<div class="card"><div class="row between"><h2 style="margin:0">الأقرب إلى هذا البيع المستعجل</h2><span class="small muted">${near.filter((n) => n.notified).length} أُبلغوا، ${near.filter((n) => n.opened).length} فتحوا العرض</span></div><p class="small muted" style="margin:4px 0 8px">الترتيب بالمنطقة المسجلة: القرية، ثم قرى المركز، ثم المحافظة. ${a.status === 'pending' ? 'يُبلَّغون عند اعتماد العرض.' : ''}</p><div class="scroll"><table><tr><th>الاسم</th><th>النوع</th><th>المكان</th><th>القرب</th><th></th></tr>${near.map((n) => `<tr><td><b>${esc(n.name)}</b></td><td>${TYPES[n.account_type]?.[0] || ''}</td><td>${esc([n.village, n.governorate].filter(Boolean).join('، ') || 'لم يحدد')}</td><td>${n.tier <= 3 ? `<span class="tag ok">${n.tier_label}</span>` : `<span class="small muted">${n.tier_label}</span>`}</td><td>${n.opened ? '<span class="tag ok">فتح العرض</span> ' : n.notified ? '<span class="small muted">أُبلغ</span> ' : ''}${waN(n) ? `<a class="btn sm" href="${waN(n)}" target="_blank" rel="noopener">واتساب</a>` : ''}</td></tr>`).join('')}</table></div></div>` : '';
  const canMedia = S.me && (S.me.id === a.seller_id || can('admin', 'ops')) && a.status !== 'cancelled';
  const docsCard = auctionDocsCard(a, docs, S.me && (S.me.id === a.seller_id || can('admin', 'ops')) && ['pending', 'open'].includes(a.status));
  const gallery = media.length || canMedia ? `<div class="card"><h2 style="margin-bottom:10px">صور وفيديو البضاعة</h2>
    ${media.length ? `<div class="gallery">${media.map((m) => `<figure>${m.kind === 'video' ? `<video controls preload="metadata" playsinline src="${m.url}"></video>` : `<a href="${m.url}" target="_blank" rel="noopener"><img loading="lazy" src="${m.url}" alt="صورة من ${esc(a.title)}"></a>`}${m.status === 'pending' ? `<span class="tag warn">بانتظار مراجعة الإدارة</span>${can('admin', 'ops') ? `<button type="button" class="btn sm" data-act="mediaOk" data-id="${m.id}">اعتمد</button>` : ''}` : ''}${canMedia ? `<button type="button" class="btn sm danger" data-act="mediaDel" data-id="${m.id}">احذف</button>` : ''}</figure>`).join('')}</div>` : '<p class="muted" style="margin:0 0 10px">لا صور ولا فيديو بعد. العرض المصوَّر يُباع أسرع.</p>'}
    ${canMedia ? `<form data-form="mediaUp" data-id="${a.id}" data-vmax="${vmax}" class="row" style="margin-top:10px"><input name="files" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" multiple required aria-label="اختر صورًا أو فيديو" style="flex:1;min-width:200px"><button class="btn sm">ارفع</button><span class="small muted" style="flex-basis:100%">حتى 8 صور (8 ميغابايت للصورة) وفيديوهين، مدة الواحد حتى ${vmax} ثانية (60 ميغابايت للفيديو). يراها كل من يفتح العرض.</span></form>` : ''}</div>` : '';
  const vils = tr.mode === 'off' ? [] : tr.villages.filter((v) => v.center_id === a.center_id);
  const gov = tr.centers.find((c) => c.id === a.center_id)?.governorate, linked = (g) => g && gov && g !== gov && tr.routes.some((r) => r.active && ((r.from_gov === gov && r.to_gov === g) || (r.from_gov === g && r.to_gov === gov)));
  const far = tr.mode === 'off' ? [] : tr.centers.filter((c) => linked(c.governorate));
  const dopts = (x) => [['', 'أستلم من مركز التجميع'], ...vils.map((v) => [`|${v.id}`, `توصيل إلى ${v.name}`]),
    ...far.flatMap((c) => [[`${c.id}|`, `نقل إلى ${c.name}، ${c.governorate}`], ...tr.villages.filter((v) => v.center_id === c.id).map((v) => [`${c.id}|${v.id}`, `نقل إلى ${c.governorate} ثم توصيل إلى ${v.name}`])])]
    .map(([val, label]) => `<option value="${val}" ${val === `${x.dest_center_id ?? ''}|${x.dest_village_id ?? ''}` || (val === '' && !x.dest_center_id && !x.dest_village_id) ? 'selected' : ''}>${esc(label)}</option>`).join('');
  const destName = (x) => [x.dest_center_id && tr.centers.find((c) => c.id === x.dest_center_id)?.name, x.dest_village_id && tr.villages.find((v) => v.id === x.dest_village_id)?.name].filter(Boolean).join('، ');
  const mine = S.me?.id === a.seller_id, o = a.order, open = a.status === 'open', fixed = a.mode === 'fixed';
  const stepQ = a.price_basis === 'ton' ? '0.001' : '1', leftQ = a.remaining_milli / 1000;
  return `${isOil(a) ? '<a href="#/oil">العودة إلى زيت الزيتون</a>' : isLive(a) ? '<a href="#/livestock">العودة إلى المواشي</a>' : '<a href="#/auctions">العودة إلى السوق</a>'}
  <div class="split"><div class="grid">
    <div class="card"><div class="row between">${mark(a.category)}<span class="row">${fixed ? '<span class="tag info">بيع مباشر بسعر ثابت</span>' : ''}${tag(A_ST[a.status])}</span></div><h1 class="title" style="margin:10px 0 12px">${a.urgent ? '<span class="tag warn" style="vertical-align:middle">بيع مستعجل</span> ' : ''}${a.featured_at && a.status === 'open' ? '<span class="tag ok" style="vertical-align:middle">مميّز</span> ' : ''}${esc(a.title)}</h1>
      <dl class="kv"><dt>الصنف</dt><dd>${CAT[a.category] || esc(a.category)}</dd><dt>الكمية</dt><dd>${qty(a.quantity_milli, a.unit)}${a.bag_weight_kg && !isOil(a) ? `، وزن الكيس ${a.bag_weight_kg} كغ` : ''}</dd>
      ${isOil(a) ? `<dt>الزيت</dt><dd><b>${OIL_AGE[a.oil_age] || 'لم يُحدَّد'}</b></dd><dt>الدرجة</dt><dd>${OIL_GRADE[a.oil_grade] || '—'}</dd>${a.oil_acidity != null ? `<dt>الحموضة</dt><dd><bdi class="num" dir="ltr">${acid(a.oil_acidity)}</bdi></dd>` : ''}${a.oil_season ? `<dt>الموسم</dt><dd class="num">${esc(a.oil_season)}</dd>` : ''}${a.oil_press ? `<dt>المعصرة</dt><dd>${esc(a.oil_press)}</dd>` : ''}${a.bag_weight_kg && a.price_basis === 'bag' ? `<dt>وزن ${esc(String(a.unit).startsWith('ال') ? a.unit : 'ال' + a.unit)}</dt><dd><span class="num">${a.bag_weight_kg}</span> كغ</dd>` : ''}` : ''}
      ${a.species ? `<dt>النوع</dt><dd>${SPECIES[a.species]}${a.breed ? `، ${esc(a.breed)}` : ''}</dd><dt>الجنس</dt><dd>${SEX[a.sex]}</dd>${a.age_months ? `<dt>العمر</dt><dd>${ageOf(a.age_months)}</dd>` : ''}${a.avg_weight_kg ? `<dt>متوسط الوزن</dt><dd><span class="num">${a.avg_weight_kg}</span> كغ للرأس</dd>` : ''}${a.health_note ? `<dt>الحالة الصحية</dt><dd>${esc(a.health_note)}</dd>` : ''}` : ''}<dt>أساس السعر</dt><dd>${basisOf(a)}</dd><dt>مكان المعاينة</dt><dd>${esc(a.location || '—')}</dd><dt>التسليم</dt><dd>${a.center_name ? `من ${esc(a.center_name)}${vils.length ? '، أو توصيل إلى قريتك بأجرة' : ''}${far.length ? `. نقل إلى ${far.map((c) => esc(c.governorate)).filter((g, i, l) => l.indexOf(g) === i).join(' و')} بأجرة` : ''}` : 'يُحدَّد مع الإدارة'}</dd><dt>موعد المعاينة</dt><dd>${esc(a.inspection_at || '—')}</dd>
      <dt>البائع</dt><dd>${esc(a.seller_name)} ${starsOf(a.seller_rating)}</dd>${a.opportunity_id ? `<dt>أصل ممول</dt><dd><a href="#/opps/${a.opportunity_id}">الفرصة رقم ${a.opportunity_id}</a></dd>` : ''}
      ${a.reserve_price != null ? `<dt>الحد الأدنى للبيع</dt><dd>${money(a.reserve_price, a.currency)} <span class="muted small">يظهر لك فقط</span></dd>` : a.has_reserve ? '<dt>الحد الأدنى</dt><dd>محدد من البائع</dd>' : ''}</dl></div>
    ${a.live_url && a.status === 'open' ? `<div class="card"><h2 style="margin-bottom:8px">بث مباشر من السوق</h2>${liveFrame(a)}</div>` : ''}${lvCard(a)}${(a.live_url || a.live_push) && a.status === 'open' ? chatPanel(a.id) : ''}
    ${nearCard}${feeCard}${can('admin', 'ops') && a.category === 'livestock' && ['pending', 'open'].includes(a.status) ? `<form data-form="liveSet" data-id="${a.id}" class="card row"><label style="margin:0;flex:1">البث المباشر من السوق<input name="url" value="${esc(a.live_url || '')}" placeholder="https://www.youtube.com/watch?v=…" dir="ltr"></label><button class="btn sm">احفظ</button><span class="small muted">فارغ يزيل البث. يظهر العرض في «مزاد مباشر».</span></form>` : ''}
    ${docsCard}${gallery}
    ${fixed ? '' : `<div class="card"><h2 style="margin-bottom:8px">سجل العروض</h2>
      ${a.bids.length ? `<div class="scroll"><table><tr><th>المزايد</th><th>العرض</th><th>إجمالي الالتزام</th><th>وقت الخادم</th></tr>${a.bids.map((b) => `<tr><td>${b.mine ? '<b>أنت</b>' : esc(b.label)}</td><td>${money(b.amount, a.currency)}</td><td>${money(b.total, a.currency)}</td><td class="small">${dt(b.at)}</td></tr>`).join('')}</table></div>` : '<p class="muted">لا عروض بعد. كن أول من يزايد.</p>'}</div>`}
  </div>
  <div class="side">${fixed ? `<div class="ticket"><h3>${open ? 'قسيمة الشراء' : 'انتهى العرض'}</h3>
      <div class="tk"><span>السعر ${basisOf(a)}</span><b class="big">${money(a.start_price, a.currency)}</b></div>
      <div class="tk"><span>المتاح</span><b>${qty(a.remaining_milli, a.unit)} من ${qty(a.quantity_milli, a.unit)}</b></div>
      <div class="tk"><span>${open ? 'ينتهي العرض خلال' : 'انتهى'}</span><b>${open ? countdown(a.ends_at) : dt(a.ends_at)}</b></div>
      ${open && !mine ? (S.me ? `<form data-form="buy" data-id="${a.id}" data-basis="${a.price_basis}" data-price="${a.price_basis === 'kg' ? a.start_price * a.avg_weight_kg : a.start_price}" data-cur="${esc(a.currency)}" style="margin-top:8px">
        ${a.price_basis === 'lot' ? '<p class="small muted">يُباع دفعة كاملة.</p><input type="hidden" name="q" value="1">' : `<label>الكمية (${esc(a.unit)})</label><div class="stepper"><button type="button" data-act="stepQ" data-id="-1" aria-label="أنقص">−</button><input name="q" type="number" min="${stepQ === '1' ? 1 : 0.001}" max="${leftQ}" step="${stepQ}" value="${Math.min(1, leftQ)}" required aria-label="الكمية"><button type="button" data-act="stepQ" data-id="1" aria-label="زد">+</button></div>`}
        <div class="tk total"><span>${a.price_basis === 'kg' ? 'الإجمالي التقريبي' : 'الإجمالي'}</span><b id="buyTotal">${money(a.price_basis === 'lot' ? a.start_price : Math.round((a.price_basis === 'kg' ? a.start_price * a.avg_weight_kg : a.start_price) * Math.min(1, leftQ)), a.currency)}</b></div>${a.price_basis === 'kg' ? `<p class="small muted" style="margin:6px 0 0">محسوب على متوسط <span class="num">${a.avg_weight_kg}</span> كغ للرأس. الإجمالي النهائي بعد الوزن القائم عند التسليم.</p>` : ''}
        <button class="btn wide" style="margin-top:10px">اشترِ الآن</button><p class="small muted" style="margin:8px 0 0">يُنشأ أمر تسليم وتسوية. تسدّد من «حصصي»، وتستلم من مركز التجميع.</p></form>` : needLogin('سجّل الدخول لتشتري')) : ''}
      ${open && mine ? '<p class="tag info" style="margin-top:10px">هذا عرضك</p>' : ''}
      ${a.status === 'unsold' && (mine || can('admin', 'ops')) ? `<form data-form="relist" data-id="${a.id}" class="row" style="margin-top:10px"><select name="hours" style="width:auto"><option value="72">٣ أيام</option><option value="168">أسبوع</option></select><button class="btn">أعد العرض</button></form>` : ''}
    </div>
    ${a.orders.map((x) => `<div class="card"><div class="row between"><b>أمر التسليم والتسوية رقم ${x.id}</b>${tag(ORD[x.status])}</div><div class="tk"><span>الكمية</span><b>${qty(x.quantity_milli, a.unit)}</b></div>${x.weight_milli ? `<div class="tk"><span>الوزن القائم</span><b>${kgOf(x.weight_milli)}</b></div>` : ''}<div class="tk"><span>الإجمالي</span><b class="big">${x.status === 'awaiting_weight' ? 'بعد الوزن' : money(x.total, x.currency)}</b></div>${x.commission > 0 && (S.me?.id === x.seller_id || isStaff()) ? `<div class="tk"><span>نسبة المنصة، مخصومة من البائع</span><b>− ${money(x.commission, x.currency)}</b></div>` : ''}${trLines({ ...x, dest_village: destName(x) }, S.me?.id)}${S.me?.id === x.buyer_id && ['awaiting_payment', 'awaiting_weight'].includes(x.status) && (vils.length || far.length) ? `<form data-form="delivery" data-id="${x.id}" class="row"><select name="dest" style="width:auto;flex:1;min-width:0" aria-label="طريقة الاستلام">${dopts(x)}</select><button class="btn sm ghost">اعتمد</button></form>` : ''}${S.me?.id === x.buyer_id && x.status === 'awaiting_payment' && x.transport_buyer > 0 ? `<div class="tk total"><span>تدفعه الآن</span><b>${money(x.total + x.transport_buyer, x.currency)}</b></div>` : ''}${a.price_basis === 'kg' && ['awaiting_weight', 'awaiting_payment'].includes(x.status) && can('admin', 'ops', 'warehouse') ? weighForm(x) : ''}
        ${x.status === 'awaiting_payment' && S.me?.id === x.buyer_id ? `<button class="btn wide" data-act="pay" data-id="${x.id}">سدِّد من الرصيد التجريبي</button>` : ''}</div>`).join('')}` : `<div class="ticket"><h3>${open ? 'قسيمة المزايدة' : 'نتيجة المزاد'}</h3>
      <div class="tk"><span>${a.top_amount ? 'أعلى عرض' : 'سعر البداية'} ${basisOf(a)}</span><b class="big">${money(a.top_amount ?? a.start_price, a.currency)}</b></div>
      <div class="tk"><span>${open ? 'يُغلق خلال' : 'أُغلق'}</span><b>${open ? countdown(a.ends_at) : dt(a.ends_at)}</b></div>
      <div class="tk"><span>الزيادة المطلوبة</span><b>${money(a.min_increment, a.currency)}</b></div>
      <div class="tk"><span>عدد العروض</span><b class="num">${a.bid_count}</b></div>
      ${open && !mine ? (S.me ? `<form data-form="bid" data-id="${a.id}" data-basis="${a.price_basis}" data-qty="${a.quantity_milli}" data-cur="${esc(a.currency)}" data-unit="${esc(a.unit)}" style="margin-top:10px">
        <label>عرضك ${basisOf(a)}، وأقل عرض مقبول ${money(a.next_minimum, a.currency)}<input name="amount" type="number" step="0.01" min="${a.next_minimum / 100}" value="${a.next_minimum / 100}" required></label>
        <div class="confirm" hidden></div><button class="btn wide" style="margin-top:10px">راجع المزايدة</button><p class="small muted" style="margin:8px 0 0">بدخولك المزاد يظهر اسمك ورقم جوالك لإدارة البيزار، وقد تتواصل معك على واتساب بخصوصه.</p></form>` : needLogin('سجّل الدخول لتزايد')) : ''}
      ${open && mine ? '<p class="tag info" style="margin-top:10px">هذا عرضك، ولا يمكنك المزايدة عليه</p>' : ''}
      ${a.status === 'unsold' && (mine || can('admin', 'ops')) && !a.opportunity_id ? `<form data-form="relist" data-id="${a.id}" class="row" style="margin-top:10px"><select name="hours" style="width:auto"><option value="2">ساعتان</option><option value="6">٦ ساعات</option><option value="24">٢٤ ساعة</option></select><button class="btn">أعد الطرح</button></form>` : ''}
    </div>
    ${o ? `<div class="card"><div class="row between"><b>أمر التسليم والتسوية رقم ${o.id}</b>${tag(ORD[o.status])}</div><div class="tk"><span>الإجمالي</span><b class="big">${money(o.total, o.currency)}</b></div>
        ${o.status === 'awaiting_payment' && S.me?.id === o.buyer_id ? `<button class="btn wide" data-act="pay" data-id="${o.id}">سدِّد من الرصيد التجريبي</button>` : ''}</div>` : ''}`}
  </div></div>`;
};

const OCATS = [['all', 'الكل', ''], ['sheep', 'مواشٍ', '/assets/cat/sheep.webp'], ['grain', 'حبوب', '/assets/cat/barley.webp'], ['feed', 'أعلاف', '/assets/cat/feed.webp'], ['oil', 'زيت زيتون', '/assets/cat/olive.webp']];
V.opps = async () => {
  const [list, pf, rec] = await Promise.all([api('GET', '/api/opportunities'), S.me ? api('GET', '/api/portfolio/summary').catch(() => null) : null, api('GET', '/api/track-record').catch(() => null)]);
  const strip = pf && pf.totals.invested ? `<a class="sum pfsum" href="#/mine"><div><span>قيمة حصصك اليوم</span><strong>${money(pf.totals.value)}</strong></div><div><span>ربحك أو خسارتك</span><strong>${pnlChip(pf.totals.pnl_bps, pf.totals.pnl)}</strong></div><div><span>حصص قائمة</span><strong class="num">${pf.holdings.filter((h) => h.state === 'confirmed' && h.payout == null).length}</strong></div><div><span>تتابعها</span><strong class="num">${list.filter((o) => o.watching).length}</strong></div></a>` : '';
  const f = S.oppF || 'all', cat = S.oppCat || 'all', FILT = [['all', 'الكل'], ['open', 'المتوفرة'], ['farm', 'ادعم مزارعًا'], ['live', 'المموّلة'], ['done', 'المنتهية'], ['watch', 'أتابعها']];
  const live = ['funded', 'asset_purchased', 'holding', 'listed'], done = ['sold', 'distributed', 'cancelled'];
  const inCat = (o) => cat === 'all' || o.asset.kind === cat;
  const inF = (o, k) => k === 'all' || (k === 'open' && o.status === 'open') || (k === 'live' && live.includes(o.status)) || (k === 'done' && done.includes(o.status)) || (k === 'watch' && o.watching) || (k === 'farm' && o.salam && o.status === 'open');
  const shown = list.filter((o) => inCat(o) && inF(o, f)), sm = rec?.summary;
  const hero = `<section class="ohero"><img src="/assets/cat/barley.webp" alt="" aria-hidden="true"><div class="ohero-in">
    <span class="tag" style="background:var(--lime);color:var(--pine)">حبوب · مواشٍ · أعلاف · زيت زيتون</span>
    <h1>امتلك حصة من محصول البلد وقطيعه</h1><p>شارك في دفعة شعير أو قطيع عواس أو زيت زيتون. المركز يشتري ويرعى ويبيع، وأنت ترى الأوزان والشهادات، وتستلم نصيبك من صافي البيع، ربحًا أو خسارة.</p>
    <div class="row" style="gap:10px;flex-wrap:wrap"><a class="btn lime-b" href="#/record">سجل الأداء</a><button type="button" class="btn ghost-w" data-act="oppF" data-id="farm">ادعم مزارعًا</button>${S.me ? '<a class="btn ghost-w" href="#/mine">حصصي</a>' : ''}</div>
    ${sm?.completed ? `<div class="ohero-n"><div><b class="num">${sm.completed}</b><span>فرص مكتملة</span></div><div><b class="num">${sm.profitable} من ${sm.completed}</b><span>انتهت بربح</span></div>${sm.avg_days ? `<div><b>${daysTxt(sm.avg_days)}</b><span>متوسط مدة الفرصة</span></div>` : ''}</div>` : ''}</div></section>`;
  return `${hero}${strip}
    <div class="ocats" role="group" aria-label="القسم">${OCATS.map(([k, t, img]) => `<button type="button" class="ocat ${cat === k ? 'on' : ''}" aria-pressed="${cat === k}" data-act="oppCat" data-id="${k}">${img ? `<img src="${img}" alt="">` : ''}<span>${t}</span><span class="num">${list.filter((o) => k === 'all' || o.asset.kind === k).length}</span></button>`).join('')}</div>
    <div class="mchips" role="group" aria-label="الحالة">${FILT.filter(([k]) => k !== 'watch' || S.me).map(([k, t]) => `<button type="button" class="chip ${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-act="oppF" data-id="${k}">${t} <span class="num">${list.filter((o) => inCat(o) && inF(o, k)).length}</span></button>`).join('')}</div>
    <div class="grid g3">${shown.map(oppCard).join('') || `<div class="card empty">${f === 'watch' ? 'لا تتابع أي فرصة بعد. افتح فرصة واضغط «تابع».' : f === 'farm' ? 'لا مزارع ينتظر تمويل موسمه الآن. تابعنا، تُنشر الفرص هنا حين تُعتمد.' : 'لا فرص في هذا القسم الآن.'}</div>`}</div>
    <section class="card ohow"><h2>كيف يعمل البيزار</h2><div class="ohow-g">
      <div><img src="/assets/cat/barley.webp" alt="" loading="lazy"><b>اختر فرصة واشترك</b><span>تصلك شهادة ملكية الحصص فور التأكيد.</span></div>
      <div><img src="/assets/cat/corn.webp" alt="" loading="lazy"><b>نشتري ونخزّن</b><span>بفاتورة وشهادة ميزان، في مستودع المركز.</span></div>
      <div><img src="/assets/cat/sheep.webp" alt="" loading="lazy"><b>نرعى ونُثبت</b><span>أوزان وشهادة بيطرية بالصور في صفحة الفرصة.</span></div>
      <div><img src="/assets/cat/olive.webp" alt="" loading="lazy"><b>نبيع ونوزّع</b><span>مزاد في سوق المنصة، ثم صافي البيع إلى محفظتك.</span></div></div>
      <p class="small muted" style="margin:10px 0 0">الصور توضيحية للأقسام. صور كل أصل الحقيقية في صفحة فرصته، قسم «إثبات الأصل».</p></section>`;
};

// ───────── سجل الأداء: كل فرصة انتهت بنتيجتها الفعلية ─────────
V.record = async () => {
  const { rows, summary: s } = await api('GET', '/api/track-record');
  const pct = (bps) => (bps == null ? '—' : `<span class="num" dir="ltr">${bps > 0 ? '+' : bps < 0 ? '−' : ''}${nf.format(Math.abs(bps) / 100)}%</span>`);
  const cls = (bps) => (bps > 0 ? 'up' : bps < 0 ? 'down' : 'flat');
  const dist = rows.filter((r) => r.status === 'distributed'), max = Math.max(1, ...dist.map((r) => Math.abs(r.return_bps)));
  const bars = dist.length ? `<section class="card"><h2>نتيجة كل فرصة</h2><p class="muted small">ما عاد للحصة بعد المصاريف الفعلية ورسوم المنصة، مقارنة بسعر الاشتراك.</p>
    <div class="rbars">${[...dist].reverse().map((r) => `<a class="rbar ${cls(r.return_bps)}" href="#/opps/${r.id}"><span class="rb-n">${esc(r.title)}</span><span class="rb-t"><i style="width:${Math.max(2, Math.round((Math.abs(r.return_bps) / max) * 100))}%"></i></span><b class="chg ${cls(r.return_bps)}">${pct(r.return_bps)}</b></a>`).join('')}</div></section>` : '';
  const row = (r) => `<a class="rrow" href="#/opps/${r.id}">${mark(r.kind)}<div class="rr-t"><b>${esc(r.title)}</b><span class="muted small"><span class="num" dir="ltr">${esc(r.code)}</span>، ${r.status === 'sold' ? 'بيع الأصل في' : r.status === 'cancelled' ? 'أُلغيت في' : 'انتهت في'} ${dday(r.ended_at)}، <span class="num">${r.days}</span> يومًا، <span class="num">${r.proofs}</span> إثباتات</span></div>
    <div class="rr-c"><span class="muted small">سعر الحصة</span><b class="num">${moneyShort(r.share_price, r.currency)}</b></div>
    <div class="rr-c"><span class="muted small">${r.status === 'sold' ? 'صافي متوقع للحصة' : 'عاد للحصة'}</span><b class="num">${moneyShort(r.per_share, r.currency)}</b></div>
    <div class="rr-c"><span class="muted small">النتيجة</span>${r.status === 'cancelled' ? '<span class="tag">أُعيدت المبالغ</span>' : `<b class="chg ${cls(r.return_bps)}">${pct(r.return_bps)}</b>`}${r.status === 'sold' ? '<small class="muted">بانتظار التوزيع</small>' : ''}</div>
    <div class="rr-c"><span class="muted small">المشاركون</span><b class="num">${r.participants || '—'}</b></div></a>`;
  return `<div class="head"><div><h1>سجل الأداء</h1><p class="lead">كل فرصة انتهت على البيزار بنتيجتها الفعلية بعد المصاريف ورسوم المنصة، الرابحة منها والخاسرة. افتح أي فرصة لترى فواتيرها وأوزانها ومعايناتها.</p></div><a class="btn ghost" href="#/opps">فرص الحصص</a></div>
    <div class="sum rsum"><div><span>العائد على كل ما استُثمر في الفرص المكتملة</span><strong class="chg ${cls(s.return_bps)} big">${pct(s.return_bps)}</strong><small>${s.invested ? `استُثمر ${moneyShort(s.invested)} وعاد ${moneyShort(s.paid)}` : 'لا فرص مكتملة بعد'}</small></div>
      <div><span>فرص مكتملة</span><strong class="num">${s.completed}</strong><small>رابحة ${s.profitable}، خاسرة ${s.losing}${s.cancelled ? `، ملغاة ${s.cancelled}` : ''}</small></div>
      <div><span>متوسط مدة الفرصة</span><strong class="num">${s.avg_days ?? '—'}${s.avg_days ? ' يومًا' : ''}</strong><small>من اكتمال التمويل إلى التوزيع</small></div>
      <div><span>أفضل نتيجة</span><strong class="chg ${cls(s.best)} big">${pct(s.best)}</strong><small>أسوأ نتيجة ${pct(s.worst)}. فرص قائمة الآن ${s.active}، فيها ${moneyShort(s.active_capital)}</small></div></div>
    ${bars}
    <section class="card"><h2>الفرص المنتهية</h2><div class="rlist">${rows.map(row).join('') || '<p class="muted">لم تنتهِ أي فرصة بعد.</p>'}</div></section>
    <p class="muted small">النتائج السابقة لا تضمن نتائج مستقبلية. كل فرصة تحمل ربحًا أو خسارة حسب سعر بيع الأصل ومصاريفه.</p>`;
};

// ───────── إثبات وجود الأصل: فواتير وأوزان ومعاينات دورية بصورها ─────────
const PF_KINDS = [['purchase', 'فاتورة وشراء'], ['weigh', 'وزن وشهادة ميزان'], ['vet', 'شهادة بيطرية'], ['inspect', 'معاينة دورية'], ['count', 'جرد وعدّ'], ['sale', 'بيع وتسليم'], ['other', 'تحديث']];
const kgTxt = (g) => `${nf.format(Math.round(g / 100) / 10)} كغ`;
const dday = (ms) => new Date(ms).toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'short', year: 'numeric' });
const ago = (ms) => { const d = Math.floor((Date.now() - ms) / 86_400_000); return d <= 0 ? 'اليوم' : d === 1 ? 'أمس' : d === 2 ? 'قبل يومين' : d <= 10 ? `قبل ${d} أيام` : `قبل ${d} يومًا`; };
function proofItem(p) {
  const files = p.files.map((f) => f.kind === 'image' ? `<a class="pf-img" href="${f.url}" target="_blank" rel="noopener"><img src="${f.url}" alt="${esc(p.title)}" loading="lazy"></a>`
    : f.kind === 'video' ? `<video class="pf-vid" src="${f.url}" controls preload="metadata" playsinline></video>`
    : `<a class="pf-doc" href="${f.url}" target="_blank" rel="noopener">${ic('slip')}<span>مستند PDF</span></a>`).join('');
  return `<li class="pf-it"><span class="pf-dot" aria-hidden="true"></span><div class="pf-b">
    <div class="pf-h"><span class="tag info">${esc(p.kind_name)}</span><b>${esc(p.title)}</b><time class="muted small">${dday(p.at)}</time>${can('admin', 'ops') ? `<button class="lnk bad small" data-act="proofDel" data-id="${p.id}">احذف</button>` : ''}</div>
    ${p.note ? `<p>${esc(p.note)}</p>` : ''}${p.readings ? `<div class="pf-r num">${esc(p.readings)}</div>` : ''}${files ? `<div class="pf-files">${files}</div>` : ''}</div></li>`;
}
function proofCard(o, pf) {
  if (!pf) return '';
  const s = pf.summary, it = pf.items;
  const tile = (t, v, sub) => `<div class="pf-t"><span>${t}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const avg = s.count && s.weight && s.count.n ? ` (المتوسط ${kgTxt(s.weight.g / s.count.n)})` : '';
  const sum = it.length ? `<div class="pf-sum">${tile('آخر تحديث', ago(s.last_at), dday(s.last_at))}${s.count ? tile('آخر عدّ', nf.format(s.count.n), dday(s.count.at)) : ''}${s.weight ? tile('آخر وزن', kgTxt(s.weight.g), `${dday(s.weight.at)}${avg}`) : ''}${tile('الملفات', nf.format(s.images + s.videos + s.docs), `صور ${s.images}، فيديو ${s.videos}، مستندات ${s.docs}`)}</div>` : '';
  const list = it.length ? `<ol class="pf-list">${it.slice(0, 4).map(proofItem).join('')}</ol>${it.length > 4 ? `<details class="pf-more"><summary>التحديثات الأقدم (${it.length - 4})</summary><ol class="pf-list">${it.slice(4).map(proofItem).join('')}</ol></details>` : ''}`
    : `<p class="muted">لا تحديثات بعد. يرفع فريق التشغيل هنا فاتورة الشراء ووصل الميزان، ثم الأوزان والمعاينات الدورية بالصور حتى البيع.</p>`;
  const form = can('admin', 'ops', 'warehouse') && o.status !== 'draft' ? `<details class="pf-add"><summary>أضف تحديثًا للأصل</summary><form class="f" data-form="proofNew" data-id="${o.id}">
    <label>النوع<select name="kind" required>${PF_KINDS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label><label>العنوان<input name="title" required maxlength="120" placeholder="الوزن الأسبوعي"></label>
    <label>العدد (اختياري)<input name="count" type="number" min="0" step="1" placeholder="رؤوس، أكياس، تنكات"></label><label>الوزن الكلي كغ (اختياري)<input name="weight_kg" type="number" min="0" step="0.1"></label>
    <label class="full">ملاحظة<textarea name="note" rows="2" maxlength="1500" placeholder="ما الذي عوين؟ الحالة، الرطوبة، النفوق..."></textarea></label>
    <label class="full">صور أو فيديو أو PDF<input name="files" type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,application/pdf"></label>
    <div class="full"><button class="btn">انشر التحديث</button> <span class="muted small">يصل إشعار لكل من يملك حصة أو يتابع الفرصة.</span></div></form></details>` : '';
  const hasDoc = (k) => it.some((p) => p.kind === k && p.files.length);
  const need = [['weigh', 'شهادة الميزان'], ...(o.asset.kind === 'sheep' ? [['vet', 'الشهادة البيطرية']] : [])];
  const docs = `<div class="pf-docs">${need.map(([k, t]) => `<span class="tag ${hasDoc(k) ? 'ok' : 'warn'}">${hasDoc(k) ? '✓' : '✗'} ${t}</span>`).join('')}<span class="muted small">وثائق لازمة قبل توزيع الحصيلة على المشاركين</span></div>`;
  return `<section class="card oproof"><div class="row between"><h2>إثبات الأصل</h2><span class="muted small">من فريق التشغيل، بالتاريخ</span></div>${docs}${sum}${list}${form}</section>`;
}
V.opp = async (id) => {
  const [o, mk, pf] = await Promise.all([api('GET', `/api/opportunities/${id}`), api('GET', `/api/opportunities/${id}/listings`), api('GET', `/api/opportunities/${id}/proofs`).catch(() => null)]); S.opp = o;
  const a = o.asset, c = o.currency, idx = FLOW.indexOf(o.status), spent = o.expenses.reduce((t, e) => t + e.amount, 0);
  const canJoin = o.status === 'open' && o.available_shares > 0;
  const v = o.value, live = v.basis !== 'cost', series = v.series.map((x) => x.per_share);
  // للإدارة: ربط الفرصة بصنف من النشرة لتُحسب قيمة الحصة يوميًا
  const bulItems = can('admin', 'ops') ? (S.bul || await api('GET', '/api/bulletin')).markets.flatMap((m) => m.items.map((i) => [i.id, `${i.name}، ${mName(m)} (${i.unit})`])) : [];
  const linkForm = can('admin', 'ops') ? `<details class="card admlink"><summary>للإدارة: قيمة الحصة من صنف النشرة</summary><form class="row" data-form="oppLink" data-id="${o.id}" style="gap:8px;align-items:end;margin-top:10px"><label style="flex:2">الصنف<select name="item"><option value="">بلا ربط (القيمة = سعر الاشتراك)</option>${bulItems.map(([id, t]) => `<option value="${id}" ${id === o.bulletin_item_id ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    <label style="flex:1">كمية الأصل بوحدة الصنف<input name="units" type="number" step="0.001" min="0" value="${o.value_units_milli ? o.value_units_milli / 1000 : ''}" placeholder="مثل 1260 كغ أو 15 طن"></label><button class="btn sm">احفظ الربط</button></form></details>` : '';
  const dshort = (ms) => new Date(ms).toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'short' });
  const feeEst = o.est_sale != null ? Math.round((o.est_sale * o.fee_bps) / 10000) : null;
  const netEstShare = o.est_sale != null ? Math.round((o.est_sale + o.shares_total * o.share_price - o.asset_cost - o.est_expenses - feeEst) / o.shares_total) : null;
  const stat = (t, val, sub = '') => `<div class="ost"><span>${t}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;

  // ① الواجهة: المعرض وبطاقة الملخص
  const gal = o.gallery?.length ? o.gallery : [{ kind: 'image', url: catImg(o), ill: true }];
  const pct = Math.round((o.confirmed_shares / o.shares_total) * 100), done = ['sold', 'distributed'].includes(o.status);
  const hero = `<section class="ohero2"><div class="ogal"><div class="ogal-main">${gal[0].kind === 'video' ? `<video src="${gal[0].url}" controls preload="metadata"></video>` : `<img src="${gal[0].url}" alt="${esc(gal[0].title || o.title)}">`}${gal[0].ill ? '<span class="oc-ill">صورة توضيحية للصنف، صور الأصل الحقيقية في «إثبات الأصل»</span>' : ''}</div>
      ${gal.length > 1 ? `<div class="ogal-th">${gal.slice(1, 5).map((g) => g.kind === 'video' ? `<a href="${g.url}" target="_blank" rel="noopener" class="ogal-v" aria-label="فيديو ${esc(g.title || '')}">▶</a>` : `<a href="${g.url}" target="_blank" rel="noopener"><img src="${g.url}" alt="${esc(g.title || '')}" loading="lazy"></a>`).join('')}</div>` : ''}</div>
    <div class="osum card"><div class="row between" style="gap:8px;flex-wrap:wrap">${tag(O_ST[o.status])}${o.discount_bps > 100 && !done ? `<span class="oc-deal st">أقل من سعر السوق ${pctB(o.discount_bps, false)}</span>` : ''}</div>
      <h1>${esc(o.title)}</h1><p class="muted small" style="margin:0"><span class="num" dir="ltr">${esc(a.code)}</span>، ${qty(a.quantity_milli, a.unit)}، ${esc(a.location || '')}</p>
      <div class="osum-k"><div><span>${done ? 'عاد للحصة' : 'العائد المتوقع'}</span><b>${done ? pctB(v.change_bps) : o.exp_return_bps != null ? pctB(o.exp_return_bps) : '—'}</b></div><div><span>المدة المتوقعة</span><b>${daysTxt(o.hold_days)}</b></div><div><span>سعر الحصة</span><b>${moneyShort(o.share_price, c)}</b></div></div>
      <div class="ostrip bar1" role="img" aria-label="${o.confirmed_shares} حصة مؤكدة من ${o.shares_total}"><i class="c" style="width:${pct}%"></i></div>
      <div class="row between small"><span class="muted">مؤكد <b class="num">${o.confirmed_shares}</b> من <b class="num">${o.shares_total}</b> حصة${o.participants ? `، <span class="num">${o.participants}</span> مشاركين` : ''}</span><b class="num">${pct}%</b></div>
      ${o.status === 'open' ? `<p class="small" style="margin:0">يُغلق التمويل خلال ${countdown(o.funding_deadline)}</p>` : ''}
      <div class="row" style="gap:8px;flex-wrap:wrap">${canJoin ? '<button type="button" class="btn" data-act="oppTab" data-id="o-trade">اشترك الآن</button>' : ''}${S.me ? `<button type="button" class="btn ${o.watching ? '' : 'ghost'}" data-act="oppWatch" data-id="${o.id}" aria-pressed="${!!o.watching}">${o.watching ? '★ تتابعها' : '☆ تابع'}</button>` : ''}<a class="btn ghost" href="#/print/brochure/${o.id}">نشرة الفرصة</a></div>
      ${o.market && o.discount_bps > 100 ? `<p class="small muted" style="margin:0">قيمة الأصل بسعر النشرة اليوم <b class="num">${moneyShort(o.market.market, c)}</b>، واشتُري بـ <b class="num">${moneyShort(o.asset_cost, c)}</b>.</p>` : ''}</div></section>`;
  const facts = `<div class="ofacts"><div><span>الأصل</span><b>${qty(a.quantity_milli, a.unit)}</b></div><div><span>المكان</span><b>${esc(a.location || '—')}</b></div><div><span>من يدير الأصل</span><b>${esc(o.manager || '—')}</b></div><div><span>رسوم المنصة</span><b><span class="num">${nf.format(o.fee_bps / 100)}%</span> من البيع</b></div><div><span>البيع</span><b>${esc(o.sale_method ? o.sale_method.split(/[،,.]/)[0] : 'مزاد في السوق')}</b></div></div>`;
  const F = o.fatten;
  const fat = F ? fattenCard(o, F) : '', sal = o.salam ? salamCard(o, o.salam) : '';
  const TABS = [['o-how', 'آلية العمل'], ['o-strat', 'الاستراتيجية'], ...(o.salam ? [['o-salam', 'اشترِ المحصول قبل حصاده']] : []), ...(F ? [['o-fat', 'التسمين والنفوق']] : []), ['o-value', 'القيمة'], ['o-proof', 'إثبات الأصل'], ['o-docs', 'المستندات'], ['o-about', 'التفاصيل'], ['o-faq', 'أسئلة شائعة']];
  const nav = `<nav class="otabs" aria-label="أقسام الفرصة">${TABS.map(([k, t], i) => `<button type="button" class="${i ? '' : 'on'}" data-act="oppTab" data-id="${k}">${t}</button>`).join('')}</nav>`;
  const HOW = o.salam ? [['open', 'التمويل', 'تشترك بالحصص، وتصلك شهادة ملكية.'], ['asset_purchased', 'ثمن السلم للمزارع', 'يُدفع للمزارع كاملًا ليزرع أرضه.'], ['holding', 'الموسم والتسليم', 'زيارات حقلية، ثم تسليم المحصول بالمواصفة ووزنه في المركز.'], ['sold', 'البيع', 'مزاد في سوق المنصة بعد الحصاد.'], ['distributed', 'التوزيع', 'صافي البيع إلى محفظتك بنسبة حصصك، ربحًا أو خسارة.']] : [['open', 'التمويل', 'تشترك بعدد الحصص الذي تريده، وتصلك شهادة ملكية الحصص.'], ['asset_purchased', 'شراء الأصل', 'يشتري المركز الأصل بفاتورة ووزن وشهادة بيطرية عند الحاجة.'], ['holding', 'الحفظ والرعاية', 'تُنشر الأوزان والصور والمصاريف هنا أولًا بأول.'], ['sold', 'البيع', 'مزاد في سوق المنصة، والمال محجوز حتى يؤكد المشتري الاستلام.'], ['distributed', 'التوزيع', 'يُحوَّل صافي البيع إلى محفظتك بنسبة حصصك، ربحًا أو خسارة.']];
  const how = `<section class="card" id="o-how"><h2>آلية العمل</h2><ol class="ohow2">${HOW.map(([st, t, d]) => { const k = FLOW.indexOf(st), stt = o.status === 'cancelled' ? '' : idx > k || (st === 'distributed' && o.status === 'distributed') ? 'done' : idx === k || (idx > k - 1 && idx < k) ? 'now' : '';
      return `<li class="${stt}"><b>${t}</b><span>${d}</span></li>`; }).join('')}</ol></section>`;
  const st = o.strategies || [], dSt = st.find((x) => x.is_default) || st[0];
  const strat = st.length ? `<section class="card" id="o-strat"><div class="row between" style="flex-wrap:wrap;gap:8px"><h2>استراتيجية الاستثمار</h2><span class="tag" style="background:#fff3d6;color:#7a5a00">توقعات مبنية على افتراضات السوق</span></div>
    ${st.length > 1 ? `<div class="mchips" role="group" aria-label="الخطة">${st.map((x) => `<button type="button" class="chip ostrat-b ${x === dSt ? 'on' : ''}" aria-pressed="${x === dSt}" data-act="stratPick" data-id="${x.id}">${esc(x.label)}${x.is_default ? ' (المعتمدة)' : ''}</button>`).join('')}</div>` : ''}
    ${st.map((x) => `<div class="ostrat-p" data-id="${x.id}" ${x === dSt ? '' : 'hidden'}>${x.description ? `<p style="margin:4px 0 12px">${esc(x.description)}</p>` : ''}
      <div class="ostats"><div class="ost"><span>العائد المتوقع للحصة</span><b>${pctB(x.return_bps)}</b></div><div class="ost"><span>الصافي المتوقع للحصة</span><b>${money(x.net_per_share, c)}</b><small>من ${moneyShort(o.share_price, c)}</small></div>
        <div class="ost"><span>المدة</span><b>${daysTxt(x.hold_days)}</b></div><div class="ost"><span>سعر البيع المقدّر</span><b>${moneyShort(x.est_sale, c)}</b></div><div class="ost"><span>المصاريف المقدّرة</span><b>${moneyShort(x.est_expenses, c)}</b></div><div class="ost"><span>رسوم المنصة</span><b>${moneyShort(Math.round((x.est_sale * o.fee_bps) / 10000), c)}</b></div></div>
      ${can('admin', 'ops') && x.id ? `<button type="button" class="btn sm ghost" data-act="stratDel" data-id="${x.id}" style="margin-top:8px">احذف هذه الخطة</button>` : ''}</div>`).join('')}
    <p class="small muted" style="margin:10px 0 0">تقديرات، وليست نتائج. قد يُباع الأصل بأقل من المتوقع وتخسر جزءًا من رأس مالك. القرار بين الاحتفاظ والبيع يُعلن هنا قبل تنفيذه.</p>
    <a class="small" href="#/print/proj/${o.id}">افتح ملف التوقعات: السيناريوهات وسعر التعادل</a></section>` : '';
  const stratForm = can('admin', 'ops') ? `<details class="card admlink"><summary>للإدارة: أضف خطة بيع</summary><form class="grid" data-form="stratNew" data-id="${o.id}" style="gap:8px;margin-top:10px">
    <label>اسم الخطة<input name="label" required maxlength="80" placeholder="مثل: تسمين 60 يومًا ثم البيع"></label><label>الوصف<textarea name="description" rows="2" maxlength="400"></textarea></label>
    <div class="row" style="gap:8px;flex-wrap:wrap"><label style="flex:1">المدة بالأيام<input name="hold_days" type="number" min="1" max="999"></label><label style="flex:1">سعر البيع المقدّر ($)<input name="est_sale" type="number" step="0.01" min="0" required></label><label style="flex:1">المصاريف المقدّرة ($)<input name="est_expenses" type="number" step="0.01" min="0" required></label></div>
    <label class="row" style="gap:6px"><input type="checkbox" name="is_default"> اجعلها الخطة المعتمدة</label><button class="btn sm">أضف الخطة</button></form></details>` : '';
  const docs = `<section class="card" id="o-docs"><h2>المستندات</h2><div class="odocs">
    <a class="odoc" href="#/print/contract/${o.id}"><b>عقد المشاركة</b><span>${o.contract ? `موقَّع إلكترونيًا برقم <span class="num" dir="ltr">${esc(o.contract.no)}</span>${o.contract.notary.status === 'notarized' ? '، وموثّق لدى الكاتب بالعدل' : ''}` : 'اقرأه قبل الاشتراك، وتوقّعه برمز يصل إلى جوالك'}</span></a>
    ${o.my_shares ? `<a class="odoc" href="#/print/cert/${o.id}"><b>شهادة ملكية حصصك</b><span>برقم تسلسلي ورمز تحقق، <span class="num">${o.my_shares}</span> حصة</span></a>` : ''}
    <a class="odoc" href="#/print/asset/${o.id}"><b>سند ملكية الأصل</b><span>الفاتورة والوزن والشهادة البيطرية ومكان الحفظ</span></a>
    <a class="odoc" href="#/print/brochure/${o.id}"><b>نشرة الفرصة</b><span>ملخص من صفحة واحدة، للطباعة أو الحفظ PDF</span></a>
    ${liveOpp(o) ? `<a class="odoc" href="#/print/vet/opp/${o.id}"><b>نموذج الشهادة البيطرية</b><span>يملؤه الطبيب البيطري بفحص القطيع وتحصيناته، ثم يُرفع في الإثباتات</span></a>` : ''}
    ${st.length ? `<a class="odoc" href="#/print/proj/${o.id}"><b>ملف التوقعات</b><span>الخطط والسيناريوهات وسعر التعادل، PDF أو CSV</span></a>` : ''}
    <a class="odoc" href="#/verify"><b>تحقق من شهادة</b><span>أدخل رمز التحقق المطبوع على الشهادة</span></a></div></section>`;
  const FAQ = [['ماذا أملك بالضبط؟', `تملك نسبة من الأصل بعدد حصصك من ${nf.format(o.shares_total)} حصة، ونصيبًا بالنسبة نفسها من صافي بيعه. تثبت ذلك شهادة ملكية الحصص.`],
    ['هل العائد مضمون؟', 'لا. العائد المعروض تقدير مبني على أسعار السوق اليوم. إن بيع الأصل بأقل من تكلفته تخسر جزءًا من رأس مالك.'],
    ['متى أستلم المال؟', 'بعد بيع الأصل وتأكيد المشتري الاستلام، أو مرور مهلة الاعتراض، يُوزَّع صافي البيع على محافظ المشاركين.'],
    ['هل أستطيع الخروج قبل البيع؟', 'نعم، تعرض حصصك للبيع لمشاركين آخرين من تبويب «بِع» في لوحة التداول، بالسعر الذي تختاره.'],
    ['ماذا لو لم يكتمل التمويل؟', esc(o.if_not_funded || 'تُعاد المبالغ كاملة إلى محافظ المشتركين.')],
    ['كيف أعرف أن الأصل موجود؟', 'كل وزن وصورة وشهادة تُنشر في «إثبات الأصل»، ووثيقة ملكية الأصل تجمع الفاتورة وشهادة الميزان والشهادة البيطرية.']];
  const faq = `<section class="card" id="o-faq"><h2>أسئلة شائعة</h2>${FAQ.map(([q, ans]) => `<details class="ofaq"><summary>${q}</summary><p>${ans}</p></details>`).join('')}</section>`;
  const mine = o.my_shares ? `<section class="ticket"><h3>حصصك في هذه الفرصة</h3><div class="tk"><span>عدد الحصص</span><b class="num">${o.my_shares}</b></div><div class="tk"><span>قيمتها اليوم</span><b>${money(o.my_shares * v.per_share, c)}</b></div><a class="btn wide ghost" href="#/print/cert/${o.id}" style="margin-top:8px">شهادة ملكية الحصص</a></section>` : '';

  // ② القيمة والرسم
  const price = `<section class="card oprice" id="o-value"><div class="oprice-top"><div><span class="muted small">${live ? 'قيمة الحصة اليوم' : 'سعر الحصة'}</span><b class="oprice-v">${money(v.per_share, c)}</b>
      ${live ? `<span class="row" style="gap:8px;flex-wrap:wrap">${pnlChip(v.change_bps, v.per_share - v.cost_per_share, c)}<small class="muted">منذ الاشتراك بـ ${moneyShort(v.cost_per_share, c)}</small>${v.basis === 'market' && v.day_change_bps ? `<small class="muted">آخر نشرة</small>${pnlChip(v.day_change_bps)}` : ''}</span>` : `<small class="muted">${v.item ? `تتحرك القيمة مع سعر ${esc(v.item.name)} في النشرة بعد شراء الأصل.` : 'القيمة تساوي سعر الاشتراك حتى بيع الأصل.'}</small>`}</div></div>
    ${series.length > 1 ? `<div class="ochart">${lineChart(series, v.cost_per_share, { h: 220 })}<div class="ochart-x"><span>${dshort(v.series[0].at)}، يوم الشراء</span><span>اليوم</span></div>
      <div class="ochart-l"><span><i class="ln"></i>قيمة الحصة</span><span><i class="dash"></i>سعر الاشتراك</span><span>الأعلى <b class="num">${moneyShort(Math.max(...series), c)}</b></span><span>الأدنى <b class="num">${moneyShort(Math.min(...series), c)}</b></span></div></div>` : ''}
    ${v.item && v.basis === 'market' ? `<p class="small muted" style="margin:8px 0 0">${VAL_NOTE.market}: ${esc(v.item.name)} <b class="num">${nf.format(v.item.price)}</b> ل.س/${esc(v.item.unit)} في ${esc(v.item.market)}، ${esc(v.item.governorate || '')}، × <span class="num">${nf.format(v.units_milli / 1000)}</span> ${esc(v.item.unit)}. تقديرية، والنتيجة الملزمة صافي البيع الفعلي.</p>` : live ? `<p class="small muted" style="margin:8px 0 0">${VAL_NOTE[v.basis]}</p>` : ''}</section>`;

  // ③ أرقام الفرصة
  const stats = `<section class="card"><h2>أرقام الفرصة</h2><div class="ostats">
    ${stat('سعر الاشتراك', money(o.share_price, c), 'للحصة')}${stat('الحصص', `<span class="num">${o.confirmed_shares}</span> من <span class="num">${o.shares_total}</span>`, o.status === 'open' ? `متاح ${o.available_shares}` : 'مؤكدة')}
    ${stat('تكلفة شراء الأصل', money(o.asset_cost, c))}${stat('رسوم المنصة', `<span class="num">${nf.format(o.fee_bps / 100)}%</span>`, 'من حصيلة البيع')}
    ${stat('المصاريف حتى الآن', money(spent, c), `المقدّرة ${moneyShort(o.est_expenses, c)}`)}${stat('سعر البيع المتوقع', o.est_sale != null ? money(o.est_sale, c) : '—', o.est_sale != null ? 'تقدير' : 'يُحدَّد عند البيع')}
    ${stat(o.status === 'open' ? 'يُغلق التمويل خلال' : 'أُغلق التمويل', o.status === 'open' ? countdown(o.funding_deadline) : dshort(o.funding_deadline))}${stat('حصيلة البيع', o.sale_amount != null ? money(o.sale_amount, c) : '—', o.sale_amount != null ? 'محققة' : 'بعد البيع')}
  </div></section>`;

  // ④ عن الفرصة
  const about = `<section class="card" id="o-about"><h2>عن الفرصة</h2><p class="lead" style="margin:6px 0 14px">${esc(o.description || '')}</p>
    <dl class="kv"><dt>من يدير الأصل</dt><dd>${esc(o.manager || '—')}</dd><dt>طريقة البيع</dt><dd>${esc(o.sale_method || '—')}</dd>
      <dt>قاعدة التوزيع</dt><dd>${esc(o.distribution_rule || '—')}</dd><dt>إن لم يكتمل التمويل</dt><dd>${esc(o.if_not_funded || '—')}</dd>
      <dt>إثبات الوزن</dt><dd>${a.weight_net_kg != null ? `إجمالي <span class="num">${nf.format(a.weight_gross_kg)}</span> ناقص فارغ <span class="num">${nf.format(a.weight_tare_kg)}</span> يساوي صافي <b class="num">${nf.format(a.weight_net_kg)}</b> كغ` : '<span class="muted">يُسجَّل عند شراء الأصل</span>'}</dd>
      <dt>الفحص أو المعاينة</dt><dd>${a.inspection ? esc(a.inspection) : '<span class="muted">تُسجَّل عند شراء الأصل</span>'}</dd></dl></section>`;

  // ⑤ التقديرات والنتائج
  const boxes = `<div class="grid g2">
      <div class="box est"><h3>تقديرات، وليست نتائج</h3><div class="tk"><span>المصاريف المقدرة</span><b>${money(o.est_expenses, c)}</b></div><div class="tk"><span>سعر البيع المتوقع</span><b>${money(o.est_sale, c)}</b></div><div class="tk"><span>رسوم المنصة من حصيلة البيع</span><b><span class="num">${o.fee_bps / 100}%</span>${feeEst != null ? ` = ${money(feeEst, c)}` : ''}</b></div>${netEstShare != null ? `<div class="tk total"><span>الصافي المتوقع للحصة</span><b>${money(netEstShare, c)}</b></div>` : ''}</div>
      <div class="box act"><h3>نتائج محققة</h3><div class="tk"><span>المصاريف والرسوم الفعلية</span><b>${money(spent, c)}</b></div><div class="tk"><span>حصيلة البيع</span><b>${money(o.sale_amount, c)}</b></div>${['sold', 'distributed'].includes(o.status) ? `<div class="tk total"><span>الصافي المحقق للحصة</span><b>${money(Math.round(o.cash / o.shares_total), c)}</b></div>` : ''}
        ${o.expenses.map((e) => `<div class="tk small"><span>${esc(e.label)}</span><b>${money(e.amount, c)}</b></div>`).join('')}
        ${o.auctions.length ? `<p class="small" style="margin:6px 0 0">سجل البيع: ${o.auctions.map((x) => `<a href="#/auctions/${x.id}">المزاد رقم ${x.id}</a>`).join('، ')}</p>` : ''}</div></div>`;
  const log = `<section class="card"><h2 style="margin-bottom:6px">سجل العمليات</h2><div class="scroll"><table>${o.events.map((e) => `<tr><td class="small">${dt(e.at)}</td><td>${tag(O_ST[e.status])}</td><td>${esc(e.note || '')}</td></tr>`).join('')}</table></div></section>`;

  // ⑥ لوحة التداول: اشترك، اشترِ من مشارك، بِع
  const join = canJoin ? (S.me && !o.contract ? `<div class="ksign"><b>قبل أن تحجز: وقّع عقد المشاركة</b><p>عقد مكتوب يحدد ما تملكه، وتوكيلك للمنصة بالشراء والحفظ والبيع، والرسوم والمخاطر. تقرؤه ثم توقّعه برمز يصل إلى جوالك.</p><a class="btn wide" href="#/print/contract/${o.id}">اقرأ العقد ووقّعه</a></div>` : S.me ? `<form data-form="reserve" data-id="${o.id}" data-price="${o.share_price}" data-total="${o.shares_total}" data-cur="${esc(c)}">
      <div class="tk"><span>سعر الحصة</span><b>${money(o.share_price, c)}</b></div>
      <label style="margin-top:8px">عدد الحصص</label><div class="stepper"><button type="button" data-act="stepShares" data-id="-1" aria-label="أنقص حصة">−</button><input name="shares" type="number" min="1" max="${o.available_shares}" value="1" required aria-label="عدد الحصص"><button type="button" data-act="stepShares" data-id="1" aria-label="زد حصة">+</button></div>
      <div class="tk"><span>نسبة مشاركتك في صافي البيع</span><b class="num" id="tkPct"></b></div>
      <div class="tk total"><span>المبلغ الإجمالي</span><b id="tkTotal"></b></div>
      <button class="btn wide" style="margin-top:10px">راجع واحجز</button><p class="small muted" style="margin:8px 0 0">تراجع الرسوم والتقديرات قبل الخصم. الحجز ينتهي بعد ١٥ دقيقة إن لم تؤكّد.</p></form>` : needLogin('سجّل الدخول لتشارك')) : '';
  const tabs = [canJoin && ['join', 'اشترك', join], ...(mk.tradable ? marketPanels(o, mk) : [])].filter(Boolean);
  const trade = tabs.length ? `<section class="ticket trade" id="o-trade"><div class="ttabs" role="tablist">${tabs.map(([k, t], i) => `<button type="button" role="tab" class="${i ? '' : 'on'}" aria-selected="${!i}" data-act="tradeTab" data-id="${k}">${t}</button>`).join('')}</div>
      ${tabs.map(([k, , html], i) => `<div class="tpanel" data-tab="${k}" ${i ? 'hidden' : ''}>${html}</div>`).join('')}</section>` : '';
  const shares = `<section class="ticket"><h3>حالة الحصص</h3><div id="sgWrap">${shareGrid(o, { lg: true, pick: canJoin && S.me ? 1 : 0 })}</div>
    <div class="legend" style="margin:8px 0 0"><span><i style="background:var(--green)"></i>مؤكدة</span><span><i style="background:#c9b27a"></i>محجوزة مؤقتًا</span>${canJoin ? '<span><i style="background:var(--lime);box-shadow:inset 0 0 0 1.5px var(--green)"></i>اختيارك</span>' : ''}<span><i style="background:#e3eae1"></i>متاحة</span></div></section>`;

  return `<a href="#/opps">العودة إلى الفرص</a>${hero}${facts}${linkForm}${stratForm}${nav}
  <div class="split osplit"><div class="grid">${how}${sal}${strat}${fat}${price}${stats}<div id="o-proof">${proofCard(o, pf)}</div>${docs}${about}${boxes}${faq}${log}</div>
  <aside class="side osidebar">${trade}${mine}${shares}</aside></div>`;
};
// ===== تمويل الموسم (عقد السَّلَم) — للمشارك: «اشترِ المحصول قبل حصاده» و«ادعم مزارعًا»، والسعر «حجز محصول مقدّمًا» =====
const SAL_CROPS = ['قمح قاسٍ', 'قمح طري', 'شعير', 'ذرة صفراء', 'عدس', 'حمص', 'قطن', 'زيتون للعصر'];
const USE_COLORS = ['#235641', '#b57a12', '#8fae6d', '#4d7a60', '#d2a54a', '#2f6f8f'];
const ymd = (ms) => new Date(ms).toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'long', year: 'numeric' });
function salamCard(o, L) {
  const c = o.currency, tons = L.contracted_milli / 1000, sum = L.uses.reduce((t, [, v]) => t + v, 0);
  const mkt = o.market?.market ? Math.round(o.market.market / tons) : null;
  const delivered = L.delivered_milli / 1000, pct = Math.min(100, Math.round((L.delivered_milli / L.contracted_milli) * 100));
  const admin = can('admin', 'ops', 'warehouse', 'accountant') ? `${o.status === 'funded' && can('admin', 'ops', 'warehouse') ? `<button type="button" class="btn sm" data-act="salamPay" data-id="${o.id}">ادفع ثمن السلم للمزارع</button>` : ''}
    ${['asset_purchased', 'holding'].includes(o.status) && L.paid_at && can('admin', 'ops', 'warehouse') && L.delivered_milli < L.contracted_milli ? `<details class="admlink"><summary>للمركز: سجّل تسليم المحصول</summary><form class="ffm" data-form="salamDeliver" data-id="${o.id}"><label>الوزن القائم كغ<input name="gross" type="number" min="1" required></label><label>الفارغ كغ<input name="tare" type="number" min="0" required></label><label style="flex:3">نتيجة الفحص<input name="note" required maxlength="200" placeholder="رطوبة، شوائب، وزن الهكتوليتر"></label><button class="btn sm">سجّل التسليم</button></form></details>` : ''}
    ${L.shortfall_milli > 0 && L.refund_paid < L.refund_due && can('admin', 'accountant') ? `<form class="ffm" data-form="salamSettle" data-id="${o.id}"><span>ردّ ثمن النقص: المستحق ${money(L.refund_due - L.refund_paid, c)}</span><label>المبلغ $<input name="amount" type="number" step="0.01" min="0" value="${(L.refund_due - L.refund_paid) / 100}"></label><label>من<select name="by"><option value="farmer">المزارع</option><option value="guarantor">الكفيل</option></select></label><button class="btn sm">سجّل الاستلام</button></form>` : ''}` : '';
  return `<section class="card scard2" id="o-salam"><div class="row between" style="flex-wrap:wrap;gap:8px"><h2>اشترِ المحصول قبل حصاده</h2><span class="tag" style="background:#fbf1dc;color:#7a5a00">حجز محصول مقدّمًا</span></div>
    <p class="small muted" style="margin:4px 0 8px">عقد سَلَم: تدفع ثمن المحصول اليوم، ويسلّمه المزارع في المركز عند الحصاد. بيع بثمن، لا قرض بفائدة.</p>
    <p class="muted" style="margin:2px 0 14px">يدفع المشاركون اليوم ثمن <b class="num">${nf.format(tons)}</b> طن من ${esc(L.crop)} بسعر متفق عليه، فيزرع بها المزارع أرضه، ويسلّم المحصول بالمواصفة في موعده ومكانه. ثم يُباع ويوزَّع صافيه على المشاركين.</p>
    <div class="slk"><div><span>سعر الحجز المقدّم للطن</span><b>${money(L.unit_price, c)}</b>${mkt ? `<small>سعر النشرة اليوم ${moneyShort(mkt, c)}</small>` : ''}</div><div><span>الكمية المتعاقد عليها</span><b><span class="num">${nf.format(tons)}</span> طن</b>${L.expected_tons ? `<small>الإنتاج المتوقع للأرض نحو <span class="num">${nf.format(L.expected_tons)}</span> طن</small>` : ''}</div>
      <div><span>موعد التسليم</span><b>${ymd(L.delivery_from)}</b><small>حتى ${ymd(L.delivery_to)}</small></div></div>
    <dl class="sldl"><div><dt>المزارع</dt><dd>${esc(L.farmer_name)}${L.village ? `، ${esc(L.village)}` : ''}</dd></div>${L.area_dunum ? `<div><dt>الأرض</dt><dd><span class="num">${nf.format(L.area_dunum)}</span> دونم${L.yield_kg_dunum ? `، إنتاج متوقع <span class="num">${L.yield_kg_dunum}</span> كغ للدونم` : ''}</dd></div>` : ''}
      <div><dt>المواصفة</dt><dd>${esc(L.grade)}</dd></div><div><dt>مكان التسليم</dt><dd>${esc(L.delivery_place)}</dd></div><div><dt>الضمان</dt><dd>${esc(L.guarantee_name)}${L.guarantee_note ? `. ${esc(L.guarantee_note)}` : ''}</dd></div></dl>
    ${L.uses.length ? `<h3 class="fh3">فيمَ يُصرف التمويل</h3><div class="mixbar">${L.uses.map(([, v], i) => `<i style="width:${(v / sum) * 100}%;background:${USE_COLORS[i % 6]}"></i>`).join('')}</div>
      <ul class="sluses">${L.uses.map(([l, v], i) => `<li><i style="background:${USE_COLORS[i % 6]}"></i><span>${esc(l)}</span><b>${money(v, c)}</b></li>`).join('')}</ul>` : ''}
    ${L.paid_at ? `<h3 class="fh3">التسليم</h3><div class="ostrip bar1" role="img" aria-label="سُلّم ${delivered} من ${tons} طن"><i class="c" style="width:${pct}%"></i></div>
      <p class="small" style="margin:6px 0 0">دُفع الثمن للمزارع في ${ymd(L.paid_at)}. ${L.delivered_milli ? `سُلّم <b class="num">${nf.format(delivered)}</b> من <b class="num">${nf.format(tons)}</b> طن${L.grade_note ? `، الفحص: ${esc(L.grade_note)}` : ''}.` : 'لم يُسلَّم شيء بعد.'}
      ${L.shortfall_milli > 0 ? ` النقص <b class="num">${nf.format(L.shortfall_milli / 1000)}</b> طن، يردّ المزارع ثمنه ${money(L.refund_due, c)}، رُدّ منه ${money(L.refund_paid, c)}.` : ''}</p>` : ''}
    <div class="slrules"><div><h3>ماذا لو</h3><ul>
      <li><b>نقص المحصول</b>يردّ المزارع ثمن النقص بسعر الحجز المقدّم، والضمان يكفل ذلك، ويُضاف المبلغ إلى حساب الفرصة.</li>
      <li><b>انتهى موعد التسليم</b>ما لم يُسلَّم حتى نهاية مدة التسليم يُعامَل نقصًا يُردّ ثمنه.</li>
      <li><b>زاد المحصول</b>الزيادة للمزارع. العقد على الكمية والمواصفة المحددتين فقط.</li>
      <li><b>تغيّر سعر السوق</b>إن ارتفع سعر ${esc(L.crop)} عند الحصاد ربح المشاركون، وإن انخفض عن سعر الحجز المقدّم خسروا. سعر الحجز لا يتغيّر.</li></ul></div>
      <div><h3>شروط العقد (سَلَم)</h3><ul class="slok"><li>الثمن يُدفع كاملًا عند العقد</li><li>الكمية والمواصفة معلومتان</li><li>موعد التسليم ومكانه محددان</li><li>بيع بثمن، لا قرض بفائدة</li></ul></div></div>
    ${admin}</section>`;
}
V.farm = async () => {
  const staff = can('admin', 'ops'), reqs = S.me ? await api('GET', '/api/salam/requests') : [];
  const RS = { new: ['قيد المراجعة', 'warn'], approved: ['مقبول، بانتظار العقد', 'info'], rejected: ['لم يُقبل', 'bad'], funded: ['فرصة منشورة', 'ok'] };
  const form = S.me ? `<form class="card farmf" data-form="salamReq"><h2>اطلب تمويل موسمك</h2>
      <div class="farmr"><label>القرية<input name="village" required maxlength="60"></label><label>المحصول<select name="crop">${SAL_CROPS.map((c) => `<option>${c}</option>`).join('')}</select></label>
        <label>المساحة (دونم)<input name="area" type="number" min="1" step="0.5" required></label><label>إنتاج الدونم المعتاد (كغ)<input name="yield" type="number" min="1"></label></div>
      <fieldset class="farmu"><legend>فيمَ ستصرف التمويل ($)</legend>${['بذار', 'سماد', 'حراثة وبذر', 'ري أو مبيدات'].map((t, i) => `<label><input name="ul${i}" value="${t}" aria-label="البند ${i + 1}"><input name="uv${i}" type="number" min="0" step="10" aria-label="مبلغ ${t}"></label>`).join('')}<p class="small">المجموع: <b id="farmSum" class="num">0 $</b></p></fieldset>
      <label>الضمان الذي تقدّمه<input name="guarantee" maxlength="120" placeholder="كفيل، رهن جرار، تأمين محصول..."></label><label>ملاحظة<textarea name="note" rows="2" maxlength="500"></textarea></label>
      <button class="btn">أرسل الطلب</button><p class="small muted" style="margin:0">يراجع الطلب فريق المركز، ويعاين الأرض قبل العقد.</p></form>` : `<div class="card">${needLogin('سجّل الدخول لتطلب تمويل موسمك')}</div>`;
  const mine = !staff && reqs.length ? `<section class="card"><h2>طلباتي</h2><ul class="rw-list">${reqs.map((r) => `<li><span><b>${esc(r.crop)}</b>، <span class="num">${r.area_dunum}</span> دونم في ${esc(r.village)}، ${money(r.amount)}${r.review_note ? `<small class="muted" style="display:block">${esc(r.review_note)}</small>` : ''}</span>${tag(RS[r.status])}${r.opportunity_id ? `<a href="#/opps/${r.opportunity_id}">الفرصة</a>` : ''}</li>`).join('')}</ul></section>` : '';
  const adminList = staff ? `<section class="card"><h2>طلبات المزارعين</h2>${reqs.length ? `<div class="scroll"><table><tr><th>المزارع</th><th>المحصول والأرض</th><th>المبلغ وبنوده</th><th>الضمان</th><th>الحالة</th><th></th></tr>${reqs.map((r) => `<tr><td><b>${esc(r.name)}</b><small class="muted" style="display:block" dir="ltr">${esc(r.phone || '')}</small></td><td>${esc(r.crop)}، <span class="num">${r.area_dunum}</span> دونم، ${esc(r.village)}${r.yield_kg_dunum ? `<small class="muted" style="display:block">نحو <span class="num">${r.yield_kg_dunum}</span> كغ للدونم</small>` : ''}</td>
      <td>${money(r.amount)}<small class="muted" style="display:block">${r.uses.map(([l, v]) => `${esc(l)} ${moneyShort(v)}`).join('، ')}</small></td><td>${esc(r.guarantee || '—')}</td><td>${tag(RS[r.status])}</td>
      <td>${r.status === 'new' ? `<button type="button" class="btn sm" data-act="salamReview" data-id="${r.id}:approved">اقبل</button> <button type="button" class="btn sm ghost" data-act="salamReview" data-id="${r.id}:rejected">ارفض</button>` : r.status === 'approved' ? `<button type="button" class="btn sm" data-act="salamDraft" data-id="${r.id}">أنشئ فرصة السلم</button>` : r.opportunity_id ? `<a href="#/opps/${r.opportunity_id}">الفرصة</a>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">لا طلبات بعد.</p>'}
      ${S.salamDraft ? salamCreateForm(S.salamDraft) : `<p style="margin:10px 0 0"><button type="button" class="btn ghost sm" data-act="salamDraft" data-id="0">أنشئ فرصة سلم بلا طلب</button></p>`}</section>` : '';
  return `<section class="farmhero"><img src="/assets/cat/barley.webp" alt=""><div><span class="pkick">تمويل الموسم</span><h1>ثمن محصولك اليوم،<br>وتسلّمه عند الحصاد.</h1>
      <p>تحتاج بذارًا وسمادًا وحراثة قبل أن تزرع؟ يدفع لك مشاركو البيزار ثمن جزء من محصولك مقدمًا بسعر يُتفق عليه اليوم، وتسلّمه في المركز عند الحصاد. بيع سَلَم بلا فائدة.</p>
      <p style="margin-top:10px">تريد أن تموّل موسم مزارع؟ <button type="button" class="btn sm lime-b" data-act="supportFarmer">ادعم مزارعًا</button></p></div></section>
    <ol class="ssteps farmsteps">${[['اطلب', 'اكتب أرضك ومحصولك وما تحتاجه وضمانك.'], ['نعاين ونتفق', 'يعاين المركز الأرض، ونتفق على الكمية والمواصفة والسعر.'], ['تستلم الثمن', 'حين يكتمل تمويل الفرصة يُدفع لك الثمن كاملًا.'], ['تسلّم المحصول', 'في موعده في المركز، ويُوزن ويُفحص أمامك.']].map(([t, d], i) => `<li><span class="sn"><span class="num">${i + 1}</span></span><b>${t}</b><span>${d}</span></li>`).join('')}</ol>
    <div class="farmgrid">${staff ? adminList : `${form}<div class="grid">${mine}<section class="card farmq"><h2>قبل أن تطلب</h2><ul><li>العقد على كمية أقل من إنتاجك المتوقع، ليبقى لك هامش إن ضعف الموسم.</li><li>إن نقص محصولك عن الكمية تردّ ثمن النقص بسعر الحجز المقدّم، فلا تتعاقد على أكثر مما تقدر.</li><li>الزيادة على الكمية لك، تبيعها لمن تشاء.</li><li>يلزم ضمان: كفيل، أو رهن، أو تأمين محصول.</li></ul></section></div>`}</div>`;
};
function salamCreateForm(r) {
  const t = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  return `<form class="farmf" data-form="salamCreate" data-req="${r.id || ''}" style="margin-top:14px"><h3>فرصة سلم جديدة${r.id ? ` من طلب رقم ${r.id}` : ''}</h3>
    <div class="farmr"><label>المزارع<input name="farmer_name" required value="${esc(r.name || '')}"></label><label>القرية<input name="village" value="${esc(r.village || '')}"></label><label>المحصول<select name="crop">${SAL_CROPS.map((c) => `<option ${c === r.crop ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label>المساحة دونم<input name="area" type="number" step="0.5" value="${r.area_dunum || ''}"></label><label>إنتاج الدونم كغ<input name="yield" type="number" value="${r.yield_kg_dunum || ''}"></label><label>الكمية المتعاقد عليها (طن)<input name="qty" type="number" step="0.5" min="0.5" required></label>
      <label>سعر الحجز المقدّم للطن $<input name="unit_price" type="number" step="1" min="1" required></label><label>السعر المتوقع عند الحصاد $<input name="est" type="number" step="1" min="1"></label><label>الحصص<input name="shares" type="number" min="5" value="50"></label>
      <label>التسليم من<input name="from" type="date" value="${t(180)}" required></label><label>حتى<input name="to" type="date" value="${t(210)}" required></label><label>مكان التسليم<input name="place" value="مركز حصاد البلد، منبج" required></label></div>
    <label>المواصفة<input name="grade" required placeholder="رطوبة لا تزيد على 12٪، شوائب لا تزيد على 2٪..."></label>
    <div class="farmr"><label>الضمان<select name="gk"><option value="guarantor">كفيل</option><option value="pledge">رهن</option><option value="insurance">تأمين محصول</option></select></label><label style="grid-column:span 2">تفاصيل الضمان<input name="gn" value="${esc(r.guarantee || '')}"></label></div>
    <input type="hidden" name="uses" value='${esc(JSON.stringify(r.uses || []))}'><label class="row" style="gap:6px"><input type="checkbox" name="publish" checked> انشرها للاشتراك مباشرة</label><button class="btn">أنشئ الفرصة</button></form>`;
}

// أرقام التسمين وقاعدة النفوق لفرص المواشي
function fattenCard(o, F) {
  const c = o.currency, T = F.targets, R = F.rule, has = F.adg_g != null;
  const st = (ok) => (ok == null ? '' : `<span class="fk-s ${ok ? 'ok' : 'warn'}">${ok ? 'ضمن الهدف' : 'دون الهدف'}</span>`);
  const kpi = (t, v, unit, sub, ok) => `<div class="fk"><span class="fk-t">${t}</span><b>${v}</b><span class="fk-u">${unit}</span>${sub ? `<small>${sub}</small>` : ''}${st(ok)}</div>`;
  const ser = F.series, W = 520, H = 150, P = 22;
  const chart = ser.length >= 2 ? (() => { const vs = ser.map((x) => x.avg_kg), mn = Math.min(...vs) - 1, mx = Math.max(...vs) + 1, t0 = ser[0].at, t1 = ser.at(-1).at;
    const x = (t) => P + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * P), y = (v) => H - P - ((v - mn) / (mx - mn)) * (H - 2 * P);
    const tgt = T.adg_g ? `<path d="M${x(t0)} ${y(ser[0].avg_kg)}L${x(t1)} ${y(ser[0].avg_kg + (T.adg_g / 1000) * ((t1 - t0) / 86_400_000))}" stroke="#b57a12" stroke-dasharray="5 4" fill="none" stroke-width="1.5"/>` : '';
    return `<svg class="fchart" viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="متوسط وزن الرأس">${tgt}<path d="${ser.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)} ${y(p.avg_kg).toFixed(1)}`).join('')}" fill="none" stroke="#235641" stroke-width="2.6"/>
      ${ser.map((p) => `<circle cx="${x(p.at)}" cy="${y(p.avg_kg)}" r="4.5" fill="#235641"/><text x="${x(p.at)}" y="${y(p.avg_kg) - 10}" font-size="12" font-weight="700" text-anchor="middle" fill="#142a21" direction="ltr">${p.avg_kg} كغ</text><text x="${x(p.at)}" y="${H + 14}" font-size="11" text-anchor="middle" fill="#7c8a82">${new Date(p.at).toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'short' })}</text>`).join('')}</svg>
      <div class="gc-leg"><span><i class="l" style="background:#235641"></i>متوسط وزن الرأس الفعلي</span>${T.adg_g ? `<span><i class="d"></i>المستهدف (${T.adg_g} غ/يوم)</span>` : ''}</div>`; })() : '';
  const allowTxt = `حتى <b class="num">${nf.format(R.allow_mort_bps / 100)}%</b> من الرؤوس${R.allow_heads ? ` (<span class="num">${R.allow_heads}</span> من <span class="num">${F.heads0}</span>)` : ` (أقل من رأس واحد من <span class="num">${F.heads0}</span>)`}`;
  const coverTxt = R.excess_cover === 'operator' ? `يعوّضه مشغّل الفرصة بسعر شراء الرأس (<b>${money(R.per_head, c)}</b>)، ويُضاف التعويض إلى صافي التوزيع.`
    : R.excess_cover === 'insurance' ? `يعوّضه التأمين لدى <b>${esc(R.insurer || '')}</b>${R.policy_no ? `، وثيقة رقم <span class="num" dir="ltr">${esc(R.policy_no)}</span>` : ''}. يُضاف التعويض إلى الصافي عند استلامه.` : 'يتحمله المشاركون من صافي البيع، كأي مصروف.';
  const rule = `<div class="frule"><h3>قاعدة النفوق</h3><ol>
      <li><b>${allowTxt}</b><span>يتحمله المشاركون، وهو محسوب في تقديرات المصاريف.</span></li>
      <li><b>ما زاد على ذلك</b><span>${coverTxt}</span></li>
      <li><b>الذبح الاضطراري</b><span>إن ذُبح رأس مريض قبل نفوقه، يُباع ويُضاف ثمنه إلى حساب الفرصة.</span></li>
      <li><b>الشفافية</b><span>كل نفوق يُسجَّل بسببه واسم الطبيب البيطري، ويصل إشعار لكل مشارك. القاعدة تُعلن قبل الاشتراك، ولا تُغيَّر بعده إلا لصالح المشاركين.</span></li></ol></div>`;
  const admin = can('admin', 'ops') ? `<details class="admlink"><summary>للإدارة: أهداف التسمين وقاعدة النفوق</summary><form class="ffm" data-form="fatSet" data-id="${o.id}">
      <label>الزيادة اليومية المستهدفة (غ)<input name="target_adg_g" type="number" min="1" value="${T.adg_g ?? ''}"></label><label>معامل التحويل المستهدف<input name="target_fcr" type="number" step="0.1" min="1" value="${T.fcr ?? ''}"></label>
      <label>نسبة النفوق المقبولة %<input name="allow_mort_pct" type="number" step="0.5" min="0" max="20" value="${R.allow_mort_bps / 100}" required></label>
      <label>النفوق الزائد<select name="excess_cover">${[['operator', 'يعوّضه المشغّل'], ['insurance', 'يعوّضه التأمين'], ['participants', 'يتحمله المشاركون']].map(([k, t]) => `<option value="${k}" ${R.excess_cover === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>شركة التأمين<input name="insurer" value="${esc(R.insurer || '')}"></label><label>رقم الوثيقة<input name="policy_no" value="${esc(R.policy_no || '')}" dir="ltr"></label><button class="btn sm">احفظ</button></form></details>
    ${['asset_purchased', 'holding', 'listed'].includes(o.status) ? `<details class="admlink"><summary>للإدارة: سجّل علفًا أو نفوقًا</summary>
      <form class="ffm" data-form="fatFeed" data-id="${o.id}"><label>علف (كغ)<input name="kg" type="number" min="1" required></label><label>التكلفة $<input name="cost" type="number" step="0.01" min="0"></label><label>الصنف<input name="note" maxlength="80" placeholder="علف تسمين مركّب"></label><button class="btn sm">سجّل العلف</button></form>
      <form class="ffm" data-form="fatDeath" data-id="${o.id}" style="margin-top:10px"><label>رؤوس نافقة<input name="heads" type="number" min="1" value="1" required></label><label>السبب<input name="cause" required maxlength="120"></label><label>الطبيب البيطري<input name="vet_name" required maxlength="80"></label><label>أرقام الأذن<input name="tags" maxlength="60" dir="ltr"></label><label>ثمن الذبيحة إن ذُبحت $<input name="salvage" type="number" step="0.01" min="0"></label><button class="btn sm danger">سجّل النفوق</button></form></details>` : ''}
    ${F.credits.filter((x) => x.status === 'pending').map((x) => `<form class="ffm" data-form="fatIns" data-id="${x.id}"><span>${esc(x.label)}: متوقع ${money(x.amount, c)}</span><label>المستلم $<input name="amount" type="number" step="0.01" min="0" value="${x.amount / 100}"></label><button class="btn sm">سجّل الاستلام</button></form>`).join('')}` : '';
  return `<section class="card fcard" id="o-fat"><div class="row between" style="flex-wrap:wrap;gap:8px"><h2>أرقام التسمين</h2>${has ? `<span class="small muted">من أول وزن إلى آخر وزن، <span class="num">${F.days}</span> يومًا</span>` : ''}</div>
    ${has ? `<div class="fks">${kpi('الزيادة اليومية للرأس', `<span class="num">${F.adg_g}</span>`, 'غرام في اليوم', T.adg_g ? `المستهدف <span class="num">${T.adg_g}</span> غ` : '', T.adg_g ? F.adg_g >= T.adg_g : null)}
      ${kpi('معامل التحويل الغذائي', F.fcr != null ? `<span class="num">${F.fcr}</span>` : '—', 'كغ علف لكل كغ لحم', T.fcr ? `المستهدف <span class="num">${T.fcr}</span>، والأقل أفضل` : 'الأقل أفضل', T.fcr && F.fcr != null ? F.fcr <= T.fcr : null)}
      ${kpi('تكلفة الكيلو المكتسب', F.cost_per_kg_feed != null ? `<span class="fk-m">${money(F.cost_per_kg_feed, c)}</span>` : '—', 'علف لكل كغ زيادة', F.cost_per_kg_all != null && F.cost_per_kg_all !== F.cost_per_kg_feed ? `مع كل المصاريف ${moneyShort(F.cost_per_kg_all, c)}` : '')}
      ${kpi('نسبة النفوق', `<span class="num" dir="ltr">${nf.format(F.mortality_bps / 100)}%</span>`, `<span class="num">${F.dead}</span> من <span class="num">${F.heads0}</span> رأسًا`, `المقبول <span class="num">${nf.format(R.allow_mort_bps / 100)}%</span>`, F.mortality_bps <= R.allow_mort_bps)}</div>
      <div class="fmid">${chart ? `<div>${chart}</div>` : ''}<dl class="fnums"><div><dt>الزيادة الكلية للقطيع</dt><dd><span class="num">${nf.format(F.gain_kg)}</span> كغ</dd></div><div><dt>العلف في المدة</dt><dd><span class="num">${nf.format(F.feed_kg)}</span> كغ</dd></div><div><dt>علف الرأس يوميًا</dt><dd><span class="num">${F.feed_per_head_day}</span> كغ</dd></div><div><dt>الرؤوس الحية</dt><dd><span class="num">${F.alive}</span></dd></div></dl></div>`
      : `<p class="muted" style="margin:4px 0 12px">تظهر الزيادة اليومية ومعامل التحويل وتكلفة الكيلو بعد أول وزنين للقطيع.${T.adg_g || T.fcr ? ` المستهدف: ${T.adg_g ? `زيادة <span class="num">${T.adg_g}</span> غ يوميًا للرأس` : ''}${T.adg_g && T.fcr ? '، و' : ''}${T.fcr ? `معامل تحويل <span class="num">${T.fcr}</span>` : ''}.` : ''}</p>`}
    ${rule}
    ${F.deaths.length ? `<h3 class="fh3">سجل النفوق</h3><div class="scroll"><table><tr><th>التاريخ</th><th>الرؤوس</th><th>السبب</th><th>الطبيب</th><th>الأذن</th></tr>${F.deaths.map((x) => `<tr><td>${dt(x.at)}</td><td class="num">${x.heads}</td><td>${esc(x.cause)}</td><td>${esc(x.vet_name)}</td><td class="num">${esc(x.tags || '—')}</td></tr>`).join('')}</table></div>` : ''}
    ${F.credits.length ? `<ul class="fcred">${F.credits.map((x) => `<li><span>${esc(x.label)}</span><b>${money(x.amount, c)}</b>${x.status === 'pending' ? '<span class="tag warn">بانتظار التأمين</span>' : '<span class="tag ok">أُضيف إلى حساب الفرصة</span>'}</li>`).join('')}</ul>` : ''}
    ${admin}</section>`;
}
// لوحتا التداول بين المشاركين: الشراء من العروض، وبيع حصصك
function marketPanels(o, mk) {
  const v = o.value, c = o.currency, other = mk.listings.filter((l) => !l.mine), mine = mk.listings.filter((l) => l.mine);
  const free = mk.owned - mine.reduce((t, l) => t + l.shares, 0), live = v.basis !== 'cost';
  const buy = `<p class="small muted" style="margin:0 0 6px">عروض المشاركين قبل بيع الأصل، من الأرخص.${live ? ` قيمة الحصة اليوم ${moneyShort(v.per_share, c)}.` : ''}</p>
    ${other.length ? `<div class="mkt-list">${other.map((l) => `<form class="mkt-row" data-form="buyShares" data-id="${l.id}"><span><b>${money(l.price, c)}</b><small class="muted">${esc(l.seller)}، <span class="num">${l.shares}</span> حصة${live ? `، ${l.price >= v.per_share ? 'أعلى' : 'أقل'} من القيمة` : ''}</small></span>
      ${S.me ? `<span class="row"><input name="shares" type="number" min="1" max="${l.shares}" value="1" aria-label="عدد الحصص" style="width:64px"><button class="btn sm">اشترِ</button></span>` : ''}</form>`).join('')}</div>${S.me ? '' : needLogin('سجّل الدخول لتشتري')}` : '<p class="muted small">لا عروض بيع الآن. تابع الفرصة ليصلك إشعار بمراحلها.</p>'}
    <p class="small muted" style="margin:8px 0 0">بلا رسوم على المشتري. يصلك إيصال، وتصير الحصص باسمك فورًا.</p>`;
  const sell = `${mine.length ? `<h4 style="margin:0 0 4px">عروضك المفتوحة</h4>${mine.map((l) => `<div class="tk"><span><span class="num">${l.shares}</span> حصة × ${money(l.price, c)}</span><button type="button" class="btn sm ghost" data-act="cancelListing" data-id="${l.id}">ألغِ</button></div>`).join('')}` : ''}
    ${free > 0 ? `<form data-form="sellShares" data-id="${o.id}" class="mkt-sell"><p class="small muted" style="margin:6px 0">تملك <b class="num">${mk.owned}</b> حصة، منها <b class="num">${free}</b> غير معروضة.</p>
      <div class="row"><label>عدد الحصص<input name="shares" type="number" min="1" max="${free}" value="1" required></label><label>سعر الحصة $<input name="price" type="number" step="0.01" min="0.01" value="${((v.per_share || o.share_price) / 100).toFixed(2)}" required></label></div>
      <p class="small muted" style="margin:6px 0 0">رسوم المنصة ${nf.format(mk.fee_bps / 100)}% من ثمن البيع، تُخصم عند البيع فقط.</p>
      <button class="btn wide" style="margin-top:8px">اعرض للبيع</button></form>` : mine.length ? '' : '<p class="muted small">لا تملك حصصًا في هذه الفرصة.</p>'}`;
  return [['buy', 'اشترِ من مشارك', buy], ...(S.me && (mk.owned > 0) ? [['sell', 'بِع حصصك', sell]] : [])];
}

V.mine = async () => {
  if (!S.me) return needLogin();
  const [list, orders, pf, plans] = await Promise.all([api('GET', '/api/portfolio'), api('GET', '/api/orders'), api('GET', '/api/portfolio/summary'), api('GET', '/api/invest-plans')]);
  const KINDS = [['any', 'أي فرصة'], ['grain', 'الحبوب والأعلاف'], ['sheep', 'المواشي'], ['oil', 'زيت الزيتون']];
  const planCard = `<section class="card plans"><div class="row between"><h2>الاستثمار الشهري</h2><span class="small muted">مبلغ ثابت كل شهر في أقرب فرصة مفتوحة</span></div>
    ${plans.map((p) => `<div class="plan ${p.status}"><div><b>${money(p.amount)}</b> <span class="muted">كل شهر يوم <span class="num">${p.day}</span>، في ${esc(p.kind_name)}</span>${p.status === 'paused' ? ' <span class="tag warn">موقوفة</span>' : ' <span class="tag ok">فعّالة</span>'}
        ${p.last_note ? `<div class="small muted">آخر تنفيذ (${esc(p.last_month || '')}): ${esc(p.last_note)}</div>` : '<div class="small muted">تُنفَّذ أول مرة في يومها.</div>'}</div>
      <span class="row">${p.status === 'active' ? `<button type="button" class="btn sm ghost" data-act="planSet" data-id="${p.id}" data-to="paused">أوقف</button>` : `<button type="button" class="btn sm" data-act="planSet" data-id="${p.id}" data-to="active">استأنف</button>`}<button type="button" class="btn sm danger" data-act="planSet" data-id="${p.id}" data-to="deleted">احذف</button></span></div>`).join('')}
    ${plans.length < 3 ? `<form data-form="planNew" class="plan-new"><label>المبلغ الشهري $<input name="amount" type="number" min="10" step="1" value="100" required></label>
      <label>يوم التنفيذ<select name="day">${Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}</select></label>
      <label>في<select name="kind">${KINDS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label><button class="btn">ابدأ الخطة</button></form>
      <p class="small muted" style="margin:6px 0 0">في يومها يشتري التطبيق بالمبلغ ما يمكن من حصص أقرب فرصة مفتوحة من النوع الذي اخترته، ويصلك إيصال. إن لم يكفِ رصيدك أو لم توجد فرصة، يصلك إشعار ولا يُخصم شيء.</p>` : ''}</section>`;
  const T = pf.totals, hold = pf.holdings.filter((h) => h.state === 'confirmed' && h.payout == null);
  const pfRow = (h) => `<a class="pfrow" href="#/opps/${h.opportunity_id}"><span class="t"><b>${esc(h.title)}</b><small class="muted"><span class="num">${h.shares}</span> حصة، دفعت ${moneyShort(h.cost, h.currency)}</small></span>${h.series.length > 1 ? spark(h.series, 80, 30, sparkColor(h.pnl_bps)) : '<span></span>'}<span class="v"><b>${money(h.value_now, h.currency)}</b>${pnlChip(h.pnl_bps, h.pnl, h.currency)}</span></a>`;
  const holdCard = hold.length || pf.watch.length ? `<div class="grid g2">${hold.length ? `<section class="card"><h2>حصصي الآن</h2><div class="pflist">${hold.map(pfRow).join('')}</div><p class="small muted" style="margin:8px 0 0">القيمة تقديرية من نشرة الأسعار وسعر الصرف، والنتيجة الملزمة صافي البيع الفعلي.</p></section>` : ''}
    ${pf.watch.length ? `<section class="card"><h2>أتابعها</h2><div class="pflist">${pf.watch.map((w) => `<a class="pfrow" href="#/opps/${w.id}"><span class="t"><b>${esc(w.title)}</b><small class="muted">${O_ST[w.status][0]}</small></span>${w.value.series.length > 1 ? spark(w.value.series.map((x) => x.per_share), 80, 30, sparkColor(w.value.change_bps)) : '<span></span>'}<span class="v"><b>${money(w.value.per_share, w.currency)}</b>${w.value.basis !== 'cost' ? pnlChip(w.value.change_bps) : ''}</span></a>`).join('')}</div></section>` : ''}</div>` : '';
  const conf = list.filter((p) => p.state === 'confirmed');
  const paid = conf.reduce((t, p) => t + p.cost, 0), back = conf.reduce((t, p) => t + (p.payout ?? p.due ?? 0), 0);
  const settled = conf.filter((p) => (p.payout ?? p.due) != null), net = settled.reduce((t, p) => t + (p.payout ?? p.due) - p.cost, 0);
  const item = (p) => {
    const spent = p.actuals.expenses.reduce((t, e) => t + e.amount, 0);
    return `<div class="ticket"><h3 class="row between"><a href="#/opps/${p.opportunity_id}">${esc(p.title)}</a><span class="row">${tag(R_ST[p.state])}${tag(O_ST[p.opportunity_status])}</span></h3>
      ${shareGrid({ shares_total: p.shares_total }, { mine: p.shares })}
      <div class="tk" style="margin-top:8px"><span>حصصك</span><b><span class="num">${p.shares}</span> من <span class="num">${p.shares_total}</span>، أي <span class="num">${nf.format((p.shares / p.shares_total) * 100)}%</span></b></div>
      <div class="tk"><span>تكلفة الشراء</span><b>${money(p.cost, p.currency)}</b></div>
      ${(() => { const h = pf.holdings.find((x) => x.opportunity_id === p.opportunity_id && x.state === p.state); return h?.value_now != null && h.payout == null ? `<div class="tk"><span>قيمتها اليوم</span><b>${money(h.value_now, p.currency)} ${pnlChip(h.pnl_bps)}</b></div>` : ''; })()}
      <div class="tk"><span>الأصل</span><b><span class="num">${esc(p.asset.code)}</span>، ${O_ST[p.opportunity_status][0]}</b></div>
      ${p.state === 'held' ? `<div class="confirm" style="margin-top:8px">حجز مؤقت ينتهي خلال <b>${countdown(p.hold_expires_at)}</b><a class="btn wide" href="#/review/${p.reservation_id}">راجع وأكّد المشاركة</a></div>` : ''}
      ${p.state === 'confirmed' ? `<div class="tk"><span>المصاريف والرسوم الفعلية</span><b>${money(spent, p.currency)}</b></div><div class="tk"><span>حصيلة البيع</span><b>${money(p.actuals.sale, p.currency)}</b></div>
        ${res(p)}
        <details class="small" style="margin-top:8px"><summary>سجل العمليات والمصاريف${p.auctions.length ? ' والبيع' : ''}</summary>
          ${p.events.map((e) => `<div class="tk small"><span>${dt(e.at)}</span><b>${esc(e.note || O_ST[e.status][0])}</b></div>`).join('')}
          ${p.actuals.expenses.map((e) => `<div class="tk small"><span>مصروف: ${esc(e.label)}</span><b>${money(e.amount, p.currency)}</b></div>`).join('')}
          ${p.auctions.map((x) => `<div class="tk small"><span>سجل البيع</span><b><a href="#/auctions/${x.id}">المزاد رقم ${x.id}</a></b></div>`).join('')}
          <div class="tk small"><span>تقدير المصاريف عند الطرح</span><b>${money(p.estimates.expenses, p.currency)}</b></div></details>` : ''}</div>`;
  };
  return `<div class="head"><div><h1>حصصي</h1><p class="lead">ما دفعته، وما عاد إليك، ونتيجة كل حصة بعد البيع والمصاريف.</p></div><div class="row"><a class="btn ghost" href="#/print/statement">كشف الحساب الشهري</a><a class="btn ghost" href="#/opps">فرص الحصص</a></div></div>
    <div class="sum"><div><span>مشاركاتك المؤكدة</span><strong>${money(paid)}</strong></div><div><span>المستحق والمستلم</span><strong>${money(back)}</strong></div>
      <div><span>قيمة حصصك القائمة اليوم</span><strong>${money(T.value)}</strong>${T.invested ? pnlChip(T.pnl_bps, T.pnl) : ''}</div>
      <div><span>صافي ما بيع حتى الآن</span><strong class="${net >= 0 ? 'up' : 'down'}">${settled.length ? (net >= 0 ? 'ربح ' : 'خسارة ') + money(Math.abs(net)) : '—'}</strong></div></div>
    ${holdCard}${planCard}<h2 style="margin-top:4px">تفاصيل كل حصة</h2>
    <div class="grid g2">${list.map(item).join('') || '<div class="card empty">لم تشارك في أي فرصة بعد. <a href="#/opps">استكشف الفرص</a></div>'}</div>
    <section class="sec"><h2>متابعة التسليم والتسويات</h2>${ordersTable(orders)}</section>
    <div class="card row between"><span class="small muted">تحتاج رصيدًا للتجربة؟ هذه أموال افتراضية.</span><button class="btn ghost sm" data-act="topup">أضف 5,000 $ تجريبية</button></div>`;
};
function res(p) { // المستحق بعد البيع، ثم التوزيع المستلم، مع الربح أو الخسارة
  const amt = p.payout ?? p.due;
  if (amt == null) return '<div class="tk total"><span>النتيجة</span><b style="font-size:15px" class="muted">تظهر بعد البيع</b></div>';
  const pl = amt - p.cost;
  return `<div class="tk total"><span>${p.payout != null ? 'التوزيع المستلم' : 'المستحق لك'}</span><b>${money(amt, p.currency)}</b></div>
    <div class="tk"><span>نتيجة الحصة</span><b>${pl >= 0 ? `<span class="tag ok">ربح ${money(pl, p.currency)}</span>` : `<span class="tag bad">خسارة ${money(-pl, p.currency)}</span>`}</b></div>`;
}
// ───────── الاستلام: الرمز، الدفعات المسلَّمة، مهلة الاعتراض، والقرار ─────────
function disputesCard(list) {
  if (!list.length) return '';
  const open = list.filter((x) => x.status === 'open');
  const item = (x) => { const pend = x.handovers.filter((h) => h.status === 'pending').reduce((t, h) => t + h.seller_amount, 0);
    return `<li class="dsp ${x.status}"><div class="row between"><b>أمر ${x.order_id}: ${esc(x.title)}</b><span class="muted small">${dt(x.created_at)}</span></div>
    <div class="small muted">المشتري ${esc(x.buyer_name)}، البائع ${esc(x.seller_name)}. المحجوز الآن ${money(x.hold_amount - x.released - x.refunded, x.currency)}</div>
    <p>${esc(x.reason)}</p>${x.files.length ? `<div class="pf-files">${x.files.map(ofile).join('')}</div>` : ''}
    ${x.handovers.map((h) => `<div class="small">تسليم ${dt(h.at)}${h.weight_milli ? `، ${kgOf(h.weight_milli)}` : ''}${h.note ? `: ${esc(h.note)}` : ''}</div>${h.files.length ? `<div class="pf-files">${h.files.map(ofile).join('')}</div>` : ''}`).join('')}
    ${x.status === 'open' ? `<form class="f" data-form="disputeResolve" data-id="${x.id}"><label>القرار<select name="decision" required><option value="release">رفض الاعتراض وإتمام البيع</option><option value="partial">خصم جزئي يعود للمشتري</option><option value="refund">إعادة المبلغ كاملًا للمشتري</option></select></label>
      <label>مبلغ الخصم بالدولار (للخصم الجزئي، حتى <span class="num" dir="ltr">${nf.format(pend / 100)} $</span>)<input name="refund" type="number" min="0" step="0.01"></label><label class="full">سبب القرار<input name="note" maxlength="500" required placeholder="يصل للطرفين"></label><div class="full"><button class="btn sm">احسم الاعتراض</button></div></form>`
      : `<div class="small"><b>${DECIDE[x.decision]}</b>${x.refund ? ` (${money(x.refund, x.currency)})` : ''}${x.note ? `: ${esc(x.note)}` : ''}</div>`}</li>`; };
  return `<section class="card"><h2>الاعتراضات على الاستلام ${open.length ? `<span class="tag warn">${open.length} مفتوح</span>` : ''}</h2><ul class="hlist">${list.slice(0, 20).map(item).join('')}</ul></section>`;
}
const qtyTxt = (o, milli) => `<span class="num">${nf.format(milli / 1000)}</span> ${esc(o.unit || '')}`;
const ofile = (f) => f.kind === 'image' ? `<a class="pf-img" href="${f.url}" target="_blank" rel="noopener"><img src="${f.url}" alt="" loading="lazy"></a>` : f.kind === 'video' ? `<video class="pf-vid" src="${f.url}" controls preload="metadata" playsinline></video>` : `<a class="pf-doc" href="${f.url}" target="_blank" rel="noopener">${ic('slip')}<span>PDF</span></a>`;
const DECIDE = { release: 'رُفض الاعتراض وأُتمّ البيع', partial: 'خصم جزئي أُعيد للمشتري', refund: 'أُعيد المبلغ كاملًا' };
function deliverForm(o) {
  const whole = o.price_basis === 'lot' || o.price_basis === 'kg', left = (o.qty_all ?? 0) - (o.delivered_milli ?? 0);
  return `<details class="dlv"><summary class="btn sm">سلِّم</summary><form class="f" data-form="deliverOrder" data-id="${o.id}">
    <label>رمز الاستلام من المشتري<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" placeholder="6 أرقام"></label>
    ${whole ? '' : `<label>الكمية المسلَّمة الآن (${esc(o.unit || '')})<input name="qty" type="number" min="0" step="any" max="${left / 1000}" value="${left / 1000}" required></label>`}
    <label>الوزن عند التسليم كغ (اختياري)<input name="kg" type="number" min="0" step="0.1"></label><label class="full">ملاحظة<input name="note" maxlength="500" placeholder="حالة البضاعة عند التسليم"></label>
    ${o.category === 'livestock' ? (() => { const lv = o.listing_vet && Date.parse(o.listing_vet.issued_date) >= Date.now() - 30 * 86_400_000 ? o.listing_vet : null, req = lv ? '' : 'required';
      return `<fieldset class="full vetf"><legend>الشهادة البيطرية (إلزامية للمواشي)</legend>
      ${lv ? `<p class="small full" style="margin:0">تُستخدم شهادة العرض رقم <b class="num" dir="ltr">${esc(lv.cert_no)}</b>، ${esc(lv.issuer)}، بتاريخ <span class="num">${esc(lv.issued_date)}</span>. اكتب شهادة جديدة فقط إن تغيّرت.</p>` : ''}
      <label>رقم الشهادة<input name="vno" ${req} maxlength="60"></label><label>الطبيب البيطري<input name="vname" ${req} maxlength="120" placeholder="د. ..."></label>
      <label>تاريخ الشهادة<input name="vdate" type="date" ${req} value="${lv ? '' : new Date().toISOString().slice(0, 10)}"></label>
      <label>صورة الشهادة<input name="vfile" type="file" ${req} accept="image/jpeg,image/png,image/webp,application/pdf"></label></fieldset>`; })() : ''}
    <label class="full">صورة البضاعة ووصل الميزان<input name="files" type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,application/pdf"></label>
    ${can('admin', 'ops') ? '<label class="full">بلا رمز؟ اكتب السبب (للمدير فقط)<input name="nocode" maxlength="300" placeholder="مثل: المشتري حاضر بهويته وضاع جواله"></label>' : ''}
    <div class="full"><button class="btn sm">سجّل التسليم</button></div></form></details>`;
}
function settleRow(o) {
  const hs = o.handovers || [], ds = o.disputes || [], open = ds.find((x) => x.status === 'open');
  const code = o.handover_code ? `<div class="hcode"><span>رمز الاستلام</span><b class="num" dir="ltr">${o.handover_code}</b><small>أعطه لموظف المركز عند الاستلام فقط. المبلغ محجوز لدى البيزار حتى تستلم.</small></div>` : '';
  if (!code && !hs.length && !ds.length) return '';
  const part = o.qty_all && hs.length && o.delivered_milli < o.qty_all ? `<div class="small"><b>سُلّم ${qtyTxt(o, o.delivered_milli)} من ${qtyTxt(o, o.qty_all)}</b></div>` : '';
  const CONF = { buyer: 'أكّده المشتري', auto: 'تأكيد تلقائي بعد المهلة', admin: 'بقرار الإدارة' };
  const hline = (h) => { const vf = (h.files || []).filter((f) => f.tag === 'vet'), other = (h.files || []).filter((f) => f.tag !== 'vet'), vetMissing = h.vet_cert_no && !vf.length && !h.vet_doc_id;
    const mine = S.me?.id === o.buyer_id && h.status === 'pending' && !open;
    return `<li><div><b>سُلّم ${qtyTxt(o, h.qty_milli)}</b> <span class="muted small">${dt(h.at)}${h.by_name ? `، ${esc(h.by_name)}` : ''}${h.weight_milli ? `، الوزن ${kgOf(h.weight_milli)}` : ''}</span>
    ${h.status === 'pending' ? `<span class="tag warn">${open ? 'موقوف: اعتراض مفتوح' : vetMissing ? 'موقوف: بانتظار صورة الشهادة البيطرية' : `محجوز حتى يؤكد المشتري أو حتى ${dt(h.release_at)}`}</span>` : h.status === 'released' ? `<span class="tag ok">حُوّل الثمن، ${CONF[h.confirm_kind] || ''}</span>` : '<span class="tag bad">أُعيد للمشتري</span>'}</div>
    ${h.note ? `<div class="small">${esc(h.note)}</div>` : ''}${h.no_code ? `<div class="small warn-t">سُلّم بلا رمز: ${esc(h.no_code)}</div>` : ''}
    ${h.vet_cert_no ? `<div class="vetc"><span class="tag info">الشهادة البيطرية</span> <span class="small">رقم <b class="num" dir="ltr">${esc(h.vet_cert_no)}</b>، ${esc(h.vet_name)}، بتاريخ <span class="num">${esc(h.vet_date)}</span></span>${vf.length ? `<div class="pf-files">${vf.map(ofile).join('')}</div>` : h.vet_doc_id ? `<a class="small" href="#/auctions/${o.auction_id}">شهادة العرض نفسها، اعرضها في صفحة العرض</a>` : '<span class="small warn-t">لم تُرفع صورتها بعد</span>'}
      ${vetMissing && can('admin', 'ops', 'warehouse') ? `<form class="row" data-form="vetUp" data-id="${h.id}" style="gap:6px"><input name="files" type="file" required accept="image/jpeg,image/png,image/webp,application/pdf"><button class="btn sm ghost">ارفع صورة الشهادة</button></form>` : ''}</div>` : ''}
    ${other.length ? `<div class="pf-files">${other.map(ofile).join('')}</div>` : ''}
    ${mine && !vetMissing ? `<div class="row" style="gap:8px"><button class="btn sm" data-act="confirmHo" data-id="${h.id}">أؤكد الاستلام</button><span class="muted small">استلمت البضاعة سليمة وكاملة؟ يصل الثمن للبائع فورًا.</span></div>` : ''}</li>`; };
  const dline = (x) => `<li class="dsp ${x.status}"><div><b>${x.status === 'open' ? 'اعتراض مفتوح' : `اعتراض حُسم: ${DECIDE[x.decision]}${x.refund ? ` (${money(x.refund, o.currency)})` : ''}`}</b> <span class="muted small">${dt(x.created_at)}</span></div><div class="small">${esc(x.reason)}</div>${x.note ? `<div class="small muted">قرار الإدارة: ${esc(x.note)}</div>` : ''}${x.files?.length ? `<div class="pf-files">${x.files.map(ofile).join('')}</div>` : ''}
    ${x.status === 'open' && S.me?.id === o.buyer_id ? `<form class="row" data-form="disputeFiles" data-id="${x.id}" style="gap:6px;margin-top:6px"><input name="files" type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,application/pdf" required><button class="btn sm ghost">أضف صورًا</button></form>` : ''}</li>`;
  const canDispute = S.me?.id === o.buyer_id && !open && hs.some((h) => h.status === 'pending' && h.release_at > Date.now());
  const disputeForm = canDispute ? `<details class="dlv"><summary class="btn sm ghost">اعترض على الاستلام</summary><form class="f" data-form="disputeNew" data-id="${o.id}">
    <label class="full">ما العيب أو النقص؟<textarea name="reason" rows="2" required minlength="5" maxlength="1500" placeholder="مثل: نقص 3 أكياس، أو خروف أعرج"></textarea></label>
    <label class="full">صور أو فيديو<input name="files" type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,application/pdf"></label>
    <div class="full"><button class="btn sm">أرسل الاعتراض</button> <span class="muted small">يتوقف تحويل المبلغ للبائع حتى تقرر الإدارة.</span></div></form></details>` : '';
  return `<tr class="setrow"><td colspan="7"><div class="settle">${code}${part}${hs.length ? `<ul class="hlist">${hs.map(hline).join('')}</ul>` : ''}${ds.length ? `<ul class="hlist">${ds.map(dline).join('')}</ul>` : ''}${disputeForm}</div></td></tr>`;
}
function ordersTable(orders) {
  if (!orders.length) return '<div class="card empty">لا أوامر تسليم بعد</div>';
  return `<div class="card scroll"><table><tr><th>الأمر</th><th>السلعة</th><th>المشتري</th><th>البائع</th><th>الإجمالي</th><th>الحالة</th><th></th></tr>
    ${orders.map((o) => `<tr><td class="num">${o.id}</td><td><a href="#/auctions/${o.auction_id}">${esc(o.title)}</a></td><td>${esc(o.buyer_name)}</td><td>${esc(o.seller_name)}</td><td>${o.status === 'awaiting_weight' ? '<span class="muted small">بعد الوزن</span>' : money(o.total, o.currency) + fxEq(o.total, o.currency)}${o.weight_milli ? `<div class="small muted">${kgOf(o.weight_milli)}</div>` : ''}${o.commission > 0 ? `<div class="small muted">نسبة المنصة ${money(o.commission, o.currency)}</div>` : ''}${boardLine(o) ? `<div class="small muted">${boardLine(o)}</div>` : ''}${o.transport_buyer > 0 ? `<div class="small muted">نقل إلى ${esc([o.dest_center, o.dest_village].filter(Boolean).join('، '))} ${money(o.transport_buyer, o.currency)}</div>` : ''}${o.transport_seller > 0 && (S.me.id === o.seller_id || isStaff()) ? `<div class="small muted">نقل البائع ${money(o.transport_seller, o.currency)}</div>` : ''}</td><td>${tag(ORD[o.status])}</td>
    <td>${o.status === 'delivered' && S.me?.id === o.buyer_id ? (o.my_stars ? `<span class="stars small">قيّمتَ البائع <b aria-hidden="true">${'★'.repeat(o.my_stars)}${'☆'.repeat(5 - o.my_stars)}</b><span class="sr">${o.my_stars} من 5</span></span>` : `<form data-form="rate" data-id="${o.id}" class="row" style="gap:6px"><select name="stars" required aria-label="تقييم البائع" style="width:auto"><option value="">قيّم البائع</option><option value="5">٥ ممتاز</option><option value="4">٤ جيد جدًا</option><option value="3">٣ مقبول</option><option value="2">٢ ضعيف</option><option value="1">١ سيئ</option></select><input name="comment" maxlength="300" placeholder="ملاحظة، اختياري" aria-label="ملاحظة" style="width:150px"><button class="btn sm">أرسل</button></form>`) : ''}
    ${o.status === 'awaiting_payment' && S.me?.id === o.buyer_id ? `<a class="btn sm" href="#/pay/${o.id}">سدِّد</a>` : ''}${o.status === 'awaiting_payment' && can('admin', 'accountant') ? `<a class="btn sm ghost" href="#/pay/${o.id}">قبض نقدي</a>` : ''}
    ${o.category === 'livestock' && !o.arrived_at && ['awaiting_weight', 'awaiting_payment', 'paid'].includes(o.status) && can('admin', 'ops', 'warehouse') ? `<button class="btn sm ghost" data-act="arrived" data-id="${o.id}">وصلت المركز</button>` : ''}
    ${o.status === 'paid' && (o.category !== 'livestock' || o.arrived_at) && can('admin', 'ops', 'warehouse') ? deliverForm(o) : ''}
    ${o.price_basis === 'kg' && ['awaiting_weight', 'awaiting_payment'].includes(o.status) && can('admin', 'ops', 'warehouse') ? weighForm(o) : ''}
    ${['awaiting_payment', 'awaiting_weight'].includes(o.status) && can('admin', 'ops') ? `<button class="btn sm danger" data-act="voidOrder" data-id="${o.id}">${o.status === 'awaiting_weight' ? 'ألغِ الأمر' : 'ألغِ لعدم السداد'}</button>` : ''}</td></tr>${settleRow(o)}`).join('')}</table></div>`;
}

const sq = (s, milli) => `<span class="num">${nf.format(milli / 1000)}</span> ${SHIP_UNIT[s.category]}`;
function shipCard(s, staff) {
  const pct = Math.min(100, Math.round((s.reserved_milli / s.goal_milli) * 100));
  const toReceive = s.reserved_milli - s.accepted_milli, toDeliver = s.accepted_milli - s.delivered_milli;
  const forms = [];
  if (staff && s.gap_milli > 0 && can('admin', 'ops')) forms.push(`<form data-form="shipReserve" data-id="${s.id}" class="row"><input name="qty" type="number" step="${s.category === 'grain' ? '0.001' : '1'}" min="0" max="${s.gap_milli / 1000}" value="${s.gap_milli / 1000}" style="width:105px" required aria-label="الكمية">
    <select name="source" style="width:auto" aria-label="مصدر التغطية"><option>مخزون المركز</option><option>مورد آخر</option></select><button class="btn sm ghost">تأكيد كمية إضافية</button></form>`);
  if (staff && toReceive > 0 && can('admin', 'ops', 'warehouse')) forms.push(`<form data-form="shipReceive" data-id="${s.id}" class="row"><input name="name" placeholder="المورّد أو مرجع الدفعة" style="width:170px" maxlength="90" required>
    <input name="qty" type="number" step="${s.category === 'grain' ? '0.001' : '1'}" min="0" max="${toReceive / 1000}" placeholder="المقبول" style="width:95px" required>${s.category === 'grain' ? '<input name="rejected" type="number" step="0.001" min="0" value="0" style="width:95px" aria-label="المرفوض بالطن" title="المرفوض بالطن">' : ''}<button class="btn sm">${SHIP_ACT[s.category]}</button></form>`);
  if (staff && toDeliver > 0 && can('admin', 'ops', 'warehouse')) forms.push(`<form data-form="shipDeliver" data-id="${s.id}" class="row"><input name="qty" type="number" step="${s.category === 'grain' ? '0.001' : '1'}" min="0" max="${toDeliver / 1000}" value="${toDeliver / 1000}" style="width:105px" required aria-label="الكمية المسلّمة"><button class="btn sm ghost">تسجيل تسليم</button></form>`);
  return `<article class="card"><div class="row between">${mark(s.category)}<span class="tag ${SHIP_TAG[s.state]}">${s.state_label}</span></div>
    <h3>${esc(s.title)} <span class="muted small num">#${s.id}</span></h3><p class="muted small">${esc(s.delivery_at || '—')} · ${esc(s.party)}${s.recurring ? ' · <span class="tag info">أسبوعي متكرر</span>' : ''}</p>
    <div class="grid g4 small" style="gap:6px;margin:8px 0"><div><span class="muted">مطلوب</span><br><b>${sq(s, s.goal_milli)}</b></div><div><span class="muted">مؤكد</span><br><b>${sq(s, s.reserved_milli)}</b></div><div><span class="muted">مقبول</span><br><b>${sq(s, s.accepted_milli)}</b></div><div><span class="muted">مسلَّم</span><br><b>${sq(s, s.delivered_milli)}</b></div></div>
    <div class="bar" role="progressbar" aria-label="تغطية الطلب" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
    ${s.gap_milli > 0 ? `<p class="small" style="margin:8px 0 0;color:var(--warn)">العجز ${sq(s, s.gap_milli)}${staff ? ' — غطِّه من مخزون المركز أو من مورد آخر' : ''}</p>` : ''}
    ${forms.length ? `<div class="grid" style="gap:8px;margin-top:10px">${forms.join('')}</div>` : ''}
    ${s.receipts.length ? `<details style="margin-top:8px"><summary class="small">دفعات الاستلام (${s.receipts.length})</summary><div class="grid" style="gap:6px;margin-top:6px">${s.receipts.map((r) => `<div class="receipt small"><span>${esc(r.name)}${r.rejected_milli ? ` <span class="muted">· مرفوض ${sq(s, r.rejected_milli)}</span>` : ''}</span><b>${sq(s, r.qty_milli)}</b></div>`).join('')}</div></details>` : ''}</article>`;
}
V.supply = async () => {
  if (!S.me) return `<h1>طلبات التوريد</h1>${needLogin('سجّل الدخول لتطلب توريدًا')}`;
  const list = await api('GET', '/api/shipments');
  const mine = isStaff() ? list.filter((s) => s.user_id === S.me.id) : list;
  return `<h1>طلبات التوريد</h1><p class="muted">اختر الخدمة وسجّل طلبًا من الجوال.</p>
  <div class="grid g4">${Object.keys(SHIP_UNIT).map((c) => `<button type="button" class="card tile" data-act="pickCat" data-id="${c}" style="text-align:start;cursor:pointer">${mark(c)}<h3 style="margin-top:6px">${CAT[c]}</h3><p class="muted small" style="margin:0">${SHIP_DESC[c]}</p></button>`).join('')}</div>
  <form class="card f" data-form="shipNew" id="shipNew">
    <label>القسم<select name="category">${Object.keys(SHIP_UNIT).map((c) => `<option value="${c}">${CAT[c]}</option>`).join('')}</select></label>
    <label>الكمية (<span id="shipUnit">طن</span>)<input name="qty" type="number" step="0.001" min="0.001" required></label>
    <label>وصف الطلب<input name="title" maxlength="90" required placeholder="مثال: شحنة شعير"></label>
    <label>العميل أو الجهة<input name="party" maxlength="90" value="${esc(S.me.name)}" required></label>
    <label>موعد التسليم<input name="delivery_at" maxlength="60" placeholder="مثال: الخميس، أو كل خميس ٦ صباحًا"></label>
    <label class="row"><input name="recurring" type="checkbox" style="width:auto"> طلب أسبوعي متكرر (للجزارين)</label>
    <div class="full"><button class="btn">حفظ الطلب</button></div>
  </form>
  <h2>طلباتي</h2><div class="grid g3">${mine.map((s) => shipCard(s, false)).join('') || '<div class="card empty">لا طلبات بعد</div>'}</div>`;
};

function opsList() {
  const { st, cat, q } = S.ops;
  const list = S.ships.filter((s) => (cat === 'all' || s.category === cat) && (st === 'all' || s.state === st) && (s.title.includes(q) || s.party.includes(q)));
  return list.map((s) => shipCard(s, true)).join('') || '<div class="card empty">لا توجد طلبات مطابقة.</div>';
}
V.ops = async () => {
  if (!isStaff()) return '<div class="card empty">هذه الصفحة للموظفين</div>';
  S.ships = await api('GET', '/api/shipments');
  const active = S.ships.filter((s) => s.state !== 'done');
  const chip = (group, key, label) => `<button type="button" class="chip ${S.ops[group] === key ? 'on' : ''}" data-act="opsFilter" data-id="${group}:${key}">${label}</button>`;
  return `<h1>أكمل الشحنة</h1><p class="muted">تابع المطلوب، والمؤكد من الموردين، والمقبول بعد الفحص، والمسلَّم للعميل.</p>
  <div class="grid g4"><div class="card stat"><span>الطلبات النشطة</span><strong class="num">${active.length}</strong></div><div class="card stat"><span>تحتاج استكمالًا</span><strong class="num">${active.filter((s) => s.gap_milli > 0).length}</strong></div>
    <div class="card stat"><span>جاهزة للتسليم</span><strong class="num">${active.filter((s) => s.state === 'ready').length}</strong></div><div class="card stat"><span>تم تسليمها</span><strong class="num">${S.ships.length - active.length}</strong></div></div>
  <div class="row">${chip('st', 'all', 'الكل')}${chip('st', 'need', 'قيد التنفيذ')}${chip('st', 'ready', 'جاهز')}${chip('st', 'done', 'تم التسليم')}<span class="muted">|</span>${chip('cat', 'all', 'كل الأقسام')}${Object.keys(SHIP_UNIT).map((c) => chip('cat', c, CAT[c])).join('')}
    <input id="opsSearch" type="search" placeholder="ابحث باسم العملية أو العميل" aria-label="البحث في الطلبات" value="${esc(S.ops.q)}" style="width:min(100%,260px);margin-inline-start:auto"></div>
  <div class="grid g2" id="opsList">${opsList()}</div>`;
};

V.make = async () => {
  if (!isStaff()) return '<div class="card empty">هذه الصفحة للموظفين</div>';
  const list = await api('GET', '/api/production');
  return `<h1>التصنيع والتعبئة</h1><p class="muted">أمر الإنتاج، قائمة المواد، والإنتاج الجزئي.</p>${list.map((p) => { const left = p.planned_kg - p.made_kg; return `
  <div class="grid g4"><div class="card stat"><span>المخطط بالكيلوغرام</span><strong class="num">${nf.format(p.planned_kg)}</strong></div><div class="card stat"><span>المعبأ بالكيلوغرام</span><strong class="num">${nf.format(p.made_kg)}</strong></div>
    <div class="card stat"><span>الأكياس المنتجة</span><strong class="num">${nf.format(p.made_kg / p.bag_kg)}</strong></div><div class="card stat"><span>متبقي بالكيلوغرام</span><strong class="num">${nf.format(left)}</strong></div></div>
  <div class="card"><h3>${esc(p.title)}</h3><p class="muted small">قائمة المواد · ${esc(p.bom)} · وزن الكيس ${p.bag_kg} كغ</p>
    ${left > 0 ? (can('admin', 'ops', 'warehouse') ? `<form data-form="produce" data-id="${p.id}" class="row"><label>عدد الأكياس<input name="bags" type="number" min="1" max="${left / p.bag_kg}" step="1" required style="width:130px"></label><button class="btn" style="align-self:end">تسجيل إنتاج جزئي</button></form>` : '') : '<p class="tag ok">اكتمل إنتاج الكمية المخططة.</p>'}</div>`; }).join('')}
  <p class="small muted">الصرف الفعلي للمواد، الفاقد، وتكلفة الدفعة الناتجة: في المرحلة التالية.</p>`;
};

const sheet = (title, no, body, back = ['#/feed', 'العودة إلى المراكز'], tools = '') => `<div class="row between noprint"><a href="${back[0]}">${back[1]}</a>${tools}<button class="btn" type="button" data-act="print">اطبع</button></div>
  <article class="sheet"><header><div><b class="sheet-brand">البيزار</b><span>مركز التجميع</span></div><div><h2>${title}</h2><span class="num">رقم ${no}</span></div></header>${body}
  <footer>وثيقة تجريبية من الوضع التجريبي، وليست مستندًا ماليًا معتمدًا.</footer></article>`;

// ① مراجعة قبل تأكيد المشاركة، مثل شاشة مراجعة الأمر في تطبيقات الأسهم
V.review = async (id) => {
  if (!S.me) return needLogin();
  const r = await api('GET', `/api/reservations/${id}/review`), o = r.opportunity, c = o.currency;
  if (r.status === 'confirmed') return `<div class="card empty">هذه المشاركة مؤكدة. <a href="#/mine">حصصي</a></div>`;
  if (r.status !== 'held') return `<div class="card empty">انتهت مهلة هذا الحجز. <a href="#/opps/${o.id}">احجز من جديد</a></div>`;
  const line = (t, v, cls = '') => `<div class="tk ${cls}"><span>${t}</span><b>${v}</b></div>`;
  return `<a href="#/opps/${o.id}">العودة إلى الفرصة</a>
  <div class="split"><div class="grid"><div class="card"><h1 class="title" style="margin:0 0 4px">راجع مشاركتك</h1><p class="lead" style="margin:0 0 12px">${esc(o.title)}</p>
    <h3>ما يُخصم الآن من محفظتك</h3>
    ${line(`${r.shares} حصة × ${money(r.share_price, c)}`, money(r.cost, c))}
    ${line('منها لشراء الأصل', money(r.to_asset, c), 'small')}${line('ومنها احتياط للمصاريف، يعود إليك ما لا يُصرف', money(r.to_reserve, c), 'small')}
    ${line('رسوم المنصة الآن', money(0, c))}
    ${line('المجموع الذي يُخصم الآن', money(r.cost, c), 'total')}
    <h3 style="margin-top:16px">ما يُخصم لاحقًا من حصيلة البيع (تقديرات)</h3>
    ${line(`نصيبك من المصاريف المقدّرة (${nf.format(r.ownership_bps / 100)}% من الفرصة)`, money(r.est_expenses, c))}
    ${line(`رسوم المنصة ${nf.format(r.fee_bps / 100)}% من حصيلة البيع`, r.est_fee != null ? `نحو ${money(r.est_fee, c)}` : '<span class="muted small">تُحسب عند البيع</span>')}
    ${r.est_sale != null ? line('نصيبك من سعر البيع المتوقع', money(r.est_sale, c)) + line('الصافي المتوقع لك إن بيع بالسعر المتوقع', money(r.est_net, c), 'total') : ''}
    <p class="small muted" style="margin:8px 0 0">التقديرات ليست وعدًا بربح. النتيجة الفعلية صافي البيع بعد المصاريف الفعلية، وقد تكون خسارة.</p></div></div>
  <div class="side"><div class="ticket"><h3>محفظتك</h3>
    ${line('الرصيد الآن', money(r.balance, c))}${line('بعد التأكيد', money(r.balance_after, c), 'total')}
    ${r.enough ? `<button class="btn wide" data-act="confirmRes" data-id="${r.reservation_id}">أكّد واخصم ${money(r.cost, c)}</button>` : `<p class="small" style="color:var(--bad)">رصيدك لا يكفي.</p><button class="btn ghost wide" data-act="topup">أضف 5,000 $ تجريبية</button>`}
    <p class="small muted" style="margin:8px 0 0">الحجز ينتهي خلال <b>${countdown(r.expires_at)}</b>. بعد التأكيد يصلك إيصال فيه كل سطر.</p></div></div></div>`;
};
// ───────── المستندات المالية: قالب واحد للإيصال وكشف الحساب ─────────
// المبلغ بعمودين: بالليرة حسب سعر صرف يوم المستند، وبالدولار كما قُيِّد. السالب بين قوسين على طريقة المحاسبة
const docSyp = (minor, rate) => (rate ? nf.format(Math.round((Math.abs(minor) * rate) / 10000)) : '—');
const docUsd = (minor) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(minor) / 100);
const docAmt = (minor, rate) => { const neg = minor < 0; return `<td class="dm c-syp ${neg ? 'neg' : ''}">${neg ? '(' : ''}${docSyp(minor, rate)}${neg ? ')' : ''}</td><td class="dm c-usd ${neg ? 'neg' : ''}">${neg ? '(' : ''}${docUsd(minor)}${neg ? ')' : ''}</td>`; };
const docDate = (ms) => new Date(ms).toLocaleString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function doc({ kind, no, issued, status, hero, meta, body, back, tools = '', rate }) {
  return `<div class="row between noprint docbar"><a href="${back[0]}">${back[1]}</a><span class="row">${tools}<button class="btn" type="button" data-act="print">اطبع أو احفظ PDF</button></span></div>
  <article class="doc">
    <header class="doc-head">
      <div class="doc-brand"><span class="doc-mark" aria-hidden="true">${ic('grain')}</span><span><b>البيزار</b><small>مركز حصاد البلد، منبج، ريف حلب</small><small dir="ltr">albizar.com</small></span></div>
      <div class="doc-id"><span class="doc-kind">${kind}</span><span>رقم <b class="num" dir="ltr">${no}</b></span><span>${issued}</span>${status ? `<span class="doc-status ${status[1]}">${status[0]}</span>` : ''}</div>
    </header>
    <section class="doc-hero"><span>${hero.label}</span><b><span class="num">${docSyp(hero.amount, rate)}</span> <small>ل.س</small></b><em class="num" dir="ltr">$ ${docUsd(hero.amount)}</em></section>
    <dl class="doc-meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${body}
    <footer class="doc-foot"><p>${rate ? `سعر الصرف المعتمد في هذا المستند: <b class="num">${nf.format(rate / 100)}</b> ل.س للدولار، كما حددته إدارة البيزار يومها. المبالغ مقيّدة بالدولار.` : 'المبالغ بالدولار كما قُيِّدت.'}</p>
      <p>صدر إلكترونيًا من منصة البيزار، ولا يحتاج إلى توقيع أو ختم. للاستفسار: «اسأل الدلال» في التطبيق، أو مركز حصاد البلد.</p>
      ${S.users?.length ? '<p class="doc-demo">وضع تجريبي: الأرصدة والأسعار افتراضية، وهذا المستند ليس مستندًا ماليًا معتمدًا.</p>' : ''}</footer>
  </article>`;
}
const docTable = (rows, rate, head = 'البيان') => `<table class="doc-lines"><thead><tr><th>${head}</th><th class="dm">ل.س</th><th class="dm">$</th></tr></thead><tbody>${rows}</tbody></table>`;

// نموذج الشهادة الصحية البيطرية: يُطبع معبّأ ببيانات العرض، يملؤه الطبيب ويوقّعه ويختمه، ثم يُصوَّر ويُرفع في «الوثائق»
V.printVet = async (id, oppId) => {
  // ثلاث حالات: من عرض مواشٍ في السوق، أو من فرصة حصص مواشٍ (مع مستندات الفرصة)، أو نموذج فارغ يُملأ باليد
  let a = {}, o = null;
  if (oppId) { o = await api('GET', `/api/opportunities/${oppId}`); const f = o.fatten, last = f?.series?.at(-1);
    a = { seller_name: o.manager, location: o.asset.location, center_name: o.asset.location, species: 'sheep', quantity_milli: f ? f.alive * 1000 : o.asset.quantity_milli, avg_weight_kg: last ? Math.round(last.avg_kg) : null }; }
  else if (id) a = await api('GET', `/api/auctions/${id}`);
  const today = new Date().toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'long', year: 'numeric' });
  const blank = (w = '100%') => `<span class="vf-line" style="min-width:${w}"></span>`;
  const box = (t) => `<span class="vf-box"><i></i>${t}</span>`;
  const val = (x) => (x ? `<b>${x}</b>` : blank());
  const exam = [['الحرارة', 'طبيعية / مرتفعة: ____ م°'], ['الحالة العامة والشهية', ''], ['الجهاز التنفسي', 'سعال، إفرازات أنفية'], ['الجهاز الهضمي', 'إسهال، انتفاخ'], ['الجلد والصوف', 'جرب، قمل، قراد'],
    ['الفم والأقدام', 'تقرحات، عرج'], ['العيون والأغشية المخاطية', 'شحوب، احمرار'], ['الغدد اللمفاوية والضرع', 'تضخم، التهاب']];
  const vacc = ['الحمى القلاعية', 'طاعون المجترات الصغيرة (PPR)', 'جدري الأغنام والماعز', 'التسمم المعوي (الإنتيروتوكسيميا)', 'الحمى المالطية (البروسيلا)', ''];
  return `${o ? docNav(o.id, 'vet', { cert: !!o.my_shares, live: true }) : `<div class="row between noprint docbar">${a.id ? `<a href="#/auctions/${a.id}">رجوع إلى العرض</a>` : `<a href="#/livestock">رجوع</a>`}<span class="row"><button class="btn" type="button" data-act="print">اطبع أو احفظ PDF</button></span></div>`}
  <article class="doc vetdoc">
    <header class="doc-head">
      <div class="doc-brand"><span class="doc-mark" aria-hidden="true">${ic('grain')}</span><span><b>البيزار</b><small>مركز حصاد البلد، منبج، ريف حلب</small><small dir="ltr">albizar.com</small></span></div>
      <div class="doc-id"><span class="doc-kind">شهادة صحية بيطرية للمواشي</span><span>${o ? `للفرصة: قطيع <b class="num" dir="ltr">${esc(o.asset.code)}</b>` : `للعرض رقم ${a.id ? `<b class="num" dir="ltr">${a.id}</b>` : blank('90px')}`}</span><span class="vf-no">رقم الشهادة ${blank('120px')}</span></div>
    </header>
    <section class="vf-sec"><h3><span>١</span>${o ? 'المالك والقطيع' : 'المالك والعرض'}</h3>
      <dl class="vf-grid"><div><dt>${o ? 'الجهة المديرة (نيابة عن المشاركين)' : 'اسم المالك'}</dt><dd>${val(esc(a.seller_name || ''))}</dd></div><div><dt>رقم هاتفه</dt><dd>${blank()}</dd></div>
      <div><dt>مكان وجود الحيوانات</dt><dd>${val(esc(a.location || ''))}</dd></div><div><dt>مركز التسليم</dt><dd>${val(esc(a.center_name || ''))}</dd></div></dl></section>
    <section class="vf-sec"><h3><span>٢</span>الحيوانات المفحوصة</h3>
      <dl class="vf-grid g4"><div><dt>النوع</dt><dd>${val(SPECIES[a.species])}</dd></div><div><dt>السلالة</dt><dd>${val(esc(a.breed || ''))}</dd></div><div><dt>الجنس</dt><dd>${val(SEX[a.sex])}</dd></div><div><dt>العمر التقريبي</dt><dd>${val(a.age_months ? ageOf(a.age_months) : '')}</dd></div>
      <div><dt>العدد</dt><dd>${val(a.quantity_milli ? `<span class="num">${nf.format(a.quantity_milli / 1000)}</span> رأسًا` : '')}</dd></div><div><dt>متوسط الوزن</dt><dd>${val(a.avg_weight_kg ? `<span class="num">${a.avg_weight_kg}</span> كغ` : '')}</dd></div>
      <div class="w2"><dt>أرقام الأذن أو الوسم</dt><dd>${blank()}</dd></div></dl></section>
    <section class="vf-sec"><h3><span>٣</span>الفحص السريري <small>تاريخ الفحص: ${blank('120px')}</small></h3>
      <table class="vf-t"><thead><tr><th>البند</th><th>سليم</th><th>غير سليم</th><th>ملاحظات</th></tr></thead><tbody>
      ${exam.map(([k, h]) => `<tr><td>${k}${h ? `<small>${h}</small>` : ''}</td><td class="c">${box('')}</td><td class="c">${box('')}</td><td></td></tr>`).join('')}</tbody></table>
      <p class="vf-p">لا توجد أعراض: ${box('الحمى القلاعية')}${box('طاعون المجترات الصغيرة')}${box('جدري الأغنام')}${box('البروسيلا')}</p><p class="vf-p vf-fill">أعراض أخرى أو ملاحظات: ${blank()}</p></section>
    <section class="vf-sec vf-page"><h3><span>٤</span>التحصينات والمعالجات</h3>
      <table class="vf-t"><thead><tr><th>اللقاح أو الدواء</th><th>التاريخ</th><th>رقم التشغيلة</th><th>فترة السحب قبل الذبح</th></tr></thead><tbody>
      ${vacc.map((x) => `<tr><td>${x || '&nbsp;'}</td><td></td><td></td><td></td></tr>`).join('')}</tbody></table>
      <p class="vf-p vf-fill">مضادات حيوية أو طاردات ديدان خلال آخر 30 يومًا: ${box('لا')}${box('نعم، آخر جرعة بتاريخ')}${blank('120px')}</p></section>
    <section class="vf-sec vf-dec"><h3><span>٥</span>قرار الطبيب البيطري</h3>
      <p class="vf-p">أشهد أنني فحصت الحيوانات الموصوفة أعلاه بتاريخه، وأنها:</p>
      <div class="vf-opts">${box('سليمة وخالية من أعراض الأمراض المعدية والسارية')}${box('صالحة للنقل')}${box('صالحة للذبح بعد انتهاء فترة السحب')}</div><p class="vf-p vf-fill">${box('غير صالحة، والسبب:')}${blank()}</p>
      <p class="vf-p small">تصلح هذه الشهادة <b>30 يومًا</b> من تاريخ الفحص، وتسقط إن ظهرت على أي حيوان أعراض مرض بعد الفحص.</p></section>
    <section class="vf-sign">
      <dl class="vf-grid g2"><div><dt>اسم الطبيب البيطري</dt><dd>${blank()}</dd></div><div><dt>رقم القيد في نقابة الأطباء البيطريين</dt><dd>${blank()}</dd></div>
      <div><dt>العيادة أو دائرة الصحة الحيوانية</dt><dd>${blank()}</dd></div><div><dt>هاتف الطبيب</dt><dd>${blank()}</dd></div>
      <div><dt>تاريخ الإصدار</dt><dd>${blank()}</dd></div><div><dt>التوقيع</dt><dd>${blank()}</dd></div></dl>
      <div class="vf-stamp">ختم الطبيب<br>أو الجهة البيطرية</div></section>
    <footer class="doc-foot"><p>بعد التوقيع والختم: صوّر الشهادة كاملة ${o ? `وارفعها في قسم «الإثباتات» بصفحة الفرصة، مع رقمها واسم الطبيب وتاريخها. تُفحص المواشي عند الشراء وعند كل نقل أو بيع، ولا يُباع القطيع قبلها.` : `وارفعها في قسم «الوثائق» بصفحة العرض${a.id ? ` رقم <span class="num">${a.id}</span>` : ''}، مع رقمها واسم الطبيب وتاريخها. لا يُعتمد عرض المواشي ولا تُسلَّم قبلها.`}</p>
      <p>نموذج من منصة البيزار طُبع في ${today}. إن كانت لدى مديرية الزراعة أو الطب البيطري شهادة رسمية معتمدة فهي تكفي بدل هذا النموذج.</p>
      ${S.users?.length ? '<p class="doc-demo">وضع تجريبي: البيانات افتراضية.</p>' : ''}</footer>
  </article>`;
};

// ───────── شهادة ملكية الحصص، ووثيقة ملكية الأصل، والتحقق العام ─────────
const KIND_AR = { grain: 'حبوب', feed: 'أعلاف', sheep: 'مواشٍ', oil: 'زيت زيتون', other: 'أصل' };
const longDate = (ms) => new Date(ms).toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'long', year: 'numeric' });
// ===== مستندات الفرصة: هوية واحدة للشهادة والسند والنشرة والتوقعات =====
// رمز QR يُرسم محليًا (مكتبة qrcode-generator، رخصة MIT) فلا تخرج بيانات الشهادة إلى أي خدمة خارجية
const qrSvg = (text, px = 112, dark = '#142a21') => {
  if (!window.qrcode) return '';
  const q = window.qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return `<svg class="qr" viewBox="-2 -2 ${n + 4} ${n + 4}" width="${px}" height="${px}" role="img" aria-label="رمز QR" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="${dark}"/></svg>`;
};
// زخرفة «غيلوش» كالتي في الأوراق المالية: منحنيات متداخلة يصعب نسخها بدقة
const guilloche = (R, k, rings, col, w = 0.6) => {
  let out = '';
  for (let j = 0; j < rings; j++) {
    const base = R * (0.62 + j * 0.055), amp = R * 0.07, ph = (j * Math.PI) / rings; let d = '';
    for (let t = 0; t <= 720; t++) { const th = (t / 720) * Math.PI * 2, r = base + amp * Math.sin(k * th + ph);
      d += `${t ? 'L' : 'M'}${(r * Math.cos(th)).toFixed(1)} ${(r * Math.sin(th)).toFixed(1)}`; }
    out += `<path d="${d}Z" fill="none" stroke="${col}" stroke-width="${w}"/>`;
  }
  return out;
};
// ختم منصة البيزار الرسمي: دائري بحبر واحد، نص عربي أعلى الحلقة وإنجليزي أسفلها، زخرفة أمنية متشابكة، وسنبلة في الوسط.
// كل وثيقة تحمل رمزها وتاريخها داخل الختم، فلا يُنقل ختم وثيقة إلى أخرى.
const isoDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
let sealN = 0;
const sealSvg = ({ code = '', date = '', ink = '#1f5a3e', size = 132, tilt = -9, label = 'ختم إلكتروني معتمد' } = {}) => {
  const id = `bzs${++sealN}`, C = 120, ring = (r, w, extra = '') => `<circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="${ink}" stroke-width="${w}" ${extra}/>`;
  const rose = (() => { let o = ''; for (let j = 0; j < 3; j++) { let d = ''; const base = 58 + j * 2.4, amp = 4.2, ph = (j * Math.PI) / 3;
    for (let t = 0; t <= 720; t++) { const th = (t / 720) * Math.PI * 2, r = base + amp * Math.sin(18 * th + ph); d += `${t ? 'L' : 'M'}${(C + r * Math.cos(th)).toFixed(2)} ${(C + r * Math.sin(th)).toFixed(2)}`; }
    o += `<path d="${d}Z" fill="none" stroke="${ink}" stroke-width=".45"/>`; } return o; })();
  const ticks = Array.from({ length: 72 }, (_, i) => { const a = (i / 72) * Math.PI * 2, r1 = 76.5, r2 = i % 6 ? 78.5 : 80; return `<line x1="${(C + r1 * Math.cos(a)).toFixed(2)}" y1="${(C + r1 * Math.sin(a)).toFixed(2)}" x2="${(C + r2 * Math.cos(a)).toFixed(2)}" y2="${(C + r2 * Math.sin(a)).toFixed(2)}" stroke="${ink}" stroke-width=".7"/>`; }).join('');
  const star = (x, y) => `<path transform="translate(${x} ${y})" d="M0-5L1.3-1.3 5 0 1.3 1.3 0 5-1.3 1.3-5 0-1.3-1.3Z" fill="${ink}"/>`;
  const micro = Array(14).fill('ALBIZAR • SECURE • ').join('');
  return `<svg class="bz-seal" viewBox="0 0 240 240" width="${size}" height="${size}" style="transform:rotate(${tilt}deg)" role="img" aria-label="ختم منصة البيزار${code ? `، ${esc(code)}` : ''}">
  <defs><path id="${id}t" d="M${C - 93} ${C} A93 93 0 0 1 ${C + 93} ${C}"/><path id="${id}b" d="M${C - 99.5} ${C} A99.5 99.5 0 0 0 ${C + 99.5} ${C}"/><path id="${id}m" d="M${C} ${C - 105.5} A105.5 105.5 0 0 1 ${C} ${C + 105.5} A105.5 105.5 0 0 1 ${C} ${C - 105.5}"/>
    <filter id="${id}f" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="1" seed="${(code.length * 7) % 97 || 3}"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -.9 1.32"/><feComposite in="SourceGraphic" operator="in"/></filter></defs>
  <g filter="url(#${id}f)" fill="${ink}" font-family="Hasad,Tahoma,sans-serif">
    ${ring(116, 3.2)}${ring(110.5, .8)}
    <text font-size="3.6" letter-spacing=".35" font-family="Arial,sans-serif" font-weight="700" direction="ltr"><textPath href="#${id}m">${micro}</textPath></text>
    ${ring(101.5, .5, 'stroke-dasharray="1 2.2"')}
    <text font-size="13.5" font-weight="700" text-anchor="middle" direction="rtl"><textPath href="#${id}t" startOffset="50%">منصة البيزار · منبج، ريف حلب</textPath></text>
    <text font-size="10.5" font-weight="700" text-anchor="middle" font-family="Arial,sans-serif" letter-spacing="1.6" direction="ltr"><textPath href="#${id}b" startOffset="50%">AL-BIZAR · ALBIZAR.COM</textPath></text>
    ${star(C - 97, C)}${star(C + 97, C)}
    ${ring(83, 1.6)}${ticks}${ring(74.5, .6)}${rose}${ring(50, 1.3)}${ring(47, .5)}
    <g transform="translate(${C - 12} ${C - 46})" fill="none" stroke="${ink}" stroke-width="2.1" stroke-linecap="round">${IC.grain}</g>
    <text x="${C}" y="${C + 5}" text-anchor="middle" font-family="Ruqaa,Hasad,serif" font-weight="700" font-size="31">البيزار</text>
    <text x="${C}" y="${C + 18}" text-anchor="middle" font-size="8.4" font-weight="700">${esc(label)}</text>
    ${code ? `<text x="${C}" y="${C + 29}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="6.6" letter-spacing=".4" direction="ltr">${esc(code)}</text>` : ''}
    ${date ? `<text x="${C}" y="${C + 38}" text-anchor="middle" font-family="Arial,sans-serif" font-size="5.8" letter-spacing=".4" direction="ltr">${esc(date)}</text>` : ''}
  </g></svg>`;
};
// الستيكر الفضي: ملصق معدني بحافة مسنّنة ولمعة هولوغرام، يحمل رمز الوثيقة. يلمع على الشاشة، ويُطبع بتدرج رمادي فضي
const silverSticker = ({ code = '', size = 112, tilt = 8 } = {}) => {
  const id = `bzv${++sealN}`, C = 100;
  const teeth = Array.from({ length: 96 }, (_, i) => { const a = (i / 96) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? 91.5 : 97; return `${(C + r * Math.cos(a)).toFixed(2)},${(C + r * Math.sin(a)).toFixed(2)}`; }).join(' ');
  const rays = Array.from({ length: 60 }, (_, i) => { const a = (i / 60) * Math.PI * 2; return `<line x1="${(C + 54 * Math.cos(a)).toFixed(2)}" y1="${(C + 54 * Math.sin(a)).toFixed(2)}" x2="${(C + 72 * Math.cos(a)).toFixed(2)}" y2="${(C + 72 * Math.sin(a)).toFixed(2)}" stroke="url(#${id}r)" stroke-width="${i % 2 ? 0.6 : 1.4}"/>`; }).join('');
  const emb = (txt) => `<g fill="#ffffff" opacity=".85" transform="translate(.5 .7)">${txt}</g><g fill="#4d545e">${txt}</g>`; // نقش بارز: ظل فاتح تحت النص
  return `<svg class="bz-silver" viewBox="0 0 200 200" width="${size}" height="${size}" style="--tilt:${tilt}deg" role="img" aria-label="ستيكر فضي للتوثيق${code ? `، ${esc(code)}` : ''}">
  <defs>
    <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbfcfd"/><stop offset=".22" stop-color="#c3c8d0"/><stop offset=".42" stop-color="#eef0f3"/><stop offset=".58" stop-color="#9aa1ab"/><stop offset=".78" stop-color="#e3e6ea"/><stop offset="1" stop-color="#8b929c"/></linearGradient>
    <linearGradient id="${id}i" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9ecef"/><stop offset=".5" stop-color="#b7bdc6"/><stop offset="1" stop-color="#f6f7f9"/></linearGradient>
    <linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c838e"/><stop offset=".5" stop-color="#ffffff"/><stop offset="1" stop-color="#7c838e"/></linearGradient>
    <linearGradient id="${id}h" class="bz-holo" x1="0" y1="0" x2="1" y2=".35"><stop offset="0" stop-color="#ff9ad5" stop-opacity="0"/><stop offset=".3" stop-color="#9ad7ff" stop-opacity=".45"/><stop offset=".45" stop-color="#b9ffcf" stop-opacity=".5"/><stop offset=".6" stop-color="#fff3a6" stop-opacity=".45"/><stop offset=".75" stop-color="#ffb3e6" stop-opacity=".35"/><stop offset="1" stop-color="#9ad7ff" stop-opacity="0"/></linearGradient>
    <path id="${id}t" d="M${C - 64} ${C} A64 64 0 0 1 ${C + 64} ${C}"/><path id="${id}b" d="M${C - 71} ${C} A71 71 0 0 0 ${C + 71} ${C}"/>
    <clipPath id="${id}c"><polygon points="${teeth}"/></clipPath>
  </defs>
  <polygon points="${teeth}" fill="#5d646e" transform="translate(0 1.4)" opacity=".35"/>
  <polygon points="${teeth}" fill="url(#${id}g)" stroke="#8b929c" stroke-width=".6"/>
  <g clip-path="url(#${id}c)"><rect class="bz-holo-band" x="-200" y="0" width="600" height="200" fill="url(#${id}h)" style="mix-blend-mode:screen"/></g>
  <circle cx="${C}" cy="${C}" r="84" fill="none" stroke="#ffffff" stroke-width="1.2" opacity=".9"/><circle cx="${C}" cy="${C}" r="83" fill="none" stroke="#7c838e" stroke-width=".6"/>
  ${emb(`<text font-family="Hasad,Tahoma,sans-serif" font-weight="700" font-size="10.5" text-anchor="middle" direction="rtl"><textPath href="#${id}t" startOffset="50%">أصلي · موثّق من البيزار</textPath></text>
    <text font-family="Arial,sans-serif" font-weight="700" font-size="8" letter-spacing="1.4" text-anchor="middle" direction="ltr"><textPath href="#${id}b" startOffset="50%">GENUINE · VERIFIED</textPath></text>`)}
  ${rays}
  <circle cx="${C}" cy="${C}" r="52" fill="url(#${id}i)" stroke="#ffffff" stroke-width="1.2"/><circle cx="${C}" cy="${C}" r="49" fill="none" stroke="#868d97" stroke-width=".5"/>
  <g transform="translate(${C - 10} ${C - 42}) scale(.85)" fill="none" stroke="#4d545e" stroke-width="2" stroke-linecap="round">${IC.grain}</g>
  ${emb(`<text x="${C}" y="${C + 6}" text-anchor="middle" font-family="Ruqaa,Hasad,serif" font-weight="700" font-size="24">البيزار</text>
    <text x="${C}" y="${C + 19}" text-anchor="middle" font-family="Hasad,Tahoma,sans-serif" font-weight="700" font-size="8">وثيقة موثّقة</text>
    ${code ? `<text x="${C}" y="${C + 31}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="6.2" letter-spacing=".4" direction="ltr">${esc(code)}</text>` : ''}`)}
  </svg>`;
};
// إطار متموّج للشهادة كخلفية SVG
const waveFrame = (() => { let p = ''; for (let i = 0; i < 5; i++) { let d = ''; for (let x = 0; x <= 48; x += 2) d += `${x ? 'L' : 'M'}${x} ${(12 + 7 * Math.sin((x / 48) * Math.PI * 2 + i * 0.7)).toFixed(2)}`; p += `<path d='${d}' fill='none' stroke='%23${['235641', 'b57a12', '235641', '8fae6d', '235641'][i]}' stroke-width='.7' opacity='.75'/>`; }
  return `url(data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='48' height='24'>${p.replace(/%23/g, '#')}</svg>`).replace(/'/g, '%27')})`; })();
// مستندات الفرصة؛ فرص المواشي تضيف نموذج الشهادة البيطرية
const liveOpp = (o) => o?.asset?.kind === 'sheep';
const docNav = (id, cur, { cert = false, extra = '', live = false } = {}) => {
  const L = [cert && ['cert', `#/print/cert/${id}`, 'شهادة الحصص'], ['contract', `#/print/contract/${id}`, 'عقد المشاركة'], ['asset', `#/print/asset/${id}`, 'سند ملكية الأصل'], ['brochure', `#/print/brochure/${id}`, 'نشرة الفرصة'], ['proj', `#/print/proj/${id}`, 'ملف التوقعات'], live && ['vet', `#/print/vet/opp/${id}`, 'الشهادة البيطرية']].filter(Boolean);
  return `<div class="docnav noprint"><a href="#/opps/${id}">رجوع إلى الفرصة</a><nav aria-label="مستندات الفرصة">${L.map(([k, h, t]) => `<a href="${h}" class="${k === cur ? 'on' : ''}" ${k === cur ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav><span class="row">${extra}<button class="btn" type="button" data-act="print">اطبع أو احفظ PDF</button></span></div>`;
};
const brandBlock = (sub = 'مركز حصاد البلد، منبج، ريف حلب') => `<div class="doc-brand"><span class="doc-mark" aria-hidden="true">${ic('grain')}</span><span><b>البيزار</b><small>${sub}</small></span></div>`;
const demoNote = (what) => (S.users?.length ? `<p class="doc-demo">وضع تجريبي: ${what} ليست مستندًا قانونيًا.</p>` : '');
const netShareOf = (o, sale, exp) => Math.round((sale + o.shares_total * o.share_price - o.asset_cost - exp - Math.round((sale * o.fee_bps) / 10000)) / o.shares_total);
const retOf = (o, net) => Math.round(((net - o.share_price) / o.share_price) * 10000);

// ① شهادة ملكية الحصص
V.printCert = async (id) => {
  const c = await api('GET', `/api/opportunities/${id}/certificate`), o = c.opportunity, url = `${location.origin}/#/verify/${c.code}`;
  const pct = c.pct_bps / 10000, R = 92, arc = 2 * Math.PI * 84;
  const medal = `<svg class="cert2-medal" viewBox="-110 -110 220 220" aria-hidden="true">
      <circle r="106" fill="#fffdf6" stroke="#b57a12" stroke-width="1.2"/><g opacity=".55">${guilloche(R, 18, 7, '#235641', 0.45)}${guilloche(R * 0.7, 12, 4, '#b57a12', 0.45)}</g>
      <circle r="84" fill="none" stroke="#e7e0c8" stroke-width="7"/><circle r="84" fill="none" stroke="#235641" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(arc * pct).toFixed(1)} ${arc.toFixed(1)}" transform="rotate(-90)"/>
      <circle r="62" fill="#fffdf6"/></svg>`;
  const micro = `<div class="cert2-micro" aria-hidden="true">${'البيزار · شهادة ملكية حصص · '.repeat(14)}</div>`;
  // الطباعة: الشهادة وحدها على صفحة A4 بالعرض مهما كان تخطيط الصفحة حولها
  // الطباعة: الشهادة وحدها على ورقة A4 بالعرض. عرضها نسبة من الورقة لا رقم ثابت، فلا تُقص مهما كان مقياس الطباعة في الجهاز.
  // هامش الصفحة صفر حتى لا يطبع المتصفح التاريخ والرابط على الحواف، والهامش الفعلي 8 مم حول الشهادة
  return `<style>@page{size:A4 landscape;margin:0}
  @media print{html,body{margin:0!important;padding:0!important;background:#fff!important;height:auto!important;min-height:0!important;width:auto!important}
    body>*:not(.layout),.layout>*:not(.workspace),.workspace>*:not(main),#app>*:not(.cert2),.noprint{display:none!important}
    .layout,.workspace,main#app{display:block!important;margin:0!important;padding:0!important;min-height:0!important;height:auto!important;width:auto!important;max-width:none!important;border:0!important}
    main#app{padding:8mm 8mm 0!important;box-sizing:border-box!important}
    .cert2{position:static!important;transform:none!important;width:100%!important;max-width:none!important;height:auto!important;aspect-ratio:281/192;margin:0!important;box-sizing:border-box!important;display:flex!important;break-inside:avoid;page-break-inside:avoid;overflow:visible!important}
    .cert2-in{flex:1 1 0;min-width:0!important;width:100%!important;box-sizing:border-box!important;display:flex!important;flex-direction:column;justify-content:space-between}.cert2-in>*,.cert2-body>*{min-width:0!important;max-width:100%!important}.cert2-txt{width:auto!important}.cert2-micro{overflow:hidden!important;white-space:nowrap}}</style>${docNav(o.id, 'cert', { cert: true, live: liveOpp(o) })}
  <article class="cert2" style="background-image:${waveFrame}">
    <div class="cert2-in">${micro}
      <header class="cert2-head">${brandBlock()}<div class="cert2-no"><span>رقم الشهادة</span><b class="num" dir="ltr">${esc(c.serial)}</b><small>صدرت في ${longDate(c.issued_at)}</small>${c.contract ? `<small>بموجب عقد المشاركة <span class="num" dir="ltr">${esc(c.contract.no)}</span>${c.contract.notary.status === 'notarized' ? '، موثّق' : ''}</small>` : ''}</div></header>
      <h1 class="cert2-t">شهادة ملكية حصص</h1>
      <div class="cert2-body">
        <div class="cert2-txt"><p class="cert2-lead">تشهد منصة البيزار بأن</p><p class="cert2-name">${esc(c.holder)}</p>
          <p class="cert2-lead">يملك حصصًا مؤكدة في فرصة</p><p class="cert2-opp">${esc(o.title)}</p>
          <p class="cert2-rule">ويستحق بنسبتها نصيبًا من صافي بيع الأصل، ربحًا أو خسارة. ${esc(o.distribution_rule || '')}</p></div>
        <div class="cert2-m">${medal}<div class="cert2-mv"><b class="num">${c.shares}</b><span>حصة من <span class="num">${c.shares_total}</span></span><small class="num" dir="ltr">${nf.format(c.pct_bps / 100)}%</small></div></div>
      </div>
      <dl class="cert2-grid">
        <div><dt>رمز الأصل</dt><dd class="num" dir="ltr">${esc(o.asset_code)}</dd></div>
        <div><dt>الأصل</dt><dd>${KIND_AR[o.asset_kind] || ''}، ${qty(o.quantity_milli, o.unit)}</dd></div>
        <div><dt>مكان الحفظ</dt><dd>${esc(o.location || '—')}</dd></div>
        <div><dt>تكلفة الحصص</dt><dd>${money(c.cost, c.currency)}</dd></div>
        <div><dt>مالك منذ</dt><dd>${longDate(c.since)}</dd></div></dl>
      <footer class="cert2-foot">
        <div class="cert2-sign"><span class="seal-slot">${sealSvg({ code: c.serial, date: isoDay(c.issued_at || Date.now()), size: 118 })}</span><div><span class="cert2-line"></span><b>إدارة منصة البيزار</b><small>مدير الأصل: ${esc(o.manager || 'مركز حصاد البلد')}</small></div></div>
        <div class="cert2-qr">${qrSvg(url, 96)}<div><span>امسح الرمز أو أدخل رمز التحقق في albizar.com/#/verify</span><b class="num" dir="ltr">${esc(c.code.replace(/(.{4})/g, '$1 ').trim())}</b></div></div>
      </footer>${S.users?.length ? '<p class="doc-demo cert2-demo">وضع تجريبي: هذه الشهادة ليست مستندًا قانونيًا.</p>' : ''}${micro}
    </div>
  </article>
  <p class="small muted noprint" style="text-align:center;margin-top:10px">إن بعت حصصًا أو اشتريت غيرها تصدر شهادة جديدة برقم جديد، وتُلغى السابقة.${c.history.length > 1 ? ` الشهادات السابقة: ${c.history.slice(1).map((h) => `<span class="num" dir="ltr">${esc(h.serial)}</span> (${h.shares} حصة)`).join('، ')}.` : ''}</p>
`;
};

// ② سند ملكية الأصل
V.printAsset = async (id) => {
  const r = await api('GET', `/api/opportunities/${id}/asset-document`), o = r.opportunity, a = r.asset, c = o.currency;
  const KP = { purchase: 'فاتورة الشراء', weigh: 'شهادة ميزان', vet: 'شهادة بيطرية', count: 'جرد وعدّ' };
  const first = (k) => r.proofs.find((p) => p.kind === k), lastW = [...r.proofs].reverse().find((p) => p.weight_g != null);
  const steps = [['اكتمل التمويل', r.dates.funded], ['اشتُري الأصل', r.dates.purchased ?? first('purchase')?.created_at], ['شهادة الميزان', first('weigh')?.created_at],
    a.kind === 'sheep' && ['الشهادة البيطرية', first('vet')?.created_at], ['الحفظ والرعاية', r.dates.holding]].filter(Boolean);
  const net = a.weight_net_kg ?? (lastW ? lastW.weight_g / 1000 : null);
  const pctHeld = Math.round((r.shares_held / o.shares_total) * 100), url = `${location.origin}/#/opps/${o.id}`;
  return `${docNav(o.id, 'asset', { cert: !!(o.my_shares ?? r.my_shares), live: a?.kind === 'sheep' })}
  <article class="doc deed">
    <header class="deed-head">${brandBlock()}<div class="deed-t"><span>سند ملكية الأصل</span><b class="num" dir="ltr">${esc(a.code)}</b><small>${longDate(Date.now())} · ${O_ST[o.status]?.[0] || ''}</small></div>${qrSvg(url, 84)}</header>
    <p class="deed-lead">تشهد منصة البيزار بأن الأصل الموصوف في هذا السند اشتُري لحساب فرصة «<b>${esc(o.title)}</b>»، وأنه مملوك لمشاركيها بنسبة حصصهم، ويديره ${esc(o.manager || 'مركز حصاد البلد')} نيابة عنهم حتى بيعه وتوزيع صافيه، بموجب عقد المشاركة والتوكيل رقم <b class="num" dir="ltr">${esc(r.contract_template.no)}</b> الذي وقّعه <b class="num">${r.contract_template.signed}</b> من المشاركين إلكترونيًا.${r.my_contract ? ` عقدك: <b class="num" dir="ltr">${esc(r.my_contract.no)}</b>${r.my_contract.notary.status === 'notarized' ? `، موثّق لدى الكاتب بالعدل برقم <span dir="ltr">${esc(r.my_contract.notary.ref)}</span>` : ''}.` : ''}</p>
    <p class="deed-k small">بصمة نموذج العقد (SHA-256): <span dir="ltr" class="khash">${esc(r.contract_template.hash)}</span></p>
    <section class="deed-sec"><h3>سلسلة الحيازة</h3><ol class="deed-chain">${steps.map(([t, at]) => `<li class="${at ? 'ok' : ''}"><i aria-hidden="true">${at ? '✓' : ''}</i><b>${t}</b><span>${at ? longDate(at) : 'بانتظار'}</span></li>`).join('')}</ol></section>
    <div class="deed-cols">
      <section class="deed-card"><h3>الأصل</h3><dl>
        <dt>الوصف</dt><dd>${esc(a.title)}</dd><dt>النوع والكمية</dt><dd>${KIND_AR[a.kind] || ''}، ${qty(a.quantity_milli, a.unit)}</dd>
        <dt>مكان الحفظ</dt><dd>${esc(a.location || '—')}</dd><dt>تكلفة الشراء</dt><dd>${money(a.cost, c)}</dd><dt>المعاينة</dt><dd>${esc(a.inspection || '—')}</dd></dl></section>
      <section class="deed-card"><h3>الوزن</h3>${a.weight_net_kg != null ? `<div class="deed-w"><div><span>القائم</span><b class="num">${nf.format(a.weight_gross_kg)}</b></div><i>−</i><div><span>الفارغ</span><b class="num">${nf.format(a.weight_tare_kg)}</b></div><i>=</i><div class="net"><span>الصافي كغ</span><b class="num">${nf.format(a.weight_net_kg)}</b></div></div>`
        : net != null ? `<div class="deed-w"><div class="net"><span>آخر وزن مسجّل، كغ</span><b class="num">${nf.format(net)}</b></div></div><p class="deed-small">${esc(lastW.title)}، ${longDate(lastW.created_at)}</p>` : '<p class="deed-small">يُسجَّل عند الشراء.</p>'}
        <h3 style="margin-top:14px">الملكية</h3><div class="deed-own"><div class="ostrip bar1"><i class="c" style="width:${pctHeld}%"></i></div><p><b class="num">${r.shares_held}</b> حصة مؤكدة من <b class="num">${o.shares_total}</b>، لدى <b class="num">${r.holders}</b> مشاركًا</p></div></section>
    </div>
    <section class="deed-sec"><h3>الشهادات والإثباتات المرفقة</h3>
      ${r.proofs.length ? `<table class="doc-lines"><thead><tr><th>الوثيقة</th><th class="dm">التاريخ</th><th class="dm">الوزن أو العدد</th><th class="dm">الملفات</th></tr></thead><tbody>${r.proofs.map((p) => `<tr><td><span class="deed-k k-${p.kind}">${KP[p.kind] || ''}</span> ${esc(p.title)}${p.note ? `<small>${esc(p.note)}</small>` : ''}</td><td class="dm">${longDate(p.created_at)}</td><td class="dm">${p.weight_g != null ? `<span class="num">${nf.format(p.weight_g / 1000)}</span> كغ` : p.count_n != null ? `<span class="num">${p.count_n}</span>` : '—'}</td><td class="dm"><span class="noprint">${p.files.length ? p.files.map((f, i) => `<a href="${f.url}" target="_blank" rel="noopener">ملف ${i + 1}</a>`).join(' ') : '—'}</span><span class="onlyprint-i">${p.files.length} ملف</span></td></tr>`).join('')}</tbody></table>` : '<p class="deed-small">لم تُرفع وثائق بعد.</p>'}</section>
    <section class="deed-sec"><h3>البيع والتوزيع</h3><p class="deed-small" style="color:var(--ink)">${esc(o.sale_method || '')}. ${esc(o.distribution_rule || '')}</p></section>
    <footer class="deed-foot"><div class="deed-sig"><span class="cert2-line"></span><b>${esc(o.manager || 'مركز حصاد البلد')}</b><small>مدير الأصل</small></div><span class="seal-slot">${sealSvg({ code: a.code, date: isoDay(Date.now()), size: 124 })}</span><div class="deed-sig"><span class="cert2-line"></span><b>منصة البيزار</b><small>الجهة المُصدِرة</small></div></footer>
    <p class="deed-note">كل وثيقة مذكورة محفوظة بملفها في صفحة الفرصة، قسم «إثبات الأصل». امسح الرمز أعلى السند لفتحها.${S.users?.length ? ' <b class="doc-demo">وضع تجريبي: هذه الوثيقة ليست مستندًا قانونيًا.</b>' : ''}</p>
  </article>`;
};

// ③ نشرة الفرصة: صفحتان
V.printBrochure = async (id) => {
  const o = await api('GET', `/api/opportunities/${id}`), a = o.asset, c = o.currency, st = o.strategies || [], def = st.find((x) => x.is_default) || st[0];
  const img = o.gallery?.find((g) => g.kind === 'image')?.url || catImg(o), ill = !o.gallery?.some((g) => g.kind === 'image'), url = `${location.origin}/#/opps/${o.id}`;
  const done = ['sold', 'distributed'].includes(o.status), maxR = Math.max(1, ...st.map((x) => Math.abs(x.return_bps)));
  const why = [o.discount_bps > 100 && `اشتُري الأصل بأقل من قيمته بسعر نشرة اليوم بـ ${pctB(o.discount_bps, false)}.`, `يدير الأصل ${esc(o.manager || 'مركز حصاد البلد')}، وتُنشر أوزانه وصوره وشهاداته في صفحة الفرصة.`,
    'البيع في مزاد مفتوح على المنصة، والمال محجوز حتى يؤكد المشتري الاستلام.', 'تستطيع بيع حصصك لمشارك آخر قبل بيع الأصل.'].filter(Boolean);
  return `${docNav(o.id, 'brochure', { cert: !!o.my_shares, live: liveOpp(o) })}
  <div class="broc">
    <section class="bp bp1">
      <div class="bp-cover"><img src="${img}" alt="">${ill ? '<span class="oc-ill">صورة توضيحية للصنف</span>' : ''}
        <div class="bp-cover-in">${brandBlock('نشرة فرصة')}<span class="bp-st">${O_ST[o.status]?.[0] || ''}</span><h1>${esc(o.title)}</h1><p><span class="num" dir="ltr">${esc(a.code)}</span>، ${qty(a.quantity_milli, a.unit)}، ${esc(a.location || '')}</p>
          ${o.discount_bps > 100 && !done ? `<span class="oc-deal st">أقل من سعر السوق ${pctB(o.discount_bps, false)}</span>` : ''}</div></div>
      <div class="bp-kpi"><div><span>${done ? 'عاد للحصة' : 'العائد المتوقع'}</span><b>${done ? pctB(o.value.change_bps) : def ? pctB(def.return_bps) : '—'}</b></div><div><span>المدة</span><b>${daysTxt(o.hold_days)}</b></div><div><span>سعر الحصة</span><b>${money(o.share_price, c)}</b></div><div><span>الحصص</span><b><span class="num">${o.confirmed_shares}</span> / <span class="num">${o.shares_total}</span></b></div></div>
      <div class="bp-2"><div><h2>عن الفرصة</h2><p>${esc(o.description || '')}</p><h2>لماذا هذه الفرصة</h2><ul class="bp-why">${why.map((w) => `<li>${w}</li>`).join('')}</ul></div>
        <aside class="bp-qr">${qrSvg(url, 120)}<b>افتح الفرصة</b><span>الأرقام الحية والصور والشهادات</span><small dir="ltr">${esc(url.replace(/^https?:\/\//, ''))}</small></aside></div>
    </section>
    <section class="bp bp2">
      ${st.length ? `<h2>خطط البيع وتوقعاتها</h2><div class="bp-strat">${st.map((x) => `<div class="bp-s ${x === def ? 'def' : ''}"><div class="bp-s-h"><b>${esc(x.label)}</b>${x === def ? '<span>المعتمدة</span>' : ''}</div>${x.description ? `<p>${esc(x.description)}</p>` : ''}
          <div class="bp-bar"><i class="${x.return_bps < 0 ? 'neg' : ''}" style="width:${Math.round((Math.abs(x.return_bps) / maxR) * 100)}%"></i><b>${pctB(x.return_bps)}</b></div>
          <dl><dt>المدة</dt><dd>${daysTxt(x.hold_days)}</dd><dt>البيع المقدّر</dt><dd>${moneyShort(x.est_sale, c)}</dd><dt>الصافي للحصة</dt><dd>${moneyShort(x.net_per_share, c)}</dd></dl></div>`).join('')}</div>
        <p class="bp-warn">توقعات مبنية على افتراضات السوق، وليست نتائج. التفاصيل في «ملف التوقعات».</p>` : ''}
      <h2>كيف تعمل</h2><ol class="bp-how"><li><b>تشترك</b><span>وتصلك شهادة ملكية الحصص</span></li><li><b>نشتري الأصل</b><span>بفاتورة ووزن وشهادات</span></li><li><b>نحفظ ونرعى</b><span>ونَنشر كل تحديث</span></li><li><b>نبيع في مزاد</b><span>والمال محجوز حتى الاستلام</span></li><li><b>نوزّع الصافي</b><span>بنسبة الحصص إلى محفظتك</span></li></ol>
      <div class="bp-risk"><h3>المخاطر</h3><p>قد يُباع الأصل بأقل من المتوقع فتخسر جزءًا من رأس مالك. قد تتغير الأسعار أو يتأخر البيع، وقد تنفق رؤوس من المواشي. المبالغ لا تُستردّ قبل البيع إلا ببيع حصصك لمشارك آخر.</p>
        ${o.fatten ? `<p><b>قاعدة النفوق:</b> حتى ${nf.format(o.fatten.rule.allow_mort_bps / 100)}% من الرؤوس يتحمله المشاركون، وما زاد ${o.fatten.rule.cover_text}${o.fatten.rule.excess_cover === 'operator' ? ` بسعر شراء الرأس (${moneyShort(o.fatten.rule.per_head, o.currency)})` : ''}.</p>` : ''}</div>
      <dl class="doc-meta"><div><dt>من يدير الأصل</dt><dd>${esc(o.manager || '—')}</dd></div><div><dt>رسوم المنصة</dt><dd><span class="num">${nf.format(o.fee_bps / 100)}%</span> من حصيلة البيع</dd></div><div><dt>إن لم يكتمل التمويل</dt><dd>${esc(o.if_not_funded || '—')}</dd></div><div><dt>يُغلق التمويل</dt><dd>${longDate(o.funding_deadline)}</dd></div></dl>
      <footer class="doc-foot"><p>صدرت من منصة البيزار في ${longDate(Date.now())}. الأرقام كما في صفحة الفرصة وقت الطباعة.</p>${demoNote('هذه النشرة')}</footer>
    </section>
  </div>`;
};

// ④ ملف التوقعات
V.printProj = async (id) => {
  const o = await api('GET', `/api/opportunities/${id}`); S.opp = o;
  const c = o.currency, st = o.strategies || [], def = st.find((x) => x.is_default) || st[0], fee = o.fee_bps / 10000;
  if (!def) return `${docNav(o.id, 'proj', { cert: !!o.my_shares, live: liveOpp(o) })}<div class="card empty">لم تُنشر خطط بيع لهذه الفرصة بعد.</div>`;
  const be = (exp) => Math.round((o.asset_cost + exp) / (1 - fee)); // سعر البيع الذي يعيد للحصة سعرها
  const sc = [['متشائم', 'البيع أقل بـ 10% والمصاريف أعلى بـ 10%', Math.round(def.est_sale * 0.9), Math.round(def.est_expenses * 1.1)], ['أساسي', 'أرقام الخطة المعتمدة كما هي', def.est_sale, def.est_expenses], ['متفائل', 'البيع أعلى بـ 10%', Math.round(def.est_sale * 1.1), def.est_expenses]]
    .map(([t, d, sale, exp]) => { const net = netShareOf(o, sale, exp); return { t, d, sale, exp, net, ret: retOf(o, net) }; });
  const steps = [-20, -15, -10, -5, 0, 5, 10, 15, 20].map((p) => { const sale = Math.round(def.est_sale * (1 + p / 100)), net = netShareOf(o, sale, def.est_expenses); return { p, sale, ret: retOf(o, net) }; });
  const mx = Math.max(...steps.map((s) => Math.abs(s.ret)), 1), W = 600, rowH = 30, mid = W / 2;
  const chart = `<svg class="pj-chart" viewBox="0 0 ${W + 160} ${steps.length * rowH + 10}" role="img" aria-label="العائد مع تغيّر سعر البيع">
    <line x1="${mid}" y1="0" x2="${mid}" y2="${steps.length * rowH}" stroke="#9aa79f" stroke-width="1"/>
    ${steps.map((s, i) => { const w = (Math.abs(s.ret) / mx) * (mid - 20), y = i * rowH + 6, neg = s.ret < 0, x = neg ? mid - w : mid;
      return `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${rowH - 12}" rx="3" fill="${neg ? '#b4472f' : s.p === 0 ? '#142a21' : '#235641'}"/>
      <text x="${W + 155}" y="${y + 13}" font-size="12" fill="${s.p === 0 ? '#142a21' : '#55675d'}" font-weight="${s.p === 0 ? 700 : 400}" text-anchor="start">${s.p === 0 ? 'سعر الخطة' : `${s.p > 0 ? 'أعلى' : 'أقل'} بـ ${Math.abs(s.p)}%`}</text>
      <text x="${neg ? x - 6 : x + w + 6}" y="${y + 13}" font-size="12" font-weight="700" fill="${neg ? '#b4472f' : '#142a21'}" text-anchor="${neg ? 'end' : 'start'}" direction="ltr">${s.ret > 0 ? '+' : ''}${(s.ret / 100).toFixed(1)}%</text>`; }).join('')}</svg>`;
  return `${docNav(o.id, 'proj', { cert: !!o.my_shares, live: liveOpp(o), extra: '<button class="btn ghost" type="button" data-act="projCsv">نزّل CSV</button>' })}
  <article class="doc proj">
    <header class="doc-head">${brandBlock('ملف التوقعات')}<div class="doc-id"><span class="doc-kind">${esc(o.title)}</span><span>رمز الأصل <b class="num" dir="ltr">${esc(o.asset.code)}</b></span><span>${longDate(Date.now())}</span></div></header>
    <p class="pj-banner">توقعات مبنية على افتراضات السوق في تاريخ هذا الملف، وليست نتائج ولا وعدًا بعائد. الأرقام الملزمة هي صافي البيع الفعلي.</p>
    <section class="doc-box"><h3>الأرقام الثابتة</h3><dl class="doc-meta pj-meta"><div><dt>سعر الحصة</dt><dd>${money(o.share_price, c)}</dd></div><div><dt>عدد الحصص</dt><dd class="num">${o.shares_total}</dd></div><div><dt>تكلفة شراء الأصل</dt><dd>${money(o.asset_cost, c)}</dd></div><div><dt>رسوم المنصة</dt><dd><span class="num">${nf.format(o.fee_bps / 100)}%</span> من البيع</dd></div></dl>
      <p class="pj-f">الصافي للحصة = (سعر البيع + رأس المال المجمَّع − تكلفة الأصل − المصاريف − رسوم المنصة) ÷ عدد الحصص</p></section>
    <section class="doc-box"><h3>الخطط</h3><table class="doc-lines"><thead><tr><th>الخطة</th><th class="dm">المدة</th><th class="dm">البيع المقدّر</th><th class="dm">المصاريف</th><th class="dm">الصافي للحصة</th><th class="dm">العائد</th><th class="dm">سعر التعادل</th></tr></thead><tbody>
      ${st.map((x) => `<tr><td><b>${esc(x.label)}</b>${x === def ? ' <span class="pj-def">المعتمدة</span>' : ''}${x.description ? `<small>${esc(x.description)}</small>` : ''}</td><td class="dm">${daysTxt(x.hold_days)}</td><td class="dm">${moneyShort(x.est_sale, c)}</td><td class="dm">${moneyShort(x.est_expenses, c)}</td><td class="dm">${moneyShort(x.net_per_share, c)}</td><td class="dm">${pctB(x.return_bps)}</td><td class="dm">${moneyShort(be(x.est_expenses), c)}</td></tr>`).join('')}</tbody></table>
      <p class="pj-note">سعر التعادل: أقل سعر بيع للأصل يعيد لكل حصة سعرها دون ربح ولا خسارة.</p></section>
    <section class="doc-box"><h3>ثلاثة سيناريوهات للخطة المعتمدة</h3><div class="pj-sc">${sc.map((s) => `<div class="pj-s ${s.ret < 0 ? 'neg' : ''}"><b>${s.t}</b><span>${s.d}</span><strong>${pctB(s.ret)}</strong><small>الصافي للحصة ${moneyShort(s.net, c)}</small><small>البيع ${moneyShort(s.sale, c)}</small></div>`).join('')}</div>
      <p class="pj-note">نسب السيناريوهات افتراضات للتوضيح، وليست تقديرًا لاحتمال وقوعها.</p></section>
    <section class="doc-box"><h3>حساسية العائد لسعر البيع</h3><p class="pj-note" style="margin-top:4px">كيف يتغير عائد الحصة إذا بيع الأصل بأعلى أو أقل من سعر الخطة المعتمدة (${moneyShort(def.est_sale, c)})، مع بقاء المصاريف كما هي.</p>${chart}<p class="pj-note"><b>سعر التعادل للخطة المعتمدة ${moneyShort(be(def.est_expenses), c)}</b>، أي ${be(def.est_expenses) <= def.est_sale ? 'أقل' : 'أعلى'} من سعر الخطة بـ <span class="num">${nf.format(Math.abs(Math.round((be(def.est_expenses) / def.est_sale - 1) * 1000) / 10))}%</span>. تحته يخسر المشارك من رأس ماله.</p></section>
    <footer class="doc-foot"><p>صدرت من منصة البيزار. نزّل الأرقام نفسها بصيغة CSV من زر «نزّل CSV» في صفحة الملف.</p>${demoNote('هذه التوقعات')}</footer>
  </article>`;
};

// ⑤ صفحة التحقق من الشهادات
V.verify = async (code) => {
  const r = code ? await api('GET', `/api/verify/${encodeURIComponent(code)}`).catch(() => ({ valid: false })) : null;
  const res = !r ? '' : r.kind === 'contract' ? `<section class="vcard ok" aria-live="polite"><span class="vstamp">موقَّع</span>
      <div class="vcard-h">${brandBlock('عقد مشاركة')}<div class="cert2-no"><span>رقم العقد</span><b class="num" dir="ltr">${esc(r.no)}</b></div></div>
      <p class="vcard-name">${esc(r.holder)}</p><p class="vcard-l">وقّع إلكترونيًا عقد المشاركة في «${esc(r.title)}»</p>
      <dl class="vcard-g"><div><dt>وقت التوقيع</dt><dd>${longDate(r.signed_at)}</dd></div><div><dt>التوثيق</dt><dd>${esc(r.notary.label)}${r.notary.ref ? ` <span dir="ltr">${esc(r.notary.ref)}</span>` : ''}</dd></div></dl>
      <p class="vcard-x">بصمة النص المحفوظ: <span dir="ltr" class="khash">${esc(r.hash)}</span>. إن اختلفت عن البصمة المطبوعة على نسختك فالنسخة معدّلة.</p>
      <a class="btn ghost sm" href="#/opps/${r.opportunity_id}">اعرض الفرصة</a></section>`
    : r.valid || r.serial ? `<section class="vcard ${r.valid ? 'ok' : 'bad'}" aria-live="polite"><span class="vstamp">${r.valid ? 'سارية' : 'ملغاة'}</span>
      <div class="vcard-h">${brandBlock('شهادة ملكية حصص')}<div class="cert2-no"><span>رقم الشهادة</span><b class="num" dir="ltr">${esc(r.serial)}</b></div></div>
      <p class="vcard-name">${esc(r.holder)}</p><p class="vcard-l">يملك <b class="num">${r.shares}</b> من <b class="num">${r.shares_total}</b> حصة في «${esc(r.title)}»</p>
      <dl class="vcard-g"><div><dt>رمز الأصل</dt><dd class="num" dir="ltr">${esc(r.asset_code)}</dd></div><div><dt>صدرت في</dt><dd>${longDate(r.issued_at)}</dd></div>${r.valid ? '' : `<div><dt>أُلغيت في</dt><dd>${longDate(r.revoked_at)}</dd></div>`}</dl>
      <p class="vcard-x">${r.valid ? 'الشهادة مطابقة لسجلات المنصة، وعدد الحصص فيها هو ما يملكه صاحبها اليوم.' : 'تغيّر عدد حصص صاحب هذه الشهادة بعد صدورها، فأُلغيت وصدرت بدلها شهادة جديدة. اطلب منه الشهادة الأحدث.'}</p>
      <a class="btn ghost sm" href="#/opps/${r.opportunity_id}">اعرض الفرصة</a></section>`
    : `<section class="vcard none" aria-live="polite"><span class="vstamp">غير موجودة</span><p class="vcard-name">لم نجد شهادة بهذا الرمز</p><p class="vcard-x">تأكد من الرمز كما هو مطبوع أسفل الشهادة: 12 حرفًا ورقمًا بالإنجليزية. إن كانت الشهادة ورقية وبقي الرمز لا يطابق، فلا تعتمد عليها.</p></section>`;
  return `<section class="vhero"><div><h1>تحقّق من شهادة ملكية الحصص</h1><p>كل شهادة تصدرها البيزار تحمل رمز تحقق فريدًا. أدخله هنا، أو امسح رمز QR المطبوع عليها، لتعرف هل هي صحيحة وسارية.</p></div>
    <form class="vform" data-form="verifyCert"><label for="vcode">رمز التحقق</label><div><input id="vcode" name="code" dir="ltr" autocomplete="off" spellcheck="false" maxlength="20" value="${esc(code || '')}" placeholder="XXXX XXXX XXXX" required><button class="btn lime-b">تحقّق</button></div></form></section>
  ${res}
  <section class="vhow"><div><b>ما الذي نتحقق منه</b><ul><li>أن الشهادة صدرت من المنصة فعلًا.</li><li>أن عدد الحصص فيها هو ما يملكه صاحبها اليوم.</li><li>أنها لم تُلغَ بعد بيع أو شراء حصص.</li></ul></div>
    <div><b>أين أجد الرمز</b><div class="vmini" aria-hidden="true"><i></i><i></i><i class="w"></i><span class="vmini-c">XXXX XXXX XXXX</span><span class="vmini-q"></span></div><p>أسفل الشهادة، بجانب رمز QR.</p></div>
    <div><b>خصوصية صاحب الشهادة</b><p>لا نعرض إلا الاسم الأول والحرف الأول من اسم العائلة وعدد الحصص. لا رقم هاتف ولا مبالغ.</p></div></section>`;
};

// عقد المشاركة: نص الفرصة، والتوقيع الإلكتروني برمز إلى الجوال، وخدمة التوثيق لدى الكاتب بالعدل
V.printContract = async (id) => {
  const r = await api('GET', `/api/opportunities/${id}/contract`), o = r.opportunity, k = r.signed, b = r.body, t = r.template;
  const signBox = !S.me ? '' : k ? '' : `<section class="ksignbox noprint" aria-live="polite"><h3>وقّع العقد إلكترونيًا</h3>
      <p>نرسل رمزًا من 6 أرقام إلى جوالك المسجّل. إدخاله توقيع منك على هذا النص كما هو، ويُحفظ معه وقت التوقيع وبصمة النص.</p>
      ${S.ksent === +id ? `<form class="row" data-form="contractSign" data-id="${id}" style="gap:8px;flex-wrap:wrap"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required placeholder="الرمز" dir="ltr" aria-label="رمز التوقيع" style="width:140px;text-align:center;letter-spacing:4px">
        <button class="btn">وقّع العقد</button><button type="button" class="btn ghost" data-act="contractCode" data-id="${id}">أعد إرسال الرمز</button></form>${S.kdemo ? `<p class="small">وضع تجريبي: الرمز <b class="num" dir="ltr">${S.kdemo}</b></p>` : ''}`
        : `<label class="row" style="gap:8px;align-items:flex-start"><input type="checkbox" id="kAgree"> <span>قرأت العقد كاملًا وأوافق على بنوده.</span></label><button type="button" class="btn" data-act="contractCode" data-id="${id}">أرسل رمز التوقيع إلى جوالي</button>`}</section>`;
  const nt = k?.notary, notary = !k ? '' : `<section class="kblock"><h3>التوثيق لدى الكاتب بالعدل</h3>
      ${nt.status === 'notarized' ? `<p class="kok">موثّق لدى ${esc(nt.office)}، برقم التوثيق <b class="num" dir="ltr">${esc(nt.ref)}</b>، في ${longDate(nt.done_at)}.</p>`
        : nt.status === 'scheduled' ? `<p>موعدك لدى <b>${esc(nt.office)}</b> في <b>${new Date(nt.appointment_at).toLocaleString('ar', { numberingSystem: 'latn', dateStyle: 'long', timeStyle: 'short' })}</b>. أحضر هويتك الشخصية، ونحضر نحن نسخة العقد مطبوعة وموقّعة من المنصة.</p>`
        : nt.status === 'requested' ? `<p>طلبك قيد المراجعة (${esc(nt.office || '')}). نتصل بك لتحديد موعد لدى الكاتب بالعدل.</p>`
        : `<p class="small">التوقيع الإلكتروني ملزم وحده. إن أردت قوة إضافية للعقد، نرتّب لك موعدًا لدى الكاتب بالعدل ليوثّقه رسميًا. رسوم الكاتب بالعدل تُدفع له مباشرة حسب تعرفته.</p>
          ${nt.status === 'cancelled' && nt.note ? `<p class="small">أُلغي الطلب السابق: ${esc(nt.note)}</p>` : ''}
          <form class="row noprint" data-form="notaryReq" data-id="${k.id}" style="gap:8px;flex-wrap:wrap"><input name="city" required placeholder="المدينة" value="منبج" aria-label="المدينة" style="width:140px"><input name="note" placeholder="ملاحظة، مثل الوقت المناسب لك" aria-label="ملاحظة" style="flex:1;min-width:200px"><button class="btn ghost">اطلب التوثيق</button></form>`}</section>`;
  const sig = k ? `<section class="kblock ksig"><h3>التوقيع الإلكتروني</h3>
      <div class="ksig-g"><dl>
        <div><dt>الموقِّع</dt><dd>${esc(k.signer)}</dd></div><div><dt>الجوال</dt><dd class="num" dir="ltr">${esc(k.phone_masked)}</dd></div>
        <div><dt>وقت التوقيع</dt><dd>${new Date(k.signed_at).toLocaleString('ar', { numberingSystem: 'latn', dateStyle: 'long', timeStyle: 'short' })}</dd></div>
        <div><dt>طريقة التوقيع</dt><dd>رمز تحقق لمرة واحدة إلى الجوال</dd></div>
        <div class="wide"><dt>بصمة نص العقد (SHA-256)</dt><dd class="khash" dir="ltr">${esc(k.hash)}</dd></div>
        <div><dt>رمز التحقق</dt><dd class="num" dir="ltr">${esc(k.code.replace(/(.{4})/g, '$1 ').trim())}</dd></div></dl>
        <div class="ksig-q">${qrSvg(`${location.origin}/#/verify/${k.code}`, 104)}<small>امسح للتحقق</small></div>
        <span class="seal-slot">${sealSvg({ code: k.no, date: isoDay(k.signed_at), size: 112 })}</span></div></section>` : '';
  return `${docNav(id, 'contract', { cert: !!r.my_shares, live: o.asset_kind === 'sheep' })}
  <article class="doc kdoc">
    <header class="doc-head">${brandBlock()}<div class="doc-id"><span class="doc-kind">${esc(b.title)}</span><span>${k ? `رقم العقد <b class="num" dir="ltr">${esc(k.no)}</b>` : `نموذج العقد <b class="num" dir="ltr">${esc(t.no)}</b>`}</span><span>الفرصة: ${esc(o.title)}</span></div></header>
    ${k ? '' : `<p class="kdraft">${S.me ? 'لم توقّع هذا العقد بعد. اقرأه، ثم وقّعه في أسفل الصفحة.' : 'نموذج العقد. ادخل إلى حسابك لتوقيعه.'}</p>`}
    <section class="kparties"><p><b>الطرف الأول:</b> ${esc(b.first)}.</p><p><b>الطرف الثاني:</b> ${esc(b.second)}.</p></section>
    <ol class="karts">${b.articles.map(([h, x]) => `<li><b>${esc(h)}.</b> ${esc(x)}</li>`).join('')}</ol>
    ${sig}${signBox}${notary}
    <footer class="doc-foot"><p>نسخة العقد هذه مطابقة للنص المحفوظ في المنصة${k ? '، وأي تعديل عليها يغيّر بصمتها فيظهر عند التحقق' : ''}. ${S.users?.length ? 'وضع تجريبي: هذا العقد ليس مستندًا قانونيًا.' : ''}</p></footer>
  </article>`;
};
// لوحة التحكم: طلبات التوثيق لدى الكاتب بالعدل
V.notary = async () => {
  const L = await api('GET', '/api/notary');
  const row = (k) => `<article class="card nrow"><div class="row between"><div><b>${esc(k.user_name)}</b> · <span class="num" dir="ltr">${esc(k.no)}</span><br><span class="small muted">${esc(k.title)}</span></div><span class="tag ${k.notary.status === 'notarized' ? 'ok' : k.notary.status === 'cancelled' ? '' : 'info'}">${esc(k.notary.label)}</span></div>
    <p class="small">${k.notary.office ? `المكان: ${esc(k.notary.office)}. ` : ''}${k.notary.appointment_at ? `الموعد: ${new Date(k.notary.appointment_at).toLocaleString('ar', { numberingSystem: 'latn', dateStyle: 'medium', timeStyle: 'short' })}. ` : ''}${k.notary.ref ? `رقم التوثيق: <b dir="ltr">${esc(k.notary.ref)}</b>. ` : ''}${k.notary.note ? `ملاحظة: ${esc(k.notary.note)}` : ''}</p>
    ${['requested', 'scheduled'].includes(k.notary.status) ? `<div class="grid" style="gap:8px">
      <form class="row" data-form="notarySet" data-id="${k.id}" data-st="scheduled" style="gap:6px;flex-wrap:wrap"><input name="office" required placeholder="مكتب الكاتب بالعدل" value="${esc(k.notary.status === 'scheduled' ? k.notary.office : '')}" style="flex:1;min-width:180px"><input name="appointment_at" type="datetime-local" required><button class="btn sm ghost">حدّد الموعد</button></form>
      <form class="row" data-form="notarySet" data-id="${k.id}" data-st="notarized" style="gap:6px;flex-wrap:wrap"><input name="office" required placeholder="مكتب الكاتب بالعدل" value="${esc(k.notary.office || '')}" style="flex:1;min-width:180px"><input name="ref" required placeholder="رقم التوثيق" dir="ltr" style="width:150px"><button class="btn sm">سجّل التوثيق</button></form>
      <form class="row" data-form="notarySet" data-id="${k.id}" data-st="cancelled" style="gap:6px"><input name="note" placeholder="سبب الإلغاء" style="flex:1"><button class="btn sm ghost">ألغِ الطلب</button></form></div>` : ''}
    <a class="small" href="#/print/contract/${k.opportunity_id}">العقد</a></article>`;
  return `<div class="head"><div><h1>توثيق العقود لدى الكاتب بالعدل</h1><p class="lead">طلبات المشاركين لتوثيق عقود المشاركة رسميًا. حدّد الموعد، ثم سجّل رقم التوثيق بعد الحضور.</p></div></div>
    <div class="grid" style="gap:12px">${L.length ? L.map(row).join('') : '<div class="card empty">لا طلبات توثيق.</div>'}</div>`;
};

// ② إيصال المشاركة أو التوزيع
V.printShare = async (id) => {
  const r = await api('GET', `/api/share-receipts/${id}`), rate = r.fx_rate;
  const pay = r.lines.filter((l) => !l.info), info = r.lines.filter((l) => l.info), join = r.kind === 'join' || r.kind === 'buy';
  const rows = pay.map((l) => `<tr><td>${esc(l.label)}</td>${docAmt(l.amount, rate)}</tr>`).join('')
    + `<tr class="tot"><td>${join ? 'المجموع المخصوم من محفظتك' : 'صافي ما أُضيف إلى محفظتك'}</td>${docAmt(r.total, rate)}</tr>`;
  const extra = info.length ? `<section class="doc-box"><h3>${join ? 'أين يذهب المبلغ' : 'نتيجة حصتك'}</h3>${docTable(info.map((l) => `<tr><td>${esc(l.label)}</td>${docAmt(l.amount, rate)}</tr>`).join(''), rate, 'البند')}</section>` : '';
  const note = r.kind === 'buy' ? '<p class="doc-note">صارت هذه الحصص باسمك، وتكلفتها عليك سعر الشراء هذا. تشارك في صافي البيع والتوزيع بعدد حصصك.</p>' : r.kind === 'sell' ? '<p class="doc-note">انتقلت الحصص إلى المشتري، ولم تعد تشارك بها في صافي البيع.</p>' : join ? `<p class="doc-note">رسوم المنصة (${esc(String(r.lines.find((l) => l.label.includes('رسوم'))?.label.match(/[\d.]+%/)?.[0] || ''))}) ونصيبك من المصاريف الفعلية تُخصم من حصيلة البيع عند التوزيع، ويصلك عندها إيصال توزيع بكل سطر.</p>`
    : `<p class="doc-note">المبلغ يساوي ما وُزّع لك بالضبط. فرق التقريب، إن ظهر، من طريقة «الباقي الأكبر» حتى لا يضيع قرش بين المشاركين.</p>`;
  return doc({ kind: { join: 'إيصال مشاركة في حصص', payout: 'إيصال توزيع صافي البيع', buy: 'إيصال شراء حصص من مشارك', sell: 'إيصال بيع حصص لمشارك' }[r.kind], no: `S-${String(r.id).padStart(6, '0')}`, issued: docDate(r.created_at), rate,
    status: join ? ['مدفوع من المحفظة', 'ok'] : ['أُضيف إلى المحفظة', 'ok'],
    hero: { label: join ? 'خُصم من محفظتك' : 'أُضيف إلى محفظتك', amount: r.total },
    meta: [['المشارك', `${esc(r.user_name)}${r.phone_masked ? ` <span class="num muted" dir="ltr">${esc(r.phone_masked)}</span>` : ''}`], ['الفرصة', `<a href="#/opps/${r.opportunity_id}">${esc(r.title)}</a>`], ['رمز الأصل', `<span class="num" dir="ltr">${esc(r.asset_code || '—')}</span>`], ['مرجع الحركة', r.ledger_ref ? `<span class="num" dir="ltr">L-${r.ledger_ref}</span>` : '—']],
    body: docTable(rows, rate) + extra + note, back: ['#/mine', 'العودة إلى حصصي'] });
};
// ③ كشف الحساب الشهري للحصص
V.printStatement = async (month) => {
  if (!S.me) return needLogin();
  const s = await api('GET', `/api/statement${month ? `?month=${month}` : ''}`), rate = s.fx_rate;
  const [y, mo] = s.month.split('-').map(Number), mName = new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString('ar', { month: 'long', year: 'numeric', numberingSystem: 'latn' });
  const KIND = { join: 'مشاركة', expense: 'مصروف', fee: 'رسوم', payout: 'توزيع' };
  const pick = `<select aria-label="الشهر" onchange="location.hash='#/print/statement/'+this.value" style="width:auto">${s.months.map((k) => `<option value="${k}" ${k === s.month ? 'selected' : ''}>${new Date(Date.UTC(+k.slice(0, 4), +k.slice(5) - 1, 15)).toLocaleDateString('ar', { month: 'long', year: 'numeric', numberingSystem: 'latn' })}</option>`).join('')}</select>`;
  const net = s.totals.payouts - s.totals.paid;
  const rows = s.rows.map((r) => `<tr><td><span class="doc-date">${new Date(r.at).toLocaleDateString('ar', { numberingSystem: 'latn', day: 'numeric', month: 'short' })}</span><span class="doc-k ${r.kind}">${KIND[r.kind]}</span> ${esc(r.label)}<small>${esc(r.title)}${r.note ? `، ${esc(r.note)}` : ''}</small></td>${docAmt(r.amount, rate)}</tr>`).join('');
  const sums = `<section class="doc-sums">${[['دفعته في مشاركات', -s.totals.paid], ['نصيبك من المصاريف', -s.totals.expenses], ['نصيبك من رسوم المنصة', -s.totals.fees], ['التوزيعات المستلمة', s.totals.payouts]].map(([t, v]) => `<div><span>${t}</span><b class="num ${v < 0 ? 'neg' : ''}">${v < 0 ? '(' : ''}${docSyp(v, rate)}${v < 0 ? ')' : ''} <small>ل.س</small></b><em class="num" dir="ltr">$ ${docUsd(v)}</em></div>`).join('')}</section>`;
  return doc({ kind: 'كشف حساب الحصص', no: `ST-${s.month}`, issued: `عن شهر ${mName}`, rate,
    hero: { label: 'صافي حركة الشهر في محفظتك (التوزيعات ناقص المشاركات)', amount: net },
    meta: [['المشارك', esc(s.name)], ['الفترة', `من 1 إلى آخر ${mName}`], ['عدد الحركات', `<span class="num">${s.rows.length}</span>`], ['تاريخ الإصدار', docDate(Date.now())]],
    body: sums + (s.rows.length ? docTable(rows, rate, 'الحركة') : '<p class="doc-note">لا حركة على حصصك في هذا الشهر.</p>')
      + '<p class="doc-note">نصيبك من المصاريف ورسوم المنصة يُقيَّد عند وقوعه للعلم، ويُخصم من صافي البيع عند التوزيع، لا من محفظتك وقت قيده.</p>',
    back: ['#/mine', 'العودة إلى حصصي'], tools: pick });
};
V.printOrder = async (id) => {
  const o = await api('GET', `/api/feed/orders/${id}`);
  return sheet('إيصال استلام', `F-${o.id}`, `<dl class="kv"><dt>المستلم</dt><dd>${esc(o.buyer)}</dd><dt>تاريخ الاستلام</dt><dd>${o.picked_at ? dt(o.picked_at) : '<span class="tag warn">لم يُستلم بعد</span>'}</dd>
    <dt>مصدر البضاعة</dt><dd>${esc(o.center)}${o.owner_name ? `، التاجر ${esc(o.owner_name)}` : '، مخزون البيزار'}</dd><dt>مكان الاستلام</dt><dd>مركز التجميع</dd></dl>
    <table><tr><th>الصنف</th><th>الوحدة</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr>
    <tr><td><b>${esc(o.product)}</b></td><td>${packOf(o)}</td><td><span class="num">${o.bags}</span> ${unitOf(o)}</td><td>${money(o.unit_price, o.currency)}</td><td><b>${money(o.total, o.currency)}</b></td></tr></table>
    <div class="tk total"><span>المدفوع نقدًا عند الاستلام</span><b>${o.status === 'picked_up' ? money(o.total, o.currency) : '—'}</b></div>
    <div class="signs"><span>توقيع المستلم</span><span>موظف المستودع</span></div>`);
};
V.printPayout = async (id) => {
  const p = await api('GET', `/api/feed/payouts/${id}`);
  return sheet('كشف صرف للتاجر', `P-${p.id}`, `<dl class="kv"><dt>التاجر</dt><dd>${esc(p.owner_name)}</dd><dt>المخزون</dt><dd>${esc(p.center)}</dd><dt>تاريخ الصرف</dt><dd>${dt(p.created_at)}</dd><dt>صرفه</dt><dd>${esc(p.actor || '—')}</dd></dl>
    <table><tr><th>الطلب</th><th>تاريخ الاستلام</th><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th>نسبة المنصة</th></tr>
    ${p.lines.map((l) => `<tr><td class="num">F-${l.id}</td><td class="small">${l.picked_at ? dt(l.picked_at) : '—'}</td><td>${esc(l.product)}</td><td><span class="num">${l.bags}</span> ${unitOf(l)}</td><td>${money(l.unit_price)}</td><td>${money(l.total)}</td><td>${money(l.commission)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا مبيعات في هذا الكشف</td></tr>'}</table>
    ${p.storage_days.length ? `<table><tr><th>يوم التخزين</th><th>أكياس</th><th>أطنان</th><th>الرسم</th></tr>${p.storage_days.map((x) => `<tr><td class="num">${x.day}</td><td class="num">${x.units_bag}</td><td class="num">${x.units_ton}</td><td>${money(x.fee)}</td></tr>`).join('')}</table>` : ''}
    <div class="tk"><span>مبيعات مستلمة</span><b>${money(p.sales)}</b></div><div class="tk"><span>نسبة المنصة</span><b>− ${money(p.commission)}</b></div><div class="tk"><span>رسوم التخزين</span><b>− ${money(p.storage)}</b></div>
    <div class="tk total"><span>الصافي المصروف للتاجر</span><b>${money(p.net)}</b></div>
    <div class="signs"><span>توقيع التاجر</span><span>المحاسب</span></div>`);
};

// دخول الموظفين: رقم الجوال ثم رمز لمرة واحدة
V.staff = async () => {
  const p = S.staffPhone;
  return `<div><h1>دخول لوحة التحكم</h1><p class="lead">لموظفي البيزار في الإدارة العامة والفروع. تدخل برقم جوالك المسجّل عند المدير، ثم برمز يصلك.</p></div>
  ${!p ? `<form class="card f" data-form="staffCode" style="max-width:460px"><label class="full">رقم الجوال<input name="phone" type="tel" inputmode="tel" required autocomplete="tel" placeholder="09xxxxxxxx" dir="ltr" style="text-align:right"></label>
    <div class="full"><button class="btn">أرسل رمز الدخول</button></div></form>`
  : `<form class="card f" data-form="staffLogin" style="max-width:460px"><p class="full" style="margin:0">أُرسل رمز من 6 أرقام إلى <b class="num" dir="ltr">${esc(p)}</b>. <button type="button" class="btn sm ghost" data-act="staffReset">غيّر الرقم</button></p>
    ${S.staffDemo ? `<p class="full tag warn" style="margin:0">وضع تجريبي: لا رسائل نصية الآن، ورمزك <b class="num" dir="ltr">${esc(S.staffDemo)}</b></p>` : ''}
    <label class="full">رمز الدخول<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code" dir="ltr" style="text-align:center;font-size:22px;letter-spacing:6px"></label>
    <div class="full row"><button class="btn">ادخل</button><span class="small muted">الرمز صالح 10 دقائق ولمرة واحدة. بعد 5 محاولات خاطئة تطلب رمزًا جديدًا.</span></div></form>`}
  <p class="small muted">لست موظفًا؟ <a href="#/register">سجّل حسابًا</a> أو ادخل برقمك من صفحة التسجيل.</p>`;
};

// ───────── طلبات الشراء ─────────
const RQ_CAT = { livestock: 'مواشٍ', meat: 'ذبائح', feed: 'أعلاف', grain: 'حبوب', oil: 'زيت زيتون' }, RQ_UNIT = { head: 'رأس', carcass: 'ذبيحة', bag: 'كيس', ton: 'طن', tin: 'تنكة' };
const RQ_UNITS = { livestock: ['head'], meat: ['carcass'], feed: ['bag', 'ton'], grain: ['ton', 'bag'], oil: ['tin'] };
const RQ_ST = { open: ['مفتوح للعروض', 'ok'], fulfilled: ['اختير عرض', 'info'], cancelled: ['ملغى', 'bad'], expired: ['انتهت مدته', 'done'] };
const OF_ST = { pending: ['بانتظار القرار', 'warn'], accepted: ['مقبول', 'ok'], rejected: ['اختير غيره', 'done'], withdrawn: ['مسحوب', 'done'] };
const rqQty = (r) => `<span class="num">${nf.format(r.quantity_milli / 1000)}</span> ${RQ_UNIT[r.unit]}${r.bag_kg ? `، ${r.unit === 'tin' ? 'تنكة' : 'كيس'} ${r.bag_kg} كغ` : ''}`;
const rqRow = (r) => `<a class="lrow" href="#/requests/${r.id}">${mark(r.category === 'meat' ? 'meat' : r.category)}
  <div><h3>${esc(r.product)}</h3><div class="sub">${RQ_CAT[r.category]}${r.species ? `، ${SPECIES[r.species]}` : ''}، يطلبه ${esc(r.buyer_name)}<br>الاستلام من ${esc(r.center_name || '')}</div></div>
  <div><span class="lbl">الكمية</span><span class="val">${rqQty(r)}</span></div>
  <div class="time">${r.status === 'open' ? `<span class="lbl">ينتهي خلال</span>${countdown(r.expires_at)}` : tag(RQ_ST[r.status])}</div>
  <span class="go btn sm ${r.status === 'open' ? '' : 'ghost'}"><span class="num">${r.offers_count}</span> عروض</span></a>`;
V.requests = async () => {
  const mineOnly = S.rqMine && S.me, list = await api('GET', `/api/requests${mineOnly ? '?mine=1' : ''}`), cat = S.rqCat || 'all';
  const rows = list.filter((r) => cat === 'all' || r.category === cat);
  return `<div class="head"><div><h1>طلبات الشراء</h1><p class="lead">اكتب ما تحتاجه، فيصل طلبك إلى المسجلين من أصحاب هذا الصنف، ثم اختر من عروضهم. والبائع يتصفح الطلبات ويعرض سعره.</p></div><a class="btn gold" href="#/requests/new">اطلب منتجًا</a></div>
    <div class="row">${[['all', 'كل الأصناف'], ...Object.entries(RQ_CAT)].map(([k, t]) => `<button type="button" class="chip ${cat === k ? 'on' : ''}" data-act="rqCat" data-id="${k}">${t}</button>`).join('')}
      ${S.me ? `<button type="button" class="chip ${mineOnly ? 'on' : ''}" data-act="rqMine" aria-pressed="${!!mineOnly}">طلباتي</button>` : ''}</div>
    ${rows.length ? `<div class="ledger">${rows.map(rqRow).join('')}</div>` : `<div class="card empty">${mineOnly ? 'لم تطلب شيئًا بعد.' : 'لا طلبات مفتوحة في هذا الصنف الآن.'}</div>`}`;
};
V.requestNew = async () => {
  if (!S.me) return needLogin();
  const cat = S.rqNew || (S.me.account_type === 'butcher' ? 'livestock' : 'feed'), dcs = (await api('GET', '/api/feed/centers')).filter((c) => !c.owner_id);
  return `<div><h1>اطلب منتجًا</h1><p class="lead">حدّد نوع المنتج والكمية ومركز الاستلام. يصل طلبك إلى البائعين المسجلين من أصحاب هذا الصنف، وتصلك عروضهم في الإشعارات.</p></div>
  <fieldset class="types" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))"><legend>نوع المنتج</legend>
    ${Object.entries(RQ_CAT).map(([k, t]) => `<label class="type"><input type="radio" name="rqNew" value="${k}" ${cat === k ? 'checked' : ''} data-rqnew><span class="mark ${k === 'livestock' ? 'sheep' : k}">${ic(k === 'livestock' ? 'sheep' : k)}</span><span><b>${t}</b></span></label>`).join('')}</fieldset>
  <form class="card f" data-form="requestNew" data-cat="${cat}">
    ${cat === 'oil' ? `<label>درجة الزيت<select name="oil_grade">${Object.entries(OIL_GRADE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>${oilAgeSel}` : ''}
    ${cat === 'livestock' ? `<label>نوع المواشي<select name="species">${Object.entries(SPECIES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>` : ''}
    <label class="${['livestock', 'oil'].includes(cat) ? '' : 'full'}">المنتج المطلوب<input name="product" required minlength="2" maxlength="80" placeholder="${{ livestock: 'مثال: خراف عواس للذبح', meat: 'مثال: ذبائح خراف', feed: 'مثال: علف تسمين أغنام', grain: 'مثال: شعير علفي', oil: 'مثال: زيت زيتون بكر ممتاز، موسم هذا العام' }[cat]}"></label>
    <label>الكمية<input name="qty" type="number" min="${RQ_UNITS[cat].includes('ton') ? '0.001' : '1'}" step="${RQ_UNITS[cat].includes('ton') ? '0.001' : '1'}" required></label>
    <label>الوحدة<select name="unit">${RQ_UNITS[cat].map((u) => `<option value="${u}">${RQ_UNIT[u]}</option>`).join('')}</select></label>
    ${RQ_UNITS[cat].includes('bag') ? '<label>وزن الكيس (كغ)، إن طلبت بالكيس<input name="bag_kg" type="number" min="1" max="100" value="50"></label>' : ''}
    ${RQ_UNITS[cat].includes('tin') ? '<label>وزن التنكة (كغ)<input name="bag_kg" type="number" min="1" max="30" value="16" required></label>' : ''}
    <label>مركز الاستلام<select name="center_id" required>${dcs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>أقصى سعر للوحدة (اختياري)<input name="max_price" type="number" min="0.01" step="0.01"></label>
    <label>مدة الطلب<select name="days"><option value="1">يوم</option><option value="3" selected>٣ أيام</option><option value="7">أسبوع</option><option value="14">أسبوعان</option></select></label>
    <label class="full">ملاحظات (اختياري)<input name="note" maxlength="300" placeholder="مثال: وزن الرأس بين 40 و50 كغ، التسليم يوم الخميس"></label>
    <label class="full row" style="gap:8px"><input type="checkbox" name="weekly" style="width:22px;height:22px"> كرّر هذا الطلب كل أسبوع حتى أوقفه (مدة الطلب أسبوع أو أقل)</label>
    <p class="full small muted">العروض لا يراها إلا أنت، وكل بائع يرى عرضه فقط. تقبل عرضًا أو أكثر حتى تكتمل كميتك، وكل قبول يُنشئ أمر تسليم وتسوية تسدّد منه. الاستلام من مركز التجميع.</p>
    <div class="full"><button class="btn">انشر الطلب</button></div></form>`;
};
V.request = async (id) => {
  const r = await api('GET', `/api/requests/${id}`), mine = S.me?.id === r.user_id, open = r.status === 'open';
  const my = !mine && S.me ? r.offers.find((o) => o.seller_id === S.me.id) : null;
  return `<a href="#/requests">العودة إلى الطلبات</a>
  <div class="split"><div class="grid">
    <div class="card"><div class="row between">${mark(r.category === 'meat' ? 'meat' : r.category)}${tag(RQ_ST[r.status])}</div><h1 class="title" style="margin:10px 0 12px">${esc(r.product)}</h1>
      <dl class="kv"><dt>النوع</dt><dd>${RQ_CAT[r.category]}${r.species ? `، ${SPECIES[r.species]}` : ''}${r.oil_grade ? `، ${OIL_GRADE[r.oil_grade]}` : ''}${r.oil_age ? `، <b>${OIL_AGE[r.oil_age]}</b>` : ''}</dd><dt>الكمية</dt><dd>${rqQty(r)}${r.filled_milli ? `، قُبل منها <span class="num">${nf.format(r.filled_milli / 1000)}</span> وبقي <span class="num">${nf.format((r.quantity_milli - r.filled_milli) / 1000)}</span>` : ''}</dd>${r.repeat_weekly ? `<dt>التكرار</dt><dd>كل أسبوع، التالي ${dt(r.next_at)}</dd>` : ''}<dt>الاستلام</dt><dd>من ${esc(r.center_name || '')}</dd>
      ${r.max_price ? `<dt>أقصى سعر</dt><dd>${money(r.max_price, r.currency)} لل${RQ_UNIT[r.unit]}</dd>` : ''}${r.note ? `<dt>ملاحظات</dt><dd>${esc(r.note)}</dd>` : ''}<dt>صاحب الطلب</dt><dd>${esc(r.buyer_name)}</dd><dt>${open ? 'ينتهي خلال' : 'نُشر'}</dt><dd>${open ? countdown(r.expires_at) : dt(r.created_at)}</dd></dl>
      <div class="row" style="margin-top:10px">${mine && open ? `<button class="btn sm danger" data-act="rqCancel" data-id="${r.id}">ألغِ الطلب</button>` : ''}${mine && r.repeat_weekly ? `<button class="btn sm ghost" data-act="rqStop" data-id="${r.id}">أوقف التكرار الأسبوعي</button>` : ''}</div>
      ${r.filled_milli && (mine || isStaff()) ? `<p style="margin:10px 0 0"><a class="btn sm" href="#/mine">افتح أوامر التسليم وسدِّد</a></p>` : ''}</div>
  </div><div class="side">
    ${mine || isStaff() ? `<div class="ticket"><h3>العروض المقدَّمة (<span class="num">${r.offers.filter((o) => o.status !== 'withdrawn').length}</span>)</h3>
      ${r.offers.filter((o) => o.status !== 'withdrawn').map((o) => `<div class="tk" style="align-items:flex-start"><span><b>${esc(o.seller_name)}</b>${o.note ? `<br><span class="small">${esc(o.note)}</span>` : ''}<br><span class="small muted"><span class="num">${nf.format(o.quantity_milli / 1000)}</span> ${RQ_UNIT[r.unit]}، الإجمالي ${money(Math.round((o.price * o.quantity_milli) / 1000), r.currency)}</span></span>
        <span style="text-align:end"><b class="big">${money(o.price, r.currency)}</b><br>${o.status === 'pending' && mine && open ? `<button class="btn sm" data-act="rqAccept" data-id="${r.id}:${o.id}">اقبل</button>` : tag(OF_ST[o.status])}</span></div>`).join('') || '<p class="muted">لا عروض بعد. وصل طلبك إلى البائعين، وتصلك إشعارات عند كل عرض.</p>'}</div>`
    : `<div class="ticket"><h3>قدّم عرضك</h3>${!S.me ? needLogin('سجّل الدخول لتعرض سعرك') : !open ? '<p class="muted">الطلب مغلق.</p>' : `
      ${my ? `<div class="tk"><span>عرضك الحالي</span><b>${money(my.price, r.currency)} ${tag(OF_ST[my.status])}</b></div>` : ''}
      <form data-form="rqOffer" data-id="${r.id}"><label>سعرك لل${RQ_UNIT[r.unit]}<input name="price" type="number" min="0.01" step="0.01" required value="${my ? my.price / 100 : ''}"></label>
        <label>الكمية التي تورّدها (${RQ_UNIT[r.unit]})<input name="qty" type="number" min="${r.unit === 'ton' ? '0.001' : '1'}" step="${r.unit === 'ton' ? '0.001' : '1'}" max="${(r.quantity_milli - r.filled_milli) / 1000}" required value="${(my && my.status === 'pending' ? Math.min(my.quantity_milli, r.quantity_milli - r.filled_milli) : r.quantity_milli - r.filled_milli) / 1000}"></label>
        <label>ملاحظة (اختياري)<input name="note" maxlength="200" value="${esc(my?.note || '')}" placeholder="مثال: جاهزة خلال يومين"></label>
        <button class="btn wide" style="margin-top:10px">${my ? 'عدّل عرضي' : 'أرسل عرضي'}</button></form>
      ${my && my.status === 'pending' ? `<button class="btn sm ghost" data-act="rqWithdraw" data-id="${r.id}" style="margin-top:8px">اسحب عرضي</button>` : ''}
      <p class="small muted" style="margin:8px 0 0">تعرض الكمية كلها أو جزءًا منها، وسعرك لا يراه البائعون الآخرون. إن قُبل سلّمت البضاعة لمركز التجميع، وتُخصم نسبة المنصة من ثمنك.</p>`}</div>`}
  </div></div>`;
};
V.urgent = async () => {
  if (!S.me) return needLogin();
  const u = await api('GET', '/api/urgent'), f = S.urgF || 0, list = u.items.filter((a) => !f || a.tier === f);
  return `<div class="head"><div><h1 class="title" style="font-size:20px">بيع مستعجل</h1><p class="lead" style="font-size:14px">عروض يريد أصحابها بيعها سريعًا، الأقرب إلى منطقتك أولًا: قريتك، ثم منطقة مركزك، ثم محافظتك.</p></div><a class="btn ghost sm" href="#/notifications">منطقتي</a></div>
    ${u.located ? '' : '<div class="card" style="background:var(--warn-bg)"><b>لم تحدد منطقتك بعد.</b> حدّدها من «منطقتي» ليصلك القريب منك أولًا. <a href="#/notifications">حدّدها الآن</a></div>'}
    <div class="row">${[[0, 'الكل'], [1, 'قريتي'], [2, 'منطقة المركز'], [3, 'المحافظة']].map(([k, t]) => `<button type="button" class="chip ${f === k ? 'on' : ''}" data-act="urgF" data-id="${k}">${t}</button>`).join('')}</div>
    ${list.length && phone.matches ? `<div class="mlist">${list.map((a) => mcard(a, a.tier <= 3 ? `<em class="near">${a.tier_label}</em>` : '')).join('')}</div>` : list.length ? `<div class="list">${list.map((a) => auctionRow(a).replace('</h3>', `</h3><div class="small" style="margin:2px 0">${a.tier <= 3 ? `<span class="tag ok">${a.tier_label}</span>` : `<span class="muted">${a.tier_label}</span>`}</div>`)).join('')}</div>` : `<div class="card empty">لا بيع مستعجل ${f ? 'في هذا النطاق' : 'الآن'}. يصلك إشعار عند نشر عرض قريب منك.</div>`}`;
};
// صفحة السداد: ملخص الأمر، ثم طريقة الدفع. نقدًا في المركز أولًا، ومن الرصيد إن وُجد
V.pay = async (id) => {
  if (!S.me) return needLogin();
  const o = await api('GET', `/api/orders/${id}/pay`), cashier = can('admin', 'accountant') && !o.mine, cur = o.currency;
  const m = S.payM || 'cash', enough = o.due != null && o.balance >= o.due;
  const head = `<a href="${cashier ? '#/admin' : '#/mine'}">رجوع</a><div><h1 class="title">${cashier ? 'قبض نقدي' : 'السداد'}</h1></div>`;
  const slip = `<div class="ticket"><h3>أمر التسليم رقم <span class="num">${o.id}</span></h3>
      <div class="tk"><span>السلعة</span><b><a href="#/auctions/${o.auction_id}">${esc(o.title)}</a></b></div>
      <div class="tk"><span>الكمية</span><b>${qty(o.quantity_milli, o.unit)}${o.weight_milli ? `، ${kgOf(o.weight_milli)}` : ''}</b></div>
      <div class="tk"><span>البائع</span><b>${esc(o.seller_name)}</b></div>${cashier ? `<div class="tk"><span>المشتري</span><b>${esc(o.buyer_name)}</b></div>` : ''}
      <div class="tk"><span>الاستلام</span><b>${esc(o.dest_village ? `توصيل إلى ${o.dest_village}` : o.center_name || 'مركز التجميع')}</b></div>
      ${o.due == null ? '' : `<div class="tk"><span>ثمن البضاعة</span><b>${money(o.total, cur)}</b></div>${o.transport_buyer > 0 ? `<div class="tk"><span>أجرة التوصيل</span><b>${money(o.transport_buyer, cur)}</b></div>` : ''}
      <div class="tk total"><span>المطلوب</span><b>${money(o.due, cur)}${fxEq(o.due, cur)}</b></div>`}</div>`;
  if (o.status === 'awaiting_weight') return `${head}${slip}<div class="minfo">الإجمالي يُحسب بعد وزن البضاعة في مركز التجميع. يصلك إشعار عند تسجيل الوزن، ثم تسدّد من هنا.</div>`;
  if (o.status !== 'awaiting_payment') return `${head}${slip}<div class="card" style="background:var(--ok-bg)"><b>${o.status === 'void' ? 'أُلغي هذا الأمر.' : 'هذا الأمر مسدَّد.'}</b>${o.status === 'paid' ? ' استلم بضاعتك من مركز التجميع.' : ''}</div><a class="btn ghost wide" href="#/mine">افتح أوامر التسليم</a>`;
  if (cashier) return `${head}${slip}<div class="minfo">استلم المبلغ من المشتري نقدًا وعُدَّه أمامه، ثم سجّل القبض. يُقيَّد باسمك في سجل التدقيق، ولا يُكرَّر للأمر نفسه.</div>
    <button type="button" class="btn wide" data-act="payCash" data-id="${o.id}">سجّل قبض ${money(o.due, cur)} نقدًا</button>`;
  return `${head}${slip}
    <fieldset class="paym"><legend>طريقة الدفع</legend>
      <label class="${m === 'cash' ? 'on' : ''}"><input type="radio" name="paym" value="cash" data-paym ${m === 'cash' ? 'checked' : ''}><span><b>نقدًا في مركز التجميع</b><small>ادفع عند المحاسب في ${esc(o.center_name || 'المركز')}، واذكر رقم الأمر <span class="num">${o.id}</span>.</small></span></label>
      <label class="${m === 'wallet' ? 'on' : ''}"><input type="radio" name="paym" value="wallet" data-paym ${m === 'wallet' ? 'checked' : ''}><span><b>من رصيدي في المنصة</b><small>رصيدك ${money(o.balance, cur)}${enough ? '' : '، لا يكفي لهذا الأمر'}. الرصيد الآن تجريبي.</small></span></label>
    </fieldset>
    ${m === 'cash' ? `<div class="minfo">أمرك محجوز لك. بعد أن يسجّل المحاسب المبلغ يصلك إشعار، ويُبلَّغ البائع ليحضر البضاعة إلى المركز.</div><a class="btn ghost wide" href="#/mine">تم، سأدفع في المركز</a>`
      : `<button type="button" class="btn wide" data-act="pay" data-id="${o.id}" ${enough ? '' : 'disabled'}>ادفع ${money(o.due, cur)} من رصيدي</button>`}
    <p class="small muted" style="margin:0;text-align:center">الدفع بالبطاقات والمحافظ الإلكترونية غير متاح الآن.</p>`;
};
// «حسابي» (الشاشة ٢٠): البطاقة والعدّادات، نشاطي، الإعدادات، الخروج والحذف
const mrow = (href, t, i, sub = '', badge = '') => `<a href="${href}">${ic(i)}<span class="t"><b>${t}</b>${sub ? `<small>${sub}</small>` : ''}</span>${badge ? `<em class="badge num">${badge}</em>` : ''}<i aria-hidden="true">›</i></a>`;
V.account = async () => {
  if (!S.me) return needLogin();
  const m = await api('GET', '/api/me/summary'), staff = isStaff();
  return `<div><h1>حسابي</h1></div>
    <div class="acard"><div class="who2"><span class="av" aria-hidden="true">${esc(S.me.name.trim()[0] || '')}</span><div><b>${esc(S.me.name)}</b><span>${staff ? esc(S.me.kind || 'موظف') : TYPES[S.me.account_type]?.[0] || ''}${S.me.governorate ? `. ${esc(S.me.governorate)}` : ''}</span></div></div>
      <div class="stats3"><div><span>طلباتي</span><b class="num">${m.requests}</b></div><div><span>حصصي</span><b class="num">${m.holdings}</b></div><div><span>بانتظار السداد</span><b class="num hl">${m.to_pay}</b></div></div></div>
    <section class="moresec"><h2>نشاطي</h2><div class="card morelist">${mrow('#/notifications', 'الإشعارات', 'slip', 'طلبات وعروض جديدة', S.unread || '')}${mrow('#/requests', 'طلبات الشراء', 'board', 'طلباتي والعروض التي وصلتني', m.requests || '')}${mrow('#/mine', 'حصصي وأوامر التسليم', 'shares', 'المشاركات والسداد والاستلام', m.to_pay || '')}${mrow('#/feed', 'حجوزاتي في المراكز', 'feed', 'الحجز وإيصال الاستلام', m.reservations || '')}${mrow('#/account/listings', 'عروضي للبيع', 'gavel', 'ما عرضته في السوق والمزادات', m.listings || '')}</div></section>
    <section class="moresec"><h2>الإعدادات</h2><div class="card morelist"><div class="srow"><span class="t"><b>رسائل نصية إلى جوالي</b><small>عند وصول طلب أو عرض جديد</small></span><button type="button" role="switch" aria-checked="${!!S.me.notify_sms}" aria-label="رسائل نصية إلى جوالي" class="switch ${S.me.notify_sms ? 'on' : ''}" data-act="smsToggle"><i></i></button></div>
      ${mrow('#/account/profile', 'بياناتي ونوع الحساب', 'home', 'الاسم، نوع الحساب، المنطقة')}${standalone ? '' : `<a href="#/account" data-act="installNow">${ic('board')}<span class="t"><b>ثبّت التطبيق على الهاتف</b></span><i aria-hidden="true">›</i></a>`}${mrow('#/scenario', 'كيف يعمل التطبيق', 'route')}</div></section>
    <div class="grid" style="gap:10px"><button type="button" class="btn ghost wide" data-act="logout">سجّل الخروج</button>${staff ? '' : '<a class="dangerlink" href="#/account/delete">احذف حسابي</a>'}</div>`;
};
// «عروضي للبيع» (الشاشة ٢٢)
V.myListings = async () => {
  if (!S.me) return needLogin();
  const all = await api('GET', '/api/me/listings'), f = S.myF || 'all';
  const st = (a) => (a.awaiting_weight ? 'weigh' : a.status === 'open' || a.status === 'pending' ? 'open' : 'done');
  const list = all.filter((a) => f === 'all' || st(a) === f);
  const card = (a) => { const fixed = a.mode === 'fixed', price = a.top_amount ?? a.start_price;
    return `<div class="mc"><div class="mc-top"><div class="mc-t"><b>${esc(a.title)}</b><span>${fixed ? 'بيع مباشر' : 'مزاد'}. ${qty(a.quantity_milli, a.unit)}${a.center_name ? `. ${esc(a.center_name)}` : ''}</span></div>${a.awaiting_weight ? '<span class="mtag u">بانتظار الوزن</span>' : a.urgent && a.status === 'open' ? '<span class="mtag u">مستعجل</span>' : tag(A_ST[a.status])}</div>
      <div class="mc-foot"><div><span class="lbl">${fixed ? 'السعر' : a.top_amount ? 'أعلى عرض' : 'سعر البداية'} ${basisOf(a)}</span><b class="mprice num">${money(price, a.currency)}</b></div>
      <div class="mc-meta">${a.status === 'open' ? (fixed ? `<span class="lbl">بقي</span><b>${qty(a.remaining_milli, a.unit)}</b>` : `<span class="lbl">يغلق خلال</span><b>${countdown(a.ends_at)}</b>`) : a.orders_count ? `<span class="lbl">أوامر التسليم</span><b class="num">${a.orders_count}</b>` : `<span class="lbl">الحالة</span><b>${A_ST[a.status][0]}</b>`}</div>
      <a class="btn sm ghost" href="#/auctions/${a.id}">افتح</a></div>${a.awaiting_weight ? '<p class="mnote2">دفع المشتري. أحضر البضاعة إلى المركز للوزن والتسليم.</p>' : a.status === 'pending' ? '<p class="mnote2">يظهر في السوق بعد اعتماد الإدارة.</p>' : ''}</div>`; };
  return `<a href="#/account">رجوع</a><div><h1 class="title">عروضي للبيع</h1></div>
    <a class="btn wide" href="#/auctions/new">${ic('gavel')} أضف عرضًا للبيع</a>
    <div class="mchips">${[['all', 'الكل'], ['open', 'معروضة'], ['weigh', 'بانتظار الوزن'], ['done', 'انتهت']].map(([k, t]) => `<button type="button" class="chip ${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-act="myF" data-id="${k}">${t}</button>`).join('')}</div>
    ${list.length ? `<div class="mlist">${list.map(card).join('')}</div>` : `<div class="card empty dashed">${all.length ? 'لا عروض في هذا القسم.' : 'لم تعرض شيئًا للبيع بعد. ابدأ بعرضك الأول.'}</div>`}
    <div class="minfo">كل بيع يُسلَّم من مركز التجميع. بعد أن يدفع المشتري تحضر بضاعتك إلى المركز، وتُوزن هناك، ثم تصلك حصيلتك بعد خصم نسبة المنصة ونقلتك إن طلبتها.</div>`;
};
// «بياناتي ونوع الحساب» (الشاشة ٢٥)
V.profile = async () => {
  if (!S.me) return needLogin();
  const tr = await api('GET', '/api/transport').catch(() => ({ governorates: [], villages: [] })), staff = isStaff();
  return `<a href="#/account">رجوع</a><div><h1 class="title">بياناتي ونوع الحساب</h1></div>
    <form data-form="profile" class="card grid" style="gap:14px"><label>الاسم الكامل<input name="name" minlength="3" maxlength="60" required value="${esc(S.me.name)}" autocomplete="name"></label>
      ${staff ? `<p class="small muted" style="margin:0">دور الموظف وفرعه يغيّرهما مدير الإدارة.</p>` : `<label>نوع الحساب<select name="account_type" required>${Object.entries(TYPES).map(([k, [label]]) => `<option value="${k}" ${S.me.account_type === k ? 'selected' : ''}>${label}</option>`).join('')}</select></label><div class="minfo">نوع الحساب يحدد ما يصلك من طلبات الشراء والبيع المستعجل: يصل إلى أصحاب الصنف فقط.</div>`}
      <label>المحافظة<select name="governorate"><option value="">اختر المحافظة</option>${tr.governorates.map((g) => `<option ${S.me.governorate === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
      <label>القرية، إن وُجدت في القائمة<select name="village_id"><option value="">ليست في القائمة</option>${tr.villages.map((v) => `<option value="${v.id}" ${S.me.village_id === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>
      <p class="small muted" style="margin:0">رقم الجوال هو وسيلة الدخول. تغييره يحتاج رمز تحقق على الرقم الجديد، ويُفعَّل مع ربط الرسائل النصية.</p>
      <div><button class="btn wide">احفظ التغييرات</button></div></form>`;
};
// «المزيد»: كل ما ليس في الشريط السفلي، في قائمة واحدة
V.more = async () => {
  const skip = ['#/', '#/auctions', '#/livestock', '#/oil', '#/urgent'];
  const SUB = { '#/veg': 'قريبًا: من المزارع إلى تاجر الجملة والمفرق', '#/fruits': 'قريبًا: من البستان إلى تاجر الجملة والمفرق', '#/export': 'قريبًا: طلبات التصدير للتجار والمزارعين', '#/opps': 'شارك بحصة في قطيع أو دفعة حبوب', '#/mine': 'مشاركاتك وأوامر التسليم والسداد', '#/requests': 'اطلب منتجًا وتصلك عروض البائعين', '#/feed': 'مخزون التجار في مركز التجميع والحجز منه',
    '#/supply': 'طلبات التوريد التي تتابعها المنصة', '#/ops': 'الشحنات والميزان والتسليم', '#/make': 'تصنيع العلف وتعبئته', '#/admin': 'تُدار من الكمبيوتر', '#/scenario': 'شرح مسار البيع والشراء خطوة خطوة', '#/staff': 'لأمناء المستودع والمحاسبين' };
  const ICON = { '#/requests': 'board', '#/mine': 'slip' };
  const row = ([href, t, i]) => `<a href="${href}">${ic(ICON[href] || i)}<span class="t"><b>${t}</b>${SUB[href] ? `<small>${SUB[href]}</small>` : ''}</span><i aria-hidden="true">›</i></a>`;
  const groups = NAV.map(([title, items]) => [title === 'السوق' ? 'البيع والشراء' : title, items.filter(([href]) => !skip.includes(href))]).filter(([, items]) => items.length);
  const usd = S.wallets.find((w) => w.currency === 'USD')?.balance ?? 0;
  const me = S.me ? `<a class="card mecard" href="#/account"><span class="av" aria-hidden="true">${esc(S.me.name.trim()[0] || '')}</span><span class="t"><b>${esc(S.me.name)}</b><small>${TYPES[S.me.account_type]?.[0] || 'موظف'}${S.me.governorate ? `، ${esc(S.me.governorate)}` : ''}</small></span><span class="bal"><small>الرصيد</small><b class="num">${money(usd, 'USD')}</b></span></a>`
    : `<div class="card mecard"><span class="t"><b>أنت زائر</b><small>سجّل لتشتري وتبيع وتزايد</small></span><a class="btn sm" href="#/register">سجّل حسابًا</a></div>`;
  return `<div><h1 class="title" style="font-size:20px">المزيد</h1></div>${me}
    ${S.users.length ? `<section class="moresec demo"><h2>وضع تجريبي</h2><div class="card"><label>جرّب بحساب آخر<select data-usersel aria-label="تبديل الحساب التجريبي"><option value="">${PANEL ? 'خروج' : 'زائر'}</option>${S.users.map((u) => `<option value="${u.id}" ${S.me?.id === u.id ? 'selected' : ''}>${esc(u.name)} — ${esc(u.kind || '')}</option>`).join('')}</select></label>${S.fx?.rate ? `<p class="small muted" style="margin:8px 0 0">سعر الصرف: الدولار <b class="num">${nf.format(S.fx.rate / 100)}</b> ل.س</p>` : ''}</div></section>` : ''}
    ${S.me ? `<section class="moresec"><h2>حسابي</h2><div class="card morelist">${row(['#/account', 'حسابي', 'home'])}${row(['#/notifications', `الإشعارات${S.unread ? ` (${S.unread} جديدة)` : ''}`, 'slip'])}${row(['#/account/listings', 'عروضي للبيع', 'gavel'])}${row(['#/account/profile', 'بياناتي ومنطقتي', 'route'])}</div></section>` : ''}
    ${S.me && !PANEL ? `<section class="moresec"><h2>${S.me.has_password ? 'تغيير كلمة المرور' : 'ضع كلمة مرور'}</h2><form class="card f" data-form="myPassword">
      ${S.me.has_password ? `<label class="full">كلمة المرور الحالية<span class="pwbox"><input name="current" type="password" required minlength="8" maxlength="72" autocomplete="current-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label>` : '<p class="full small muted" style="margin:0">حسابك يدخل برمز فقط. ضع كلمة مرور لتدخل بها أيضًا برقم الواتساب أو البريد.</p>'}
      <label class="full">كلمة المرور الجديدة<span class="pwbox"><input name="password" type="password" required minlength="8" maxlength="72" autocomplete="new-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label><label class="full">أعد كتابتها<span class="pwbox"><input name="password2" type="password" required minlength="8" maxlength="72" autocomplete="new-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label>
      <div class="full"><button class="btn">احفظ كلمة المرور</button></div></form></section>` : ''}
    ${groups.map(([title, items]) => `<section class="moresec"><h2>${title}</h2><div class="card morelist">${items.map(row).join('')}</div></section>`).join('')}
    ${S.me ? `<div class="grid" style="gap:10px"><button type="button" class="btn ghost wide" data-act="logout">سجّل الخروج</button></div>` : ''}
    ${S.me && !isStaff() ? `<p class="small" style="margin:4px 0 0;text-align:center"><a href="#/account/delete" style="color:#8a2f25">احذف حسابي</a></p>` : ''}`;
};

V.accountDelete = async () => {
  if (!S.me) return needLogin();
  const { blockers } = await api('GET', '/api/account/delete-check');
  return `<a href="#/notifications">رجوع</a><div><h1>احذف حسابي</h1><p class="lead">حذف الحساب لا يمكن التراجع عنه.</p></div>
    <div class="grid g2"><div class="card"><h2>ماذا يُحذف</h2><p>اسمك ورقم جوالك وبيانات الدخول، والإشعارات. طلبات الشراء المفتوحة وعروضك المعروضة تُلغى.</p></div>
    <div class="card"><h2>ماذا يبقى</h2><p>سجلات البيع والدفع والتسليم المكتملة تبقى دون اسمك، لأنها تخص الطرف الآخر والحسابات.</p></div></div>
    ${blockers.length ? `<div class="card" style="border-color:#e6b9b2;background:#fbe9e6"><h2 style="color:#8a2f25">لا يمكن الحذف الآن</h2><ul style="margin:6px 0 10px;padding-inline-start:18px">${blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul><a class="btn sm ghost" href="#/mine">افتح «حصصي» وأوامر التسليم</a></div>`
      : `<form data-form="accountDelete" class="card f"><label class="full">للتأكيد اكتب كلمة: احذف<input name="confirm" required autocomplete="off" placeholder="احذف"></label><div class="full row"><button class="btn danger">احذف حسابي نهائيًا</button><a class="btn ghost" href="#/">تراجع</a></div></form>`}`;
};
V.notifications = async () => {
  if (!S.me) return needLogin();
  const n = await api('GET', '/api/notifications');
  const trL = await api('GET', '/api/transport').catch(() => ({ governorates: [], villages: [] }));
  const locForm = `<form data-form="myLocation" class="card row" style="margin-top:14px"><b>منطقتي</b><select name="governorate" style="width:auto" aria-label="المحافظة"><option value="">المحافظة</option>${trL.governorates.map((g) => `<option ${S.me.governorate === g ? 'selected' : ''}>${g}</option>`).join('')}</select><select name="village_id" style="width:auto" aria-label="القرية"><option value="">القرية، إن وُجدت في القائمة</option>${trL.villages.map((v) => `<option value="${v.id}" ${S.me.village_id === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select><button class="btn sm">احفظ</button><span class="small muted" style="flex-basis:100%">بها يصلك البيع المستعجل القريب منك أولًا.</span></form>`;
  if (n.unread) { await api('POST', '/api/notifications/read'); S.unread = 0; }
  return `<div class="head"><h1>الإشعارات</h1><button type="button" class="chip ${S.me.notify_sms ? 'on' : ''}" data-act="smsToggle" aria-pressed="${!!S.me.notify_sms}">${S.me.notify_sms ? 'الرسائل النصية مفعّلة' : 'الرسائل النصية متوقفة'}</button></div><p class="small muted" style="margin:0">تصلك الطلبات والعروض هنا دائمًا. الرسالة النصية إلى جوالك تُرسل عند ربط مزوّد الرسائل، ولك إيقافها.</p>${n.items.length ? `<div class="ledger">${n.items.map((x) => `<a class="lrow" href="${esc(x.link || '#/')}" style="grid-template-columns:1fr auto"><div><h3>${x.read_at ? '' : '<span class="tag warn">جديد</span> '}${esc(x.title)}</h3><div class="sub">${esc(x.body || '')}</div></div><div class="time"><span class="lbl">${dt(x.created_at)}</span></div></a>`).join('')}</div>` : '<div class="card empty">لا إشعارات بعد.</div>'}${locForm}<p class="small" style="margin-top:18px"><a href="#/account/delete" style="color:#8a2f25">احذف حسابي</a></p>`;
};

// التسجيل والدخول برقم الجوال ورمز يصل عبر واتساب أو رسالة نصية (في الوضع التجريبي يظهر الرمز على الشاشة)
const typeSelect = () => `<label>نوع الحساب<select name="account_type" required>${Object.entries(TYPES).map(([k, [label]], i) => `<option value="${k}" ${i === 4 ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
V.register = async () => {
  const a = S.auth;
  if (a) {
    const via = a.channel === 'whatsapp' ? 'أرسلنا الرمز عبر <b>واتساب</b> إلى' : a.channel === 'email' ? 'أرسلنا الرمز إلى بريدك' : a.channel === 'demo-email' ? 'رمز التجربة للبريد' : a.channel === 'demo' ? 'رمز التجربة للرقم' : 'أرسلنا الرمز برسالة نصية إلى';
    return `<div><h1>${a.signup || a.needs ? 'أكّد حسابك' : 'ادخل برمز'}</h1><p class="lead">${via} <b class="num" dir="ltr">${esc(a.phone)}</b>. <button type="button" class="btn sm ghost" data-act="authReset">غيّر</button></p></div>
    <form class="card f" data-form="authVerify" style="max-width:480px">
      ${a.demo ? `<p class="full tag warn" style="margin:0">وضع تجريبي: لا رسائل الآن، ورمزك <b class="num" dir="ltr">${esc(a.demo)}</b></p>` : ''}
      ${a.needs ? `<p class="full small" style="margin:0">رقمك جديد. أكمل بياناتك ليُنشأ حسابك.</p><label class="full">الاسم الكامل<input name="name" minlength="3" maxlength="60" required autocomplete="name"></label><div class="full">${typeSelect()}</div><label class="full">اختر كلمة مرور<span class="pwbox"><input name="password" type="password" required minlength="8" maxlength="72" autocomplete="new-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label>` : ''}
      <label class="full">الرمز<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code" dir="ltr" style="text-align:center;font-size:22px;letter-spacing:6px" value="${a.demo ? esc(a.demo) : ''}"></label>
      <div class="full row"><button class="btn">${a.signup || a.needs ? 'أنشئ الحساب' : 'ادخل'}</button><span class="small muted">الرمز صالح 10 دقائق ولمرة واحدة.</span></div>
      ${a.channel === 'whatsapp' && a.sms_button ? '<div class="full"><button type="button" class="btn sm ghost" data-act="authSms">لم يصلك؟ أرسله برسالة نصية</button></div>' : ''}
    </form>`;
  }
  return `<div><h1>سجّل حسابًا</h1><p class="lead">اختر نوع حسابك. يمكنك البيع والشراء والمشاركة بأي نوع، والنوع يرتّب لك ما تحتاجه أولًا.</p></div>
  <form class="card grid" data-form="register" style="gap:16px">
    <fieldset class="types"><legend>نوع الحساب</legend>${Object.entries(TYPES).map(([k, [label, icon, desc]], i) => `<label class="type"><input type="radio" name="account_type" value="${k}" ${i === 4 ? 'checked' : ''} required><span class="mark ${icon}">${ic(icon)}</span><span><b>${label}</b><span class="muted small">${desc}</span></span></label>`).join('')}</fieldset>
    <div class="f" style="display:grid;gap:12px 16px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))"><label>الاسم الكامل<input name="name" minlength="3" maxlength="60" required autocomplete="name"></label>
      <label>رقم الواتساب<input name="phone" type="tel" inputmode="tel" pattern="\\+?[0-9 \\-]{9,18}" autocomplete="tel" placeholder="09xxxxxxxx" dir="ltr" style="text-align:right"></label>
      <label>البريد الإلكتروني <small class="muted">(اختياري إن كتبت رقم الواتساب)</small><input name="email" type="email" autocomplete="email" placeholder="name@example.com" dir="ltr" style="text-align:right"></label>
      <label >كلمة المرور<span class="pwbox"><input name="password" type="password" required minlength="8" maxlength="72" autocomplete="new-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label></div>
    <p class="small muted" style="margin:0">نرسل رمز تحقق من 6 أرقام إلى رقم الواتساب، أو إلى بريدك إن سجّلت بالبريد وحده. كلمة المرور 8 أحرف أو أرقام على الأقل.</p>
    <div><button class="btn">أرسل رمز التحقق</button></div>
  </form>
  <p class="small">عندك حساب؟ <a href="#/login">ادخل إلى حسابك</a></p>`;
};

// ===== حاسبة خلطة العلف للمربي =====
const MIX_GOALS = [['fatten', 'تسمين خراف', 'زيادة الوزن للبيع'], ['maint', 'صيانة', 'نعاج جافة أو كباش'], ['preg', 'نعاج حوامل', 'آخر ٦ أسابيع'], ['lact', 'نعاج مرضعة', 'إدرار الحليب']];
const MIX_COLORS = ['#235641', '#b57a12', '#8fae6d', '#4d7a60', '#d2a54a', '#2f6f8f', '#9aa79f'];
const mixLoad = () => { try { return JSON.parse(localStorage.getItem('bzMix') || 'null'); } catch { return null; } };
V.feedMix = async () => {
  const centers = (await api('GET', '/api/feed/centers')).filter((c) => c.stock.length);
  const last = S.mixIn || mixLoad() || { goal: 'fatten', heads: 30, age_months: 4, weight_kg: '', center_id: centers[0]?.id };
  const r = S.mixOut;
  const form = `<form class="card mixf" data-form="feedMix">
    <fieldset class="mixg"><legend>ماذا تطعم؟</legend>${MIX_GOALS.map(([k, t, d]) => `<label class="${last.goal === k ? 'on' : ''}"><input type="radio" name="goal" value="${k}" ${last.goal === k ? 'checked' : ''}><b>${t}</b><span>${d}</span></label>`).join('')}</fieldset>
    <div class="mixr"><label>عدد الرؤوس<input name="heads" type="number" min="1" max="5000" value="${last.heads}" required></label>
      <label>العمر بالأشهر<input name="age_months" type="number" min="1" max="119" value="${last.age_months ?? ''}"></label>
      <label>متوسط الوزن (كغ)<input name="weight_kg" type="number" min="10" max="150" step="0.5" value="${last.weight_kg ?? ''}" placeholder="يُقدَّر من العمر"></label>
      <label>من أي مركز تشتري؟<select name="center_id">${centers.map((c) => `<option value="${c.id}" ${+last.center_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>
    <button class="btn">احسب الخلطة</button><p class="small muted" style="margin:0">للأغنام. إن عرفت الوزن فاكتبه، وإلا قدّرناه من عمر خروف العواس.</p></form>`;
  const out = !r ? `<div class="card mixe"><b>اكتب بيانات قطيعك واضغط «احسب الخلطة».</b><span>نختار لك أرخص خلطة من أصناف المركز تلبي حاجة القطيع من البروتين والطاقة والعلف الخشن، ونحسب كميات الأسبوع بالأكياس وتكلفتها.</span></div>` : (() => {
    const bar = (t, got, need, unit, min) => { const ok = got >= need - 0.3; return `<div class="mixn"><span>${t}</span><div class="mixn-b"><i style="width:${Math.min(100, (got / (need * 1.3)) * 100)}%" class="${ok ? 'ok' : 'low'}"></i><em style="inset-inline-start:${(1 / 1.3) * 100}%" title="المطلوب"></em></div><b class="num" dir="ltr">${got}${unit}</b><small>${min ? 'الحد الأدنى' : 'المطلوب'} <span class="num" dir="ltr">${need}${unit}</span></small></div>`; };
    return `<section class="card mixo" aria-live="polite"><div class="row between" style="flex-wrap:wrap;gap:8px"><div><h2>خلطة ${esc(r.goal_name)}</h2><p class="muted" style="margin:2px 0 0"><span class="num">${r.heads}</span> رأسًا بوزن نحو <span class="num">${r.weight_kg}</span> كغ، من ${esc(r.center.name)}. الهدف: ${esc(r.target)}.</p></div>${r.got.ok ? '<span class="tag ok">الخلطة تلبي الاحتياج</span>' : '<span class="tag warn">أقل من الاحتياج</span>'}</div>
      <div class="mixk"><div><span>للرأس يوميًا</span><b class="num">${r.per_head_day_kg}</b><small>كغ علف كما هو</small></div><div><span>تكلفة الرأس يوميًا</span><b>${money(r.per_head_day_cost)}</b></div><div><span>تكلفة القطيع أسبوعيًا</span><b>${money(r.week_cost)}</b><small>شراء بالأكياس الكاملة ${moneyShort(r.packs_cost)}</small></div></div>
      <div class="mixbar" role="img" aria-label="نسب الخلطة">${r.lines.map((l, i) => `<i style="width:${l.share_pct}%;background:${MIX_COLORS[i % 7]}" title="${esc(l.product)} ${l.share_pct}%"></i>`).join('')}</div>
      <div class="scroll"><table class="mixt"><tr><th>الصنف</th><th>من الخلطة</th><th>للرأس يوميًا</th><th>للقطيع أسبوعيًا</th><th>تشتري</th><th>التكلفة</th></tr>
        ${r.lines.map((l, i) => `<tr><td><i class="mixdot" style="background:${MIX_COLORS[i % 7]}"></i>${esc(l.product)}${l.own ? ' <span class="tag warn">من عندك</span>' : ''}</td><td><span class="num">${l.share_pct}%</span></td><td><span><span class="num">${l.per_head_day_kg}</span> كغ</span></td><td><span><span class="num">${nf.format(l.week_kg)}</span> كغ</span></td>
          <td>${l.packs ? `<span><span class="num">${l.packs}</span> ${l.unit === 'ton' ? 'طن' : `كيس ${l.pack_kg} كغ`}</span>${l.available != null && l.packs > l.available ? ' <span class="tag warn">المتاح أقل</span>' : ''}` : '—'}</td><td>${l.own ? '—' : money(l.week_cost, l.currency)}</td></tr>`).join('')}</table></div>
      <h3 class="fh3">ما تعطيه الخلطة مقابل حاجة القطيع</h3><div class="mixns">${bar('البروتين الخام', r.got.cp, r.need.cp, '%')}${bar('الطاقة (المركبات المهضومة)', r.got.tdn, r.need.tdn, '%')}${bar('العلف الخشن', r.got.rough, r.need.rough_min, '%', true)}</div>
      <p class="small muted" style="margin:6px 0 0">النسب من المادة الجافة. يحتاج الرأس نحو <span class="num">${r.need.dmi_kg}</span> كغ مادة جافة يوميًا.</p>
      <ul class="mixnotes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <div class="row" style="gap:8px;flex-wrap:wrap">${S.me ? (r.lines.some((l) => l.packs && l.stock_id) ? '<button type="button" class="btn" data-act="mixReserve">احجز كميات الأسبوع من المركز</button>' : '') : needLogin('سجّل الدخول لتحجز الكميات')}<button type="button" class="btn ghost" data-act="print">اطبع الخلطة</button></div></section>`; })();
  return `<div class="head"><div><h1>حاسبة خلطة العلف</h1><p class="lead">عدد رؤوسك وعمرها وهدفك، فنعطيك أرخص خلطة من أصناف المركز وكمية الأسبوع وتكلفتها.</p></div><a class="btn ghost" href="#/feed">مراكز العلف</a></div>
    <div class="mixgrid">${form}${out}</div>`;
};

// ===== الشراء بالأجل حتى البيع =====
const CR_SRC = { sale: 'من ثمن بيع', cash: 'نقدًا في المركز', guarantor: 'من الكفيل' };
const CR_CATS = { feed: 'العلف', grain: 'الحبوب', fertilizer: 'السماد', seed: 'البذار' };
V.credit = async () => {
  if (!S.me) return needLogin('سجّل الدخول');
  if (can('admin', 'ops', 'accountant')) return creditAdmin();
  const c = await api('GET', '/api/credit/me'), pct = c.limit ? Math.min(100, Math.round(((c.owed + c.held) / c.limit) * 100)) : 0;
  const head = `<div class="head"><div><h1>الشراء بالأجل</h1><p class="lead">اشترِ علفك وحبوبك وسمادك وبذارك من مراكز البيزار اليوم، وادفع عند بيع قطيعك أو محصولك في المنصة.</p></div><a class="btn" href="#/feed">اشترِ من المركز</a></div>`;
  const rules = `<section class="card crrules"><h2>كيف يعمل</h2><ol>
      <li><b>بيع آجل بثمن معلن</b><span>يبيعك المركز البضاعة بثمن آجل يزيد على ثمنها النقدي بفرق معلوم: ${Object.entries(c.markups || {}).map(([k, v]) => `${CR_CATS[k]} <span class="num">${nf.format(v / 100)}%</span>`).join('، ')}. هذا الفرق ربح المركز، ولا يتغيّر بعد الشراء.</span></li>
      <li><b>الأجل <span class="num">${c.term_days}</span> يومًا</b><span>أو حين تبيع في سوق البيزار قبل ذلك، أيهما أسبق.</span></li>
      <li><b>السداد تلقائي من ثمن بيعك</b><span>حين يصلك ثمن بضاعة بعتها في المنصة، يُخصم منه ما عليك أولًا، والباقي لمحفظتك. ويمكنك السداد نقدًا في المركز.</span></li>
      <li><b>لا غرامة تأخير</b><span>إن حلّ الأجل دون سداد يتوقف الشراء بالأجل حتى تسدّد، ويُطالَب كفيلك إن وُجد.</span></li>
      <li><b>السقف يكبر مع سجلك</b><span>كلما بعت في المنصة وسدّدت في موعدك، زاد سقفك.</span></li></ol></section>`;
  if (!c.has_line) return `${head}<div class="grid g2"><section class="card"><h2>لا سقف أجل في حسابك بعد</h2><p>يحدد المركز سقفك حسب ما تبيعه في المنصة. السقف الأعلى من <span class="num">500</span> $ يلزمه كفيل. اطلبه من موظف المركز أو من خدمة العملاء.</p></section>${rules}</div>`;
  return `${head}<section class="crhero ${c.status === 'frozen' ? 'frozen' : ''}"><div><span>المتاح لك بالأجل</span><b>${money(c.available)}</b>${c.status === 'frozen' ? `<em>${c.frozen_reason === 'overdue' ? 'متوقف: عليك أجل حلّ موعده. سدّده ليعود الشراء بالأجل.' : 'متوقف مؤقتًا من المركز.'}</em>` : ''}</div>
      <div class="crbar"><div class="ostrip bar1"><i class="c" style="width:${pct}%"></i></div><div class="row between small"><span>عليك ${money(c.owed)}${c.held ? `، ومحجوز ${moneyShort(c.held)}` : ''}</span><span>السقف ${money(c.limit)}</span></div>${c.guarantor ? `<small>الكفيل: ${esc(c.guarantor)}</small>` : ''}</div></section>
    <div class="grid g2"><section class="card"><h2>مشترياتك بالأجل</h2>${c.buys.length ? `<ul class="crbuys">${c.buys.map((b) => { const late = b.status === 'open' && b.due_at < Date.now();
      return `<li class="${b.status} ${late ? 'late' : ''}"><div><b>${esc(b.label)}</b><small>نقدًا ${moneyShort(b.cash_price, b.currency)}، بالأجل ${moneyShort(b.credit_price, b.currency)}، الفرق ${moneyShort(b.credit_price - b.cash_price, b.currency)}</small></div>
        <div class="crd">${b.status === 'paid' ? '<span class="tag ok">سُدّد</span>' : `<b>${money(b.credit_price - b.paid, b.currency)}</b><small>${late ? 'حلّ موعده' : `يُستحق ${longDate(b.due_at)}`}</small>`}</div></li>`; }).join('')}</ul>` : '<p class="muted">لا مشتريات بالأجل بعد.</p>'}
      ${c.pays.length ? `<h3 class="fh3">آخر التسديدات</h3><ul class="rw-list">${c.pays.map((p) => `<li><span>${CR_SRC[p.source]}<small class="muted" style="display:block">${esc(p.label)}</small></span><span class="small muted">${dt(p.created_at)}</span><b class="num up">${money(p.amount)}</b></li>`).join('')}</ul>` : ''}</section>${rules}</div>`;
};
async function creditAdmin() {
  const r = await api('GET', '/api/credit'), S2 = r.settings, admin = can('admin', 'ops'), money$ = can('admin', 'accountant');
  const lineRow = (l) => `<tr class="${l.overdue ? 'late' : ''}"><td><b>${esc(l.name)}</b><small class="muted" style="display:block" dir="ltr">${esc(l.phone || '')}</small></td><td>${money(l.limit)}</td><td>${money(l.owed)}</td><td>${money(l.available)}</td>
      <td>${l.status === 'frozen' ? `<span class="tag warn">${l.frozen_reason === 'overdue' ? 'متأخر' : 'موقوف'}</span>` : '<span class="tag ok">فعّال</span>'}</td><td>${esc(l.guarantor || '—')}</td><td class="small">مقترح ${moneyShort(l.suggested)}</td>
      <td>${admin ? `<form class="row ffm" data-form="crLine" data-id="${l.user_id}" style="margin:0"><input name="limit" type="number" min="0" step="10" value="${l.limit / 100}" style="width:90px" aria-label="السقف"><input name="gn" value="${esc(l.guarantor || '')}" placeholder="الكفيل" style="width:110px"><input name="gp" value="${esc(l.guarantor_phone || '')}" placeholder="جواله" dir="ltr" style="width:110px"><select name="status" style="width:auto"><option value="active">فعّال</option><option value="frozen" ${l.status === 'frozen' && l.frozen_reason === 'manual' ? 'selected' : ''}>أوقف</option></select><button class="btn sm">احفظ</button></form>` : ''}
        ${money$ && l.owed ? `<form class="row ffm" data-form="crPay" data-id="${l.user_id}" style="margin:6px 0 0"><input name="amount" type="number" step="0.01" min="0.01" max="${l.owed / 100}" value="${l.owed / 100}" style="width:90px" aria-label="المبلغ"><select name="source" style="width:auto"><option value="cash">نقدًا</option><option value="guarantor">من الكفيل</option></select><button class="btn sm ghost">سجّل السداد</button></form>` : ''}</td></tr>`;
  return `<div class="head"><div><h1>الشراء بالأجل</h1><p class="lead">سقوف المربين، وما عليهم، والمتأخر. يموّله المركز، ويُسدَّد من ثمن البيع في المنصة أو نقدًا.</p></div></div>
    <div class="sum"><div><span>على المربين الآن</span><strong>${money(r.owed_total)}</strong></div><div><span>حسابات بأجل متأخر</span><strong class="num">${r.overdue_total}</strong></div><div><span>ربح فرق الأجل</span><strong>${money(r.profit.earned)}</strong><small class="muted">محصّل، ومتوقع ${moneyShort(r.profit.expected)} من الديون القائمة</small></div></div>
    <section class="card"><h2>السقوف</h2>${r.lines.length ? `<div class="scroll"><table class="crt"><tr><th>المربي</th><th>السقف</th><th>عليه</th><th>المتاح</th><th>الحالة</th><th>الكفيل</th><th>من سجله</th><th></th></tr>${r.lines.map(lineRow).join('')}</table></div>` : '<p class="muted">لا سقوف بعد.</p>'}</section>
    ${admin && r.candidates.length ? `<section class="card"><h2>مربّون بلا سقف</h2><p class="small muted" style="margin:0 0 8px">المقترح ثلث ما باعه في المنصة في آخر ستة أشهر، و50 $ لكل أجل سدّده في موعده. السقف فوق ${moneyShort(S2.guarantor_over)} يلزمه كفيل.</p>
      <div class="scroll"><table><tr><th>الاسم</th><th>النوع</th><th>المقترح</th><th></th></tr>${r.candidates.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.account_type === 'breeder' ? 'مربٍّ' : 'تاجر مواشٍ')}</td><td>${money(c.suggested)}</td><td><form class="row ffm" data-form="crLine" data-id="${c.id}" style="margin:0"><input name="limit" type="number" min="0" step="10" value="${c.suggested / 100}" style="width:90px" aria-label="السقف"><input name="gn" placeholder="الكفيل" style="width:110px"><input name="gp" placeholder="جواله" dir="ltr" style="width:110px"><input type="hidden" name="status" value="active"><button class="btn sm">افتح السقف</button></form></td></tr>`).join('')}</table></div></section>` : ''}
    ${can('admin') ? `<details class="card admlink"><summary>إعدادات الأجل</summary><form class="ffm" data-form="crSet">${Object.entries(S2.markups).map(([k, v]) => `<label>فرق الأجل: ${CR_CATS[k]} %<input name="m_${k}" type="number" step="0.5" min="0" max="20" value="${v / 100}"></label>`).join('')}<label>مدة الأجل بالأيام<input name="t" type="number" min="15" max="365" value="${S2.term_days}"></label><button class="btn sm">احفظ</button></form><p class="small muted">يُطبَّق على المشتريات الجديدة فقط. ما بيع بالأجل يبقى بثمنه وأجله.</p></details>` : ''}`;
}

V.feed = async () => {
  const seller = ['feed_trader', 'grain_trader'].includes(S.me?.account_type);
  const sees = can('admin', 'accountant', 'ops') || seller;
  const [centers, orders, comm, cfg, cred] = await Promise.all([api('GET', '/api/feed/centers'), S.me ? api('GET', '/api/feed/orders') : [], sees ? api('GET', '/api/feed/commissions') : null, api('GET', '/api/feed/settings'), S.me && !isStaff() ? api('GET', '/api/credit/me').catch(() => null) : null]);
  const pctOf = (bps) => `<span class="num">${nf.format(bps / 100)}%</span>`, money$ = can('admin', 'accountant');
  const commBox = !comm ? '' : `<section class="sec"><div class="head"><h2>مبيعات التجار ومستحقاتهم</h2><span class="muted small">المشتري يدفع في مركز التجميع، فتخصم المنصة نسبتها ورسوم التخزين وتصرف الباقي للتاجر</span></div>
    <div class="card scroll"><table><tr><th>التاجر</th><th>النسبة</th><th>مبيعات مستلمة</th><th>نسبة المنصة</th><th>رسوم تخزين غير مسوّاة</th><th>المستحق للتاجر</th><th>كشوف الصرف</th>${money$ ? '<th></th>' : ''}</tr>
    ${comm.centers.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="small muted">${esc(x.owner_name)}</div></td><td>${money$ ? `<form data-form="commRate" data-id="${x.center_id}" class="row"><input name="pct" type="number" step="0.01" min="0" max="30" value="${x.commission_bps / 100}" style="width:80px" aria-label="نسبة المنصة من ${esc(x.name)}"><button class="btn sm ghost">حدّث</button></form>` : pctOf(x.commission_bps)}</td>
      <td>${money(x.sales)}</td><td>${money(x.commission)}</td><td>${money(x.storage)}</td><td>${x.due < 0 ? `<span class="tag bad">على التاجر ${money(-x.due)}</span>` : `<b>${money(x.due)}</b>`}</td>
      <td>${x.payouts.map((p) => `<a href="#/print/payout/${p.id}">كشف ${p.id}</a>`).join('، ') || '<span class="muted small">لا كشوف بعد</span>'}</td>
      ${money$ ? `<td>${x.due > 0 ? `<button class="btn sm" data-act="commSettle" data-id="${x.center_id}">اصرف وأصدر كشفًا</button>` : x.due < 0 ? '<span class="small muted">الرسوم تتجاوز المبيعات</span>' : '<span class="tag ok">لا مستحقات</span>'}</td>` : ''}</tr>`).join('') || `<tr><td colspan="8" class="empty">${seller ? 'افتح مخزونك لتبدأ البيع.' : 'لا تجار مستقلين بعد.'}</td></tr>`}</table></div>
    ${money$ ? `<form data-form="feedSettings" class="card f"><label>نسبة المنصة للتجار الجدد (%)<input name="pct" type="number" step="0.01" min="0" max="30" value="${comm.default_bps / 100}" required></label>
      <label>مهلة استلام الحجز (ساعة)<input name="hold" type="number" min="1" max="720" step="1" value="${comm.hold_hours}" required></label>
      <label>رسم تخزين الكيس في اليوم<input name="fee_bag" type="number" min="0" step="0.01" value="${comm.storage_fee_bag / 100}" required></label>
      <label>رسم تخزين الطن في اليوم<input name="fee_ton" type="number" min="0" step="0.01" value="${comm.storage_fee_ton / 100}" required></label>
      <div class="full row"><button class="btn sm">احفظ الإعدادات</button><span class="small muted">صفر يعني بلا رسوم تخزين. التغيير يسري على ما يأتي بعده، ولا رسوم على بضاعة المنصة.</span></div></form>`
    : `<p class="small muted">نسبة المنصة للتجار الجدد ${pctOf(comm.default_bps)}. رسم التخزين اليومي: ${money(comm.storage_fee_bag)} للكيس و${money(comm.storage_fee_ton)} للطن.</p>`}</section>`;
  const staffStock = can('admin', 'ops', 'warehouse');
  const owns = (ownerId) => staffStock || (!!S.me && ownerId === S.me.id);
  const fc = S.feedCat, show = (x) => fc === 'all' || x.category === fc;
  const center = (c) => { const rows = c.stock.filter(show); if (!rows.length && fc !== 'all' && !owns(c.owner_id)) return ''; return `<div class="card"><div class="row between"><span class="row">${mark(c.stock.every((x) => x.category === 'grain') && c.stock.length ? 'grain' : 'feed')}<span><h3>${esc(c.name)}</h3><span class="muted small">${c.owner_name ? `مخزون التاجر ${esc(c.owner_name)}، يُستلم من مركز التجميع` : `${esc(c.location)}، مخزون البيزار`}</span></span></span><span class="tag info">${esc(c.hours || '')}</span></div>
    <div class="scroll" style="margin-top:10px"><table><tr><th>الصنف</th><th>القسم</th><th>الوحدة</th><th>السعر</th><th>المتاح</th><th>احجز للاستلام من مركز التجميع</th></tr>
    ${rows.map((x) => `<tr><td><b>${esc(x.product)}</b></td><td><span class="tag ${{ grain: 'ok', feed: 'warn', fertilizer: 'info', seed: 'ok' }[x.category] || ''}">${{ grain: 'حبوب', feed: 'علف', fertilizer: 'سماد', seed: 'بذار' }[x.category] || ''}</span></td><td>${packOf(x)}</td><td><b>${money(x.price, x.currency)}</b> <span class="small muted">لل${unitOf(x)}</span></td>
      <td>${x.bags > 0 ? `<span class="num">${nf.format(x.bags)}</span> ${unitOf(x)}${x.bags <= 10 ? ' <span class="tag warn">كمية قليلة</span>' : ''}` : '<span class="tag done">نفد</span>'}${owns(c.owner_id) && x.reserved ? `<div class="small muted">محجوز <span class="num">${x.reserved}</span></div>` : ''}</td>
      <td>${x.bags > 0 ? (S.me ? `<form data-form="feedReserve" data-id="${x.id}" data-price="${x.price}" data-cur="${esc(x.currency)}" data-mk="${cred?.markups?.[x.category] ?? cred?.markup_bps ?? 0}" class="row"><input name="bags" type="number" min="1" max="${x.bags}" step="1" value="1" required style="width:84px" aria-label="الكمية من ${esc(x.product)}">${cred?.has_line && c.owner_id == null ? `<select name="pay" style="width:auto" aria-label="الدفع"><option value="cash">نقدًا عند الاستلام</option><option value="credit" ${cred.available > 0 ? '' : 'disabled'}>بالأجل حتى البيع</option></select>` : ''}<button class="btn sm">احجز</button><span class="small muted" data-feed-total>${money(x.price, x.currency)}</span></form>` : '<span class="small muted">سجّل الدخول لتحجز</span>') : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">لا أصناف هنا بعد</td></tr>'}</table></div>
    ${owns(c.owner_id) ? `<details style="margin-top:10px"><summary class="small">${staffStock ? 'استلام كمية واردة أو تعديل السعر' : 'أضف صنفًا أو عدّل سعرك'}</summary><form data-form="feedStock" data-id="${c.id}" class="row" style="margin-top:8px"><input name="product" placeholder="الصنف" style="width:160px" maxlength="80" required>
      <select name="category" style="width:auto" aria-label="القسم"><option value="feed">علف</option><option value="grain">حبوب</option><option value="fertilizer">سماد</option><option value="seed">بذار</option></select><select name="unit" style="width:auto" aria-label="الوحدة"><option value="bag">بالكيس</option><option value="ton">بالطن</option></select>
      <input name="bag_kg" type="number" min="1" placeholder="وزن الكيس كغ" style="width:120px"><input name="price" type="number" step="0.01" min="0.01" placeholder="سعر الوحدة" style="width:110px" required>${staffStock ? '<input name="add_bags" type="number" min="0" step="1" placeholder="كمية واردة" style="width:110px" required>' : ''}<button class="btn sm ghost">سجّل</button></form>${staffStock ? '' : '<p class="small muted" style="margin:6px 0 0">سلّم بضاعتك إلى مركز التجميع، وموظف المستودع يعدّها أو يزنها ويضيفها إلى المتاح.</p>'}${staffStock && c.owner_id && c.stock.length ? `<form data-form="feedReturn" class="row" style="margin-top:8px"><select name="stock" style="width:auto" aria-label="الصنف المعاد">${c.stock.map((x) => `<option value="${x.id}">${esc(x.product)}، المتاح ${x.bags}</option>`).join('')}</select><input name="qty" type="number" min="1" step="1" placeholder="الكمية" style="width:100px" required><input name="note" placeholder="ملاحظة" style="width:150px" maxlength="80"><button class="btn sm danger">أعِد غير المباع إلى التاجر</button></form>` : ''}</details>` : ''}</div>`; };
  const mine = (o) => `<tr><td class="num">${o.id}</td><td><b>${esc(o.product)}</b>، ${packOf(o)}<div class="small muted">${esc(o.center)}، الاستلام من مركز التجميع${isStaff() || o.at_my_center ? `، الحاجز ${esc(o.buyer)}` : ''}</div></td>
    <td><span class="num">${o.bags}</span> ${unitOf(o)}</td><td><b>${money(o.total, o.currency)}</b><div class="small muted">يُدفع في مركز التجميع عند الاستلام</div></td><td>${tag(FEED_ST[o.status])}${o.status === 'reserved' && o.expires_at ? `<div class="small muted">يُستلم خلال ${countdown(o.expires_at)}</div>` : ''}</td>
    <td class="row">${o.status === 'picked_up' ? `<a class="btn sm ghost" href="#/print/order/${o.id}">الإيصال</a>` : ''}${o.status === 'reserved' && staffStock ? `<button class="btn sm" data-act="feedPicked" data-id="${o.id}">سُلِّم ودُفع</button>` : ''}${o.status === 'reserved' && (o.user_id === S.me.id || can('admin', 'ops') || o.at_my_center) ? `<button class="btn sm danger" data-act="feedCancel" data-id="${o.id}">ألغِ الحجز</button>` : ''}</td></tr>`;
  return `<div class="head"><div><h1>مراكز العلف والحبوب</h1><p class="lead">أصناف البيزار وتجار العلف والحبوب المستقلين وأسعارها، بالكيس أو بالطن. احجز كميتك، واستلمها وادفع في مركز التجميع خلال <span class="num">${cfg.hold_hours}</span> ساعة من الحجز.</p></div><div class="row" style="gap:8px"><a class="btn" href="#/feed/mix">احسب خلطة قطيعك</a><a class="btn ghost" href="#/supply">طلب توريد كبير</a></div></div>
    <div class="row">${[['all', 'الكل'], ['feed', 'الأعلاف'], ['grain', 'الحبوب'], ['fertilizer', 'السماد'], ['seed', 'البذار']].map(([k, t]) => `<button type="button" class="chip ${fc === k ? 'on' : ''}" data-act="feedCat" data-id="${k}">${t}</button>`).join('')}</div>
    <div class="grid">${centers.map(center).join('') || '<div class="card empty">لا أصناف في هذا القسم بعد.</div>'}</div>
    ${can('admin', 'ops') || seller ? `<details class="card"><summary><b>${seller ? 'افتح مخزونك في مركز التجميع' : 'أضف مركز بيع جديدًا'}</b></summary><form class="f" data-form="feedCenter" style="margin-top:12px"><label>اسم المركز<input name="name" maxlength="80" required></label><label>الموقع<input name="location" maxlength="120" required></label><label>أوقات العمل<input name="hours" maxlength="80"></label><div class="full"><button class="btn">أضف المركز</button></div></form></details>` : ''}
    ${commBox}
    ${S.me ? `<section class="sec"><h2>${isStaff() ? 'حجوزات العلف' : seller ? 'حجوزاتي وحجوزات مخزوني' : 'حجوزاتي'}</h2>${orders.length ? `<div class="card scroll"><table><tr><th>رقم</th><th>الصنف والمركز</th><th>الكمية</th><th>الإجمالي</th><th>الحالة</th><th></th></tr>${orders.map(mine).join('')}</table></div>` : '<div class="card empty">لا حجوزات بعد. اختر صنفًا واحجز كميتك.</div>'}</section>` : ''}
    <p class="small muted">الأسعار والمخزون بيانات تجريبية. التوصيل إلى المزرعة والطلبيات الجماعية بشرط الاكتمال في المرحلة التالية.</p>`;
};

const STORY = [
  ['طلب التاجر', 'يحدد التاجر ٢٠ طن شعير، وموعد التسليم ومواصفات الكمية المقبولة.', '٢٠ طنًا مطلوبة'],
  ['أكمل الشحنة', 'يخصص مسؤول العمليات ٦ أطنان من المخزون ويؤكد ١٤ طنًا من موردين.', '٢٠ طنًا مؤكدة'],
  ['الوزن والفحص', 'يقبل المستودع ١٣٫٨ طنًا من دفعات الموردين. مع المخزون تصبح الكمية المقبولة ١٩٫٨ طن.', '٢٠٠ كغ تحتاج استكمالًا'],
  ['التحميل والتسليم', 'بعد استكمال ٢٠٠ كغ وقبولها، يعتمد الموظف إذن التحميل. يسجل السائق ما استلمه التاجر.', '٢٠ طنًا جاهزة للشحن'],
  ['الفاتورة والتسوية', 'تُطابق الكمية المسلّمة مع الفاتورة، ويُحتفظ بإيصال ومستحق مستقل لكل مورد.', 'تسوية لكل مورد'],
];
V.scenario = async () => {
  const i = S.step, step = STORY[i];
  return `<h1>سيناريو التطبيق</h1><p class="muted">نتابع شحنة شعير من طلب الشراء حتى تسوية مستحقات المزارعين.</p>
  <div class="row">${STORY.map(([n], k) => `<button type="button" class="chip ${k === i ? 'on' : ''}" data-act="step" data-id="${k}">${k + 1} · ${n}</button>`).join('')}</div>
  <article class="story"><span class="eyebrow">الخطوة ${i + 1} من ${STORY.length}</span><h2>${step[0]}</h2><p>${step[1]}</p><strong>${step[2]}</strong></article>
  <div class="row">${i > 0 ? `<button type="button" class="btn ghost" data-act="step" data-id="${i - 1}">الخطوة السابقة</button>` : ''}${i < STORY.length - 1 ? `<button type="button" class="btn" data-act="step" data-id="${i + 1}">الخطوة التالية</button>` : `<a class="btn" href="#/ops">افتح «أكمل الشحنة»</a>`}</div>
  <h2>المسارات الأخرى</h2><div class="grid g3">${[['feed', 'حجز حصة ← اكتمال الحد الأدنى ← تأكيد المورد ← توزيع الحصص'], ['sheep', 'طلب شراء ← مطابقة القطيع ← المعاينة ← التسليم'], ['meat', 'طلب الجزار ← التنسيق مع المسلخ ← الوزن ← التسليم']].map(([c, flow]) => `<div class="card">${mark(c)}<h3 style="margin-top:6px">${CAT[c]}</h3><p class="muted small">${flow}</p><a href="#/supply">سجّل طلبًا</a></div>`).join('')}</div>`;
};

V.admin = async () => {
  if (!isStaff()) return '<div class="card empty">هذه الصفحة للموظفين</div>';
  if (phone.matches) return '<div><h1>الإدارة والتسويات</h1><p class="lead">هذه الصفحة تُدار من الكمبيوتر.</p></div><div class="card empty">افتح البيزار من متصفح الكمبيوتر لإدارة كل الأقسام. من الهاتف يبقى لك «أكمل الشحنة» لتسجيل الوزن والاستلام والتسليم.</div>';
  const tab = S.admTab || 'overview', money$ = can('admin', 'accountant'), manage = can('admin', 'ops');
  const [d, st, ob] = await Promise.all([api('GET', '/api/admin/overview'), api('GET', '/api/admin/stats'), api('GET', '/api/admin/outbox')]);
  const TABS = [['overview', 'نظرة عامة'], ['listings', `العروض والمواشي${st.listings_pending ? ` (${st.listings_pending})` : ''}`], ['bidders', 'المزايدون'], ['orders', 'الأوامر والتسويات'], ['centers', 'المراكز والتجار'], ['opps', 'الحصص'], ['transport', 'النقل'], ['branches', 'الفروع والموظفون'], ['users', 'المستخدمون'], ...(can('admin', 'ops') ? [['bulletin', 'نشرة الأسعار'], ['bookings', 'احجز بيعك والمقيّمون']] : []), ['settings', 'الإعدادات'], ['audit', 'سجل التدقيق']];
  const ord = (k) => st.orders.find((o) => o.status === k) || { n: 0, total: 0 };
  const usd = (ws) => ws.find((w) => w.currency === 'USD')?.balance ?? 0;
  const kpi = (label, value, sub, go) => `<button type="button" class="card kpi" data-act="admTab" data-id="${go}"><span class="muted small">${label}</span><b class="big">${value}</b><span class="small muted">${sub}</span></button>`;
  let body = '';
  if (tab === 'overview') {
    body = `<div class="sum"><div><span>إيرادات المنصة</span><strong>${money(usd(d.revenue))}</strong></div><div><span>حساب أمانات الفرص</span><strong>${money(usd(d.escrow))}</strong></div><div><span>مستحق للتجار، لم يُصرف</span><strong>${money(st.trader_due)}</strong></div></div>
    <div class="grid g3">
      ${kpi('عروض تنتظر الاعتماد', `<span class="num">${st.listings_pending}</span>`, `<span class="num">${st.listings_open}</span> عرضًا مفتوحًا، منها <span class="num">${nf.format(st.livestock_heads)}</span> رأس مواشٍ`, 'listings')}
      ${kpi('أوامر تنتظر الوزن أو السداد', `<span class="num">${ord('awaiting_weight').n + ord('awaiting_payment').n}</span>`, `<span class="num">${ord('paid').n}</span> مسدَّدة تنتظر التسليم`, 'orders')}
      ${kpi('حجوزات المراكز غير المستلمة', `<span class="num">${st.feed_reserved}</span>`, `مبيعات مستلمة ${money(st.feed_sales)}`, 'centers')}
      ${kpi('فرص الحصص الجارية', `<span class="num">${st.opps_open}</span>`, 'تمويل، شراء، رعاية، بيع، توزيع', 'opps')}
      ${kpi('المستخدمون', `<span class="num">${st.users}</span>`, `<span class="num">${st.staff}</span> موظفين`, 'users')}
      ${kpi('نسبة المنصة من السوق', money(st.market_commission), 'من أوامر مسدَّدة', 'settings')}
    </div>
    <div class="card"><h2 style="margin-bottom:8px">المستخدمون حسب نوع الحساب</h2><div class="row">${st.users_by_type.map((t) => `<span class="tag info">${TYPES[t.account_type]?.[0] || 'بلا نوع'} <b class="num">${t.n}</b></span>`).join('')}</div></div>
    <div class="card"><h2 style="margin-bottom:6px">الرسائل النصية الصادرة</h2><p style="margin:0"><b class="num">${ob.queued}</b> رسالة تنتظر مزوّد الرسائل، و<b class="num">${ob.sent}</b> أُرسلت. <span class="small muted">مزوّد الرسائل غير مربوط بعد، فالرسائل تُحفظ ولا تخرج.</span></p></div>
    <p class="small muted">الشحنات والميزان في <a href="#/ops">«أكمل الشحنة»</a>، وأوامر الإنتاج في <a href="#/make">«التصنيع والتعبئة»</a>.</p>`;
  } else if (tab === 'listings') {
    const rows = await api('GET', '/api/admin/listings'), f = S.admList || 'pending';
    const list = rows.filter((a) => f === 'all' || (f === 'live' ? isLive(a) : a.status === f));
    body = `<div class="row">${[['pending', 'تنتظر الاعتماد'], ['open', 'مفتوحة'], ['live', 'المواشي'], ['all', 'الكل']].map(([k, t]) => `<button type="button" class="chip ${f === k ? 'on' : ''}" data-act="admList" data-id="${k}">${t}</button>`).join('')}<a class="btn sm ghost" href="#/auctions/new">اعرض باسم المنصة</a></div>
    <div class="card scroll"><table><tr><th>رقم</th><th>العرض</th><th>البائع</th><th>الكمية</th><th>السعر</th><th>الحالة</th><th></th></tr>
    ${list.map((a) => `<tr><td class="num">${a.id}</td><td><a href="#/auctions/${a.id}"><b>${esc(a.title)}</b></a><div class="small muted">${CAT[a.category] || esc(a.category)}، ${a.mode === 'fixed' ? 'بيع مباشر' : 'مزاد'}${a.species ? `<br>${liveLine(a)}` : ''}</div></td><td>${esc(a.seller_name)}</td>
      <td>${qty(a.quantity_milli, a.unit)}${a.mode === 'fixed' && a.status !== 'pending' ? `<div class="small muted">المتاح ${qty(a.remaining_milli, a.unit)}</div>` : ''}</td><td>${money(a.top_amount ?? a.start_price, a.currency)} <span class="small muted">${basisOf(a)}</span></td><td>${tag(A_ST[a.status])}</td>
      <td>${a.docs_missing?.length ? `<div class="small warn-t">ينقص: ${a.docs_missing.map((k) => DOCK[k]).join(' و')}</div>` : ''}${a.status === 'pending' && manage ? `<div class="row"><button class="btn sm" data-act="approve" data-id="${a.id}" ${a.docs_missing?.length ? 'disabled title="ارفع الوثائق المطلوبة أولًا"' : ''}>اعتمد وانشر</button><button class="btn sm danger" data-act="rejectListing" data-id="${a.id}">ارفض</button></div>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا عروض في هذا القسم.</td></tr>'}</table></div>`;
  } else if (tab === 'orders') {
    const [orders, feed, disputes] = await Promise.all([api('GET', '/api/orders'), api('GET', '/api/feed/orders'), can('admin', 'ops') ? api('GET', '/api/disputes') : []]);
    body = `${disputesCard(disputes)}<h2>أوامر السوق والمزادات والمواشي</h2>${ordersTable(orders)}
    <h2>حجوزات مراكز التجميع</h2><div class="card scroll"><table><tr><th>رقم</th><th>الصنف والمركز</th><th>المشتري</th><th>الكمية</th><th>الإجمالي</th><th>الحالة</th><th></th></tr>
    ${feed.map((o) => `<tr><td class="num">F-${o.id}</td><td><b>${esc(o.product)}</b><div class="small muted">${esc(o.center)}</div></td><td>${esc(o.buyer || '—')}</td><td><span class="num">${o.bags}</span> ${unitOf(o)}</td><td>${money(o.total, o.currency)}</td><td>${tag(FEED_ST[o.status])}</td>
      <td>${o.status === 'picked_up' ? `<a class="btn sm ghost" href="#/print/order/${o.id}">الإيصال</a>` : ''}${o.status === 'reserved' && can('admin', 'ops', 'warehouse') ? `<button class="btn sm" data-act="feedPicked" data-id="${o.id}">سُلِّم ودُفع</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا حجوزات.</td></tr>'}</table></div>`;
  } else if (tab === 'centers') {
    const [centers, comm] = await Promise.all([api('GET', '/api/feed/centers'), api('GET', '/api/feed/commissions')]);
    body = `<div class="card scroll"><h2>مستحقات التجار</h2><table><tr><th>التاجر</th><th>النسبة</th><th>مبيعات مستلمة</th><th>نسبة المنصة</th><th>رسوم تخزين</th><th>المستحق</th><th>كشوف الصرف</th><th></th></tr>
    ${comm.centers.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="small muted">${esc(x.owner_name)}</div></td><td>${money$ ? `<form data-form="commRate" data-id="${x.center_id}" class="row"><input name="pct" type="number" step="0.01" min="0" max="30" value="${x.commission_bps / 100}" style="width:80px" aria-label="نسبة المنصة من ${esc(x.name)}"><button class="btn sm ghost">حدّث</button></form>` : `<span class="num">${x.commission_bps / 100}%</span>`}</td>
      <td>${money(x.sales)}</td><td>${money(x.commission)}</td><td>${money(x.storage)}</td><td>${x.due < 0 ? `<span class="tag bad">على التاجر ${money(-x.due)}</span>` : `<b>${money(x.due)}</b>`}</td>
      <td>${x.payouts.map((p) => `<a href="#/print/payout/${p.id}">كشف ${p.id}</a>`).join('، ') || '<span class="muted small">لا كشوف</span>'}</td><td>${money$ && x.due > 0 ? `<button class="btn sm" data-act="commSettle" data-id="${x.center_id}">اصرف وأصدر كشفًا</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">لا تجار مستقلين بعد.</td></tr>'}</table></div>
    <div class="card scroll"><h2>ساعات مراكز التجميع</h2><table><tr><th>المركز</th><th>الساعات الآن</th><th>التحكم</th></tr>
    ${centers.filter((c) => !c.owner_id).map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.hours)}</td><td>${manage ? `<form data-form="centerHours" data-id="${c.id}" class="row"><label class="row" style="margin:0;gap:6px"><input type="checkbox" name="all24" ${c.open_24h ? 'checked' : ''} style="width:20px;height:20px"> 24 ساعة</label>
      <label class="row" style="margin:0;gap:6px">من <input type="time" name="from" value="${c.open_from || '07:00'}" style="width:auto"></label><label class="row" style="margin:0;gap:6px">إلى <input type="time" name="to" value="${c.open_to || '17:00'}" style="width:auto"></label><button class="btn sm ghost">احفظ</button></form>` : ''}</td></tr>`).join('')}</table>
    <p class="small muted">التطبيق نفسه يعمل 24 ساعة دائمًا. هذه ساعات الاستلام والتسليم في المركز. عند إلغاء «24 ساعة» تُعتمد ساعتا الفتح والإغلاق.</p></div>
    <div class="card scroll"><h2>المراكز والمخزون</h2><table><tr><th>المركز</th><th>المالك</th><th>الأصناف</th><th>المتاح</th><th>المحجوز</th></tr>
    ${centers.map((c) => `<tr><td><b>${esc(c.name)}</b><div class="small muted">${esc(c.location || '')}</div></td><td>${c.owner_id ? esc(c.owner_name || 'تاجر مستقل') : 'البيزار'}</td><td class="num">${c.stock.length}</td><td>${c.stock.filter((x) => x.bags > 0).map((x) => `${esc(x.product)} <span class="num">${x.bags}</span> ${unitOf(x)}`).join('، ') || '<span class="muted">نفد</span>'}</td><td class="num">${c.stock.reduce((t, x) => t + (x.reserved || 0), 0)}</td></tr>`).join('')}</table></div>
    <p class="small muted">استلام الوارد، تعديل الأسعار، وإعادة غير المباع من <a href="#/feed">صفحة مراكز العلف والحبوب</a>.</p>`;
  } else if (tab === 'opps') {
    const oppRow = (o) => {
      const acts = [];
      if (o.status === 'draft' && can('admin', 'ops')) acts.push(`<button class="btn sm" data-act="publish" data-id="${o.id}">اعتمد وانشر</button>`);
      if (['draft', 'open'].includes(o.status) && can('admin', 'ops')) acts.push(`<button class="btn sm danger" data-act="cancelOpp" data-id="${o.id}">ألغِ وأعد المبالغ</button>`);
      if (o.status === 'funded' && can('admin', 'ops', 'warehouse')) acts.push(`<form data-form="purchase" data-id="${o.id}" class="row"><input name="gross" type="number" placeholder="إجمالي كغ" style="width:105px"><input name="tare" type="number" placeholder="فارغ كغ" style="width:95px"><input name="inspection" placeholder="نتيجة الفحص/المعاينة" style="width:190px"><button class="btn sm">سجّل شراء الأصل</button></form>`);
      if (o.status === 'asset_purchased' && can('admin', 'ops')) acts.push(`<button class="btn sm" data-act="hold" data-id="${o.id}">إلى التخزين/الرعاية</button>`);
      if (o.status === 'holding' && can('admin', 'ops')) acts.push(`<form data-form="listOpp" data-id="${o.id}" class="row"><select name="price_basis" style="width:auto">${Object.entries(BASIS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><input name="start_price" type="number" step="0.01" placeholder="سعر البداية" style="width:110px" required><input name="min_increment" type="number" step="0.01" placeholder="الزيادة" style="width:90px" required><input name="reserve_price" type="number" step="0.01" placeholder="حد أدنى" style="width:95px"><select name="hours" style="width:auto"><option value="2">ساعتان</option><option value="6">٦ س</option><option value="24">٢٤ س</option></select><button class="btn sm">اطرح بالمزاد</button></form>`);
      if (['asset_purchased', 'holding', 'listed', 'sold'].includes(o.status) && can('admin', 'accountant')) acts.push(`<form data-form="expense" data-id="${o.id}" class="row"><input name="label" placeholder="بيان المصروف" style="width:170px" required><input name="amount" type="number" step="0.01" placeholder="المبلغ" style="width:95px" required><button class="btn sm ghost">سجّل مصروفًا</button></form>`);
      if (o.status === 'sold' && can('admin', 'accountant')) acts.push(`<button class="btn sm gold" data-act="distribute" data-id="${o.id}">وزّع صافي الحصيلة</button>`);
      const holders = d.holders.filter((h) => h.opportunity_id === o.id);
      return `<tr><td class="num">${o.id}</td><td><a href="#/opps/${o.id}">${esc(o.title)}</a><div class="small muted">${esc(o.asset.code)} · نقد الفرصة ${money(o.cash, o.currency)}</div>
        ${holders.length ? `<details><summary class="small">سجل الملكية (${holders.length})</summary>${holders.map((h) => `<div class="small">${esc(h.name)} — <span class="num">${h.shares}</span> حصة</div>`).join('')}</details>` : ''}</td>
        <td>${tag(O_ST[o.status])}<div class="small num">${o.confirmed_shares}/${o.shares_total}</div></td><td><div class="grid" style="gap:6px">${acts.join('') || '<span class="muted small">—</span>'}</div></td></tr>`;
    };
    body = `<div class="card scroll"><h2>الفرص ودفعات الأصول</h2><table><tr><th>رقم</th><th>الفرصة</th><th>الحالة</th><th>الإجراء التالي</th></tr>${d.opportunities.map(oppRow).join('')}</table></div>
  ${can('admin', 'ops') ? `<details class="card"><summary><b>أنشئ فرصة جديدة</b></summary><form class="f" data-form="oppNew" style="margin-top:12px">
    <label class="full">عنوان الفرصة<input name="title" required></label><label>رقم الأصل (فريد)<input name="asset_code" required placeholder="SH-2612-01"></label>
    <label>النوع<select name="kind"><option value="grain">حبوب</option><option value="feed">أعلاف</option><option value="sheep">أغنام</option><option value="oil">زيت زيتون</option></select></label>
    <label>الكمية<input name="quantity" type="number" step="0.001" required></label><label>الوحدة<input name="unit" required placeholder="طن / رأس"></label>
    <label>الموقع<input name="location" required></label><label>تكلفة شراء الأصل<input name="asset_cost" type="number" step="0.01" required></label>
    <label>المصاريف المقدرة<input name="est_expenses" type="number" step="0.01" required></label><label>عدد الحصص<input name="shares_total" type="number" min="1" required></label>
    <label>سعر البيع المتوقع (تقدير)<input name="est_sale" type="number" step="0.01"></label><label>رسوم المنصة %<input name="fee_pct" type="number" step="0.01" value="2" required></label>
    <label>مدة التمويل (أيام)<input name="days" type="number" min="1" value="5" required></label><label>من يدير الأصل<input name="manager" required></label>
    <label class="full">الوصف<textarea name="description" rows="2"></textarea></label>
    <p class="full small muted">سعر الحصة يُحسب: (تكلفة الأصل + المصاريف المقدرة) ÷ عدد الحصص، ويجب أن يكون بلا كسور دون القرش.</p>
    <div class="full"><button class="btn">احفظ كمسودة</button></div></form></details>` : ''}`;
  } else if (tab === 'transport') {
    const [tr, centers] = await Promise.all([api('GET', '/api/transport'), api('GET', '/api/feed/centers')]), dcs = centers.filter((c) => !c.owner_id);
    const csel = (cur) => `<select name="center_id" style="width:auto" aria-label="مركز التجميع">${dcs.map((c) => `<option value="${c.id}" ${cur === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
    const num = (n, v, w = 80, step = '0.01') => `<input name="${n}" type="number" min="0" step="${step}" value="${v}" style="width:${w}px" aria-label="${n}" required>`;
    body = `<div class="card"><h2 style="margin-bottom:6px">أساس أجرة النقل</h2><p class="small muted" style="margin:0 0 10px">البيزار تنقل من قرية البائع إلى المركز، ومن المركز إلى قرية المشتري. البائع تُخصم نقلته من ثمنه، والمشتري يدفع التوصيل مع الثمن. جرّب الأسس الثلاثة ثم ثبّت ما يناسب السوق.</p>
      ${money$ ? `<form data-form="trSettings" class="row"><select name="mode" style="width:auto" aria-label="أساس الأجرة">${tr.modes.map((m) => `<option value="${m}" ${tr.mode === m ? 'selected' : ''}>${TR_MODE[m]}</option>`).join('')}</select>
        <label class="row" style="margin:0;gap:6px">أجرة الكيلومتر ${num('rate_km', tr.rate_km / 100, 90)}</label><button class="btn sm">احفظ</button><span class="small muted">التغيير يسري على الأوامر الجديدة. ما ثُبّت على أمر سابق لا يتغيّر.</span></form>`
      : `<p style="margin:0">الأساس الحالي: <b>${TR_MODE[tr.mode]}</b>. التعديل للمدير والمحاسب.</p>`}</div>
    <div class="card scroll"><h2>القرى وتعرفتها</h2><table><tr><th>القرية</th><th>المركز</th><th>للرأس</th><th>للكيس</th><th>للطن</th><th>المسافة كم</th><th>للنقلة</th><th>مفعّلة</th><th></th></tr>
    ${tr.villages.map((v) => (money$ ? `<tr><td colspan="9" style="padding:6px 0"><form data-form="village" data-id="${v.id}" class="row" style="flex-wrap:nowrap"><input name="name" value="${esc(v.name)}" style="width:150px" aria-label="اسم القرية" required>${csel(v.center_id)}${num('fee_head', v.fee_head / 100)}${num('fee_bag', v.fee_bag / 100)}${num('fee_ton', v.fee_ton / 100)}${num('distance_km', v.distance_km, 70, '1')}${num('fee_trip', v.fee_trip / 100)}<input type="checkbox" name="active" ${v.active ? 'checked' : ''} style="width:20px;height:20px" aria-label="مفعّلة"><button class="btn sm ghost">احفظ</button></form></td></tr>`
      : `<tr><td><b>${esc(v.name)}</b></td><td>${esc(v.center)}</td><td>${money(v.fee_head)}</td><td>${money(v.fee_bag)}</td><td>${money(v.fee_ton)}</td><td class="num">${v.distance_km}</td><td>${money(v.fee_trip)}</td><td>${v.active ? 'نعم' : 'لا'}</td><td></td></tr>`)).join('') || '<tr><td colspan="9" class="empty">لا قرى بعد.</td></tr>'}</table>
    <p class="small muted">أعمدة الحقول بالترتيب: الاسم، المركز، للرأس، للكيس، للطن، المسافة، للنقلة، مفعّلة. الأرقام الموجودة تجريبية وليست أجور سوق.</p></div>
    <div class="card scroll"><h2>خطوط النقل بين المحافظات</h2><table><tr><th>من</th><th>إلى</th><th>للرأس</th><th>للكيس</th><th>للطن</th><th>المسافة كم</th><th>للنقلة</th><th>مفعّل</th><th></th></tr>
    ${tr.routes.map((r) => { const gsel = (n, cur) => `<select name="${n}" style="width:auto" aria-label="${n}">${tr.governorates.map((g) => `<option ${g === cur ? 'selected' : ''}>${g}</option>`).join('')}</select>`;
      return money$ ? `<tr><td colspan="9" style="padding:6px 0"><form data-form="route" data-id="${r.id}" class="row" style="flex-wrap:nowrap">${gsel('from_gov', r.from_gov)}${gsel('to_gov', r.to_gov)}${num('fee_head', r.fee_head / 100)}${num('fee_bag', r.fee_bag / 100)}${num('fee_ton', r.fee_ton / 100)}${num('distance_km', r.distance_km, 70, '1')}${num('fee_trip', r.fee_trip / 100)}<input type="checkbox" name="active" ${r.active ? 'checked' : ''} style="width:20px;height:20px" aria-label="مفعّل"><button class="btn sm ghost">احفظ</button></form></td></tr>`
      : `<tr><td>${esc(r.from_gov)}</td><td>${esc(r.to_gov)}</td><td>${money(r.fee_head)}</td><td>${money(r.fee_bag)}</td><td>${money(r.fee_ton)}</td><td class="num">${r.distance_km}</td><td>${money(r.fee_trip)}</td><td>${r.active ? 'نعم' : 'لا'}</td><td></td></tr>`; }).join('') || '<tr><td colspan="9" class="empty">لا خطوط بعد.</td></tr>'}</table>
    <p class="small muted">الخط واحد في الاتجاهين. المشتري يطلب نقل ما اشتراه إلى مركز في محافظته، وتُضاف أجرة الخط إلى ما يدفعه، ثم يستلم هناك أو يطلب التوصيل إلى قريته. المركز يُنسب إلى محافظة فرعه.</p></div>
    ${money$ ? `<details class="card"><summary><b>أضف خط نقل بين محافظتين</b></summary><form class="f" data-form="route" style="margin-top:12px"><label>من محافظة<select name="from_gov">${tr.governorates.map((g) => `<option>${g}</option>`).join('')}</select></label><label>إلى محافظة<select name="to_gov">${tr.governorates.map((g, i) => `<option ${i === 1 ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
      <label>أجرة الرأس${num('fee_head', 0, 140)}</label><label>أجرة الكيس${num('fee_bag', 0, 140)}</label><label>أجرة الطن${num('fee_ton', 0, 140)}</label><label>المسافة (كم)${num('distance_km', 0, 140, '1')}</label><label>أجرة النقلة${num('fee_trip', 0, 140)}</label>
      <div class="full"><button class="btn">أضف الخط</button></div></form></details>` : ''}
    ${money$ ? `<details class="card"><summary><b>أضف قرية</b></summary><form class="f" data-form="village" style="margin-top:12px"><label>اسم القرية<input name="name" required maxlength="60"></label><label>مركز التجميع${csel(null)}</label>
      <label>أجرة الرأس${num('fee_head', 0, 140)}</label><label>أجرة الكيس${num('fee_bag', 0, 140)}</label><label>أجرة الطن${num('fee_ton', 0, 140)}</label><label>المسافة إلى المركز (كم)${num('distance_km', 0, 140, '1')}</label><label>أجرة النقلة${num('fee_trip', 0, 140)}</label>
      <div class="full"><button class="btn">أضف القرية</button></div></form></details>` : ''}`;
  } else if (tab === 'branches') {
    const [br, users, centers] = await Promise.all([api('GET', '/api/branches'), api('GET', '/api/admin/users'), api('GET', '/api/feed/centers')]);
    const hq = can('admin') && S.me.branch_id == null, RL = { warehouse: 'موظف مستودع', ops: 'مسؤول تشغيل', accountant: 'محاسب', admin: 'مدير' };
    const staff = users.filter((u) => u.role !== 'user' && (S.me.branch_id == null || u.branch_id === S.me.branch_id));
    const bsel = (cur, label) => `<select name="branch_id" style="width:auto" aria-label="${label}"><option value="">الإدارة العامة</option>${br.branches.map((b) => `<option value="${b.id}" ${cur === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`;
    body = `<div class="card scroll"><h2>الفروع</h2><table><tr><th>الفرع</th><th>المحافظة</th><th>العنوان</th><th>الهاتف</th><th>الموظفون</th><th>المراكز</th></tr>
    ${br.branches.map((b) => `<tr><td><b>${esc(b.name)}</b></td><td>${esc(b.governorate)}</td><td>${esc(b.address || '—')}</td><td class="num">${esc(b.phone || '—')}</td><td class="num">${b.staff}</td><td class="num">${b.centers}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">لا فروع بعد.</td></tr>'}</table></div>
    ${hq ? `<details class="card"><summary><b>أضف فرعًا في محافظة</b></summary><form class="f" data-form="branchNew" style="margin-top:12px"><label>اسم الفرع<input name="name" required maxlength="60" placeholder="مثال: فرع حماة"></label>
      <label>المحافظة<select name="governorate">${br.governorates.map((g) => `<option>${g}</option>`).join('')}</select></label><label>العنوان<input name="address" maxlength="120"></label><label>هاتف الفرع<input name="phone" type="tel" dir="ltr" style="text-align:right"></label>
      <div class="full"><button class="btn">أنشئ الفرع</button></div></form></details>` : ''}
    <div class="card scroll"><h2>الموظفون</h2><table><tr><th>رقم</th><th>الاسم</th><th>الدور</th><th>الجوال</th><th>الفرع</th></tr>
    ${staff.map((u) => `<tr><td class="num">${u.id}</td><td><b>${esc(u.name)}</b></td><td>${RL[u.role]}</td><td class="num">${u.phone ? esc(u.phone) : '—'}</td>
      <td>${hq && u.id !== S.me.id ? `<form data-form="userBranch" data-id="${u.id}" class="row">${bsel(u.branch_id, `فرع ${esc(u.name)}`)}<button class="btn sm ghost">انقل</button></form>` : esc(u.branch || 'الإدارة العامة')}</td></tr>`).join('')}</table></div>
    ${can('admin') ? `<details class="card"><summary><b>أضف موظفًا</b></summary><form class="f" data-form="staffNew" style="margin-top:12px"><label>الاسم الكامل<input name="name" required minlength="3" maxlength="60"></label>
      <label>رقم الجوال، وبه يدخل<input name="phone" type="tel" required dir="ltr" style="text-align:right" placeholder="09xxxxxxxx"></label>
      <label>الدور<select name="role">${Object.entries(RL).filter(([k]) => hq || k !== 'admin').map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      ${hq ? `<label>الفرع${bsel(null, 'فرع الموظف الجديد')}</label>` : `<p class="small muted">يُضاف إلى فرعك: ${esc(S.me.branch || '')}.</p>`}
      <div class="full row"><button class="btn">أضف الموظف</button><span class="small muted">يدخل الموظف من صفحة <a href="#/staff">دخول الموظفين</a> برقمه ورمز يصله. لا كلمات مرور.</span></div></form></details>` : ''}
    <div class="card scroll"><h2>مراكز التجميع وفروعها</h2><table><tr><th>المركز</th><th>المالك</th><th>الفرع</th></tr>
    ${centers.map((c) => `<tr><td><b>${esc(c.name)}</b><div class="small muted">${esc(c.location || '')}</div></td><td>${c.owner_id ? esc(c.owner_name || 'تاجر') : 'البيزار'}</td>
      <td>${hq ? `<form data-form="centerBranch" data-id="${c.id}" class="row">${bsel(c.branch_id, `فرع ${esc(c.name)}`)}<button class="btn sm ghost">أسند</button></form>` : esc(c.branch || 'لم يُسنَد')}</td></tr>`).join('')}</table></div>
    <p class="small muted">موظف الفرع يستلم ويسلّم ويعيد في مراكز فرعه فقط. موظفو الإدارة العامة يعملون على كل الفروع. مخزون تاجر جديد يبقى بلا فرع حتى تسنده.</p>`;
  } else if (tab === 'bidders') {
    if (!can('admin', 'ops')) body = '<div class="card empty">أسماء المزايدين وأرقامهم للمدير ومسؤول التشغيل فقط.</div>';
    else {
      const rows = await api('GET', '/api/admin/bidders'), by = new Map();
      for (const r of rows) (by.get(r.auction_id) || by.set(r.auction_id, []).get(r.auction_id)).push(r);
      // رقم سوري محلي 09xxxxxxxx يصير 9639xxxxxxxx في رابط واتساب
      const wa = (r) => { let p = String(r.phone || '').replace(/\D/g, ''); if (p.startsWith('00')) p = p.slice(2); else if (p.startsWith('0')) p = '963' + p.slice(1); return p ? `https://wa.me/${p}?text=${encodeURIComponent(`مرحبًا ${r.name}، معك إدارة البيزار بخصوص مزاد «${r.title}».`)}` : ''; };
      body = `<p class="small muted" style="margin:0">كل من زايد في مزاد يظهر هنا باسمه ورقمه. زر واتساب يفتح المحادثة معه، ومنها ترسل الصور والفيديوهات. كل فتح لهذه القائمة يُسجَّل في سجل التدقيق.</p>
      ${[...by.values()].map((g) => `<div class="card"><div class="row between"><h2 style="margin:0"><a href="#/auctions/${g[0].auction_id}">${esc(g[0].title)}</a></h2><span class="row">${tag(A_ST[g[0].status])}<span class="small muted">${g.length} مزايد</span></span></div>
        <div class="scroll"><table><tr><th>الاسم</th><th>نوع الحساب</th><th>الجوال</th><th>أعلى عرض له</th><th>عدد عروضه</th><th>آخر عرض</th><th></th></tr>
        ${g.map((r) => `<tr><td><b>${esc(r.name)}</b>${r.leading ? ' <span class="tag ok">الأعلى</span>' : ''}</td><td>${TYPES[r.account_type]?.[0] || '<span class="muted">—</span>'}</td><td class="num" dir="ltr">${r.phone ? esc(r.phone) : '<span class="muted small">لا رقم</span>'}</td><td>${money(r.top, r.currency)}</td><td class="num">${r.bids}</td><td class="small">${dt(r.last_at)}</td>
          <td>${wa(r) ? `<a class="btn sm" href="${wa(r)}" target="_blank" rel="noopener">واتساب</a> <a class="btn sm ghost" href="tel:${esc(r.phone)}">اتصال</a>` : ''}</td></tr>`).join('')}</table></div></div>`).join('') || '<div class="card empty">لا مزايدات بعد.</div>'}`;
    }
  } else if (tab === 'users') {
    const users = await api('GET', '/api/admin/users'), RL = { user: 'مستخدم', warehouse: 'موظف مستودع', ops: 'مسؤول تشغيل', accountant: 'محاسب', admin: 'مدير' };
    body = `<div class="card scroll"><table><tr><th>رقم</th><th>الاسم</th><th>نوع الحساب</th><th>الجوال</th><th>الرصيد التجريبي</th><th>عروضه</th><th>مشترياته</th><th>انضم</th><th>الدور</th></tr>
    ${users.map((u) => `<tr><td class="num">${u.id}</td><td><b>${esc(u.name)}</b></td><td>${TYPES[u.account_type]?.[0] || '<span class="muted">—</span>'}</td><td class="num">${u.phone ? esc(u.phone) : '<span class="muted small">للمدير والمحاسب</span>'}</td><td>${money(u.balance)}</td><td class="num">${u.listings}</td><td class="num">${u.purchases}</td><td class="small">${u.created_at ? dt(u.created_at) : '—'}</td>
      <td>${can('admin') && u.id !== S.me.id ? `<form data-form="userRole" data-id="${u.id}" class="row"><select name="role" style="width:auto" aria-label="دور ${esc(u.name)}">${Object.entries(RL).map(([k, v]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select><button class="btn sm ghost">احفظ</button></form>` : RL[u.role]}</td></tr>`).join('')}</table></div>
    <p class="small muted">تغيير الدور للمدير فقط، ويُسجَّل في سجل التدقيق، ويخرج المستخدم ليدخل بصلاحيته الجديدة. إيقاف الحساب وحذفه غير مبنيين بعد.</p>`;
  } else if (tab === 'bulletin' && can('admin', 'ops')) {
    const b = await api('GET', '/api/admin/bulletin');
    const CATO = (v) => [['livestock', 'مواشٍ'], ['feed', 'أعلاف'], ['grain', 'حبوب'], ['oil', 'زيت زيتون'], ['other', 'أخرى']].map(([k, t]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${t}</option>`).join('');
    body = `<div class="card"><h2>نشرة الأسعار اليومية</h2><p class="small muted" style="margin:4px 0 0">اكتب أسعار اليوم بالليرة السورية حسب سعر الصرف، ثم «انشر أسعار اليوم». تظهر فورًا في الشريط المتحرك أعلى التطبيق وفي صفحة <a href="#/prices">نشرة الأسعار</a>، ومعها التغير عن السعر السابق ومؤشر كل سوق. الأصناف والأسواق مفتوحة: أضف أو عدّل أو احذف ما تشاء.</p></div>
    ${b.markets.map((m) => `<section class="card scroll"><div class="row between"><h2>${esc(m.name)} ${m.governorate ? `<span class="tag info">${esc(m.governorate)}</span>` : tag(['حدّد المحافظة', 'warn'])} ${m.active ? '' : tag(['مخفي', 'warn'])}</h2>
        <form data-form="bulMarketGov" data-id="${m.id}" class="row" style="gap:6px"><label class="sr" for="bg${m.id}">محافظة ${esc(m.name)}</label><select id="bg${m.id}" name="gov" required style="width:auto">${m.governorate ? '' : '<option value="">المحافظة</option>'}${b.governorates.map((g) => `<option ${g === m.governorate ? 'selected' : ''}>${g}</option>`).join('')}</select><button class="btn sm ghost">احفظ المحافظة</button></form>
        <span class="row"><span class="small muted">المؤشر <b class="num">${m.index?.toFixed(2) ?? '—'}</b></span><button type="button" class="btn sm ghost" data-act="bulMarketToggle" data-id="${m.id}" data-on="${m.active ? 0 : 1}">${m.active ? 'أخفِ السوق' : 'أظهر السوق'}</button></span></div>
      <form data-form="bulPrices" data-market="${m.id}"><table><tr><th>الصنف</th><th>القسم</th><th>الوحدة</th><th>السعر السابق</th><th>سعر اليوم (ل.س)</th><th>التغير</th><th>آخر تحديث</th><th></th></tr>
      ${m.items.map((i) => `<tr class="${i.active ? '' : 'off'}"><td><input data-edit="name" data-id="${i.id}" data-old="${esc(i.name)}" value="${esc(i.name)}" required minlength="2" maxlength="60" style="width:150px;font-weight:700" aria-label="اسم الصنف"></td><td>${esc(i.cat_name)}</td><td><input data-edit="unit" data-id="${i.id}" data-old="${esc(i.unit)}" value="${esc(i.unit)}" list="bulUnits" maxlength="20" style="width:90px" aria-label="وحدة ${esc(i.name)}"></td><td class="num">${i.prev_price ? nf.format(i.prev_price) : '—'}</td>
        <td><input name="p${i.id}" data-id="${i.id}" data-old="${i.price}" type="number" min="1" step="1" value="${i.price}" style="width:140px" aria-label="سعر ${esc(i.name)} اليوم"></td><td>${chg(i.change_bps)}</td><td class="small">${dt(i.updated_at)}${i.by_name ? `<br>${esc(i.by_name)}` : ''}</td>
        <td class="row"><button type="button" class="btn sm ghost" data-act="bulItemToggle" data-id="${i.id}" data-on="${i.active ? 0 : 1}">${i.active ? 'أخفِ' : 'أظهر'}</button><button type="button" class="btn sm ghost" data-act="bulItemDel" data-id="${i.id}" style="color:#8a2f25">احذف</button></td></tr>`).join('') || '<tr><td colspan="8" class="muted">لا أصناف بعد. أضف أول صنف تحت.</td></tr>'}
      </table>${m.items.length ? '<div class="row" style="margin-top:10px"><button class="btn">انشر أسعار اليوم</button><span class="small muted">يُحفظ ما تغيّر فقط من الأسعار والأسماء والوحدات، ويبقى سجل لكل سعر.</span></div>' : ''}</form>
      <details style="margin-top:12px"><summary class="btn sm ghost">أضف صنفًا إلى ${esc(m.name)}</summary><form data-form="bulItemAdd" data-market="${m.id}" class="f" style="margin-top:10px">
        <label>اسم الصنف<input name="name" required minlength="2" maxlength="60" placeholder="مثال: تبن، ذرة صفراء، خروف عواس"></label>
        <label>القسم<select name="category">${CATO('feed')}</select></label>
        <label>الوحدة<input name="unit" required maxlength="20" list="bulUnits" placeholder="طن"></label>
        <label>السعر بالليرة السورية<input name="price" type="number" min="1" step="1" required></label>
        <div class="full"><button class="btn sm">أضف الصنف</button></div></form></details></section>`).join('')}
    <datalist id="bulUnits"><option value="طن"><option value="كغ"><option value="كغ قائم"><option value="رأس"><option value="كيس"><option value="تنكة"></datalist>
    <form data-form="bulMarketAdd" class="card row"><label style="margin:0">سوق جديد<input name="name" required minlength="2" maxlength="60" placeholder="مثال: سوق الباب للمواشي" style="width:260px"></label><label style="margin:0">المحافظة<select name="governorate" required><option value="">اختر</option>${b.governorates.map((g) => `<option>${g}</option>`).join('')}</select></label><button class="btn sm">أضف السوق</button></form>`;
  } else if (tab === 'bookings' && manage) {
    const [r, ass] = await Promise.all([api('GET', '/api/bookings'), api('GET', '/api/assessors')]), adm = can('admin');
    const asOpts = (sel) => `<option value="">بلا مقيّم</option>${ass.filter((a) => a.active || a.id === sel).map((a) => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.name)}، ${esc(a.governorate)}${a.area ? `، ${esc(a.area)}` : ''}</option>`).join('')}`;
    const ST = { new: 'جديد', contacted: 'تم الاتصال', assessing: 'عند المقيّم', assessed: 'قُيّم', cancelled: 'ملغى' };
    const editB = (b) => `<details style="margin-top:8px"><summary class="small">عدّل الحجز</summary><form data-form="bookEdit" data-id="${b.id}" class="f" style="margin-top:8px">
      <label>اسم البائع<input name="seller_name" required value="${esc(b.seller_name)}"></label><label>الجوال<input name="phone" required value="${esc(b.phone)}" dir="ltr"></label>
      <label>رقم حساب البائع في البيزار<input name="seller_id" type="number" min="1" value="${b.seller_id ?? ''}" placeholder="فارغ للبائع الورقي"></label>
      ${bookFields(r, b)}
      <label>الحالة<select name="status">${opts(ST, b.status)}</select></label><label>المقيّم<select name="assessor_id">${asOpts(b.assessor_id)}</select></label>
      <label>موعد البيع<input name="sale_date" maxlength="40" value="${esc(b.sale_date ?? '')}"></label><label>سبب الإلغاء<input name="cancel_reason" maxlength="200" value="${esc(b.cancel_reason ?? '')}"></label>
      <label class="full">ملاحظة داخلية<input name="staff_note" maxlength="500" value="${esc(b.staff_note ?? '')}"></label>
      <div class="full row"><button class="btn sm">احفظ</button>${adm ? `<button type="button" class="btn sm danger" data-act="bookDel" data-id="${b.id}">احذف الحجز</button>` : ''}</div></form></details>`;
    const asForm = (a = {}) => `<label>الاسم<input name="name" required maxlength="80" value="${esc(a.name ?? '')}"></label><label>رقم الاعتماد<input name="cert_no" required maxlength="30" value="${esc(a.cert_no ?? '')}"></label>
      <label>الجوال<input name="phone" maxlength="30" value="${esc(a.phone ?? '')}" dir="ltr"></label><label>المحافظة<select name="governorate" required>${govOpts(r.governorates, a.governorate)}</select></label>
      <label>المنطقة<input name="area" maxlength="80" value="${esc(a.area ?? '')}"></label><label>يقيّم<input name="kinds" maxlength="120" value="${esc(a.kinds ?? '')}" placeholder="أغنام، أبقار، معدات"></label>
      <label>رقم حسابه في البيزار (ليدخل ويرفع التقييم)<input name="user_id" type="number" min="1" value="${a.user_id ?? ''}"></label>
      <label class="row" style="margin:0;gap:6px"><input type="checkbox" name="active" ${a.active === 0 ? '' : 'checked'} style="width:20px;height:20px"> فعّال</label>
      <label class="full">ملاحظة<input name="note" maxlength="300" value="${esc(a.note ?? '')}"></label>`;
    body = `<h2>طلبات «احجز بيعك»</h2><p class="small muted">اتصل بالبائع، ثم أسند الحجز إلى مقيّم معتمد من منطقته وثبّت موعد البيع. يرفع المقيّم البيانات فيصير الحجز عرضًا ينتظر اعتمادك في «العروض والمواشي». ${adm ? 'بصفتك المدير تعدّل وتحذف كل شيء.' : 'الحذف للمدير.'}</p>
    ${r.bookings.length ? r.bookings.map((b) => `<div class="card">${bookLine(b)}${b.seller_id ? '' : '<div class="small"><span class="tag warn">بائع ورقي بلا حساب</span> اربط حسابه قبل التقييم (BZ-R01).</div>'}${b.staff_note ? `<div class="small muted">داخلي: ${esc(b.staff_note)}</div>` : ''}${editB(b)}</div>`).join('') : '<div class="card empty">لا حجوزات بعد.</div>'}
    <details class="card"><summary><b>احجز عن بائع</b> (بالهاتف أو الورق)</summary><form data-form="bookNew" data-staff="1" class="f" style="margin-top:8px">
      <label>اسم البائع<input name="seller_name" required maxlength="80"></label><label>جواله<input name="phone" required maxlength="30" dir="ltr"></label>
      <label>رقم حسابه في البيزار (اختياري)<input name="seller_id" type="number" min="1"></label>${bookFields(r)}<div class="full"><button class="btn sm">أضف الحجز</button></div></form></details>
    <h2>المقيّمون المعتمدون</h2>
    ${ass.map((a) => `<div class="card"><div class="row between"><b>${esc(a.name)}</b><span class="row">${a.active ? '<span class="tag ok">فعّال</span>' : '<span class="tag">موقوف</span>'}</span></div>
      <div class="small">اعتماد ${esc(a.cert_no)}، ${esc(a.governorate)}${a.area ? `، ${esc(a.area)}` : ''}${a.phone ? `، <bdi dir="ltr">${esc(a.phone)}</bdi>` : ''}${a.kinds ? `، يقيّم: ${esc(a.kinds)}` : ''}</div>
      <div class="small muted">${a.user_name ? `الحساب: ${esc(a.user_name)} (${a.user_id})` : 'بلا حساب: لا يرفع التقييم بنفسه'}، عنده ${a.open_jobs} حجز، وأنجز ${a.done_jobs}</div>
      <details style="margin-top:6px"><summary class="small">عدّل</summary><form data-form="asEdit" data-id="${a.id}" class="f" style="margin-top:8px">${asForm(a)}<div class="full row"><button class="btn sm">احفظ</button>${adm ? `<button type="button" class="btn sm danger" data-act="asDel" data-id="${a.id}">احذف المقيّم</button>` : ''}</div></form></details></div>`).join('') || '<div class="card empty">لا مقيّمين بعد.</div>'}
    <form data-form="asNew" class="card f"><h3 class="full" style="margin:0">أضف مقيّمًا معتمدًا</h3>${asForm()}<div class="full"><button class="btn sm">أضف</button></div></form>`;
  } else if (tab === 'settings') {
    const [mc, cfg, fx, fxh, ms] = await Promise.all([api('GET', '/api/market/commission'), api('GET', '/api/feed/settings'), api('GET', '/api/fx'), api('GET', '/api/admin/fx'), api('GET', '/api/media/settings')]), mfee = mc.bps, mvis = mc.visible, pend = can('admin', 'ops') ? await api('GET', '/api/admin/media') : [];
    const [fsch, fpub] = await Promise.all([api('GET', '/api/admin/fees'), api('GET', '/api/fees')]), feeEdit = can('admin', 'accountant');
    const cin = (name, val, ph = '') => `<input name="${name}" type="number" min="0" step="0.01" value="${minorIn(val)}" placeholder="${ph}" style="width:92px"${feeEdit ? '' : ' disabled'}>`;
    const curIns = (p, o) => FEE_CUR.map((c) => `<label style="margin:0">${c === 'USD' ? 'دولار' : 'ليرة'}${cin(`${p}_${c}`, o?.[c], 'فارغ')}</label>`).join('');
    const feeForm = `<form data-form="feeSched" data-groups='${JSON.stringify(Object.keys(fpub.groups))}' data-goods='${JSON.stringify(Object.keys(fpub.goods))}' class="card f">
      <p class="full small muted">كل خانة فارغة تعني «لا قاعدة»، فتبقى نسبة السوق أعلاه لتلك الحالة. ما دام الجدول غير مفعّل لا يتغير شيء. المبالغ بالعملة نفسها التي يُعرض بها البيع.</p>
      <label class="full row" style="gap:8px"><input type="checkbox" name="active" ${fsch.active ? 'checked' : ''} style="width:22px;height:22px"${feeEdit ? '' : ' disabled'}> <b>فعّل جدول الرسوم</b></label>
      <label>الحد الأعلى للرسم من ثمن الأمر (%)<input name="cap" type="number" min="0" max="30" step="0.01" value="${fsch.cap_bps == null ? '' : fsch.cap_bps / 100}" placeholder="بلا حد"${feeEdit ? '' : ' disabled'}></label>
      <div class="full"><b>تمييز العرض</b>، للعرض الواحد<div class="row">${curIns('feat', fsch.feature)}</div></div>
      ${Object.entries(fpub.groups).map(([g, name]) => `<fieldset class="full card" style="margin:0"><legend><b>${name}</b>، رسم الرأس</legend>
        ${[0, 1, 2, 3].map((i) => `<div class="row" style="margin-bottom:4px"><span class="small" style="width:120px">الشريحة ${i + 1}: حتى</span><input name="${g}_t${i}_upto" type="number" min="1" step="1" value="${fsch.live[g].tiers[i]?.upto ?? ''}" placeholder="${i ? 'فما فوق' : 'عدد'}" style="width:80px"${feeEdit ? '' : ' disabled'}><span class="small">رأس في العرض</span>${curIns(`${g}_t${i}`, fsch.live[g].tiers[i])}</div>`).join('')}
        <p class="small muted" style="margin:2px 0 8px">اترك حد الشريحة الأخيرة فارغًا لتشمل كل ما فوقها. الشريحة تُختار بعدد رؤوس العرض كله.</p>
        <div class="row"><span class="small" style="width:120px">للتربية والسلالات</span>${curIns(`${g}_stud`, fsch.live[g].stud)}</div>
        <div class="row"><span class="small" style="width:120px">من سوق حلال مربوط</span>${curIns(`${g}_yard`, fsch.live[g].yard)}</div></fieldset>`).join('')}
      <fieldset class="full card" style="margin:0"><legend><b>الحبوب والأعلاف والزيت والذبائح والمعدات</b>: نسبة عند البيع فقط</legend>
        ${Object.entries(fpub.goods).map(([k, name]) => `<div class="row" style="margin-bottom:4px"><span class="small" style="width:120px">${name}</span><label style="margin:0">النسبة %<input name="g_${k}_pct" type="number" min="0" max="30" step="0.01" value="${fsch.goods[k].bps == null ? '' : fsch.goods[k].bps / 100}" placeholder="فارغ" style="width:80px"${feeEdit ? '' : ' disabled'}></label><span class="small muted">بحد أدنى</span>${curIns(`g_${k}_min`, fsch.goods[k].min)}</div>`).join('')}</fieldset>
      ${feeEdit ? `<div class="full row"><button class="btn sm">احفظ جدول الرسوم</button>${can('admin') ? '<button type="button" class="btn sm danger" data-act="feeClear">امسح الجدول كله</button>' : ''}<a class="small" href="#/fees">كما يراه البائع</a></div>` : '<p class="full small muted">التعديل للمدير والمحاسب.</p>'}</form>`;
    body = `<h2>صور وفيديو العروض</h2>${can('admin') ? `<form data-form="mediaReview" class="card row"><label class="row" style="margin:0;gap:6px"><input type="checkbox" name="on" ${ms.review ? 'checked' : ''} style="width:20px;height:20px"> راجع صور وفيديوهات البائعين قبل ظهورها للعموم</label><button class="btn sm">احفظ</button><span class="small muted">ما ترفعه الإدارة يظهر مباشرة. ${ms.compress ? 'ضغط الفيديو يعمل على هذا الخادم.' : 'ضغط الفيديو متوقف: برنامج ffmpeg غير موجود على الخادم.'}</span></form>` : ''}
    ${pend.length ? `<div class="card"><b>${pend.length} ملف ينتظر المراجعة</b><div class="gallery" style="margin-top:10px">${pend.map((m) => `<figure>${m.kind === 'video' ? `<video controls preload="metadata" playsinline src="${m.url}"></video>` : `<a href="${m.url}" target="_blank" rel="noopener"><img loading="lazy" src="${m.url}" alt="صورة من ${esc(m.title)}"></a>`}<a class="small" href="#/auctions/${m.auction_id}">${esc(m.title)}</a><span class="small muted">${esc(m.uploader)}</span><span class="row" style="gap:6px"><button type="button" class="btn sm" data-act="mediaOk" data-id="${m.id}">اعتمد</button><button type="button" class="btn sm danger" data-act="mediaDel" data-id="${m.id}">احذف</button></span></figure>`).join('')}</div></div>` : ''}
    ${can('admin') ? `<form data-form="videoMax" class="card row"><label style="margin:0">أقصى مدة للفيديو (ثانية)</label><input name="secs" type="number" min="5" max="600" step="1" value="${ms.video_max_s}" style="width:110px" required aria-label="أقصى مدة للفيديو بالثواني"><button class="btn sm">احفظ</button><span class="small muted">يسري على ما يُرفع بعد الحفظ. الفيديوهات المرفوعة من قبل تبقى.</span></form>` : `<div class="card">أقصى مدة للفيديو <b class="num">${ms.video_max_s}</b> ثانية. <span class="small muted">يغيّرها المدير فقط.</span></div>`}
    <h2>سعر الصرف</h2>${can('admin', 'accountant') ? `<form data-form="fxRate" class="card row"><label style="margin:0">سعر الدولار بالليرة السورية</label><input name="rate" type="number" step="0.01" min="0.01" value="${fx.rate ? fx.rate / 100 : ''}" placeholder="لم يُدخل بعد" style="width:150px" required aria-label="سعر الدولار بالليرة السورية"><label class="row" style="margin:0;gap:6px"><input type="checkbox" name="visible" ${fx.visible ? 'checked' : ''} style="width:20px;height:20px"> أظهر السعر والمقابل بالليرة للمستخدمين</label><button class="btn sm">احفظ</button><span class="small muted">${fx.rate ? `آخر تحديث ${dt(fx.at)}.` : 'لم يُدخل سعر بعد، فلا يظهر مقابل بالليرة.'} يظهر السعر أعلى التطبيق، ومعه المقابل بالليرة بجانب أسعار الدولار. المقابل للعرض فقط، والدفع والتسوية بعملة العرض.</span></form>` : `<div class="card">${fx.rate ? `الدولار <b class="num">${nf.format(fx.rate / 100)}</b> ل.س` : 'لم يُدخل سعر بعد.'} <span class="small muted">يغيّره المدير أو المحاسب.</span></div>`}
    ${fxh.length ? `<details class="card small"><summary>سجل تغييرات السعر</summary>${fxh.map((x) => `<div class="tk small"><span>${dt(x.at)}، ${esc(x.by_name || '')}</span><b class="num">${nf.format(x.rate / 100)} ل.س</b></div>`).join('')}</details>` : ''}
    <h2>السوق والمزادات والمواشي</h2>${can('admin', 'accountant') ? `<form data-form="marketFee" class="card row"><label style="margin:0">نسبة المنصة على السوق والمزادات والمواشي (%)</label><input name="pct" type="number" step="0.01" min="0" max="30" value="${mfee / 100}" style="width:100px" required aria-label="نسبة المنصة على السوق"><label class="row" style="margin:0;gap:6px"><input type="checkbox" name="visible" ${mvis ? 'checked' : ''} style="width:20px;height:20px"> أظهر النسبة للبائع قبل نشر عرضه</label><button class="btn sm">احفظ</button><span class="small muted">تُخصم من البائع عند سداد المشتري، وتسري على الأوامر اللاحقة. عند الإخفاء لا تظهر النسبة في نموذج البيع، لكن المبلغ المخصوم يظهر للبائع في أمر التسوية دائمًا. أصول الحصص مستثناة.</span></form>` : ''}
    <h2>البث المباشر إلى فيسبوك</h2>${await (async () => { const L = await api('GET', '/api/live/settings').catch(() => null); if (!L) return ''; const ed = can('admin'), dis = ed ? '' : ' disabled';
      return `<form data-form="lvSettings" class="card f"><p class="full small muted">يبث موظف السوق من كاميرا هاتفه في صفحة عرض المواشي، فيصل البث إلى صفحة البيزار في فيسبوك ويظهر داخل التطبيق. ${L.ffmpeg ? 'ffmpeg يعمل على هذا الخادم.' : '<b>ffmpeg غير موجود على هذا الخادم، فالبث متوقف.</b>'}</p>
      <label>طريقة الربط<select name="mode"${dis}><option value="off" ${L.mode === 'off' ? 'selected' : ''}>متوقف</option><option value="auto" ${L.mode === 'auto' ? 'selected' : ''}>تلقائي برمز وصول الصفحة (يُنشئ البث ويعرضه في التطبيق)</option><option value="manual" ${L.mode === 'manual' ? 'selected' : ''}>يدوي بمفتاح البث من Live Producer</option></select></label>
      <label>رقم صفحة فيسبوك (للتلقائي)<input name="page_id" value="${esc(L.page_id || '')}" dir="ltr"${dis}></label>
      <label>رمز وصول الصفحة (Page Access Token)${L.has_token ? ' <span class="tag ok">محفوظ</span>' : ''}<input name="token" type="password" autocomplete="off" placeholder="${L.has_token ? 'اتركه فارغًا للإبقاء عليه' : ''}" dir="ltr"${dis}></label>
      <label>مفتاح البث (لليدوي)${L.has_key ? ' <span class="tag ok">محفوظ</span>' : ''}<input name="key" type="password" autocomplete="off" placeholder="${L.has_key ? 'اتركه فارغًا للإبقاء عليه' : ''}" dir="ltr"${dis}></label>
      <label>خادم البث<input name="rtmp" value="${esc(L.rtmp || '')}" dir="ltr"${dis}></label><label>رابط صفحة البيزار في فيسبوك<input name="page_url" value="${esc(L.page_url || '')}" dir="ltr" placeholder="https://www.facebook.com/…"${dis}></label>
      <label>إصدار Graph API<input name="api" value="${esc(L.api || '')}" dir="ltr"${dis}></label>
      ${ed ? `<div class="full row"><button class="btn sm">احفظ</button>${L.has_token || L.has_key ? '<button type="button" class="btn sm danger" data-act="lvClear">امسح الرمز والمفتاح</button>' : ''}<span class="small muted">الرمز والمفتاح لا يظهران بعد الحفظ لأحد.</span></div>` : '<p class="full small muted">التعديل للمدير.</p>'}</form>`; })()}
    <h2>جدول الرسوم</h2>${feeForm}
    <h2>مراكز التجميع</h2>${money$ ? `<form data-form="feedSettings" class="card f"><label>نسبة المنصة للتجار الجدد (%)<input name="pct" type="number" step="0.01" min="0" max="30" value="${cfg.default_bps / 100}" required></label>
      <label>مهلة استلام الحجز (ساعة)<input name="hold" type="number" min="1" max="720" step="1" value="${cfg.hold_hours}" required></label>
      <label>رسم تخزين الكيس في اليوم<input name="fee_bag" type="number" min="0" step="0.01" value="${cfg.storage_fee_bag / 100}" required></label>
      <label>رسم تخزين الطن في اليوم<input name="fee_ton" type="number" min="0" step="0.01" value="${cfg.storage_fee_ton / 100}" required></label>
      <label>رسم إيواء رأس المواشي في اليوم<input name="board" type="number" min="0" step="0.01" value="${cfg.boarding_fee_head / 100}" required></label>
      <label>ساعات إيواء مجانية بعد الوصول<input name="board_free" type="number" min="0" max="720" step="1" value="${cfg.boarding_free_hours}" required></label>
      <div class="full row"><button class="btn sm">احفظ الإعدادات</button><span class="small muted">صفر يعني بلا رسوم. الإيواء يُحسب من وصول المواشي إلى المركز حتى تسليمها، ويدفعه المشتري عند الاستلام. نسبة كل تاجر تُعدَّل من تبويب «المراكز والتجار».</span></div></form>`
    : `<div class="card"><dl class="kv"><dt>نسبة السوق</dt><dd class="num">${mfee / 100}%</dd><dt>نسبة التجار الجدد</dt><dd class="num">${cfg.default_bps / 100}%</dd><dt>مهلة الاستلام</dt><dd><span class="num">${cfg.hold_hours}</span> ساعة</dd><dt>رسم التخزين</dt><dd>${money(cfg.storage_fee_bag)} للكيس، ${money(cfg.storage_fee_ton)} للطن</dd></dl><p class="small muted">التعديل للمدير والمحاسب.</p></div>`}
    <p class="small muted">رسوم المنصة على فرص الحصص تُحدَّد لكل فرصة عند إنشائها من تبويب «الحصص».</p>`;
  } else {
    body = `<div class="card scroll"><h2>سجل التدقيق</h2><table><tr><th>الوقت</th><th>المنفّذ</th><th>الإجراء</th><th>الكيان</th><th>تفاصيل</th></tr>${d.audit.map((l) => `<tr><td class="small">${dt(l.at)}</td><td>${esc(l.actor || 'النظام')}</td><td class="num">${esc(l.action)}</td><td class="num">${esc(l.entity)} #${l.entity_id ?? ''}</td><td class="small num">${esc(l.detail || '')}</td></tr>`).join('')}</table></div>`;
  }
  return `<div class="head"><div><h1>مركز الإدارة</h1><p class="lead">كل أقسام البيزار من مكان واحد. دورك: ${esc(S.me.kind || S.me.role)}، ${esc(S.me.branch || 'الإدارة العامة')}.</p></div></div>
  <div class="row tabs" role="tablist">${TABS.map(([k, t]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="chip ${tab === k ? 'on' : ''}" data-act="admTab" data-id="${k}">${t}</button>`).join('')}</div>
  ${body}`;
};

// على الجوال قائمة الحسابات التجريبية في «المزيد» لا أعلى الصفحة
const needLogin = (msg = 'هذه الصفحة تحتاج تسجيل الدخول') => `<div class="card empty">${msg}<br><span class="small"><a href="#/login?next=${encodeURIComponent((location.hash || '#/').slice(1))}">ادخل إلى حسابك</a> أو <a href="#/register">سجّل حسابًا</a>.</span></div>`;

// ───────── التوجيه ─────────

// ───────── أسواق قادمة: الخضار، الفواكه والثمار، والتصدير ─────────
const SOON = {
  veg: { title: 'سوق الخضار', icon: 'leaf',
    lead: 'نصل المزارع مباشرة بتجار الجملة وتجار المفرق، بلا سمسار بينهم. المزارع يعرض قطاف اليوم، وتاجر الجملة يشتري بالطن، وتاجر المفرق يشتري بالصندوق. بنفس شروط المنصة كاملة: عرض تعتمده الإدارة، ومال محفوظ حتى الاستلام، ووزن وفحص في المركز.',
    flowTitle: 'من المزرعة إلى التاجر', flow: [['المزارع', 'يعرض قطاف اليوم وكميته وسعره'], ['تاجر الجملة', 'بالطن أو الحمولة'], ['تاجر المفرق', 'بالصندوق أو الكيس']],
    note: 'السعر بالليرة السورية حسب سعر صرف اليوم، وأسعار الخضار تدخل في نشرة الأسعار اليومية.',
    roles: [['المزارع', 'يبيع قطافه بسعره، ويقبض بعد التسليم', ['يعرض الصنف والكمية وتاريخ القطاف والسعر للصندوق أو للطن', 'يختار من يبيع له: الجملة، أو المفرق، أو الاثنين', 'يبيع مستعجلًا إذا لم يحتمل القطاف الانتظار', 'يُوزن قطافه ويُفحص في المركز، ويُصرف ثمنه بعد الاستلام']],
      ['تاجر الجملة', 'يشتري كميات كبيرة بسعر الجملة', ['يشتري بالطن أو الحمولة كاملة، بسعر ثابت أو بالمزاد', 'حد أدنى للكمية يحدده المزارع في عرضه', 'يطلب صنفًا وكمية أسبوعيًا، فتصله عروض المزارعين', 'نقل الحمولة من المركز أو إلى مستودعه بأجرة']],
      ['تاجر المفرق', 'يشتري ما يكفي محله لأيام', ['يشتري بالصندوق أو الكيس، دون حد أدنى كبير', 'يرى أقرب المزارعين إلى قريته ومنطقته أولًا', 'يحجز ويدفع، ويستلم من المركز أو يصله إلى محله', 'يقارن السعر بنشرة أسعار اليوم قبل أن يشتري']]],
    cats: [['الخضار في السوق', [['البندورة', 'بالصندوق أو بالطن، من البيوت البلاستيكية والأرض المكشوفة'], ['الخيار والكوسا', 'بالصندوق، قطاف يومي'], ['البطاطا والبصل', 'بالكيس أو بالطن، من الأرض والمستودع'], ['الباذنجان والفليفلة', 'بالصندوق، للمائدة والمكدوس'], ['الورقيات', 'بقدونس ونعناع وخس وسبانخ بالربطة أو الصندوق'], ['الملفوف والزهرة', 'بالحبة أو الطن، في موسمها']]]],
    joinTitle: 'سجّل قبل الافتتاح', join: 'سجّل رقمك ونوعك، ونرسل لك رسالة يوم افتتاح سوق الخضار. المزارعون يُعتمدون أولًا ليكون في السوق قطاف من اليوم الأول.',
    who: [['farmer', 'مزارع، أبيع قطافي'], ['wholesale', 'تاجر جملة'], ['retail', 'تاجر مفرق']] },
  fruits: { title: 'سوق الفواكه والثمار', icon: 'fruit',
    lead: 'نصل صاحب البستان مباشرة بتجار الجملة وتجار المفرق، بلا سمسار بينهم: فواكه الموسم والثمار والمكسرات، بالطن لتاجر الجملة وبالصندوق أو الكيلو لتاجر المفرق. بنفس شروط المنصة كاملة: عرض تعتمده الإدارة، ومال محفوظ حتى الاستلام، ووزن وفحص في المركز.',
    flowTitle: 'من البستان إلى التاجر', flow: [['صاحب البستان', 'يعرض القطاف وموسمه وفرزه وسعره'], ['تاجر الجملة', 'بالطن أو الحمولة'], ['تاجر المفرق', 'بالصندوق أو الكيلو']],
    note: 'السعر بالليرة السورية حسب سعر صرف اليوم، وأسعار الفواكه والثمار تدخل في نشرة الأسعار اليومية.',
    roles: [['صاحب البستان', 'يبيع قطافه بسعره، ويقبض بعد التسليم', ['يعرض الصنف والكمية والموسم وتاريخ القطاف والسعر', 'يحدد الفرز: درجة أولى أو ثانية أو للعصير، ومن البراد أو من البستان', 'يختار من يبيع له: الجملة، أو المفرق، أو الاثنين', 'يبيع مستعجلًا إذا لم يحتمل القطاف الانتظار، ويُصرف ثمنه بعد الاستلام']],
      ['تاجر الجملة', 'يشتري كميات كبيرة بسعر الجملة', ['يشتري بالطن أو الحمولة كاملة، بسعر ثابت أو بالمزاد', 'حد أدنى للكمية يحدده صاحب البستان في عرضه', 'يطلب صنفًا وكمية في الموسم، فتصله عروض أصحاب البساتين والبرادات', 'نقل الحمولة من المركز أو إلى مستودعه أو براده بأجرة']],
      ['تاجر المفرق', 'يشتري ما يكفي محله لأيام', ['يشتري بالصندوق أو الكيلو، دون حد أدنى كبير', 'يرى أقرب البساتين إلى قريته ومنطقته أولًا', 'يحجز ويدفع، ويستلم من المركز أو يصله إلى محله', 'يقارن السعر بنشرة أسعار اليوم قبل أن يشتري']]],
    cats: [['الفواكه', [['العنب', 'بالصندوق أو بالطن، للمائدة والدبس'], ['التين', 'طازجًا في موسمه، ومجففًا طوال السنة'], ['الرمان', 'بالصندوق، وللعصير بالطن'], ['التفاح والإجاص', 'بالصندوق من البرادات والبساتين'], ['الحمضيات', 'برتقال وليمون ويوسفي بالصندوق'], ['البطيخ والشمام', 'بالحمولة أو بالطن من الأرض']]],
      ['الثمار والمكسرات', [['الفستق الحلبي', 'قشر أو مقشور، بالكيلو والكيس'], ['اللوز والجوز', 'بقشره أو لبًّا، بالكيلو'], ['الزيتون للمائدة والعصر', 'بالكيلو أو الطن، للمعاصر والمخللات'], ['التمر والمجففات', 'زبيب ومشمش وتين مجفف بالكيلو']]]],
    joinTitle: 'كن أول من يبيع أو يشتري', join: 'سجّل رقمك، ونرسل لك رسالة يوم افتتاح سوق الفواكه والثمار. أصحاب البساتين والبرادات يُعتمدون أولًا.',
    who: [['grower', 'صاحب بستان أو براد، أبيع'], ['wholesale', 'تاجر جملة'], ['retail', 'تاجر مفرق']] },
  export: { title: 'التصدير', icon: 'ship',
    lead: 'تاجر التصدير يسجّل طلبه بالصنف والكمية والأوزان، فيصل الطلب إلى التجار والمزارعين، ويقدّم كل واحد عرضه بما عنده: زيت الزيتون والفستق والخضار والفواكه والحبوب والمواشي. بنفس شروط المنصة كاملة: كل عرض تعتمده الإدارة، والبضاعة تُوزن وتُفحص في المركز، ولكل بائع ثمن حصته بعد التسليم.',
    flowTitle: 'الطلب يبدأ من المصدّر', flow: [['تاجر التصدير', 'يسجّل الطلب والكمية والأوزان'], ['التجار والمزارعون', 'يصلهم الطلب فيعرضون'], ['مركز حصاد البلد', 'وزن وفرز وتسليم للمصدّر']],
    note: 'أسعار التصدير بالدولار حسب العقد، ويُعرض ما يعادلها بالليرة السورية حسب سعر صرف اليوم.',
    roles: [['تاجر التصدير', 'يسجّل طلبه، فتأتيه العروض', ['يسجّل الصنف والكمية الكلية والأوزان المطلوبة: وزن العبوة أو الرأس، والتعبئة والفرز', 'يحدد موعد التسليم في المركز وأقصى سعر يقبله', 'يصل طلبه إلى كل تاجر ومزارع عنده هذا الصنف', 'يقبل عرضًا أو أكثر حتى تكتمل كميته، ويتابع حمولته حتى التسليم']],
      ['التاجر والمزارع', 'يرى طلبات التصدير ويعرض ما عنده', ['يصله إشعار بكل طلب تصدير في صنفه', 'يعرض الكمية التي عنده ولو كانت جزءًا من الطلب، وسعره', 'عرضه لا يراه البائعون الآخرون، ويراه المصدّر فقط', 'إن قُبل عرضه يسلّم للمركز، فيُوزن ويُفحص ويُصرف ثمنه بعد التسليم']],
      ['المستورد خارج سوريا', 'يشتري من سوريا بثقة', ['يتعامل مع تاجر تصدير معتمد في المنصة', 'يرى المواصفات والوزن المسجل وصور البضاعة', 'يعرف مصدر كل حمولة: المحافظة والمركز', 'الدفع والشحن حسب العقد مع المصدّر']]],
    cats: [['أصناف التصدير', [['زيت الزيتون', 'بالتنكة أو الطن، بالحموضة والموسم'], ['الفستق والمكسرات', 'بالكيس والطن، بالحجم والفرز'], ['الخضار والفواكه', 'بالصندوق والحمولة المبردة'], ['الحبوب والبقول', 'بالطن، بالنظافة والرطوبة'], ['المواشي الحية', 'بالرأس، بالوزن والعمر'], ['التوابل والبذور', 'بالكيس والطن']]]],
    joinTitle: 'سجّل اهتمامك بالتصدير', join: 'سجّل رقمك ونوعك، ونبلغك يوم فتح طلبات التصدير. تجار التصدير يُعتمدون بعد التحقق من سجلهم التجاري.',
    who: [['exporter', 'تاجر تصدير'], ['seller', 'تاجر أو مزارع أبيع للتصدير'], ['importer', 'مستورد خارج سوريا']] },
};
V.soon = async (k) => {
  const m = SOON[k];
  const flow = `<ol class="soonflow">${m.flow.map(([t, d], i) => `<li><span class="sn">${i + 1}</span><b>${t}</b><small>${d}</small></li>`).join('')}</ol>`;
  const roles = `<div class="soonroles">${m.roles.map(([t, sub, pts]) => `<article class="card"><h3>${t}</h3><p class="small">${sub}</p><ul>${pts.map((x) => `<li>${x}</li>`).join('')}</ul></article>`).join('')}</div>`;
  const cats = m.cats.map(([t, xs]) => `<section class="soonsec"><h2>${t}</h2><div class="sooncats">${xs.map(([n, d]) => `<div class="card"><b>${n}</b><span class="small">${d}</span></div>`).join('')}</div></section>`).join('');
  const join = `<section class="soonsec" id="soonjoin"><form class="card soonjoin" data-form="soonJoin" data-market="${k}"><h2>${m.joinTitle}</h2><p class="small">${m.join}</p>
    <label>رقم الجوال<input name="phone" inputmode="tel" dir="ltr" required placeholder="09XXXXXXXX" value="${esc(S.me?.phone || '')}"></label>
    <fieldset class="soonwho"><legend>أنا</legend>${m.who.map(([v, t], i) => `<label class="chip"><input type="radio" name="role" value="${v}" ${i ? '' : 'checked'}> ${t}</label>`).join('')}</fieldset>
    <button class="btn" type="submit">أبلغني عند الافتتاح</button></form></section>`;
  return `<section class="soonhero">${ic(m.icon)}<span class="soontag lg">قريبًا في البيزار</span><h1>${m.title}</h1><p>${m.lead}</p>
      <div class="row"><a class="btn gold" href="#/${k}" data-act="soonJump">أبلغني عند الافتتاح</a><a class="btn on-dark" href="#/auctions">ارجع إلى السوق الحالي</a></div></section>
    <section class="soonsec"><h2>${m.flowTitle}</h2>${flow}<p class="small">${m.note}</p></section>
    <section class="soonsec"><h2>لكل طرف ${k === 'export' ? 'دوره' : 'طريقته'}</h2>${roles}</section>
    ${cats}${join}`;
};

// ───────── خدمة العملاء: ما حوّله المساعد أو طلبه العميل، للمدير ومسؤول التشغيل ─────────
V.support = async () => {
  if (!can('admin', 'ops')) return `<div class="card empty">هذه الصفحة لموظفي الإدارة والتشغيل.</div>`;
  const ts = await api('GET', '/api/support');
  const open = ts.filter((t) => t.status === 'open');
  const card = (t) => `<article class="card sticket ${t.status}">
    <div class="head"><div><b>طلب رقم ${t.id}</b> <span class="tag ${t.status === 'open' ? 'warn' : 'ok'}">${t.status === 'open' ? 'بانتظار موظف' : 'تمّ'}</span>
      <div class="small">${dt(t.created_at)}${t.name ? `، ${esc(t.name)}` : ''}${t.phone ? ` <span dir="ltr" class="num">${esc(t.phone)}</span>` : ''}${t.user_id ? '' : '، زائر'}</div></div>
      ${t.status === 'open' ? `<button type="button" class="btn sm" data-act="supportDone" data-id="${t.id}">تمّ التواصل</button>` : ''}</div>
    <p class="ssum">${esc(t.summary)}</p>
    ${t.messages.length ? `<details><summary>المحادثة (${t.messages.length})</summary><div class="bzc-log static">${t.messages.map((m) => `<div class="bzm ${m.role}">${chatHtml(m.content)}</div>`).join('')}</div></details>` : ''}
  </article>`;
  const wl = await api('GET', '/api/waitlist').catch(() => []);
  const wlHtml = `<section class="soonsec"><h2>المسجّلون قبل الافتتاح</h2><div class="sooncats">${wl.map((w) => `<details class="card"><summary><b>${esc(w.name)}</b>: <span class="num">${w.total}</span></summary><p class="small">${w.by_role.map((r) => `${esc(r.name)}: <span class="num">${r.count}</span>`).join('، ')}</p>${w.people.length ? `<ul class="small">${w.people.map((p) => `<li><span dir="ltr" class="num">${esc(p.phone)}</span>، ${esc(p.role_name)}، ${dt(p.created_at)}</li>`).join('')}</ul>` : ''}</details>`).join('')}</div></section>`;
  return `<div class="head"><div><h1 class="title">خدمة العملاء</h1><p class="small">ما حوّله «الدلال» أو طلب فيه العميل موظفًا. ${open.length ? `${open.length} بانتظار التواصل.` : 'لا طلبات مفتوحة.'}</p></div></div>
    ${ts.length ? ts.map(card).join('') : '<div class="card empty">لا طلبات بعد. حين يحوّل المساعد عميلًا يصلك إشعار.</div>'}${wlHtml}`;
};

// صفحات الموقع الدعائية منفصلة عن المنصة: أي رابط فيها إلى صفحة داخلية يمر بصفحة الدخول أولًا
const gateLinks = (html) => html.replace(/href="#\/(?!site\b|login\b|register\b|forgot\b|verify\b)([^"]*)"/g, (_, rest) => `href="#/login?next=${encodeURIComponent('/' + rest)}"`);
const demoPick = (title) => (S.users.length ? `<details class="authdemo"><summary>${title}</summary><div class="authdemo-g">${S.users.map((u) => `<button type="button" class="chip" data-act="demoIn" data-id="${u.id}"><b>${esc(u.name)}</b><small>${esc(u.kind || '')}</small></button>`).join('')}</div></details>` : '');
// صفحات الدخول: لوحتان، واحدة للهوية والطمأنة وأخرى للنموذج. على الجوال تصير اللوحة الأولى شريطًا قصيرًا أعلى النموذج
const authShell = ({ panel = false, form }) => {
  const pts = panel
    ? [['shield', 'دخول برقم مسجّل عند المدير', 'لا حسابات عامة، ولا تسجيل ذاتي.'], ['slip', 'كل إجراء مسجّل باسمك', 'الاعتماد والتسويات والتوثيق في سجل لا يُعدَّل.'], ['board', 'جلسة مستقلة عن التطبيق', 'الخروج من هنا لا يمسّ حساب المستخدمين.']]
    : [['shield', 'مالك محفوظ حتى تستلم', 'يبقى الثمن في حساب الأمانات إلى أن يُسلَّم الطلب.'], ['slip', 'بالواتساب أو البريد', 'بكلمة مرور، أو برمز لمرة واحدة يصل إليك.'], ['gavel', 'عروض معتمدة', 'كل عرض يُراجع قبل نشره، والتسليم في مراكز موثوقة.']];
  return `<div class="auth2 ${panel ? 'is-panel' : ''}">
    <aside class="auth2-side" aria-label="${panel ? 'لوحة التحكم' : 'منصة البيزار'}">
      <a class="auth2-brand" href="${panel ? '#/' : '#/site'}"><span class="brandmark" aria-hidden="true">${ic('grain')}</span><span><b>البيزار</b><small>${panel ? 'لوحة التحكم' : 'سوق الأعلاف والحبوب والمواشي والزيت'}</small></span></a>
      <div class="auth2-gal" aria-hidden="true">${[['sheep', 'المواشي'], ['barley', 'الحبوب'], ['olive', 'زيت الزيتون'], ['feed', 'الأعلاف'], ['corn', 'الذرة']].map(([k, t], i) => `<figure class="g${i}"><img src="/assets/cat/${k}.webp" alt="" loading="eager"><figcaption>${t}</figcaption></figure>`).join('')}</div>
      <div class="auth2-pitch"><h2>${panel ? 'إدارة السوق من مكان واحد' : 'بِع واشترِ من مركز موثوق'}</h2>
        <p>${panel ? 'العروض والشحنات والتسويات والعقود، لموظفي البيزار في الإدارة والفروع.' : 'علف وحبوب ومواشٍ وزيت زيتون، ومشاركة في فرص الحصص، من مركز حصاد البلد في منبج.'}</p></div>
      <ul class="auth2-pts">${pts.map(([i, t, d]) => `<li><span aria-hidden="true">${ic(i)}</span><div><b>${t}</b><small>${d}</small></div></li>`).join('')}</ul>
      <p class="auth2-foot">${panel ? 'للمستخدمين: <a href="/">albizar.com</a>' : 'albizar.com · منبج، ريف حلب'}</p>
    </aside>
    <main class="auth2-main"><div class="auth2-box">${form}</div></main></div>`;
};
V.authPage = async (path) => {
  const step = !!S.auth, reg = path === '/register', forgot = path === '/forgot';
  const tabs = step || forgot ? '' : `<nav class="auth2-tabs" aria-label="الدخول أو التسجيل"><a href="#/login" class="${reg ? '' : 'on'}" ${reg ? '' : 'aria-current="page"'}>دخول</a><a href="#/register" class="${reg ? 'on' : ''}" ${reg ? 'aria-current="page"' : ''}>حساب جديد</a></nav>`;
  const R = S.reset;
  const inner = forgot ? (!R ? `<div><h1>نسيت كلمة المرور</h1><p class="lead">اكتب رقم الواتساب أو البريد المسجّل في حسابك، فنرسل لك رمزًا تضع به كلمة مرور جديدة.</p></div>
      <form class="card f" data-form="forgotCode"><label class="full">رقم الواتساب أو البريد الإلكتروني<input name="id" required autocomplete="username" placeholder="09xxxxxxxx أو name@example.com" dir="ltr" style="text-align:right"></label>
        <div class="full"><button class="btn wide">أرسل الرمز</button></div></form>
      <p class="auth2-alt"><a href="#/login">رجوع إلى الدخول</a></p>`
    : `<div><h1>ضع كلمة مرور جديدة</h1><p class="lead">${R.channel === 'whatsapp' ? 'أرسلنا الرمز عبر <b>واتساب</b> إلى' : R.channel === 'email' ? 'أرسلنا الرمز إلى' : R.channel?.startsWith('demo') ? 'رمز التجربة لـ' : 'أرسلنا الرمز برسالة نصية إلى'} <b dir="ltr">${esc(R.id)}</b>. <button type="button" class="btn sm ghost" data-act="forgotBack">غيّر</button></p></div>
      <form class="card f" data-form="forgotSet">${R.demo ? `<p class="full tag warn" style="margin:0">وضع تجريبي: لا رسائل الآن، ورمزك <b class="num" dir="ltr">${esc(R.demo)}</b></p>` : ''}
        <label class="full">الرمز<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code" dir="ltr" style="text-align:center;font-size:22px;letter-spacing:6px" value="${R.demo ? esc(R.demo) : ''}"></label>
        <label class="full">كلمة المرور الجديدة<span class="pwbox"><input name="password" type="password" required minlength="8" maxlength="72" autocomplete="new-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label><label class="full">أعد كتابتها<span class="pwbox"><input name="password2" type="password" required minlength="8" maxlength="72" autocomplete="new-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label>
        <div class="full"><button class="btn wide">احفظ وادخل</button></div><p class="full small muted" style="margin:0">بعد الحفظ تخرج كل الأجهزة الأخرى من حسابك.</p></form>`)
    : step || reg ? await V.register()
    : S.loginMode === 'code' ? `<div><h1>ادخل برمز</h1><p class="lead">اكتب رقم الواتساب أو البريد، فيصلك رمز من 6 أرقام.</p></div>
      <form class="card f" data-form="loginPhone"><label class="full">رقم الواتساب أو البريد الإلكتروني<input name="phone" required autocomplete="username" placeholder="09xxxxxxxx أو name@example.com" dir="ltr" style="text-align:right"></label>
        <div class="full"><button class="btn wide">أرسل رمز الدخول</button></div></form>
      <p class="auth2-alt"><button type="button" class="linkbtn" data-act="loginMode" data-id="password">ادخل بكلمة المرور</button></p>`
    : `<div><h1>أهلًا بعودتك</h1><p class="lead">ادخل برقم الواتساب أو البريد الإلكتروني وكلمة المرور.</p></div>
      <form class="card f" data-form="loginPassword"><label class="full">رقم الواتساب أو البريد الإلكتروني<input name="id" required autocomplete="username" placeholder="09xxxxxxxx أو name@example.com" dir="ltr" style="text-align:right"></label>
        <label class="full">كلمة المرور<span class="pwbox"><input name="password" type="password" required minlength="8" maxlength="72" autocomplete="current-password" dir="ltr"><button type="button" class="pweye" data-act="pwEye" aria-label="أظهر كلمة المرور">أظهر</button></span></label>
        <div class="full auth2-row"><a href="#/forgot">نسيت كلمة المرور؟</a><button type="button" class="linkbtn" data-act="loginMode" data-id="code">ادخل برمز بدلًا منها</button></div>
        <div class="full"><button class="btn wide">ادخل</button></div></form>
      <p class="auth2-alt">ليس لديك حساب؟ <a href="#/register">أنشئ حسابًا في دقيقة</a></p>`;
  const form = `${S.next ? '<p class="auth2-note">ادخل أولًا، ثم نكمل إلى الصفحة التي طلبتها.</p>' : ''}${tabs}<div class="auth2-form">${inner}</div>
    ${step || forgot ? '' : demoPick('وضع تجريبي: ادخل بحساب جاهز')}
    <p class="auth2-legal">بدخولك توافق على شروط استخدام البيزار. لن نرسل لك إعلانات على جوالك أو بريدك.</p>`;
  return authShell({ form });
};
// لوحة التحكم: صفحة دخول مستقلة للموظفين والإدارة
V.panelLogin = async () => {
  const staff = (await V.staff()).replace(/<p class="small muted">لست موظفًا؟[\s\S]*?<\/p>\s*$/, '').replace('<h1>دخول لوحة التحكم</h1>', '<h1>دخول لوحة التحكم</h1>');
  return authShell({ panel: true, form: `<div class="auth2-form">${staff}</div>${demoPick('وضع تجريبي: ادخل بحساب موظف')}
    <p class="auth2-legal">هذه الصفحة لموظفي البيزار والإدارة فقط. حسابات المستخدمين تدخل من <a href="/">albizar.com</a>.</p>` });
};

async function route() {
  const h = (location.hash || '#/').slice(1);
  const m = (re) => re.exec(h);
  let view, x;
  const path = h.split('?')[0], qs = new URLSearchParams(h.split('?')[1] || '');
  // لوحة التحكم: لا شيء قبل دخول الموظف، ولا صفحات الموقع الدعائية
  if (PANEL && !S.me) { document.body.classList.add('site', 'auth'); app.innerHTML = await V.panelLogin(); chrome(); return; }
  if (PANEL && (path === '/' || path === '/site' || path.startsWith('/site/') || path === '/login' || path === '/register' || path === '/forgot' || path === '/staff')) { location.replace(phone.matches ? '#/ops' : '#/admin'); return; }
  // تطبيق المستخدمين: الموظفون يدخلون من لوحة التحكم، والزائر يرى الموقع وصفحتي الدخول والتسجيل فقط
  if (!PANEL && path === '/staff') { location.replace('/admin'); return; }
  const OPEN = path === '/site' || path.startsWith('/site/') || path === '/login' || path === '/register' || path === '/forgot' || path.startsWith('/verify');
  if (!PANEL && !S.me && !OPEN) { if (path === '/' || path === '') location.replace('#/site'); else { S.next = '#' + h; location.replace('#/login'); } return; }
  if (path === '/login') { if (qs.get('next')) S.next = '#' + qs.get('next'); if (S.me) { const nx = S.next || '#/'; S.next = null; location.replace(nx); return; } }
  const auth = (path === '/login' || path === '/forgot' || path === '/register') && !S.me;
  const site = h === '/site' || h.startsWith('/site/') || auth;
  document.body.classList.toggle('site', site); document.body.classList.toggle('auth', auth);
  if (auth) view = V.authPage(path);
  else if (h.startsWith('/site/')) view = ({ '/site/grow': V.promoGrow, '/site/auto': V.promoAuto, '/site/pick': V.promoPick, '/site/rewards': V.promoRewards, '/site/market': V.webMarket, '/site/livestock': V.webLivestock, '/site/oil': V.webOil, '/site/feed': V.webFeed, '/site/requests': V.webRequests, '/site/prices': V.webPrices, '/site/opps': V.webOpps }[h] || V.site)();
  else if (site) view = V.site();
  else if (h === '/') view = V.home();
  else if (h === '/auctions') view = V.auctions();
  else if (h === '/auctions/new') view = V.auctionNew();
  else if (h === '/livestock') view = V.livestock();
  else if (h === '/oil') view = V.oil();
  else if (h === '/oil/new') view = V.oilNew();
  else if (h === '/livestock/new') view = V.livestockNew();
  else if ((x = m(/^\/auctions\/(\d+)$/))) view = V.auction(x[1]);
  else if (h === '/opps') view = V.opps();
  else if (h === '/record') view = V.record();
  else if ((x = m(/^\/opps\/(\d+)$/))) view = V.opp(x[1]);
  else if (h === '/mine') view = V.mine();
  else if (h === '/supply') view = isStaff() ? V.supply() : V.requests(); // للمستخدم صفحة طلب واحدة؛ توريد المنصة للموظفين
  else if (h === '/admin') view = V.admin();
  else if (h === '/feed') view = V.feed();
  else if (h === '/feed/mix') view = V.feedMix();
  else if (h === '/farm') view = V.farm();
  else if (h === '/credit') view = V.credit();
  else if (h === '/register') view = V.register();
  else if (h === '/staff') view = V.staff();
  else if (h === '/urgent') view = V.urgent();
  else if (h === '/requests') view = V.requests();
  else if (h === '/requests/new') view = V.requestNew();
  else if ((x = m(/^\/requests\/(\d+)$/))) view = V.request(x[1]);
  else if (h === '/notifications') view = V.notifications();
  else if (h === '/account/delete') view = V.accountDelete();
  else if ((x = m(/^\/print\/order\/(\d+)$/))) view = V.printOrder(x[1]);
  else if ((x = m(/^\/print\/payout\/(\d+)$/))) view = V.printPayout(x[1]);
  else if ((x = m(/^\/print\/share\/(\d+)$/))) view = V.printShare(x[1]);
  else if ((x = m(/^\/print\/vet\/opp\/(\d+)$/))) view = V.printVet(null, x[1]);
  else if ((x = m(/^\/print\/contract\/(\d+)$/))) view = V.printContract(x[1]);
  else if (h === '/notary') view = V.notary();
  else if ((x = m(/^\/print\/vet(?:\/(\d+))?$/))) view = V.printVet(x[1]);
  else if ((x = m(/^\/print\/cert\/(\d+)$/))) view = V.printCert(x[1]);
  else if ((x = m(/^\/print\/asset\/(\d+)$/))) view = V.printAsset(x[1]);
  else if ((x = m(/^\/print\/brochure\/(\d+)$/))) view = V.printBrochure(x[1]);
  else if ((x = m(/^\/print\/proj\/(\d+)$/))) view = V.printProj(x[1]);
  else if ((x = m(/^\/verify(?:\/([A-Za-z0-9]+))?$/))) view = V.verify(x[1]);
  else if ((x = m(/^\/print\/statement(?:\/(\d{4}-\d{2}))?$/))) view = V.printStatement(x[1]);
  else if ((x = m(/^\/review\/(\d+)$/))) view = V.review(x[1]);
  else if (h === '/ops') view = V.ops();
  else if (h === '/make') view = V.make();
  else if (h.startsWith('/pay/')) view = V.pay(+h.slice(5));
  else if (h === '/more') view = V.more();
  else if (h === '/prices') view = V.prices();
  else if (h === '/fees') view = V.fees();
  else if (h === '/book') view = V.book();
  else if (h === '/team' || h === '/experts') view = V.team();
  else if ((x = m(/^\/team\/(sec|vet|agri|dallal)$/))) { view = V.team(); setTimeout(() => $('#bzc') && chatOpen(true, x[1]), 400); }
  else if (h === '/pharmacy') view = V.pharmacy();
  else if (h === '/calendar') view = V.calendar();
  else if (h === '/live') view = V.live();
  else if (h === '/byproducts') view = V.byproducts();
  else if (h === '/group') view = V.group();
  else if (h === '/services') view = V.services();
  else if (h === '/herd') view = V.herd();
  else if (h === '/warehouse') view = V.warehouse();
  else if (h === '/sacrifice') view = V.sacrifice();
  else if (h === '/support') view = V.support();
  else if (h === '/veg' || h === '/fruits' || h === '/export') view = V.soon(h.slice(1));
  else if (h === '/account') view = V.account();
  else if (h === '/account/listings') view = V.myListings();
  else if (h === '/account/profile') view = V.profile();
  else if (h === '/scenario') view = V.scenario();
  else view = Promise.resolve('<div class="card empty">الصفحة غير موجودة</div>');
  try { app.innerHTML = site ? gateLinks(await view) : await view; { const pf = $('form[data-form="promoCalc"]'); if (pf) promoCalc(pf); } if (phone.matches) cardTables(); const sq = app.querySelector('[data-search]'); if (sq?.value) sq.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { app.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
  chrome(); tick(); previewShares();
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

// معاينة المبلغ والنسبة قبل التأكيد
function previewShares() {
  const f = $('form[data-form="reserve"]'); if (!f || !S.opp) return;
  const n = Math.min(Math.max(0, parseInt(f.shares.value || '0', 10)), S.opp.available_shares);
  $('#tkTotal').innerHTML = money(n * +f.dataset.price, f.dataset.cur);
  $('#tkPct').textContent = nf.format((n / +f.dataset.total) * 100) + '%';
  $('#sgWrap').innerHTML = shareGrid(S.opp, { lg: true, pick: n });
}
document.addEventListener('input', (e) => {
  if (e.target.closest('form[data-form="reserve"]')) previewShares();
  { const sf = e.target.closest('form[data-form="salamReq"]'); if (sf) $('#farmSum').textContent = `${[0, 1, 2, 3].reduce((t, i) => t + (+sf[`uv${i}`].value || 0), 0).toLocaleString('en-US')} $`; }
  { const mf = e.target.closest('form[data-form="feedMix"]'); if (mf) mf.querySelectorAll('.mixg label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked)); }
  { const pf = e.target.closest('form[data-form="promoCalc"]'); if (pf) { promoCalc(pf); pf.querySelectorAll('.gc-models .chip').forEach((c) => c.classList.toggle('on', c.querySelector('input').checked)); } }
  const bf = e.target.closest('form[data-form="buy"]'); if (bf && bf.dataset.basis !== 'lot') $('#buyTotal').innerHTML = money(Math.round(+bf.dataset.price * (parseFloat(bf.q.value) || 0)), bf.dataset.cur);
  const ff = e.target.closest('form[data-form="feedReserve"]'); if (ff) { const t = (parseInt(ff.bags.value, 10) || 0) * +ff.dataset.price, cr = ff.pay?.value === 'credit'; $('[data-feed-total]', ff).innerHTML = cr ? `بالأجل ${money(Math.round((t * (10000 + +ff.dataset.mk)) / 10000), ff.dataset.cur)}` : money(t, ff.dataset.cur); }
  if (e.target.id === 'opsSearch') { S.ops.q = e.target.value.trim(); $('#opsList').innerHTML = opsList(); }
  const bid = e.target.closest('form[data-form="bid"]'); if (bid) { $('.confirm', bid).hidden = true; delete bid.dataset.reviewed; $('button', bid).textContent = 'راجع المزايدة'; }
});
document.addEventListener('change', async (e) => {
  if (e.target.matches('[data-sell]')) { S.sellMode = e.target.value; route(); return; }
  if (e.target.matches('[data-live]')) { S.liveMode = e.target.value; route(); return; }
  if (e.target.matches('[data-oilmode]')) { S.oilMode = e.target.value; route(); return; }
  if (e.target.matches('[data-paym]')) { S.payM = e.target.value; route(); return; }
  if (e.target.matches('[data-rqnew]')) { S.rqNew = e.target.value; route(); return; }
  if (e.target.matches('[data-change="svGov"]')) { S.svGov = e.target.value || null; route(); return; }
  if (e.target.matches('[data-change="gdGov"]')) { S.gdGov = e.target.value || null; route(); return; }
  if (e.target.matches('[data-change="calGov"]')) { S.calGov = e.target.value || null; route(); return; }
  if (e.target.matches('[data-change="phGov"]')) { S.phGov = e.target.value || null; route(); return; }
  if (e.target.matches('[data-change="teamAutoLearn"]')) { run(() => api('POST', '/api/team/autolearn', { mode: e.target.value }), 'حُفظ وضع الإصلاح الذاتي.'); return; }
  if (e.target.id === 'userSel' || e.target.matches('[data-usersel]')) {
    try { e.target.value ? await api('POST', '/api/login', { user_id: +e.target.value }) : await api('POST', '/api/logout'); await refreshMe(); if (!S.me && !PANEL) location.hash = '#/site'; route(); } catch (err) { toast(err.message, true); }
  }
  const sf = e.target.closest('#shipNew'); if (sf && e.target.name === 'category') { $('#shipUnit').textContent = SHIP_UNIT[e.target.value]; sf.qty.step = e.target.value === 'grain' ? '0.001' : '1'; sf.qty.min = sf.qty.step; }
});

async function run(fn, okMsg, after) {
  try { const out = await fn(); await refreshMe(); if (okMsg) toast(okMsg); if (after) after(out); else route(); return out; }
  catch (e) { toast(e.message, true); if (['AUCTION_CLOSED', 'BID_TOO_LOW', 'SOLD_OUT', 'HOLD_EXPIRED'].includes(e.code)) route(); }
}
// مدة الفيديو قبل الرفع، حتى لا يُرفع ملف طويل ثم يُرفض. الخادم يتحقق منها أيضًا
const videoDuration = (file) => new Promise((res) => { const v = document.createElement('video'), u = URL.createObjectURL(file), done = (x) => { URL.revokeObjectURL(u); res(x); }; v.preload = 'metadata'; v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : null); v.onerror = () => done(null); setTimeout(() => done(null), 8000); v.src = u; });
const hours = (f) => +f.hours.value * 3600 * 1000;
const asBody = (f) => ({ name: f.name.value, cert_no: f.cert_no.value, phone: f.phone.value, governorate: f.governorate.value, area: f.area.value, kinds: f.kinds.value,
  user_id: f.user_id.value ? +f.user_id.value : null, active: f.active.checked, note: f.note.value });
const milli = (v) => Math.round(parseFloat(v) * 1000);

const upFiles = async (url, files, btn, label) => { let i = 0; for (const file of files) { btn.textContent = `يرفع ${++i} من ${files.length}`; let r; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }); } catch { throw new Error('انقطع الاتصال أثناء الرفع. أعد المحاولة.'); } const j = await r.json(); if (!j.ok) throw new Error(`${file.name}: ${j.message}`); } btn.textContent = label; };
const FORMS = {
  verifyCert: (f) => { location.hash = `#/verify/${encodeURIComponent(f.code.value.replace(/\s+/g, '').toUpperCase())}`; },
  adocUp: (f) => { const btn = $('button', f); btn.disabled = true; const file = f.file.files[0];
    return run(async () => {
      const q = new URLSearchParams({ kind: f.kind.value, no: f.no.value.trim(), issuer: f.issuer.value.trim(), date: f.date.value, weight: f.weight.value });
      let r; try { r = await fetch(`/api/auctions/${f.dataset.id}/docs?${q}`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }); } catch { throw new Error('انقطع الاتصال أثناء الرفع. أعد المحاولة.'); }
      const j = await r.json(); if (!j.ok) throw new Error(j.message);
    }, 'رُفعت الوثيقة.').finally(() => { btn.disabled = false; }); },
  vetUp: (f) => { const btn = $('button', f); btn.disabled = true; return run(() => upFiles(`/api/handovers/${f.dataset.id}/file?tag=vet`, [...f.files.files], btn, 'ارفع صورة الشهادة'), 'رُفعت صورة الشهادة البيطرية.').finally(() => { btn.disabled = false; btn.textContent = 'ارفع صورة الشهادة'; }); },
  deliverOrder: (f) => { const files = [...f.files.files], btn = $('button', f); btn.disabled = true;
    return run(async () => {
      const r = await api('POST', `/api/orders/${f.dataset.id}/deliver`, { code: f.code.value.trim(), qty_milli: f.qty ? Math.round(parseFloat(f.qty.value) * 1000) : undefined, weight_milli: f.kg.value ? Math.round(parseFloat(f.kg.value) * 1000) : undefined, note: f.note.value.trim(), no_code_reason: f.nocode?.value.trim() || undefined,
        vet_cert_no: f.vno?.value.trim() || undefined, vet_name: f.vname?.value.trim() || undefined, vet_date: f.vdate?.value || undefined });
      if (f.vfile?.files.length) await upFiles(`/api/handovers/${r.handover_id}/file?tag=vet`, [...f.vfile.files], btn, 'سجّل التسليم');
      await upFiles(`/api/handovers/${r.handover_id}/file`, files, btn, 'سجّل التسليم');
    }, 'سُجّل التسليم. يُحوَّل الثمن للبائع حين يؤكد المشتري، أو بعد 24 ساعة إن لم يعترض.').finally(() => { btn.disabled = false; btn.textContent = 'سجّل التسليم'; }); },
  disputeNew: (f) => { const files = [...f.files.files], btn = $('button', f); btn.disabled = true;
    return run(async () => { const r = await api('POST', `/api/orders/${f.dataset.id}/dispute`, { reason: f.reason.value.trim() }); await upFiles(`/api/disputes/${r.id}/file`, files, btn, 'أرسل الاعتراض'); },
      'وصل اعتراضك للإدارة، وأُوقف تحويل المبلغ.').finally(() => { btn.disabled = false; btn.textContent = 'أرسل الاعتراض'; }); },
  disputeFiles: (f) => { const btn = $('button', f); btn.disabled = true; return run(() => upFiles(`/api/disputes/${f.dataset.id}/file`, [...f.files.files], btn, 'أضف صورًا'), 'أُضيفت الصور.').finally(() => { btn.disabled = false; btn.textContent = 'أضف صورًا'; }); },
  disputeResolve: (f) => run(() => api('POST', `/api/disputes/${f.dataset.id}/resolve`, { decision: f.decision.value, refund: f.decision.value === 'partial' ? Math.round(parseFloat(f.refund.value) * 100) : undefined, note: f.note.value.trim() }), 'حُسم الاعتراض.'),
  proofNew: (f) => { const files = [...f.files.files], btn = $('button', f); btn.disabled = true;
    return run(async () => {
      const p = await api('POST', `/api/opportunities/${f.dataset.id}/proofs`, { kind: f.kind.value, title: f.title.value.trim(), note: f.note.value.trim(), count: f.count.value, weight_kg: f.weight_kg.value });
      let i = 0;
      for (const file of files) { btn.textContent = `يرفع ${++i} من ${files.length}`; let r; try { r = await fetch(`/api/proofs/${p.id}/file`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }); } catch { throw new Error('انقطع الاتصال أثناء الرفع. التحديث نُشر، أعد رفع الملفات.'); } const j = await r.json(); if (!j.ok) throw new Error(`${file.name}: ${j.message}`); }
    }, 'نُشر التحديث ووصل إشعاره للمشاركين.').finally(() => { btn.disabled = false; btn.textContent = 'انشر التحديث'; }); },
  buyShares: (f) => { f.dataset.idem ||= uuid(); return run(() => api('POST', `/api/share-listings/${f.dataset.id}/buy`, { shares: +f.shares.value, idem: f.dataset.idem }), 'اشتريت الحصص، ووصلك الإيصال.'); },
  sellShares: (f) => run(() => api('POST', `/api/opportunities/${f.dataset.id}/listings`, { shares: +f.shares.value, price: toMinor(f.price.value) }), 'عُرضت حصصك للبيع.'),
  planNew: (f) => run(() => api('POST', '/api/invest-plans', { amount: toMinor(f.amount.value), day: +f.day.value, kind: f.kind.value }), 'بدأت خطة الاستثمار الشهري.'),
  fatSet: (f) => run(() => api('POST', `/api/opportunities/${f.dataset.id}/fatten`, { target_adg_g: f.target_adg_g.value, target_fcr: f.target_fcr.value, allow_mort_pct: f.allow_mort_pct.value, excess_cover: f.excess_cover.value, insurer: f.insurer.value, policy_no: f.policy_no.value }), 'حُفظت أهداف التسمين وقاعدة النفوق.'),
  fatFeed: (f) => { f.dataset.idem ||= uuid(); return run(() => api('POST', `/api/opportunities/${f.dataset.id}/feed`, { kg: +f.kg.value, cost: f.cost.value ? toMinor(f.cost.value) : null, note: f.note.value, idem: f.dataset.idem }), 'سُجّل العلف.'); },
  fatDeath: (f) => { if (!confirm('تسجيل النفوق يُبلغ كل المشاركين ويطبّق قاعدة التعويض. متابعة؟')) return; f.dataset.idem ||= uuid(); return run(() => api('POST', `/api/opportunities/${f.dataset.id}/deaths`, { heads: +f.heads.value, cause: f.cause.value, vet_name: f.vet_name.value, tags: f.tags.value, salvage: f.salvage.value ? toMinor(f.salvage.value) : null, idem: f.dataset.idem }), 'سُجّل النفوق وأُبلغ المشاركون.'); },
  fatIns: (f) => run(() => api('POST', `/api/opp-credits/${f.dataset.id}/receive`, { amount: toMinor(f.amount.value) }), 'سُجّل استلام تعويض التأمين.'),
  feedMix: (f) => run(async () => { const b = { goal: f.goal.value, heads: +f.heads.value, age_months: f.age_months.value, weight_kg: f.weight_kg.value, center_id: +f.center_id.value };
    S.mixIn = b; try { localStorage.setItem('bzMix', JSON.stringify(b)); } catch {} S.mixOut = await api('POST', '/api/feed/mix', b); route(); }, null, () => {}),
  salamReq: (f) => { const uses = [0, 1, 2, 3].map((i) => [f[`ul${i}`].value.trim(), toMinor(f[`uv${i}`].value || 0)]).filter(([l, v]) => l && v > 0);
    return run(() => api('POST', '/api/salam/requests', { village: f.village.value, crop: f.crop.value, area_dunum: +f.area.value, yield_kg_dunum: f.yield.value ? +f.yield.value : null, amount: uses.reduce((t, [, v]) => t + v, 0), uses, guarantee: f.guarantee.value, note: f.note.value }), 'أُرسل طلبك. يصلك إشعار بعد المراجعة.'); },
  salamCreate: (f) => run(async () => { const r = await api('POST', '/api/salam', { request_id: f.dataset.req ? +f.dataset.req : null, farmer_name: f.farmer_name.value, village: f.village.value, crop: f.crop.value, area_dunum: f.area.value ? +f.area.value : null, yield_kg_dunum: f.yield.value ? +f.yield.value : null,
    qty_tons: +f.qty.value, unit_price: toMinor(f.unit_price.value), est_sale_unit: f.est.value ? toMinor(f.est.value) : null, shares_total: +f.shares.value, delivery_from: Date.parse(f.from.value), delivery_to: Date.parse(f.to.value) + 86_399_000, delivery_place: f.place.value,
    grade: f.grade.value, guarantee_kind: f.gk.value, guarantee_note: f.gn.value, uses: JSON.parse(f.uses.value || '[]'), publish: f.publish.checked }); S.salamDraft = null; location.hash = `#/opps/${r.id}`; }, 'أُنشئت فرصة السلم.', () => {}),
  salamDeliver: (f) => run(() => api('POST', `/api/opportunities/${f.dataset.id}/salam/deliver`, { gross_kg: +f.gross.value, tare_kg: +f.tare.value, grade_note: f.note.value }), 'سُجّل التسليم وأُبلغ المشاركون. أرفق صورة وصل الميزان في «إثبات الأصل».'),
  salamSettle: (f) => { f.dataset.idem ||= uuid(); return run(() => api('POST', `/api/opportunities/${f.dataset.id}/salam/settle`, { amount: toMinor(f.amount.value), by: f.by.value, idem: f.dataset.idem }), 'سُجّل ردّ ثمن النقص.'); },
  stratNew: (f) => run(() => api('POST', `/api/opportunities/${f.dataset.id}/strategies`, { label: f.label.value, description: f.description.value, hold_days: f.hold_days.value ? +f.hold_days.value : null,
    est_sale: Math.round(parseFloat(f.est_sale.value) * 100), est_expenses: Math.round(parseFloat(f.est_expenses.value) * 100), is_default: f.is_default.checked }), 'أُضيفت الخطة.'),
  oppLink: (f) => run(() => api('POST', `/api/opportunities/${f.dataset.id}/price-link`, f.item.value ? { bulletin_item_id: +f.item.value, value_units_milli: Math.round(parseFloat(f.units.value) * 1000) } : { bulletin_item_id: null }), 'حُفظ الربط بالنشرة.'),
  soonJoin: (f) => run(async () => { const r = await api('POST', '/api/waitlist', { market: f.dataset.market, phone: f.phone.value.trim(), role: f.role.value }); f.innerHTML = `<h2>${r.again ? 'رقمك مسجّل من قبل' : 'سجّلنا رقمك'}</h2><p>نرسل لك رسالة يوم افتتاح ${esc(r.market)}. ${r.again ? 'وحدّثنا نوعك.' : ''}</p>`; }, null, () => {}),
  siteSearch: (f) => { S.mktQ = f.q.value.trim(); location.hash = '#/auctions'; },
  bulPrices: (f) => { const prices = [...f.querySelectorAll('input[data-old]:not([data-edit])')].filter((i) => i.value && +i.value !== +i.dataset.old).map((i) => ({ id: +i.dataset.id, price: Math.round(+i.value) }));
    const edits = {}; for (const i of f.querySelectorAll('input[data-edit]')) if (i.value.trim() && i.value.trim() !== i.dataset.old) (edits[i.dataset.id] ||= {})[i.dataset.edit] = i.value.trim();
    const ne = Object.keys(edits).length;
    if (!prices.length && !ne) { toast('لم يتغير شيء.'); return; }
    run(async () => { for (const [id, b] of Object.entries(edits)) await api('POST', `/api/admin/bulletin/items/${id}`, b); if (prices.length) await api('POST', '/api/admin/bulletin/prices', { prices }); },
      [prices.length ? `نُشرت أسعار اليوم (${prices.length})` : '', ne ? `عُدّل ${ne} صنفًا` : ''].filter(Boolean).join('، ') + '.'); },
  bulItemAdd: (f) => run(() => api('POST', '/api/admin/bulletin/items', { market_id: +f.dataset.market, name: f.name.value, category: f.category.value, unit: f.unit.value, price: Math.round(+f.price.value) }), 'أُضيف الصنف إلى النشرة.'),
  bulMarketAdd: (f) => run(() => api('POST', '/api/admin/bulletin/markets', { name: f.name.value, governorate: f.governorate.value }), 'أُضيف السوق.'),
  bulMarketGov: (f) => run(() => api('POST', `/api/admin/bulletin/markets/${f.dataset.id}`, { governorate: f.gov.value }), 'حُفظت محافظة السوق.'),
  requestNew: (f) => run(() => api('POST', '/api/requests', { category: f.dataset.cat, species: f.species?.value, oil_grade: f.oil_grade?.value, oil_age: f.oil_age?.value || null, product: f.product.value.trim(), quantity_milli: Math.round(parseFloat(f.qty.value) * 1000), unit: f.unit.value,
    bag_kg: f.bag_kg?.value ? +f.bag_kg.value : null, center_id: +f.center_id.value, max_price: f.max_price.value ? toMinor(f.max_price.value) : null, days: +f.days.value, note: f.note.value.trim(), repeat_weekly: f.weekly.checked }), null, (r) => { toast(`نُشر طلبك ووصل إلى ${r.notified} بائعًا.`); location.hash = `#/requests/${r.id}`; }),
  rqOffer: (f) => run(() => api('POST', `/api/requests/${f.dataset.id}/offer`, { price: toMinor(f.price.value), quantity_milli: Math.round(parseFloat(f.qty.value) * 1000), note: f.note.value.trim() }), 'أُرسل عرضك إلى صاحب الطلب.'),
  centerHours: (f) => run(() => api('POST', `/api/feed/centers/${f.dataset.id}/hours`, { open_24h: f.all24.checked, open_from: f.from.value, open_to: f.to.value }), 'حُفظت ساعات المركز.'),
  trSettings: (f) => run(() => api('POST', '/api/transport/settings', { mode: f.mode.value, rate_km: toMinor(f.rate_km.value) }), 'حُفظ أساس أجرة النقل.'),
  village: (f) => run(() => api('POST', '/api/transport/villages', { id: f.dataset.id ? +f.dataset.id : undefined, name: f.name.value.trim(), center_id: +f.center_id.value, fee_head: toMinor(f.fee_head.value), fee_bag: toMinor(f.fee_bag.value), fee_ton: toMinor(f.fee_ton.value), distance_km: Math.round(+f.distance_km.value), fee_trip: toMinor(f.fee_trip.value), active: f.active ? f.active.checked : true }), 'حُفظت القرية وتعرفتها.'),
  delivery: (f) => { const [c, v] = (f.dest.value || '|').split('|'); return run(() => api('POST', `/api/orders/${f.dataset.id}/delivery`, { center_id: c ? +c : null, village_id: v ? +v : null }), 'حُفظت طريقة الاستلام.'); },
  route: (f) => run(() => api('POST', '/api/transport/routes', { id: f.dataset.id ? +f.dataset.id : undefined, from_gov: f.from_gov.value, to_gov: f.to_gov.value, fee_head: toMinor(f.fee_head.value), fee_bag: toMinor(f.fee_bag.value), fee_ton: toMinor(f.fee_ton.value), distance_km: Math.round(+f.distance_km.value), fee_trip: toMinor(f.fee_trip.value), active: f.active ? f.active.checked : true }), 'حُفظ خط النقل وتعرفته.'),
  staffCode: async (f) => { try { const r = await api('POST', '/api/staff/code', { phone: f.phone.value }); S.staffPhone = f.phone.value.trim(); S.staffDemo = r.demo_code || null; route(); } catch (e) { toast(e.message, true); } },
  staffLogin: async (f) => { try { await api('POST', '/api/staff/login', { phone: S.staffPhone, code: f.code.value.trim() }); S.staffPhone = S.staffDemo = null; S.users = await api('GET', '/api/demo-users'); await refreshMe(); toast('أهلًا بك.'); location.hash = phone.matches ? '#/ops' : '#/admin'; } catch (e) { toast(e.message, true); } },
  branchNew: (f) => run(() => api('POST', '/api/branches', { name: f.name.value.trim(), governorate: f.governorate.value, address: f.address.value.trim(), phone: f.phone.value.trim() }), 'أُنشئ الفرع.'),
  staffNew: (f) => run(() => api('POST', '/api/admin/staff', { name: f.name.value.trim(), phone: f.phone.value.trim(), role: f.role.value, branch_id: f.branch_id ? (f.branch_id.value ? +f.branch_id.value : null) : null }), 'أُضيف الموظف. يدخل من صفحة دخول الموظفين.'),
  userBranch: (f) => run(() => api('POST', `/api/admin/users/${f.dataset.id}/branch`, { branch_id: f.branch_id.value ? +f.branch_id.value : null }), 'نُقل الموظف.'),
  centerBranch: (f) => run(() => api('POST', `/api/feed/centers/${f.dataset.id}/branch`, { branch_id: f.branch_id.value ? +f.branch_id.value : null }), 'أُسند المركز إلى الفرع.'),
  userRole: (f) => run(() => api('POST', `/api/admin/users/${f.dataset.id}/role`, { role: f.role.value }), 'حُفظ الدور.'),
  weigh: (f) => run(() => api('POST', `/api/orders/${f.dataset.id}/weight`, { weight_milli: Math.round(parseFloat(f.kg.value) * 1000) }), 'سُجّل الوزن وحُسب الإجمالي.'),
  fxRate: (f) => run(async () => { await api('POST', '/api/fx', { rate: Math.round(parseFloat(f.rate.value) * 100), visible: f.visible.checked }); S.fx = await api('GET', '/api/fx'); }, 'حُفظ سعر الصرف.'),
  accountDelete: async (f) => { try { await api('POST', '/api/account/delete', { confirm: f.confirm.value }); toast('حُذف حسابك.'); location.hash = '#/'; await refreshMe(); S.users = await api('GET', '/api/demo-users'); route(); } catch (e) { toast(e.message || 'تعذّر الحذف.'); } },
  mediaUp: (f) => { const files = [...f.files.files], btn = $('button', f); btn.disabled = true; return run(async () => { let i = 0; for (const file of files) if (file.type.startsWith('video/')) { const secs = await videoDuration(file); if (secs != null && secs > +f.dataset.vmax + 0.5) throw new Error(`${file.name}: مدة الفيديو ${Math.ceil(secs)} ثانية، والحد ${f.dataset.vmax} ثانية. قصّه ثم ارفعه.`); } for (const file of files) { btn.textContent = `يرفع ${++i} من ${files.length}`; let r; try { r = await fetch(`/api/auctions/${f.dataset.id}/media`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }); } catch { throw new Error('انقطع الاتصال أثناء الرفع. أعد المحاولة.'); } const j = await r.json(); if (!j.ok) throw new Error(`${file.name}: ${j.message}`); } }, 'رُفعت الملفات.').finally(() => { btn.disabled = false; btn.textContent = 'ارفع'; }); },
  videoMax: (f) => run(() => api('POST', '/api/media/settings', { video_max_s: +f.secs.value }), 'حُفظت مدة الفيديو.'),
  myLocation: (f) => run(() => api('POST', '/api/me/location', { governorate: f.governorate.value || null, village_id: f.village_id.value ? +f.village_id.value : null }), 'حُفظت منطقتك.'),
  rate: (f) => run(() => api('POST', `/api/orders/${f.dataset.id}/rate`, { stars: +f.stars.value, comment: f.comment.value.trim() }), 'شكرًا، سُجّل تقييمك.'),
  mediaReview: (f) => run(() => api('POST', '/api/media/review', { on: f.on.checked }), 'حُفظ.'),
  homeSearch: (f) => { S.mktQ = f.q.value.trim(); S.mkt = 'all'; S.mktCat = 'all'; location.hash = '#/auctions'; },
  profile: (f) => run(async () => { await api('POST', '/api/me/profile', { name: f.name.value, account_type: f.account_type?.value }); await api('POST', '/api/me/location', { governorate: f.governorate.value || null, village_id: f.village_id.value ? +f.village_id.value : null }); S.users = await api('GET', '/api/demo-users'); }, 'حُفظت بياناتك.', () => (location.hash = '#/account')),
  xUp: (f) => { const files = [...f.files.files], btn = $('button', f); btn.disabled = true; return run(async () => { let i = 0; for (const file of files) { btn.textContent = `يرفع ${++i} من ${files.length}`; let r; try { r = await fetch(`/api/xfiles/${f.dataset.type}/${f.dataset.id}?note=${encodeURIComponent(f.note.value || '')}`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }); } catch { throw new Error('انقطع الاتصال أثناء الرفع. أعد المحاولة.'); } const j = await r.json(); if (!j.ok) throw new Error(`${file.name}: ${j.message}`); } }, 'رُفعت الملفات.').finally(() => { btn.disabled = false; }); },
  sacProg: (f) => run(() => api('POST', `/api/sacrifice/programs${f.dataset.id ? `/${f.dataset.id}` : ''}`, { kind: f.kind.value, title: f.title.value, currency: f.currency.value, booking_until: dateMs(f.booking_until.value), event_date: dateMs(f.event_date.value), installments: +f.installments.value, active: f.active.checked, note: f.note.value }), 'حُفظ البرنامج.'),
  sacOpt: (f) => run(() => api('POST', `/api/sacrifice/options${f.dataset.id ? `/${f.dataset.id}` : ''}`, { program_id: +f.dataset.pid, label: f.label.value, price: toMinor(f.price.value), stock: f.stock.value === '' ? null : +f.stock.value, active: f.active.checked }), 'حُفظ الخيار.'),
  sacBook: (f) => run(() => api('POST', '/api/sacrifice/book', { option_id: +f.option_id.value, qty: +f.qty.value, niyyah: f.niyyah.value, distribution: f.distribution.value, recipient: f.recipient.value, recipient_phone: f.recipient_phone.value, governorate: f.governorate.value || null, village: f.village.value, wanted_date: f.wanted_date ? dateMs(f.wanted_date.value) : null }), 'حُجزت ودُفع القسط الأول.'),
  sacTag: (f) => run(() => api('POST', `/api/sacrifice/orders/${f.dataset.id}/tag`, { tag: f.tag.value }), 'حُفظ رقم الحيوان.'),
  sacUpd: (f) => run(() => api('POST', `/api/sacrifice/orders/${f.dataset.id}/update`, { weight_kg: f.weight.value, note: f.note.value }), 'أُضيف التحديث. أرفق به الفيديو أو الصور.'),
  sacDist: (f) => run(() => api('POST', `/api/sacrifice/orders/${f.dataset.id}/distributed`, { note: f.note.value }), 'سُجّل التوزيع، وأُبلغ صاحبها.'),
  sacEdit: (f) => run(() => api('POST', `/api/sacrifice/orders/${f.dataset.id}/edit`, { niyyah: f.niyyah.value, distribution: f.distribution.value, recipient: f.recipient.value, recipient_phone: f.recipient_phone.value, governorate: f.governorate.value, village: f.village.value }), 'حُفظ.'),
  verifyDoc: async (f) => { const out = $('#verifyOut'); try { const v = await api('GET', `/api/verify-doc/${encodeURIComponent(f.code.value.trim())}`); out.innerHTML = `<span class="tag ${v.void ? 'bad' : 'ok'}">${v.void ? 'ملغاة' : 'صحيحة'}</span> ${v.kind === 'lab' ? `شهادة فحص ${esc(v.commodity)} من ${esc(v.center)}${v.grade ? `، الدرجة ${esc(v.grade)}` : ''}، رطوبة ${pct(v.moisture)}، شوائب ${pct(v.impurities)}` : v.kind === 'scale' ? `وصل وزن من ${esc(v.center)}: ${esc(v.load || '')} الصافي ${kgT(v.net_kg)}${v.plate ? `، المركبة ${esc(v.plate)}` : ''}` : `إيصال مستودع في ${esc(v.center)}: ${esc(v.commodity)} ${kgT(v.qty_kg)}${v.grade ? `، ${esc(v.grade)}` : ''}، ${esc(v.status)}`}، ${dt(v.at)}`; } catch (e) { out.innerHTML = `<span class="tag bad">${esc(e.message)}</span>`; } },
  wrIssue: (f) => run(() => api('POST', '/api/warehouse/receipts', { center_id: +f.center_id.value, owner_id: +f.owner_id.value, commodity: f.commodity.value, commodity_note: f.commodity_note.value, qty_kg: +f.qty_kg.value, lab_code: f.lab_code.value || null, grade: f.grade.value, note: f.note.value }), 'صدر الإيصال وأُبلغ المالك.'),
  labAdd: (f) => run(() => api('POST', '/api/warehouse/lab', { center_id: +f.center_id.value, customer_id: f.customer_id.value ? +f.customer_id.value : null, customer_name: f.customer_name.value, commodity: f.commodity.value, moisture: f.moisture.value, impurities: f.impurities.value, broken: f.broken.value, hectoliter: f.hectoliter.value, protein: f.protein.value, grade: f.grade.value, currency: f.currency.value, pay: f.pay.value, result_note: f.result_note.value }), 'صدرت الشهادة.'),
  scaleAdd: (f) => run(() => api('POST', '/api/warehouse/scale', { center_id: +f.center_id.value, customer_id: f.customer_id.value ? +f.customer_id.value : null, customer_name: f.customer_name.value, plate: f.plate.value, load: f.load.value, gross_kg: +f.gross_kg.value, tare_kg: +f.tare_kg.value, currency: f.currency.value, pay: f.pay.value }), 'صدر وصل الوزن.'),
  wrList: (f) => run(() => api('POST', `/api/warehouse/receipts/${f.dataset.id}/list`, { price: toMinor(f.price.value), currency: f.currency.value }), 'عُرض الإيصال للبيع.'),
  wrPledge: (f) => run(() => api('POST', `/api/warehouse/receipts/${f.dataset.id}/pledge`, { amount: toMinor(f.amount.value), currency: f.currency.value, note: f.note.value }), 'أُرسل طلب التمويل للإدارة.'),
  wrWithdraw: (f) => confirm('تُحصَّل أجرة التخزين من محفظة المالك ويُغلق الإيصال. تتابع؟') && run(() => api('POST', `/api/warehouse/receipts/${f.dataset.id}/withdraw`, { currency: f.currency.value }), 'سُجّل السحب.'),
  wrEdit: (f) => run(() => api('POST', `/api/warehouse/receipts/${f.dataset.id}/edit`, { grade: f.grade.value, commodity_note: f.commodity_note.value, qty_kg: +f.qty_kg.value, note: f.note.value }), 'حُفظ.'),
  wrSettings: (f) => run(() => { const b = {}; for (const el of f.elements) if (el.name) b[el.name] = el.value === '' ? null : toMinor(el.value); return api('POST', '/api/warehouse/settings', b); }, 'حُفظت الأجور.'),
  wrDecide: (f) => confirm('تصرف التمويل الآن من إيرادات المنصة؟') && run(() => api('POST', `/api/warehouse/pledges/${f.dataset.id}/decide`, { approve: true, amount: toMinor(f.amount.value), note: f.note.value }), 'صُرف التمويل.'),
  herdEvent: (f) => run(() => api('POST', '/api/herd/events', { kind: f.kind.value, animal_id: f.animal_id.value ? +f.animal_id.value : null, head_count: f.head_count.value || null, at: dateMs(f.at.value), product: f.product.value, dose: f.dose.value, weight_kg: f.weight_kg.value, qty_kg: f.qty_kg.value, cost: f.cost.value ? toMinor(f.cost.value) : null, currency: f.currency.value, next_due: dateMs(f.next_due.value), withdrawal_until: dateMs(f.withdrawal_until.value), newborn_tag: f.newborn_tag.value || null, newborn_sex: f.newborn_sex.value || null, note: f.note.value }), 'سُجّل.'),
  herdAnimal: (f) => run(() => api('POST', '/api/herd/animals', { tag: f.tag.value, name: f.name.value, species: f.species.value, sex: f.sex.value, breed: f.breed.value, birth_date: dateMs(f.birth_date.value), dam_tag: f.dam_tag.value, sire_tag: f.sire_tag.value, origin: f.origin.value }), 'أُضيف الرأس.'),
  svListing: (f) => run(() => api('POST', `/api/services/listings${f.dataset.id ? `/${f.dataset.id}` : ''}`, { kind: f.dataset.kind, subtype: f.subtype.value, title: f.title.value, governorate: f.governorate.value, village: f.village.value, rate: toMinor(f.rate.value), rate_unit: f.rate_unit.value, currency: f.currency.value, phone: f.phone.value, with_operator: !!f.with_operator?.checked, license_no: f.license_no?.value, description: f.description.value, ...(f.active ? { active: f.active.checked } : {}) }), 'حُفظت الخدمة.'),
  svBook: (f) => run(() => api('POST', '/api/services/book', { listing_id: +f.dataset.id, start_date: dateMs(f.start.value), units: +f.units.value, place: f.place.value, note: f.note.value }), 'أُرسل الطلب لصاحب الخدمة.'),
  svFees: (f) => run(() => { const b = {}; for (const el of f.elements) if (el.name) b[el.name] = el.value === '' ? null : Math.round(parseFloat(el.value) * 100); return api('POST', '/api/services/fees', b); }, 'حُفظت النسب.'),
  gdSave: (f) => run(() => api('POST', `/api/group${f.dataset.id ? `/${f.dataset.id}` : ''}`, { ...(f.kind ? { kind: f.kind.value } : {}), title: f.title.value, governorate: f.governorate.value, village: f.village.value, unit: f.unit.value, unit_price: toMinor(f.unit_price.value), currency: f.currency.value, min_units: +f.min_units.value, max_units: f.max_units.value || null, deadline: dateMs(f.deadline.value) + 11 * 3600 * 1000, delivery_date: dateMs(f.delivery_date.value), description: f.description.value }), 'حُفظت الصفقة.'),
  gdJoin: (f) => confirm('تُحجز حصتك من محفظتك حتى تثبت الصفقة أو يُرد إليك. تتابع؟') && run(() => api('POST', `/api/group/${f.dataset.id}/join`, { units: +f.units.value }), 'انضممت ودُفعت حصتك.'),
  bpNew: (f) => run(() => api('POST', '/api/auctions', { mode: 'fixed', category: 'byproduct', bp_kind: f.bp_kind.value, title: f.title.value.trim(), quantity_milli: +f.quantity.value * 1000, unit: f.unit.value, price_basis: 'head', currency: f.currency.value, start_price: toMinor(f.start_price.value), min_increment: 1, duration_ms: hours(f), center_id: +f.center_id.value, location: f.location.value.trim(), inspection_at: f.inspection_at.value.trim() }), 'أُرسل العرض للاعتماد.'),
  liveSet: (f) => run(() => api('POST', `/api/auctions/${f.dataset.id}/live`, { url: f.url.value.trim() }), 'حُفظ رابط البث.'),
  calSub: (f) => run(() => api('POST', '/api/calendar/subscribe', { governorate: f.governorate.value, crops: [...f.querySelectorAll('[name=crop]:checked')].map((x) => x.value), alerts: f.alerts.checked }), 'حُفظ.'),
  calEntry: (f) => run(() => api('POST', `/api/calendar/entries${f.dataset.id ? `/${f.dataset.id}` : ''}`, { crop: f.crop.value, governorate: f.governorate.value || null, month_from: +f.month_from.value, month_to: +f.month_to.value, task: f.task.value, note: f.note.value, source: f.source.value }), 'حُفظ الموعد.'),
  calThr: (f) => run(() => api('POST', '/api/calendar/thresholds', { frost_c: f.frost_c.value, rain_mm: f.rain_mm.value, heat_c: f.heat_c.value }), 'حُفظت العتبات.'),
  svReq: (f) => run(() => api('POST', '/api/services/requests', { kind: f.dataset.kind, subtype: f.subtype.value, governorate: f.governorate.value, village: f.village.value, place: f.place.value, start_date: dateMs(f.start.value), units: +f.units.value, rate_unit: f.rate_unit.value, budget: f.budget.value ? toMinor(f.budget.value) : null, currency: f.currency.value, note: f.note.value }), 'أُرسل طلبك لأصحاب الخدمة في محافظتك.'),
  svOffer: (f) => run(() => api('POST', `/api/services/requests/${f.dataset.id}/offer`, { total: toMinor(f.total.value), note: f.note.value }), 'أُرسل عرضك للمزارع.'),
  phStore: (f) => run(() => api('POST', `/api/pharmacy/stores${f.dataset.id ? `/${f.dataset.id}` : ''}`, { kind: f.dataset.kind, name: f.name.value, license_no: f.license_no.value, governorate: f.governorate.value, village: f.village.value, address: f.address.value, phone: f.phone.value, hours: f.hours.value, delivery: f.delivery.checked, delivery_note: f.delivery_note.value, whatsapp: f.whatsapp.value, return_days: f.return_days.value === '' ? 0 : +f.return_days.value, ...(f.active ? { active: f.active.checked } : {}) }), 'حُفظت الصيدلية.'),
  phProd: (f) => run(() => api('POST', `/api/pharmacy/products${f.dataset.id ? `/${f.dataset.id}` : ''}`, { store_id: +f.dataset.store, category: f.category.value, name: f.name.value, ingredient: f.ingredient.value, maker: f.maker.value, pack: f.pack.value, price: toMinor(f.price.value), currency: f.currency.value, stock: f.stock.value === '' ? null : +f.stock.value, withdrawal: f.withdrawal.value, usage: f.usage.value, targets: f.targets.value, crops: f.crops.value, old_price: f.old_price.value === '' ? null : toMinor(f.old_price.value), rx: f.rx.checked, ...(f.active ? { active: f.active.checked } : {}) }), 'حُفظ الصنف.'),
  phOrder: (f) => run(() => { const items = [...f.querySelectorAll('input[name^="q_"]')].filter((x) => +x.value > 0).map((x) => ({ product_id: +x.name.slice(2), qty: +x.value })); if (!items.length) throw new Error('اكتب كمية صنف واحد على الأقل.'); return api('POST', '/api/pharmacy/orders', { store_id: +f.dataset.store, items, delivery: !!f.delivery?.checked, address: f.address?.value, note: f.note?.value }); }, 'أُرسل الطلب. ادفع من «الطلبات»، أو ارفع الوصفة إن طُلبت.'),
  phReview: (f) => run(() => api('POST', `/api/pharmacy/orders/${f.dataset.id}/review`, { stars: +f.stars.value, comment: f.comment.value }), 'شكرًا لتقييمك.'),
  phSearch: (f) => { S.phQ = f.q.value.trim() || null; route(); },
  phFee: (f) => run(() => api('POST', '/api/pharmacy/fee', { bps: f.pct.value === '' ? null : Math.round(parseFloat(f.pct.value) * 100) }), 'حُفظت النسبة.'),
  lvGenUrl: (f) => run(() => api('POST', '/api/live/general/url', { url: f.url.value.trim() }), 'حُفظ رابط البث.'),
  lvSettings: (f) => run(() => api('POST', '/api/live/settings', { mode: f.mode.value, page_id: f.page_id.value, page_url: f.page_url.value, rtmp: f.rtmp.value, api: f.api.value, ...(f.token.value ? { token: f.token.value } : {}), ...(f.key.value ? { key: f.key.value } : {}) }), 'حُفظت إعدادات البث.'),
  chatSend: async (f) => { try { await api('POST', `/api/live/chat/${f.dataset.ch}`, { text: f.text.value }); f.text.value = ''; chatPoll(); } catch (e) { toast(e.message, true); } },
  lotSet: (f) => run(() => api('POST', '/api/live/general/lot', { auction_id: f.lot.value ? +f.lot.value : null }), 'تغيّر العرض المعروض للمزايدة.'),
  lexSave: (f) => run(() => api('POST', '/api/team/lexicon', { word: f.word.value, say: f.say.value }), 'حُفظ. يُلفظ هكذا من الآن.'),
  teamLesson: (f) => run(() => api('POST', '/api/team/lessons', { member: f.member.value, text: f.text.value }), 'أُضيف الدرس، والفريق يلتزم به من الآن.'),
  teamNames: (f) => run(() => api('POST', '/api/team/names', Object.fromEntries(['sec', 'vet', 'agri', 'dallal'].map((k) => [k, f[k].value]))), 'حُفظت الأسماء. تظهر للناس بعد تحديث الصفحة.'),
  teamPhoto: async (f) => { const file = f.f.files[0]; if (!file) return; run(async () => api('POST', `/api/team/photo/${f.dataset.id}`, { data: await shrinkImage(file) }), 'تغيّرت الصورة.'); },
  bookNew: (f) => run(() => api('POST', '/api/bookings', { ...bookBody(f), seller_name: f.seller_name.value, phone: f.phone.value, ...(f.dataset.staff && f.seller_id.value ? { seller_id: +f.seller_id.value } : {}) }), 'أُرسل الحجز. سيتصل بك فريق البيزار.', () => route()),
  bookEdit: (f) => run(() => api('POST', `/api/bookings/${f.dataset.id}`, { ...bookBody(f), seller_name: f.seller_name.value, phone: f.phone.value, seller_id: f.seller_id.value ? +f.seller_id.value : null,
    status: f.status.value, assessor_id: f.assessor_id.value ? +f.assessor_id.value : null, sale_date: f.sale_date.value, cancel_reason: f.cancel_reason.value, staff_note: f.staff_note.value }), 'حُفظ الحجز.', () => route()),
  bookAssess: (f) => run(() => { const live = f.dataset.cat === 'livestock', q = parseFloat(f.quantity.value);
    return api('POST', `/api/bookings/${f.dataset.id}/assess`, { mode: f.mode.value, title: f.title.value.trim(), price_basis: f.price_basis.value, quantity_milli: Math.round(q * 1000),
      unit: live ? 'رأس' : f.unit.value.trim(), bag_weight_kg: !live && f.bag_weight_kg.value ? +f.bag_weight_kg.value : null,
      breed: live ? f.breed.value.trim() : null, sex: live ? f.sex.value : null, age_months: live && f.age_months.value ? +f.age_months.value : null, avg_weight_kg: live && f.avg_weight_kg.value ? +f.avg_weight_kg.value : null,
      health_note: live ? f.health_note.value.trim() : null, currency: f.currency.value, start_price: toMinor(f.start_price.value), min_increment: f.min_increment.value ? toMinor(f.min_increment.value) : 1,
      duration_ms: hours(f), center_id: f.center_id.value ? +f.center_id.value : null, location: f.location.value.trim(), inspection_at: f.inspection_at.value.trim() }); },
    'أُنشئ العرض وينتظر الاعتماد. ارفع الصور والوثائق من صفحته.', () => route()),
  asNew: (f) => run(() => api('POST', '/api/assessors', asBody(f)), 'أُضيف المقيّم.', () => route()),
  asEdit: (f) => run(() => api('POST', `/api/assessors/${f.dataset.id}`, asBody(f)), 'حُفظ المقيّم.', () => route()),
  auFlags: (f) => run(() => api('POST', `/api/auctions/${f.dataset.id}/flags`, { stud: f.stud.checked, yard: f.yard.checked }), 'حُفظ. يسري على الأوامر التي تنشأ بعد الآن.', () => route()),
  feeSched: (f) => run(() => {
    const v = (n) => f.elements[n]?.value, cur = (p) => Object.fromEntries(FEE_CUR.map((c) => [c, optMinor(v(`${p}_${c}`))]));
    const live = {};
    for (const g of JSON.parse(f.dataset.groups)) {
      const tiers = [];
      for (let i = 0; i < 4; i++) { const t = { upto: optInt(v(`${g}_t${i}_upto`)), ...cur(`${g}_t${i}`) }; if (t.upto != null || FEE_CUR.some((c) => t[c] != null)) tiers.push(t); }
      live[g] = { tiers, stud: cur(`${g}_stud`), yard: cur(`${g}_yard`) };
    }
    const goods = Object.fromEntries(JSON.parse(f.dataset.goods).map((k) => [k, { bps: optBps(v(`g_${k}_pct`)), min: cur(`g_${k}_min`) }]));
    return api('POST', '/api/admin/fees', { active: f.active.checked, cap_bps: optBps(v('cap')), feature: cur('feat'), live, goods });
  }, 'حُفظ جدول الرسوم. يسري على الأوامر اللاحقة.'),
  marketFee: (f) => run(() => api('POST', '/api/market/commission', { bps: Math.round(parseFloat(f.pct.value) * 100), visible: f.visible.checked }), 'حُفظت نسبة السوق.'),
  livestockNew: (f) => run(() => api('POST', '/api/auctions', {
    mode: f.dataset.mode, category: 'livestock', title: f.title.value.trim(), species: f.species.value, breed: f.breed.value.trim(), sex: f.sex.value,
    age_months: f.age_months.value ? +f.age_months.value : null, avg_weight_kg: f.avg_weight_kg.value ? +f.avg_weight_kg.value : null, health_note: f.health_note.value.trim(),
    quantity_milli: +f.quantity.value * 1000, unit: 'رأس', price_basis: f.price_basis ? f.price_basis.value : 'head', currency: f.currency.value, start_price: toMinor(f.start_price.value),
    min_increment: f.min_increment ? toMinor(f.min_increment.value) : 1, reserve_price: f.reserve_price?.value ? toMinor(f.reserve_price.value) : null, duration_ms: hours(f), location: f.location.value.trim(), inspection_at: f.inspection_at.value.trim(), center_id: +f.center_id.value, origin_village_id: f.origin_village_id?.value ? +f.origin_village_id.value : null, urgent: !!f.urgent?.checked, stud: !!f.stud?.checked,
  }), 'أُرسل العرض للاعتماد', () => (location.hash = '#/livestock')),
  oilNew: (f) => run(() => api('POST', '/api/auctions', {
    mode: f.dataset.mode, category: 'oil', title: f.title.value.trim(), oil_grade: f.oil_grade.value, oil_age: f.oil_age.value || null, oil_season: f.oil_season.value.trim(), oil_press: f.oil_press.value.trim(),
    oil_acidity: f.oil_acidity.value === '' ? null : Math.round(+f.oil_acidity.value * 100),
    quantity_milli: +f.quantity.value * 1000, unit: 'تنكة', bag_weight_kg: +f.bag_weight_kg.value, price_basis: f.price_basis ? f.price_basis.value : 'bag', currency: f.currency.value, start_price: toMinor(f.start_price.value),
    min_increment: f.min_increment ? toMinor(f.min_increment.value) : 1, reserve_price: f.reserve_price?.value ? toMinor(f.reserve_price.value) : null, duration_ms: hours(f), location: f.location.value.trim(), inspection_at: f.inspection_at.value.trim(), center_id: +f.center_id.value, origin_village_id: f.origin_village_id?.value ? +f.origin_village_id.value : null, urgent: !!f.urgent?.checked,
  }), 'أُرسل العرض للاعتماد', () => (location.hash = '#/oil')),
  auctionNew: (f) => run(() => api('POST', '/api/auctions', {
    mode: f.dataset.mode, title: f.title.value.trim(), category: f.category.value, price_basis: f.price_basis.value, quantity_milli: Math.round(parseFloat(f.quantity.value) * 1000), unit: f.unit.value.trim(),
    bag_weight_kg: f.bag_weight_kg.value ? +f.bag_weight_kg.value : null, currency: f.currency.value, start_price: toMinor(f.start_price.value), min_increment: f.min_increment ? toMinor(f.min_increment.value) : 1,
    reserve_price: f.reserve_price?.value ? toMinor(f.reserve_price.value) : null, duration_ms: hours(f), location: f.location.value.trim(), inspection_at: f.inspection_at.value.trim(), center_id: +f.center_id.value, origin_village_id: f.origin_village_id?.value ? +f.origin_village_id.value : null, urgent: !!f.urgent?.checked,
  }), 'أُرسل العرض للاعتماد', () => (location.hash = '#/auctions')),
  buy: (f) => { f.dataset.idem ||= uuid(); return run(() => api('POST', `/api/auctions/${f.dataset.id}/buy`, { quantity_milli: milli(f.q.value), idem: f.dataset.idem }), 'تم الشراء. سدِّد من أمر التسليم والتسوية.'); },
  bid: (f) => {
    const amount = toMinor(f.amount.value), basis = f.dataset.basis;
    const total = basis === 'lot' ? amount : Math.round((amount * +f.dataset.qty) / 1000);
    if (!f.dataset.reviewed) { // الخطوة ١: عرض إجمالي الالتزام قبل التأكيد
      const c = $('.confirm', f); c.hidden = false;
      c.innerHTML = `<div class="tk"><span>عرضك ${BASIS[basis]}</span><b>${money(amount, f.dataset.cur)}</b></div>${basis === 'lot' ? '' : `<div class="tk"><span>الكمية</span><b>${qty(+f.dataset.qty, f.dataset.unit)}</b></div>`}<div class="tk total"><span>إجمالي التزامك عند الرسو</span><b>${money(total, f.dataset.cur)}</b></div>`;
      f.dataset.reviewed = 1; f.dataset.idem = uuid(); $('button', f).textContent = 'أكّد المزايدة'; return;
    }
    return run(() => api('POST', `/api/auctions/${f.dataset.id}/bid`, { amount, idem: f.dataset.idem }), 'سُجّلت مزايدتك');
  },
  relist: (f) => run(() => api('POST', `/api/auctions/${f.dataset.id}/relist`, { duration_ms: hours(f) }), 'أُعيد الطرح وأُرسل للاعتماد', () => (location.hash = '#/auctions')),
  contractSign: async (f) => { try { await api('POST', `/api/opportunities/${f.dataset.id}/contract/sign`, { code: f.code.value }); S.ksent = null; S.kdemo = null; toast('وقّعت العقد. يمكنك الآن حجز حصصك.'); route(); } catch (e) { toast(e.message, true); } },
  notaryReq: (f) => run(() => api('POST', `/api/contracts/${f.dataset.id}/notary`, { city: f.city.value, note: f.note.value }), 'أُرسل طلب التوثيق. نتصل بك لتحديد الموعد.'),
  notarySet: (f) => run(() => api('POST', `/api/notary/${f.dataset.id}`, { status: f.dataset.st, office: f.office?.value, appointment_at: f.appointment_at?.value ? new Date(f.appointment_at.value).toISOString() : undefined, ref: f.ref?.value, note: f.note?.value }), 'حُدّث طلب التوثيق.'),
  reserve: async (f) => { f.dataset.idem ||= uuid();
    try { const r = await api('POST', `/api/opportunities/${f.dataset.id}/reserve`, { shares: +f.shares.value, idem: f.dataset.idem }); toast('حُجزت الحصص مؤقتًا. راجع التفاصيل ثم أكّد.'); location.hash = `#/review/${r.id}`; }
    catch (e) { toast(e.message, true); if (e.code === 'CONTRACT_REQUIRED') location.hash = `#/print/contract/${f.dataset.id}`; } },
  shipNew: (f) => run(() => api('POST', '/api/shipments', { category: f.category.value, goal_milli: milli(f.qty.value), title: f.title.value.trim(), party: f.party.value.trim(), delivery_at: f.delivery_at.value.trim() || null, recurring: f.recurring.checked }), 'أضيف الطلب إلى قائمة العمليات.'),
  shipReserve: (f) => run(() => api('POST', `/api/shipments/${f.dataset.id}/reserve`, { qty_milli: milli(f.qty.value), source: f.source.value }), 'تم تحديث العملية.'),
  shipReceive: (f) => run(() => api('POST', `/api/shipments/${f.dataset.id}/receive`, { name: f.name.value.trim(), qty_milli: milli(f.qty.value), rejected_milli: f.rejected ? milli(f.rejected.value || '0') : 0 }), 'سُجّل الاستلام.'),
  shipDeliver: (f) => run(() => api('POST', `/api/shipments/${f.dataset.id}/deliver`, { qty_milli: milli(f.qty.value) }), 'سُجّل التسليم.'),
  register: async (f) => { const ph = f.phone.value.trim(), em = f.email.value.trim();
    if (!ph && !em) { toast('اكتب رقم الواتساب أو البريد الإلكتروني.', true); return; }
    try { await sendAuthCode(ph || em, { name: f.name.value.trim(), account_type: f.account_type.value, password: f.password.value, ...(ph && em ? { email: em } : {}) }, 'whatsapp'); } catch (e) { toast(e.message, true); } },
  loginPassword: async (f) => { try { await api('POST', '/api/auth/password', { phone: f.id.value.trim(), password: f.password.value }); S.users = await api('GET', '/api/demo-users'); await refreshMe(); toast('أهلًا بعودتك.'); const nx = S.next || '#/'; S.next = null; location.hash = nx; route(); } catch (e) { toast(e.message, true); } },
  forgotCode: async (f) => { try { const id = f.id.value.trim(), r = await api('POST', '/api/auth/code', { phone: id, via: 'whatsapp' }); S.reset = { id, channel: r.channel, demo: r.demo_code || null }; route(); } catch (e) { toast(e.message, true); } },
  forgotSet: async (f) => { if (f.password.value !== f.password2.value) { toast('كلمتا المرور غير متطابقتين.', true); return; }
    try { await api('POST', '/api/auth/reset', { phone: S.reset.id, code: f.code.value.trim(), password: f.password.value }); S.reset = null; S.users = await api('GET', '/api/demo-users'); await refreshMe(); toast('غُيّرت كلمة المرور، ودخلت إلى حسابك.'); const nx = S.next || '#/'; S.next = null; location.hash = nx; route(); } catch (e) { toast(e.message, true); } },
  myPassword: (f) => { if (f.password.value !== f.password2.value) { toast('كلمتا المرور غير متطابقتين.', true); return; } return run(() => api('POST', '/api/me/password', { current: f.current?.value, password: f.password.value }), 'حُفظت كلمة المرور.'); },
  loginPhone: async (f) => { try { await sendAuthCode(f.phone.value, null); } catch (e) { toast(e.message, true); } },
  authVerify: async (f) => {
    const a = S.auth, signup = a.needs ? { name: f.name.value.trim(), account_type: f.account_type.value } : a.signup;
    try {
      const pw = a.needs ? f.password?.value : undefined;
      const r = await api('POST', '/api/auth/verify', { phone: a.phone, code: f.code.value.trim(), ...(signup || {}), ...(pw ? { password: pw } : {}) });
      if (r.needs_signup) { a.needs = true; toast('رقمك غير مسجّل. أكمل بياناتك.'); return route(); }
      S.auth = null; S.users = await api('GET', '/api/demo-users'); await refreshMe();
      toast(r.created ? 'أُنشئ حسابك. أهلًا بك في البيزار.' : 'أهلًا بعودتك.'); location.hash = S.next || '#/'; S.next = null;
    } catch (e) { toast(e.message, true); }
  },
  feedReserve: (f) => { f.dataset.idem ||= uuid(); const cr = f.pay?.value === 'credit'; return run(() => api('POST', `/api/feed/stock/${f.dataset.id}/reserve`, { bags: +f.bags.value, idem: f.dataset.idem, pay: cr ? 'credit' : 'cash' }), cr ? 'حُجزت الكمية بالأجل. استلمها من المركز، ويُستحق ثمنها عند بيعك أو بعد مدة الأجل.' : 'حُجزت الكمية. استلمها من مركز التجميع وادفع هناك.'); },
  crLine: (f) => run(() => api('POST', `/api/credit/${f.dataset.id}`, { limit_amount: toMinor(f.limit.value || 0), guarantor_name: f.gn.value, guarantor_phone: f.gp.value, status: f.status.value }), 'حُفظ السقف وأُبلغ المربي.'),
  crPay: (f) => { f.dataset.idem ||= uuid(); return run(() => api('POST', `/api/credit/${f.dataset.id}/pay`, { amount: toMinor(f.amount.value), source: f.source.value, idem: f.dataset.idem }), 'سُجّل السداد.'); },
  crSet: (f) => run(() => api('POST', '/api/credit/settings', { markups: Object.fromEntries(['feed', 'grain', 'fertilizer', 'seed'].map((k) => [k, Math.round(+f[`m_${k}`].value * 100)])), term_days: +f.t.value }), 'حُفظت إعدادات الأجل.'),
  feedStock: (f) => run(() => api('POST', '/api/feed/stock', { center_id: +f.dataset.id, product: f.product.value.trim(), bag_kg: f.unit.value === 'ton' ? 1000 : +f.bag_kg.value, price: toMinor(f.price.value), category: f.category.value, unit: f.unit.value, add_bags: f.add_bags ? +f.add_bags.value : 0, currency: 'USD' }), 'حُدّث الصنف.'),
  commRate: (f) => run(() => api('POST', `/api/feed/centers/${f.dataset.id}/commission`, { bps: Math.round(parseFloat(f.pct.value) * 100) }), 'حُدّثت نسبة المنصة لهذا المركز.'),
  feedSettings: (f) => run(async () => { await api('POST', '/api/feed/commission-default', { bps: Math.round(parseFloat(f.pct.value) * 100) }); await api('POST', '/api/feed/settings', { hold_hours: +f.hold.value, storage_fee_bag: toMinor(f.fee_bag.value), storage_fee_ton: toMinor(f.fee_ton.value), ...(f.board ? { boarding_fee_head: toMinor(f.board.value), boarding_free_hours: +f.board_free.value } : {}) }); }, 'حُفظت إعدادات مركز التجميع.'),
  feedReturn: (f) => run(() => api('POST', `/api/feed/stock/${f.stock.value}/return`, { qty: +f.qty.value, note: f.note.value.trim() || null }), 'سُجّلت إعادة البضاعة إلى التاجر.'),
  feedCenter: (f) => run(() => api('POST', '/api/feed/centers', { name: f.name.value.trim(), location: f.location.value.trim(), hours: f.hours.value.trim() || null }), 'أُضيف المركز.'),
  produce: (f) => run(() => api('POST', `/api/production/${f.dataset.id}/record`, { bags: +f.bags.value }), 'تم تسجيل الإنتاج.'),
  purchase: (f) => run(() => api('POST', `/api/opportunities/${f.dataset.id}/purchase`, f.gross.value ? { weight_gross_kg: +f.gross.value, weight_tare_kg: +f.tare.value, inspection: f.inspection.value.trim() } : { inspection: f.inspection.value.trim() }), 'سُجّل شراء الأصل'),
  listOpp: (f) => run(() => api('POST', `/api/opportunities/${f.dataset.id}/list`, { price_basis: f.price_basis.value, start_price: toMinor(f.start_price.value), min_increment: toMinor(f.min_increment.value), reserve_price: f.reserve_price.value ? toMinor(f.reserve_price.value) : null, duration_ms: hours(f) }), 'طُرح الأصل في المزاد'),
  expense: (f) => { f.dataset.idem ||= uuid(); return run(() => api('POST', `/api/opportunities/${f.dataset.id}/expenses`, { label: f.label.value.trim(), amount: toMinor(f.amount.value), idem: f.dataset.idem }), 'سُجّل المصروف'); },
  oppNew: (f) => {
    const cost = toMinor(f.asset_cost.value), est = toMinor(f.est_expenses.value), n = +f.shares_total.value;
    if ((cost + est) % n) return toast('المجموع لا يقبل القسمة على عدد الحصص دون كسور', true);
    return run(() => api('POST', '/api/opportunities', { title: f.title.value.trim(), asset_code: f.asset_code.value.trim(), kind: f.kind.value, quantity_milli: Math.round(parseFloat(f.quantity.value) * 1000), unit: f.unit.value.trim(),
      location: f.location.value.trim(), currency: 'USD', asset_cost: cost, est_expenses: est, shares_total: n, share_price: (cost + est) / n, est_sale: f.est_sale.value ? toMinor(f.est_sale.value) : null,
      fee_bps: Math.round(parseFloat(f.fee_pct.value) * 100), funding_deadline: serverNow() + +f.days.value * 86400000, manager: f.manager.value.trim(), description: f.description.value.trim(),
      sale_method: 'مزاد في سوق المنصة', distribution_rule: 'يوزَّع صافي الحصيلة بعد المصاريف الفعلية ورسوم المنصة بنسبة عدد الحصص.', if_not_funded: 'إذا لم يكتمل التمويل قبل الموعد تُعاد المبالغ كاملة.' }), 'حُفظت المسودة');
  },
};
document.addEventListener('submit', (e) => { const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); FORMS[f.dataset.form]?.(f); });

document.addEventListener('click', (e) => { document.querySelectorAll('details.smore[open]').forEach((d) => { if (!d.contains(e.target) || e.target.closest('.smenu a')) d.open = false; }); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('details.smore[open]').forEach((d) => { d.open = false; d.querySelector('summary').focus(); }); });
const ACTS = {
  pwEye: (id, b) => { const i = b.closest('.pwbox').querySelector('input'), show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'أخفِ' : 'أظهر'; b.setAttribute('aria-label', show ? 'أخفِ كلمة المرور' : 'أظهر كلمة المرور'); },
  loginMode: (m) => { S.loginMode = m; route(); },
  forgotBack: () => { S.reset = null; route(); },
  contractCode: async (id) => { const ag = $('#kAgree'); if (ag && !ag.checked) { toast('أكّد أنك قرأت العقد ووافقت عليه أولًا.', true); return; }
    try { const r = await api('POST', `/api/opportunities/${id}/contract/code`); S.ksent = +id; S.kdemo = r.demo_code || null; toast(`أرسلنا رمز التوقيع إلى ${r.masked}.`); route(); } catch (e) { toast(e.message, true); } },
  salamPay: (id) => confirm('دفع ثمن السلم كاملًا للمزارع من حساب الفرصة؟') && run(() => api('POST', `/api/opportunities/${id}/salam/pay`), 'دُفع ثمن السلم للمزارع.'),
  salamReview: (id) => { const [rid, st] = id.split(':'); const note = st === 'rejected' ? prompt('سبب الرفض (يصل للمزارع):') : ''; if (st === 'rejected' && !note) return; return run(() => api('POST', `/api/salam/requests/${rid}/review`, { status: st, note }), st === 'approved' ? 'قُبل الطلب وأُبلغ المزارع.' : 'رُفض الطلب وأُبلغ المزارع بالسبب.'); },
  salamDraft: async (id) => { S.salamDraft = +id ? (await api('GET', '/api/salam/requests')).find((r) => r.id === +id) : { id: 0 }; route(); },
  mixReserve: () => { const r = S.mixOut, ls = r.lines.filter((l) => l.packs && l.stock_id); if (!confirm(`حجز ${ls.map((l) => `${l.packs} ${l.unit === 'ton' ? 'طن' : 'كيس'} ${l.product}`).join('، ')} من ${r.center.name}؟ تدفع عند الاستلام.`)) return;
    return run(async () => { for (const l of ls) await api('POST', `/api/feed/stock/${l.stock_id}/reserve`, { bags: Math.min(l.packs, l.available), idem: uuid() }); }, 'حُجزت كميات الأسبوع. استلمها من المركز وادفع هناك.', () => { location.hash = '#/feed'; }); },
  webF: (id) => { const [k, v] = id.split(':'); S.wf[k] = k === 'm' ? +v : v; route(); },
  promoHead: (id, b) => { const on = !b.classList.contains('on'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); promoPickSync(); },
  oppCat: (id) => { S.oppCat = id; route(); },
  oppTab: (id) => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); document.querySelectorAll('.otabs button').forEach((b) => b.classList.toggle('on', b.dataset.id === id)); },
  stratPick: (id) => { document.querySelectorAll('.ostrat-b').forEach((b) => { const on = b.dataset.id === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); document.querySelectorAll('.ostrat-p').forEach((p) => { p.hidden = p.dataset.id !== id; }); },
  adocDel: (id) => confirm('حذف هذه الوثيقة؟') && run(() => api('POST', `/api/auction-docs/${id}/delete`), 'حُذفت الوثيقة.'),
  confirmHo: (id) => confirm('هل استلمت البضاعة سليمة وكاملة؟ تأكيد الاستلام يحوّل الثمن للبائع فورًا، ولا يمكن الاعتراض بعده.') && run(() => api('POST', `/api/handovers/${id}/confirm`), 'أكّدت الاستلام، وحُوّل الثمن للبائع.'),
  projCsv: () => { const o = S.opp, d = (n) => (n / 100).toFixed(2), q = (t) => `"${String(t ?? '').replace(/"/g, '""')}"`;
    const rows = [['الخطة', 'المدة بالأيام', 'سعر البيع المقدر', 'المصاريف المقدرة', 'رسوم المنصة', 'الصافي المتوقع للحصة', 'سعر الحصة', 'العائد المتوقع %', 'معتمدة'].map(q).join(',')]
      .concat(o.strategies.map((x) => [q(x.label), x.hold_days ?? '', d(x.est_sale), d(x.est_expenses), d(Math.round((x.est_sale * o.fee_bps) / 10000)), d(x.net_per_share), d(o.share_price), (x.return_bps / 100).toFixed(2), x.is_default ? 'نعم' : ''].join(',')));
    rows.push('', q(`تقديرات مبنية على افتراضات السوق في ${new Date().toISOString().slice(0, 10)}، وليست نتائج. العملة ${o.currency}.`));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv;charset=utf-8' })); a.download = `توقعات-${o.asset.code}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); },
  stratDel: (id) => confirm('حذف هذه الخطة؟') && run(() => api('POST', `/api/strategies/${id}/delete`), 'حُذفت الخطة.'),
  proofDel: (id) => confirm('حذف هذا التحديث وملفاته؟') && run(() => api('POST', `/api/proofs/${id}/delete`), 'حُذف التحديث.'),
  tradeTab: (k, b) => { const box = b.closest('.trade'); box.querySelectorAll('[data-act=tradeTab]').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); }); box.querySelectorAll('.tpanel').forEach((p) => (p.hidden = p.dataset.tab !== k)); },
  cancelListing: (id) => run(() => api('POST', `/api/share-listings/${id}/cancel`), 'أُلغي العرض.'),
  planSet: (id, b) => run(() => api('POST', `/api/invest-plans/${id}/${b.dataset.to}`), b.dataset.to === 'deleted' ? 'حُذفت الخطة.' : b.dataset.to === 'paused' ? 'أُوقفت الخطة.' : 'استُؤنفت الخطة.'),
  oppF: (k) => { S.oppF = k; route(); },
  supportFarmer: () => { S.oppF = 'farm'; S.oppCat = 'all'; if (location.hash === '#/opps') route(); else location.hash = '#/opps'; },
  oppWatch: (id) => run(() => api('POST', `/api/opportunities/${id}/watch`), null).then((r) => r && toast(r.watching ? 'تتابعها الآن، ويصلك إشعار بكل مرحلة.' : 'أوقفت المتابعة.')),
  soonJump: () => { $('#soonjoin')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); $('#soonjoin input[name=phone]')?.focus({ preventScroll: true }); },
  supportDone: (id) => run(() => api('POST', `/api/support/${id}/done`), 'أُغلق الطلب.').then(route),
  bulCat: (k) => { S.bulCat = k; route(); },
  bulMarket: (k) => { S.bulMarket = +k; S.bulCat = 'all'; route(); },
  siteM: (k) => { S.siteM = +k; route(); },
  siteCat: (k) => { S.siteCat = k; route(); },
  bulGov: (k) => { S.bulGov = k; S.bulMarket = null; S.bulCat = 'all'; route(); },
  bulMarketToggle: (id, el) => run(() => api('POST', `/api/admin/bulletin/markets/${id}`, { active: el.dataset.on === '1' }), el.dataset.on === '1' ? 'ظهر السوق في النشرة.' : 'أُخفي السوق من النشرة.'),
  bulItemToggle: (id, el) => run(() => api('POST', `/api/admin/bulletin/items/${id}`, { active: el.dataset.on === '1' }), el.dataset.on === '1' ? 'ظهر الصنف.' : 'أُخفي الصنف.'),
  bulItemDel: (id) => { if (confirm('احذف الصنف من النشرة نهائيًا مع سجل أسعاره؟')) run(() => api('POST', `/api/admin/bulletin/items/${id}/delete`), 'حُذف الصنف.'); },
  pay: (id) => run(() => api('POST', `/api/orders/${id}/pay`), 'تم السداد. استلم بضاعتك من مركز التجميع.'),
  payCash: (id) => run(() => api('POST', `/api/orders/${id}/cash`), 'سُجّل القبض النقدي وسُدِّد الأمر.'),
  deliver: (id) => run(() => api('POST', `/api/orders/${id}/deliver`), 'سُجّل التسليم'),
  voidOrder: (id) => run(() => api('POST', `/api/orders/${id}/void`), 'أُلغي الأمر'),
  confirmRes: (id) => run(() => api('POST', `/api/reservations/${id}/confirm`), 'تأكدت مشاركتك، ووصلك الإيصال.', (r) => (location.hash = r?.receipt_id ? `#/print/share/${r.receipt_id}` : '#/mine')),
  approve: (id) => run(() => api('POST', `/api/auctions/${id}/approve`), 'فُتح المزاد'),
  publish: (id) => run(() => api('POST', `/api/opportunities/${id}/publish`), 'نُشرت الفرصة'),
  cancelOpp: (id) => run(() => api('POST', `/api/opportunities/${id}/cancel`), 'أُلغيت الفرصة وأُعيدت المبالغ'),
  hold: (id) => run(() => api('POST', `/api/opportunities/${id}/hold`, {}), 'نُقل الأصل إلى التخزين/الرعاية'),
  distribute: (id) => run(() => api('POST', `/api/opportunities/${id}/distribute`), 'وُزّع صافي الحصيلة'),
  pickCat: (c) => { const f = $('#shipNew'); f.category.value = c; f.category.dispatchEvent(new Event('change', { bubbles: true })); f.qty.focus(); f.scrollIntoView({ behavior: 'smooth', block: 'center' }); },
  opsFilter: (v) => { const [g, k] = v.split(':'); S.ops[g] = k; route(); },
  step: (k) => { S.step = +k; route(); },
  stepShares: (d) => { const f = $('form[data-form="reserve"]'); f.shares.value = Math.min(S.opp.available_shares, Math.max(1, (+f.shares.value || 0) + +d)); previewShares(); },
  print: () => window.print(),
  rqCat: (k) => { S.rqCat = k; route(); }, rqMine: () => { S.rqMine = !S.rqMine; route(); },
  rqCancel: (id) => run(() => api('POST', `/api/requests/${id}/cancel`), 'أُلغي الطلب.'),
  rqWithdraw: (id) => run(() => api('POST', `/api/requests/${id}/withdraw`), 'سُحب عرضك.'),
  rqAccept: (v) => { const [rid, oid] = v.split(':'); return run(() => api('POST', `/api/requests/${rid}/accept`, { offer_id: +oid }), 'قُبل العرض وأُنشئ أمر التسليم. سدِّد من «حصصي».'); },
  mediaDel: (id) => run(() => api('POST', `/api/media/${id}/delete`), 'حُذف الملف.'),
  urgF: (id) => { S.urgF = +id; route(); },
  xDel: (id) => confirm('حذف المرفق؟') && run(() => api('POST', `/api/xfiles/${id}/delete`), 'حُذف المرفق.'),
  sacPay: (id) => run(() => api('POST', `/api/sacrifice/orders/${id}/pay`, {}), 'دُفع القسط.'),
  sacPayAll: (id) => confirm('تدفع الباقي كله الآن من محفظتك؟') && run(() => api('POST', `/api/sacrifice/orders/${id}/pay`, { all: true }), 'دُفع الباقي كله.'),
  sacCancel: (id) => confirm('تلغي الحجز ويُرد إليك كل ما دفعت؟') && run(() => api('POST', `/api/sacrifice/orders/${id}/cancel`, {}), 'أُلغي الحجز ورُدّ المبلغ.'),
  sacCancelStaff: (id, b) => { const reason = prompt('سبب الإلغاء'); if (reason === null) return; let refund; if (can('admin')) { const v = prompt(`مبلغ الرد (المدفوع ${+b.dataset.paid / 100})`, String(+b.dataset.paid / 100)); if (v === null) return; refund = toMinor(v); } return run(() => api('POST', `/api/sacrifice/orders/${id}/cancel`, { reason, ...(refund !== undefined ? { refund } : {}) }), 'أُلغي الحجز.'); },
  sacSlaughter: (id) => confirm('تسجّل الذبح الآن؟') && run(() => api('POST', `/api/sacrifice/orders/${id}/slaughtered`), 'سُجّل الذبح. ارفع الفيديو ثم سجّل التوزيع.'),
  sacDel: (id) => confirm('حذف الحجز نهائيًا من السجل؟') && run(() => api('POST', `/api/sacrifice/orders/${id}/delete`), 'حُذف.'),
  sacProgDel: (id) => confirm('حذف البرنامج؟ إن كان فيه حجوزات سابقة يُغلق ويُحفظ.') && run(() => api('POST', `/api/sacrifice/programs/${id}/delete`), 'تم.'),
  sacOptDel: (id) => confirm('حذف الخيار؟') && run(() => api('POST', `/api/sacrifice/options/${id}/delete`), 'حُذف الخيار.'),
  wrBuy: (id, b) => confirm(`تشتري الإيصال بـ ${b.dataset.price} من محفظتك؟`) && run(() => api('POST', `/api/warehouse/receipts/${id}/buy`), 'اشتريت الإيصال، والحبوب باسمك في المركز.'),
  wrUnlist: (id) => run(() => api('POST', `/api/warehouse/receipts/${id}/unlist`), 'سُحب من العرض.'),
  wrRepay: (id) => confirm('سداد التمويل كاملًا من المحفظة؟') && run(() => api('POST', `/api/warehouse/pledges/${id}/repay`), 'سُدّد التمويل وفُكّ الرهن.'),
  wrReject: (id) => { const note = prompt('سبب الرفض'); if (note === null) return; return run(() => api('POST', `/api/warehouse/pledges/${id}/decide`, { approve: false, note }), 'رُفض الطلب.'); },
  wrCancel: (id) => { const reason = prompt('سبب إلغاء الإيصال'); if (!reason) return; return run(() => api('POST', `/api/warehouse/receipts/${id}/cancel`, { reason }), 'أُلغي الإيصال.'); },
  docVoid: (id) => confirm('إلغاء هذه الوثيقة؟ يظهر إلغاؤها لمن يتحقق منها.') && run(() => api('POST', `/api/warehouse/${id}/void`), 'أُلغيت.'),
  herdUser: (id) => { S.herdUser = id ? +id : null; route(); },
  herdAnimalDel: (id) => confirm('حذف الرأس وكل أحداثه؟') && run(() => api('POST', `/api/herd/animals/${id}/delete`), 'حُذف.'),
  herdEventDel: (id) => confirm('حذف الحدث؟') && run(() => api('POST', `/api/herd/events/${id}/delete`), 'حُذف.'),
  svKind: (k) => { S.svKind = k; route(); },
  svApprove: (id, b) => run(() => api('POST', `/api/services/listings/${id}/approve`, { ok: b.dataset.ok === '1' }), 'تم.'),
  svDel: (id) => confirm('حذف الخدمة؟') && run(() => api('POST', `/api/services/listings/${id}/delete`), 'حُذفت أو أُوقفت.'),
  svResp: (id) => run(() => api('POST', `/api/services/bookings/${id}`), 'تم.'),
  svPay: (id) => confirm('يُحجز المبلغ من محفظتك لدى البيزار حتى تؤكد الإنجاز. تتابع؟') && run(() => api('POST', `/api/services/bookings/${id}/pay`), 'دُفع وحُجز المبلغ.'),
  svDone: (id) => run(() => api('POST', `/api/services/bookings/${id}/done`), 'أُبلغ الزبون ليؤكد.'),
  svConfirm: (id) => { const s = prompt('قيّم العمل من 1 إلى 5', '5'); if (s === null) return; return run(() => api('POST', `/api/services/bookings/${id}/confirm`, { stars: +s, review: prompt('كلمة عن العمل (اختياري)') || '' }), 'شكرًا، وصل الأجر لصاحب الخدمة.'); },
  svCancel: (id) => { const r = prompt('سبب الإلغاء'); if (r === null) return; return run(() => api('POST', `/api/services/bookings/${id}/cancel`, { reason: r }), 'أُلغي.'); },
  svDispute: (id) => { const r = prompt('ما المشكلة؟'); if (!r) return; return run(() => api('POST', `/api/services/bookings/${id}/dispute`, { reason: r }), 'وصل اعتراضك للإدارة.'); },
  svResolve: (id, b) => { const v = prompt(`كم يُرد للزبون؟ (من ${+b.dataset.total / 100})`, '0'); if (v === null) return; const note = prompt('ملاحظة الحسم') || ''; return run(() => api('POST', `/api/services/bookings/${id}/resolve`, { refund: toMinor(v), note }), 'حُسم الاعتراض.'); },
  gdLeave: (id) => confirm('تنسحب ويُرد إليك ما دفعت؟') && run(() => api('POST', `/api/group/joins/${id}/leave`), 'انسحبت ورُدّ المبلغ.'),
  gdDeliver: (id) => { const note = prompt('ملاحظة التسليم (مكانه وموعده)'); if (note === null) return; return run(() => api('POST', `/api/group/${id}/deliver`, { note }), 'سُجّل التسليم وأُبلغ المشاركون.'); },
  gdCancel: (id) => { const reason = prompt('سبب الإلغاء'); if (!reason) return; return run(() => api('POST', `/api/group/${id}/cancel`, { reason }), 'أُلغيت ورُدّ المال لكل مشارك.'); },
  gdDel: (id) => confirm('حذف الصفقة من السجل؟') && run(() => api('POST', `/api/group/${id}/delete`), 'حُذفت.'),
  calDel: (id) => confirm('حذف الموعد؟') && run(() => api('POST', `/api/calendar/entries/${id}/delete`), 'حُذف.'),
  svAccept: (id) => confirm('تختار هذا العرض؟ يصير حجزًا تدفعه ليُثبَّت، وتُعتذر بقية العروض.') && run(() => api('POST', `/api/services/offers/${id}/accept`), 'اخترت العرض. ادفع من «حجوزاتي» لتثبيته.'),
  svWithdraw: (id) => run(() => api('POST', `/api/services/offers/${id}/withdraw`), 'سُحب عرضك.'),
  svReqCancel: (id) => confirm('تلغي الطلب؟') && run(() => api('POST', `/api/services/requests/${id}/cancel`), 'أُلغي الطلب.'),
  svReqDel: (id) => confirm('حذف الطلب؟') && run(() => api('POST', `/api/services/requests/${id}/delete`), 'حُذف.'),
  phKind: (k) => { S.phKind = k; S.phCat = null; S.phQ = null; route(); },
  phCat: (c) => { S.phCat = S.phCat === c ? null : c; route(); },
  phClearQ: () => { S.phQ = null; route(); },
  phQuick: (id, b) => (S.me ? run(() => api('POST', '/api/pharmacy/orders', { store_id: +b.dataset.store, items: [{ product_id: +id, qty: 1 }], delivery: false }), 'أُرسل الطلب. ادفع من «الطلبات» أسفل الصفحة.') : (location.hash = '#/login')),
  phApprove: (id, b) => run(() => api('POST', `/api/pharmacy/stores/${id}/approve`, { ok: b.dataset.ok === '1' }), 'تم.'),
  phStoreDel: (id) => confirm('حذف الصيدلية؟ إن كانت لها طلبات سابقة تُغلق وتُحفظ.') && run(() => api('POST', `/api/pharmacy/stores/${id}/delete`), 'تم.'),
  phProdDel: (id) => confirm('حذف الصنف؟') && run(() => api('POST', `/api/pharmacy/products/${id}/delete`), 'تم.'),
  phRx: (id, b) => { const ok = b.dataset.ok === '1', reason = ok ? null : prompt('سبب رفض الوصفة'); if (!ok && reason === null) return; return run(() => api('POST', `/api/pharmacy/orders/${id}/rx`, { ok, reason }), 'تم.'); },
  phPay: (id) => confirm('يُحجز المبلغ من محفظتك حتى تستلم. تتابع؟') && run(() => api('POST', `/api/pharmacy/orders/${id}/pay`), 'دُفع. تجهّزه الصيدلية.'),
  phReady: (id) => run(() => api('POST', `/api/pharmacy/orders/${id}/ready`), 'أُبلغ الزبون.'),
  phRecv: (id) => confirm('استلمت طلبك كاملًا؟ يُحوَّل المال للصيدلية.') && run(() => api('POST', `/api/pharmacy/orders/${id}/received`), 'شكرًا.'),
  phCancel: (id) => { const r = prompt('سبب الإلغاء'); if (r === null) return; return run(() => api('POST', `/api/pharmacy/orders/${id}/cancel`, { reason: r }), 'أُلغي، ورُدّ المدفوع إن وُجد.'); },
  lvStart: (id) => lvStart(+id),
  lvClear: () => confirm('مسح رمز الوصول ومفتاح البث؟') && run(() => api('POST', '/api/live/settings', { mode: 'off', clear_secrets: true }), 'مُسحت، وتوقف الربط.'),
  lvStop: () => confirm('إيقاف البث؟') && lvEnd(true),
  chatHide: async (id) => { try { await api('POST', `/api/live/chat/msg/${id}/hide`); $(`.chatmsg[data-id="${id}"]`)?.classList.add('hid'); } catch (e) { toast(e.message, true); } },
  chatBan: async (id) => { if (!confirm('إيقاف هذا الشخص عن الكتابة في البث وإخفاء رسائله؟')) return; try { await api('POST', `/api/live/chat/ban/${id}`, { on: true }); toast('أُوقف عن الكتابة.'); } catch (e) { toast(e.message, true); } },
  teamOpen: (k) => { if (!$('#bzc')) return toast('الفريق غير متاح الآن.', true); chatOpen(true, k); },
  teamSelfRun: () => run(async () => { const r = await api('POST', '/api/team/autolearn/run'); toast(r.skipped ? 'الإصلاح الذاتي متوقف، أو المفتاح غير مضبوط.' : (r.words ? `صحّح نطق ${r.words} كلمات. ` : '') + (r.added ? `تعلّم ${r.added} دروس من ${r.convs} محادثة${r.mode === 'auto' ? ' وفُعّلت' : '، راجعها وفعّل ما يعجبك'}.` : 'لا محادثات تحتاج تحسينًا الآن 👍')); }),
  teamSuggest: () => run(async () => { const r = await api('POST', '/api/team/lessons/suggest'); toast(`اقتُرح ${r.added} درسًا. راجعها وفعّل ما يعجبك.`); }),
  teamLessonToggle: (v) => { const [id, on] = String(v).split(':'); run(() => api('POST', `/api/team/lessons/${id}/toggle`, { on: on === '1' }), on === '1' ? 'فُعّل الدرس.' : 'أُوقف الدرس.'); },
  lexTry: () => { const f = $('[data-form=lexSave]'); const t = f.say.value || f.word.value; if (!t) return toast('اكتب الكلمة أولًا.', true); playSample(`${t}`, f.m.value); },
  lexPlay: (t) => playSample(t, 'sec'),
  lexApprove: (id) => run(() => api('POST', `/api/team/lexicon/${id}/approve`), 'اعتُمد النطق.'),
  lexDel: (id) => run(() => api('POST', `/api/team/lexicon/${id}/delete`), 'حُذف.'),
  teamForget: (id) => { if (id !== 'all' || confirm('مسح كل ما يتذكره الفريق عنك؟')) run(() => api('POST', `/api/team/memory/${id}/delete`), 'تم.'); },
  teamLessonDel: (id) => { if (confirm('حذف هذا الدرس؟')) run(() => api('POST', `/api/team/lessons/${id}/delete`), 'حُذف.'); },
  teamToggle: (on) => run(() => api('POST', '/api/team/toggle', { on: on === '1' }), 'تم.'),
  teamPhotoReset: (k) => run(() => api('POST', `/api/team/photo/${k}`, { reset: true }), 'رجعت الصورة الأصلية.'),
  bookCancel: (id) => confirm('تلغي هذا الحجز؟') && run(() => api('POST', `/api/bookings/${id}/cancel`), 'أُلغي الحجز.', () => route()),
  bookDel: (id) => confirm('حذف الحجز نهائيًا؟ العرض الذي نشأ منه، إن وُجد، يبقى.') && run(() => api('POST', `/api/bookings/${id}/delete`), 'حُذف الحجز.', () => route()),
  asDel: (id) => confirm('حذف المقيّم نهائيًا؟ حجوزاته التي لم تُقيَّم تعود إلى «تم الاتصال».') && run(() => api('POST', `/api/assessors/${id}/delete`), 'حُذف المقيّم.', () => route()),
  unfeature: (id) => confirm('إلغاء تمييز هذا العرض؟ الرسم لا يُرد تلقائيًا.') && run(() => api('POST', `/api/auctions/${id}/flags`, { featured: false }), 'أُلغي التمييز.', () => route()),
  feeClear: () => confirm('مسح جدول الرسوم كله؟ تعود نسبة السوق وحدها كما كانت.') && run(() => api('POST', '/api/admin/fees', {}), 'مُسح الجدول.', () => route()),
  featureAuc: (id) => confirm('يُخصم رسم التمييز من محفظتك الآن ولا يُرد. تتابع؟') && run(() => api('POST', `/api/auctions/${id}/feature`), 'ميّزنا عرضك، وسيظهر أول القائمة.'),
  mediaOk: (id) => run(() => api('POST', `/api/media/${id}/approve`), 'اعتُمد الملف وظهر للجميع.'),
  rqStop: (id) => run(() => api('POST', `/api/requests/${id}/stop-repeat`), 'أُوقف التكرار الأسبوعي.'),
  smsToggle: () => run(() => api('POST', '/api/notifications/sms', { on: !S.me.notify_sms }), 'حُفظ اختيارك.'),
  arrived: (id) => run(() => api('POST', `/api/orders/${id}/arrived`), 'سُجّل وصول المواشي إلى المركز، وبدأت مدة الإيواء.'),
  staffReset: () => { S.staffPhone = S.staffDemo = null; route(); },
  authReset: () => { S.auth = null; route(); },
  authSms: async () => { try { await sendAuthCode(S.auth.phone, S.auth.signup, 'sms', S.auth.needs); toast('أرسلنا الرمز برسالة نصية.'); } catch (e) { toast(e.message, true); } },
  admTab: (k) => { S.admTab = k; route(); },
  admList: (k) => { S.admList = k; route(); },
  rejectListing: (id) => run(() => api('POST', `/api/auctions/${id}/reject`, {}), 'رُفض العرض ولن يُنشر.'),
  install: async () => { if (!S.installEvt) return; S.installEvt.prompt(); await S.installEvt.userChoice; S.installEvt = null; $('#install').hidden = true; },
  installLater: () => { $('#install').hidden = true; try { localStorage.setItem('hasad-install-later', String(Date.now())); } catch {} },
  liveSp: (k) => { S.liveSp = k; route(); },
  oilGrade: (k) => { S.oilGrade = k; route(); },
  oilAge: (k) => { S.oilAge = k; route(); },
  mkt: (k) => { S.mkt = k; route(); },
  mktCat: (k) => { S.mktCat = k; route(); },
  myF: (k) => { S.myF = k; route(); },
  logout: async () => { try { await api('POST', '/api/logout'); } catch {} await refreshMe(); toast('خرجت من حسابك.'); location.hash = PANEL ? '#/' : '#/site'; route(); },
  demoIn: async (id) => { try { await api('POST', '/api/login', { user_id: +id }); await refreshMe(); const nx = S.next || (PANEL ? (phone.matches ? '#/ops' : '#/admin') : '#/'); S.next = null; location.hash = nx; route(); } catch (e) { toast(e.message, true); } },
  installNow: () => { if (S.installEvt) S.installEvt.prompt(); else toast('من قائمة المتصفح اختر «إضافة إلى الشاشة الرئيسية».'); },
  homeCat: (k) => { if (k === 'auction') { S.mkt = 'auction'; S.mktCat = 'all'; } else { S.mkt = 'all'; S.mktCat = k; } location.hash = '#/auctions'; },
  stepQ: (d) => { const f = $('form[data-form="buy"]'), i = f.q; i.value = Math.min(+i.max, Math.max(+i.min, Math.round(((parseFloat(i.value) || 0) + +d) * 1000) / 1000)); i.dispatchEvent(new Event('input', { bubbles: true })); },
  feedCat: (k) => { S.feedCat = k; route(); },
  commSettle: (id) => run(() => api('POST', `/api/feed/centers/${id}/settle`), 'صُرف المستحق وصدر كشف الصرف.'),
  feedPicked: (id) => run(() => api('POST', `/api/feed/orders/${id}/picked_up`), 'سُجّل الاستلام والدفع.'),
  feedCancel: (id) => run(() => api('POST', `/api/feed/orders/${id}/cancelled`), 'أُلغي الحجز وعادت الكمية إلى المخزون.'),
  topup: () => run(() => api('POST', '/api/demo/topup', { currency: 'USD', amount: 5000_00, idem: uuid() }), 'أُضيف رصيد تجريبي'),
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (!b) return; b.disabled = true; Promise.resolve(ACTS[b.dataset.act]?.(b.dataset.id, b)).finally(() => (b.disabled = false)); });

document.querySelectorAll('.brandmark').forEach((e) => (e.innerHTML = ic('grain')));
// الإقلاع: إن انقطع الاتصال يظهر هيكل التطبيق برسالة واضحة، ويُعاد التحميل عند رجوعه
// ───────── شريط البورصة: أسعار السوق الآن من العروض المفتوحة ─────────
const TK_UNIT = { head: 'للرأس', tin: 'للتنكة', ton: 'للطن', bag: 'للكيس' };
const TK_LINK = { livestock: '#/livestock', oil: '#/oil', grain: '#/feed', feed: '#/feed' };
const tkName = (g) => (g.cat === 'livestock' ? SPECIES[g.sub] || 'مواشٍ' : g.cat === 'oil' ? `زيت زيتون${g.sub ? ` ${OIL_GRADE[g.sub]}` : ''}` : g.cat === 'grain' ? 'حبوب' : 'أعلاف');
async function loadTicker() {
  const el = $('#mticker');
  try {
    const items = await api('GET', '/api/ticker');
    if (!items.length) { el.hidden = true; return; }
    const one = items.map((g) => `<a class="tkr-i" href="${TK_LINK[g.cat]}"><b>${tkName(g)}</b> ${g.min === g.max ? `<span class="num">${money(g.min, g.currency)}</span>` : `من <span class="num">${money(g.min, g.currency)}</span> إلى <span class="num">${money(g.max, g.currency)}</span>`} <small>${TK_UNIT[g.unit]}، ${g.count === 1 ? 'عرض واحد' : g.count === 2 ? 'عرضان' : g.count <= 10 ? `${g.count} عروض` : `${g.count} عرضًا`}</small></a>`).join('<span class="tkr-sep" aria-hidden="true">◆</span>');
    // نسختان متتاليتان ليدور الشريط دون انقطاع؛ الثانية مخفية عن قارئ الشاشة
    el.innerHTML = `<span class="tkr-label">البورصة</span><div class="tkr-view"><div class="tkr-track"><div class="tkr-set">${one}</div><div class="tkr-set" aria-hidden="true">${one.replace(/<a /g, '<a tabindex="-1" ')}</div></div></div>`;
    el.hidden = false;
  } catch { /* بلا اتصال: يبقى آخر شريط */ }
}
setInterval(loadTicker, 60_000);

// ───────── الدلال: خدمة العملاء بالذكاء الاصطناعي (Claude عبر الخادم) ─────────
const chatHtml = (t) => esc(t).replace(/(#\/[a-z0-9/-]+)/gi, '<a href="$1" data-chatlink>$1</a>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
const CHAT = { on: false, busy: false, msgs: [] };
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: (k) => { try { localStorage.removeItem(k); } catch {} } };
function chatConv() { let c = CHAT.conv || store.get('bz-conv'); if (!c) { c = uuid().replace(/[^A-Za-z0-9-]/g, ''); store.set('bz-conv', c); } return (CHAT.conv = c); }
// ───── الصوت: سؤال بالكلام، ورد مقروء بصوت عربي من المتصفح نفسه (بلا مفتاح ولا تكلفة) ─────
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const TTS = 'speechSynthesis' in window ? window.speechSynthesis : null;
const VOICE = { on: store.get('bz-voice') === '1', ar: null, rec: null, listening: false };
function pickVoice() { const vs = TTS?.getVoices() || []; VOICE.ar = vs.find((v) => /^ar[-_]SY/i.test(v.lang)) || vs.find((v) => /^ar[-_](JO|LB|SA|EG)/i.test(v.lang)) || vs.find((v) => /^ar/i.test(v.lang)) || null; }
if (TTS) { pickVoice(); TTS.addEventListener?.('voiceschanged', pickVoice); }
// ما يُقرأ: بلا روابط ولا رموز، والعملة بالكلمات
const spoken = (t) => speechText(applyLexicon(t, CHAT.lex)); // «د.» تُقرأ «الدكتور»، والوحدات والرموز تُنطق كلامًا
// الصوت الطبيعي من الخادم إن فُعّل (Azure أو OpenAI أو ElevenLabs)، وإلا صوت المتصفح
function hush() { VOICE.seq = (VOICE.seq || 0) + 1; TTS?.cancel(); const a = VOICE.audio; if (a) { VOICE.audio = null; a.pause(); if (a.src.startsWith('blob:')) URL.revokeObjectURL(a.src); } VOICE.end?.(); talking(false); }
// صوت أنثوي للسكرتيرة وذكوري للباقين حين يُقرأ بصوت المتصفح
const FEMALE = /female|woman|amany|zariyah|salma|laila|hoda|mouna|sana|fatima|rana|reem|maged?a/i;
function speakBrowser(text, member) {
  if (!TTS) return Promise.resolve();
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(spoken(text)), vs = TTS.getVoices().filter((v) => /^ar/i.test(v.lang));
    const she = member === 'sec', v = (she ? vs.find((x) => FEMALE.test(x.name)) : vs.find((x) => /^ar[-_]SY/i.test(x.lang) && !FEMALE.test(x.name)) || vs.find((x) => !FEMALE.test(x.name))) || VOICE.ar;
    u.lang = v?.lang || 'ar-SA'; if (v) u.voice = v; u.rate = 0.95; u.pitch = she && !(v && FEMALE.test(v.name)) ? 1.35 : member === 'vet' ? 0.9 : 1;
    u.onstart = () => talking(true); u.onend = u.onerror = () => { talking(false); done(); };
    TTS.speak(u); setTimeout(done, 30000);
  });
}
// يرجع وعدًا يكتمل حين ينتهي الكلام فعلًا (لا حين يبدأ التحميل)
// يجلب صوت الجملة من الخادم مسبقًا (ليُحمَّل أثناء رنة الانتظار بدل سكوت بعدها)
function fetchVoice(text, member) {
  if (!CHAT.natural) return Promise.resolve(null);
  return fetch('/api/assistant/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, member }) })
    .then((r) => (r.ok ? r.blob() : null)).catch(() => null);
}
// الجوال (خاصة الآيفون) لا يسمح بتشغيل صوت بعد انتظار إلا إن «فُتح» الصوت بلمسة من الزبون؛
// فنفتح عنصر صوت واحدًا وسياق الرنة عند أول لمسة، ونعيد استعمالهما لكل الكلام
const SILENT = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYwLjE2LjEwMAAAAAAAAAAAAAAA//NwwAAAAAAAAAAAAEluZm8AAAAPAAAABgAAAykAWlpaWlpaWlpaWlpaWlpaWnt7e3t7e3t7e3t7e3t7e3t7nJycnJycnJycnJycnJycnL29vb29vb29vb29vb29vb293t7e3t7e3t7e3t7e3t7e3t7/////////////////////AAAAAExhdmM2MC4zMQAAAAAAAAAAAAAAACQCowAAAAAAAAMpso+sIAAAAAAAAAAAAAAAAAD/80DEAAAAA0gAAAAATEFNRTMuMTAwVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zQsRbAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zQMSkAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NCxKMAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NAxKQAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/80LEowAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=';
function unlockAudio() {
  try { const C = window.AudioContext || window.webkitAudioContext; if (C) { HOLD.ac = HOLD.ac || new C(); HOLD.ac.resume?.(); } } catch {}
  if (!VOICE.el) { VOICE.el = new Audio(); VOICE.el.preload = 'auto'; }
  if (!VOICE.unlocked && !VOICE.audio) { const a = VOICE.el; a.src = SILENT; a.play().then(() => { VOICE.unlocked = true; }).catch(() => {}); }
}
document.addEventListener('pointerdown', (e) => { if (e.target.closest?.('#bzc, #bzstage, #bzc-fab')) unlockAudio(); }, true);
// الرد يُقسَّم جملًا: تبدأ الجملة الأولى فور جاهزيتها والباقي يتحمّل وهو يحكي (بدل انتظار صوت الرد كاملًا)
function chunksOf(text) {
  const sents = String(text || '').split(/\n+|(?<=[^\d\s][.!؟?…])\s+/).map((x) => x.trim()).filter(Boolean), out = [];
  for (const x of sents) { const last = out.at(-1); if (last != null && (out.length === 1 ? last.length < 40 : last.length + x.length < 220)) out[out.length - 1] = `${last}\n${x}`; else out.push(x); }
  return out.length ? out : [String(text || '')];
}
function playBlob(blob, seq) {
  const a = VOICE.audio = VOICE.el || (VOICE.el = new Audio());
  a.src = URL.createObjectURL(blob);
  return new Promise((done) => {
    let started = false, fin = false;
    const end = () => { if (fin) return; fin = true; a.onplaying = a.onended = a.onpause = a.onerror = null; if (VOICE.end === end) VOICE.end = null; if (VOICE.audio === a) VOICE.audio = null; done(); };
    VOICE.end = end; // يُستدعى من hush عند المقاطعة حتى لو لم يبدأ الصوت بعد
    a.onplaying = () => { started = true; if (seq === VOICE.seq) talking(true); };
    a.onended = a.onerror = end;
    a.onpause = () => { if (started) end(); }; // تغيير المصدر قد يطلق «توقّف» قديمًا قبل البدء، فلا نعتدّ به
    a.play().catch(end);
  });
}
// يرجع وعدًا يكتمل حين ينتهي الكلام فعلًا. pre: صوت الجملة الأولى إن جُلب مسبقًا
async function speak(text, member = CHAT.member || 'dallal', pre) {
  hush();
  if (!CHAT.natural) return speakBrowser(text, member);
  const seq = VOICE.seq, parts = chunksOf(text), jobs = [];
  const get = (i) => (i < parts.length ? (jobs[i] ??= i === 0 && pre ? Promise.resolve(pre) : fetchVoice(parts[i], member)) : null);
  get(0); get(1);
  for (let i = 0; i < parts.length; i++) {
    const blob = await get(i);
    if (seq !== VOICE.seq) return; // قوطع أو جاء رد أحدث
    if (!blob) { if (i === 0) return speakBrowser(text, member); continue; }
    get(i + 2);
    await playBlob(blob, seq);
    if (seq !== VOICE.seq) return;
  }
  talking(false);
}
// ───── المكالمة الصوتية: صورة الشخص كاملة في الصفحة وحده، وتتبدّل حين يُستدعى زميله ─────
const STAGE = { on: false };
function talking(on) { $('#bzc')?.classList.toggle('speaking', on); $('#bzstage')?.classList.toggle('speaking', on); if (!on && STAGE.on && !VOICE.listening && !CHAT.busy) stageState('idle'); else if (on) stageState('speak'); }
const STAGE_TXT = { idle: 'اضغط الميكروفون واحكي', listen: 'عم يسمعك… احكي، وسكوتك يرسل', think: 'عم يفكّر…', speak: 'عم يحكي… اضغط الميكروفون لتقاطعه', hold: 'على الخط… لحظات ويرد عليك 🎵' };
// موسيقى انتظار هادئة تُولَّد في المتصفح (لحن بسيط من تأليفنا، بلا ملفات ولا حقوق)
const HOLD = {
  start() {
    try {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
      const ac = this.ac = this.ac || new C(); ac.resume?.();
      const out = this.out = ac.createGain(); out.gain.value = 0; out.connect(ac.destination);
      out.gain.linearRampToValueAtTime(0.09, ac.currentTime + 0.6);
      const notes = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880, 698.46, 523.25, 659.25, 783.99, 1046.5, 987.77, 783.99, 659.25, 587.33];
      const bass = [130.81, 174.61, 130.81, 196];
      let i = 0;
      const tick = () => {
        const t = ac.currentTime, f = notes[i % notes.length];
        const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
        o.connect(g).connect(out); o.start(t); o.stop(t + 0.6);
        if (i % 4 === 0) { const b = ac.createOscillator(), bg = ac.createGain(); b.type = 'sine'; b.frequency.value = bass[(i / 4) % bass.length];
          bg.gain.setValueAtTime(0.35, t); bg.gain.exponentialRampToValueAtTime(0.001, t + 1.4); b.connect(bg).connect(out); b.start(t); b.stop(t + 1.5); }
        i++;
      };
      // رنّتان مثل رنة الهاتف أولًا، ثم لحن الانتظار
      const ring = (t0) => { for (const [st, en] of [[0, 1], [1.4, 2.4]]) { const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 425; o2.frequency.value = 450;
        g.gain.setValueAtTime(0, t0 + st); g.gain.linearRampToValueAtTime(0.35, t0 + st + 0.04); g.gain.setValueAtTime(0.35, t0 + en - 0.05); g.gain.linearRampToValueAtTime(0, t0 + en);
        o.connect(g); o2.connect(g); g.connect(out); o.start(t0 + st); o2.start(t0 + st); o.stop(t0 + en); o2.stop(t0 + en); } };
      ring(ac.currentTime);
      this.delay = setTimeout(() => { if (!this.out) return; tick(); this.timer = setInterval(tick, 300); }, 2900);
    } catch {}
  },
  stop() {
    clearInterval(this.timer); clearTimeout(this.delay); this.timer = null;
    const ac = this.ac, out = this.out; if (!ac || !out) return;
    try { out.gain.cancelScheduledValues(ac.currentTime); out.gain.setValueAtTime(out.gain.value, ac.currentTime); out.gain.linearRampToValueAtTime(0, ac.currentTime + 0.4); setTimeout(() => out.disconnect(), 500); } catch {}
    this.out = null;
  },
};
function stageState(st) { const g = $('#bzstage'); if (!g) return; g.dataset.state = st; $('#bzs-st').textContent = STAGE_TXT[st] || ''; }
function stageCaption(t, mine) { const c = $('#bzs-cap'); if (!c) return; c.innerHTML = t ? `${mine ? '<span class="small">أنت: </span>' : ''}${esc(spoken(t))}` : ''; c.classList.toggle('mine', !!mine); }
function stageWho(k, enter) {
  const g = $('#bzstage'); if (!g) return;
  g.dataset.member = k; const cm = $('#bzs-cam'); if (cm) cm.hidden = !['vet', 'agri'].includes(k);
  $('#bzs-who').innerHTML = `<img class="bzs-pic${enter ? ' enter' : ''}" src="${avatarOf(k)}" alt="${esc(memberName(k))}"><b>${esc(memberName(k))}</b><small>${esc(memberRole(k))}</small>`;
}
function stageOpen() {
  if (CHAT.mode !== 'team') return;
  if (!$('#bzstage')) document.body.insertAdjacentHTML('beforeend', `<div id="bzstage" class="bzstage" role="dialog" aria-label="مكالمة صوتية مع فريق البيزار" data-state="idle">
    <button type="button" class="bzs-x" data-stage="close" aria-label="رجوع للمحادثة">✕</button>
    <div class="bzs-who" id="bzs-who"></div><p class="bzs-st" id="bzs-st"></p><div class="bzs-cap" id="bzs-cap" aria-live="polite"></div>
    <div class="bzs-ctl">${SR || canRec() ? `<button type="button" class="bzs-mic" data-stage="mic" aria-label="احكي">${IC_MIC}</button>` : '<p class="small">متصفحك لا يدعم الكلام، اكتب من المحادثة.</p>'}<label class="bzs-cam" id="bzs-cam" title="صوّر الحيوان أو النبات" aria-label="صوّر">📷<input type="file" accept="image/*" capture="environment" hidden></label><button type="button" class="bzs-txt" data-stage="close">اكتب بدل الكلام</button></div></div>`);
  STAGE.on = true; $('#bzstage').hidden = false; document.body.classList.add('bzs-open');
  stageWho(CHAT.member, true); stageCaption(''); stageState('idle');
  $('#bzstage').onclick = (e) => {
    if (e.target.closest('.bzs-who') && $('#bzstage').classList.contains('speaking')) { hush(); listen(); return; } // مقاطعة: لمسة على الصورة
    const b = e.target.closest('[data-stage]'); if (!b) return; if (b.dataset.stage === 'close') stageClose(); else if (b.dataset.stage === 'mic') listen();
  };
  const cam = $('#bzs-cam input');
  cam.onchange = () => { const f = cam.files[0]; cam.value = ''; if (!f) return; if (!S.me) return toast('سجّل الدخول لترسل صورة.', true); hush(); REC.stop(); stageCaption('📷 أرسلت صورة', true); chatSend('', true, f); };
}
function stageClose() { STAGE.on = false; STAGE.stream?.getTracks().forEach((t) => t.stop()); STAGE.stream = null; VOICE.rec?.abort?.(); REC.stop(); hush(); HOLD.stop(); const g = $('#bzstage'); if (g) g.hidden = true; document.body.classList.remove('bzs-open'); chatRender(); }
// التسجيل وإرسال الصوت للخادم: يفهم الشامي ويعمل على الآيفون؛ يتوقف وحده بعد ثانية ونصف من السكوت
const REC = { on: false, stop() {} };
const canRec = () => !!(CHAT.stt && navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
async function listenRec() {
  if (REC.on) { REC.stop(); return; }
  hush();
  const q = $('#bzc-q'), mic = $('#bzc-mic');
  // استجابة فورية: الحالة تتغيّر لحظة الضغط، والميكروفون يبقى مفتوحًا طول المكالمة فلا يُطلب كل مرة
  stageState('listen'); mic?.classList.add('on');
  let stream = STAGE.on && STAGE.stream?.active ? STAGE.stream : null;
  try { stream ||= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch { mic?.classList.remove('on'); toast('اسمح للمتصفح باستعمال الميكروفون ثم أعد المحاولة.', true); stageState('idle'); return; }
  if (STAGE.on) STAGE.stream = stream;
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined), parts = [];
  mr.ondataavailable = (e) => { if (e.data?.size) parts.push(e.data); };
  const AC = window.AudioContext || window.webkitAudioContext, ac = new AC(), an = ac.createAnalyser(); an.fftSize = 1024;
  ac.createMediaStreamSource(stream).connect(an);
  // كشف الكلام يتكيّف مع الميكروفون: يقيس ضجيج الغرفة أول نصف ثانية، والكلام ما علا فوقه بوضوح
  // (عتبة ثابتة كانت أعلى من صوت ميكروفونات اللابتوب الهادئة، فيضغط الزبون ولا يحصل شيء)
  const buf = new Float32Array(an.fftSize), t0 = Date.now(), lvl = $('#bzstage .bzs-mic');
  let said = false, loud = t0, floor = 1, peak = 0, hits = 0;
  const tick = setInterval(() => {
    an.getFloatTimeDomainData(buf); let e = 0; for (const x of buf) e += x * x;
    const rms = Math.sqrt(e / buf.length), now = Date.now();
    if (now - t0 < 500) floor = Math.min(floor, rms || 1);
    const th = Math.max(0.008, Math.min(floor, 0.05) * 2.5 + 0.004); peak = Math.max(peak, rms);
    lvl?.style.setProperty('--lvl', Math.min(1, rms / (th * 4)).toFixed(2)); // حلقة الميكروفون تنبض مع صوتك
    if (now - t0 >= 300 && rms > th) { if (++hits >= 2) { said = true; loud = now; } } else hits = 0;
    if ((said && now - loud > 1100) || now - t0 > 45_000 || (!said && now - t0 > 9000)) REC.stop();
  }, 100);
  const ui = (on) => { VOICE.listening = on; mic?.classList.toggle('on', on); mic?.setAttribute('aria-pressed', String(on)); if (q) q.placeholder = on ? 'تكلّم الآن… وسكوتك يرسل' : 'اكتب سؤالك هنا'; };
  REC.stop = () => { if (!REC.on) return; REC.on = false; clearInterval(tick); try { mr.stop(); } catch {} };
  mr.onstop = async () => {
    if (!STAGE.on || STAGE.stream !== stream) stream.getTracks().forEach((t) => t.stop()); ac.close?.(); ui(false); lvl?.style.removeProperty('--lvl');
    // ما تبيّن كلام واضح: إن وصل صوت أصلًا نرسله للفهم احتياطًا، وإلا نقول للزبون بدل السكوت
    if (!parts.length || (!said && peak < 0.01)) { toast('ما وصلني صوتك — تأكد أن الميكروفون شغّال وقرّبه منك، أو اكتب سؤالك.', true); stageState('idle'); return; }
    stageState('think'); if (q) q.placeholder = 'عم أفهم كلامك…';
    const blob = new Blob(parts, { type: (mr.mimeType || mime || 'audio/webm').split(';')[0] });
    try {
      const r = await fetch('/api/team/stt', { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
      const j = await r.json(); if (!j.ok) throw new Error(j.message);
      const t = j.data.text;
      if (q) q.placeholder = 'اكتب سؤالك هنا';
      if (t) { stageCaption(t, true); chatSend(t, true); } else { toast('ما سمعت كلامًا واضحًا، جرّب مرة ثانية.', true); stageState('idle'); }
    } catch (e) { toast(e.message || 'تعذّر فهم التسجيل، اكتب سؤالك.', true); stageState('idle'); if (q) q.placeholder = 'اكتب سؤالك هنا'; }
  };
  REC.on = true; ui(true); stageState('listen'); mr.start(250);
}
function listen() {
  if (canRec()) return listenRec();
  if (!SR) return;
  if (VOICE.listening) { VOICE.rec?.stop(); return; }
  hush();
  const r = VOICE.rec = new SR(); r.lang = 'ar-SY'; r.interimResults = true; r.maxAlternatives = 1;
  const q = $('#bzc-q'), mic = $('#bzc-mic'); let final = '';
  r.onstart = () => { VOICE.listening = true; stageState('listen'); mic?.classList.add('on'); mic?.setAttribute('aria-pressed', 'true'); q.placeholder = 'تكلّم الآن…'; };
  r.onresult = (e) => { let t = ''; for (const x of e.results) { t += x[0].transcript; if (x.isFinal) final = t; } q.value = t; stageCaption(t, true); };
  r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('اسمح للمتصفح باستعمال الميكروفون ثم أعد المحاولة.', true); else if (e.error !== 'no-speech' && e.error !== 'aborted') toast('لم أسمعك جيدًا، أعد المحاولة.', true); };
  r.onend = () => { VOICE.listening = false; mic?.classList.remove('on'); mic?.setAttribute('aria-pressed', 'false'); if (!(final || q.value).trim()) stageState('idle'); q.placeholder = 'اكتب سؤالك هنا'; const t = (final || q.value).trim(); if (t) { q.value = ''; chatSend(t, true); } };
  try { r.start(); } catch { VOICE.listening = false; }
}
function setVoice(on) { VOICE.on = on; store.set('bz-voice', on ? '1' : '0'); const b = $('#bzc-spk'); if (b) { b.setAttribute('aria-pressed', on); b.title = on ? 'إيقاف الرد بالصوت' : 'الرد بالصوت'; b.classList.toggle('on', on); } if (!on) hush(); }
const IC_MIC = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg>';
const IC_SPK = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
// ───── فريق البيزار: السكرتيرة والطبيب والمهندس والدلال، كل واحد بصورته واسمه وصوته ─────
const TEAM_ORDER = ['sec', 'vet', 'agri', 'dallal'];
const TEAM_SUG = {
  sec: ['بدي الدكتور', 'ابعتلي المهندس الزراعي', 'بدي أسأل عن الأسعار', 'مين أنتو؟'],
  vet: ['نعجتي ما عم تاكل وحرارتها عالية', 'شو برنامج تلقيح الغنم؟', 'خلطة علف تسمين للخواريف', 'دوا للديدان عند الماعز'],
  agri: ['إيمتى بزرع القمح البعل؟', 'ورق الزيتون عم يصفرّ', 'كم سماد بحط للدونم؟', 'مبيد للمن على الخضار'],
  dallal: ['كم سعر الخروف اليوم؟', 'كيف أبيع زيت الزيتون؟', 'وين وصل طلبي؟', 'كيف يصير الاستلام من المركز؟'],
};
const avatarOf = (k) => { const m = CHAT.team?.[k]; return m?.photo ? `/team-av/${m.photo}` : k === 'dallal' ? '/assets/assistant.webp' : `/assets/team/${k}.svg`; };
const memberName = (k) => CHAT.team?.[k]?.name || 'الدلال';
const memberRole = (k) => CHAT.team?.[k]?.role || '';
const greetOf = (k) => ({ sec: `أهلين وسهلين، معك ${memberName('sec')} من فريق البيزار. قلّي شو بتحتاج، وبوصلك للدكتور أو المهندس أو الدلال.`,
  vet: `أهلين، معك ${memberName('vet')}، الطبيب البيطري. احكيلي شو صاير مع غنمك أو ماعزك أو بقرك، وإذا فيك صوّرلي الحيوان.`,
  agri: `أهلين، معك ${memberName('agri')}، المهندس الزراعي. شو زارع، ووين، وشو المشكلة؟ وإذا فيك صوّرلي الورقة أو الثمرة.`,
  dallal: `أهلين، معك ${memberName('dallal')}، دلّال سوق البيزار. اسألني عن الأسعار أو العروض أو البيع والشراء أو حالة طلبك.` })[k];
function teamConv() { let c = CHAT.tconv || store.get('bz-tconv'); if (!c) { c = uuid().replace(/[^A-Za-z0-9-]/g, ''); store.set('bz-tconv', c); } return (CHAT.tconv = c); }
function chatHead() {
  const k = CHAT.mode === 'team' ? CHAT.member : 'dallal';
  $('#bzc-who').innerHTML = `<img class="bzc-av lg" src="${avatarOf(k)}" alt="" width="58" height="58"><div><b>${esc(CHAT.mode === 'team' ? memberName(k) : 'الدلال')}</b><small>${esc(CHAT.mode === 'team' ? memberRole(k) : 'يرد فورًا، ويحوّلك لموظف عند الحاجة')}</small></div>`;
  $('#bzc').dataset.member = k;
  const row = $('#bzc-team'); if (row) row.innerHTML = TEAM_ORDER.map((m) => `<button type="button" class="bzc-mem ${m === k ? 'on' : ''}" data-chat="member" data-m="${m}" aria-pressed="${m === k}" title="اطلب ${esc(memberRole(m))}"><img src="${avatarOf(m)}" alt="" width="40" height="40"><span>${esc(memberName(m))}</span></button>`).join('');
  $('#bzc-sug').innerHTML = (CHAT.mode === 'team' ? TEAM_SUG[k] : TEAM_SUG.dallal).map((q) => `<button type="button" class="chip" data-chat="ask">${esc(q)}</button>`).join('');
  $('#bzc-img').hidden = !(CHAT.mode === 'team' && ['vet', 'agri'].includes(k) && S.me);
  $('#bzc-staff').hidden = k !== 'dallal';
}
function chatRender() {
  const log = $('#bzc-log'); if (!log) return;
  const k = CHAT.mode === 'team' ? CHAT.member : 'dallal';
  const who = (m) => CHAT.mode === 'team' ? `<span class="bzm-who"><img src="${avatarOf(m.member || 'dallal')}" alt="" width="22" height="22">${esc(memberName(m.member || 'dallal'))}</span>` : '';
  log.innerHTML = (CHAT.msgs.length ? '' : `<div class="bzm assistant">${who({ member: k })}${esc(CHAT.mode === 'team' ? greetOf(k) : 'أهلًا، أنا الدلال، أخدمك في سوق البيزار. اسألني كتابةً أو بصوتك عن الأسعار، أو العروض، أو طريقة البيع والشراء، أو حالة طلبك.')}</div>`)
    + CHAT.msgs.map((m, i) => m.role === 'sys' ? `<div class="bzm-sys" role="status">↪ ${esc(m.text)}</div>` : m.role === 'user' ? `<div class="bzm user">${m.img ? '<span class="small">📷 صورة</span><br>' : ''}${esc(m.text).replace(/\n/g, '<br>')}</div>`
      : `<div class="bzm assistant">${who(m)}${chatHtml(m.text)}${TTS || CHAT.natural ? `<button type="button" class="bzc-play" data-chat="play" data-i="${i}" aria-label="استمع للرد">${IC_SPK}</button>` : ''}${(m.offers || []).map((o, j) => offerCard(o, i, j)).join('')}${m.id ? `<span class="bzc-rate"><button type="button" data-chat="rate" data-id="${m.id}" data-s="1" class="${m.r === 1 ? 'on' : ''}" aria-label="مفيد">👍</button><button type="button" data-chat="rate" data-id="${m.id}" data-s="-1" class="${m.r === -1 ? 'on' : ''}" aria-label="غير مفيد">👎</button></span>` : ''}</div>`).join('')
    + (CHAT.busy ? `<div class="bzm assistant typing" aria-label="يكتب">${who({ member: k })}<i></i><i></i><i></i></div>` : '');
  $('#bzc-sug').hidden = CHAT.msgs.length > 0 && !CHAT.switched;
  log.scrollTop = log.scrollHeight;
}
// زر طلب جاهز لما وصفه الطبيب أو المهندس: من صيدلية البيزار أو من مركز الأعلاف
const offerCard = (o, i, j) => `<div class="bzc-offer"><div><b>${esc(o.name)}</b>${o.pack ? ` <span class="small">${esc(o.pack)}</span>` : ''}${o.unit ? ` <span class="small">(${esc(o.unit)})</span>` : ''}<br><span class="small">${esc(o.store)} · ${esc(o.price)}${o.rx ? ' · بوصفة' : ''}</span></div>
  <div class="row" style="gap:6px"><input type="number" min="1" max="1000" value="${o.qty || 1}" aria-label="الكمية" id="bzq-${i}-${j}" style="width:62px;padding:6px"><button type="button" class="btn sm" data-chat="order" data-i="${i}" data-j="${j}">${o.kind === 'feed' ? 'احجزه' : 'اطلبه'}</button></div></div>`;
// تجربة نطق كلمة بصوت أحد أعضاء الفريق (بلا قاموس، لنسمع الإملاء كما هو)
async function playSample(text, member) {
  try { const r = await fetch('/api/assistant/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, member, raw: true }) }); if (!r.ok) throw 0; new Audio(URL.createObjectURL(await r.blob())).play(); }
  catch { toast('تعذّر تشغيل الصوت. تأكد من إعداد الصوت الطبيعي.', true); }
}
async function chatOrder(i, j) {
  const o = CHAT.msgs[i]?.offers?.[j]; if (!o) return;
  if (!S.me) { toast('سجّل الدخول لتطلب.', true); return; }
  const qty = Math.max(1, Math.round(+$(`#bzq-${i}-${j}`)?.value || o.qty || 1));
  try {
    if (o.kind === 'pharmacy') await api('POST', '/api/pharmacy/orders', { store_id: o.store_id, items: [{ product_id: o.id, qty }], delivery: false });
    else await api('POST', `/api/feed/stock/${o.id}/reserve`, { bags: qty, idem: uuid(), pay: 'cash' });
    CHAT.msgs.push({ role: 'sys', text: o.kind === 'pharmacy' ? `أُنشئ طلب ${o.name} × ${qty} من ${o.store}. أكمل الدفع من صفحة الصيدليات.` : `حُجز ${o.name} × ${qty} في ${o.store}.` });
    chatSave(); chatRender();
    toast(o.kind === 'pharmacy' ? 'تم الطلب. ادفعه من «الصيدليات».' : 'تم الحجز.');
  } catch (e) { toast(e.message, true); }
}
function chatSave() { store.set('bz-msgs', JSON.stringify(CHAT.msgs.slice(-40))); store.set('bz-member', CHAT.member || 'sec'); }
// يبدّل العضو الظاهر: يدخل بصورته واسمه ويرحّب
function setMember(k, greet = true) {
  if (!TEAM_ORDER.includes(k) || CHAT.mode !== 'team') return;
  const changed = CHAT.member !== k; CHAT.member = k; CHAT.switched = greet;
  // في المكان نفسه: يخرج الحالي، ثم يدخل من حُوِّل إليه
  const show = () => { chatHead(); if (STAGE.on) stageWho(k, true); const av = $('#bzc-who .bzc-av'); av?.classList.remove('enter'); void av?.offsetWidth; av?.classList.add('enter'); };
  if (changed) { $('#bzc-who')?.classList.add('leave'); $('#bzs-who')?.classList.add('leave'); setTimeout(() => { $('#bzc-who')?.classList.remove('leave'); $('#bzs-who')?.classList.remove('leave'); show(); }, 320); } else show();
  if (changed && greet && CHAT.msgs.length) { CHAT.msgs.push({ role: 'assistant', member: k, text: greetOf(k) }); if (VOICE.on) speak(greetOf(k), k); }
  chatSave(); chatRender();
}
function shrinkImage(file) {
  return new Promise((res, rej) => { const im = new Image(), u = URL.createObjectURL(file); im.onload = () => { const r = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * r); c.height = Math.round(im.height * r); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', 0.82).split(',')[1]); }; im.onerror = rej; im.src = u; });
}
async function chatSend(text, byVoice, fileArg) {
  text = (text || '').trim(); const file = fileArg || $('#bzc-file')?.files?.[0];
  if ((!text && !file) || CHAT.busy) return;
  CHAT.switched = false;
  CHAT.msgs.push({ role: 'user', text: text || 'شو شايف بهالصورة؟', img: !!file }); CHAT.busy = true; chatRender(); if (STAGE.on) { byVoice = true; stageState('think'); }
  try {
    if (CHAT.mode === 'team') {
      const image = file ? { media_type: 'image/jpeg', data: await shrinkImage(file) } : undefined; if (file && !fileArg) $('#bzc-file').value = '', $('#bzc-img').classList.remove('on');
      const r = await api('POST', `/api/team/${CHAT.member}/ask`, { conv: teamConv(), text, image, defer: true, voice: STAGE.on && byVoice });
      const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
      const voiced = VOICE.on || byVoice; let lastSpeech = null;
      const say = async (x, waitVoice, pre) => {
        if (x.member !== CHAT.member) setMember(x.member, false);
        CHAT.msgs.push({ role: 'assistant', member: x.member, text: x.text, id: x.id, offers: x.offers?.length ? x.offers : undefined }); chatRender();
        if (STAGE.on) stageCaption(x.text);
        if (voiced) { const p = speak(x.text, x.member, pre || undefined); lastSpeech = p; if (waitVoice) await p; }
      };
      // طلب رد الزميل يبدأ فورًا بالتوازي مع كلام السكرتيرة، كي لا يطول الانتظار
      const pk = r.pending ? api('POST', '/api/team/pickup', { conv: teamConv() }) : null;
      pk?.catch(() => {});
      CHAT.busy = !!r.pending;
      for (const [i, x] of r.replies.entries()) await say(x, !!r.pending || i < r.replies.length - 1);
      if (r.pending) {
        // انتهت جملة التحويل: يسكت صوت السكرتيرة، وتبدأ رنة الانتظار حتى يرد الزميل
        hush();
        const from = CHAT.member;
        CHAT.msgs.push({ role: 'sys', text: `حوّلت ${memberName(from)} المحادثة إلى ${memberName(r.member)}، ${memberRole(r.member)} — على الخط لحظات 🎵` });
        CHAT.busy = true; setMember(r.member, false); chatRender(); if (STAGE.on) stageState('hold');
        HOLD.start();
        let p, pre;
        try {
          [p] = await Promise.all([pk, wait(3000)]);
          // صوت الزميل يُجهَّز والرنة شغّالة، فيرد فور ما تسكت الموسيقى بلا فراغ
          if (voiced && p.replies[0]) pre = await Promise.race([fetchVoice(chunksOf(p.replies[0].text)[0], p.replies[0].member), wait(15000).then(() => null)]);
        } finally { HOLD.stop(); }
        CHAT.busy = false;
        for (const [i, x] of p.replies.entries()) await say(x, i < p.replies.length - 1, i === 0 ? pre : undefined);
      }
      // في المكالمة: بعد ما يخلص الرد يرجع الميكروفون يسمع وحده، مثل مكالمة هاتف
      if (STAGE.on && voiced) (lastSpeech || Promise.resolve()).then(() => setTimeout(() => { if (STAGE.on && !REC.on && !VOICE.listening && !CHAT.busy) listen(); }, 350));
    } else { const r = await api('POST', '/api/assistant', { conv: chatConv(), text }); CHAT.msgs.push({ role: 'assistant', text: r.reply }); if (VOICE.on || byVoice) speak(r.reply, 'dallal'); }
  } catch (e) { CHAT.msgs.push({ role: 'assistant', member: CHAT.member, text: e.code === 'FORBIDDEN' ? 'بدأت محادثة جديدة، أعد سؤالك.' : e.message }); if (e.code === 'FORBIDDEN') chatReset(true); }
  CHAT.busy = false; chatSave(); chatRender(); if (STAGE.on && !VOICE.audio && !TTS?.speaking) stageState('idle');
}
function chatReset(keep) { CHAT.conv = null; CHAT.tconv = null; store.del('bz-conv'); store.del('bz-tconv'); if (!keep) { CHAT.msgs = []; store.del('bz-msgs'); if (CHAT.mode === 'team') { CHAT.member = 'sec'; chatHead(); } } chatRender(); }
function chatOpen(on, member) {
  const p = $('#bzc'); if (!p) return;
  p.hidden = !on; $('#bzc-fab').setAttribute('aria-expanded', on);
  document.body.classList.toggle('bzc-open', on);
  if (on) { if (member) setMember(member); else chatHead(); chatRender(); setTimeout(() => $('#bzc-q')?.focus(), 50); }
}
async function chatInit() {
  let st = null;
  try { st = await api('GET', '/api/team'); } catch {}
  if (st?.ready) { CHAT.mode = 'team'; CHAT.on = true; CHAT.team = st.members; CHAT.natural = !!st.voice; CHAT.stt = !!st.stt; CHAT.lex = st.lexicon || []; }
  else { try { const a = await api('GET', '/api/assistant'); CHAT.on = a.enabled; CHAT.natural = !!a.voice; CHAT.mode = 'old'; } catch { CHAT.on = false; } }
  if (!CHAT.on || $('#bzc-fab')) return;
  CHAT.member = 'sec'; // السكرتيرة أول من يرد كلما فُتح التطبيق
  try { CHAT.msgs = JSON.parse(store.get(CHAT.mode === 'team' ? 'bz-msgs' : 'bz-msgs') || '[]'); } catch { CHAT.msgs = []; }
  const team = CHAT.mode === 'team';
  document.body.insertAdjacentHTML('beforeend', `<button type="button" id="bzc-fab" class="bzc-fab${team ? ' team' : ''}" aria-controls="bzc" aria-expanded="false">${team ? `<img class="bzc-av" src="${avatarOf('sec')}" alt="" width="36" height="36"><span>فريق البيزار</span>` : `<img class="bzc-av" src="/assets/assistant.webp" alt="" width="36" height="36"><span>اسأل الدلال</span>`}</button>
  <section id="bzc" class="bzc${team ? ' team' : ''}" role="dialog" aria-label="${team ? 'فريق البيزار' : 'الدلال'}" hidden>
    <header class="bzc-h"><div class="bzc-who" id="bzc-who"></div>
      ${TTS || CHAT.natural ? `<button type="button" id="bzc-spk" class="bzc-x ${VOICE.on ? 'on' : ''}" data-chat="voice" aria-pressed="${VOICE.on}" title="${VOICE.on ? 'إيقاف الرد بالصوت' : 'الرد بالصوت'}" aria-label="الرد بالصوت">${IC_SPK}</button>` : ''}
      <button type="button" class="bzc-x" data-chat="new" title="محادثة جديدة" aria-label="محادثة جديدة">↺</button><button type="button" class="bzc-x" data-chat="close" aria-label="إغلاق">✕</button></header>
    
    <div class="bzc-log" id="bzc-log" aria-live="polite"></div>
    <div class="bzc-sug" id="bzc-sug"></div>
    <form class="bzc-f" id="bzc-f">${SR || canRec() ? `<button type="button" id="bzc-mic" class="bzc-mic" data-chat="mic" aria-pressed="false" aria-label="اسأل بصوتك" title="اسأل بصوتك">${IC_MIC}</button>` : ''}<label class="bzc-mic bzc-img" id="bzc-img" title="أرفق صورة" hidden>📷<input type="file" id="bzc-file" accept="image/*" capture="environment" hidden></label><input id="bzc-q" name="q" maxlength="1000" placeholder="اكتب سؤالك هنا" autocomplete="off" aria-label="سؤالك"><button class="btn" type="submit">أرسل</button></form>
    <form class="bzc-human" id="bzc-human" hidden><input name="contact" maxlength="120" placeholder="اسمك ورقم جوالك" aria-label="اسمك ورقم جوالك" required><button class="btn sm" type="submit">أرسل للموظف</button></form>
    <button type="button" class="bzc-staff" id="bzc-staff" data-chat="human">كلّم موظفًا</button>
    <p class="bzc-note">${team ? 'فريق البيزار الذكي، يخدمك على مدار الساعة. نصائحه لا تغني عن معاينة الطبيب أو المهندس عند الحاجة. تقييمك 👍👎 يساعدنا نحسّن الفريق، وقد يطّلع فريق الجودة على المحادثة التي تقيّمها.' : 'مساعد آلي قد يخطئ. لا يبيع ولا يشتري عنك، ولا تكتب له كلمات مرور.'}</p>
  </section>`);
  chatHead();
  $('#bzc-fab').addEventListener('click', () => chatOpen($('#bzc').hidden));
  $('#bzc-f').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#bzc-q'); const t = q.value; q.value = ''; chatSend(t); });
  $('#bzc-file')?.addEventListener('change', (e) => $('#bzc-img').classList.toggle('on', !!e.target.files[0]));
  $('#bzc-human').addEventListener('submit', (e) => { e.preventDefault(); chatHuman(e.target.contact.value); });
  $('#bzc').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chat]'), a = e.target.closest('a[data-chatlink]');
    if (a && phone.matches) chatOpen(false);
    if (!b) return;
    if (b.dataset.chat === 'close') { chatOpen(false); hush(); VOICE.rec?.abort?.(); }
    else if (b.dataset.chat === 'new') chatReset();
    else if (b.dataset.chat === 'member') setMember(b.dataset.m);
    else if (b.dataset.chat === 'ask') chatSend(b.textContent);
    else if (b.dataset.chat === 'order') chatOrder(+b.dataset.i, +b.dataset.j);
    else if (b.dataset.chat === 'mic') { if (CHAT.mode === 'team') stageOpen(); listen(); }
    else if (b.dataset.chat === 'voice') setVoice(!VOICE.on);
    else if (b.dataset.chat === 'play') { const m = CHAT.msgs[+b.dataset.i]; speak(m?.text || '', m?.member || 'dallal'); }
    else if (b.dataset.chat === 'rate') { const m = CHAT.msgs.find((x) => x.id === +b.dataset.id); api('POST', `/api/team/rate/${b.dataset.id}`, { stars: +b.dataset.s }).then(() => { if (m) m.r = +b.dataset.s; chatSave(); chatRender(); toast('شكرًا لتقييمك.'); }).catch((err) => toast(err.message, true)); }
    else if (b.dataset.chat === 'human') { if (S.me) chatHuman(); else { $('#bzc-human').hidden = false; $('#bzc-human').contact.focus(); } }
  });
  document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (STAGE.on) stageClose(); else if (!$('#bzc').hidden) chatOpen(false); });
}
async function chatHuman(contact) {
  try {
    const r = await api('POST', '/api/assistant/human', { conv: CHAT.mode === 'team' ? teamConv() : chatConv(), contact });
    CHAT.msgs.push({ role: 'assistant', member: 'dallal', text: `وصل طلبك لفريق البيزار (رقم ${r.ticket}). يتواصلون معك قريبًا${S.me ? '، ويصلك إشعار في #/notifications' : ' على الرقم الذي كتبته'}.` });
    $('#bzc-human').hidden = true;
  } catch (e) { CHAT.msgs.push({ role: 'assistant', member: 'dallal', text: e.message }); }
  chatSave(); chatRender();
}

async function boot() { try { S.users = await api('GET', '/api/demo-users'); await refreshMe(); S.authInfo = await api('GET', '/api/auth/channel'); } catch { S.users ||= []; } await route(); loadTicker(); chatInit(); }
boot();

// ───────── تطبيق الجوال: التثبيت من المتصفح والعمل عند انقطاع الاتصال ─────────
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const snoozed = () => { try { return Date.now() - +(localStorage.getItem('hasad-install-later') || 0) < 7 * 24 * 3600 * 1000; } catch { return false; } };
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; if (!standalone && !snoozed()) $('#install').hidden = false; });
window.addEventListener('appinstalled', () => { $('#install').hidden = true; toast('ثُبّت التطبيق على هاتفك.'); });
// آيفون لا يعرض زر تثبيت: نشرح الطريق من قائمة المشاركة
if (!standalone && !snoozed() && /iphone|ipad|ipod/i.test(navigator.userAgent)) { $('#installHint').textContent = 'من زر المشاركة في Safari اختر «إضافة إلى الشاشة الرئيسية».'; $('#installBtn').hidden = true; $('#install').hidden = false; }
const net = () => { $('#netbar').hidden = navigator.onLine; };
window.addEventListener('online', () => { net(); boot(); }); window.addEventListener('offline', net); net();
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

// الجرس يتحدّث كل دقيقة، فيعلم البائع بالطلب الجديد والتطبيق مفتوح
setInterval(async () => { if (!S.me || !navigator.onLine) return; try { const n = (await api('GET', '/api/notifications')).unread; if (n !== S.unread) { if (n > S.unread) toast('وصلك إشعار جديد.'); S.unread = n; chrome(); } } catch {} }, 60_000);

// البحث في السوق: يخفي ما لا يطابق دون إعادة رسم الصفحة، فيبقى المؤشر في الحقل. يتجاهل التشكيل واختلاف الهمزات
const normAr = (t) => t.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
document.addEventListener('input', (e) => {
  const i = e.target.closest('[data-search]'); if (!i) return;
  const q = normAr(i.value.trim()), rows = [...document.querySelectorAll('#app .lrow, #app .lrow-s')]; let hit = 0; if (i.closest('.msearch')) S.mktQ = i.value.trim();
  for (const r of rows) { const ok = !q || normAr(r.textContent).includes(q); r.style.display = ok ? '' : 'none'; if (ok) hit++; }
  const none = document.querySelector('[data-nohit]'); if (none) none.style.display = q && !hit ? '' : 'none';
});

// الجداول على الجوال: كل صف بطاقة، وكل خانة سطر «العنوان: القيمة» مأخوذ من رأس الجدول
function cardTables() {
  for (const t of app.querySelectorAll('table:not(.doc-lines)')) { // جداول المستندات المالية تبقى جداول
    const heads = [...(t.querySelector('tr')?.querySelectorAll('th') || [])].map((th) => th.textContent.trim());
    if (!heads.length) continue;
    t.classList.add('tcards');
    for (const tr of t.querySelectorAll('tr')) {
      if (tr.querySelector('th')) { tr.classList.add('thead'); continue; }
      [...tr.children].forEach((td, j) => { if (heads[j]) td.dataset.label = heads[j]; if (!td.textContent.trim() && !td.querySelector('button,a,form,input,img')) td.classList.add('nil'); });
    }
  }
}
