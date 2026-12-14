// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');

const inventoryStart = app.indexOf('function renderInventory()');
const inventoryEnd = app.indexOf('function renderInventoryRows(', inventoryStart);
const inventory = app.slice(inventoryStart, inventoryEnd);
assert.doesNotMatch(inventory, /Exportar CSV|data-action="export-csv"/, 'Inventario ya no debe mostrar el botón CSV.');
assert.match(inventory, /data-action="inventory-report"/, 'Generar informe debe mantenerse.');
assert.match(inventory, /data-action="create-individual"/, 'Crear fichas debe seguir disponible en Inventario.');

const movementsStart = app.indexOf('function renderMovements()');
const movementsEnd = app.indexOf('function renderMovementRows(', movementsStart);
const movements = app.slice(movementsStart, movementsEnd);
assert.doesNotMatch(movements, /Exportar historial|data-action="export-movements"/, 'Movimientos ya no debe mostrar el botón de exportación.');
assert.match(movements, /data-action="assign-tool"/, 'Registrar traslados debe seguir disponible.');

assert.doesNotMatch(app, /function csvEscape\(|function downloadCsv\(|function exportInventoryCsv\(|function exportMovementsCsv\(/, 'Se debe retirar el código dedicado a construir y descargar CSV.');
assert.doesNotMatch(app, /case 'export-csv'|case 'export-movements'/, 'El enrutamiento de las acciones CSV debe desaparecer.');
assert.match(app, /function openBackup\(/, 'Las copias de seguridad deben conservarse.');
assert.match(app, /function openInventoryReportModal\(/, 'Los informes deben conservarse.');

console.log('PASS: exportaciones CSV retiradas de Inventario y Movimientos; informes, copias y acciones de gestión conservados.');
