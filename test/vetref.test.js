// المرجع البيطري للبيزار
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import * as VR from '../server/vetref.js';

const T0 = 1_800_000_000_000;
function setup() {
  const db = openDb();
  const ins = db.prepare('INSERT INTO users (id,name,role) VALUES (?,?,?)');
  ins.run(10, 'مدير', 'admin'); ins.run(12, 'تشغيل', 'ops'); ins.run(20, 'د. سليم', 'user'); ins.run(21, 'مربّي', 'user');
  const u = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  return { db, admin: u(10), ops: u(12), vet: u(20), farmer: u(21) };
}

test('بذرة المسودات بلا جرعات، والمربّي لا يرى إلا المراجَع', () => {
  const s = setup();
  const all = VR.list(s.db, s.admin, {}).items;
  assert.ok(all.length > 50); assert.ok(all.every((x) => x.status === 'draft' && !x.dose));
  assert.ok(all.some((x) => x.kind === 'disease' && x.species.includes('bee')));
  assert.equal(VR.list(s.db, s.farmer, {}).items.length, 0);
  assert.equal(VR.list(s.db, s.farmer, {}).canEdit, false);
});

test('المراجع البيطري يعتمد، والتعديل يعيده مسودة، والطبيب الذكي لا يرى جرعة المسودة', () => {
  const s = setup();
  assert.throws(() => VR.save(s.db, s.vet, null, { kind: 'drug', name: 'x', species: 'sheep' }, T0), (e) => e.code === 'FORBIDDEN');
  assert.throws(() => VR.setReviewers(s.db, s.ops, '20', T0), (e) => e.code === 'FORBIDDEN');
  VR.setReviewers(s.db, s.admin, '20', T0);
  const id = VR.list(s.db, s.vet, { kind: 'drug', q: 'إيفرمكتين' }).items[0].id;
  VR.save(s.db, s.vet, id, { name: 'إيفرمكتين', species: 'sheep,goat', dose: 'كما في المستحضر المسجّل', source: 'نشرة المستحضر' }, T0);
  let hit = VR.lookup(s.db, { query: 'إيفرمكتين', species: 'sheep' })[0];
  assert.equal(hit.status, 'draft'); assert.equal(hit.dose, undefined); assert.match(hit.note, /لا تذكر/);
  VR.approve(s.db, s.vet, id, T0);
  hit = VR.lookup(s.db, { query: 'Ivermectin' })[0] ?? VR.lookup(s.db, { query: 'إيفرمكتين' })[0];
  assert.equal(hit.status, 'reviewed'); assert.equal(hit.dose, 'كما في المستحضر المسجّل');
  assert.equal(VR.list(s.db, s.farmer, { kind: 'drug' }).items.length, 1);
  VR.save(s.db, s.vet, id, { name: 'إيفرمكتين', species: 'sheep,goat', dose: 'تعديل' }, T0 + 1);
  assert.equal(VR.list(s.db, s.farmer, { kind: 'drug' }).items.length, 0);
  assert.throws(() => VR.remove(s.db, s.vet, id, T0), (e) => e.code === 'FORBIDDEN');
  VR.remove(s.db, s.admin, id, T0);
});

test('استيراد CSV يضيف ويحدّث مسودات ويبلّغ عن الأخطاء', () => {
  const s = setup();
  const csv = 'kind,name,species,name_en,cp,source\nfeed,شعير حب,"sheep,goat,cattle,camel,horse,poultry",Barley grain,,مصدر\nfeed,"كسبة ""كانولا""",cattle,Canola meal,36,جدول\ndrug,بلا نوع,,x,,\n';
  const r = VR.importCsv(s.db, s.ops, csv, T0);
  assert.equal(r.added, 1); assert.equal(r.updated, 1); assert.equal(r.errors.length, 1);
  assert.equal(VR.list(s.db, s.ops, { q: 'كانولا' }).items[0].cp, '36');
});
