// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const storage = fs.readFileSync(path.join(__dirname, '..', 'storage.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const detailStart = app.indexOf('function openDetail(id)');
const detailEnd = app.indexOf('function updateStockReversalSelectionUI(', detailStart);
const detail = app.slice(detailStart, detailEnd);

assert.match(app, /revertido:'Revertido'/, 'El movimiento correctivo debe mostrarse como «Revertido».');
assert.match(detail, /id="stockReversalModeToggle" type="checkbox"[^>]*> Seleccionar salidas para revertir/, 'La ficha debe ofrecer una casilla explícita para activar el modo de selección.');
assert.match(detail, /class="detail-reversal-selection-cell hidden" scope="col"/, 'La columna de selección debe permanecer oculta al abrir la ficha.');
assert.match(detail, /m\.can_reverse \? `<input class="stock-reversal-row-checkbox"/, 'Solo las filas elegibles deben recibir casillas; los demás movimientos quedan sin control.');
assert.match(detail, /id="reverseStockExitsButton" data-action="reverse-stock-exits"[\s\S]*?type="button" hidden disabled>Revertir/, 'El botón Revertir debe estar oculto y desactivado al abrir la ficha.');
assert.match(app, /const reversalButton = \$\('#reverseStockExitsButton', root\);\s*if \(reversalButton\) reversalButton\.hidden = selected !== 'locations';/, 'El botón debe aparecer solo en Localizaciones y movimientos y ocultarse al cambiar de pestaña.');
assert.match(css, /\.detail-reversal-button\[hidden\]\{display:none!important\}/, 'El estado oculto debe prevalecer sobre los estilos de botón.');
assert.match(detail, /detailFooterActions[\s\S]*?footerActions:detailFooterActions/, 'La acción Revertir debe quedar en el pie de la ficha junto a Cerrar.');
assert.match(app, /function updateStockReversalSelectionUI\([\s\S]*?classList\.toggle\('hidden', !active\)[\s\S]*?button\.disabled = !active \|\| selected === 0/, 'El modo debe mostrar/ocultar las casillas y habilitar Revertir solo con una selección.');
assert.match(app, /function reverseStockExitsAction\([\s\S]*?window\.confirm\([\s\S]*?postAction\('reverse_stock_outs', \{ movement_ids:movementIds, date:todayISO\(\) \}\)/, 'La acción debe confirmar y guardar en una única operación las salidas seleccionadas.');
assert.match(app, /case 'reverse-stock-exits': await reverseStockExitsAction\(id\)/, 'El botón debe estar conectado a la acción de reversión.');
assert.match(storage, /addMovement\(doc, plan\.tool\.tool_id, 'revertido'/, 'La fila correctiva debe quedar tipada como «Revertido».');
assert.match(storage, /const canReverse = t\?\.tracking_type === 'cantidad' && m\.movement_type === 'salida'[\s\S]*?toLocationId === null[\s\S]*?!isReversed/, 'Solo las salidas de stock con origen y aún no revertidas deben ser seleccionables.');
assert.match(storage, /to_name: m\.movement_type === 'salida' && toLocationId === null \? 'Salida de stock'/, 'El destino de una salida debe representarse como texto, sin localización ficticia.');
assert.match(storage, /reversal_of_movement_id/ , 'La relación de reversión debe persistir en una columna explícita de Movimientos.');
assert.match(storage, /action === 'reverse_stock_outs'[\s\S]*?original\.movement_type !== 'salida'[\s\S]*?ya fue revertida[\s\S]*?reversal\.reversal_of_movement_id = plan\.movementId/, 'La acción debe validar la salida, bloquear duplicados y vincular la fila correctiva a la original.');
assert.match(storage, /schema_version: '1\.4'/, 'La nueva columna debe identificarse en el esquema XLSX 1.4.');
assert.match(css, /\.detail-reversal-toolbar[\s\S]*?\.detail-reversal-selection-cell input\[type=checkbox\]/, 'La interfaz de selección debe tener estilos dedicados.');

console.log('PASS: interfaz de selección y reversión de salidas de stock, con vínculo explícito y sin localización ficticia.');
