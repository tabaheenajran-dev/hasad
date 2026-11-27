// قراءة مدة الفيديو من الملف نفسه، دون مكتبات. الخادم لا يثق بما يقوله المتصفح عن المدة.
import { openSync, readSync, closeSync, fstatSync } from 'node:fs';

// MP4 و MOV: صناديق متتالية. المدة في moov ← mvhd، وقد يكون moov آخر الملف كما في تصوير الهواتف
function mp4Seconds(fd, total) {
  const buf = Buffer.alloc(16), at = (pos, n) => (readSync(fd, buf, 0, n, pos) === n ? buf : null);
  const walk = (start, end, want) => {
    for (let pos = start, guard = 0; pos + 8 <= end && guard < 10_000; guard++) {
      const h = at(pos, 8); if (!h) return null;
      let size = h.readUInt32BE(0), head = 8; const type = h.toString('latin1', 4, 8);
      if (size === 1) { const x = at(pos + 8, 8); if (!x) return null; size = Number(x.readBigUInt64BE(0)); head = 16; }
      else if (size === 0) size = end - pos;
      if (size < head) return null;
      if (type === want) return { body: pos + head, end: Math.min(pos + size, end) };
      pos += size;
    }
    return null;
  };
  const moov = walk(0, total, 'moov'); if (!moov) return null;
  const mvhd = walk(moov.body, moov.end, 'mvhd'); if (!mvhd) return null;
  const v = at(mvhd.body, 1); if (!v) return null;
  if (v[0] === 1) { const b = Buffer.alloc(28); if (readSync(fd, b, 0, 28, mvhd.body + 4) !== 28) return null; const ts = b.readUInt32BE(16); return ts ? Number(b.readBigUInt64BE(20)) / ts : null; }
  const b = Buffer.alloc(16); if (readSync(fd, b, 0, 16, mvhd.body + 4) !== 16) return null;
  const ts = b.readUInt32BE(8); return ts ? b.readUInt32BE(12) / ts : null;
}
// WEBM: عنصر المدة (4489) في رأس الملف، ووحدته حسب TimecodeScale (2AD7B1) وافتراضها ميلي ثانية
function webmSeconds(fd, total) {
  const n = Math.min(total, 262_144), b = Buffer.alloc(n); if (readSync(fd, b, 0, n, 0) !== n) return null;
  let scale = 1_000_000; const s = b.indexOf(Buffer.from([0x2a, 0xd7, 0xb1]));
  if (s >= 0 && b[s + 3] >= 0x81 && b[s + 3] <= 0x88) { const len = b[s + 3] & 0x0f; if (s + 4 + len <= n) scale = Number(b.readUIntBE(s + 4, Math.min(len, 6))); }
  for (let i = b.indexOf(Buffer.from([0x44, 0x89])); i >= 0 && i + 11 <= n; i = b.indexOf(Buffer.from([0x44, 0x89]), i + 1)) {
    const d = b[i + 2] === 0x88 ? b.readDoubleBE(i + 3) : b[i + 2] === 0x84 ? b.readFloatBE(i + 3) : null;
    if (d != null && Number.isFinite(d) && d > 0) return (d * scale) / 1e9;
  }
  return null;
}
export function videoSeconds(file, mime) {
  let fd;
  try { fd = openSync(file, 'r'); const total = fstatSync(fd).size; const s = mime === 'video/webm' ? webmSeconds(fd, total) : mp4Seconds(fd, total); return Number.isFinite(s) && s > 0 ? s : null; }
  catch { return null; }
  finally { if (fd != null) closeSync(fd); }
}
