/* Checkpoint service worker.
 * Goal: the desk app opens and works with no connection after it has been opened once online.
 *  - Built assets (/_next/static, icons): cache-first (they are content-hashed, so safe).
 *  - Pages: network-first, falling back to the last copy, then to the desk page.
 *  - Supabase and every other cross-origin request: never touched (data is handled by the app's own queue).
 * Bump CACHE when this file's logic changes.
 */
const CACHE = 'checkpoint-v1'; // keep in sync with src/components/RegisterSW.tsx

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }))
    );
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
          return res;
        })
        .catch(() =>
          caches.match(req, { ignoreVary: true }).then((hit) => hit || caches.match('/desk', { ignoreVary: true }) || caches.match('/', { ignoreVary: true }))
            .then((hit) => hit || new Response('Offline, and this page was never opened online on this device.', { status: 503, headers: { 'Content-Type': 'text/plain' } }))
        )
    );
  }
});
