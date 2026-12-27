// Guarda a casca do app para abrir sem internet. Os dados vêm sempre da API.
const CACHE = 'painel-dev-v2';
const CASCA = ['./', 'estilo.css', 'app.js', 'manifest.webmanifest', 'icons/192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith('painel-dev-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) {
      const copia = r.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copia)));
    }
    return r;
  }).catch(async () => (await caches.match(e.request)) ?? Response.error()));
});
