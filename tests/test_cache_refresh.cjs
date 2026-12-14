// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const appSource = fs.readFileSync(require.resolve('../app.js'), 'utf8');
assert.match(appSource, /data-action="refresh-app-cache"/, 'Configuración debe ofrecer el botón manual.');
assert.match(appSource, /case 'refresh-app-cache': await refreshAppCacheAction\(\); break;/, 'El botón debe invocar la renovación manual.');
assert.match(appSource, /cache_probe/, 'La acción debe comprobar la conexión antes de renovar.');
assert.doesNotMatch(appSource, /(?:localStorage|sessionStorage)\.clear\s*\(/, 'La renovación de caché no debe borrar preferencias ni autorizaciones locales.');

(async () => {
  const listeners = new Map();
  const root = 'https://example.test/obrastock/';
  const storedCaches = new Map();
  const requests = [];
  const networkFetch = async request => {
    const url = typeof request === 'string' ? new URL(request, root).href : request.url;
    requests.push({ url, cache:typeof request === 'string' ? '' : request.cache });
    return new Response(`fresh:${url}`, { status:200 });
  };
  const makeCache = entries => ({
    async addAll(items) {
      for (const item of items) {
        const url = typeof item === 'string' ? new URL(item, root).href : item.url;
        const response = await networkFetch(item);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
        entries.set(url, response.clone());
      }
    },
    async keys() { return [...entries.keys()].map(url => new Request(url)); },
    async match(request) {
      const url = typeof request === 'string' ? new URL(request, root).href : request.url;
      return entries.get(url)?.clone() || null;
    },
    async put(request, response) {
      const url = typeof request === 'string' ? new URL(request, root).href : request.url;
      entries.set(url, response.clone());
    },
  });
  const caches = {
    async open(name) {
      if (!storedCaches.has(name)) storedCaches.set(name, new Map());
      return makeCache(storedCaches.get(name));
    },
    async keys() { return [...storedCaches.keys()]; },
    async delete(name) { return storedCaches.delete(name); },
    async match(request) {
      for (const entries of storedCaches.values()) {
        const url = typeof request === 'string' ? new URL(request, root).href : request.url;
        if (entries.has(url)) return entries.get(url).clone();
      }
      return null;
    },
  };
  storedCaches.set('obrastock-pwa-v0.4.14', new Map([[`${root}app.js`, new Response('stale app')]]));
  storedCaches.set('obrastock-pwa-v0.4.15', new Map([[`${root}app.js`, new Response('older app')]]));
  storedCaches.set('obrastock-pwa-v0.4.16', new Map([[`${root}app.js`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.17', new Map([[`${root}app.js`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.18', new Map([[`${root}app.js?v=0.4.18`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.19', new Map([[`${root}app.js?v=0.4.19`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.20', new Map([[`${root}app.js?v=0.4.20`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.21', new Map([[`${root}app.js?v=0.4.21`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.22', new Map([[`${root}app.js?v=0.4.22`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.23', new Map([[`${root}app.js?v=0.4.23`, new Response('previous app')]]));
  storedCaches.set('obrastock-pwa-v0.4.24', new Map([[`${root}app.js?v=0.4.24`, new Response('current previous app')]]));
  storedCaches.set('cache-de-otro-sitio', new Map([[`${root}otra-app.js`, new Response('no tocar')]]));
  const self = {
    location:{ href:`${root}sw.js`, origin:'https://example.test' },
    addEventListener(type, listener) { listeners.set(type, listener); },
    skipWaiting:async () => {},
    clients:{ claim:async () => {} },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../sw.js'), 'utf8'), {
    self, caches, URL, Request, Response, fetch:networkFetch,
  }, { filename:'sw.js' });

  const replies = [];
  let messageLifetime;
  listeners.get('message')({
    data:{ type:'OBRASTOCK_REFRESH_CACHE' },
    ports:[{ postMessage(result) { replies.push(result); } }],
    waitUntil(promise) { messageLifetime = Promise.resolve(promise); },
  });
  assert.ok(messageLifetime, 'El service worker debe mantener vivo el mensaje durante la renovación.');
  await messageLifetime;
  assert.equal(replies.length, 1);
  assert.equal(replies[0].ok, true, replies[0].error || 'La renovación debe completarse.');
  assert.ok(storedCaches.has('obrastock-pwa-v0.4.30'), 'La caché actual de ObraStock debe reconstruirse.');
  assert.ok(storedCaches.has('cache-de-otro-sitio'), 'La caché de otra aplicación no debe borrarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.14'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.15'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.16'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.17'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.18'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.19'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.20'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.21'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.22'), false, 'La caché antigua de ObraStock debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.23'), false, 'La caché de la versión anterior debe eliminarse.');
  assert.equal(storedCaches.has('obrastock-pwa-v0.4.24'), false, 'La caché de la versión anterior debe eliminarse.');
  const current = storedCaches.get('obrastock-pwa-v0.4.30');
  assert.ok(current.has(`${root}index.html`));
  assert.ok(current.has(`${root}app.js?v=0.4.30`));
  assert.ok(current.has(`${root}style.css?v=0.4.30`));
  assert.ok(requests.length > 0 && requests.every(item => item.cache === 'reload'), 'Los recursos deben descargarse saltándose la caché HTTP del navegador.');
  assert.equal([...storedCaches.keys()].some(name => name.startsWith('obrastock-pwa-refresh-')), false, 'No debe dejar cachés temporales de renovación.');
  console.log('PASS: el botón renueva los archivos versionados de ObraStock, retira cachés antiguas propias y conserva las cachés de otros sitios.');
})().catch(error => { console.error(error); process.exitCode = 1; });
