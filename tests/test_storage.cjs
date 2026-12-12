// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const XLSX = require('../vendor/xlsx.full.min.js');
const sandbox = {
  window: { XLSX }, XLSX, crypto, TextEncoder, TextDecoder, URL, URLSearchParams,
  Uint8Array, ArrayBuffer, Date, Math, Number, String, Object, Map, Set, JSON,
  btoa, atob, console,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  fetch: async () => { throw new Error('Unexpected network call in unit test'); },
};
const source = fs.readFileSync(require.resolve('../storage.js'), 'utf8')
  .replace('  window.ObraStore = {', '  window.__test = { parseWorkbook, serializeWorkbook, mutateDoc, getState, emptyDoc, queryLocation };\n  window.ObraStore = {');
vm.runInNewContext(source, sandbox, { filename: 'storage.js' });
const { parseWorkbook, serializeWorkbook, mutateDoc, getState, queryLocation } = sandbox.window.__test;
function testWorkbookBytes() {
  const wb = XLSX.utils.book_new();
  const sheets = {
    Control: [['clave','valor'],['formato','ObraStock-XLSX-DB'],['schema_version','1.0'],['import_notes','[]']],
    Localizaciones: [['location_id','name','kind','active','notes','created_at'],[1,'Almacén','almacen',true,'','2025-01-01T00:00:00Z'],[2,'Obra de prueba','obra',true,'','2025-01-01T00:00:00Z']],
    Herramientas: [
      ['tool_id','code','tracking_type','name','category','brand','model','serial','manufacture_date','purchase_date','expiry_date','expiry_ignored','attributes_json','notes','unit','minimum_stock','active','deactivated_at','deactivation_reason','source_file'],
      [1,'T-01','individual','Taladro de prueba','Taladro','Marca','Modelo','S-01','','','',false,'{}','','unidades',0,true,'','',''],
      [2,'','cantidad','Ranas de prueba','Material','','','','','','',false,'{}','','unidades',0,true,'','',''],
    ],
    Movimientos: [
      ['movement_id','tool_id','effective_date','movement_type','from_location_id','to_location_id','quantity','responsible','due_date','notes','created_at'],
      [1,1,'2025-01-01','alta',null,1,1,'','','','2025-01-01T00:00:00Z'],
      [2,2,'2025-01-01','entrada',null,1,5,'','','Entrada inicial','2025-01-01T00:00:00Z'],
    ],
    Adjuntos: [['attachment_id','tool_id','kind','slot','dropbox_path','name','mime_type','size_bytes','created_at']],
  };
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return new Uint8Array(XLSX.write(wb, { bookType:'xlsx', type:'array' }));
}
const bytes = testWorkbookBytes();
const freshDoc = () => parseWorkbook(bytes);

let doc = freshDoc();
let state = getState(doc, '/Modelo_inventario.xlsx');
assert.equal(doc.clients.length, 0, 'Los libros antiguos sin hoja Clientes siguen siendo válidos.');
assert.equal(doc.locations.length, 2);
assert.equal(doc.locations[0].client_id, null, 'Las localizaciones antiguas sin columnas de cliente se leen sin asignación.');
assert.equal(doc.locations[0].maps_url, '', 'Los libros antiguos sin columna maps_url siguen siendo compatibles.');
assert.equal(doc.tools.length, 2);
assert.equal(doc.movements.length, 2);
assert.equal(doc.attachments.length, 0);
assert.equal(state.tools.filter(t => t.active).length, 2);
assert.equal(state.movements.length, 2);
assert.equal(state.summary.active_locations, 2);
const importNotesDoc = freshDoc();
importNotesDoc.control.import_notes = JSON.stringify(['Nota de revisión de ejemplo']);
const importNotesRoundtrip = parseWorkbook(serializeWorkbook(importNotesDoc));
assert.equal(JSON.stringify(getState(importNotesRoundtrip, '/Modelo_inventario.xlsx').import_notes), JSON.stringify(['Nota de revisión de ejemplo']), 'Ocultar el aviso no debe borrar las notas de importación del XLSX.');
const query = queryLocation(doc, { location_id:1, date:'2025-01-01' });
assert.equal(query.date, '2025-01-01');
assert.equal(query.results.length, 2);

// Alta individual, movimiento, duplicado y baja/reactivación.
const testMapUrl = 'https://maps.app.goo.gl/abc123';
let result = mutateDoc(doc, 'add_location', { name:'Ubicación de prueba', kind:'otro', notes:'temporal', maps_url:testMapUrl });
assert.equal(result.result.id, 3);
assert.equal(getState(doc, '/Modelo_inventario.xlsx').locations.find(l => l.id === 3).maps_url, testMapUrl);
mutateDoc(doc, 'update_location', { id:3, name:'Ubicación de prueba', kind:'otro', notes:'actualizada' });
assert.equal(doc.locations.find(l => l.location_id === 3).maps_url, testMapUrl, 'Las ediciones de clientes/versiones antiguas que omitan maps_url conservan el enlace.');
mutateDoc(doc, 'update_location', { id:3, name:'Ubicación de prueba', kind:'otro', notes:'actualizada', maps_url:'https://www.google.com/maps/place/Obra+de+prueba' });
assert.equal(doc.locations.find(l => l.location_id === 3).maps_url, 'https://www.google.com/maps/place/Obra+de+prueba');
assert.equal(parseWorkbook(serializeWorkbook(doc)).locations.find(l => l.location_id === 3).maps_url, 'https://www.google.com/maps/place/Obra+de+prueba', 'El enlace debe persistir en el XLSX.');
let invalidMapsUrl = false;
try { mutateDoc(doc, 'update_location', { id:3, name:'Ubicación de prueba', kind:'otro', maps_url:'https://example.test/maps' }); }
catch (e) { invalidMapsUrl = /Google Maps/.test(e.message); }
assert.ok(invalidMapsUrl, 'Solo se aceptan enlaces HTTPS de Google Maps.');
result = mutateDoc(doc, 'add_tool', { tracking_type:'individual', code:'TEST-001', name:'Herramienta de prueba', initial_location_id:3, initial_date:'2026-12-09' });
assert.equal(result.result.id, 3);
assert.equal(doc.movements.length, 3);
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.code === 'TEST-001').current_location_id, 3);
mutateDoc(doc, 'move_tool', { tool_id:3, to_location_id:1, date:'2026-12-10' });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.code === 'TEST-001').current_location_id, 1);
let duplicateFailed = false;
try { mutateDoc(doc, 'add_tool', { tracking_type:'individual', code:'test-001', name:'Duplicada' }); } catch (e) { duplicateFailed = /Ya existe/.test(e.message); }
assert.ok(duplicateFailed);
mutateDoc(doc, 'deactivate_tool', { tool_id:3, date:'2026-12-11', reason:'Prueba de baja' });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.code === 'TEST-001').active, false);
mutateDoc(doc, 'reactivate_tool', { tool_id:3, date:'2026-12-12', to_location_id:1 });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.code === 'TEST-001').active, true);

// Entrada, traslado, salida y protección de saldos.
doc = freshDoc();
const newLocation = mutateDoc(doc, 'add_location', { name:'Ubicación temporal', kind:'otro' }).result.id;
const qtyTool = doc.tools.find(t => t.tracking_type === 'cantidad');
assert.ok(qtyTool);
mutateDoc(doc, 'move_quantity', { tool_id:qtyTool.tool_id, mode:'entry', to_location_id:newLocation, quantity:5, date:'2026-12-09' });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.id === qtyTool.tool_id).stock_by_location[String(newLocation)], 5);
mutateDoc(doc, 'move_quantity', { tool_id:qtyTool.tool_id, mode:'transfer', from_location_id:newLocation, to_location_id:1, quantity:2, date:'2026-12-10' });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.id === qtyTool.tool_id).stock_by_location[String(newLocation)], 3);
let overdraw = false;
try { mutateDoc(doc, 'move_quantity', { tool_id:qtyTool.tool_id, mode:'out', from_location_id:newLocation, quantity:4, date:'2026-12-11' }); } catch (e) { overdraw = /solo constan/.test(e.message); }
assert.ok(overdraw, 'No debe permitir salida superior al saldo disponible.');
let archiveBlocked = false;
try { mutateDoc(doc, 'set_location_active', { id:newLocation, active:false }); } catch (e) { archiveBlocked = /mueve las cantidades/.test(e.message); }
assert.ok(archiveBlocked, 'No debe permitir desactivar una localización con stock.');
mutateDoc(doc, 'move_quantity', { tool_id:qtyTool.tool_id, mode:'out', from_location_id:newLocation, quantity:3, date:'2026-12-11' });
mutateDoc(doc, 'set_location_active', { id:newLocation, active:false });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').locations.find(l => l.id === newLocation).active, false);

// Caducidad, ignorar aviso y archivo XLSX de vuelta.
doc = freshDoc();
const firstIndividual = doc.tools.find(t => t.tracking_type === 'individual');
mutateDoc(doc, 'update_tool', { id:firstIndividual.tool_id, name:firstIndividual.name, code:firstIndividual.code, expiry_date:'2026-01-01', attributes:{} });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.id === firstIndividual.tool_id).expired, true);
mutateDoc(doc, 'ignore_expiry', { tool_id:firstIndividual.tool_id });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.id === firstIndividual.tool_id).expired, false);
const roundtrip = parseWorkbook(serializeWorkbook(doc));
assert.equal(roundtrip.locations.length, 2);
assert.equal(roundtrip.tools.length, 2);
assert.equal(roundtrip.movements.length, 2);
assert.equal(roundtrip.control.formato, 'ObraStock-XLSX-DB');
assert.equal(getState(roundtrip, '/Modelo_inventario.xlsx').tools.find(t => t.id === firstIndividual.tool_id).expiry_ignored, true);

// Cartera de clientes, asociación y migración compatible de libros antiguos.
doc = freshDoc();
const clientA = mutateDoc(doc, 'add_client', {
  name:'Construcciones del Sur, S.L.', tax_id:'B-12345678', address:'Calle Mayor 12', postal_code:'41100',
  municipality:'Coria del Río', province:'Sevilla', phone:'955 000 111', email:'obra@example.test',
  contact_person:'Ana García', notes:'Cliente de prueba',
}).result.id;
const clientB = mutateDoc(doc, 'add_client', { name:'Reformas de prueba', tax_id:'12345678Z' }).result.id;
assert.equal(clientA, 1);
assert.equal(doc.clients[0].municipality, 'Coria del Río');
assert.equal(getState(doc, '/Modelo_inventario.xlsx').clients.find(c => c.id === clientA).contact_person, 'Ana García');
const linkedLocationId = mutateDoc(doc, 'add_location', { name:'Obra de cliente', kind:'obra', client_id:clientA }).result.id;
let linkedLocation = getState(doc, '/Modelo_inventario.xlsx').locations.find(l => l.id === linkedLocationId);
assert.equal(linkedLocation.client_id, clientA);
assert.equal(linkedLocation.client_name, 'Construcciones del Sur, S.L.');
assert.equal(linkedLocation.client_tax_id, 'B-12345678');
mutateDoc(doc, 'update_client', { id:clientA, name:'Construcciones del Sur SL', tax_id:'b 12345678', municipality:'Sevilla' });
linkedLocation = getState(doc, '/Modelo_inventario.xlsx').locations.find(l => l.id === linkedLocationId);
assert.equal(linkedLocation.client_name, 'Construcciones del Sur SL', 'La ficha de localización debe mostrar el nombre actualizado del cliente.');
assert.equal(linkedLocation.client_tax_id, 'b 12345678', 'La ficha de localización debe mostrar el CIF/NIF actualizado.');
assert.equal(doc.locations.find(l => l.location_id === linkedLocationId).client_name, 'Construcciones del Sur SL', 'El XLSX conserva una copia visible del cliente vinculado.');
mutateDoc(doc, 'update_location', { id:linkedLocationId, name:'Obra reasignada', kind:'obra', notes:'Cambio de cliente', client_id:clientB });
linkedLocation = getState(doc, '/Modelo_inventario.xlsx').locations.find(l => l.id === linkedLocationId);
assert.equal(linkedLocation.client_id, clientB, 'Se puede cambiar el cliente asignado a una localización.');
assert.equal(linkedLocation.client_name, 'Reformas de prueba');
mutateDoc(doc, 'update_location', { id:linkedLocationId, name:'Obra reasignada', kind:'obra', notes:'', client_id:'' });
linkedLocation = getState(doc, '/Modelo_inventario.xlsx').locations.find(l => l.id === linkedLocationId);
assert.equal(linkedLocation.client_id, null, 'Se puede quitar la asociación con un cliente.');
assert.equal(linkedLocation.client_tax_id, '');
mutateDoc(doc, 'update_location', { id:linkedLocationId, name:'Obra reasignada', kind:'obra', client_id:clientA });
mutateDoc(doc, 'set_client_active', { id:clientA, active:false });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').clients.find(c => c.id === clientA).active, false);
assert.equal(getState(doc, '/Modelo_inventario.xlsx').locations.find(l => l.id === linkedLocationId).client_name, 'Construcciones del Sur SL', 'Desactivar el cliente conserva la asociación histórica.');
mutateDoc(doc, 'set_client_active', { id:clientA, active:true });
assert.equal(getState(doc, '/Modelo_inventario.xlsx').clients.find(c => c.id === clientA).active, true);
let duplicateTaxId = false;
try { mutateDoc(doc, 'add_client', { name:'Cliente duplicado', tax_id:'B12345678' }); }
catch (e) { duplicateTaxId = /Ya existe un cliente/.test(e.message); }
assert.ok(duplicateTaxId, 'El CIF/NIF se compara sin importar espacios, guiones o mayúsculas.');
let invalidEmail = false;
try { mutateDoc(doc, 'add_client', { name:'Email incorrecto', email:'esto-no-es-un-email' }); }
catch (e) { invalidEmail = /formato del email/.test(e.message); }
assert.ok(invalidEmail, 'Un correo con formato incorrecto se rechaza.');
const clientsRoundtrip = parseWorkbook(serializeWorkbook(doc));
assert.equal(clientsRoundtrip.clients.length, 2);
assert.equal(clientsRoundtrip.clients.find(c => c.client_id === clientA).tax_id, 'b 12345678');
assert.equal(clientsRoundtrip.locations.find(l => l.location_id === linkedLocationId).client_id, clientA);
assert.equal(clientsRoundtrip.locations.find(l => l.location_id === linkedLocationId).client_name, 'Construcciones del Sur SL');
assert.ok(XLSX.read(serializeWorkbook(doc), { type:'array' }).SheetNames.includes('Clientes'));

// Eliminar solo localizaciones inactivas y borrar sus movimientos vinculados.
doc = freshDoc();
const disposableLocation = mutateDoc(doc, 'add_location', { name:'Localización no deseada', kind:'otro' }).result.id;
let activeLocationDeleteBlocked = false;
try { mutateDoc(doc, 'delete_location', { id:disposableLocation }); }
catch (e) { activeLocationDeleteBlocked = /Desactiva primero/.test(e.message); }
assert.ok(activeLocationDeleteBlocked, 'No debe eliminar una localización activa.');
mutateDoc(doc, 'add_tool', { tracking_type:'individual', code:'DELETE-001', name:'Máquina de prueba', initial_location_id:disposableLocation, initial_date:'2026-12-09' });
mutateDoc(doc, 'move_tool', { tool_id:3, to_location_id:1, date:'2026-12-10' });
mutateDoc(doc, 'set_location_active', { id:disposableLocation, active:false });
const linkedMovementCount = doc.movements.filter(m => Number(m.from_location_id) === disposableLocation || Number(m.to_location_id) === disposableLocation).length;
assert.equal(linkedMovementCount, 2);
const deletion = mutateDoc(doc, 'delete_location', { id:disposableLocation });
assert.equal(deletion.result.deleted_movements, linkedMovementCount);
assert.equal(doc.locations.some(l => l.location_id === disposableLocation), false);
assert.equal(doc.movements.some(m => Number(m.from_location_id) === disposableLocation || Number(m.to_location_id) === disposableLocation), false);
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(t => t.code === 'DELETE-001').current_location_id, null, 'Al borrar su historial vinculado, la ficha deja de mostrar una ubicación derivada de esos movimientos.');
const deletionRoundtrip = parseWorkbook(serializeWorkbook(doc));
assert.equal(deletionRoundtrip.locations.length, 2);
assert.equal(deletionRoundtrip.movements.length, 2);
assert.equal(deletionRoundtrip.movements.some(m => Number(m.from_location_id) === disposableLocation || Number(m.to_location_id) === disposableLocation), false, 'El XLSX guardado no debe conservar movimientos vinculados a la localización eliminada.');
assert.equal(getState(deletionRoundtrip, '/Modelo_inventario.xlsx').tools.find(t => t.code === 'DELETE-001').current_location_id, null, 'Tras guardar y volver a leer el XLSX no debe quedar una ubicación derivada de los movimientos eliminados.');
console.log('PASS: XLSX compatible, clientes (altas, ediciones, CIF/NIF único, desactivación/reactivación), asociación con localizaciones y sincronización de fichas.');
console.log(`PASS: ${roundtrip.locations.length} ubicaciones, ${roundtrip.tools.length} fichas y ${roundtrip.movements.length} movimientos conservados en la ronda de ida y vuelta.`);
