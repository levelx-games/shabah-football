// بيخلي اللعبة تفتح فورًا من الكاش لو السيرفر كان نايم، وبنجيب النسخة الجديدة لو السيرفر صاحي
const CACHE = 'shabah-v1';
self.addEventListener('install', e => { self.skipWaiting(); });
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
  if (u.origin !== location.origin) return;
  if (u.pathname === '/sw.js' || u.pathname === '/health') return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r && r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
    if (hit) {
      const fresh = await Promise.race([net, new Promise(z => setTimeout(() => z(null), 1200))]);
      return fresh || hit;
    }
    const r = await net;
    return r || new Response('offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  })());
});
