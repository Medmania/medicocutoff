/* MedicoCutoff service worker
 *
 * Makes the site installable and usable offline. Two caches:
 *   shell  - the page itself, its stylesheet, the data index and icons
 *   data   - cutoff JSON, cached the first time a filter asks for it
 *
 * Bump VERSION when index.html or styles.css change, so installed copies pick
 * up the new shell instead of serving a stale page forever.
 */
const VERSION = '1be8ba2af2';
const SHELL_CACHE = 'medicocutoff-shell-' + VERSION;
const DATA_CACHE = 'medicocutoff-data-' + VERSION;

const SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './data_index.json',
  './manifest.webmanifest',
  './logo.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // addAll fails the whole install if one file 404s, so add them individually.
    await Promise.all(SHELL_FILES.map(async (url) => {
      try { await cache.add(new Request(url, { cache: 'reload' })); }
      catch (err) { console.warn('[sw] could not precache', url, err); }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, DATA_CACHE]);
    const names = await caches.keys();
    await Promise.all(names.filter((n) => !keep.has(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

const isCutoffFile = (url) => /\/(NEETUG|NEETPG|INICET)_.*\.json$/.test(url.pathname);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch Supabase or Razorpay

  // Navigations: network first so a new deploy is picked up, cache as fallback.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(SHELL_CACHE);
        cache.put('./index.html', fresh.clone());
        return fresh;
      } catch (err) {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('./index.html')) || (await cache.match('./')) ||
          new Response('<h1>Offline</h1><p>Reconnect once to load MedicoCutoff.</p>',
            { headers: { 'Content-Type': 'text/html' } });
      }
    })());
    return;
  }

  // Cutoff data: serve from cache, refresh in the background.
  if (isCutoffFile(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      const cached = await cache.match(req);
      const network = fetch(req).then(async (res) => {
        if (res && res.ok) {
          await cache.put(req, res.clone());
          // Each cutoff file is up to 6 MB; keep the most recent few only, so an
          // installed app cannot quietly grow to 54 MB on the device.
          const keys = await cache.keys();
          if (keys.length > 6) await Promise.all(keys.slice(0, keys.length - 6).map((k) => cache.delete(k)));
        }
        return res;
      }).catch(() => null);
      return cached || (await network) || new Response('[]', { headers: { 'Content-Type': 'application/json' } });
    })());
    return;
  }

  // Stylesheets and scripts: network first, cache as fallback. Cache-first here
  // is what served an old stylesheet for several deploys once the version stopped
  // changing, and a new page with old CSS looks broken in a way nobody can
  // diagnose from the screen.
  const isAsset = /\.(css|js|webmanifest)$/.test(url.pathname);
  if (isAsset) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          const cache = await caches.open(SHELL_CACHE);
          cache.put(req, res.clone());
        }
        return res;
      } catch (err) {
        return (await caches.match(req)) || new Response('', { status: 504 });
      }
    })());
    return;
  }

  // Everything else on this origin: cache first, then network.
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res && res.ok) {
        const cache = await caches.open(SHELL_CACHE);
        cache.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
