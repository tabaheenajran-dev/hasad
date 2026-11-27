// إرسال رموز التحقق (دخول المستخدمين وتسجيلهم ودخول الموظفين) عبر واتساب أو رسالة نصية.
// الرمز يولّده خادمنا ويتحقق منه خادمنا؛ المزوّد يوصله فقط، ولا يُحفظ الرمز نصًّا في أي جدول.
//
// متغيرات البيئة:
//   OTP_CHANNEL=whatsapp | sms        القناة الأولى (افتراضيًا sms). فشل واتساب يُرسل الرمز نفسه SMS فورًا
//   AUTHENTICA_API_KEY                 Authentica (api.authentica.sa) لواتساب والرسائل النصية معًا
//   AUTHENTICA_TEMPLATE_ID             قالب الرمز في Authentica (افتراضيًا 1)
//   WHATSAPP_TOKEN + WHATSAPP_PHONE_ID + WHATSAPP_OTP_TEMPLATE
//                                      واتساب Meta مباشرة بقالب فئة Authentication (نص Meta + زر «نسخ الرمز»)
//   WHATSAPP_OTP_LANG                  لغة القالب (افتراضيًا ar)
//   SMS_URL [+ SMS_TOKEN, SMS_SENDER, SMS_FIELD_TO, SMS_FIELD_TEXT]
//                                      بوابة رسائل نصية محلية: POST JSON {to, text, sender}
// بلا أي مزوّد: يُكتب الرمز في سجل الخادم فقط (للتجربة على الخادم قبل ربط المزوّد).
//
// تنبيه: سياسة Meta تمنع رسائل واتساب الأعمال عن مستخدمين داخل سوريا، وقد تظهر «مُرسلة» ولا تصل.
// لذلك يبقى في التطبيق زر «أرسله برسالة نصية» (via: 'sms').

// أرقام سوريا المحلية 09xxxxxxxx تُرسل بالصيغة الدولية +9639xxxxxxxx
export function toIntl(phone) {
  const p = String(phone ?? '').replace(/[\s-]/g, '');
  if (/^09\d{8}$/.test(p)) return '+963' + p.slice(1);
  if (/^00\d{8,15}$/.test(p)) return '+' + p.slice(2);
  if (/^\+\d{8,15}$/.test(p)) return p;
  return p;
}

export function makeCodeSender({ env = process.env, fetchImpl = fetch, log = console } = {}) {
  const T = (s) => String(s || '').trim();
  const authentica = T(env.AUTHENTICA_API_KEY);
  const meta = !authentica && T(env.WHATSAPP_TOKEN) && T(env.WHATSAPP_PHONE_ID) && T(env.WHATSAPP_OTP_TEMPLATE);
  const smsUrl = T(env.SMS_URL);
  const hasWhatsapp = !!(authentica || meta);
  const hasSms = !!(authentica || smsUrl);
  const preferWhatsapp = env.OTP_CHANNEL === 'whatsapp' && hasWhatsapp;

  async function viaAuthentica(method, to, code) {
    const r = await fetchImpl('https://api.authentica.sa/api/v2/send-otp', {
      method: 'POST',
      headers: { 'X-Authorization': authentica, accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ method, phone: to, otp: code, template_id: Number(env.AUTHENTICA_TEMPLATE_ID) || 1 })
    });
    if (!r.ok) throw new Error(`authentica_${method}_${r.status}`);
    const j = await r.json().catch(() => ({}));
    if (j && j.success === false) throw new Error(`authentica_${method}_rejected`);
  }
  async function viaMeta(to, code) {
    const r = await fetchImpl(`https://graph.facebook.com/v21.0/${T(env.WHATSAPP_PHONE_ID)}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + T(env.WHATSAPP_TOKEN) },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: to.replace('+', ''), type: 'template',
        template: {
          name: T(env.WHATSAPP_OTP_TEMPLATE), language: { code: T(env.WHATSAPP_OTP_LANG) || 'ar' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }
          ]
        }
      })
    });
    if (!r.ok) throw new Error(`whatsapp_otp_${r.status}`);
  }
  async function viaSmsGateway(to, code) {
    const text = `رمز حصاد البلد: ${code}\nصالح 10 دقائق. لا تعطه لأحد.`;
    const body = { [env.SMS_FIELD_TO || 'to']: to, [env.SMS_FIELD_TEXT || 'text']: text, sender: env.SMS_SENDER || 'Hasad' };
    const r = await fetchImpl(smsUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...(env.SMS_TOKEN ? { authorization: 'Bearer ' + env.SMS_TOKEN } : {}) }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('sms_http_' + r.status);
  }
  const sendWhatsapp = (to, code) => (authentica ? viaAuthentica('whatsapp', to, code) : viaMeta(to, code));
  const sendSms = (to, code) => (authentica ? viaAuthentica('sms', to, code) : viaSmsGateway(to, code));

  // يعيد القناة التي خرج بها الرمز فعلًا: whatsapp أو sms أو log (لا مزوّد بعد)
  async function send(phone, code, { via } = {}) {
    if (!/^\d{4,8}$/.test(String(code))) throw new Error('code_invalid');
    const to = toIntl(phone);
    const mask = to.slice(0, -4).replace(/\d/g, '•') + to.slice(-4); // لا نكتب الرقم كاملًا في السجل
    if (via !== 'sms' && preferWhatsapp) {
      try { await sendWhatsapp(to, code); return 'whatsapp'; }
      catch (e) { log.warn?.(`[رمز] فشل واتساب إلى ${mask} (${e.message}) فأُرسل برسالة نصية`); }
    }
    if (hasSms) {
      try { await sendSms(to, code); return 'sms'; }
      catch (e) { log.error?.(`[رمز] فشلت الرسالة النصية إلى ${mask}: ${e.message}`); throw new Error('code_send_failed'); }
    }
    // لا مزوّد: الرمز في سجل الخادم فقط، يراه من يدخل الخادم
    log.info?.(`[رمز تحقق] ${String(phone).replace(/[\s-]/g, '')}: ${code} (صالح 10 دقائق، لا مزوّد رسائل بعد)`);
    return 'log';
  }
  // ما يعرضه التطبيق قبل الإرسال: القناة الأولى وهل يُتاح زر «أرسله برسالة نصية»
  return { send, info: { first: preferWhatsapp ? 'whatsapp' : 'sms', sms_button: preferWhatsapp && hasSms } };
}
