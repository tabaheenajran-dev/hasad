// إرسال رموز التحقق بالبريد الإلكتروني (للتسجيل والدخول ونسيت كلمة المرور وتوقيع العقود لمن سجّل ببريده).
// متغيرات البيئة:
//   RESEND_API_KEY + MAIL_FROM        خدمة Resend (api.resend.com)، مثل MAIL_FROM="البيزار <no-reply@albizar.com>"
//   MAIL_URL [+ MAIL_TOKEN]           بوابة بريد خاصة: POST JSON {to, subject, text, html}
// بلا مزوّد: يُكتب الرمز في سجل الخادم فقط (للتجربة قبل ربط المزوّد).
export function makeMailer({ env = process.env, fetchImpl = fetch, log = console } = {}) {
  const T = (s) => String(s || '').trim();
  const resend = T(env.RESEND_API_KEY), url = T(env.MAIL_URL), from = T(env.MAIL_FROM) || 'البيزار <no-reply@albizar.com>';
  const body = (code) => ({
    subject: `رمز التحقق في البيزار: ${code}`,
    text: `رمز التحقق: ${code}\nصالح 10 دقائق ولمرة واحدة. لا تعطه لأحد، فموظفو البيزار لا يطلبونه منك أبدًا.\nإن لم تطلب هذا الرمز فتجاهل الرسالة.`,
    html: `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;color:#142a21"><p>رمز التحقق في <b>البيزار</b>:</p><p style="font-size:30px;letter-spacing:6px;font-weight:700;direction:ltr;text-align:right">${code}</p><p>صالح 10 دقائق ولمرة واحدة. لا تعطه لأحد، فموظفو البيزار لا يطلبونه منك أبدًا.</p><p style="color:#55675d;font-size:13px">إن لم تطلب هذا الرمز فتجاهل الرسالة.</p></div>`,
  });
  return {
    configured: !!(resend || url),
    async send(to, code) {
      const m = body(code);
      if (resend) {
        const r = await fetchImpl('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${resend}`, 'content-type': 'application/json' }, body: JSON.stringify({ from, to: [to], ...m }) });
        if (!r.ok) throw new Error(`Resend ${r.status}`);
        return 'email';
      }
      if (url) {
        const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(T(env.MAIL_TOKEN) ? { authorization: `Bearer ${T(env.MAIL_TOKEN)}` } : {}) }, body: JSON.stringify({ to, ...m }) });
        if (!r.ok) throw new Error(`MAIL_URL ${r.status}`);
        return 'email';
      }
      log.warn(`[بريد] لا مزوّد بريد. رمز ${to}: ${code}`);
      return 'email';
    },
  };
}
