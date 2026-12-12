/* SPDX-License-Identifier: AGPL-3.0-or-later */
const CACHE_NAME = 'obrastock-pwa-v0.4.13';
const APP_ROOT = new URL('./', self.location.href);
const APP_FILES = [
  './', './index.html', './style.css', './settings.css', './app.js', './storage.js', './manifest.webmanifest',
  './vendor/xlsx.full.min.js', './source.html', './LICENSE', './COPYRIGHT', './icon-192.png', './icon-512.png', './apple-touch-icon.png'
].map(path => new URL(path, APP_ROOT).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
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
