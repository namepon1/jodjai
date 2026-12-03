// Change VERSION whenever any app file changes, so phones pick up the update.
const VERSION = 'app-v4';
const KEEP = [VERSION, 'ocr-v1', 'shared-slips'];
const SHELL = ['./', 'style.css', 'app.js', 'ocr.js', 'gallery.js', 'lib/ledger.js', 'lib/slip.js', 'manifest.webmanifest', 'icons/192.png', 'icons/512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => /^(app|ocr)-v/.test(k) && !KEEP.includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function receiveShare(request) {
  const files = (await request.formData()).getAll('slips').filter((f) => f instanceof File && f.size);
  const cache = await caches.open('shared-slips');
  await Promise.all(files.map((f) =>
    cache.put(`shared/${crypto.randomUUID()}`, new Response(f, { headers: { 'content-type': f.type || 'image/jpeg' } }))));
  return Response.redirect('./?shared', 303);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname.endsWith('/share')) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: e.request.mode === 'navigate' })
    .then((hit) => hit ?? fetch(e.request)));
});
