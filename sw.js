/* EsSalud Estudio · service worker: guarda la app completa para usarla sin internet */
const VERSION = 'essalud-2026-11-30-1f2de4d041';
const FILES = ["./", "index.html", "app.js", "manifest.webmanifest", "data/anat.json", "data/bioq.json", "data/cardio.json", "data/catalogo.json", "data/cirgen.json", "data/cirped.json", "data/derma.json", "data/emerg.json", "data/endo.json", "data/epi.json", "data/estad.json", "data/etica.json", "data/farma.json", "data/fisio.json", "data/gastro.json", "data/geren.json", "data/gine.json", "data/hemato.json", "data/infecto.json", "data/micro.json", "data/nefro.json", "data/neo.json", "data/neumo.json", "data/neuro.json", "data/neurocx.json", "data/obst.json", "data/oftal.json", "data/orl.json", "data/ped.json", "data/psiq.json", "data/reuma.json", "data/sp.json", "data/torax.json", "data/trauma.json", "data/tyq.json", "data/uro.json", "icons/apple-touch-icon.png", "icons/favicon-32.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png"];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('essalud-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(r, { ignoreSearch: true }).then(hit => hit || fetch(r).then(res => {
    if (res.ok) c.put(r, res.clone());
    return res;
  }).catch(() => r.mode === 'navigate' ? c.match('./index.html') : Response.error()))));
});
