/* عامل الخدمة: تحديث فوري للملفات من الشبكة، ونسخة محفوظة للعمل بدون إنترنت. */
const CACHE = 'customs-dept-v100';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/schema.js',
  './js/store.js',
  './js/onboarding.js',
  './js/calc.js',
  './js/sync.js',
  './js/docs-store.js',
  './js/certificate-qr.js',
  './js/acid-autofill.js',
  './js/certificate-audit.js',
  './js/inbound-audit.js',
  './js/deadline-calendar.js',
  './js/exchange-rate.js',
  './js/ui.js',
  './js/bulk-delete.js',
  './js/views/dashboard.js',
  './js/views/shipments.js',
  './js/views/shipment-links.js',
  './js/views/nafeza-import.js',
  './js/nafeza.js',
  './js/views/inbounds.js',
  './js/views/boms.js',
  './js/views/outbounds.js',
  './js/views/costs.js',
  './js/views/hs.js',
  './js/views/offices.js',
  './js/views/subsidy.js',
  './js/views/certificate-review.js',
  './js/views/query.js',
  './js/views/reports.js',
  './js/views/settings.js',
  './vendor/xlsx.full.min.js',
  './vendor/qrcode-generator.min.js',
  './vendor/jsQR.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('customs-dept-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isPage = req.mode === 'navigate' || /\.(html|js|css|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/');
  if (isPage) {
    // الشبكة أولًا حتى تظهر أي تحديثات فورًا، والنسخة المحفوظة عند انقطاع الإنترنت.
    event.respondWith(
      fetch(new Request(req, { cache: 'reload' })).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
