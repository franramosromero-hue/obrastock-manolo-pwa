// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');

const version = '0.4.28';
const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const worker = fs.readFileSync(require.resolve('../sw.js'), 'utf8');

assert.match(html, new RegExp(`<meta name="obrastock-app-version" content="${version.replaceAll('.', '\\.')}"`));
for (const asset of ['style.css', 'settings.css', 'app.js', 'storage.js', 'vendor/xlsx.full.min.js']) {
  assert.ok(html.includes(`./${asset}?v=${version}`), `index.html debe solicitar ${asset} con el identificador de versión actual.`);
}
assert.match(html, new RegExp(`Versión independiente · ${version.replaceAll('.', '\\.')}<`));
assert.match(worker, new RegExp(`const APP_VERSION = '${version.replaceAll('.', '\\.')}';`));
assert.match(worker, /new Request\(url, \{ cache:'reload' \}\)/, 'La precarga debe saltarse la caché HTTP del navegador.');
assert.match(worker, /cache\.addAll\(freshAppRequests\(\)\)/, 'La instalación debe precargar los recursos versionados.');
assert.match(worker, /\.then\(\(\) => self\.skipWaiting\(\)\)/, 'La nueva versión debe poder activarse sin esperar a que se cierre la instalación antigua.');
assert.match(worker, /\.then\(\(\) => self\.clients\.claim\(\)\)/, 'La versión activa debe tomar el control de la pestaña instalada.');

assert.match(app, /navigator\.serviceWorker\.addEventListener\('controllerchange'/, 'La app debe detectar el cambio de controlador.');
assert.match(app, /navigator\.serviceWorker\.register\('\.\/sw\.js', \{ updateViaCache:'none' \}\)/, 'La comprobación del script del service worker debe evitar una respuesta HTTP en caché.');
assert.match(app, /\.then\(registration => registration\.update\(\)\)/, 'Cada apertura debe solicitar una comprobación de actualización.');
assert.match(app, /function reloadForServiceWorkerChange\(\)[\s\S]*?window\.location\.reload\(\)/, 'La interfaz debe recargarse al tomar control la versión nueva.');
assert.match(app, /if \(!appServiceWorkerState\.startupComplete\)[\s\S]*?appServiceWorkerState\.reloadPending = true/, 'El cambio de controlador debe esperar a que termine el arranque de la interfaz.');
const bootStart = app.indexOf('async function bootApp()');
const registerCall = app.indexOf('registerObraStockServiceWorker();', bootStart);
const initializeCall = app.indexOf('await window.ObraStore.initialize();', bootStart);
const finishCall = app.indexOf('finishAppStartup();', bootStart);
assert.ok(registerCall >= 0 && initializeCall > registerCall, 'La comprobación del service worker debe empezar al principio del arranque.');
assert.ok(finishCall > initializeCall, 'La recarga pendiente debe procesarse al terminar el arranque.');
assert.match(app.slice(bootStart), /finally\s*\{\s*finishAppStartup\(\);\s*\}/, 'La señal de arranque debe completarse también si falla la inicialización.');

console.log('PASS: recursos versionados y PWA recarga su shell cuando se activa una actualización.');
