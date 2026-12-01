// ٣) دفتر المربّي المجاني: يسجّل المربّي على جواله ما يحدث في قطيعه (الولادات، اللقاحات، الأوزان، العلف، العلاج، النفوق، البيع)،
// ويصله تذكير بموعد كل لقاح أو جرعة. البيانات ملك المربّي، يراها هو والإدارة فقط.
import { tx } from './db.js';
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isStaff, isAdmin, CURS, DAY } from './xcommon.js';
import { registerFiles, filesOf } from './xfiles.js';

export const EVENTS = { birth: 'ولادة', vaccine: 'لقاح', treatment: 'علاج ودواء', weight: 'وزن', feed: 'علف', mating: 'تلقيح', pregnancy: 'فحص حمل', death: 'نفوق', sale: 'بيع', other: 'ملاحظة' };
export const SPECIES = { sheep: 'أغنام', goat: 'ماعز', cattle: 'أبقار', calf: 'عجول', camel: 'إبل' };
const animal = (db, id) => one(db, 'SELECT * FROM herd_animals WHERE id=?', id) ?? fail('NOT_FOUND', 'الرأس غير موجود', 404);
const owns = (u, ownerId) => !!u && (u.id === ownerId || isStaff(u));
registerFiles('herd_event', { canAdd: (db, u, id) => { const e = one(db, 'SELECT owner_id FROM herd_events WHERE id=?', id); return !!e && !!u && e.owner_id === u.id; }, canSee: (db, u, id) => { const e = one(db, 'SELECT owner_id FROM herd_events WHERE id=?', id); return !!e && owns(u, e.owner_id); } });
const date = (v) => (v == null || v === '' ? null : (() => { const n = +v; need(Number.isInteger(n) && n > 0, 'INVALID', 'تاريخ غير صحيح.'); return n; })());

function animalData(b, old = {}) {
  const pick = (k) => (b[k] !== undefined ? b[k] : old[k]);
  const v = { tag: txt(pick('tag'), 30), name: txt(pick('name'), 40), species: pick('species'), sex: ['male', 'female'].includes(pick('sex')) ? pick('sex') : null, breed: txt(pick('breed'), 40),
    birth_date: date(pick('birth_date')), dam_tag: txt(pick('dam_tag'), 30), sire_tag: txt(pick('sire_tag'), 30), origin: pick('origin') === 'bought' ? 'bought' : 'born', note: txt(pick('note'), 300) };
  need(v.tag, 'INVALID', 'اكتب رقم الأذن أو علامة الرأس.');
  need(v.species in SPECIES, 'INVALID', 'اختر النوع.');
  return v;
}
const dupTag = (e) => { if (String(e?.message).includes('UNIQUE')) fail('DUPLICATE', 'هذا الرقم مسجّل في قطيعك.'); throw e; };
export function addAnimal(db, user, b, now) {
  d.requireUser(user);
  const v = animalData(b);
  try {
    const id = Number(run(db, 'INSERT INTO herd_animals (owner_id,tag,name,species,sex,breed,birth_date,dam_tag,sire_tag,origin,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      user.id, v.tag, v.name, v.species, v.sex, v.breed, v.birth_date, v.dam_tag, v.sire_tag, v.origin, v.note, now).lastInsertRowid);
    return animal(db, id);
  } catch (e) { return dupTag(e); }
}
export function editAnimal(db, user, id, b, now) {
  const a = animal(db, id);
  need(user && (a.owner_id === user.id || isAdmin(user)), 'FORBIDDEN', 'لصاحب القطيع.', 403);
  const v = animalData(b, a), status = ['alive', 'sold', 'dead'].includes(b.status) ? b.status : a.status;
  try { run(db, 'UPDATE herd_animals SET tag=?,name=?,species=?,sex=?,breed=?,birth_date=?,dam_tag=?,sire_tag=?,origin=?,note=?,status=? WHERE id=?', v.tag, v.name, v.species, v.sex, v.breed, v.birth_date, v.dam_tag, v.sire_tag, v.origin, v.note, status, id); } catch (e) { dupTag(e); }
  if (isAdmin(user) && user.id !== a.owner_id) d.audit(db, user, 'herd.animal.edit', 'herd_animal', id, null, now);
  return animal(db, id);
}
export function deleteAnimal(db, user, id, now) {
  const a = animal(db, id);
  need(user && (a.owner_id === user.id || isAdmin(user)), 'FORBIDDEN', 'لصاحب القطيع أو المدير.', 403);
  run(db, 'DELETE FROM herd_events WHERE animal_id=?', id);
  run(db, 'DELETE FROM herd_animals WHERE id=?', id);
  if (user.id !== a.owner_id) d.audit(db, user, 'herd.animal.delete', 'herd_animal', id, { owner: a.owner_id }, now);
  return { ok: true };
}
// حدث لرأس واحد أو للقطيع كله (عدد الرؤوس). الولادة تُضيف المولود، والنفوق والبيع يغيّران حالة الرأس
export function addEvent(db, user, b, now) {
  d.requireUser(user);
  return tx(db, () => {
    need(b.kind in EVENTS, 'INVALID', 'اختر نوع الحدث.');
    const a = b.animal_id ? animal(db, +b.animal_id) : null;
    if (a) need(a.owner_id === user.id, 'FORBIDDEN', 'الرأس ليس في قطيعك.', 403);
    const at = date(b.at) ?? now;
    need(at <= now + DAY, 'INVALID', 'لا تسجّل حدثًا في المستقبل. للمواعيد القادمة استخدم «الموعد التالي».');
    const count = b.head_count == null || b.head_count === '' ? null : +b.head_count;
    need(count === null || (Number.isInteger(count) && count > 0 && count <= 100_000), 'INVALID', 'عدد الرؤوس غير صحيح.');
    need(a || count || ['feed', 'other'].includes(b.kind), 'INVALID', 'اختر الرأس، أو اكتب عدد الرؤوس للحدث الجماعي.');
    const w = b.weight_kg == null || b.weight_kg === '' ? null : Math.round(+b.weight_kg * 1000);
    need(b.kind !== 'weight' || (w > 0 && w < 2_000_000), 'INVALID', 'اكتب الوزن بالكيلو.');
    const q = b.qty_kg == null || b.qty_kg === '' ? null : Math.round(+b.qty_kg);
    const cost = b.cost == null || b.cost === '' ? null : +b.cost;
    need(cost === null || (Number.isInteger(cost) && cost >= 0 && CURS.includes(b.currency)), 'INVALID', 'التكلفة رقم مع العملة.');
    const next = date(b.next_due), wd = date(b.withdrawal_until);
    need(!next || next > at, 'INVALID', 'الموعد التالي بعد تاريخ الحدث.');
    const id = Number(run(db, `INSERT INTO herd_events (owner_id,animal_id,kind,at,head_count,weight_g,product,dose,qty_kg,cost,currency,next_due,withdrawal_until,note,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, user.id, a?.id ?? null, b.kind, at, count, w, txt(b.product, 80), txt(b.dose, 40), q, cost, cost === null ? null : b.currency, next, wd, txt(b.note, 300), now).lastInsertRowid);
    if (a && b.kind === 'death') run(db, "UPDATE herd_animals SET status='dead' WHERE id=?", a.id);
    if (a && b.kind === 'sale') run(db, "UPDATE herd_animals SET status='sold' WHERE id=?", a.id);
    let born = null;
    if (b.kind === 'birth' && b.newborn_tag) born = addAnimal(db, user, { tag: b.newborn_tag, species: a?.species ?? b.species, sex: b.newborn_sex, breed: a?.breed, birth_date: at, dam_tag: a?.tag, origin: 'born' }, now);
    return { ...one(db, 'SELECT * FROM herd_events WHERE id=?', id), born };
  });
}
export function deleteEvent(db, user, id, now) {
  const e = one(db, 'SELECT * FROM herd_events WHERE id=?', id) ?? fail('NOT_FOUND', 'الحدث غير موجود', 404);
  need(user && (e.owner_id === user.id || isAdmin(user)), 'FORBIDDEN', 'لصاحب القطيع أو المدير.', 403);
  run(db, 'DELETE FROM herd_events WHERE id=?', id);
  if (user.id !== e.owner_id) d.audit(db, user, 'herd.event.delete', 'herd_event', id, { owner: e.owner_id }, now);
  return { ok: true };
}
// التذكير: قبل الموعد التالي بيوم، مرة واحدة لكل حدث
export function remindDue(db, now) {
  for (const e of all(db, 'SELECT e.*, a.tag FROM herd_events e LEFT JOIN herd_animals a ON a.id=e.animal_id WHERE e.next_due IS NOT NULL AND e.next_due<=? AND e.next_due>? AND e.id NOT IN (SELECT event_id FROM herd_reminded)', now + DAY, now - 7 * DAY)) {
    run(db, 'INSERT INTO herd_reminded (event_id) VALUES (?)', e.id);
    d.notify(db, e.owner_id, `موعد ${EVENTS[e.kind]}${e.product ? `: ${e.product}` : ''}`, `${e.tag ? `الرأس ${e.tag}` : e.head_count ? `${e.head_count} رأسًا` : 'القطيع'}، الموعد ${new Date(e.next_due).toISOString().slice(0, 10)}.`, '#/herd', now);
  }
}
export function herd(db, user, ownerId, now) {
  d.requireUser(user);
  const uid = ownerId && isStaff(user) ? ownerId : user.id;
  const animals = all(db, 'SELECT * FROM herd_animals WHERE owner_id=? ORDER BY status, species, tag', uid);
  const lastW = (aid) => one(db, "SELECT weight_g, at FROM herd_events WHERE animal_id=? AND kind='weight' ORDER BY at DESC, id DESC LIMIT 1", aid);
  const events = all(db, 'SELECT e.*, a.tag FROM herd_events e LEFT JOIN herd_animals a ON a.id=e.animal_id WHERE e.owner_id=? ORDER BY e.at DESC, e.id DESC LIMIT 300', uid).map((e) => ({ ...e, files: filesOf(db, 'herd_event', e.id) }));
  const y0 = Date.UTC(new Date(now).getUTCFullYear(), 0, 1);
  const cnt = (k) => one(db, 'SELECT COALESCE(SUM(COALESCE(head_count,1)),0) n FROM herd_events WHERE owner_id=? AND kind=? AND at>=?', uid, k, y0).n;
  const alive = animals.filter((a) => a.status === 'alive');
  return {
    owner: one(db, 'SELECT id, name FROM users WHERE id=?', uid),
    animals: animals.map((a) => ({ ...a, last_weight: lastW(a.id), withdrawal: one(db, 'SELECT MAX(withdrawal_until) w FROM herd_events WHERE animal_id=? AND withdrawal_until>?', a.id, now).w })),
    events, upcoming: all(db, 'SELECT e.*, a.tag FROM herd_events e LEFT JOIN herd_animals a ON a.id=e.animal_id WHERE e.owner_id=? AND e.next_due>=? ORDER BY e.next_due LIMIT 30', uid, now - DAY),
    summary: { alive: alive.length, by_species: Object.fromEntries(Object.keys(SPECIES).map((k) => [k, alive.filter((a) => a.species === k).length]).filter(([, n]) => n)),
      births: cnt('birth'), deaths: cnt('death'), sales: cnt('sale'),
      feed_kg: one(db, "SELECT COALESCE(SUM(qty_kg),0) n FROM herd_events WHERE owner_id=? AND kind='feed' AND at>=?", uid, y0).n,
      costs: all(db, 'SELECT currency, SUM(cost) total FROM herd_events WHERE owner_id=? AND cost IS NOT NULL AND at>=? GROUP BY currency', uid, y0) },
    events_map: EVENTS, species_map: SPECIES,
  };
}
// للإدارة: إجماليات بلا أسماء، ثم قائمة الدفاتر لمن يحتاج المراجعة (العلف بالأجل مثلًا)
export function herdStats(db, user) {
  need(isStaff(user), 'FORBIDDEN', 'للموظفين.', 403);
  return { books: all(db, `SELECT u.id, u.name, u.governorate, COUNT(a.id) animals, SUM(a.status='alive') alive, (SELECT MAX(at) FROM herd_events e WHERE e.owner_id=u.id) last_at
      FROM herd_animals a JOIN users u ON u.id=a.owner_id GROUP BY u.id ORDER BY alive DESC LIMIT 500`),
    by_species: all(db, "SELECT species, COUNT(*) n FROM herd_animals WHERE status='alive' GROUP BY species") };
}
