/* TrailCompass app shell. Sensitive sync responses never enter the HTTP cache. */
const CACHE = 'trailcompass-static-1';
const assets = [
  '/',
  '/icon.svg',
  '/manifest.webmanifest',
  ...['summit', 'alex', 'maya', 'sahale', 'maple', 'enchantment'].map((n) => `/photos/${n}.webp`),
];
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      await Promise.all(
        (await caches.keys())
          .filter((k) => k.startsWith('trailcompass-static-') && k !== CACHE)
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'precache') return;
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const urls = [
        ...new Set([
          ...assets,
          ...e.data.urls.filter((s) => s.startsWith(self.location.origin + '/_next/static/')),
        ]),
      ];
      await Promise.allSettled(
        urls.map(async (url) => {
          if (url === '/' || !(await cache.match(url))) await cache.add(url);
        }),
      );
    })(),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request,
    u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== self.location.origin) return;
  if (req.mode === 'navigate' && u.pathname === '/') {
    e.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const offline = await cache.match('/');
        if (!self.navigator.onLine && offline) return offline;
        try {
          const result = await fetch(req, offline ? { signal: AbortSignal.timeout(3000) } : undefined);
          if (result.ok) {
            await cache.put('/', result.clone());
            return result;
          }
          return (await cache.match('/')) || result;
        } catch {
          return (await cache.match('/')) || Response.error();
        }
      })(),
    );
  } else if (u.pathname.startsWith('/_next/static/') || assets.slice(1).includes(u.pathname)) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(CACHE),
          hit = await cache.match(req);
        if (hit) return hit;
        const response = await fetch(req);
        if (response.ok) await cache.put(req, response.clone());
        return response;
      })(),
    );
  }
});
// Browser background sync is best-effort. Where user authentication is required,
// leave the packet on disk for an authenticated foreground retry instead.
function request(r) {
  return new Promise((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
self.addEventListener('sync', (e) => {
  if (e.tag !== 'trail-outbox') return;
  e.waitUntil(
    (async () => {
      const db = await request(indexedDB.open('trailcompass'));
      try {
        const rows = await request(db.transaction('queue').objectStore('queue').getAll());
        for (const row of rows.sort(
          (a, b) =>
            Number(a.action === 'report') - Number(b.action === 'report') || a.session.at - b.session.at,
        )) {
          const res = await fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(row),
          });
          if (!res.ok) throw Error('Retry when connected');
          const reply = await res.json(),
            tx = db.transaction(['queue', 'receipts'], 'readwrite');
          if (reply.beacon) tx.objectStore('receipts').put(reply.beacon, row.id);
          await request(tx.objectStore('queue').delete(row.id));
        }
      } finally {
        db.close();
      }
    })(),
  );
});
