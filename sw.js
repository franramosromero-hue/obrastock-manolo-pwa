/* SPDX-License-Identifier: AGPL-3.0-or-later */
const CACHE_PREFIX = 'obrastock-pwa-';
const CACHE_NAME = `${CACHE_PREFIX}v0.4.18`;
const APP_ROOT = new URL('./', self.location.href);
const APP_FILES = [
  './', './index.html', './style.css', './settings.css', './app.js', './storage.js', './manifest.webmanifest',
  './vendor/xlsx.full.min.js', './source.html', './LICENSE', './COPYRIGHT', './icon-192.png', './icon-512.png', './apple-touch-icon.png'
].map(path => new URL(path, APP_ROOT).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'OBRASTOCK_REFRESH_CACHE') return;
  const replyPort = event.ports?.[0];
  const refresh = (async () => {
    const stagingName = `${CACHE_PREFIX}refresh-${Date.now()}`;
    try {
      await caches.delete(stagingName);
      const staging = await caches.open(stagingName);
      const freshRequests = APP_FILES.map(url => new Request(url, { cache:'reload' }));
      await staging.addAll(freshRequests);
      const refreshed = await caches.open(CACHE_NAME);
      for (const request of await staging.keys()) {
        const response = await staging.match(request);
        if (response) await refreshed.put(request, response);
      }
      await caches.delete(stagingName);
      const keys = await caches.keys();
      await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
      return { ok:true, cache:CACHE_NAME };
    } catch (error) {
      await caches.delete(stagingName).catch(() => {});
      return { ok:false, error:error.message || 'No se pudo reconstruir la caché de ObraStock.' };
    }
  })();
  event.waitUntil(refresh.then(result => { replyPort?.postMessage(result); }));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const networkResponse = fetch(request);
  const cacheUpdate = networkResponse.then(response => {
    if (!response.ok || !APP_FILES.includes(url.href)) return;
    const responseCopy = response.clone();
    return caches.open(CACHE_NAME).then(cache => cache.put(request, responseCopy));
  }).catch(() => {});
  event.waitUntil(cacheUpdate);
  event.respondWith(networkResponse.catch(async () => (await caches.match(request)) || Response.error()));
});
