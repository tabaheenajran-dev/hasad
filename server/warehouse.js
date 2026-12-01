// ٢) إيصال المستودع: يخزّن المزارع حبوبه في المركز ويأخذ إيصالًا رقميًا بالكمية والدرجة، يبيعه في المنصة متى شاء دون نقل الحبوب،
// أو يرهنه مقابل تمويل. ويربح المركز أجرة التخزين.
// ٩) مختبر فحص الحبوب: شهادة درجة برقم تحقق تُرفق بالإيصال أو العرض.
// ١٠) الميزان العام المعتمد: وصل وزن رسمي برقم تحقق لأي حمولة.
// كل الأجور والنسب تضعها الإدارة، والخانة الفارغة تعني: لا أجرة، أو الخدمة غير مفعّلة (الرهن).
import { randomInt } from 'node:crypto';
import { tx } from './db.js';
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isManage, isStaff, isAdmin, CURS, isMoney, DAY, transfer, setting, setSetting } from './xcommon.js';
import { registerFiles, filesOf } from './xfiles.js';

export const COMMODITIES = { wheat: 'قمح', barley: 'شعير', corn: 'ذرة', lentil: 'عدس', chickpea: 'حمّص', cotton: 'قطن', other: 'أخرى' };
export const STATUS = { stored: 'مخزّن', listed: 'معروض للبيع', pledged: 'مرهون مقابل تمويل', withdrawn: 'سُحب من المستودع', cancelled: 'ملغى' };
const isWh = (u) => !!u && ['admin', 'ops', 'warehouse'].includes(u.role);
const code = (db, prefix, table) => { for (;;) { const c = `${prefix}-${randomInt(100000, 999999)}`; if (!one(db, `SELECT 1 FROM ${table} WHERE code=?`, c)) return c; } };
const center = (db, id) => one(db, 'SELECT * FROM feed_centers WHERE id=? AND owner_id IS NULL AND active=1', id) ?? fail('INVALID', 'اختر مركزًا من مراكز البيزار.');
const userOk = (db, id) => one(db, "SELECT id,name FROM users WHERE id=? AND role<>'system' AND deleted_at IS NULL", id) ?? fail('INVALID', 'الحساب غير موجود.');

registerFiles('wr_receipt', { canAdd: (db, u) => isWh(u), canSee: (db, u, id) => { const r = one(db, 'SELECT owner_id FROM wr_receipts WHERE id=?', id); return !!r && !!u && (r.owner_id === u.id || isStaff(u)); } });
registerFiles('lab_test', { canAdd: (db, u) => isWh(u), canSee: () => true });

// ───────── إعدادات الأجور (للمدير والمحاسب) ─────────
const KEYS = ['wr_fee_ton_month_USD', 'wr_fee_ton_month_SYP', 'wr_trade_bps', 'wr_pledge_max_bps', 'lab_fee_USD', 'lab_fee_SYP', 'scale_fee_USD', 'scale_fee_SYP'];
export const getSettings = (db) => Object.fromEntries(KEYS.map((k) => [k, setting(db, k)]));
export function setSettings(db, actor, b, now) {
  d.requireRole(actor, 'money');
  for (const k of KEYS) if (b[k] !== undefined) {
    const v = b[k] === null || b[k] === '' ? null : +b[k];
    need(v === null || (Number.isInteger(v) && v >= 0 && v <= (k.endsWith('_bps') ? 9000 : 1_000_000_000_00)), 'INVALID', 'قيمة غير صحيحة.');
    setSetting(db, k, v);
  }
  d.audit(db, actor, 'warehouse.settings', 'settings', null, b, now);
  return getSettings(db);
}

// ───────── الإيصالات ─────────
// أجرة التخزين المستحقة منذ آخر سداد، بالأيام، بعملة الإيصال أو عملة يحددها الطلب
export function storageDue(db, r, cur, now) {
  const rate = setting(db, `wr_fee_ton_month_${cur}`);
  if (!rate) return 0;
  const days = Math.max(0, Math.ceil((now - r.fee_from) / DAY));
  return Math.round((rate * r.qty_kg * days) / 1000 / 30);
}
export function issueReceipt(db, actor, b, now) {
  need(isWh(actor), 'FORBIDDEN', 'يصدر الإيصال موظف المركز.', 403);
  center(db, +b.center_id); userOk(db, +b.owner_id);
  need(b.commodity in COMMODITIES, 'INVALID', 'اختر الصنف.');
  const qty = Math.round(+b.qty_kg);
  need(Number.isInteger(qty) && qty > 0 && qty < 100_000_000, 'INVALID', 'اكتب الكمية بالكيلو من وصل الميزان.');
  const lab = b.lab_code ? one(db, 'SELECT * FROM lab_tests WHERE code=? AND void=0', String(b.lab_code).trim()) ?? fail('INVALID', 'رقم شهادة المختبر غير موجود.') : null;
  const c = code(db, 'WR', 'wr_receipts');
  const id = Number(run(db, 'INSERT INTO wr_receipts (code,center_id,owner_id,commodity,commodity_note,grade,lab_id,qty_kg,fee_from,created_at,by_id,note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    c, +b.center_id, +b.owner_id, b.commodity, txt(b.commodity_note, 80), txt(b.grade, 40) ?? lab?.grade ?? null, lab?.id ?? null, qty, now, now, actor.id, txt(b.note, 300)).lastInsertRowid);
  run(db, "INSERT INTO wr_events (receipt_id,kind,to_id,note,by_id,at) VALUES (?,'issue',?,?,?,?)", id, +b.owner_id, `${qty} كغ`, actor.id, now);
  d.audit(db, actor, 'wr.issue', 'wr_receipt', id, { qty }, now);
  d.notify(db, +b.owner_id, `إيصال مستودع ${c}`, `${COMMODITIES[b.commodity]}: ${qty.toLocaleString('en-US')} كغ مخزّنة باسمك. تستطيع بيع الإيصال من التطبيق.`, '#/warehouse', now);
  return getReceipt(db, actor, id, now);
}
const receipt = (db, id) => one(db, 'SELECT * FROM wr_receipts WHERE id=?', id) ?? fail('NOT_FOUND', 'الإيصال غير موجود', 404);
export function getReceipt(db, user, id, now) {
  const r = receipt(db, id);
  need(user && (r.owner_id === user.id || isStaff(user) || r.status === 'listed'), 'NOT_FOUND', 'الإيصال غير موجود', 404);
  const lab = r.lab_id ? one(db, 'SELECT code, grade, moisture, impurities, hectoliter, at FROM lab_tests WHERE id=?', r.lab_id) : null;
  const mine = user && (r.owner_id === user.id || isStaff(user));
  return { ...r, commodity_label: COMMODITIES[r.commodity], status_label: STATUS[r.status], lab, owner: one(db, 'SELECT name FROM users WHERE id=?', r.owner_id)?.name,
    center: one(db, 'SELECT name FROM feed_centers WHERE id=?', r.center_id)?.name, mine: !!mine,
    storage_due: Object.fromEntries(CURS.map((c) => [c, storageDue(db, r, c, now)])),
    events: mine ? all(db, 'SELECT e.*, u.name by_name FROM wr_events e LEFT JOIN users u ON u.id=e.by_id WHERE receipt_id=? ORDER BY id', id) : undefined,
    pledge: mine ? one(db, "SELECT * FROM wr_pledges WHERE receipt_id=? AND status IN ('requested','active') ORDER BY id DESC", id) ?? null : undefined,
    files: mine ? filesOf(db, 'wr_receipt', id) : [] };
}
export function listReceipts(db, user, now) {
  d.requireUser(user);
  const rows = isStaff(user) ? all(db, "SELECT id FROM wr_receipts ORDER BY (status IN ('stored','listed','pledged')) DESC, id DESC")
    : all(db, 'SELECT id FROM wr_receipts WHERE owner_id=? ORDER BY id DESC', user.id);
  return rows.map((x) => getReceipt(db, user, x.id, now));
}
export const market = (db, user, now) => all(db, "SELECT id FROM wr_receipts WHERE status='listed' ORDER BY id DESC").map((x) => getReceipt(db, user || { id: 0, role: 'guest' }, x.id, now));

// العرض للبيع بسعر إجمالي، والسحب من العرض
export function listForSale(db, user, id, b, now) {
  d.requireUser(user);
  const r = receipt(db, id);
  need(r.owner_id === user.id, 'FORBIDDEN', 'يعرض الإيصال مالكه.', 403);
  need(r.status === 'stored', 'BAD_STATE', r.status === 'pledged' ? 'الإيصال مرهون. سدّد التمويل أولًا.' : 'الإيصال ليس في المستودع.');
  need(CURS.includes(b.currency) && isMoney(b.price), 'INVALID', 'اكتب سعر الإيصال كاملًا والعملة.');
  run(db, "UPDATE wr_receipts SET status='listed', price=?, currency=? WHERE id=?", b.price, b.currency, id);
  run(db, "INSERT INTO wr_events (receipt_id,kind,from_id,amount,currency,by_id,at) VALUES (?,'list',?,?,?,?,?)", id, user.id, b.price, b.currency, user.id, now);
  return getReceipt(db, user, id, now);
}
export function unlist(db, user, id, now) {
  d.requireUser(user);
  const r = receipt(db, id);
  need(r.owner_id === user.id || isManage(user), 'FORBIDDEN', 'لمالك الإيصال أو التشغيل.', 403);
  need(r.status === 'listed', 'BAD_STATE', 'الإيصال غير معروض.');
  run(db, "UPDATE wr_receipts SET status='stored', price=NULL WHERE id=?", id);
  run(db, "INSERT INTO wr_events (receipt_id,kind,by_id,at) VALUES (?,'unlist',?,?)", id, user.id, now);
  return getReceipt(db, user, id, now);
}
// الشراء: المشتري يدفع السعر، والبائع يأخذه ناقص نسبة المنصة وأجرة التخزين المستحقة، وتنتقل الملكية دون نقل الحبوب
export function buy(db, user, id, now) {
  d.requireUser(user);
  return tx(db, () => {
    const r = receipt(db, id);
    need(r.status === 'listed', 'BAD_STATE', 'الإيصال غير معروض للبيع.');
    need(r.owner_id !== user.id, 'INVALID', 'لا تشتري إيصالك.');
    const bps = setting(db, 'wr_trade_bps') ?? 0, fee = Math.round((r.price * bps) / 10000), storage = Math.min(storageDue(db, r, r.currency, now), r.price - fee);
    const n = one(db, 'SELECT COUNT(*) n FROM wr_events WHERE receipt_id=?', id).n;
    transfer(db, user.id, r.owner_id, r.currency, r.price, 'wr_sale', `wr:${id}:sale:${n}`, now);
    transfer(db, r.owner_id, d.REVENUE_ID, r.currency, fee + storage, 'wr_fees', `wr:${id}:fees:${n}`, now);
    run(db, "UPDATE wr_receipts SET owner_id=?, status='stored', price=NULL, currency=NULL, fee_from=? WHERE id=?", user.id, now, id);
    run(db, "INSERT INTO wr_events (receipt_id,kind,from_id,to_id,amount,fee,storage,currency,by_id,at) VALUES (?,'sale',?,?,?,?,?,?,?,?)", id, r.owner_id, user.id, r.price, fee, storage, r.currency, user.id, now);
    d.audit(db, user, 'wr.buy', 'wr_receipt', id, { price: r.price, fee, storage }, now);
    d.notify(db, r.owner_id, `بيع إيصالك ${r.code}`, `وصلك ${d.moneyText(db, r.price - fee - storage, r.currency)} بعد نسبة المنصة وأجرة التخزين.`, '#/warehouse', now);
    return getReceipt(db, user, id, now);
  });
}
// السحب: المالك يستلم حبوبه من المركز بعد سداد أجرة التخزين من محفظته. يسجّله موظف المركز
export function withdraw(db, actor, id, cur, now) {
  need(isWh(actor), 'FORBIDDEN', 'يسجّل السحب موظف المركز.', 403);
  return tx(db, () => {
    const r = receipt(db, id);
    need(r.status === 'stored', 'BAD_STATE', r.status === 'pledged' ? 'الإيصال مرهون. يُسدَّد التمويل أولًا.' : r.status === 'listed' ? 'الإيصال معروض للبيع. يسحبه مالكه من العرض أولًا.' : 'الإيصال مغلق.');
    const c = CURS.includes(cur) ? cur : 'USD', due = storageDue(db, r, c, now);
    transfer(db, r.owner_id, d.REVENUE_ID, c, due, 'wr_storage', `wr:${id}:withdraw`, now);
    run(db, "UPDATE wr_receipts SET status='withdrawn', closed_at=? WHERE id=?", now, id);
    run(db, "INSERT INTO wr_events (receipt_id,kind,from_id,storage,currency,by_id,at) VALUES (?,'withdraw',?,?,?,?,?)", id, r.owner_id, due, c, actor.id, now);
    d.audit(db, actor, 'wr.withdraw', 'wr_receipt', id, { storage: due }, now);
    return getReceipt(db, actor, id, now);
  });
}
// الرهن: المالك يطلب تمويلًا مقابل الإيصال، والإدارة توافق بمبلغ لا يتجاوز النسبة التي تحددها من قيمة يقدّرها المقيّم؛ يُصرف من إيرادات المنصة
export function requestPledge(db, user, id, b, now) {
  d.requireUser(user);
  const r = receipt(db, id), maxBps = setting(db, 'wr_pledge_max_bps');
  need(maxBps, 'UNAVAILABLE', 'التمويل مقابل الإيصال غير مفعّل الآن.');
  need(r.owner_id === user.id && r.status === 'stored', 'BAD_STATE', 'يطلب التمويل مالك إيصال مخزّن.');
  need(!one(db, "SELECT 1 FROM wr_pledges WHERE receipt_id=? AND status IN ('requested','active')", id), 'BAD_STATE', 'على الإيصال طلب تمويل قائم.');
  need(CURS.includes(b.currency) && isMoney(b.amount), 'INVALID', 'اكتب المبلغ المطلوب والعملة.');
  const pid = Number(run(db, 'INSERT INTO wr_pledges (receipt_id,owner_id,amount,currency,note,requested_at) VALUES (?,?,?,?,?,?)', id, user.id, b.amount, b.currency, txt(b.note, 300), now).lastInsertRowid);
  d.audit(db, user, 'wr.pledge.request', 'wr_receipt', id, { amount: b.amount }, now);
  return one(db, 'SELECT * FROM wr_pledges WHERE id=?', pid);
}
export function decidePledge(db, actor, pid, b, now) {
  d.requireRole(actor, 'money');
  return tx(db, () => {
    const p = one(db, 'SELECT * FROM wr_pledges WHERE id=?', pid) ?? fail('NOT_FOUND', 'الطلب غير موجود', 404);
    need(p.status === 'requested', 'BAD_STATE', 'الطلب مقرَّر من قبل.');
    if (!b.approve) { run(db, "UPDATE wr_pledges SET status='rejected', note=COALESCE(?,note), decided_at=? WHERE id=?", txt(b.note, 300), now, pid); d.notify(db, p.owner_id, 'طلب التمويل', `لم يُقبل طلب التمويل. ${txt(b.note, 300) ?? ''}`, '#/warehouse', now); return one(db, 'SELECT * FROM wr_pledges WHERE id=?', pid); }
    const amount = b.amount ?? p.amount, r = receipt(db, p.receipt_id);
    need(isMoney(amount) && amount <= p.amount, 'INVALID', 'المبلغ الموافق عليه لا يتجاوز المطلوب.');
    need(r.status === 'stored' && r.owner_id === p.owner_id, 'BAD_STATE', 'الإيصال لم يعد مخزّنًا باسم الطالب.');
    transfer(db, d.REVENUE_ID, p.owner_id, p.currency, amount, 'wr_pledge', `wrp:${pid}:out`, now);
    run(db, "UPDATE wr_pledges SET status='active', amount=?, decided_at=? WHERE id=?", amount, now, pid);
    run(db, "UPDATE wr_receipts SET status='pledged' WHERE id=?", p.receipt_id);
    run(db, "INSERT INTO wr_events (receipt_id,kind,to_id,amount,currency,by_id,at) VALUES (?,'pledge',?,?,?,?,?)", p.receipt_id, p.owner_id, amount, p.currency, actor.id, now);
    d.notify(db, p.owner_id, 'صُرف التمويل', `${d.moneyText(db, amount, p.currency)} في محفظتك مقابل الإيصال ${r.code}. يبقى مرهونًا حتى السداد.`, '#/warehouse', now);
    return one(db, 'SELECT * FROM wr_pledges WHERE id=?', pid);
  });
}
export function repayPledge(db, user, pid, now) {
  d.requireUser(user);
  return tx(db, () => {
    const p = one(db, 'SELECT * FROM wr_pledges WHERE id=?', pid) ?? fail('NOT_FOUND', 'التمويل غير موجود', 404);
    need(p.owner_id === user.id || isManage(user), 'FORBIDDEN', 'يسدد صاحب التمويل.', 403);
    need(p.status === 'active', 'BAD_STATE', 'لا تمويل قائم.');
    transfer(db, p.owner_id, d.REVENUE_ID, p.currency, p.amount, 'wr_repay', `wrp:${pid}:back`, now);
    run(db, "UPDATE wr_pledges SET status='repaid', repaid_at=? WHERE id=?", now, pid);
    run(db, "UPDATE wr_receipts SET status='stored' WHERE id=?", p.receipt_id);
    run(db, "INSERT INTO wr_events (receipt_id,kind,from_id,amount,currency,by_id,at) VALUES (?,'repay',?,?,?,?,?)", p.receipt_id, p.owner_id, p.amount, p.currency, user.id, now);
    return one(db, 'SELECT * FROM wr_pledges WHERE id=?', pid);
  });
}
export const pledges = (db, user) => { d.requireRole(user, 'money'); return all(db, `SELECT p.*, r.code, r.commodity, r.qty_kg, u.name owner FROM wr_pledges p JOIN wr_receipts r ON r.id=p.receipt_id JOIN users u ON u.id=p.owner_id ORDER BY (p.status IN ('requested','active')) DESC, p.id DESC`); };
// المدير: تعديل بيانات الإيصال (الدرجة والملاحظة والكمية) وإلغاؤه إن لم يكن مرهونًا أو مباعًا
export function editReceipt(db, actor, id, b, now) {
  d.requireRole(actor, 'manage');
  const r = receipt(db, id);
  const qty = b.qty_kg !== undefined ? Math.round(+b.qty_kg) : r.qty_kg;
  need(Number.isInteger(qty) && qty > 0, 'INVALID', 'الكمية غير صحيحة.');
  need(qty === r.qty_kg || isAdmin(actor), 'FORBIDDEN', 'تعديل الكمية للمدير.', 403);
  run(db, 'UPDATE wr_receipts SET grade=?, commodity_note=?, note=?, qty_kg=? WHERE id=?', b.grade !== undefined ? txt(b.grade, 40) : r.grade, b.commodity_note !== undefined ? txt(b.commodity_note, 80) : r.commodity_note, b.note !== undefined ? txt(b.note, 300) : r.note, qty, id);
  run(db, "INSERT INTO wr_events (receipt_id,kind,note,by_id,at) VALUES (?,'edit',?,?,?)", id, qty !== r.qty_kg ? `الكمية ${r.qty_kg} ← ${qty} كغ` : 'تعديل البيانات', actor.id, now);
  d.audit(db, actor, 'wr.edit', 'wr_receipt', id, { qty }, now);
  return getReceipt(db, actor, id, now);
}
export function cancelReceipt(db, actor, id, reason, now) {
  d.requireRole(actor, 'admin');
  const r = receipt(db, id);
  need(['stored', 'listed'].includes(r.status), 'BAD_STATE', 'لا يُلغى إيصال مرهون أو مغلق.');
  run(db, "UPDATE wr_receipts SET status='cancelled', closed_at=?, note=? WHERE id=?", now, txt(reason, 300) ?? r.note, id);
  run(db, "INSERT INTO wr_events (receipt_id,kind,note,by_id,at) VALUES (?,'cancel',?,?,?)", id, txt(reason, 300), actor.id, now);
  d.audit(db, actor, 'wr.cancel', 'wr_receipt', id, { reason }, now);
  d.notify(db, r.owner_id, `أُلغي الإيصال ${r.code}`, txt(reason, 300) ?? '', '#/warehouse', now);
  return getReceipt(db, actor, id, now);
}

// ───────── المختبر والميزان ─────────
const num = (v, max) => (v === null || v === undefined || v === '' ? null : (() => { const n = Math.round(Number(v) * 100); need(Number.isInteger(n) && n >= 0 && n <= max * 100, 'INVALID', 'قيمة قياس غير صحيحة.'); return n; })());
// الأجرة: من محفظة الزبون إن كان له حساب واختار ذلك، وإلا نقدًا في المركز
function chargeFee(db, kind, customerId, cur, how, ref, now) {
  const fee = setting(db, `${kind}_fee_${cur}`) ?? 0;
  if (!fee) return { fee: 0, paid: 'none' };
  if (how === 'wallet') { need(customerId, 'INVALID', 'الدفع من المحفظة لصاحب حساب.'); transfer(db, customerId, d.REVENUE_ID, cur, fee, `${kind}_fee`, ref, now); return { fee, paid: 'wallet' }; }
  return { fee, paid: 'cash' };
}
export function addLabTest(db, actor, b, now) {
  need(isWh(actor), 'FORBIDDEN', 'يسجّل الفحص موظف المختبر.', 403);
  return tx(db, () => {
    center(db, +b.center_id);
    const cid = b.customer_id ? userOk(db, +b.customer_id).id : null, name = txt(b.customer_name, 80) ?? (cid ? one(db, 'SELECT name FROM users WHERE id=?', cid).name : null);
    need(name, 'INVALID', 'اكتب اسم صاحب العيّنة.');
    need(b.commodity in COMMODITIES, 'INVALID', 'اختر الصنف.');
    const cur = CURS.includes(b.currency) ? b.currency : 'USD', c = code(db, 'LAB', 'lab_tests');
    const f = chargeFee(db, 'lab', cid, cur, b.pay, `lab:${c}`, now);
    const id = Number(run(db, `INSERT INTO lab_tests (code,center_id,customer_id,customer_name,commodity,sample_note,moisture,impurities,broken,hectoliter,protein,grade,result_note,fee,currency,paid,by_id,at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, c, +b.center_id, cid, name, b.commodity, txt(b.sample_note, 200), num(b.moisture, 100), num(b.impurities, 100), num(b.broken, 100),
      num(b.hectoliter, 200), num(b.protein, 100), txt(b.grade, 40), txt(b.result_note, 300), f.fee, cur, f.paid, actor.id, now).lastInsertRowid);
    d.audit(db, actor, 'lab.add', 'lab_test', id, { code: c }, now);
    if (cid) d.notify(db, cid, `نتيجة فحص عيّنتك ${c}`, `${COMMODITIES[b.commodity]}${txt(b.grade, 40) ? `، الدرجة ${txt(b.grade, 40)}` : ''}. أرفق الشهادة بعرضك.`, '#/warehouse', now);
    return one(db, 'SELECT * FROM lab_tests WHERE id=?', id);
  });
}
export function addScaleTicket(db, actor, b, now) {
  need(isWh(actor), 'FORBIDDEN', 'يسجّل الوزن موظف الميزان.', 403);
  return tx(db, () => {
    center(db, +b.center_id);
    const cid = b.customer_id ? userOk(db, +b.customer_id).id : null, name = txt(b.customer_name, 80) ?? (cid ? one(db, 'SELECT name FROM users WHERE id=?', cid).name : null);
    need(name, 'INVALID', 'اكتب اسم صاحب الحمولة.');
    const gross = Math.round(+b.gross_kg), tare = Math.round(+b.tare_kg);
    need(Number.isInteger(gross) && Number.isInteger(tare) && tare >= 0 && gross > tare && gross < 200_000, 'INVALID', 'الوزن القائم أكبر من الفارغ، وبالكيلو.');
    const cur = CURS.includes(b.currency) ? b.currency : 'USD', c = code(db, 'WT', 'scale_tickets');
    const f = chargeFee(db, 'scale', cid, cur, b.pay, `scale:${c}`, now);
    const id = Number(run(db, 'INSERT INTO scale_tickets (code,center_id,customer_id,customer_name,plate,load,gross_kg,tare_kg,net_kg,fee,currency,paid,by_id,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      c, +b.center_id, cid, name, txt(b.plate, 20), txt(b.load, 80), gross, tare, gross - tare, f.fee, cur, f.paid, actor.id, now).lastInsertRowid);
    d.audit(db, actor, 'scale.add', 'scale_ticket', id, { code: c, net: gross - tare }, now);
    if (cid) d.notify(db, cid, `وصل وزن ${c}`, `الصافي ${(gross - tare).toLocaleString('en-US')} كغ.`, '#/warehouse', now);
    return one(db, 'SELECT * FROM scale_tickets WHERE id=?', id);
  });
}
// الإلغاء للمدير: يبقى الوصل في السجل موسومًا بالإلغاء، والتحقق يُظهر أنه ملغى
export function voidDoc(db, actor, kind, id, now) {
  d.requireRole(actor, 'admin');
  const t = kind === 'lab' ? 'lab_tests' : kind === 'scale' ? 'scale_tickets' : fail('INVALID', 'نوع غير معروف');
  need(one(db, `SELECT 1 FROM ${t} WHERE id=?`, id), 'NOT_FOUND', 'غير موجود', 404);
  run(db, `UPDATE ${t} SET void=1 WHERE id=?`, id);
  d.audit(db, actor, `${kind}.void`, t, id, null, now);
  return { ok: true };
}
export function myDocs(db, user) {
  d.requireUser(user);
  const w = isStaff(user) ? '' : 'WHERE customer_id=?', a = isStaff(user) ? [] : [user.id];
  return { labs: all(db, `SELECT l.*, c.name center FROM lab_tests l JOIN feed_centers c ON c.id=l.center_id ${w} ORDER BY l.id DESC LIMIT 200`, ...a).map((x) => ({ ...x, commodity_label: COMMODITIES[x.commodity], files: filesOf(db, 'lab_test', x.id) })),
    tickets: all(db, `SELECT s.*, c.name center FROM scale_tickets s JOIN feed_centers c ON c.id=s.center_id ${w} ORDER BY s.id DESC LIMIT 200`, ...a) };
}
// التحقق العلني برقم الوثيقة: أي أحد يتأكد من شهادة أو وصل قبل أن يشتري
export function verify(db, c, now) {
  const s = String(c ?? '').trim().toUpperCase();
  const l = one(db, 'SELECT l.*, c.name center FROM lab_tests l JOIN feed_centers c ON c.id=l.center_id WHERE l.code=?', s);
  if (l) return { kind: 'lab', code: l.code, void: !!l.void, center: l.center, commodity: COMMODITIES[l.commodity], grade: l.grade, moisture: l.moisture, impurities: l.impurities, broken: l.broken, hectoliter: l.hectoliter, protein: l.protein, at: l.at };
  const t = one(db, 'SELECT s.*, c.name center FROM scale_tickets s JOIN feed_centers c ON c.id=s.center_id WHERE s.code=?', s);
  if (t) return { kind: 'scale', code: t.code, void: !!t.void, center: t.center, load: t.load, plate: t.plate, gross_kg: t.gross_kg, tare_kg: t.tare_kg, net_kg: t.net_kg, at: t.at };
  const r = one(db, 'SELECT r.*, c.name center FROM wr_receipts r JOIN feed_centers c ON c.id=r.center_id WHERE r.code=?', s);
  if (r) return { kind: 'receipt', code: r.code, center: r.center, commodity: COMMODITIES[r.commodity], grade: r.grade, qty_kg: r.qty_kg, status: STATUS[r.status], at: r.created_at };
  fail('NOT_FOUND', 'لا وثيقة بهذا الرقم.', 404);
}
