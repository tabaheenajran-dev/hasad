// البث المباشر من المنصة إلى فيسبوك: موظف السوق يفتح صفحة العرض على هاتفه ويبدأ البث من كاميرته،
// فيرسل التطبيق مقاطع قصيرة إلى الخادم، ويحوّلها ffmpeg إلى بث RTMPS على صفحة البيزار في فيسبوك.
// طريقتان للربط تضبطهما الإدارة:
//  • تلقائي: رقم صفحة فيسبوك ورمز وصول الصفحة؛ يُنشئ الخادم البث على الصفحة ويأخذ رابطه ليُعرض داخل التطبيق.
//  • يدوي: مفتاح البث من Live Producer؛ ويلصق الموظف رابط البث في العرض ليُعرض داخل التطبيق.
import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as d from './domain.js';
import { one, all, run, fail, need, txt, isStaff } from './xcommon.js';

const KEYS = ['live_fb_mode', 'live_fb_page_id', 'live_fb_token', 'live_fb_rtmp', 'live_fb_key', 'live_fb_page_url', 'live_fb_api'];
const get = (db, k) => one(db, 'SELECT value FROM settings WHERE key=?', k)?.value || null;
const put = (db, k, v) => run(db, "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", k, v ?? '');
export const DEFAULT_RTMP = 'rtmps://live-api-s.facebook.com:443/rtmp/';

// الإعدادات: الأسرار (الرمز والمفتاح) لا تُرسل للمتصفح أبدًا، ويُرسل فقط أنها محفوظة
export function settings(db, actor) {
  d.requireRole(actor, 'manage');
  return { mode: get(db, 'live_fb_mode') || 'off', page_id: get(db, 'live_fb_page_id'), page_url: get(db, 'live_fb_page_url'), rtmp: get(db, 'live_fb_rtmp') || DEFAULT_RTMP,
    api: get(db, 'live_fb_api') || 'v21.0', has_token: !!get(db, 'live_fb_token'), has_key: !!get(db, 'live_fb_key') };
}
export function saveSettings(db, actor, b, now) {
  d.requireRole(actor, 'admin');
  need(['off', 'auto', 'manual'].includes(b.mode), 'INVALID', 'اختر طريقة الربط.');
  if (b.page_id !== undefined) put(db, 'live_fb_page_id', txt(b.page_id, 40));
  if (b.page_url !== undefined) { const u = txt(b.page_url, 200); need(!u || /^https:\/\/(www\.|m\.)?facebook\.com\//.test(u), 'INVALID', 'رابط صفحة فيسبوك يبدأ بـ https://www.facebook.com/'); put(db, 'live_fb_page_url', u); }
  if (b.rtmp !== undefined) { const u = txt(b.rtmp, 200); need(!u || /^rtmps?:\/\//.test(u), 'INVALID', 'رابط الخادم يبدأ بـ rtmps://'); put(db, 'live_fb_rtmp', u); }
  if (b.api !== undefined) put(db, 'live_fb_api', /^v\d+\.\d+$/.test(b.api || '') ? b.api : '');
  if (b.token) put(db, 'live_fb_token', String(b.token).trim());
  if (b.key) put(db, 'live_fb_key', String(b.key).trim());
  if (b.clear_secrets) { put(db, 'live_fb_token', ''); put(db, 'live_fb_key', ''); }
  put(db, 'live_fb_mode', b.mode);
  d.audit(db, actor, 'live.settings', 'settings', null, { mode: b.mode, page_id: b.page_id ?? null }, now); // الأسرار لا تُكتب في السجل
  return settings(db, actor);
}

export function createLiveHub(db, { ffmpeg, spawn = nodeSpawn, fetchFn = (...a) => fetch(...a), clock = () => Date.now() } = {}) {
  const sessions = new Map(); // auctionId → { token, proc, lastAt, fbId, by, bytes }
  const graph = (path, params) => {
    const u = new URL(`https://graph.facebook.com/${get(db, 'live_fb_api') || 'v21.0'}/${path}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return fetchFn(u, { method: 'POST' }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw new d.AppError('FACEBOOK', `فيسبوك رفض الطلب: ${j.error?.message || r.status}`, 502); return j; });
  };
  // auctionId = 0 هو البث العام من زر «بث مباشر»: السوق كله، غير مربوط بعرض واحد
  async function start(user, auctionId, title) {
    d.requireRole(user, 'manage');
    need(ffmpeg, 'UNAVAILABLE', 'البث يحتاج برنامج ffmpeg على الخادم.');
    const general = auctionId === 0, mode = get(db, 'live_fb_mode') || 'off';
    const a = general ? { id: 0, title: txt(title, 120) || 'بث مباشر من سوق البيزار' } : d.getAuction(db, auctionId);
    if (!general) need(a.category === 'livestock' && ['pending', 'open'].includes(a.status), 'BAD_STATE', 'البث لعروض المواشي المفتوحة.');
    need(mode !== 'off', 'UNAVAILABLE', 'الربط بفيسبوك غير مضبوط. يضبطه المدير من الإعدادات.');
    const old = sessions.get(auctionId);
    if (old) { need(clock() - old.lastAt > 20_000, 'BUSY', 'بث آخر يعمل على هذا العرض.'); stopSession(auctionId); }
    let target, fbId = null, permalink = null;
    if (mode === 'auto') {
      const page = get(db, 'live_fb_page_id'), token = get(db, 'live_fb_token');
      need(page && token, 'UNAVAILABLE', 'أكمل رقم الصفحة ورمز الوصول في إعدادات البث.');
      const lv = await graph(`${page}/live_videos`, { status: 'LIVE_NOW', title: (general ? a.title : `مزاد البيزار: ${a.title}`).slice(0, 250), description: general ? 'زايد واشترِ من تطبيق البيزار: https://albizar.com/#/live' : `زايد من تطبيق البيزار: https://albizar.com/#/auctions/${a.id}`, access_token: token });
      target = lv.secure_stream_url || lv.stream_url; fbId = lv.id;
      need(target, 'FACEBOOK', 'لم يُرجع فيسبوك رابط البث.');
      permalink = `https://www.facebook.com/${page}/videos/${lv.id}/`;
    } else {
      const key = get(db, 'live_fb_key');
      need(key, 'UNAVAILABLE', 'أضف مفتاح البث من Facebook Live Producer في إعدادات البث.');
      target = (get(db, 'live_fb_rtmp') || DEFAULT_RTMP) + key;
    }
    const proc = spawn(ffmpeg, ['-loglevel', 'error', '-fflags', '+genpts', '-i', 'pipe:0', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p',
      '-vf', "scale='min(1280,iw)':-2", '-r', '30', '-g', '60', '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k', '-c:a', 'aac', '-ar', '44100', '-b:a', '128k', '-f', 'flv', target], { stdio: ['pipe', 'ignore', 'pipe'] });
    const s = { token: randomUUID(), proc, lastAt: clock(), fbId, by: user.id, bytes: 0, err: '' };
    proc.stderr?.on('data', (c) => { s.err = (s.err + c).slice(-500); });
    proc.on('exit', () => { if (sessions.get(auctionId) === s) { sessions.delete(auctionId); clearMark(auctionId); } });
    proc.stdin.on('error', () => {});
    sessions.set(auctionId, s);
    if (general) { put(db, 'live_general_title', a.title); put(db, 'live_general_at', String(clock())); if (permalink) put(db, 'live_general_url', permalink); }
    else run(db, 'UPDATE auctions SET live_push=?, live_url=COALESCE(?, live_url) WHERE id=?', clock(), permalink, auctionId);
    d.audit(db, user, 'live.start', 'auction', auctionId, { mode, fb: fbId }, clock());
    return { token: s.token, mode, permalink };
  }
  // مقطع من كاميرا الهاتف: يُكتب كما هو إلى ffmpeg بالترتيب
  async function chunk(user, auctionId, token, req) {
    const s = sessions.get(auctionId);
    need(s && s.token === token && user?.id === s.by, 'NOT_LIVE', 'انتهى البث. ابدأه من جديد.', 409);
    let n = 0;
    for await (const c of req) { n += c.length; if (n > 8 << 20) fail('TOO_LARGE', 'المقطع كبير.', 413); if (!s.proc.stdin.write(c)) await new Promise((r) => s.proc.stdin.once('drain', r)); }
    s.lastAt = clock(); s.bytes += n;
    return { ok: true, bytes: s.bytes };
  }
  function stopSession(auctionId) {
    const s = sessions.get(auctionId);
    if (!s) return;
    sessions.delete(auctionId);
    try { s.proc.stdin.end(); } catch {}
    setTimeout(() => { try { s.proc.kill('SIGKILL'); } catch {} }, 5000).unref?.();
    if (s.fbId && get(db, 'live_fb_token')) graph(s.fbId, { end_live_video: 'true', access_token: get(db, 'live_fb_token') }).catch(() => {});
    clearMark(auctionId);
  }
  const clearMark = (id) => (id === 0 ? put(db, 'live_general_at', '') : run(db, 'UPDATE auctions SET live_push=NULL WHERE id=?', id));
  function stop(user, auctionId) {
    d.requireRole(user, 'manage');
    stopSession(auctionId);
    d.audit(db, user, 'live.stop', 'auction', auctionId, null, clock());
    return { ok: true };
  }
  // بث انقطعت مقاطعه أكثر من 20 ثانية يُغلق
  function sweep() { for (const [id, s] of sessions) if (clock() - s.lastAt > 20_000) stopSession(id); }
  const status = (auctionId) => { const s = sessions.get(auctionId); return s ? { live: true, since: s.lastAt, bytes: s.bytes } : { live: false }; };
  return { start, chunk, stop, sweep, status, sessions };
}

// البث العام: هل يعمل الآن، وعنوانه ورابطه على فيسبوك (للعرض داخل التطبيق)
export function general(db) {
  const at = get(db, 'live_general_at');
  return { live: !!at, since: at ? +at : null, title: get(db, 'live_general_title'), url: get(db, 'live_general_url'), page_url: get(db, 'live_fb_page_url'), lot: +get(db, 'live_general_lot') || null };
}
// الرابط اليدوي للبث العام: يلصقه الموظف إن كان الربط يدويًا
export function setGeneralUrl(db, actor, url, now) {
  d.requireRole(actor, 'manage');
  const u = txt(url, 300);
  need(!u || /^https:\/\/[^\s<>"']+$/.test(u), 'INVALID', 'الرابط يبدأ بـ https://');
  put(db, 'live_general_url', u); d.audit(db, actor, 'live.general.url', 'settings', null, { url: u }, now);
  return general(db);
}

// العرض المعروض الآن على الشاشة في البث العام: يزايد عليه المشاهدون من تحت الفيديو مباشرة
export function setGeneralLot(db, actor, auctionId, now) {
  d.requireRole(actor, 'manage');
  if (auctionId) { const a = d.getAuction(db, auctionId); need(a.status === 'open', 'BAD_STATE', 'العرض غير مفتوح للمزايدة.'); }
  put(db, 'live_general_lot', auctionId ? String(auctionId) : '');
  d.audit(db, actor, 'live.lot', 'auction', auctionId || null, null, now);
  return general(db);
}

// ───────── الكتابة أثناء البث ─────────
const LAST = new Map(); // آخر رسالة لكل مستخدم، لمنع الإغراق
export function postMsg(db, user, channel, text, now) {
  d.requireUser(user);
  const t = txt(text, 200);
  need(t, 'INVALID', 'اكتب رسالتك.');
  need(!one(db, 'SELECT 1 FROM live_bans WHERE user_id=?', user.id), 'BANNED', 'أُوقفت كتابتك في البث من الإدارة.', 403);
  if (channel) d.getAuction(db, channel);
  need(isStaff(user) || now - (LAST.get(user.id) ?? 0) >= 3000, 'SLOW', 'انتظر ثلاث ثوانٍ بين الرسائل.', 429);
  LAST.set(user.id, now);
  const id = Number(run(db, 'INSERT INTO live_msgs (channel,user_id,text,at) VALUES (?,?,?,?)', channel, user.id, t, now).lastInsertRowid);
  return { id };
}
// آخر الرسائل؛ المخفية يراها الموظفون فقط، معلَّمة
export function listMsgs(db, user, channel, after = 0) {
  const staff = isStaff(user);
  const rows = all(db, `SELECT m.id, m.text, m.at, m.hidden, m.user_id, u.name, u.role, u.account_type FROM live_msgs m JOIN users u ON u.id=m.user_id
    WHERE m.channel=? AND m.id>? ${staff ? '' : 'AND m.hidden=0'} ORDER BY m.id DESC LIMIT 100`, channel, after).reverse();
  return rows.map((m) => ({ id: m.id, text: m.text, at: m.at, hidden: !!m.hidden, name: m.name, staff: ['admin', 'ops', 'warehouse', 'accountant'].includes(m.role), mine: user?.id === m.user_id, user_id: staff ? m.user_id : undefined }));
}
export function hideMsg(db, actor, id, now) {
  d.requireRole(actor, 'manage');
  run(db, 'UPDATE live_msgs SET hidden=1 WHERE id=?', id);
  d.audit(db, actor, 'live.msg.hide', 'live_msg', id, null, now);
  return { ok: true };
}
export function banUser(db, actor, userId, on, now) {
  d.requireRole(actor, 'manage');
  if (on) { run(db, 'INSERT OR IGNORE INTO live_bans (user_id,by_id,at) VALUES (?,?,?)', userId, actor.id, now); run(db, 'UPDATE live_msgs SET hidden=1 WHERE user_id=?', userId); }
  else run(db, 'DELETE FROM live_bans WHERE user_id=?', userId);
  d.audit(db, actor, on ? 'live.ban' : 'live.unban', 'user', userId, null, now);
  return { ok: true };
}
