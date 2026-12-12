// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const storage = fs.readFileSync(require.resolve('../storage.js'), 'utf8');

assert.match(app, /data-action="delete-tool"[^>]*>Eliminar/, 'El inventario debe ofrecer Eliminar para las fichas inactivas.');
assert.match(app, /case 'delete-tool': await deleteInactiveTool\(id\); break;/, 'La acción Eliminar debe llegar al flujo con confirmación.');
assert.match(app, /if \(tool\.active\) \{ toast\('Solo se pueden eliminar artículos inactivos\.'/, 'La interfaz debe bloquear la eliminación de artículos activos.');
assert.match(app, /id="resetDatabaseAck" type="checkbox"/, 'Configuración debe proteger el reinicio con una casilla.');
assert.match(app, /id="resetDatabaseBtn" class="button button-danger"[^>]*disabled aria-disabled="true"/, 'El botón de reinicio debe empezar deshabilitado.');
assert.match(app, /event\.target\.id === 'resetDatabaseAck'[\s\S]*?button\.disabled = !event\.target\.checked/, 'El botón solo debe habilitarse cuando se marque la casilla.');
assert.match(app, /case 'reset-database': await resetDatabaseAction\(\); break;/, 'El botón debe invocar el flujo de confirmación de reinicio.');
assert.match(storage, /if \(action === 'delete_tool'\)[\s\S]*?Solo se pueden eliminar artículos inactivos/, 'El almacenamiento también debe impedir borrar fichas activas.');
assert.ok(storage.includes("doc.control = { ...(doc.control || {}), import_notes:'[]' };"), 'El reinicio debe limpiar las notas de importación.');
assert.match(storage, /if \(action === 'reset_database'\)[\s\S]*?doc\.clients = \[\][\s\S]*?doc\.attachments = \[\]/, 'El reinicio debe vaciar las hojas de datos.');

const clientRows = app.slice(app.indexOf('function renderClientRows()'), app.indexOf('function openClientModal('));
assert.match(clientRows, /const actions = [\s\S]*?client\.active[\s\S]*?data-action="deactivate-client"[\s\S]*?data-action="reactivate-client"[\s\S]*?data-action="delete-client"/, 'Eliminar debe mostrarse en la rama de clientes inactivos junto a Reactivar, nunca en la activa.');
assert.match(app, /case 'delete-client': await deleteClientAction\(id\); break;/, 'La acción Eliminar de clientes debe llegar a su manejador.');
const deleteClientUi = app.slice(app.indexOf('async function deleteClientAction('), app.indexOf('function locationTypeOrder('));
assert.match(deleteClientUi, /if \(client\.active\)[\s\S]*?Desactiva primero/, 'La interfaz debe impedir eliminar un cliente activo.');
assert.match(deleteClientUi, /window\.confirm\(warning\)/, 'La eliminación del cliente debe pedir confirmación.');
assert.match(deleteClientUi, /Se conservarán \$\{linkedLabel\} y todos sus movimientos e historial[\s\S]*?nombre y CIF\/NIF/, 'La confirmación debe explicar qué datos históricos se conservan.');
assert.match(deleteClientUi, /linkedLocations === 1 \? '1 localización\/obra vinculada'/, 'La confirmación debe presentar correctamente el número de localizaciones asociadas.');
assert.match(deleteClientUi, /postAction\('delete_client'/, 'La interfaz debe llamar a la acción persistente para eliminar la ficha.');
assert.match(storage, /if \(action === 'delete_client'\)[\s\S]*?Solo se pueden eliminar clientes inactivos[\s\S]*?location\.client_id = null[\s\S]*?location\.client_name = String\(location\.client_name \|\| client\.name \|\| ''\)[\s\S]*?location\.client_tax_id = String\(location\.client_tax_id \|\| client\.tax_id \|\| ''\)[\s\S]*?doc\.clients =/, 'El almacenamiento debe proteger clientes activos, desvincular obras y conservar copias históricas.');
assert.match(app, /id="locationClientSnapshotAction" name="client_snapshot_action"/, 'El formulario debe distinguir entre conservar o quitar el histórico del cliente.');
assert.match(storage, /client_snapshot_action === 'keep' && !data\.client_id/, 'Editar una localización sin cambiar su histórico no debe borrar el nombre/CIF-NIF conservado.');
assert.match(app, /historyAction\.value = client \? '' : 'clear'/, 'El botón de quitar un cliente o su histórico debe borrar la copia de forma expresa.');
assert.match(app, /historical \? 'Quitar histórico' : 'Quitar'/, 'El formulario debe ofrecer una acción clara para retirar el histórico conservado.');
assert.match(app, /Histórico, sin vínculo/, 'La localización debe identificar visualmente una ficha histórica sin cliente asociado.');
const locationRows = app.slice(app.indexOf('function renderLocationRows()'), app.indexOf('function renderMovements()'));
assert.match(locationRows, /historicalClient \? ' · Histórico' : ''/, 'La tabla de localizaciones debe marcar el nombre/CIF-NIF como histórico.');
assert.match(app, /function locationClientDescription\(location\)[\s\S]*?Histórico, sin vínculo/, 'La vista de contenido debe identificar el cliente histórico sin vínculo.');
console.log('PASS: interfaz de eliminación y reinicio protegidos; clientes inactivos eliminables sin perder historial de obras.');
