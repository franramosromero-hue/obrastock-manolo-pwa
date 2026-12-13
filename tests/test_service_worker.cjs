// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
  const listeners = new Map();
  let releaseCacheOpen;
  let cacheOpenRequested = false;
  let cacheContent = '';
  const cache = {
    async put(_request, response) { cacheContent = await response.text(); },
  };
  const deletedCaches = [];
  const caches = {
    open() {
      cacheOpenRequested = true;
      return new Promise(resolve => { releaseCacheOpen = () => resolve(cache); });
    },
    async match() { return null; },
    async keys() { return ['obrastock-pwa-v0.4.17', 'otra-aplicacion-cache']; },
    async delete(name) { deletedCaches.push(name); return true; },
  };
  const self = {
    location:{ href:'https://example.test/obrastock/sw.js', origin:'https://example.test' },
    addEventListener(type, listener) { listeners.set(type, listener); },
    skipWaiting:async () => {},
    clients:{ claim:async () => {} },
  };
  const networkResponse = new Response('fresh app asset', { status:200 });
  let cloneCalls = 0;
  const originalClone = networkResponse.clone.bind(networkResponse);
  networkResponse.clone = () => { cloneCalls++; return originalClone(); };
  const sandbox = {
    self, caches, URL, Response,
    fetch:async () => networkResponse,
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../sw.js'),'utf8'), sandbox, { filename:'sw.js' });

  let activationPromise;
  listeners.get('activate')({ waitUntil(promise) { activationPromise = Promise.resolve(promise); } });
  await activationPromise;
  assert.deepEqual(deletedCaches, ['obrastock-pwa-v0.4.17'], 'La activación solo debe borrar cachés antiguas propias de ObraStock, no las de otros sitios.');

  let responsePromise;
  let cacheLifetimePromise;
  const event = {
    request:new Request('https://example.test/obrastock/app.js'),
    respondWith(promise) { responsePromise = promise; },
    waitUntil(promise) { cacheLifetimePromise = Promise.resolve(promise); },
  };
  listeners.get('fetch')(event);
  assert.ok(cacheLifetimePromise, 'El service worker debe mantener vivo el evento hasta que termine de actualizar la caché.');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cacheOpenRequested, true, 'La respuesta de los archivos de la app debe actualizar la caché.');
  assert.equal(cloneCalls, 1, 'La respuesta debe clonarse inmediatamente, antes de iniciar la escritura asíncrona en caché.');
  assert.equal(networkResponse.bodyUsed, false, 'La respuesta original debe permanecer disponible para el navegador.');

  releaseCacheOpen();
  const response = await responsePromise;
  assert.equal(await response.text(), 'fresh app asset', 'La respuesta de red debe seguir entregándose al navegador.');
  await cacheLifetimePromise;
  assert.equal(cacheContent, 'fresh app asset', 'La copia de la respuesta debe guardarse en caché.');
  console.log('PASS: el service worker clona la respuesta antes de cachearla y la entrega al navegador.');
})().catch(error => { console.error(error); process.exitCode = 1; });
