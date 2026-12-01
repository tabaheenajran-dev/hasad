// الصيدليات البيطرية والزراعية
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as d from '../server/domain.js';
import * as PH from '../server/pharmacy.js';
import { addXFile } from '../server/xfiles.js';

const T0 = 1_800_000_000_000;
const code = (fn, c) => assert.throws(fn, (e) => e.code === c, `expected ${c}`);
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role,account_type) VALUES (?,?,?,?)');
  ins.run(1, 'أمانات', 'system', null); ins.run(2, 'إيرادات', 'system', null); ins.run(10, 'مدير', 'admin', null); ins.run(11, 'محاسب', 'accountant', null); ins.run(12, 'تشغيل', 'ops', null);
  ins.run(13, 'صيدلية الشفاء البيطرية', 'user', 'vet_pharmacy'); ins.run(14, 'مربّي', 'user', 'breeder'); ins.run(15, 'صيدلية زراعية', 'user', 'agri_pharmacy');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  d.topUpDemo(db, 14, 'USD', 500_00, 'a', T0);
  return { db, admin: u(10), acc: u(11), ops: u(12), ph: u(13), farmer: u(14), aph: u(15) };
}
test('صيدلية بيطرية: ترخيص تعتمده الإدارة، أصناف بمخزون، طلب عادي بدفع محجوز حتى الاستلام، ونسبة المنصة', () => {
  const s = setup();
  code(() => PH.saveStore(s.db, s.farmer, null, { kind: 'vet', name: 'صيدليتي', license_no: '1', governorate: 'حلب' }, T0), 'NOT_LICENSED');
  code(() => PH.saveStore(s.db, s.aph, null, { kind: 'vet', name: 'خطأ', license_no: '1', governorate: 'حلب' }, T0), 'NOT_LICENSED');
  const st = PH.saveStore(s.db, s.ph, null, { kind: 'vet', name: 'صيدلية الشفاء البيطرية', license_no: 'VP-77', governorate: 'حلب', village: 'منبج', delivery: true }, T0);
  assert.equal(PH.listStores(s.db, s.farmer, {}).length, 0); // غير معتمدة
  PH.approveStore(s.db, s.ops, st.id, true, T0); PH.setFee(s.db, s.acc, 200, T0);
  const ivm = PH.saveProduct(s.db, s.ph, null, { store_id: st.id, category: 'antiparasitic', name: 'إيفرمكتين 1%', ingredient: 'Ivermectin', pack: '50 مل', price: 8_00, currency: 'USD', stock: 10, withdrawal: 'لحم 28 يومًا' }, T0);
  code(() => PH.saveProduct(s.db, s.farmer, null, { store_id: st.id, category: 'vaccine', name: 'x', price: 1, currency: 'USD' }, T0), 'FORBIDDEN');
  code(() => PH.placeOrder(s.db, s.farmer, { store_id: st.id, items: [{ product_id: ivm.id, qty: 11 }] }, T0), 'SOLD_OUT');
  const o = PH.placeOrder(s.db, s.farmer, { store_id: st.id, items: [{ product_id: ivm.id, qty: 5 }], delivery: true, address: 'منبج، حي السرب' }, T0);
  assert.equal(o.total, 40_00);
  PH.payOrder(s.db, s.farmer, o.id, T0);
  assert.equal(s.db.prepare('SELECT stock FROM ph_products WHERE id=?').get(ivm.id).stock, 5);
  PH.markReady(s.db, s.ph, o.id, T0);
  PH.confirmReceived(s.db, s.farmer, o.id, T0);
  assert.equal(d.balance(s.db, 13, 'USD'), 39_20); assert.equal(d.balance(s.db, 2, 'USD'), 80);
});
test('صنف الوصفة: لا دفع قبل رفع الوصفة وموافقة الصيدلية، والإلغاء بعد الدفع يرد المال والمخزون، والحذف للمدير', () => {
  const s = setup();
  const st = PH.saveStore(s.db, s.ph, null, { kind: 'vet', name: 'صيدلية', license_no: 'VP-1', governorate: 'حلب' }, T0);
  PH.approveStore(s.db, s.ops, st.id, true, T0);
  const ab = PH.saveProduct(s.db, s.ph, null, { store_id: st.id, category: 'medicine', name: 'أوكسي تتراسيكلين LA', price: 12_00, currency: 'USD', stock: 3, rx: true }, T0);
  const o = PH.placeOrder(s.db, s.farmer, { store_id: st.id, items: [{ product_id: ab.id, qty: 2 }] }, T0);
  assert.equal(o.rx_needed, 1);
  code(() => PH.payOrder(s.db, s.farmer, o.id, T0), 'RX_PENDING');
  code(() => PH.reviewRx(s.db, s.ph, o.id, true, null, T0), 'NO_RX');
  addXFile(s.db, s.farmer, 'ph_rx', o.id, { kind: 'image', mime: 'image/jpeg', size: 10, file: 'rx1.jpg' }, 'وصفة د. سامر', T0);
  PH.reviewRx(s.db, s.ph, o.id, true, null, T0);
  PH.payOrder(s.db, s.farmer, o.id, T0);
  PH.cancelOrder(s.db, s.ph, o.id, 'نفد من المورد', T0);
  assert.equal(d.balance(s.db, 14, 'USD'), 500_00); assert.equal(s.db.prepare('SELECT stock FROM ph_products WHERE id=?').get(ab.id).stock, 3);
  code(() => PH.deleteStore(s.db, s.ops, st.id, T0), 'FORBIDDEN');
  PH.deleteStore(s.db, s.admin, st.id, T0);
  assert.equal(PH.listStores(s.db, s.farmer, {}).length, 0);
});
