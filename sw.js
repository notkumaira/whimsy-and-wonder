const CACHE = "ww-admin-shell-v1";
const SHELL = ["/admin.html", "/offline.html", "/manifest.webmanifest", "/admin-icon.svg"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API responses, authentication requests, customer data or uploads.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/.netlify/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok && (url.pathname === "/admin.html" || url.pathname === "/")) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put("/admin.html", copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("/admin.html");
          return cached || caches.match("/offline.html");
        })
    );
    return;
  }

  if (SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request))
    );
  }
});