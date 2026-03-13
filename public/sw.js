// Minimal service worker for PWA installability.
// Grepy is a live app — no caching, just pass through.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  // Only handle GET requests for basic navigation/assets.
  // Skip everything else (POST, WebSocket-related, API calls, etc.)
  if (e.request.method !== "GET") return;
  if (e.request.url.includes("/api/")) return;
  e.respondWith(fetch(e.request));
});
