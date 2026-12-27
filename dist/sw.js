// Minimal passthrough service worker. Its only job is to exist and be registered,
// which Chromium requires (alongside the manifest and HTTPS) before it will fire
// the `beforeinstallprompt` event that lets PuchCloud offer "Install PuchCloud".
// It intentionally does no caching — every request just goes straight to the network.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // No-op: let the browser handle every request normally.
});
