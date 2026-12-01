// ١١) مزاد مباشر من سوق الغنم: رابط بث فيديو من «نقطة السوق» على عرض المواشي، والمزايدة من التطبيق.
// ١٢) تقويم المزارع: مواعيد الزراعة والسقاية والتسميد يكتبها فريق البيزار لكل محصول ومنطقة، وتنبيهات الصقيع والأمطار من Open-Meteo المجاني.
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isManage, setting, setSetting } from './xcommon.js';

// ───────── البث المباشر ─────────
// رابط https فقط. يوتيوب وفيسبوك يُعرضان داخل الصفحة، وغيرهما رابط يفتح خارجها
export function embedOf(url) {
  if (!url) return null;
  const y = /(?:youtube\.com\/(?:watch\?v=|live\/|embed\/)|youtu\.be\/)([\w-]{6,20})/.exec(url);
  if (y) return `https://www.youtube.com/embed/${y[1]}?autoplay=1&mute=1`;
  if (/^https:\/\/(www\.)?facebook\.com\//.test(url)) return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}`;
  return null;
}
export function setLiveUrl(db, actor, auctionId, url, now) {
  d.requireRole(actor, 'manage');
  const a = d.getAuction(db, auctionId);
  const u = txt(url, 300);
  need(!u || /^https:\/\/[^\s<>"']+$/.test(u), 'INVALID', 'الرابط يبدأ بـ https://');
  run(db, 'UPDATE auctions SET live_url=? WHERE id=?', u, a.id);
  d.audit(db, actor, 'auction.live', 'auction', a.id, { url: u }, now);
  return { ...d.getAuction(db, a.id), live_embed: embedOf(u) };
}
export const liveAuctions = (db, viewer) => all(db, "SELECT id FROM auctions WHERE status='open' AND (live_url IS NOT NULL OR live_push IS NOT NULL) ORDER BY (live_push IS NOT NULL) DESC, ends_at").map((r) => { const a = d.viewAuction(db, r.id, viewer); return { ...a, live_embed: embedOf(a.live_url) }; });

// ───────── التقويم ─────────
export const CROPS = { wheat: 'قمح', barley: 'شعير', olive: 'زيتون', cotton: 'قطن', lentil: 'عدس', chickpea: 'حمّص', vegetables: 'خضار', fruit: 'أشجار مثمرة', pasture: 'مراعٍ وأعلاف خضراء', other: 'أخرى' };
// إحداثيات مراكز المحافظات لطلب الطقس
export const COORDS = { 'دمشق': [33.51, 36.29], 'ريف دمشق': [33.57, 36.40], 'حلب': [36.20, 37.16], 'حمص': [34.73, 36.71], 'حماة': [35.13, 36.75], 'اللاذقية': [35.52, 35.78],
  'طرطوس': [34.89, 35.89], 'إدلب': [35.93, 36.63], 'دير الزور': [35.33, 40.14], 'الرقة': [35.95, 39.01], 'الحسكة': [36.50, 40.75], 'درعا': [32.62, 36.10], 'السويداء': [32.71, 36.57], 'القنيطرة': [33.13, 35.82] };
function entryData(b) {
  const v = { crop: b.crop, governorate: b.governorate || null, month_from: +b.month_from, month_to: +b.month_to, task: txt(b.task, 200), note: txt(b.note, 500), source: txt(b.source, 200) };
  need(v.crop in CROPS, 'INVALID', 'اختر المحصول.');
  need(v.governorate === null || d.GOVERNORATES.includes(v.governorate), 'INVALID', 'المحافظة غير صحيحة.');
  need([v.month_from, v.month_to].every((m) => Number.isInteger(m) && m >= 1 && m <= 12), 'INVALID', 'الأشهر من 1 إلى 12.');
  need(v.task, 'INVALID', 'اكتب العمل: زراعة، سقاية، تسميد…');
  return v;
}
export function saveEntry(db, actor, id, b, now) {
  d.requireRole(actor, 'manage');
  const v = entryData(b);
  if (id) { need(one(db, 'SELECT 1 FROM cal_entries WHERE id=?', id), 'NOT_FOUND', 'غير موجود', 404); run(db, 'UPDATE cal_entries SET crop=?,governorate=?,month_from=?,month_to=?,task=?,note=?,source=? WHERE id=?', v.crop, v.governorate, v.month_from, v.month_to, v.task, v.note, v.source, id); }
  else id = Number(run(db, 'INSERT INTO cal_entries (crop,governorate,month_from,month_to,task,note,source,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)', v.crop, v.governorate, v.month_from, v.month_to, v.task, v.note, v.source, actor.id, now).lastInsertRowid);
  d.audit(db, actor, 'cal.save', 'cal_entry', id, null, now);
  return one(db, 'SELECT * FROM cal_entries WHERE id=?', id);
}
export function deleteEntry(db, actor, id, now) {
  d.requireRole(actor, 'admin');
  run(db, 'DELETE FROM cal_entries WHERE id=?', id);
  d.audit(db, actor, 'cal.delete', 'cal_entry', id, null, now);
  return { ok: true };
}
const inMonth = (e, m) => (e.month_from <= e.month_to ? m >= e.month_from && m <= e.month_to : m >= e.month_from || m <= e.month_to);
export function subscribe(db, user, b, now) {
  d.requireUser(user);
  need(d.GOVERNORATES.includes(b.governorate), 'INVALID', 'اختر محافظتك.');
  const crops = (Array.isArray(b.crops) ? b.crops : []).filter((c) => c in CROPS);
  run(db, 'INSERT INTO cal_subs (user_id,governorate,crops,alerts,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET governorate=excluded.governorate, crops=excluded.crops, alerts=excluded.alerts, updated_at=excluded.updated_at',
    user.id, b.governorate, JSON.stringify(crops), b.alerts === false ? 0 : 1, now);
  return one(db, 'SELECT * FROM cal_subs WHERE user_id=?', user.id);
}
export const thresholds = (db) => ({ frost_c: setting(db, 'cal_frost_c') ?? 0, rain_mm: setting(db, 'cal_rain_mm'), heat_c: setting(db, 'cal_heat_c') });
export function setThresholds(db, actor, b, now) {
  d.requireRole(actor, 'manage');
  for (const k of ['frost_c', 'rain_mm', 'heat_c']) if (b[k] !== undefined) { const v = b[k] === null || b[k] === '' ? null : +b[k]; need(v === null || (Number.isFinite(v) && v > -40 && v < 500), 'INVALID', 'قيمة غير صحيحة.'); setSetting(db, `cal_${k}`, v); }
  d.audit(db, actor, 'cal.thresholds', 'settings', null, b, now);
  return thresholds(db);
}
const weatherOf = (db, gov) => { const w = one(db, 'SELECT * FROM cal_weather WHERE governorate=?', gov); return w ? { ...JSON.parse(w.data), fetched_at: w.fetched_at } : null; };
// تنبيهات الأيام القادمة من التوقعات: صقيع، أمطار غزيرة، حر شديد (العتبتان الأخيرتان تضعهما الإدارة)
export function alertsFor(db, w) {
  if (!w?.daily?.time) return [];
  const t = thresholds(db), out = [];
  w.daily.time.forEach((day, i) => {
    const mn = w.daily.temperature_2m_min?.[i], mx = w.daily.temperature_2m_max?.[i], pr = w.daily.precipitation_sum?.[i];
    if (mn != null && mn <= t.frost_c) out.push({ day, kind: 'frost', text: `صقيع متوقع: الصغرى ${mn}°م` });
    if (t.rain_mm != null && pr != null && pr >= t.rain_mm) out.push({ day, kind: 'rain', text: `أمطار غزيرة متوقعة: ${pr} مم` });
    if (t.heat_c != null && mx != null && mx >= t.heat_c) out.push({ day, kind: 'heat', text: `حر شديد متوقع: العظمى ${mx}°م` });
  });
  return out;
}
export function calendar(db, user, gov, now) {
  const sub = user ? one(db, 'SELECT * FROM cal_subs WHERE user_id=?', user.id) : null;
  const g = gov || sub?.governorate || null, month = new Date(now).getUTCMonth() + 1;
  const crops = sub ? JSON.parse(sub.crops) : [];
  const entries = all(db, `SELECT * FROM cal_entries ${g ? 'WHERE governorate IS NULL OR governorate=?' : ''} ORDER BY crop, month_from`, ...(g ? [g] : []));
  const w = g ? weatherOf(db, g) : null;
  return { governorate: g, month, sub, crops_map: CROPS, governorates: d.GOVERNORATES, thresholds: thresholds(db),
    now_tasks: entries.filter((e) => inMonth(e, month) && (!crops.length || crops.includes(e.crop))), entries, weather: w, alerts: alertsFor(db, w) };
}
// جلب الطقس: مرة كل 6 ساعات لكل محافظة فيها مشتركون، ثم تنبيه المشتركين مرة واحدة لكل يوم ونوع
export async function refreshWeather(db, now, fetchFn = fetch) {
  const govs = all(db, 'SELECT DISTINCT governorate FROM cal_subs WHERE alerts=1').map((r) => r.governorate);
  for (const gov of govs) {
    const old = one(db, 'SELECT fetched_at FROM cal_weather WHERE governorate=?', gov);
    if (old && now - old.fetched_at < 6 * 3600 * 1000) continue;
    const [lat, lon] = COORDS[gov] ?? [];
    if (lat == null) continue;
    try {
      const r = await fetchFn(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_min,temperature_2m_max,precipitation_sum&timezone=Asia%2FDamascus&forecast_days=7`);
      if (!r.ok) continue;
      const data = await r.json();
      run(db, 'INSERT INTO cal_weather (governorate,data,fetched_at) VALUES (?,?,?) ON CONFLICT(governorate) DO UPDATE SET data=excluded.data, fetched_at=excluded.fetched_at', gov, JSON.stringify({ daily: data.daily }), now);
      for (const a of alertsFor(db, { daily: data.daily })) {
        if (one(db, 'SELECT 1 FROM cal_alerted WHERE governorate=? AND day=? AND kind=?', gov, a.day, a.kind)) continue;
        run(db, 'INSERT INTO cal_alerted (governorate,day,kind) VALUES (?,?,?)', gov, a.day, a.kind);
        for (const s of all(db, 'SELECT user_id FROM cal_subs WHERE governorate=? AND alerts=1', gov)) d.notify(db, s.user_id, `تنبيه طقس ${gov}: ${a.day}`, `${a.text}. احمِ محصولك ومواشيك.`, '#/calendar', now);
      }
    } catch { /* الشبكة: نحاول في الدورة القادمة */ }
  }
}
