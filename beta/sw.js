// The app has moved to an address of its own. This takes the copy that was kept for use without internet off the phone.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.delete('beta-1').then(() => self.registration.unregister())));
