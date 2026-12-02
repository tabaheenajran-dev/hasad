// صوت الدلال الطبيعي: المزوّد يُختار من المفاتيح، والنص يُنظَّف، والنتائج المتكررة من الذاكرة، والحد لكل جهة
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { ttsConfig, makeTTS, speakable } from '../server/tts.js';
import { openDb } from '../server/db.js';
import { createApp } from '../server/server.js';
import { seed } from '../server/seed.js';

test('اختيار المزوّد: Azure بصوت سوري افتراضيًا، ولا شيء بلا مفتاح', () => {
  assert.equal(ttsConfig({}).provider, null);
  const a = ttsConfig({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'westeurope' });
  assert.equal(a.provider, 'azure'); assert.equal(a.voice, 'ar-SY-LaithNeural');
  assert.equal(ttsConfig({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'r', OPENAI_API_KEY: 'o', TTS_PROVIDER: 'openai' }).provider, 'openai');
  assert.equal(ttsConfig({ TTS_PROVIDER: 'openai' }).provider, null, 'لا مزوّد بلا مفتاحه');
});

test('تنظيف النص: بلا روابط ولا رموز، والعملات بالكلمات', () => {
  assert.equal(speakable('السعر **$25** للكيس، و 1,000 ل.س رابطه #/feed/3 😀'), 'السعر 25 دولار للكيس، و 1,000 ليرة سورية رابطه');
});

test('الذاكرة والحد: نص مكرر لا يُطلب مرتين، و150 طلبًا (الرد يُقرأ جملًا) لكل جهة في 10 دقائق', async () => {
  let calls = 0, sent;
  const fake = async (url, opt) => { calls++; sent = { url, opt }; return { ok: true, arrayBuffer: async () => new Uint8Array([0xff, 0xf3, 1, 2]).buffer }; };
  const t = makeTTS(ttsConfig({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'westeurope' }), { fetchImpl: fake });
  const a = await t.speak('أهلًا بك في البيزار <script>', 'u1', 0), b = await t.speak('أهلًا بك في البيزار <script>', 'u1', 1);
  assert.equal(calls, 1); assert.deepEqual(a, b);
  assert.match(sent.url, /westeurope\.tts\.speech\.microsoft\.com/); assert.match(sent.opt.body, /ar-SY-LaithNeural/); assert.match(sent.opt.body, /&lt;script/, 'النص مُهرَّب داخل SSML'); assert.doesNotMatch(sent.opt.body, /<script/);
  for (let i = 2; i < 150; i++) await t.speak(`نص ${i}`, 'u1', i);
  await assert.rejects(t.speak('نص أخير', 'u1', 50), { code: 'RATE' });
  assert.ok(await t.speak('نص أخير', 'u2', 50), 'جهة أخرى لا تتأثر');
});

test('مسار الخادم يعيد mp3، ويُبلغ الواجهة بتفعيل الصوت', async () => {
  const db = openDb(); seed(db, Date.now());
  const tts = makeTTS(ttsConfig({ OPENAI_API_KEY: 'x' }), { fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) });
  const srv = createApp(db, { tts, assistant: { key: '' } }); await new Promise((r) => srv.listen(0, r)); after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  assert.deepEqual((await (await fetch(`${base}/api/assistant`)).json()).data.voice, { provider: 'openai' });
  const r = await fetch(`${base}/api/assistant/speak`, { method: 'POST', body: JSON.stringify({ text: 'مرحبا' }) });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/mpeg'); assert.equal((await r.arrayBuffer()).byteLength, 3);
  assert.equal((await fetch(`${base}/api/assistant/speak`, { method: 'POST', body: JSON.stringify({ text: '  ' }) })).status, 400);
});

test('OpenAI: صوت onyx بأسلوب المدرّب الرياضي افتراضيًا', async () => {
  let sent; const fake = async (url, opt) => { sent = JSON.parse(opt.body); return { ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer }; };
  const t = makeTTS(ttsConfig({ OPENAI_API_KEY: 'x' }), { fetchImpl: fake });
  await t.speak('أهلًا', 'u', 0);
  assert.equal(sent.voice, 'onyx'); assert.equal(sent.model, 'gpt-4o-mini-tts'); assert.match(sent.instructions, /sports coach/);
});
