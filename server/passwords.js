// الدخول برقم الواتساب وكلمة المرور، و«نسيت كلمة المرور» برمز يصل على واتساب.
// كلمة المرور تُحفظ مجزّأة بـ scrypt مع ملح عشوائي، ولا تُحفظ نصًّا. خمس محاولات خاطئة خلال 15 دقيقة تقفل الرقم 15 دقيقة.
// رسالة الخطأ واحدة سواء كان الرقم غير مسجّل أو كلمة المرور خاطئة، حتى لا يُعرف من الرد أي الأرقام مسجّلة.
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import * as d from './domain.js';

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const run = (db, sql, ...a) => db.prepare(sql).run(...a);
const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
const WINDOW = 15 * 60_000, MAX = 5;

export function checkStrength(pw) {
  const s = String(pw ?? '');
  need(s.length >= 8 && s.length <= 72, 'WEAK_PASSWORD', 'كلمة المرور من 8 أحرف أو أرقام على الأقل.');
  need(!/^(\d)\1+$/.test(s) && !/^(0123456789|12345678|123456789|87654321|11111111|password|qwerty12)/i.test(s), 'WEAK_PASSWORD', 'كلمة المرور سهلة التخمين. اختر غيرها.');
  return s;
}
export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$16384$${salt.toString('hex')}$${scryptSync(pw, salt, 32, { N: 16384 }).toString('hex')}`;
}
function matches(pw, stored) {
  const [alg, n, salt, hex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !hex) return false;
  const a = scryptSync(String(pw ?? ''), Buffer.from(salt, 'hex'), 32, { N: Number(n) }), b = Buffer.from(hex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
export function setHash(db, userId, pw) { run(db, 'UPDATE users SET password_hash=? WHERE id=?', hashPassword(checkStrength(pw)), userId); }

export function loginPassword(db, phone, password, now) {
  const id = d.ident(phone), p = id.key, col = id.kind === 'email' ? 'email' : 'phone';
  const f = one(db, 'SELECT * FROM login_fails WHERE phone=?', p);
  need(!f?.locked_until || now >= f.locked_until, 'LOCKED', 'محاولات خاطئة كثيرة. انتظر 15 دقيقة، أو اضغط «نسيت كلمة المرور».', 429);
  const staff = one(db, `SELECT id FROM users WHERE ${col}=? AND role IN ('warehouse','ops','accountant','admin')`, p);
  need(!staff, 'STAFF', 'حسابات الموظفين والإدارة تدخل من لوحة التحكم.', 403);
  const u = one(db, `SELECT * FROM users WHERE ${col}=? AND role='user' AND deleted_at IS NULL`, p);
  if (!u || !u.password_hash || !matches(password, u.password_hash)) {
    const fresh = !f || now - f.first_at > WINDOW, fails = fresh ? 1 : f.fails + 1;
    run(db, 'INSERT INTO login_fails (phone,fails,first_at,locked_until) VALUES (?,?,?,?) ON CONFLICT(phone) DO UPDATE SET fails=excluded.fails, first_at=excluded.first_at, locked_until=excluded.locked_until',
      p, fails, fresh ? now : f.first_at, fails >= MAX ? now + WINDOW : null);
    if (u) d.audit(db, { id: u.id }, 'user.login.failed', 'user', u.id, null, now);
    fail('BAD_LOGIN', 'الرقم أو البريد أو كلمة المرور غير صحيحة. إن لم تضع كلمة مرور من قبل، اضغط «نسيت كلمة المرور» لتضعها.', 401);
  }
  run(db, 'DELETE FROM login_fails WHERE phone=?', p);
  d.audit(db, { id: u.id }, 'user.login', 'user', u.id, JSON.stringify({ via: 'password' }), now);
  return u;
}

// نسيت كلمة المرور: الرمز المرسل على واتساب (من /api/auth/code) + كلمة مرور جديدة. تُلغى كل الجلسات القديمة
const hashPhoneCode = (phone, code) => createHash('sha256').update(`u:${phone}:${code}`).digest('hex');
export function resetPassword(db, phone, code, password, now) {
  const id = d.ident(phone), p = id.key, col = id.kind === 'email' ? 'email' : 'phone';
  checkStrength(password);
  const bad = () => fail('BAD_CODE', 'الرمز غير صحيح.', 401);
  const row = one(db, 'SELECT * FROM user_codes WHERE phone=?', p) ?? fail('CODE_EXPIRED', 'اطلب رمزًا أولًا.', 401);
  need(now < row.expires_at, 'CODE_EXPIRED', 'انتهت مدة الرمز. اطلب رمزًا جديدًا.', 401);
  need(row.attempts < 5, 'LOCKED', 'محاولات كثيرة. اطلب رمزًا جديدًا.', 429);
  if (hashPhoneCode(p, String(code ?? '').trim()) !== row.code_hash) { run(db, 'UPDATE user_codes SET attempts=attempts+1 WHERE phone=?', p); bad(); }
  const u = one(db, `SELECT * FROM users WHERE ${col}=? AND role='user' AND deleted_at IS NULL`, p) ?? fail('NOT_FOUND', 'لا حساب بهذا الرقم أو البريد. أنشئ حسابًا جديدًا.', 404);
  run(db, 'DELETE FROM user_codes WHERE phone=?', p);
  setHash(db, u.id, password);
  run(db, 'DELETE FROM sessions WHERE user_id=?', u.id);
  run(db, 'DELETE FROM login_fails WHERE phone=?', p);
  d.audit(db, { id: u.id }, 'user.password.reset', 'user', u.id, null, now);
  return u;
}

// تغيير كلمة المرور من الحساب: الحالية مطلوبة إن وُجدت
export function changePassword(db, user, current, next, now) {
  d.requireUser(user);
  const u = one(db, 'SELECT * FROM users WHERE id=?', user.id);
  if (u.password_hash) need(matches(current, u.password_hash), 'BAD_PASSWORD', 'كلمة المرور الحالية غير صحيحة.', 401);
  setHash(db, u.id, next);
  d.audit(db, { id: u.id }, u.password_hash ? 'user.password.change' : 'user.password.set', 'user', u.id, null, now);
  return { ok: true };
}
