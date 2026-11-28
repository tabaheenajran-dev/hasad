// حاسبة خلطة العلف: تلبي الاحتياج بأرخص أصناف المركز، لا تستعمل علف الدواجن، وتطلب الخشن من خارج المركز إن غاب
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { seed } from '../server/seed.js';
import { feedMix, FEEDS, GOALS } from '../server/feedmix.js';

const db = openDb(); seed(db, Date.now());
const cid = (name) => db.prepare('SELECT id FROM feed_centers WHERE name=?').get(name).id;

test('خلطة تسمين خراف 30 كغ: تلبي البروتين والطاقة والخشن، والكميات الأسبوعية متسقة', () => {
  const r = feedMix(db, { center_id: cid('مركز حصاد البلد، منبج'), goal: 'fatten', heads: 30, weight_kg: 30 });
  assert.ok(r.got.ok); assert.ok(r.got.cp >= r.need.cp - 0.3 && r.got.tdn >= r.need.tdn - 0.3); assert.ok(r.got.rough >= r.need.rough_min);
  assert.equal(r.lines.reduce((t, l) => t + l.share_pct, 0), 100);
  for (const l of r.lines) { assert.ok(l.share_pct <= FEEDS[l.key].max); assert.ok(Math.abs(l.week_kg - l.per_head_day_kg * 30 * 7) <= 30 * 7 * 0.01 + 1); if (l.packs) assert.ok(l.packs * l.pack_kg >= l.week_kg); }
  assert.ok(!r.lines.some((l) => /دواجن/.test(l.product)));
  assert.equal(r.need.dmi_kg, Math.round(30 * GOALS.fatten.bands[0][1].dmi) / 100);
});

test('مركز بلا تبن: الخشن «من عندك» بلا تكلفة مع تنبيه، والعمر يقدّر الوزن', () => {
  const r = feedMix(db, { center_id: cid('نقطة بيع قرية المربين'), goal: 'maint', heads: 10, age_months: 12 });
  assert.equal(r.weight_kg, 55);
  const own = r.lines.find((l) => l.own); assert.ok(own); assert.equal(own.week_cost, 0);
  assert.ok(r.notes.some((n) => n.includes('من عندك')));
});

test('مدخلات خاطئة تُرفض', () => {
  assert.throws(() => feedMix(db, { center_id: 1, goal: 'x', heads: 10 }));
  assert.throws(() => feedMix(db, { center_id: 1, goal: 'fatten', heads: 0 }));
  assert.throws(() => feedMix(db, { center_id: 99999, goal: 'fatten', heads: 5 }));
});
