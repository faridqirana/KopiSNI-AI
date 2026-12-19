// Service worker: aplikasi bisa dibuka tanpa internet setelah dibuka sekali.
const CACHE = 'kopisni-v10';
const INTI = ['./', 'index.html', 'app.js', 'seg.js', 'manifest.webmanifest',
              'icons/icon-192.png', 'icons/icon-512.png', 'model/labels.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(INTI)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const besar = url.pathname.endsWith('.onnx') || url.hostname === 'cdn.jsdelivr.net';
  if (besar) {
    // model & runtime: ambil dari cache dulu (file besar, jarang berubah)
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const ada = await c.match(req);
      if (ada) return ada;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
  } else if (url.origin === self.location.origin) {
    // halaman & kode: coba internet dulu supaya dapat versi terbaru
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const salinan = res.clone(); caches.open(CACHE).then((c) => c.put(req, salinan)); }
      return res;
    }).catch(() => caches.match(req)));
  }
});
