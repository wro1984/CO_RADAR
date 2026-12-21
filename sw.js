/* Radar CO — service worker (escopo /CO_RADAR/).
 * Outros apps moram no mesmo endereço (wro1984.github.io): este só mexe nos caches que começam com "co-radar-v".
 * O dados.json NÃO passa por aqui: vem do Worker da Cloudflare (outro endereço) e o app guarda a cópia cifrada sozinho. */
const VERSION = '2.5.0';
const CACHE = 'co-radar-v' + VERSION;
const CORE = ['./', 'index.html', 'app.js', 'cripto.js', 'radar.js', 'config.js', 'estilo.css', 'leaflet.js', 'leaflet.css', 'mapa-base.js', 'municipios.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('co-radar-v') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const escopo = new URL(self.registration.scope).pathname;
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(escopo)) return;
  // rede primeiro (o app sempre atualizado); sem rede, a última cópia
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true, cacheName: CACHE })
    .then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html', { cacheName: CACHE }) : Response.error()))));
});
