const STATIC_CACHE = "homestock-static-v1";
const OFFLINE_API_CACHE = "homestock-offline-api-v1";
const APP_SHELL = ["/", "/index.html", "/favicon.svg", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE && k !== OFFLINE_API_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "CLEAR_API_CACHE") {
    event.waitUntil(caches.delete(OFFLINE_API_CACHE));
    return;
  }
  // SA-15: Remove cached inventory/shopping-list entries for a specific household
  // when the user leaves or is removed from that household while staying logged in.
  if (
    event.data.type === "CLEAR_HOUSEHOLD_API_CACHE" &&
    typeof event.data.householdId === "string"
  ) {
    const prefix = `/api/v1/households/${event.data.householdId}/`;
    event.waitUntil(
      caches.open(OFFLINE_API_CACHE).then(async (cache) => {
        const requests = await cache.keys();
        await Promise.all(
          requests
            .filter((req) => new URL(req.url).pathname.startsWith(prefix))
            .map((req) => cache.delete(req))
        );
      })
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with offline cache fallback for default unfiltered shopping list
  // & inventory views only (limits cache growth; SEC-INFO-02).
  // Cleared on logout / session invalidation (SEC-AUD-01).
  const isOfflineReadableApi =
    url.search === "" &&
    url.pathname.startsWith("/api/v1/households/") &&
    (url.pathname.endsWith("/shopping-list") || url.pathname.endsWith("/inventory"));

  if (isOfflineReadableApi) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches
              .open(OFFLINE_API_CACHE)
              .then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Never cache other API or WebSocket requests
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws")) {
    return;
  }

  // App shell navigation fallback
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Cache-first for static build assets
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            void caches
              .open(STATIC_CACHE)
              .then((cache) => cache.put(request, copy));
          }
          return response;
        })
    )
  );
});
