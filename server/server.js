// خادم البيزار: واجهة برمجية + ملفات الواجهة. الوقت والترتيب والصلاحيات كلها من الخادم.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, createWriteStream, createReadStream, statSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import * as d from './domain.js';
import { seed } from './seed.js';
import { videoSeconds } from './video.js';
import { makeCodeSender } from './otp.js';
import { withValue, portfolioSummary, toggleWatch, isWatching, reviewReservation, getShareReceipt, shareStatement } from './stake.js';
import { SOON_SCHEMA, joinWaitlist, waitlist } from './soon.js';
import * as FAT from './fatten.js';
import { feedMix } from './feedmix.js';
import * as SL from './salam.js';
import * as BK from './bookings.js';
import * as SAC from './sacrifice.js';
import * as WR from './warehouse.js';
import * as HB from './herd.js';
import * as SV from './services.js';
import * as GD from './groupdeals.js';
import * as EX from './extras.js';
import * as PH from './pharmacy.js';
import * as TEAM from './team.js';
import { makeSTT } from './stt.js';
import { applyLexicon } from '../public/speechnorm.js';
import * as LP from './livepush.js';
import { xfileSlot, addXFile, listXFiles, xfileForServe, removeXFile } from './xfiles.js';
import * as CR from './credit.js';
import { OPPX_SCHEMA, listExtras, pageExtras, addStrategy, removeStrategy } from './oppx.js';
import { CERT_SCHEMA, shareCertificate, verifyCertificate, assetDocument } from './certs.js';
import * as CT from './contracts.js';
import * as PW from './passwords.js';
import { makeMailer } from './mail.js';
import { makeTTS } from './tts.js';
import { PROOF_SCHEMA, addProof, proofSlot, proofSlotFor, proofMagicOk, addProofFile, proofByFile, removeProof, listProofs, trackRecord } from './proof.js';
import { ASSISTANT_SCHEMA, assistantConfig, assistantReply, requestHuman, supportTickets, closeTicket } from './assistant.js';
import { spawn, spawnSync } from 'node:child_process';
import { renameSync } from 'node:fs';
// ضغط الفيديو بعد الرفع: يعمل إن وُجد ffmpeg على الخادم (أو حُدد مساره في HASAD_FFMPEG)، وإلا يُحفظ الملف كما رُفع
const FFMPEG = (() => { const bin = process.env.HASAD_FFMPEG ?? 'ffmpeg'; if (bin === 'off') return null; try { return spawnSync(bin, ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0 ? bin : null; } catch { return null; } })();
function compressVideo(src, dst) { // 720 على الأكثر، H.264 و AAC، وبداية سريعة ليبدأ التشغيل قبل اكتمال التحميل
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-i', src, '-vf', "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-f', 'mp4', dst], { stdio: 'ignore' });
    const t = setTimeout(() => p.kill('SIGKILL'), 180_000);
    p.on('error', () => { clearTimeout(t); resolve(false); }); p.on('close', (code) => { clearTimeout(t); resolve(code === 0); });
  });
}

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.webmanifest': 'application/manifest+json; charset=utf-8' };

export function createApp(db, { clock = () => Date.now(), uploads = process.env.HASAD_UPLOADS || path.join(ROOT, '..', 'uploads'), codes = makeCodeSender(), mailer = makeMailer(), assistant = assistantConfig(), teamCfg = TEAM.teamConfig(), stt = makeSTT(), aiFetch = (...a) => fetch(...a), tts = makeTTS() } = {}) {
  db.exec(ASSISTANT_SCHEMA); db.exec(SOON_SCHEMA); db.exec(PROOF_SCHEMA); db.exec(CERT_SCHEMA); db.exec(OPPX_SCHEMA);
  // عنوان الزائر: من Caddy أمام التطبيق، وإلا من الاتصال نفسه
  const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
  const q = (sql, ...p) => db.prepare(sql).all(...p);
  const g = (sql, ...p) => db.prepare(sql).get(...p);
  const DEMO = process.env.HASAD_MODE !== 'live';
  const live = LP.createLiveHub(db, { ffmpeg: FFMPEG, clock }); // البث من المنصة إلى فيسبوك
  setInterval(() => live.sweep(), 5000).unref(); // إغلاق البث الذي انقطعت مقاطعه // الوضع الحقيقي يُفعَّل صراحةً، ويُغلق فيه الدخول التجريبي

  function housekeeping(now) {
    d.expireHolds(db, now);
    d.closeDueAuctions(db, now);
    d.cancelUnfundedPastDeadline(db, now);
    d.expireFeedOrders(db, now);
    d.expireRequests(db, now);
    TEAM.runFollowups(db, now);
    TEAM.selfImprove(db, { now, cfg: teamCfg, fetchImpl: aiFetch, tts, stt }).catch((e) => console.error('selfImprove:', e.message));
    d.accrueStorage(db, now);
    d.runInvestPlans(db, now);  // الاستثمار الشهري التلقائي في يومه
    d.releaseDue(db, now);
    SAC.remindDue(db, now); // تذكير أقساط الأضاحي
    HB.remindDue(db, now);  // مواعيد اللقاحات في دفتر المربّي
    SV.autoComplete(db, now); // تأكيد الخدمات المنجزة بعد 48 ساعة
    SV.expireRequests(db, now);
    PH.autoReceive(db, now);   // تأكيد استلام طلبات الصيدليات بعد 48 ساعة
    GD.closeDue(db, now);     // تثبيت الشراء الجماعي أو رد المال عند الموعد
    CR.runCredit(db, now);       // الأجل الذي حلّ موعده: يوقف الشراء بالأجل ويُبلَّغ الكفيل، بلا غرامة      // ثمن ما سُلِّم ومرّت مهلة اعتراضه يُحوَّل للبائع
  }
  const isStaff = (u) => !!u && ['admin', 'ops', 'warehouse', 'accountant'].includes(u.role);
  // دخولان منفصلان: حساب المستخدم في الكوكي sid، ولوحة التحكم للموظفين والإدارة في الكوكي asid.
  // الواجهة ترسل X-Scope: app أو panel، فلا تعمل جلسة الإدارة داخل تطبيق المستخدمين ولا العكس
  const tokenOf = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([a-f0-9]{48})`).exec(req.headers.cookie || '')?.[1];
  const sessionUser = (t) => (t ? g('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.created_at > ? AND u.deleted_at IS NULL', t, clock() - 7 * 86400_000) ?? null : null); // الجلسة تنتهي بعد 7 أيام كما في الكوكي
  const scopeOf = (req) => (req.headers['x-scope'] === 'panel' ? 'panel' : req.headers['x-scope'] === 'app' ? 'app' : null);
  function currentUser(req) {
    const sc = scopeOf(req);
    const staffU = () => { const u = sessionUser(tokenOf(req, 'asid')); return isStaff(u) ? u : null; };
    const userU = () => { const u = sessionUser(tokenOf(req, 'sid')); return u && !isStaff(u) ? u : null; };
    if (sc === 'panel') return staffU();
    if (sc === 'app') return userU();
    return staffU() ?? userU(); // روابط الملفات والصور لا ترسل ترويسة
  }
  async function body(req, max = 64_000) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > max) throw new d.AppError('TOO_LARGE', 'الطلب كبير', 413); chunks.push(c); }
    const raw = Buffer.concat(chunks).toString('utf8'); // فك الترميز بعد التجميع: لا يُكسر حرف عربي بين قطعتين
    if (!raw) return {};
    let v;
    try { v = JSON.parse(raw); } catch { throw new d.AppError('INVALID', 'صيغة الطلب غير صحيحة'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new d.AppError('INVALID', 'صيغة الطلب غير صحيحة');
    return v;
  }
  // رفع صورة أو فيديو: الملف يُكتب على القرص مباشرة مع حد للحجم وفحص لبدايته
  async function uploadMedia(req, auctionId, user, now) {
    const slot = d.mediaSlot(db, user, auctionId, req.headers['content-type']);
    return receiveFile(req, slot, d.mediaMagicOk, (saved) => d.addMedia(db, user, auctionId, { kind: slot.kind, ...saved }, now));
  }
  // ملف إثبات الأصل: صورة أو فيديو أو PDF
  async function uploadProof(req, proofId, user, now) {
    const slot = proofSlot(db, user, proofId, req.headers['content-type']);
    return receiveFile(req, slot, proofMagicOk, (saved) => addProofFile(db, user, proofId, { kind: slot.kind, ...saved }, now));
  }
  async function receiveFile(req, slot, magicOk, save) {
    const tooBig = () => new d.AppError('TOO_LARGE', slot.kind === 'image' ? 'الصورة أكبر من 8 ميغابايت.' : slot.kind === 'pdf' ? 'الملف أكبر من 10 ميغابايت.' : 'الفيديو أكبر من 60 ميغابايت.', 413);
    if (+req.headers['content-length'] > slot.max) { req.resume(); throw tooBig(); }
    mkdirSync(uploads, { recursive: true });
    const file = randomUUID() + slot.ext, full = path.join(uploads, file), out = createWriteStream(full);
    let size = 0, head = Buffer.alloc(0), err = null;
    try {
      for await (const c of req) {
        if (err) continue;                                        // نكمل قراءة الطلب دون كتابة ليصل الرد للمتصفح
        size += c.length;
        if (head.length < 16) head = Buffer.concat([head, c]).subarray(0, 16);
        if (size > slot.max) err = tooBig();
        else if (!out.write(c)) await new Promise((r) => out.once('drain', r));
      }
      await new Promise((r) => out.end(r));
      if (!err && (size < 16 || !magicOk(slot.mime, head))) err = new d.AppError('INVALID', 'الملف لا يطابق نوعه. ارفع صورة أو فيديو أو PDF صحيحًا.');
      if (err) throw err;
      if (slot.kind === 'video') { // المدة تُقرأ من الملف نفسه
        const secs = videoSeconds(full, slot.mime);
        if (secs == null) throw new d.AppError('INVALID', 'تعذّرت قراءة مدة الفيديو. ارفعه بصيغة MP4.');
        if (secs > slot.max_s + 0.5) throw new d.AppError('TOO_LONG', `مدة الفيديو ${Math.ceil(secs)} ثانية، والحد ${slot.max_s} ثانية. قصّه ثم ارفعه.`);
      }
      let saved = { mime: slot.mime, size, file };
      if (slot.kind === 'video' && FFMPEG) { // النسخة المضغوطة تُعتمد إن نجح الضغط وكانت أصغر
        const small = randomUUID() + '.mp4', sfull = path.join(uploads, small);
        if (await compressVideo(full, sfull) && existsSync(sfull) && statSync(sfull).size < size && videoSeconds(sfull, 'video/mp4')) { unlinkSync(full); saved = { mime: 'video/mp4', size: statSync(sfull).size, file: small, original_size: size }; }
        else { try { unlinkSync(sfull); } catch {} }
      }
      const row = save(saved);
      return { ...row, original_size: saved.original_size ?? null };
    } catch (e) { out.destroy(); try { unlinkSync(full); } catch {} throw e; }
  }
  function serveMedia(req, res, name) {
    const row = /^[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm)$/.test(name) ? d.mediaByFile(db, name) : null, full = row && path.join(uploads, row.file);
    const who = row?.status === 'pending' ? currentUser(req) : null;
    if (row?.status === 'pending' && !(who && (who.id === row.seller_id || ['admin', 'ops', 'warehouse', 'accountant'].includes(who.role)))) { res.writeHead(404); return res.end('غير موجود'); }
    if (!row || !existsSync(full)) { res.writeHead(404); return res.end('غير موجود'); }
    const total = statSync(full).size, h = { 'Content-Type': row.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Accept-Ranges': 'bytes', 'Cache-Control': row.status === 'pending' ? 'private, no-store' : 'public, max-age=86400' };
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');            // الفيديو على الهاتف يُطلب مقاطع
    if (r && (r[1] || r[2])) {
      const start = r[1] ? +r[1] : Math.max(0, total - +r[2]), end = r[1] && r[2] ? Math.min(+r[2], total - 1) : total - 1;
      if (start > end || start >= total) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); return res.end(); }
      res.writeHead(206, { ...h, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': end - start + 1 });
      return createReadStream(full, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...h, 'Content-Length': total });
    createReadStream(full).pipe(res);
  }
  function serveProof(req, res, name) {
    const row = /^[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm|pdf)$/.test(name) ? proofByFile(db, name) : null, full = row && path.join(uploads, row.file);
    if (!row || !existsSync(full)) { res.writeHead(404); return res.end('غير موجود'); }
    const total = statSync(full).size, h = { 'Content-Type': row.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (r && (r[1] || r[2])) {
      const start = r[1] ? +r[1] : Math.max(0, total - +r[2]), end = r[1] && r[2] ? Math.min(+r[2], total - 1) : total - 1;
      if (start > end || start >= total) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); return res.end(); }
      res.writeHead(206, { ...h, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': end - start + 1 });
      return createReadStream(full, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...h, 'Content-Length': total });
    createReadStream(full).pipe(res);
  }
  function startSession(res, userId) {
    const token = randomBytes(24).toString('hex'), u = g('SELECT role FROM users WHERE id=?', userId);
    db.prepare('INSERT INTO sessions (token,user_id,created_at) VALUES (?,?,?)').run(token, userId, clock());
    res.setHeader('Set-Cookie', `${isStaff(u) ? 'asid' : 'sid'}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${DEMO ? '' : '; Secure'}`); // الوضع الحقيقي خلف HTTPS
  }
  const wallets = (uid) => q('SELECT currency, balance FROM wallets WHERE user_id=?', uid);
  const staffOnly = (user) => d.requireRole(user, 'staff');

  // المسارات: [الطريقة، النمط، المعالج]
  const routes = [
    ['GET', /^\/api\/me$/, ({ user }) => ({ user: user && { id: user.id, name: user.name, role: user.role, kind: user.kind, account_type: user.account_type, has_password: !!user.password_hash, notify_sms: !!user.notify_sms, governorate: user.governorate ?? null, village_id: user.village_id ?? null, branch_id: user.branch_id ?? null, branch: user.branch_id ? g('SELECT name FROM branches WHERE id=?', user.branch_id)?.name : null }, wallets: user ? wallets(user.id) : [] })],
    ['GET', /^\/api\/demo-users$/, ({ req }) => { if (!DEMO) return []; const sc = scopeOf(req); // لوحة التحكم تعرض الموظفين فقط، وتطبيق المستخدمين يعرض المستخدمين فقط
      return q("SELECT id,name,role,kind,account_type FROM users WHERE role<>'system' AND deleted_at IS NULL ORDER BY id").filter((u) => !sc || (sc === 'panel') === isStaff(u)); }],
    ['GET', /^\/api\/account\/delete-check$/, ({ user }) => ({ blockers: d.deletionBlockers(db, user, DEMO) })],
    ['POST', /^\/api\/account\/delete$/, ({ user, b, now }) => d.deleteAccount(db, user, b.confirm, now, DEMO)],
    ['POST', /^\/api\/login$/, ({ req, b, res }) => { // وضع تجريبي: دخول باختيار مستخدم، بلا كلمات مرور
      if (!DEMO) throw new d.AppError('FORBIDDEN', 'الدخول التجريبي مغلق', 403);
      const u = g("SELECT * FROM users WHERE id=? AND role<>'system' AND deleted_at IS NULL", b.user_id);
      if (!u) throw new d.AppError('NOT_FOUND', 'المستخدم غير موجود', 404);
      const sc = scopeOf(req); if (sc && (sc === 'panel') !== isStaff(u)) throw new d.AppError('WRONG_DOOR', sc === 'panel' ? 'لوحة التحكم للموظفين والإدارة فقط.' : 'حسابات الموظفين والإدارة تدخل من لوحة التحكم.', 403);
      startSession(res, u.id);
      return { ok: true };
    }],
    ['POST', /^\/api\/register$/, ({ b, res, now }) => { // في الوضع التجريبي بلا رمز تحقق؛ التشغيل الحقيقي يتطلب رمزًا يصل للجوال
      if (!DEMO) throw new d.AppError('FORBIDDEN', 'التسجيل يحتاج رمز تحقق يصل للجوال، وهو غير مفعّل بعد', 403);
      const u = d.registerUser(db, b, now, { demo: DEMO });
      startSession(res, u.id);
      return { id: u.id };
    }],
    ['POST', /^\/api\/login-phone$/, ({ b, res }) => { // وضع تجريبي فقط: الدخول برقم الجوال وحده غير آمن
      if (!DEMO) throw new d.AppError('FORBIDDEN', 'الدخول برقم الجوال وحده مغلق في الوضع الحقيقي', 403);
      startSession(res, d.findUserByPhone(db, b.phone).id); return { ok: true };
    }],
    // دخول المستخدمين وتسجيلهم: رمز يصل عبر واتساب أو رسالة نصية. في الوضع التجريبي لا إرسال، ويُعاد الرمز ليُعرض على الشاشة
    ['GET', /^\/api\/auth\/channel$/, () => (DEMO ? { first: 'demo', sms_button: false } : codes.info)],
    ['POST', /^\/api\/auth\/code$/, async ({ b, now }) => {
      const r = d.requestUserCode(db, b.phone, now);
      if (DEMO) return { sent: true, channel: r.kind === 'email' ? 'demo-email' : 'demo', demo_code: r.code };
      if (r.kind === 'email') return { sent: true, channel: await mailer.send(r.phone, r.code) };
      const channel = await codes.send(r.phone, r.code, { via: b.via });
      return { sent: true, channel, sms_button: channel === 'whatsapp' && codes.info.sms_button };
    }],
    ['POST', /^\/api\/auth\/verify$/, ({ b, res, now }) => {
      const signup = b.name || b.account_type ? { name: b.name, account_type: b.account_type, email: b.email || undefined } : null;
      if (signup && b.password != null) PW.checkStrength(b.password); // قبل إنشاء الحساب، حتى لا يُنشأ بكلمة مرور مرفوضة
      const r = d.verifyUserCode(db, b.phone, b.code, signup, now, { demo: DEMO });
      if (r.needs_signup) return { needs_signup: true };
      if (signup && b.password != null && !r.user.password_hash) PW.setHash(db, r.user.id, b.password);
      startSession(res, r.user.id);
      return { ok: true, created: !!signup };
    }],
    // الدخول برقم الواتساب وكلمة المرور، ونسيت كلمة المرور، وتغييرها من الحساب
    ['POST', /^\/api\/auth\/password$/, ({ b, res, now }) => { const u = PW.loginPassword(db, b.phone, b.password, now); startSession(res, u.id); return { ok: true }; }],
    ['POST', /^\/api\/auth\/reset$/, ({ b, res, now }) => { const u = PW.resetPassword(db, b.phone, b.code, b.password, now); startSession(res, u.id); return { ok: true }; }],
    ['POST', /^\/api\/me\/password$/, ({ user, b, now }) => PW.changePassword(db, user, b.current, b.password, now)],
    // دخول الموظفين برقم الجوال ورمز. في الوضع التجريبي لا رسائل نصية، فيُعاد الرمز في الرد ليُعرض على الشاشة
    ['POST', /^\/api\/staff\/code$/, async ({ b, now }) => {
      const r = d.requestStaffCode(db, b.phone, now);
      // مؤقتًا حتى يُربط مزوّد الرسائل: في الوضع الحقيقي يُكتب الرمز في سجل الخادم فقط (يراه من يدخل الخادم)، ولا يُعاد في الرد
      if (!DEMO && r.code) await codes.send(b.phone, r.code).catch((e) => console.error('[رمز دخول موظف] لم يُرسل:', e.message));
      return { sent: true, demo_code: DEMO && r.code ? r.code : undefined }; }],
    ['POST', /^\/api\/staff\/login$/, ({ b, res, now }) => { const u = d.verifyStaffCode(db, b.phone, b.code, now); startSession(res, u.id); return { ok: true, role: u.role }; }],
    ['GET', /^\/api\/branches$/, ({ user }) => ({ governorates: d.GOVERNORATES, branches: d.listBranches(db, user) })],
    ['POST', /^\/api\/branches$/, ({ user, b, now }) => ({ id: d.createBranch(db, user, b, now) })],
    ['POST', /^\/api\/admin\/staff$/, ({ user, b, now }) => ({ id: d.createStaff(db, user, b, now) })],
    ['POST', /^\/api\/admin\/users\/(\d+)\/branch$/, ({ user, m, b, now }) => d.setUserBranch(db, user, +m[1], b.branch_id, now)],
    ['POST', /^\/api\/feed\/centers\/(\d+)\/hours$/, ({ user, m, b, now }) => d.setCenterHours(db, user, +m[1], b, now)],
    ['POST', /^\/api\/feed\/centers\/(\d+)\/branch$/, ({ user, m, b, now }) => d.setCenterBranch(db, user, +m[1], b.branch_id, now)],
    ['POST', /^\/api\/logout$/, ({ req, res }) => { // يخرج من الباب الذي طُلب منه فقط
      const sc = scopeOf(req), names = sc === 'panel' ? ['asid'] : sc === 'app' ? ['sid'] : ['sid', 'asid'];
      for (const n of names) { const t = tokenOf(req, n); if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t); }
      res.setHeader('Set-Cookie', names.map((n) => `${n}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`));
      return { ok: true };
    }],

    // فلتر الحالة (ومنه «بانتظار الاعتماد») للموظفين فقط؛ غيرهم يرى المنشور
    ['GET', /^\/api\/auctions$/, ({ user, url }) => d.listAuctions(db, user, { status: isStaff(user) ? url.searchParams.get('status') || undefined : undefined })],
    ['GET', /^\/api\/urgent$/, ({ user }) => ({ items: d.urgentNearMe(db, user), located: !!(user.governorate || user.village_id) })],
    ['GET', /^\/api\/auctions\/(\d+)$/, ({ user, m, now }) => {
      const a = d.viewAuction(db, +m[1], user);
      // غير المعتمد أو الملغى يراه البائع والموظفون فقط
      if (['pending', 'cancelled'].includes(a.status) && !isStaff(user) && user?.id !== a.seller_id && !d.isAssessorOf(db, user, a)) throw new d.AppError('NOT_FOUND', 'العرض غير موجود', 404);
      if (a.urgent) d.markUrgentOpened(db, user, a.id, now); return { ...a, live_embed: EX.embedOf(a.live_url) }; }],
    ['POST', /^\/api\/auctions$/, ({ user, b, now }) => { // كل بيع يُسلَّم من مركز تجميع
      if (user && !Number.isInteger(b.center_id)) throw new d.AppError('INVALID', 'اختر مركز التجميع الذي يُسلَّم منه.', 400);
      return { id: d.createAuction(db, user, b, now) };
    }],
    ['GET', /^\/api\/auctions\/(\d+)\/nearby$/, ({ user, m }) => d.nearbyBuyers(db, user, +m[1])],
    ['GET', /^\/api\/me\/listings$/, ({ user }) => d.myListings(db, user)],
    ['GET', /^\/api\/me\/summary$/, ({ user }) => d.meSummary(db, user)],
    ['POST', /^\/api\/me\/profile$/, ({ user, b, now }) => d.updateProfile(db, user, b, now)],
    ['POST', /^\/api\/me\/location$/, ({ user, b, now }) => d.setMyLocation(db, user, b, now)],
    ['POST', /^\/api\/auctions\/(\d+)\/approve$/, ({ user, m, now }) => d.approveAuction(db, user, +m[1], now)],
    ['POST', /^\/api\/auctions\/(\d+)\/bid$/, ({ user, m, b, now }) => d.placeBid(db, user, +m[1], b.amount, b.idem, now)],
    ['POST', /^\/api\/auctions\/(\d+)\/buy$/, ({ user, m, b, now }) => d.buyFixed(db, user, +m[1], b.quantity_milli, b.idem, now)],
    ['POST', /^\/api\/auctions\/(\d+)\/relist$/, ({ user, m, b, now }) => ({ id: d.relistAuction(db, user, +m[1], b, now) })],

    ['GET', /^\/api\/opportunities$/, ({ user, now }) => d.listOpportunities(db, now, { includeDrafts: !!user && ['admin', 'ops', 'accountant'].includes(user.role) }).map((o) => ({ ...withValue(db, o, now), ...listExtras(db, o), salam: !!SL.salamInfo(db, o.id), watching: isWatching(db, user, o.id) }))],
    ['GET', /^\/api\/opportunities\/(\d+)$/, ({ user, m, now }) => {
      const o = d.viewOpportunity(db, +m[1], now);
      if (o.status === 'draft' && !(user && ['admin', 'ops', 'accountant'].includes(user.role))) throw new d.AppError('NOT_FOUND', 'الفرصة غير موجودة', 404);
      return { ...withValue(db, o, now), ...pageExtras(db, o), fatten: FAT.fattening(db, o.id, now), salam: SL.salamInfo(db, o.id), watching: isWatching(db, user, o.id), contract: CT.mine(db, user, o.id), my_shares: user ? db.prepare("SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed'").get(o.id, user.id).n : 0 };
    }],
    ['POST', /^\/api\/opportunities$/, ({ user, b, now }) => ({ id: d.createOpportunity(db, user, b, now) })],
    ['POST', /^\/api\/opportunities\/(\d+)\/publish$/, ({ user, m, now }) => d.publishOpportunity(db, user, +m[1], now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/cancel$/, ({ user, m, now }) => { d.requireRole(user, 'manage'); return d.cancelOpportunity(db, user, +m[1], now); }],
    ['POST', /^\/api\/opportunities\/(\d+)\/reserve$/, ({ user, m, b, now }) => { CT.requireSigned(db, user, +m[1]); return d.reserveShares(db, user, +m[1], b.shares, b.idem, now); }],
    // سوق الحصص بين المشاركين
    ['GET', /^\/api\/opportunities\/(\d+)\/listings$/, ({ user, m }) => ({ listings: d.shareListings(db, user, +m[1]), fee_bps: d.shareTradeFee(db), tradable: d.TRADABLE.includes(db.prepare('SELECT status FROM opportunities WHERE id=?').get(+m[1])?.status), owned: user ? db.prepare("SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed'").get(+m[1], user.id).n : 0 })],
    ['POST', /^\/api\/opportunities\/(\d+)\/listings$/, ({ user, m, b, now }) => d.listShares(db, user, +m[1], b, now)],
    ['POST', /^\/api\/share-listings\/(\d+)\/buy$/, ({ user, m, b, now }) => { const l = g('SELECT opportunity_id FROM share_listings WHERE id=?', +m[1]); if (l) CT.requireSigned(db, user, l.opportunity_id); return d.buyListing(db, user, +m[1], b.shares, b.idem, now); }],
    // عقد المشاركة والتوقيع الإلكتروني وخدمة الكاتب بالعدل
    ['GET', /^\/api\/opportunities\/(\d+)\/contract$/, ({ user, m }) => ({ ...CT.contractPage(db, user, +m[1]), my_shares: (user ? db.prepare("SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed'").get(+m[1], user.id).n : 0) })],
    ['POST', /^\/api\/opportunities\/(\d+)\/contract\/code$/, async ({ user, m, now }) => { const r = CT.requestCode(db, user, +m[1], now);
      if (DEMO) return { sent: true, masked: r.masked, demo_code: r.code };
      if (r.email) await mailer.send(r.email, r.code); else await codes.send(r.phone, r.code); return { sent: true, masked: r.masked }; }],
    ['POST', /^\/api\/opportunities\/(\d+)\/contract\/sign$/, ({ req, user, m, b, now }) => CT.sign(db, user, +m[1], b.code, { ip: req.socket.remoteAddress, ua: req.headers['user-agent'] }, now)],
    ['POST', /^\/api\/contracts\/(\d+)\/notary$/, ({ user, m, b, now }) => CT.requestNotary(db, user, +m[1], b, now)],
    ['GET', /^\/api\/notary$/, ({ user }) => CT.listNotary(db, user)],
    ['POST', /^\/api\/notary\/(\d+)$/, ({ user, m, b, now }) => CT.updateNotary(db, user, +m[1], b, now)],
    ['POST', /^\/api\/share-listings\/(\d+)\/cancel$/, ({ user, m, now }) => d.cancelListing(db, user, +m[1], now)],
    // الاستثمار الشهري
    ['GET', /^\/api\/invest-plans$/, ({ user }) => d.listPlans(db, user)],
    ['POST', /^\/api\/invest-plans$/, ({ user, b, now }) => d.createPlan(db, user, b, now)],
    ['POST', /^\/api\/invest-plans\/(\d+)\/(active|paused|deleted)$/, ({ user, m, now }) => d.setPlanStatus(db, user, +m[1], m[2], now)],
    ['GET', /^\/api\/reservations\/(\d+)\/review$/, ({ user, m, now }) => reviewReservation(db, user, +m[1], now)],
    ['GET', /^\/api\/share-receipts\/(\d+)$/, ({ user, m }) => getShareReceipt(db, user, +m[1])],
    ['GET', /^\/api\/statement$/, ({ user, url, now }) => shareStatement(db, user, url.searchParams.get('month'), now)],
    ['POST', /^\/api\/reservations\/(\d+)\/confirm$/, ({ user, m, now }) => { const r = d.confirmReservation(db, user, +m[1], now); return { ...r, receipt_id: db.prepare("SELECT id FROM share_receipts WHERE kind='join' AND ref_id=? AND user_id=?").get(+m[1], user.id)?.id ?? null }; }],
    ['POST', /^\/api\/opportunities\/(\d+)\/purchase$/, ({ user, m, b, now }) => d.purchaseAsset(db, user, +m[1], b, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/hold$/, ({ user, m, b, now }) => d.startHolding(db, user, +m[1], b.note, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/list$/, ({ user, m, b, now }) => ({ id: d.listOpportunityForSale(db, user, +m[1], b, now) })],
    ['POST', /^\/api\/opportunities\/(\d+)\/expenses$/, ({ user, m, b, now }) => d.addExpense(db, user, +m[1], b.label, b.amount, b.idem, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/distribute$/, ({ user, m, now }) => d.distribute(db, user, +m[1], now)],
    // الحصص مثل الأسهم: المحفظة بقيمتها اليوم، والمتابعة، وربط الفرصة بصنف من النشرة
    ['GET', /^\/api\/portfolio\/summary$/, ({ user, now }) => { if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول أولًا', 401); return portfolioSummary(db, user.id, now); }],
    ['POST', /^\/api\/opportunities\/(\d+)\/watch$/, ({ user, m, now }) => toggleWatch(db, user, +m[1], now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/price-link$/, ({ user, m, b, now }) => d.linkOpportunityPrice(db, user, +m[1], b, now)],
    ['GET', /^\/api\/portfolio$/, ({ user, now }) => { if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول أولًا', 401); return d.portfolio(db, user.id, now); }],

    // النقل: التعرفة علنية ليراها البائع والمشتري قبل القرار، والتعديل للمدير والمحاسب
    // طلبات الشراء والإشعارات
    ['GET', /^\/api\/requests$/, ({ user, url }) => d.listRequests(db, user, { mine: url.searchParams.get('mine') === '1' })],
    ['POST', /^\/api\/requests$/, ({ user, b, now }) => d.createRequest(db, user, b, now)],
    ['GET', /^\/api\/requests\/(\d+)$/, ({ user, m }) => d.getRequest(db, user, +m[1])],
    ['POST', /^\/api\/requests\/(\d+)\/cancel$/, ({ user, m, now }) => d.cancelRequest(db, user, +m[1], now)],
    ['POST', /^\/api\/requests\/(\d+)\/offer$/, ({ user, m, b, now }) => d.offerOnRequest(db, user, +m[1], b, now)],
    ['POST', /^\/api\/requests\/(\d+)\/withdraw$/, ({ user, m, now }) => d.withdrawOffer(db, user, +m[1], now)],
    ['POST', /^\/api\/requests\/(\d+)\/accept$/, ({ user, m, b, now }) => d.acceptOffer(db, user, +m[1], b.offer_id, now)],
    ['POST', /^\/api\/requests\/(\d+)\/stop-repeat$/, ({ user, m, now }) => d.stopRepeat(db, user, +m[1], now)],
    ['POST', /^\/api\/notifications\/sms$/, ({ user, b, now }) => d.setNotifySms(db, user, !!b.on, now)],
    ['GET', /^\/api\/admin\/outbox$/, ({ user }) => d.outboxStats(db, user)],
    ['GET', /^\/api\/notifications$/, ({ user }) => d.listNotifications(db, user)],
    ['POST', /^\/api\/notifications\/read$/, ({ user, now }) => d.readNotifications(db, user, now)],
    ['GET', /^\/api\/transport$/, ({ user }) => ({ ...d.transportSettings(db), modes: d.TRANSPORT_MODES, villages: d.listVillages(db, !!user && ['admin', 'accountant'].includes(user.role)), routes: d.listRoutes(db, !!user && ['admin', 'accountant'].includes(user.role)), governorates: d.GOVERNORATES,
      centers: q('SELECT c.id, c.name, b.governorate FROM feed_centers c LEFT JOIN branches b ON b.id=c.branch_id WHERE c.owner_id IS NULL AND c.active=1 ORDER BY c.id') })],
    ['POST', /^\/api\/transport\/routes$/, ({ user, b, now }) => ({ id: d.saveRoute(db, user, b, now) })],
    ['POST', /^\/api\/transport\/settings$/, ({ user, b, now }) => d.setTransportSettings(db, user, b, now)],
    ['POST', /^\/api\/transport\/villages$/, ({ user, b, now }) => ({ id: d.saveVillage(db, user, b, now) })],
    ['POST', /^\/api\/orders\/(\d+)\/delivery$/, ({ user, m, b, now }) => d.setOrderDelivery(db, user, +m[1], b.village_id, now, b.center_id)],
    ['POST', /^\/api\/orders\/(\d+)\/arrived$/, ({ user, m, now }) => d.recordArrival(db, user, +m[1], now)],
    ['GET', /^\/api\/orders$/, ({ user, now }) => {
      if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول أولًا', 401);
      const staff = ['admin', 'ops', 'warehouse', 'accountant'].includes(user.role);
      return q(`SELECT o.*, a.title, a.category, a.center_id, (SELECT name FROM transport_villages WHERE id=o.dest_village_id) dest_village, (SELECT name FROM feed_centers WHERE id=o.dest_center_id) dest_center, a.quantity_milli lot_milli, a.price_basis, a.unit, a.start_price unit_price, b.name buyer_name, (SELECT stars FROM ratings WHERE order_id=o.id) my_stars, s.name seller_name FROM orders o JOIN auctions a ON a.id=o.auction_id
        JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id ${staff ? '' : 'WHERE o.buyer_id=?1 OR o.seller_id=?1'} ORDER BY o.id DESC`, ...(staff ? [] : [user.id]))
        // رسم الإيواء المستحق حتى الآن، ليراه المشتري قبل أن يأتي
        .map((o) => (o.status === 'delivered' || o.arrived_at == null ? o : { ...o, boarding_due: d.boardingFor(db, o, { category: o.category, price_basis: o.price_basis, quantity_milli: o.lot_milli }, now) }))
        // رمز الاستلام يراه المشتري وحده، ولا يراه البائع ولا الموظف
        .map((o) => ({ ...o, handover_code: o.buyer_id === user.id && o.status === 'paid' ? o.handover_code : undefined, qty_all: o.quantity_milli ?? o.lot_milli,
          listing_vet: o.category === 'livestock' ? db.prepare("SELECT cert_no, issuer, issued_date FROM auction_docs WHERE auction_id=? AND kind='vet' ORDER BY issued_date DESC LIMIT 1").get(o.auction_id) ?? null : null,
          handovers: d.handoversOf(db, o.id).map((h) => ({ ...h, files: d.orderFiles(db, 'handover', h.id) })),
          disputes: d.disputesOf(db, o.id).map((x) => ({ ...x, files: d.orderFiles(db, 'dispute', x.id) })) }));
    }],
    ['POST', /^\/api\/orders\/(\d+)\/weight$/, ({ user, m, b, now }) => d.recordOrderWeight(db, user, +m[1], b.weight_milli, now)],
    // الأسواق القادمة: التسجيل قبل الافتتاح، وقائمة المسجلين للإدارة
    ['POST', /^\/api\/waitlist$/, ({ user, b, now }) => joinWaitlist(db, user, b, now)],
    ['GET', /^\/api\/waitlist$/, ({ user }) => waitlist(db, user)],
    // مساعد خدمة العملاء (Claude): يجيب ويدلّ، ويحوّل للموظفين
    ['GET', /^\/api\/assistant$/, () => ({ enabled: !!assistant.key, voice: tts.enabled ? { provider: tts.provider } : null })],
    ['POST', /^\/api\/assistant$/, ({ req, user, b, now }) => assistantReply(db, { user, conv: b.conv, text: b.text, ip: clientIp(req), now, demo: DEMO, cfg: assistant, fetchImpl: aiFetch })],
    ['POST', /^\/api\/assistant\/human$/, ({ user, b, now }) => requestHuman(db, { user, conv: b.conv, contact: b.contact, now })],
    ['GET', /^\/api\/support$/, ({ user }) => supportTickets(db, user)],
    ['POST', /^\/api\/support\/(\d+)\/done$/, ({ user, m, now }) => closeTicket(db, user, +m[1], now)],
    ['GET', /^\/api\/ticker$/, () => d.marketTicker(db)], // شريط البورصة: عام للزوار
    ['GET', /^\/api\/market\/commission$/, ({ user }) => { // النسبة المخفية لا تُرسل لغير الموظفين
      const visible = d.marketCommissionVisible(db), staff = !!user && ['admin', 'ops', 'warehouse', 'accountant'].includes(user.role);
      return { visible, bps: visible || staff ? d.marketCommission(db) : null };
    }],
    ['GET', /^\/api\/fx$/, ({ user }) => { // السعر المخفي لا يُرسل لغير الموظفين
      const f = d.fxRate(db); return f.visible || ['admin', 'ops', 'warehouse', 'accountant'].includes(user?.role) ? f : { rate: null, at: null, visible: false };
    }],
    ['POST', /^\/api\/fx$/, ({ user, b, now }) => d.setFxRate(db, user, b.rate, now, b.visible)],
    ['GET', /^\/api\/admin\/fx$/, ({ user }) => d.fxHistory(db, user)],
    // نشرة الأسعار: يقرؤها الجميع ولو زوارًا، ويعدّلها موظف الإدارة
    ['GET', /^\/api\/bulletin$/, () => d.bulletin(db)],
    ['GET', /^\/api\/bulletin\/items\/(\d+)\/history$/, ({ m }) => d.bulletinHistory(db, +m[1])],
    ['GET', /^\/api\/admin\/bulletin$/, ({ user }) => { d.requireRole(user, 'manage'); return d.bulletin(db, { all: true }); }],
    ['POST', /^\/api\/admin\/bulletin\/markets$/, ({ user, b, now }) => d.addBulletinMarket(db, user, b.name, now, b.governorate)],
    ['POST', /^\/api\/admin\/bulletin\/markets\/(\d+)$/, ({ user, m, b, now }) => d.editBulletinMarket(db, user, +m[1], b, now)],
    ['POST', /^\/api\/admin\/bulletin\/items$/, ({ user, b, now }) => d.addBulletinItem(db, user, b, now)],
    ['POST', /^\/api\/admin\/bulletin\/items\/(\d+)$/, ({ user, m, b, now }) => d.editBulletinItem(db, user, +m[1], b, now)],
    ['POST', /^\/api\/admin\/bulletin\/items\/(\d+)\/delete$/, ({ user, m, now }) => d.deleteBulletinItem(db, user, +m[1], now)],
    ['POST', /^\/api\/admin\/bulletin\/prices$/, ({ user, b, now }) => d.setBulletinPrices(db, user, b.prices, now)],
    ['POST', /^\/api\/market\/commission$/, ({ user, b, now }) => d.setMarketCommission(db, user, b.bps, now, b.visible)],
    ['GET', /^\/api\/fees$/, ({ user }) => d.publicFees(db, isStaff(user))],
    ['GET', /^\/api\/admin\/fees$/, ({ user }) => { if (!isStaff(user)) throw new d.AppError('FORBIDDEN', 'للموظفين فقط', 403); return d.feeSchedule(db); }],
    ['POST', /^\/api\/admin\/fees$/, ({ user, b, now }) => d.setFeeSchedule(db, user, b, now)],
    ['POST', /^\/api\/auctions\/(\d+)\/feature$/, ({ user, m, now }) => d.featureAuction(db, user, +m[1], now)],
    ['POST', /^\/api\/auctions\/(\d+)\/flags$/, ({ user, m, b, now }) => d.setAuctionFlags(db, user, +m[1], { stud: b.stud, yard: b.yard, featured: b.featured }, now)],
    ['GET', /^\/api\/xfiles\/([a-z_]+)\/(\d+)$/, ({ user, m }) => listXFiles(db, user, m[1], +m[2])],
    ['POST', /^\/api\/xfiles\/(\d+)\/delete$/, ({ user, m, now }) => { const r = removeXFile(db, user, +m[1], now); try { unlinkSync(path.join(uploads, r.file)); } catch {} return { ok: true }; }],
    // ١) الأضاحي والعقيقة والنذور
    ['GET', /^\/api\/sacrifice$/, ({ user, now }) => ({ programs: SAC.listPrograms(db, user, now), orders: user ? SAC.listOrders(db, user) : [], kinds: SAC.KINDS, dist: SAC.DIST, governorates: d.GOVERNORATES })],
    ['POST', /^\/api\/sacrifice\/programs$/, ({ user, b, now }) => SAC.saveProgram(db, user, null, b, now)],
    ['POST', /^\/api\/sacrifice\/programs\/(\d+)$/, ({ user, m, b, now }) => SAC.saveProgram(db, user, +m[1], b, now)],
    ['POST', /^\/api\/sacrifice\/programs\/(\d+)\/delete$/, ({ user, m, now }) => SAC.deleteProgram(db, user, +m[1], now)],
    ['POST', /^\/api\/sacrifice\/options$/, ({ user, b, now }) => SAC.saveOption(db, user, null, b, now)],
    ['POST', /^\/api\/sacrifice\/options\/(\d+)$/, ({ user, m, b, now }) => SAC.saveOption(db, user, +m[1], b, now)],
    ['POST', /^\/api\/sacrifice\/options\/(\d+)\/delete$/, ({ user, m, now }) => SAC.deleteOption(db, user, +m[1], now)],
    ['POST', /^\/api\/sacrifice\/book$/, ({ user, b, now }) => SAC.book(db, user, b, now)],
    ['GET', /^\/api\/sacrifice\/orders\/(\d+)$/, ({ user, m }) => SAC.getOrder(db, user, +m[1])],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/pay$/, ({ user, m, b, now }) => SAC.pay(db, user, +m[1], b, now)],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/cancel$/, ({ user, m, b, now }) => SAC.cancel(db, user, +m[1], b, now)],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/tag$/, ({ user, m, b, now }) => SAC.setTag(db, user, +m[1], b.tag, now)],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/update$/, ({ user, m, b, now }) => SAC.addUpdate(db, user, +m[1], b, now)],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/slaughtered$/, ({ user, m, now }) => SAC.markSlaughtered(db, user, +m[1], now)],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/distributed$/, ({ user, m, b, now }) => SAC.markDistributed(db, user, +m[1], b.note, now)],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/edit$/, ({ user, m, b, now }) => SAC.editOrder(db, user, +m[1], b, now)],
    ['POST', /^\/api\/sacrifice\/orders\/(\d+)\/delete$/, ({ user, m, now }) => SAC.deleteOrder(db, user, +m[1], now)],
    // ٢) إيصالات المستودع، و٩) المختبر، و١٠) الميزان
    ['GET', /^\/api\/warehouse$/, ({ user, now }) => ({ market: WR.market(db, user, now), mine: user ? WR.listReceipts(db, user, now) : [], docs: user ? WR.myDocs(db, user) : { labs: [], tickets: [] },
      settings: WR.getSettings(db), commodities: WR.COMMODITIES, pledges: user && ['admin', 'accountant'].includes(user.role) ? WR.pledges(db, user) : [] })],
    ['POST', /^\/api\/warehouse\/settings$/, ({ user, b, now }) => WR.setSettings(db, user, b, now)],
    ['POST', /^\/api\/warehouse\/receipts$/, ({ user, b, now }) => WR.issueReceipt(db, user, b, now)],
    ['GET', /^\/api\/warehouse\/receipts\/(\d+)$/, ({ user, m, now }) => WR.getReceipt(db, user, +m[1], now)],
    ['POST', /^\/api\/warehouse\/receipts\/(\d+)\/list$/, ({ user, m, b, now }) => WR.listForSale(db, user, +m[1], b, now)],
    ['POST', /^\/api\/warehouse\/receipts\/(\d+)\/unlist$/, ({ user, m, now }) => WR.unlist(db, user, +m[1], now)],
    ['POST', /^\/api\/warehouse\/receipts\/(\d+)\/buy$/, ({ user, m, now }) => WR.buy(db, user, +m[1], now)],
    ['POST', /^\/api\/warehouse\/receipts\/(\d+)\/withdraw$/, ({ user, m, b, now }) => WR.withdraw(db, user, +m[1], b.currency, now)],
    ['POST', /^\/api\/warehouse\/receipts\/(\d+)\/pledge$/, ({ user, m, b, now }) => WR.requestPledge(db, user, +m[1], b, now)],
    ['POST', /^\/api\/warehouse\/receipts\/(\d+)\/edit$/, ({ user, m, b, now }) => WR.editReceipt(db, user, +m[1], b, now)],
    ['POST', /^\/api\/warehouse\/receipts\/(\d+)\/cancel$/, ({ user, m, b, now }) => WR.cancelReceipt(db, user, +m[1], b.reason, now)],
    ['POST', /^\/api\/warehouse\/pledges\/(\d+)\/decide$/, ({ user, m, b, now }) => WR.decidePledge(db, user, +m[1], b, now)],
    ['POST', /^\/api\/warehouse\/pledges\/(\d+)\/repay$/, ({ user, m, now }) => WR.repayPledge(db, user, +m[1], now)],
    ['POST', /^\/api\/warehouse\/lab$/, ({ user, b, now }) => WR.addLabTest(db, user, b, now)],
    ['POST', /^\/api\/warehouse\/scale$/, ({ user, b, now }) => WR.addScaleTicket(db, user, b, now)],
    ['POST', /^\/api\/warehouse\/(lab|scale)\/(\d+)\/void$/, ({ user, m, now }) => WR.voidDoc(db, user, m[1], +m[2], now)],
    ['GET', /^\/api\/verify-doc\/([A-Za-z0-9-]+)$/, ({ m, now }) => WR.verify(db, m[1], now)],
    // ٣) دفتر المربّي
    ['GET', /^\/api\/herd$/, ({ user, url, now }) => HB.herd(db, user, url.searchParams.get('user') ? +url.searchParams.get('user') : null, now)],
    ['GET', /^\/api\/herd\/stats$/, ({ user }) => HB.herdStats(db, user)],
    ['POST', /^\/api\/herd\/animals$/, ({ user, b, now }) => HB.addAnimal(db, user, b, now)],
    ['POST', /^\/api\/herd\/animals\/(\d+)$/, ({ user, m, b, now }) => HB.editAnimal(db, user, +m[1], b, now)],
    ['POST', /^\/api\/herd\/animals\/(\d+)\/delete$/, ({ user, m, now }) => HB.deleteAnimal(db, user, +m[1], now)],
    ['POST', /^\/api\/herd\/events$/, ({ user, b, now }) => HB.addEvent(db, user, b, now)],
    ['POST', /^\/api\/herd\/events\/(\d+)\/delete$/, ({ user, m, now }) => HB.deleteEvent(db, user, +m[1], now)],
    // ٤) المعدات، ٥) العمالة، ٦) البيطري
    ['GET', /^\/api\/services$/, ({ user, url }) => ({ listings: SV.listListings(db, user, { kind: url.searchParams.get('kind') || undefined, governorate: url.searchParams.get('gov') || undefined }),
      bookings: user ? SV.myBookings(db, user) : [], requests: SV.listRequests(db, user, url.searchParams.get('kind') || undefined), kinds: SV.KINDS, subtypes: SV.SUBTYPES, units: SV.UNITS, governorates: d.GOVERNORATES, fees: Object.fromEntries(Object.keys(SV.KINDS).map((k) => [k, SV.feeBps(db, k)])) })],
    ['POST', /^\/api\/services\/fees$/, ({ user, b, now }) => SV.setFees(db, user, b, now)],
    ['POST', /^\/api\/services\/listings$/, ({ user, b, now }) => SV.saveListing(db, user, null, b, now)],
    ['POST', /^\/api\/services\/listings\/(\d+)$/, ({ user, m, b, now }) => SV.saveListing(db, user, +m[1], b, now)],
    ['POST', /^\/api\/services\/listings\/(\d+)\/approve$/, ({ user, m, b, now }) => SV.approveListing(db, user, +m[1], !!b.ok, now)],
    ['POST', /^\/api\/services\/listings\/(\d+)\/delete$/, ({ user, m, now }) => SV.deleteListing(db, user, +m[1], now)],
    ['POST', /^\/api\/services\/requests$/, ({ user, b, now }) => SV.postRequest(db, user, b, now)],
    ['POST', /^\/api\/services\/requests\/(\d+)\/offer$/, ({ user, m, b, now }) => SV.makeOffer(db, user, +m[1], b, now)],
    ['POST', /^\/api\/services\/requests\/(\d+)\/cancel$/, ({ user, m, now }) => SV.cancelRequest(db, user, +m[1], now)],
    ['POST', /^\/api\/services\/requests\/(\d+)\/delete$/, ({ user, m, now }) => SV.deleteRequest(db, user, +m[1], now)],
    ['POST', /^\/api\/services\/offers\/(\d+)\/accept$/, ({ user, m, now }) => SV.acceptOffer(db, user, +m[1], now)],
    ['POST', /^\/api\/services\/offers\/(\d+)\/withdraw$/, ({ user, m, now }) => SV.withdrawOffer(db, user, +m[1], now)],
    ['POST', /^\/api\/services\/book$/, ({ user, b, now }) => SV.requestBooking(db, user, b, now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/(accept|reject)$/, ({ user, m, now }) => SV.respond(db, user, +m[1], m[2] === 'accept', now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/pay$/, ({ user, m, now }) => SV.payBooking(db, user, +m[1], now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/done$/, ({ user, m, now }) => SV.markDone(db, user, +m[1], now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/confirm$/, ({ user, m, b, now }) => SV.confirm(db, user, +m[1], b, now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/rate$/, ({ user, m, b, now }) => SV.rate(db, user, +m[1], b, now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/cancel$/, ({ user, m, b, now }) => SV.cancelBooking(db, user, +m[1], b.reason, now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/dispute$/, ({ user, m, b, now }) => SV.dispute(db, user, +m[1], b.reason, now)],
    ['POST', /^\/api\/services\/bookings\/(\d+)\/resolve$/, ({ user, m, b, now }) => SV.resolve(db, user, +m[1], +b.refund, b.note, now)],
    // ٦) حملات التلقيح، ٨) الشراء الجماعي
    ['GET', /^\/api\/group$/, ({ user, url }) => ({ deals: GD.list(db, user, { governorate: url.searchParams.get('gov') || undefined }), kinds: GD.KINDS, governorates: d.GOVERNORATES, can_organize: GD.canOrganizeAny(db, user), staff: !!user && ['admin', 'ops'].includes(user.role) })],
    ['POST', /^\/api\/group$/, ({ user, b, now }) => GD.saveDeal(db, user, null, b, now)],
    ['POST', /^\/api\/group\/(\d+)$/, ({ user, m, b, now }) => GD.saveDeal(db, user, +m[1], b, now)],
    ['POST', /^\/api\/group\/(\d+)\/join$/, ({ user, m, b, now }) => GD.join(db, user, +m[1], +b.units, now)],
    ['POST', /^\/api\/group\/joins\/(\d+)\/leave$/, ({ user, m, now }) => GD.leave(db, user, +m[1], now)],
    ['POST', /^\/api\/group\/(\d+)\/deliver$/, ({ user, m, b, now }) => GD.deliver(db, user, +m[1], b.note, now)],
    ['POST', /^\/api\/group\/(\d+)\/cancel$/, ({ user, m, b, now }) => GD.cancelDeal(db, user, +m[1], b.reason, now)],
    ['POST', /^\/api\/group\/(\d+)\/delete$/, ({ user, m, now }) => GD.deleteDeal(db, user, +m[1], now)],
    // ٧) المنتجات الجانبية: عروض السوق من صنف byproduct
    ['GET', /^\/api\/byproducts$/, ({ user }) => d.listAuctions(db, user).filter((a) => a.category === 'byproduct')],
    // ١١) المزاد المباشر من سوق الغنم
    ['GET', /^\/api\/live$/, ({ user }) => EX.liveAuctions(db, user)],
    ['GET', /^\/api\/live\/settings$/, ({ user }) => ({ ...LP.settings(db, user), ffmpeg: !!FFMPEG })],
    ['POST', /^\/api\/live\/settings$/, ({ user, b, now }) => LP.saveSettings(db, user, b, now)],
    ['GET', /^\/api\/live\/(\d+)\/status$/, ({ m }) => live.status(+m[1])],
    ['POST', /^\/api\/live\/(\d+)\/start$/, ({ user, m, b }) => live.start(user, +m[1], b.title)],
    ['GET', /^\/api\/live\/general$/, ({ user }) => { const g = LP.general(db); let lot = null; try { lot = g.lot ? d.viewAuction(db, g.lot, user) : null; } catch {} return { ...g, lot: lot && lot.status === 'open' ? lot : null, embed: EX.embedOf(g.url), pushing: live.status(0).live }; }],
    ['POST', /^\/api\/live\/general\/lot$/, ({ user, b, now }) => LP.setGeneralLot(db, user, b.auction_id ? +b.auction_id : null, now)],
    ['GET', /^\/api\/live\/chat\/(\d+)$/, ({ user, m, url }) => LP.listMsgs(db, user, +m[1], +url.searchParams.get('after') || 0)],
    ['POST', /^\/api\/live\/chat\/(\d+)$/, ({ user, m, b, now }) => LP.postMsg(db, user, +m[1], b.text, now)],
    ['POST', /^\/api\/live\/chat\/msg\/(\d+)\/hide$/, ({ user, m, now }) => LP.hideMsg(db, user, +m[1], now)],
    ['POST', /^\/api\/live\/chat\/ban\/(\d+)$/, ({ user, m, b, now }) => LP.banUser(db, user, +m[1], b.on !== false, now)],
    ['POST', /^\/api\/live\/general\/url$/, ({ user, b, now }) => { const g = LP.setGeneralUrl(db, user, b.url, now); return { ...g, embed: EX.embedOf(g.url) }; }],
    ['POST', /^\/api\/live\/(\d+)\/stop$/, ({ user, m }) => live.stop(user, +m[1])],
    ['POST', /^\/api\/auctions\/(\d+)\/live$/, ({ user, m, b, now }) => EX.setLiveUrl(db, user, +m[1], b.url, now)],
    // ١٢) تقويم المزارع والطقس
    ['GET', /^\/api\/calendar$/, ({ user, url, now }) => EX.calendar(db, user, url.searchParams.get('gov') || null, now)],
    ['POST', /^\/api\/calendar\/subscribe$/, ({ user, b, now }) => EX.subscribe(db, user, b, now)],
    ['POST', /^\/api\/calendar\/thresholds$/, ({ user, b, now }) => EX.setThresholds(db, user, b, now)],
    ['POST', /^\/api\/calendar\/entries$/, ({ user, b, now }) => EX.saveEntry(db, user, null, b, now)],
    ['POST', /^\/api\/calendar\/entries\/(\d+)$/, ({ user, m, b, now }) => EX.saveEntry(db, user, +m[1], b, now)],
    ['POST', /^\/api\/calendar\/entries\/(\d+)\/delete$/, ({ user, m, now }) => EX.deleteEntry(db, user, +m[1], now)],
    // الصيدليات البيطرية والزراعية
    ['GET', /^\/api\/team$/, ({ user, now }) => ({ members: TEAM.members(db), ready: !!teamCfg.key && TEAM.enabled(db), on: TEAM.enabled(db), voice: tts.enabled ? { provider: tts.provider } : null, stt: stt.enabled, lexicon: TEAM.lexicon(db), lexiconAll: ['admin', 'ops'].includes(user?.role) ? TEAM.lexicon(db, { all: true }) : undefined,
      stats: ['admin', 'ops'].includes(user?.role) ? TEAM.stats(db, user, now) : null })],
    ['POST', /^\/api\/team\/toggle$/, ({ user, b, now }) => TEAM.setEnabled(db, user, !!b.on, now)],
    ['POST', /^\/api\/team\/names$/, ({ user, b, now }) => TEAM.setNames(db, user, b, now)],
    ['POST', /^\/api\/team\/photo\/(sec|vet|agri|dallal)$/, ({ user, m, b, now }) => {
      d.requireRole(user, 'admin');
      if (b.reset) return TEAM.setPhoto(db, user, m[1], null, now);
      const buf = Buffer.from(String(b.data || ''), 'base64');
      if (buf.length < 100 || buf.length > 2_000_000 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new d.AppError('INVALID', 'أرسل صورة JPEG أصغر من 2 ميغابايت');
      mkdirSync(path.join(uploads, 'team'), { recursive: true });
      const file = `${m[1]}-${now}.jpg`; writeFileSync(path.join(uploads, 'team', file), buf);
      return TEAM.setPhoto(db, user, m[1], file, now);
    }],
    ['GET', /^\/api\/team\/conv\/([A-Za-z0-9-]{8,64})$/, ({ user, m }) => TEAM.conversation(db, user, m[1])],
    ['POST', /^\/api\/team\/(sec|vet|agri|dallal)\/ask$/, ({ req, user, m, b, now }) => TEAM.ask(db, { user, ip: clientIp(req), member: m[1], conv: b.conv, text: b.text, image: b.image, now, demo: DEMO, defer: !!b.defer, voice: !!b.voice, cfg: teamCfg, fetchImpl: aiFetch })],
    ['GET', /^\/api\/team\/memory$/, ({ user }) => TEAM.myMemory(db, user)],
    ['POST', /^\/api\/team\/memory\/(all|\d+)\/delete$/, ({ user, m }) => TEAM.forget(db, user, m[1])],
    ['POST', /^\/api\/team\/lexicon$/, ({ user, b, now }) => TEAM.saveWord(db, user, b, now)],
    ['POST', /^\/api\/team\/lexicon\/(\d+)\/approve$/, ({ user, m, now }) => TEAM.approveWord(db, user, +m[1], now)],
    ['POST', /^\/api\/team\/lexicon\/(\d+)\/delete$/, ({ user, m, now }) => TEAM.deleteWord(db, user, +m[1], now)],
    ['GET', /^\/api\/team\/lessons$/, ({ user }) => ({ lessons: TEAM.lessons(db, user), mode: TEAM.autoLearnMode(db), last: +(db.prepare("SELECT value FROM settings WHERE key='team_autolearn_at'").get()?.value || 0) || null })],
    ['POST', /^\/api\/team\/autolearn$/, ({ user, b, now }) => TEAM.setAutoLearn(db, user, b.mode, now)],
    ['POST', /^\/api\/team\/autolearn\/run$/, ({ user, now }) => { d.requireRole(user, 'manage'); return TEAM.selfImprove(db, { now, cfg: teamCfg, fetchImpl: aiFetch, force: true, tts, stt }); }],
    ['POST', /^\/api\/team\/lessons$/, ({ user, b, now }) => TEAM.saveLesson(db, user, null, b, now)],
    ['POST', /^\/api\/team\/lessons\/suggest$/, ({ user, now }) => TEAM.suggestLessons(db, user, { now, cfg: teamCfg, fetchImpl: aiFetch })],
    ['POST', /^\/api\/team\/lessons\/(\d+)$/, ({ user, m, b, now }) => TEAM.saveLesson(db, user, +m[1], b, now)],
    ['POST', /^\/api\/team\/lessons\/(\d+)\/toggle$/, ({ user, m, b, now }) => TEAM.toggleLesson(db, user, +m[1], !!b.on, now)],
    ['POST', /^\/api\/team\/lessons\/(\d+)\/delete$/, ({ user, m, now }) => TEAM.deleteLesson(db, user, +m[1], now)],
    ['GET', /^\/api\/team\/rated$/, ({ user, url }) => TEAM.rated(db, user, { bad: url.searchParams.get('bad') === '1' })],
    ['POST', /^\/api\/team\/pickup$/, ({ req, user, b, now }) => TEAM.pickup(db, { user, ip: clientIp(req), conv: b.conv, now, demo: DEMO, cfg: teamCfg, fetchImpl: aiFetch })],
    ['POST', /^\/api\/team\/rate\/(\d+)$/, ({ req, user, m, b }) => TEAM.rate(db, user, clientIp(req), +m[1], +b.stars)],
    ['GET', /^\/api\/pharmacy$/, ({ user, url }) => ({ stores: PH.listStores(db, user, { kind: url.searchParams.get('kind') || undefined, governorate: url.searchParams.get('gov') || undefined }),
      orders: user ? PH.myOrders(db, user) : [], kinds: PH.KINDS, categories: PH.CATEGORIES, governorates: d.GOVERNORATES, fee_bps: PH.feeBps(db) })],
    ['POST', /^\/api\/pharmacy\/fee$/, ({ user, b, now }) => PH.setFee(db, user, b.bps, now)],
    ['POST', /^\/api\/pharmacy\/stores$/, ({ user, b, now }) => PH.saveStore(db, user, null, b, now)],
    ['POST', /^\/api\/pharmacy\/stores\/(\d+)$/, ({ user, m, b, now }) => PH.saveStore(db, user, +m[1], b, now)],
    ['POST', /^\/api\/pharmacy\/stores\/(\d+)\/approve$/, ({ user, m, b, now }) => PH.approveStore(db, user, +m[1], !!b.ok, now)],
    ['POST', /^\/api\/pharmacy\/stores\/(\d+)\/delete$/, ({ user, m, now }) => PH.deleteStore(db, user, +m[1], now)],
    ['POST', /^\/api\/pharmacy\/products$/, ({ user, b, now }) => PH.saveProduct(db, user, null, b, now)],
    ['POST', /^\/api\/pharmacy\/products\/(\d+)$/, ({ user, m, b, now }) => PH.saveProduct(db, user, +m[1], b, now)],
    ['POST', /^\/api\/pharmacy\/products\/(\d+)\/delete$/, ({ user, m, now }) => PH.deleteProduct(db, user, +m[1], now)],
    ['POST', /^\/api\/pharmacy\/orders$/, ({ user, b, now }) => PH.placeOrder(db, user, b, now)],
    ['POST', /^\/api\/pharmacy\/orders\/(\d+)\/rx$/, ({ user, m, b, now }) => PH.reviewRx(db, user, +m[1], !!b.ok, b.reason, now)],
    ['POST', /^\/api\/pharmacy\/orders\/(\d+)\/pay$/, ({ user, m, now }) => PH.payOrder(db, user, +m[1], now)],
    ['POST', /^\/api\/pharmacy\/orders\/(\d+)\/ready$/, ({ user, m, now }) => PH.markReady(db, user, +m[1], now)],
    ['POST', /^\/api\/pharmacy\/orders\/(\d+)\/received$/, ({ user, m, now }) => PH.confirmReceived(db, user, +m[1], now)],
    ['POST', /^\/api\/pharmacy\/orders\/(\d+)\/review$/, ({ user, m, b, now }) => PH.reviewOrder(db, user, +m[1], b, now)],
    ['POST', /^\/api\/pharmacy\/reviews\/(\d+)\/hide$/, ({ user, m, now }) => PH.hideReview(db, user, +m[1], now)],
    ['GET', /^\/api\/pharmacy\/search$/, ({ user, url }) => PH.searchProducts(db, { kind: url.searchParams.get('kind'), q: url.searchParams.get('q'), governorate: user?.governorate })],
    ['POST', /^\/api\/pharmacy\/orders\/(\d+)\/cancel$/, ({ user, m, b, now }) => PH.cancelOrder(db, user, +m[1], b.reason, now)],
    ['GET', /^\/api\/bookings$/, ({ user }) => BK.listBookings(db, user)],
    ['POST', /^\/api\/bookings$/, ({ user, b, now }) => BK.createBooking(db, user, b, now)],
    ['GET', /^\/api\/bookings\/(\d+)$/, ({ user, m }) => BK.getBooking(db, user, +m[1])],
    ['POST', /^\/api\/bookings\/(\d+)$/, ({ user, m, b, now }) => BK.updateBooking(db, user, +m[1], b, now)],
    ['POST', /^\/api\/bookings\/(\d+)\/cancel$/, ({ user, m, now }) => BK.cancelMyBooking(db, user, +m[1], now)],
    ['POST', /^\/api\/bookings\/(\d+)\/delete$/, ({ user, m, now }) => BK.deleteBooking(db, user, +m[1], now)],
    ['POST', /^\/api\/bookings\/(\d+)\/assess$/, ({ user, m, b, now }) => BK.submitAssessment(db, user, +m[1], b, now)],
    ['GET', /^\/api\/assessors$/, ({ user }) => BK.listAssessors(db, user)],
    ['POST', /^\/api\/assessors$/, ({ user, b, now }) => BK.createAssessor(db, user, b, now)],
    ['POST', /^\/api\/assessors\/(\d+)$/, ({ user, m, b, now }) => BK.updateAssessor(db, user, +m[1], b, now)],
    ['POST', /^\/api\/assessors\/(\d+)\/delete$/, ({ user, m, now }) => BK.deleteAssessor(db, user, +m[1], now)],
    ['POST', /^\/api\/auctions\/(\d+)\/yard$/, ({ user, m, b, now }) => d.setAuctionYard(db, user, +m[1], !!b.on, now)],
    ['GET', /^\/api\/orders\/(\d+)\/pay$/, ({ user, m }) => d.orderForPay(db, user, +m[1])],
    ['POST', /^\/api\/orders\/(\d+)\/cash$/, ({ user, m, now }) => d.payOrderCash(db, user, +m[1], now)],
    ['POST', /^\/api\/orders\/(\d+)\/pay$/, ({ user, m, now }) => d.payOrder(db, user, +m[1], now)],
    ['POST', /^\/api\/orders\/(\d+)\/deliver$/, ({ user, m, b, now }) => d.markDelivered(db, user, +m[1], now, b)],
    ['GET', /^\/api\/auctions\/(\d+)\/docs$/, ({ m }) => ({ docs: d.auctionDocs(db, +m[1]), required: d.requiredDocs(d.getAuction(db, +m[1])) })],
    ['POST', /^\/api\/auction-docs\/(\d+)\/delete$/, ({ user, m, now }) => { const r = d.removeAuctionDoc(db, user, +m[1], now); try { unlinkSync(path.join(uploads, r.file)); } catch {} return { ok: true }; }],
    ['POST', /^\/api\/handovers\/(\d+)\/confirm$/, ({ user, m, now }) => d.confirmHandover(db, user, +m[1], now)],
    ['POST', /^\/api\/orders\/(\d+)\/dispute$/, ({ user, m, b, now }) => d.openDispute(db, user, +m[1], b, now)],
    ['POST', /^\/api\/disputes\/(\d+)\/resolve$/, ({ user, m, b, now }) => d.resolveDispute(db, user, +m[1], b, now)],
    ['GET', /^\/api\/disputes$/, ({ user }) => { if (!user || !['admin', 'ops'].includes(user.role)) throw new d.AppError('FORBIDDEN', 'للإدارة', 403);
      return q(`SELECT x.*, o.buyer_id, o.seller_id, o.total, o.currency, o.hold_amount, o.released, o.refunded, a.title, b.name buyer_name, s.name seller_name FROM order_disputes x JOIN orders o ON o.id=x.order_id JOIN auctions a ON a.id=o.auction_id
        JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id ORDER BY x.status='open' DESC, x.id DESC LIMIT 100`)
        .map((x) => ({ ...x, files: d.orderFiles(db, 'dispute', x.id), handovers: d.handoversOf(db, x.order_id).map((h) => ({ ...h, files: d.orderFiles(db, 'handover', h.id) })) })); }],
    ['POST', /^\/api\/orders\/(\d+)\/void$/, ({ user, m, now }) => d.voidUnpaidOrder(db, user, +m[1], now)],

    ['GET', /^\/api\/shipments$/, ({ user }) => d.listShipments(db, user)],
    ['POST', /^\/api\/shipments$/, ({ user, b, now }) => ({ id: d.createShipment(db, user, b, now) })],
    ['POST', /^\/api\/shipments\/(\d+)\/reserve$/, ({ user, m, b, now }) => d.reserveShipment(db, user, +m[1], b.qty_milli, b.source, now)],
    ['POST', /^\/api\/shipments\/(\d+)\/receive$/, ({ user, m, b, now }) => d.receiveShipment(db, user, +m[1], b, now)],
    ['POST', /^\/api\/shipments\/(\d+)\/deliver$/, ({ user, m, b, now }) => d.deliverShipment(db, user, +m[1], b.qty_milli, now)],
    ['GET', /^\/api\/feed\/centers$/, () => d.listFeedCenters(db)],
    ['POST', /^\/api\/feed\/centers$/, ({ user, b, now }) => ({ id: d.createFeedCenter(db, user, b, now) })],
    ['POST', /^\/api\/feed\/stock$/, ({ user, b, now }) => d.stockFeed(db, user, b, now)],
    ['POST', /^\/api\/salam\/requests$/, ({ user, b, now }) => SL.requestFinancing(db, user, b, now)],
    ['GET', /^\/api\/salam\/requests$/, ({ user }) => SL.listRequests(db, user)],
    ['POST', /^\/api\/salam\/requests\/(\d+)\/review$/, ({ user, m, b, now }) => SL.reviewRequest(db, user, +m[1], b, now)],
    ['POST', /^\/api\/salam$/, ({ user, b, now }) => SL.createSalam(db, user, b, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/salam\/pay$/, ({ user, m, now }) => SL.paySalam(db, user, +m[1], now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/salam\/deliver$/, ({ user, m, b, now }) => SL.deliverSalam(db, user, +m[1], b, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/salam\/settle$/, ({ user, m, b, now }) => SL.settleShortfall(db, user, +m[1], b, now)],
    ['GET', /^\/api\/credit\/me$/, ({ user, now }) => CR.myCredit(db, user, now)],
    ['GET', /^\/api\/credit$/, ({ user, now }) => CR.listLines(db, user, now)],
    ['POST', /^\/api\/credit\/settings$/, ({ user, b, now }) => CR.setCreditSettings(db, user, b, now)],
    ['POST', /^\/api\/credit\/(\d+)$/, ({ user, m, b, now }) => CR.setLine(db, user, +m[1], b, now)],
    ['POST', /^\/api\/credit\/(\d+)\/pay$/, ({ user, m, b, now }) => CR.cashPay(db, user, +m[1], b, now)],
    ['POST', /^\/api\/feed\/mix$/, ({ b }) => feedMix(db, b)],
    ['POST', /^\/api\/feed\/stock\/(\d+)\/reserve$/, ({ user, m, b, now }) => d.reserveFeed(db, user, +m[1], b.bags, b.idem, now, b.pay)],
    ['GET', /^\/api\/feed\/commissions$/, ({ user }) => ({ ...d.feedSettings(db), centers: d.feedCommissions(db, user) })],
    ['GET', /^\/api\/feed\/settings$/, () => d.feedSettings(db)],
    ['POST', /^\/api\/feed\/settings$/, ({ user, b, now }) => d.setFeedSettings(db, user, b, now)],
    ['POST', /^\/api\/feed\/stock\/(\d+)\/return$/, ({ user, m, b, now }) => d.returnFeed(db, user, +m[1], b.qty, b.note, now)],
    ['GET', /^\/api\/feed\/orders\/(\d+)$/, ({ user, m }) => d.getFeedOrder(db, user, +m[1])],
    ['GET', /^\/api\/feed\/payouts\/(\d+)$/, ({ user, m }) => d.getFeedPayout(db, user, +m[1])],
    ['POST', /^\/api\/feed\/commission-default$/, ({ user, b, now }) => d.setDefaultFeedCommission(db, user, b.bps, now)],
    ['POST', /^\/api\/feed\/centers\/(\d+)\/commission$/, ({ user, m, b, now }) => d.setCenterCommission(db, user, +m[1], b.bps, now)],
    ['POST', /^\/api\/feed\/centers\/(\d+)\/settle$/, ({ user, m, now }) => d.settleFeedCommission(db, user, +m[1], now)],
    ['GET', /^\/api\/feed\/orders$/, ({ user }) => d.listFeedOrders(db, user)],
    ['POST', /^\/api\/feed\/orders\/(\d+)\/(picked_up|cancelled)$/, ({ user, m, now }) => d.setFeedOrder(db, user, +m[1], m[2], now)],
    ['GET', /^\/api\/production$/, ({ user }) => d.listProduction(db, user)],
    ['POST', /^\/api\/production\/(\d+)\/record$/, ({ user, m, b, now }) => d.recordProduction(db, user, +m[1], b.bags, now)],

    ['POST', /^\/api\/demo\/topup$/, ({ user, b, now }) => { // أرصدة افتراضية فقط
      if (!DEMO) throw new d.AppError('FORBIDDEN', 'الرصيد التجريبي مغلق في الوضع الحقيقي', 403);
      if (!user) throw new d.AppError('UNAUTHENTICATED', 'سجّل الدخول أولًا', 401);
      if (!['USD', 'SYP'].includes(b.currency) || !Number.isSafeInteger(b.amount) || b.amount <= 0 || b.amount > 100_000_00) throw new d.AppError('INVALID', 'مبلغ غير صحيح');
      d.topUpDemo(db, user.id, b.currency, b.amount, String(b.idem), now);
      return { wallets: wallets(user.id) };
    }],
    ['GET', /^\/api\/admin\/stats$/, ({ user, now }) => d.adminStats(db, user, now)],
    ['GET', /^\/api\/opportunities\/(\d+)\/proofs$/, ({ m }) => listProofs(db, +m[1])],
    ['POST', /^\/api\/opportunities\/(\d+)\/proofs$/, ({ user, m, b, now }) => addProof(db, user, +m[1], b, now)],
    ['POST', /^\/api\/proofs\/(\d+)\/delete$/, ({ user, m, now }) => { const r = removeProof(db, user, +m[1], now); for (const f of r.files) { try { unlinkSync(path.join(uploads, f)); } catch {} } return { ok: true }; }],
    ['GET', /^\/api\/opportunities\/(\d+)\/certificate$/, ({ user, m, now }) => ({ ...shareCertificate(db, user, +m[1], now), contract: CT.mine(db, user, +m[1]) })],
    ['GET', /^\/api\/opportunities\/(\d+)\/asset-document$/, ({ user, m }) => ({ ...assetDocument(db, +m[1]), contract_template: CT.template(db, +m[1]), my_contract: CT.mine(db, user, +m[1]), my_shares: (user ? db.prepare("SELECT COALESCE(SUM(shares),0) n FROM reservations WHERE opportunity_id=? AND user_id=? AND status='confirmed'").get(+m[1], user.id).n : 0) })],
    ['GET', /^\/api\/verify\/([A-Za-z0-9]{6,20})$/, ({ m }) => { const c = verifyCertificate(db, m[1]); return c.valid || c.serial ? c : CT.verifyContract(db, m[1]) ?? c; }],
    ['POST', /^\/api\/opportunities\/(\d+)\/fatten$/, ({ user, m, b, now }) => FAT.setFatten(db, user, +m[1], b, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/feed$/, ({ user, m, b, now }) => FAT.addFeed(db, user, +m[1], b, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/deaths$/, ({ user, m, b, now }) => FAT.addDeath(db, user, +m[1], b, now)],
    ['POST', /^\/api\/opp-credits\/(\d+)\/receive$/, ({ user, m, b, now }) => FAT.receiveInsurance(db, user, +m[1], b, now)],
    ['POST', /^\/api\/opportunities\/(\d+)\/strategies$/, ({ user, m, b }) => addStrategy(db, user, +m[1], b)],
    ['POST', /^\/api\/strategies\/(\d+)\/delete$/, ({ user, m }) => removeStrategy(db, user, +m[1])],
    ['GET', /^\/api\/track-record$/, ({ now }) => trackRecord(db, now)],
    ['GET', /^\/api\/media\/settings$/, () => ({ video_max_s: d.videoMaxSeconds(db), review: d.mediaReview(db), compress: !!FFMPEG })],
    ['POST', /^\/api\/media\/review$/, ({ user, b, now }) => d.setMediaReview(db, user, !!b.on, now)],
    ['POST', /^\/api\/media\/(\d+)\/approve$/, ({ user, m, now }) => d.approveMedia(db, user, +m[1], now)],
    ['GET', /^\/api\/admin\/media$/, ({ user }) => d.pendingMedia(db, user)],
    ['POST', /^\/api\/orders\/(\d+)\/rate$/, ({ user, m, b, now }) => d.rateOrder(db, user, +m[1], b, now)],
    ['GET', /^\/api\/sellers\/(\d+)\/reviews$/, ({ m }) => ({ rating: d.sellerRating(db, +m[1]), reviews: d.sellerReviews(db, +m[1]) })],
    ['POST', /^\/api\/media\/settings$/, ({ user, b, now }) => d.setVideoMaxSeconds(db, user, b.video_max_s, now)],
    ['GET', /^\/api\/auctions\/(\d+)\/media$/, ({ user, m }) => d.listMedia(db, user, +m[1])],
    ['POST', /^\/api\/media\/(\d+)\/delete$/, ({ user, m, now }) => { const r = d.removeMedia(db, user, +m[1], now); try { unlinkSync(path.join(uploads, r.file)); } catch {} return { ok: true }; }],
    ['GET', /^\/api\/admin\/bidders$/, ({ user, now }) => d.adminBidders(db, user, now)],
    ['GET', /^\/api\/admin\/users$/, ({ user }) => d.adminUsers(db, user)],
    ['POST', /^\/api\/admin\/users\/(\d+)\/role$/, ({ user, m, b, now }) => d.setUserRole(db, user, +m[1], b.role, now)],
    ['GET', /^\/api\/admin\/listings$/, ({ user }) => d.adminListings(db, user).map((a) => ({ ...a, docs_missing: d.requiredDocs(a).filter((k) => !db.prepare('SELECT id FROM auction_docs WHERE auction_id=? AND kind=?').get(a.id, k)) }))],
    ['POST', /^\/api\/auctions\/(\d+)\/reject$/, ({ user, m, b, now }) => d.rejectAuction(db, user, +m[1], b?.reason, now)],
    ['GET', /^\/api\/admin\/overview$/, ({ user, now }) => {
      staffOnly(user);
      return {
        pending_auctions: d.listAuctions(db, user, { status: 'pending' }),
        opportunities: d.listOpportunities(db, now, { includeDrafts: true }),
        holders: q(`SELECT r.opportunity_id, u.name, SUM(r.shares) shares FROM reservations r JOIN users u ON u.id=r.user_id
          WHERE r.status='confirmed' GROUP BY r.opportunity_id, r.user_id ORDER BY r.opportunity_id, shares DESC`),
        audit: q('SELECT l.*, u.name actor FROM audit_log l LEFT JOIN users u ON u.id=l.actor_id ORDER BY l.id DESC LIMIT 200'),
        escrow: wallets(d.ESCROW_ID), revenue: wallets(d.REVENUE_ID),
      };
    }],
  ];

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const now = clock();
    try {
      if (req.method === 'GET' && url.pathname.startsWith('/media/')) return serveMedia(req, res, url.pathname.slice(7));
      // صوت الدلال الطبيعي: نص الرد ← mp3 من مزوّد الصوت (إن ضُبط مفتاحه)
      if (req.method === 'POST' && url.pathname === '/api/assistant/speak') {
        if (!tts.enabled) throw new d.AppError('TTS_OFF', 'الصوت الطبيعي غير مفعّل على الخادم', 404);
        const b = await body(req), who = currentUser(req)?.id ? `u${currentUser(req).id}` : `ip${clientIp(req)}`;
        let audio;
        try { audio = await tts.speak((b.raw ? String(b.text || "") : applyLexicon(b.text, TEAM.lexicon(db))), who, now, ['sec', 'vet', 'agri'].includes(b.member) ? b.member : 'dallal'); }
        catch (e) { throw new d.AppError(e.code === 'RATE' ? 'RATE' : e.code === 'INVALID' ? 'INVALID' : 'TTS_FAIL', e.code === 'RATE' ? 'طلبات صوت كثيرة. انتظر قليلًا.' : e.code === 'INVALID' ? 'لا نص للقراءة' : 'تعذّر توليد الصوت الآن', e.code === 'RATE' ? 429 : e.code === 'INVALID' ? 400 : 502); }
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': audio.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(audio);
      }
      if (req.method === 'GET' && /^\/team-av\/(sec|vet|agri|dallal)-\d+\.jpg$/.test(url.pathname)) {
        const full = path.join(uploads, 'team', url.pathname.slice(9));
        if (!existsSync(full)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
        return res.end(readFileSync(full));
      }
      if (req.method === 'GET' && url.pathname.startsWith('/proof/')) return serveProof(req, res, url.pathname.slice(7));
      if (req.method === 'GET' && url.pathname.startsWith('/xf/')) { // مرفقات الأقسام الجديدة، لمن يحق له رؤيتها
        const name = url.pathname.slice(4), x = /^[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm|pdf)$/.test(name) ? xfileForServe(db, currentUser(req), name) : null, full = x && path.join(uploads, x.file);
        if (!x || !existsSync(full)) { res.writeHead(404); return res.end('غير موجود'); }
        const total = statSync(full).size, h = { 'Content-Type': x.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
        const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (r && (r[1] || r[2])) {
          const start = r[1] ? +r[1] : Math.max(0, total - +r[2]), end = r[1] && r[2] ? Math.min(+r[2], total - 1) : total - 1;
          if (start > end || start >= total) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); return res.end(); }
          res.writeHead(206, { ...h, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': end - start + 1 });
          return createReadStream(full, { start, end }).pipe(res);
        }
        res.writeHead(200, { ...h, 'Content-Length': total }); return createReadStream(full).pipe(res);
      }
      if (req.method === 'GET' && url.pathname.startsWith('/ofile/')) {
        const name = url.pathname.slice(7), f = /^[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm|pdf)$/.test(name) ? d.orderFileAccess(db, currentUser(req), name) : null;
        if (!f || !existsSync(path.join(uploads, f.file))) { res.writeHead(404); return res.end('غير موجود'); }
        res.writeHead(200, { 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=3600', 'Content-Length': statSync(path.join(uploads, f.file)).size });
        return createReadStream(path.join(uploads, f.file)).pipe(res);
      }
      if (req.method === 'GET' && url.pathname.startsWith('/adoc/')) {
        const name = url.pathname.slice(6), f = /^[a-f0-9-]{36}\.(jpg|png|webp|pdf)$/.test(name) ? d.auctionDocByFile(db, name) : null;
        if (!f || !existsSync(path.join(uploads, f.file))) { res.writeHead(404); return res.end('غير موجود'); }
        res.writeHead(200, { 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': 'public, max-age=86400', 'Content-Length': statSync(path.join(uploads, f.file)).size });
        return createReadStream(path.join(uploads, f.file)).pipe(res);
      }
      const du = req.method === 'POST' && /^\/api\/auctions\/(\d+)\/docs$/.exec(url.pathname);
      if (du) { // وثيقة العرض: بياناتها في الرابط، والملف في جسم الطلب
        const user = currentUser(req), sp = url.searchParams;
        const meta = d.auctionDocSlot(db, user, +du[1], { kind: sp.get('kind'), cert_no: sp.get('no'), issuer: sp.get('issuer'), date: sp.get('date'), weight_kg: sp.get('weight') }, now);
        const slot = proofSlotFor(req.headers['content-type']);
        if (slot.kind === 'video') throw new d.AppError('INVALID', 'الوثيقة صورة أو PDF');
        const data = await receiveFile(req, slot, proofMagicOk, (saved) => d.addAuctionDoc(db, user, +du[1], meta, { kind: slot.kind, ...saved }, now));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, now, data }));
      }
      const ou = req.method === 'POST' && /^\/api\/(handovers|disputes)\/(\d+)\/file$/.exec(url.pathname);
      if (ou) {
        const user = currentUser(req), refType = ou[1] === 'handovers' ? 'handover' : 'dispute', refId = +ou[2];
        d.orderFileSlot(db, user, refType, refId);
        const slot = proofSlotFor(req.headers['content-type']);
        const tag = refType === 'handover' && url.searchParams.get('tag') === 'vet' ? 'vet' : null;
        const data = await receiveFile(req, slot, proofMagicOk, (saved) => d.addOrderFile(db, user, refType, refId, { kind: slot.kind, ...saved }, now, tag));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, now, data }));
      }
      const pu = req.method === 'POST' && /^\/api\/proofs\/(\d+)\/file$/.exec(url.pathname);
      if (pu) {
        const data = await uploadProof(req, +pu[1], currentUser(req), now);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, now, data }));
      }
      if (req.method === 'POST' && url.pathname === '/api/team/stt') { // كلام الزبون ← نص (يفهم الشامي ويعمل على الآيفون)
        let data, status = 200;
        try { data = await stt.fromRequest(req, currentUser(req)?.id ? `u${currentUser(req).id}` : `ip${clientIp(req)}`, now); }
        catch (e) { status = e.status || 502; res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); console.error('stt:', e.message); return res.end(JSON.stringify({ ok: false, now, code: e.code || 'UPSTREAM', message: e.code === 'UPSTREAM' ? 'تعذّر فهم التسجيل الآن، جرّب مرة ثانية أو اكتب سؤالك.' : e.message })); }
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, now, data }));
      }
      const lc = req.method === 'POST' && /^\/api\/live\/(\d+)\/chunk$/.exec(url.pathname);
      if (lc) { // مقطع فيديو من كاميرا الموظف إلى بث فيسبوك
        const data = await live.chunk(currentUser(req), +lc[1], url.searchParams.get('s'), req);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, now, data }));
      }
      const xu = req.method === 'POST' && /^\/api\/xfiles\/([a-z_]+)\/(\d+)$/.exec(url.pathname);
      if (xu) {
        const user = currentUser(req), slot = xfileSlot(db, user, xu[1], +xu[2], req.headers['content-type']);
        const data = await receiveFile(req, slot, proofMagicOk, (saved) => addXFile(db, user, xu[1], +xu[2], { kind: slot.kind, ...saved }, url.searchParams.get('note'), now));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, now, data }));
      }
      const up = req.method === 'POST' && /^\/api\/auctions\/(\d+)\/media$/.exec(url.pathname);
      if (up) {
        const data = await uploadMedia(req, +up[1], currentUser(req), now);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, now, data }));
      }
      if (url.pathname.startsWith('/api/')) {
        housekeeping(now);
        for (const [method, re, handler] of routes) {
          const m = re.exec(url.pathname);
          if (!m || method !== req.method) continue;
          const user = currentUser(req);
          const b = req.method === 'POST' ? await body(req, url.pathname.startsWith('/api/team/') ? 3_000_000 : 64_000) : {};
          const data = await handler({ req, res, url, m, b, user, now });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify({ ok: true, now, data: data ?? null }));
        }
        throw new d.AppError('NOT_FOUND', 'المسار غير موجود', 404);
      }
      // ملفات الواجهة
      const rel = url.pathname === '/' || /^\/admin\/?$/.test(url.pathname) ? 'index.html' : url.pathname.slice(1); // /admin: لوحة التحكم، الواجهة نفسها بدخول منفصل
      const file = path.normalize(path.join(PUBLIC, rel));
      if (!file.startsWith(PUBLIC + path.sep) || !existsSync(file)) { res.writeHead(404); return res.end('غير موجود'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=86400' : 'no-cache' });
      res.end(await readFile(file));
    } catch (e) {
      const known = e instanceof d.AppError;
      if (!known) console.error(e);
      res.writeHead(known ? e.status : 500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, now, code: known ? e.code : 'SERVER_ERROR', message: known ? e.message : 'خطأ في الخادم' }));
    }
  });
}

// تشغيل مباشر
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dbPath = process.env.HASAD_DB || path.join(ROOT, '..', 'hasad-demo.sqlite');
  const live = process.env.HASAD_MODE === 'live';
  const fresh = !existsSync(dbPath);
  const db = openDb(dbPath);
  if (live && !db.prepare('SELECT COUNT(*) n FROM users').get().n) { // لا بيانات تجريبية في الوضع الحقيقي
    console.error('قاعدة البيانات فارغة. هيّئها مرة واحدة: node server/init-live.js --name "اسم المدير" --phone 09XXXXXXXX');
    process.exit(1);
  }
  if (fresh && !live) seed(db, Date.now());
  const app = createApp(db);
  setInterval(() => { EX.refreshWeather(db, Date.now()).catch(() => {}); }, 30 * 60 * 1000).unref(); // تنبيهات الطقس
  setInterval(() => { try { const n = Date.now(); d.closeDueAuctions(db, n); d.cancelUnfundedPastDeadline(db, n); d.runInvestPlans(db, n); } catch (e) { console.error(e); } }, 5000).unref();
  const port = +(process.env.PORT || 3000);
  app.listen(port, () => console.log(`البيزار (${live ? 'الوضع الحقيقي' : 'وضع تجريبي'}) يعمل على المنفذ ${port}`));
}
