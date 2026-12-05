const CACHE = "ww-app-shell-v6";
const SHELL = ["/", "/account.html", "/offline.html", "/manifest.webmanifest", "/shop.webmanifest", "/app-icon.png"];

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
      .then(keys => Promise.all(keys.filter(key => key.startsWith("ww-admin-") && key !== CACHE).map(key => caches.delete(key))))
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
          return response;
        })
        .catch(async () => {
          return (await caches.match(request)) || (await caches.match("/offline.html"));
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

// Order alerts for the admin app. The push itself is empty; fetch the details so the alert says who ordered.
self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let title = "New order", body = "A new order has come through.";
    try {
      const r = await fetch("/api/admin/latest-order", { credentials: "same-origin", cache: "no-store" });
      const o = r.ok ? await r.json() : null;
      if (o && o.ref) {
        title = "New order " + o.ref;
        body = o.name + " · R" + Number(o.total || 0).toFixed(2) + " · " + o.count + (o.count == 1 ? " item" : " items");
      }
    } catch (e) {}
    await self.registration.showNotification(title, { body, icon: "/app-icon.png", badge: "/app-icon.png", tag: "new-order", renotify: true });
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const open = (await clients.matchAll({ type: "window", includeUncontrolled: true })).find(c => new URL(c.url).pathname === "/admin.html");
    if (open) { await open.focus(); open.postMessage({ type: "open-orders" }); }
    else await clients.openWindow("/admin.html#orders");
  })());
});
