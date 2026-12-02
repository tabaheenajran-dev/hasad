import { speechText } from '../public/speechnorm.js';
// صوت «الدلال» الطبيعي: تحويل الرد إلى كلام بصوت بشري من مزوّد خارجي، بدل صوت المتصفح الآلي.
// يُختار المزوّد من متغيرات البيئة (المفاتيح يكتبها المسؤول على الخادم فقط):
//   Azure:      AZURE_SPEECH_KEY + AZURE_SPEECH_REGION [+ TTS_VOICE، الافتراضي ar-SY-LaithNeural: صوت رجل بلهجة سورية]
//   OpenAI:     OPENAI_API_KEY [+ TTS_VOICE، الافتراضي onyx بأسلوب «المدرّب الرياضي» الذي اختاره صاحب المنصة؛ TTS_STYLE لأسلوب آخر]
//   ElevenLabs: ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID
//   TTS_PROVIDER=azure|openai|elevenlabs لتحديد واحد إن وُجد أكثر من مفتاح.
// بلا مفتاح: enabled=false، وتبقى الواجهة على صوت المتصفح.
import { createHash } from 'node:crypto';

const T = (s) => String(s ?? '').trim();
const xml = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

// أسلوب «المدرّب الرياضي» من openai.fm مع صوت onyx، مكيّفًا لدلّال السوق
const STYLE = `Voice: deep, strong and full of energy, like a motivating sports coach — confident and encouraging, never shouting.
Tone: upbeat, warm and decisive; you believe in the deal and want the listener to win.
Delivery: punchy and clear, short sentences with brief pauses before key numbers and prices; stress the important word.
Language: Arabic with a light Levantine (Syrian) accent, like «الدلال», a trusted market broker from Manbij talking to a customer.`;
// أصوات فريق البيزار: لكل عضو صوت. يمكن تغيير أي صوت بـ TTS_VOICE_SEC / TTS_VOICE_VET / TTS_VOICE_AGRI / TTS_VOICE_DALLAL
// (وفي ElevenLabs: ELEVENLABS_VOICE_ID_SEC ...). الدلال يبقى على الصوت القديم نفسه.
const DEF = { azure: { sec: 'ar-SY-AmanyNeural', vet: 'ar-LB-RamiNeural', agri: 'ar-JO-TaimNeural' }, openai: { sec: 'coral', vet: 'ash', agri: 'echo' } };
const PROSODY = { sec: 'rate="-2%"', vet: 'rate="-6%" pitch="-4%"', agri: 'rate="-2%" pitch="+4%"', dallal: 'rate="-4%"' };
const STYLES = {
  sec: `Voice: warm, friendly young woman, a polite receptionist. Tone: welcoming and helpful, smiling. Delivery: clear, gentle, medium pace.
Language: Arabic with a natural Levantine (Syrian, Damascene) accent.`,
  vet: `Voice: calm, reassuring male veterinarian in his forties. Tone: kind, confident, caring about the animals and the farmer. Delivery: steady and clear, slight pauses before doses and warnings.
Language: Arabic with a natural Levantine (Syrian) accent.`,
  agri: `Voice: energetic, practical male agricultural engineer. Tone: friendly and down-to-earth, like advising a farmer in his field. Delivery: lively but clear.
Language: Arabic with a natural Levantine (Syrian) rural accent.`,
};
export function voiceFor(cfg, member) {
  const m = ['sec', 'vet', 'agri'].includes(member) ? member : 'dallal', env = cfg.env || {}, up = m.toUpperCase();
  if (m === 'dallal') return { voice: cfg.voice, style: T(env.TTS_STYLE) || STYLE, prosody: PROSODY.dallal };
  const voice = T(env[`TTS_VOICE_${up}`]) || (cfg.provider === 'elevenlabs' ? T(env[`ELEVENLABS_VOICE_ID_${up}`]) || cfg.voice : DEF[cfg.provider]?.[m] || cfg.voice);
  return { voice, style: STYLES[m], prosody: PROSODY[m] };
}
export function ttsConfig(env = process.env) {
  const has = { azure: T(env.AZURE_SPEECH_KEY) && T(env.AZURE_SPEECH_REGION), openai: T(env.OPENAI_API_KEY), elevenlabs: T(env.ELEVENLABS_API_KEY) && T(env.ELEVENLABS_VOICE_ID) };
  const want = T(env.TTS_PROVIDER).toLowerCase();
  const provider = want && has[want] ? want : ['azure', 'openai', 'elevenlabs'].find((p) => has[p]) || null;
  const voice = T(env.TTS_VOICE) || (provider === 'azure' ? 'ar-SY-LaithNeural' : provider === 'openai' ? 'onyx' : T(env.ELEVENLABS_VOICE_ID));
  return { provider, voice, env };
}

// يجهّز النص للقراءة: بلا روابط ولا رموز، والعملات بالكلمات، وبحد أقصى للطول
// إعدادات الطبيعية في ElevenLabs قابلة للضبط من .env (ثبات أقل = تعبير أكثر)
// سرعة الكلام لكل عضو (0.7 إلى 1.2): المهندس افتراضيًا أبطأ قليلًا لأن صوته سريع بطبعه
const SPEED = { sec: 1, vet: 1, agri: 0.88, dallal: 1 };
function speedOf(env, member) { const m = ['sec', 'vet', 'agri'].includes(member) ? member : 'dallal', v = parseFloat(env[`ELEVENLABS_SPEED_${m.toUpperCase()}`] ?? env.ELEVENLABS_SPEED); return Number.isFinite(v) && v >= 0.7 && v <= 1.2 ? v : SPEED[m]; }
const num = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 && n <= 1 ? n : d; };
export function speakable(text) {
  return speechText(T(text), 1500);
}

export function makeTTS(cfg = ttsConfig(), { fetchImpl = fetch } = {}) {
  const cache = new Map(), hits = new Map();
  const key = (t, m) => createHash('sha256').update(`${cfg.provider}:${voiceFor(cfg, m).voice}:${m || 'dallal'}:${t}`).digest('hex');
  async function synth(text, member) {
    const { provider, env } = cfg, { voice, style, prosody } = voiceFor(cfg, member);
    let r;
    if (provider === 'azure') {
      const ssml = `<speak version="1.0" xml:lang="${xml(voice.slice(0, 5))}" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts"><voice name="${xml(voice)}"><prosody ${prosody}>${xml(text)}</prosody></voice></speak>`;
      r = await fetchImpl(`https://${T(env.AZURE_SPEECH_REGION)}.tts.speech.microsoft.com/cognitiveservices/v1`, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': T(env.AZURE_SPEECH_KEY), 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'albizar' }, body: ssml });
    } else if (provider === 'openai') {
      r = await fetchImpl('https://api.openai.com/v1/audio/speech', { method: 'POST', headers: { authorization: `Bearer ${T(env.OPENAI_API_KEY)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: T(env.TTS_MODEL) || 'gpt-4o-mini-tts', voice, input: text, response_format: 'mp3', instructions: style }) });
    } else if (provider === 'elevenlabs') {
      r = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`, { method: 'POST', headers: { 'xi-api-key': T(env.ELEVENLABS_API_KEY), 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: T(env.ELEVENLABS_MODEL) || 'eleven_multilingual_v2', voice_settings: { stability: num(env.ELEVENLABS_STABILITY, 0.45), similarity_boost: num(env.ELEVENLABS_SIMILARITY, 0.8), style: num(env.ELEVENLABS_STYLE, 0.2), use_speaker_boost: true, speed: speedOf(env, member) } }) });
    } else throw Object.assign(new Error('no provider'), { code: 'TTS_OFF' });
    if (!r.ok) throw Object.assign(new Error(`TTS ${provider} ${r.status}`), { code: 'TTS_FAIL' });
    return Buffer.from(await r.arrayBuffer());
  }
  return {
    enabled: !!cfg.provider, provider: cfg.provider, voice: cfg.voice,
    // يعيد الصوت mp3. حد: 40 طلبًا لكل جهة في 10 دقائق، والنتائج المتكررة من الذاكرة بلا تكلفة
    async speak(text, who, now = Date.now(), member = 'dallal') {
      const t = speakable(text);
      if (!t) throw Object.assign(new Error('empty'), { code: 'INVALID' });
      const h = (hits.get(who) || []).filter((x) => now - x < 600_000);
      if (h.length >= 150) throw Object.assign(new Error('rate'), { code: 'RATE' });
      hits.set(who, [...h, now]);
      const k = key(t, member);
      if (cache.has(k)) { const v = cache.get(k); cache.delete(k); cache.set(k, v); return v; }
      const audio = await synth(t, member);
      cache.set(k, audio); if (cache.size > 300) cache.delete(cache.keys().next().value);
      return audio;
    },
  };
}
