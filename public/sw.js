// بيخلي اللعبة تفتح فورًا من الكاش (شاشة البداية) وبعدين توصل بالسيرفر.
// الصفحة نفسها بنجيبها من الشبكة الأول (1.2 ثانية)، ولو السيرفر نايم بنعرض النسخة المحفوظة.
const CACHE = 'shabah-v3';
const CDN3 = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png',
  '/icon-512-maskable.png', '/apple-touch-icon.png', '/GLTFLoader.js', '/crests.png', '/leagues.png', '/ball.glb'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(u => c.add(u).catch(() => {})));
    await c.add(new Request(CDN3, { mode: 'no-cors' })).catch(() => {});
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.pathname === '/sw.js' || u.pathname === '/health') return;

  // فتح الصفحة: الشبكة الأول، والكاش لو الشبكة اتأخرت أو السيرفر نايم
  const isNav = req.mode === 'navigate' || u.pathname === '/manifest.webmanifest';
  if (isNav) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = (await c.match(u.pathname, { ignoreSearch: true })) || (await c.match('/index.html'));
      const net = fetch(req).then(r => { if (r && r.ok) c.put(req.mode === 'navigate' ? '/' : u.pathname, r.clone()); return r; }).catch(() => null);
      if (hit) {
        const fresh = await Promise.race([net, new Promise(z => setTimeout(() => z(null), 1200))]);
        return fresh || hit;
      }
      return (await net) || new Response('offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
    })());
    return;
  }

  // باقي الملفات (شعارات، موديلات، three.js): من الكاش فورًا مع تحديث في الخلفية
  if (u.origin !== location.origin && u.href !== CDN3) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response('offline', { status: 503 });
  })());
});
