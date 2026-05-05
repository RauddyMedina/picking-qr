// IMPORTANTE: bumpea APP_VERSION en cada deploy para invalidar el caché viejo
// (también debe coincidir con APP_VERSION en index.html)
var APP_VERSION = 'v2026-05-05-1';
var CACHE_NAME  = 'picking-qr-' + APP_VERSION;

// Solo cacheamos assets externos versionados (URLs estables) — NO el index.html
var STATIC_ASSETS = [
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap',
  'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'
];

self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.addAll(STATIC_ASSETS).catch(function() { return null; });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(names) {
      return Promise.all(
        names.filter(function(n) { return n !== CACHE_NAME; })
             .map(function(n) { return caches.delete(n); })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

// Mensaje desde el frontend para forzar update inmediato
self.addEventListener('message', function(event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function(event) {
  var req = event.request;
  var url = new URL(req.url);

  // Nunca cachear llamadas a GAS (siempre fresco)
  if (url.hostname === 'script.google.com' || url.hostname === 'script.googleusercontent.com') {
    event.respondWith(fetch(req));
    return;
  }

  // NETWORK-FIRST para navegación / HTML: siempre buscamos versión nueva
  var isNav  = req.mode === 'navigate';
  var isHtml = req.destination === 'document' ||
               (req.headers.get('accept') || '').indexOf('text/html') !== -1;

  if (isNav || isHtml) {
    event.respondWith(
      fetch(req).then(function(response) {
        if (response && response.ok) {
          var clone = response.clone();
          caches.open(CACHE_NAME).then(function(cache) { cache.put(req, clone); });
        }
        return response;
      }).catch(function() {
        return caches.match(req).then(function(cached) {
          return cached || caches.match('./index.html') || caches.match('./');
        });
      })
    );
    return;
  }

  // CACHE-FIRST para assets estáticos (CDN libs ya tienen URL versionada)
  event.respondWith(
    caches.match(req).then(function(cached) {
      return cached || fetch(req).then(function(response) {
        if (response && response.ok && response.type !== 'opaque') {
          var clone = response.clone();
          caches.open(CACHE_NAME).then(function(cache) { cache.put(req, clone); });
        }
        return response;
      });
    })
  );
});
