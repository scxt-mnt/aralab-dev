// AraLab service worker: only here so the browser treats AraLab as an installable app.
// It does NOT cache anything (the app always loads fresh from the network), so updates are never stale.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', () => {})
