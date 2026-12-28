/* =====================================================================
   Service Worker: Spieldateien immer zuerst aus dem Netz, der Cache ist nur
   der Rückfall ohne Verbindung. Icons und Three.js kommen zuerst aus dem Cache.
   Neue Datei in js/? Hier in APP eintragen (node tests/pwa.mjs prüft das).
   ===================================================================== */
const CACHE_VERSION = 'v6';
const PREFIX = 'schlammkriecher-', CACHE = PREFIX + CACHE_VERSION;   // *.github.io teilt sich den Speicher mit anderen Projekten, daher der Vorsatz

const APP = [
  './', './index.html', './style.css', './manifest.json',
  './js/audio.js', './js/config.js', './js/dirt.js', './js/effects.js', './js/forest.js', './js/forst.js', './js/geo.js', './js/ground.js', './js/haptics.js', './js/hub.js',
  './js/main.js', './js/cuts.js', './js/foot.js', './js/harvest.js', './js/maps.js', './js/mudpatch.js', './js/parts.js', './js/physics.js', './js/player.js', './js/progress.js', './js/props.js', './js/sky.js', './js/taiga.js', './js/taigalook.js', './js/textures.js', './js/track.js', './js/trailer.js', './js/ui.js', './js/ural.js', './js/woodlook.js',
  './js/vehicles.js', './js/water.js', './js/world.js', './js/yard.js', './js/yardlook.js',
];
/* Darf beim Einrichten fehlen und wird sonst beim nächsten Laden nachgeholt */
const EXTRA = [
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
  'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js',   // wie in der Import-Map
];
const CDN = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];
const SCOPE = new URL('./', self.location.href), ICONS = new URL('./icons/', SCOPE).href;

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(APP.map(u => new Request(u, { cache: 'no-cache' })));
    await Promise.allSettled(EXTRA.map(u => cache.add(u)));
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const find = async key => (await caches.open(CACHE)).match(key, { ignoreVary: true });
/* Ein voller Speicher darf das Laden nicht stören */
const keep = async (key, res) => { try { await (await caches.open(CACHE)).put(key, res); } catch (_) {} };

/* 'no-cache' fragt immer beim Server nach: GitHub Pages erlaubt dem Browser sonst 10 Minuten lang die alte Datei */
async function networkFirst(e, key) {
  let res = null, err = null;
  try { res = await fetch(e.request, { cache: 'no-cache' }); } catch (x) { err = x; }
  if (res && res.status === 200) { e.waitUntil(keep(key, res.clone())); return res; }
  if (res && res.status < 500) return res;                       // 404 und Umleitungen ehrlich weitergeben
  const old = await find(key) || (e.request.mode === 'navigate' && await find(SCOPE.href));
  if (old) return old;
  if (res) return res;
  throw err;
}
async function cacheFirst(e, key) {
  const old = await find(key); if (old) return old;
  const res = await fetch(e.request);
  if (res.status === 200) e.waitUntil(keep(key, res.clone()));
  return res;
}

self.addEventListener('fetch', e => {
  const { request } = e; if (request.method !== 'GET') return;
  const url = new URL(request.url); if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  const key = url.origin + url.pathname;                         // ohne ?… und #…, sonst sammeln sich Kopien an
  if (key.startsWith(ICONS) || CDN.includes(url.hostname)) e.respondWith(cacheFirst(e, key));
  else if (key.startsWith(SCOPE.href)) e.respondWith(networkFirst(e, key));
});
