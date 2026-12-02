// تحويل كلام الزبون (تسجيل من الميكروفون) إلى نص على الخادم، بخدمة تفهم اللهجة الشامية أفضل من متصفح الجوال،
// وتعمل على الآيفون أيضًا. المزوّد: ElevenLabs Scribe بنفس مفتاح الأصوات (يحتاج صلاحية Speech to Text في المفتاح).
const T = (v) => String(v ?? '').trim();
export function sttConfig(env = process.env) {
  const key = T(env.ELEVENLABS_API_KEY), model = T(env.STT_MODEL) || 'scribe_v2';
  return { enabled: !!key && T(env.STT_PROVIDER) !== 'off', key, model };
}
const TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac' };
export function makeSTT(cfg = sttConfig(), { fetchImpl = fetch } = {}) {
  const hits = new Map();
  return {
    enabled: cfg.enabled,
    // يقرأ جسم الطلب كاملًا (حد 3 ميغابايت ≈ دقيقة كلام) ويرجع النص
    async fromRequest(req, who, now = Date.now()) {
      if (!cfg.enabled) throw Object.assign(new Error('تحويل الكلام غير مفعّل'), { code: 'UNAVAILABLE', status: 503 });
      const h = (hits.get(who) || []).filter((x) => now - x < 3600_000);
      if (h.length >= 120) throw Object.assign(new Error('وصلت حد التسجيلات بالساعة. اكتب سؤالك أو جرّب بعد شوي.'), { code: 'RATE_LIMIT', status: 429 });
      hits.set(who, [...h, now]);
      const type = T(req.headers['content-type']).split(';')[0].toLowerCase();
      if (!TYPES[type]) throw Object.assign(new Error('صيغة التسجيل غير مدعومة'), { code: 'INVALID', status: 400 });
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 3_000_000) throw Object.assign(new Error('التسجيل طويل جدًا'), { code: 'TOO_LARGE', status: 413 }); chunks.push(c); }
      if (size < 800) return { text: '' };
      return { text: await this.transcribe(Buffer.concat(chunks), type) };
    },
    async transcribe(buf, type) {
      const fd = new FormData();
      fd.append('model_id', cfg.model); fd.append('language_code', 'ara'); fd.append('tag_audio_events', 'false');
      fd.append('file', new Blob([buf], { type }), `voice.${TYPES[type] || 'webm'}`);
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 30_000);
      try {
        const r = await fetchImpl('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': cfg.key }, body: fd, signal: ctl.signal });
        if (!r.ok) { const e = new Error(`stt ${r.status}`); e.status = 502; e.code = 'UPSTREAM'; throw e; }
        const j = await r.json();
        return T(j.text).replace(/\s+/g, ' ').slice(0, 2000);
      } finally { clearTimeout(timer); }
    },
  };
}
