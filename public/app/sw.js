/* UAH Academy app: offline support.
   - The app's own files: fresh from the network when online, from the cache when not.
   - Portfolio pictures: each version has its own address and never changes, so once
     seen they're kept on the device and open instantly, even offline.
   - The portfolio list and account: network first, the last copy when offline.
   Private copies are cleared when someone logs out or deletes their account. */
const VERSION = 'uah-app-1.60.0';
const SHELL = VERSION + '-shell';
const PRIVATE = 'uah-private';
const SHELL_FILES = [
  './', 'index.html', 'app.css', 'app.js', 'lessons.json', 'sideshoots.json', 'manifest.webmanifest', 'galleries.webmanifest',
  'icons/icon-192.png', 'icons/favicon-32.png', 'img/welcome.webp', 'img/logo-cream.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.endsWith('-shell') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'clear-private') event.waitUntil(caches.delete(PRIVATE));
});

function networkFirst(request, cacheName, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const fromCache = () => caches.open(cacheName).then((c) => c.match(request, { ignoreSearch: cacheName === SHELL }));
    const timer = timeoutMs ? setTimeout(() => {
      fromCache().then((hit) => { if (hit && !settled) { settled = true; resolve(hit); } });
    }, timeoutMs) : null;
    fetch(request).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(cacheName).then((c) => c.put(request, copy)).catch(() => {});
      }
      if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
    }).catch(() => {
      fromCache().then((hit) => {
        if (!settled) { settled = true; clearTimeout(timer); resolve(hit || Response.error()); }
      });
    });
  });
}

function cacheFirst(request, cacheName) {
  return caches.open(cacheName).then((c) => c.match(request).then((hit) => hit || fetch(request).then((res) => {
    if (res && res.ok) c.put(request, res.clone()).catch(() => {});
    return res;
  })));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  if (/^\/api\/portfolio\/image\/\d+\/(thumb|full)$/.test(path)) {
    event.respondWith(cacheFirst(req, PRIVATE));
    return;
  }
  if (path === '/api/portfolio' || path === '/api/auth/me' || path === '/api/lessons/progress' || /^\/api\/portfolio\/pieces\/\d+$/.test(path)) {
    event.respondWith(networkFirst(req, PRIVATE));
    return;
  }
  if (path.startsWith('/app/')) {
    event.respondWith(networkFirst(req, SHELL, 4000));
  }
});
