/* Service worker for the web app: keeps every app file on the device so it opens with no connection.
   scripts/build-web.js fills in the version and the file list. */
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = `kanban-${VERSION}`;

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache, which can still hold the previous version's files
  // for a few minutes after a release; without it the "new" version would be the old files.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
  // No skipWaiting here: the app shows "Restart now" and the user decides when to switch.
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skip-waiting') self.skipWaiting(); });

// App files come from the cache; anything else (GitHub sync calls) goes straight to the network.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('/version.json')) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});

// Reminders from the GitHub sender (scripts/push.js) while the app is closed.
self.addEventListener('push', (e) => {
  let n = {};
  try { n = e.data.json(); } catch { n = { title: 'Kanban', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(n.title || 'Kanban', {
    body: n.body, tag: n.tag, icon: 'icons/icon-192.png', data: { card: n.card, board: n.board },
  }));
});

// Tapping a reminder opens the app on that card (or the Today view).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { card, board } = e.notification.data || {};
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open.length) {
      await open[0].focus();
      open[0].postMessage({ type: 'open', card, board });
    } else {
      await self.clients.openWindow(card ? `./?card=${encodeURIComponent(card)}&board=${encodeURIComponent(board)}` : './');
    }
  })());
});
