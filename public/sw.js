// عامل الخدمة: يحفظ هيكل التطبيق ليفتح دون اتصال. بيانات السوق والأرصدة لا تُحفظ أبدًا، فهي من الخادم فقط.
const CACHE = 'hasad-shell-v82';
const SHELL = ['/', '/style.css', '/app.js', '/speechnorm.js', '/vendor/qrcode.js', '/manifest.webmanifest', '/icons/icon-192.png',
  '/assets/noto-arabic-regular.ttf', '/assets/noto-arabic-bold.ttf', '/assets/aref-ruqaa-bold.woff2', '/assets/hero.webp'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/media/')) return; // الطلبات والبيانات تذهب إلى الخادم مباشرة
  // الشبكة أولًا ليصل التحديث فورًا، والنسخة المحفوظة عند انقطاع الاتصال
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request).then((m) => m || (e.request.mode === 'navigate' ? caches.match('/') : Response.error()))));
});
