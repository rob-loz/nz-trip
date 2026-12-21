// Keeps the app itself on the phone so it opens without reception.
// Trip details and weather are saved separately by app.js.
var CACHE = 'nz-trip-v2';
var SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'overpass-latin-wght-normal.woff2', 'overpass-latin-ext-wght-normal.woff2'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  // Other rob-loz.github.io apps share this origin, so only clear this app's own old caches.
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('nz-trip-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Network first for updates, but give up after 3 seconds so patchy reception doesn't hang the app.
  e.respondWith(caches.open(CACHE).then(function (c) {
    var cached = c.match(e.request, { ignoreSearch: true });
    var net = fetch(e.request).then(function (r) { if (r.ok) c.put(url.origin + url.pathname, r.clone()); return r; });
    var slow = new Promise(function (ok) { setTimeout(ok, 3000); }).then(function () { return cached; }).then(function (hit) { return hit || net; });
    return Promise.race([net, slow]).catch(function () { return cached.then(function (hit) { return hit || (e.request.mode === 'navigate' ? c.match('index.html') : Response.error()); }); });
  }));
});
