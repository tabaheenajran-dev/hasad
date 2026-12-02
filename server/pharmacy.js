// الصيدليات البيطرية والزراعية: صيدلية مرخّصة تعتمدها الإدارة تعرض أصنافها بسعرها، ويطلب منها المربّي أو المزارع في محافظتها.
// المال يُحجز لدى البيزار حتى يستلم الزبون. الصنف الذي يحتاج وصفة لا يُدفع ثمنه قبل رفع صورة الوصفة وموافقة الصيدلية عليها.
import { tx } from './db.js';
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isManage, isAdmin, CURS, isMoney, transfer, setting, setSetting } from './xcommon.js';
import { registerFiles, filesOf } from './xfiles.js';

export const KINDS = { vet: 'صيدلية بيطرية', agri: 'صيدلية زراعية' };
export const ACCOUNT = { vet: 'vet_pharmacy', agri: 'agri_pharmacy' };
export const CATEGORIES = {
  vet: { medicine: 'أدوية', vaccine: 'لقاحات', antiparasitic: 'مضادات طفيليات', vitamins: 'فيتامينات ومعادن', disinfectant: 'مطهرات', tools: 'أدوات بيطرية', feed_additive: 'إضافات علفية', bundle: 'باقات' },
  agri: { pesticide: 'مبيدات حشرية', acaricide: 'مبيدات العنكبوت الأحمر (أكاروس)', fungicide: 'مبيدات فطرية', herbicide: 'مبيدات أعشاب', nematicide: 'مبيدات النيماتودا', oil_ipm: 'زيوت معدنية ومصائد', public_health: 'مبيدات منزلية وقوارض',
    fertilizer: 'أسمدة كيميائية وعناصر صغرى', organic: 'أسمدة عضوية ومحسّنات تربة', growth: 'منظمات نمو', seeds: 'بذور وشتول', sprayers: 'مرشات وماكينات رش', tools: 'أدوات وري', bundle: 'باقات' },
};
export const STATUS = { placed: 'بانتظار الدفع', rx_rejected: 'رُفضت الوصفة', paid: 'مدفوع، تجهّزه الصيدلية', ready: 'جاهز للاستلام', received: 'استُلم', cancelled: 'ملغى' };
const store = (db, id) => one(db, 'SELECT * FROM ph_stores WHERE id=?', id) ?? fail('NOT_FOUND', 'الصيدلية غير موجودة', 404);
const order = (db, id) => one(db, 'SELECT * FROM ph_orders WHERE id=?', id) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
const owns = (db, u, storeId) => !!u && (store(db, storeId).owner_id === u.id || isManage(u));
export const feeBps = (db) => setting(db, 'ph_fee_bps') ?? 0;
export function setFee(db, actor, bps, now) {
  d.requireRole(actor, 'money');
  const v = bps === null || bps === '' ? null : +bps;
  need(v === null || (Number.isInteger(v) && v >= 0 && v <= 3000), 'INVALID', 'النسبة بين 0 و30%.');
  setSetting(db, 'ph_fee_bps', v); d.audit(db, actor, 'ph.fee', 'settings', null, { bps: v }, now);
  return { bps: v };
}
// الوصفة: يرفعها الزبون، وتراها الصيدلية والإدارة
registerFiles('ph_rx', { canAdd: (db, u, id) => { const o = one(db, 'SELECT customer_id FROM ph_orders WHERE id=?', id); return !!o && !!u && o.customer_id === u.id; },
  canSee: (db, u, id) => { const o = one(db, 'SELECT customer_id, store_id FROM ph_orders WHERE id=?', id); return !!o && !!u && (o.customer_id === u.id || owns(db, u, o.store_id)); } });

// ───────── الصيدلية ─────────
export function saveStore(db, user, id, b, now) {
  d.requireUser(user);
  const old = id ? store(db, id) : null;
  if (old) need(old.owner_id === user.id || isManage(user), 'FORBIDDEN', 'لصاحب الصيدلية أو الإدارة.', 403);
  const kind = old?.kind ?? b.kind;
  need(kind in KINDS, 'INVALID', 'اختر نوع الصيدلية.');
  if (!old && !isManage(user)) need(user.account_type === ACCOUNT[kind], 'NOT_LICENSED', `التسجيل لحساب «${KINDS[kind]}». غيّر نوع حسابك من «بياناتي».`, 403);
  const pick = (k) => (b[k] !== undefined ? b[k] : old?.[k]);
  const v = { name: txt(pick('name'), 80), license_no: txt(pick('license_no'), 40), governorate: pick('governorate'), village: txt(pick('village'), 80), address: txt(pick('address'), 160),
    phone: txt(pick('phone'), 30), hours: txt(pick('hours'), 80), delivery: pick('delivery') ? 1 : 0, delivery_note: txt(pick('delivery_note'), 160), active: pick('active') === undefined ? 1 : pick('active') ? 1 : 0,
    whatsapp: txt(pick('whatsapp'), 30), return_days: pick('return_days') === undefined || pick('return_days') === null || pick('return_days') === '' ? 0 : +pick('return_days') };
  need(Number.isInteger(v.return_days) && v.return_days >= 0 && v.return_days <= 30, 'INVALID', 'مدة الإرجاع بالأيام من 0 إلى 30.');
  need(!v.whatsapp || /^\+?[0-9 ]{7,20}$/.test(v.whatsapp), 'INVALID', 'رقم الواتساب أرقام فقط مع رمز الدولة.');
  need(v.name && v.name.length >= 3, 'INVALID', 'اكتب اسم الصيدلية.');
  need(v.license_no, 'INVALID', 'اكتب رقم ترخيص الصيدلية.');
  need(d.GOVERNORATES.includes(v.governorate), 'INVALID', 'اختر المحافظة.');
  if (old) {
    const relicense = v.license_no !== old.license_no && !isManage(user); // ترخيص جديد يعود للمراجعة
    run(db, 'UPDATE ph_stores SET name=?,license_no=?,governorate=?,village=?,address=?,phone=?,hours=?,delivery=?,delivery_note=?,active=?,approved=?,whatsapp=?,return_days=? WHERE id=?',
      v.name, v.license_no, v.governorate, v.village, v.address, v.phone, v.hours, v.delivery, v.delivery_note, v.active, relicense ? 0 : old.approved, v.whatsapp, v.return_days, id);
  } else {
    need(!one(db, 'SELECT 1 FROM ph_stores WHERE owner_id=? AND kind=?', user.id, kind) || isManage(user), 'DUPLICATE', 'لك صيدلية مسجلة. عدّلها بدل إضافة أخرى.');
    id = Number(run(db, 'INSERT INTO ph_stores (kind,owner_id,name,license_no,governorate,village,address,phone,hours,delivery,delivery_note,active,created_at,whatsapp,return_days) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      kind, user.id, v.name, v.license_no, v.governorate, v.village, v.address, v.phone, v.hours, v.delivery, v.delivery_note, v.active, now, v.whatsapp, v.return_days).lastInsertRowid);
  }
  d.audit(db, user, 'ph.store.save', 'ph_store', id, { kind }, now);
  return viewStore(db, user, id);
}
export function approveStore(db, actor, id, ok, now) {
  d.requireRole(actor, 'manage');
  const s = store(db, id);
  run(db, 'UPDATE ph_stores SET approved=? WHERE id=?', ok ? 1 : 0, id);
  d.audit(db, actor, 'ph.store.approve', 'ph_store', id, { ok }, now);
  d.notify(db, s.owner_id, ok ? 'اعتُمدت صيدليتك' : 'أوقفت الإدارة صيدليتك', s.name, '#/pharmacy', now);
  return viewStore(db, actor, id);
}
export function deleteStore(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  need(!one(db, "SELECT 1 FROM ph_orders WHERE store_id=? AND status IN ('placed','paid','ready')", id), 'BAD_STATE', 'على الصيدلية طلبات قائمة.');
  if (one(db, 'SELECT 1 FROM ph_orders WHERE store_id=?', id)) run(db, 'UPDATE ph_stores SET active=0, approved=0 WHERE id=?', id);
  else { run(db, 'DELETE FROM ph_products WHERE store_id=?', id); run(db, 'DELETE FROM ph_stores WHERE id=?', id); }
  d.audit(db, actor, 'ph.store.delete', 'ph_store', id, null, now);
  return { ok: true };
}
const rating = (db, id) => { const r = one(db, 'SELECT COUNT(*) n, AVG(stars) avg FROM ph_reviews WHERE store_id=? AND hidden=0', id);
  return { count: r.n, avg: r.n ? Math.round(r.avg * 10) / 10 : null, recent: all(db, 'SELECT r.stars, r.comment, r.created_at, u.name FROM ph_reviews r JOIN users u ON u.id=r.customer_id WHERE r.store_id=? AND r.hidden=0 AND r.comment IS NOT NULL ORDER BY r.id DESC LIMIT 3', id)
    .map((x) => ({ ...x, name: String(x.name || '').split(/\s+/)[0] })) }; }; // الاسم الأول فقط
const viewStore = (db, user, id) => { const s = store(db, id), mine = owns(db, user, id);
  return { ...s, kind_label: KINDS[s.kind], mine, license_no: mine ? s.license_no : undefined, rating: rating(db, id),
    products: all(db, `SELECT * FROM ph_products WHERE store_id=? ${mine ? '' : 'AND active=1'} ORDER BY category, name`, id).map((p) => ({ ...p, category_label: CATEGORIES[s.kind][p.category] })) }; };
export function listStores(db, user, { kind, governorate } = {}) {
  const w = ['1=1'], a = [];
  if (kind) { w.push('kind=?'); a.push(kind); }
  if (governorate) { w.push('governorate=?'); a.push(governorate); }
  if (!isManage(user)) { w.push('((approved=1 AND active=1) OR owner_id=?)'); a.push(user?.id ?? 0); }
  return all(db, `SELECT id FROM ph_stores WHERE ${w.join(' AND ')} ORDER BY approved, name`, ...a).map((x) => viewStore(db, user, x.id));
}

// ───────── الأصناف ─────────
export function saveProduct(db, user, id, b, now) {
  d.requireUser(user);
  const old = id ? one(db, 'SELECT * FROM ph_products WHERE id=?', id) ?? fail('NOT_FOUND', 'الصنف غير موجود', 404) : null;
  const storeId = old?.store_id ?? +b.store_id, s = store(db, storeId);
  need(owns(db, user, storeId), 'FORBIDDEN', 'لصاحب الصيدلية.', 403);
  const pick = (k) => (b[k] !== undefined ? b[k] : old?.[k]);
  const v = { category: pick('category'), name: txt(pick('name'), 100), ingredient: txt(pick('ingredient'), 120), maker: txt(pick('maker'), 80), pack: txt(pick('pack'), 60),
    price: pick('price'), currency: pick('currency'), stock: pick('stock') === null || pick('stock') === '' || pick('stock') === undefined ? null : +pick('stock'), rx: pick('rx') ? 1 : 0,
    withdrawal: txt(pick('withdrawal'), 80), usage: txt(pick('usage'), 300), active: pick('active') === undefined ? 1 : pick('active') ? 1 : 0,
    targets: txt(pick('targets'), 200), crops: txt(pick('crops'), 160), old_price: pick('old_price') === '' || pick('old_price') == null ? null : pick('old_price') };
  need(v.category in CATEGORIES[s.kind], 'INVALID', 'اختر التصنيف.');
  need(v.name, 'INVALID', 'اكتب اسم الصنف التجاري.');
  need(isMoney(v.price) && CURS.includes(v.currency), 'INVALID', 'اكتب السعر والعملة.');
  need(v.stock === null || (Number.isInteger(v.stock) && v.stock >= 0), 'INVALID', 'المخزون رقم صحيح أو فارغ.');
  need(v.old_price === null || (isMoney(v.old_price) && v.old_price > v.price), 'INVALID', 'السعر قبل الخصم يجب أن يكون أعلى من السعر الحالي.');
  if (old) run(db, 'UPDATE ph_products SET category=?,name=?,ingredient=?,maker=?,pack=?,price=?,currency=?,stock=?,rx=?,withdrawal=?,usage=?,active=?,targets=?,crops=?,old_price=? WHERE id=?',
    v.category, v.name, v.ingredient, v.maker, v.pack, v.price, v.currency, v.stock, v.rx, v.withdrawal, v.usage, v.active, v.targets, v.crops, v.old_price, id);
  else id = Number(run(db, 'INSERT INTO ph_products (store_id,category,name,ingredient,maker,pack,price,currency,stock,rx,withdrawal,usage,active,created_at,targets,crops,old_price) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    storeId, v.category, v.name, v.ingredient, v.maker, v.pack, v.price, v.currency, v.stock, v.rx, v.withdrawal, v.usage, v.active, now, v.targets, v.crops, v.old_price).lastInsertRowid);
  return one(db, 'SELECT * FROM ph_products WHERE id=?', id);
}
export function deleteProduct(db, user, id, now) {
  const p = one(db, 'SELECT * FROM ph_products WHERE id=?', id) ?? fail('NOT_FOUND', 'الصنف غير موجود', 404);
  need(user && (store(db, p.store_id).owner_id === user.id || isAdmin(user)), 'FORBIDDEN', 'لصاحب الصيدلية أو المدير.', 403);
  if (one(db, 'SELECT 1 FROM ph_items WHERE product_id=?', id)) run(db, 'UPDATE ph_products SET active=0 WHERE id=?', id);
  else run(db, 'DELETE FROM ph_products WHERE id=?', id);
  d.audit(db, user, 'ph.product.delete', 'ph_product', id, null, now);
  return { ok: true };
}

// ───────── الطلب ─────────
export function placeOrder(db, user, b, now) {
  d.requireUser(user);
  return tx(db, () => {
    const s = store(db, +b.store_id);
    need(s.approved && s.active, 'UNAVAILABLE', 'الصيدلية غير متاحة.');
    need(s.owner_id !== user.id, 'INVALID', 'لا تطلب من صيدليتك.');
    const lines = (Array.isArray(b.items) ? b.items : []).map((x) => ({ p: one(db, 'SELECT * FROM ph_products WHERE id=? AND store_id=? AND active=1', +x.product_id, s.id), qty: +x.qty }));
    need(lines.length && lines.every((l) => l.p && Number.isInteger(l.qty) && l.qty > 0 && l.qty <= 1000), 'INVALID', 'اختر الأصناف والكميات.');
    const cur = lines[0].p.currency;
    need(lines.every((l) => l.p.currency === cur), 'INVALID', 'اطلب الأصناف بعملة واحدة في كل طلب.');
    for (const l of lines) need(l.p.stock == null || l.p.stock >= l.qty, 'SOLD_OUT', `${l.p.name}: المتوفر ${l.p.stock}.`);
    const delivery = b.delivery && s.delivery ? 1 : 0, rx = lines.some((l) => l.p.rx) ? 1 : 0;
    need(!delivery || txt(b.address, 160), 'INVALID', 'اكتب عنوان التوصيل.');
    const total = lines.reduce((t, l) => t + l.p.price * l.qty, 0);
    const id = Number(run(db, 'INSERT INTO ph_orders (store_id,customer_id,currency,total,delivery,address,note,rx_needed,fee_bps,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      s.id, user.id, cur, total, delivery, txt(b.address, 160), txt(b.note, 300), rx, feeBps(db), now).lastInsertRowid);
    for (const l of lines) run(db, 'INSERT INTO ph_items (order_id,product_id,name,qty,price,rx) VALUES (?,?,?,?,?,?)', id, l.p.id, l.p.name, l.qty, l.p.price, l.p.rx);
    d.notify(db, s.owner_id, `طلب جديد رقم ${id}`, rx ? 'فيه صنف بوصفة: راجع صورة الوصفة حين تُرفع.' : 'بانتظار دفع الزبون.', '#/pharmacy', now);
    return viewOrder(db, user, id);
  });
}
// الصيدلية توافق على الوصفة أو ترفضها بعد أن يرفع الزبون صورتها
export function reviewRx(db, user, id, ok, reason, now) {
  const o = order(db, id);
  need(owns(db, user, o.store_id), 'FORBIDDEN', 'للصيدلية.', 403);
  need(o.status === 'placed' && o.rx_needed, 'BAD_STATE', 'لا وصفة تنتظر المراجعة.');
  need(!ok || filesOf(db, 'ph_rx', id).length, 'NO_RX', 'لم يرفع الزبون صورة الوصفة بعد.');
  run(db, 'UPDATE ph_orders SET rx_ok=?, status=?, reason=? WHERE id=?', ok ? 1 : 0, ok ? 'placed' : 'rx_rejected', ok ? null : txt(reason, 200), id);
  d.notify(db, o.customer_id, ok ? 'قُبلت الوصفة، ادفع لتجهيز طلبك' : 'لم تُقبل الوصفة', ok ? `الطلب رقم ${id}.` : txt(reason, 200) ?? '', '#/pharmacy', now);
  return viewOrder(db, user, id);
}
export function payOrder(db, user, id, now) {
  return tx(db, () => {
    const o = order(db, id);
    need(o.customer_id === user?.id, 'FORBIDDEN', 'ليس طلبك.', 403);
    need(o.status === 'placed', 'BAD_STATE', 'الطلب ليس بانتظار الدفع.');
    need(!o.rx_needed || o.rx_ok, 'RX_PENDING', 'ارفع صورة الوصفة وانتظر موافقة الصيدلية قبل الدفع.');
    for (const it of all(db, 'SELECT * FROM ph_items WHERE order_id=?', id)) {
      const p = one(db, 'SELECT stock, name FROM ph_products WHERE id=?', it.product_id);
      need(p.stock == null || p.stock >= it.qty, 'SOLD_OUT', `${p.name}: نفد من المخزون.`);
      if (p.stock != null) run(db, 'UPDATE ph_products SET stock=stock-? WHERE id=?', it.qty, it.product_id);
    }
    transfer(db, user.id, d.holdId(db), o.currency, o.total, 'ph_hold', `ph:${id}:hold`, now);
    run(db, "UPDATE ph_orders SET status='paid', paid_at=? WHERE id=?", now, id);
    d.notify(db, store(db, o.store_id).owner_id, `دُفع الطلب ${id}`, 'جهّزه وأعلم الزبون أنه جاهز.', '#/pharmacy', now);
    return viewOrder(db, user, id);
  });
}
export function markReady(db, user, id, now) {
  const o = order(db, id);
  need(owns(db, user, o.store_id), 'FORBIDDEN', 'للصيدلية.', 403);
  need(o.status === 'paid', 'BAD_STATE', 'الطلب غير مدفوع.');
  run(db, "UPDATE ph_orders SET status='ready', ready_at=? WHERE id=?", now, id);
  d.notify(db, o.customer_id, `طلبك ${id} جاهز`, o.delivery ? 'في طريقه إليك. أكّد الاستلام حين يصلك.' : 'استلمه من الصيدلية وأكّد الاستلام.', '#/pharmacy', now);
  return viewOrder(db, user, id);
}
function settle(db, o, now) {
  const fee = Math.round((o.total * o.fee_bps) / 10000), owner = store(db, o.store_id).owner_id;
  transfer(db, d.holdId(db), owner, o.currency, o.total - fee, 'ph_pay', `ph:${o.id}:pay`, now);
  transfer(db, d.holdId(db), d.REVENUE_ID, o.currency, fee, 'ph_fee', `ph:${o.id}:fee`, now);
  run(db, "UPDATE ph_orders SET status='received', fee=?, closed_at=? WHERE id=?", fee, now, o.id);
}
export function confirmReceived(db, user, id, now) {
  return tx(db, () => { const o = order(db, id); need(o.customer_id === user?.id, 'FORBIDDEN', 'ليس طلبك.', 403); need(o.status === 'ready', 'BAD_STATE', 'الطلب لم يُجهَّز بعد.'); settle(db, o, now); return viewOrder(db, user, id); });
}
export function autoReceive(db, now) { for (const o of all(db, "SELECT * FROM ph_orders WHERE status='ready' AND ready_at<=?", now - 48 * 3600 * 1000)) tx(db, () => settle(db, o, now)); }
// الإلغاء قبل التجهيز: الزبون أو الصيدلية أو الإدارة، والمدفوع يُرد كاملًا ويعود المخزون
export function cancelOrder(db, user, id, reason, now) {
  return tx(db, () => {
    const o = order(db, id);
    need(user && (o.customer_id === user.id || owns(db, user, o.store_id)), 'FORBIDDEN', 'ليس طلبك.', 403);
    need(['placed', 'rx_rejected', 'paid'].includes(o.status) || (isAdmin(user) && o.status === 'ready'), 'BAD_STATE', 'جُهّز الطلب. تواصل مع الإدارة.');
    if (['paid', 'ready'].includes(o.status)) {
      transfer(db, d.holdId(db), o.customer_id, o.currency, o.total, 'ph_refund', `ph:${id}:refund`, now);
      for (const it of all(db, 'SELECT * FROM ph_items WHERE order_id=?', id)) run(db, 'UPDATE ph_products SET stock=stock+? WHERE id=? AND stock IS NOT NULL', it.qty, it.product_id);
    }
    run(db, "UPDATE ph_orders SET status='cancelled', reason=?, closed_at=? WHERE id=?", txt(reason, 200), now, id);
    d.notify(db, user.id === o.customer_id ? store(db, o.store_id).owner_id : o.customer_id, `أُلغي الطلب ${id}`, txt(reason, 200) ?? '', '#/pharmacy', now);
    return viewOrder(db, user, id);
  });
}
const viewOrder = (db, user, id) => { const o = order(db, id), s = store(db, o.store_id);
  need(user && (o.customer_id === user.id || owns(db, user, o.store_id)), 'NOT_FOUND', 'الطلب غير موجود', 404);
  return { ...o, status_label: STATUS[o.status], store: { id: s.id, name: s.name, kind_label: KINDS[s.kind], phone: s.phone, address: s.address }, customer: one(db, 'SELECT name, phone FROM users WHERE id=?', o.customer_id),
    items: all(db, 'SELECT * FROM ph_items WHERE order_id=?', id), rx_files: filesOf(db, 'ph_rx', id), mine_as: o.customer_id === user.id ? 'customer' : 'store',
    review: one(db, 'SELECT stars, comment FROM ph_reviews WHERE order_id=?', id) ?? null }; };
export function myOrders(db, user) {
  d.requireUser(user);
  const rows = isManage(user) ? all(db, 'SELECT id FROM ph_orders ORDER BY id DESC LIMIT 300')
    : all(db, 'SELECT o.id FROM ph_orders o JOIN ph_stores s ON s.id=o.store_id WHERE o.customer_id=? OR s.owner_id=? ORDER BY o.id DESC', user.id, user.id);
  return rows.map((r) => viewOrder(db, user, r.id));
}

// ───────── التقييم والبحث ─────────
// الزبون يقيّم الصيدلية بعد استلام طلبه (مرة لكل طلب)؛ التقييم يظهر للجميع والإدارة تخفي المسيء
export function reviewOrder(db, user, id, b, now) {
  const o = order(db, id);
  need(o.customer_id === user?.id, 'FORBIDDEN', 'ليس طلبك.', 403);
  need(o.status === 'received', 'BAD_STATE', 'تقيّم بعد استلام الطلب.');
  need(!one(db, 'SELECT 1 FROM ph_reviews WHERE order_id=?', id), 'DUPLICATE', 'قيّمت هذا الطلب.');
  const stars = +b.stars; need(Number.isInteger(stars) && stars >= 1 && stars <= 5, 'INVALID', 'اختر من نجمة إلى 5 نجوم.');
  run(db, 'INSERT INTO ph_reviews (order_id,store_id,customer_id,stars,comment,created_at) VALUES (?,?,?,?,?,?)', id, o.store_id, user.id, stars, txt(b.comment, 300), now);
  d.notify(db, store(db, o.store_id).owner_id, `تقييم جديد ${'★'.repeat(stars)}`, txt(b.comment, 120) ?? '', '#/pharmacy', now);
  return viewOrder(db, user, id);
}
export function hideReview(db, actor, id, now) {
  d.requireRole(actor, 'manage');
  run(db, 'UPDATE ph_reviews SET hidden=1 WHERE id=?', id); d.audit(db, actor, 'ph.review.hide', 'ph_review', id, null, now);
  return { ok: true };
}
// بحث في كل الصيدليات بالاسم أو المادة الفعالة أو الآفة أو المحصول (مثل: «من»، «بياض دقيقي»، «زيتون»)
export function searchProducts(db, { kind, q, governorate } = {}) {
  const t = txt(q, 60); if (!t || !(kind in KINDS)) return [];
  const like = `%${t}%`;
  return all(db, `SELECT p.*, s.name store_name, s.governorate, s.village, s.delivery FROM ph_products p JOIN ph_stores s ON s.id=p.store_id
    WHERE s.kind=? AND s.approved=1 AND s.active=1 AND p.active=1 AND (p.name LIKE ? OR p.ingredient LIKE ? OR p.targets LIKE ? OR p.crops LIKE ? OR p.usage LIKE ?)
    ORDER BY (s.governorate=?) DESC, (p.stock IS NULL OR p.stock>0) DESC, p.price LIMIT 40`, kind, like, like, like, like, like, governorate ?? '')
    .map((p) => ({ ...p, category_label: CATEGORIES[kind][p.category] }));
}
