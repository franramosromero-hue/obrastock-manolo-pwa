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
assert.equal(doc.locations.length, 2);
assert.equal(doc.tools.length, 2);
assert.equal(doc.movements.length, 2);
assert.equal(doc.attachments.length, 0);
assert.equal(state.tools.filter(t => t.active).length, 2);
assert.equal(state.movements.length, 2);
assert.equal(state.summary.active_locations, 2);
const query = queryLocation(doc, { location_id:1, date:'2025-01-01' });
assert.equal(query.date, '2025-01-01');
assert.equal(query.results.length, 2);

// Alta individual, movimiento, duplicado y baja/reactivación.
let result = mutateDoc(doc, 'add_location', { name:'Ubicación de prueba', kind:'otro', notes:'temporal' });
assert.equal(result.result.id, 3);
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
console.log('PASS: XLSX lectura/serialización, consultas, altas/ediciones, movimientos y saldo, bajas/reactivación, caducidad y localizaciones.');
console.log(`PASS: ${roundtrip.locations.length} ubicaciones, ${roundtrip.tools.length} fichas y ${roundtrip.movements.length} movimientos conservados en la ronda de ida y vuelta.`);
