// Service Worker mínimo para hacer la app instalable.
// data/*.json e index.html son siempre network-first (nunca cacheados)
// para que los chicos vean las rutinas actualizadas.

const CACHE = "casi-static-v14";
const STATIC = [
  "./cargar.html",
  "./assets/app.css?v=14",
  "./assets/firebase.js",
  "./assets/render.js",
  "./assets/logo-casi.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/apple-touch-icon.png",
  "./manifest.json"
];

// CSS y JS: network-first (frescos siempre que haya conexión)
function esCSSoJS(url) {
  const p = new URL(url).pathname;
  return p.endsWith(".css") || p.endsWith(".js");
}

// Rutas que NUNCA se cachean (siempre van a la red)
function esNetworkOnly(url) {
  const u = new URL(url);
  return u.pathname.includes("/data/") ||
         u.pathname.endsWith("index.html") ||
         u.pathname.endsWith("cargar.html") ||
         u.pathname.endsWith("/");
}

self.addEventListener("install", ev => {
  ev.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.all(
        STATIC.map(url => c.put(url, fetch(new Request(url, { cache: "reload" })).then(r => r)))
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", ev => {
  ev.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", ev => {
  if (ev.request.method !== "GET") return;

  // Network-only para datos y página principal
  if (esNetworkOnly(ev.request.url)) {
    ev.respondWith(
      fetch(new Request(ev.request, { cache: "no-cache" })).catch(() =>
        ev.request.url.includes("index.html") || new URL(ev.request.url).pathname.endsWith("/")
          ? caches.match("./index.html")
          : ev.request.url.includes("cargar.html")
            ? caches.match("./cargar.html")
            : Response.error()
      )
    );
    return;
  }

  // Network-first para CSS y JS; cache como fallback offline
  if (esCSSoJS(ev.request.url)) {
    ev.respondWith(
      fetch(new Request(ev.request, { cache: "no-cache" })).then(res => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(ev.request, clone));
        }
        return res;
      }).catch(() => caches.match(ev.request))
    );
    return;
  }

  // Cache-first para imágenes e íconos
  ev.respondWith(
    caches.match(ev.request).then(cached => {
      if (cached) return cached;
      return fetch(ev.request).then(res => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(ev.request, clone));
        }
        return res;
      });
    })
  );
});
