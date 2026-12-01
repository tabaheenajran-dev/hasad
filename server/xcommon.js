// أدوات مشتركة للأقسام الجديدة
import * as d from './domain.js';
export const one = (db, sql, ...a) => db.prepare(sql).get(...a);
export const all = (db, sql, ...a) => db.prepare(sql).all(...a);
export const run = (db, sql, ...a) => db.prepare(sql).run(...a);
export const fail = (code, msg, status) => { throw new d.AppError(code, msg, status); };
export const need = (c, code, msg, status) => { if (!c) fail(code, msg, status); };
export const txt = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
export const isManage = (u) => !!u && ['admin', 'ops'].includes(u.role);
export const isStaff = (u) => !!u && ['admin', 'ops', 'warehouse', 'accountant'].includes(u.role);
export const isAdmin = (u) => !!u && u.role === 'admin';
export const CURS = ['USD', 'SYP'];
export const isMoney = (v) => Number.isInteger(v) && v > 0 && v <= 1_000_000_000_00;
export const isMoney0 = (v) => Number.isInteger(v) && v >= 0 && v <= 1_000_000_000_00;
export const DAY = 86_400_000;
// مبلغ بين حسابين مرة واحدة فقط (مفتاح التكرار)
export const transfer = (db, from, to, cur, amount, kind, idem, now) => {
  if (!amount) return;
  d.moveFunds(db, from, cur, -amount, kind, `${idem}:out`, now);
  d.moveFunds(db, to, cur, amount, kind, `${idem}:in`, now);
};
// قيمة إعداد رقمية تضعها الإدارة، أو null إن لم تُضبط
export const setting = (db, key) => { const v = one(db, 'SELECT value FROM settings WHERE key=?', key)?.value; return v == null || v === '' ? null : Number(v); };
export const setSetting = (db, key, v) => run(db, "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, v == null ? '' : String(v));
