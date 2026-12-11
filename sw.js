/* Cine: funciona sin conexión con lo último que se vio. Datos: primero la red. Carteles: primero la caché. */
const V = "cine-v35";
const CASCARA = ["./", "index.html", "app.css?v=34", "app.js?v=34", "manifest.webmanifest", "iconos/icono-180.png?v=2", "iconos/icono-192.png?v=2"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(CASCARA.map(u => new Request(u, { cache: "reload" }))))); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== "cine-img").map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (u.hostname === "images.justwatch.com" || u.hostname === "fonts.gstatic.com") {
    e.respondWith(caches.open("cine-img").then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok || r.type === "opaque") c.put(e.request, r.clone()); return r; })));
    return;
  }
  if (u.origin !== location.origin && u.hostname !== "fonts.googleapis.com") return;
  // red primero (datos y código siempre al día); sin red, lo guardado
  // no-cache: pregunta siempre a GitHub si hay versión nueva (si no, el navegador sirve hasta 10 min la vieja)
  e.respondWith(fetch(e.request.url, { cache: "no-cache" }).then(r => { if (r.ok) { const copia = r.clone(), k = u.pathname.includes("/datos/") ? new Request(u.origin + u.pathname) : e.request; caches.open(V).then(c => c.put(k, copia)); } return r; })
    .catch(() => caches.match(u.pathname.includes("/datos/") ? new Request(u.origin + u.pathname) : e.request, { ignoreSearch: true })));
});
