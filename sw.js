const CACHE_NAME = 'copypaste-p2p-v4';
const ASSETS = [
  './',
  './index.html',
  './sandbox.html',
  './style.css',
  './manifest.json',
  './js/main.js',
  './js/sandboxRunner.js',
  './js/crypto/e2ee.js',
  './js/net/binaryProtocol.js',
  './js/net/mesh.js',
  './js/net/transferQueue.js',
  './js/storage/vaultDb.js',
  './js/ui/domHelpers.js',
  './js/utils/contentClassifier.js',
  './js/utils/zipBuilder.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && e.request.url.startsWith(self.location.origin)) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
