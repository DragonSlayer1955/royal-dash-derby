// Royal Dash Derby: a small service worker so phones offer to install the game as an app.
// It doesn't store anything: every page and file still comes fresh from the site.
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => self.clients.claim());
self.addEventListener('fetch', e => { e.respondWith(fetch(e.request)); });
