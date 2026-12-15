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
assert.equal(doc.movements[0].reversal_of_movement_id, null, 'Los libros antiguos sin la columna explícita siguen siendo compatibles.');
assert.equal(doc.attachments.length, 0);
assert.equal(state.tools.filter(t => t.active).length, 2);
assert.equal(state.movements.length, 2);
assert.equal(state.summary.active_locations, 2);
const futureSchemaWorkbook = XLSX.read(bytes, { type:'array' });
futureSchemaWorkbook.Sheets.Control = XLSX.utils.aoa_to_sheet([['clave','valor'],['formato','ObraStock-XLSX-DB'],['schema_version','1.5'],['import_notes','[]']]);
const futureSchemaBytes = new Uint8Array(XLSX.write(futureSchemaWorkbook, { bookType:'xlsx', type:'array' }));
assert.throws(() => parseWorkbook(futureSchemaBytes), /más reciente que el compatible/, 'Un cliente antiguo no debe guardar sobre columnas de un esquema posterior.');
const mislabeledSchemaWorkbook = XLSX.read(bytes, { type:'array' });
mislabeledSchemaWorkbook.Sheets.Control = XLSX.utils.aoa_to_sheet([['clave','valor'],['formato','ObraStock-XLSX-DB'],['schema_version','1.4'],['import_notes','[]']]);
const mislabeledSchemaBytes = new Uint8Array(XLSX.write(mislabeledSchemaWorkbook, { bookType:'xlsx', type:'array' }));
assert.throws(() => parseWorkbook(mislabeledSchemaBytes), /reversal_of_movement_id/, 'Un libro que declara 1.4 no debe aceptar una hoja Movimientos a medias.');
const legacyAttachmentWorkbook = XLSX.read(bytes, { type:'array' });
legacyAttachmentWorkbook.Sheets.Adjuntos = XLSX.utils.aoa_to_sheet([
  ['attachment_id','tool_id','kind','slot','dropbox_path','name','mime_type','size_bytes','created_at'],
  [1,1,'manual',0,'/Adjuntos/manual-antiguo.pdf','manual-antiguo.pdf','application/pdf',123,'2025-01-01T00:00:00Z'],
]);
const legacyAttachmentDoc = parseWorkbook(new Uint8Array(XLSX.write(legacyAttachmentWorkbook, { bookType:'xlsx', type:'array' })));
assert.equal(legacyAttachmentDoc.attachments[0].performed_date, '', 'Un libro antiguo sin la columna nueva lee la fecha como vacía, sin perder el adjunto.');
assert.equal(getState(legacyAttachmentDoc, '/Modelo_inventario.xlsx').tools.find(tool => tool.id === 1).manual_path, '/Adjuntos/manual-antiguo.pdf');

// Ficha técnica reemplazable y revisiones sin límite, ordenadas por fecha y persistidas en XLSX.
doc = freshDoc();
doc.attachments = [
  { attachment_id:1, tool_id:1, kind:'manual', slot:0, dropbox_path:'/Adjuntos/manual.pdf', name:'manual.pdf', mime_type:'application/pdf', size_bytes:100, created_at:'2025-01-01T00:00:00Z', performed_date:'' },
  { attachment_id:2, tool_id:1, kind:'technical_sheet', slot:0, dropbox_path:'/Adjuntos/ficha.pdf', name:'ficha.pdf', mime_type:'application/pdf', size_bytes:200, created_at:'2025-01-02T00:00:00Z', performed_date:'' },
  ...Array.from({ length:25 }, (_, index) => ({
    attachment_id:index + 3, tool_id:1, kind:'review', slot:0,
    dropbox_path:`/Adjuntos/revision-${index + 1}.pdf`, name:`revision-${index + 1}.pdf`, mime_type:'application/pdf', size_bytes:300,
    created_at:`2025-02-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
    performed_date:`2025-02-${String(index + 1).padStart(2, '0')}`,
  })),
];
const attachmentState = getState(doc, '/Modelo_inventario.xlsx').tools.find(tool => tool.id === 1);
assert.equal(attachmentState.technical_sheet_path, '/Adjuntos/ficha.pdf');
assert.equal(attachmentState.technical_sheet_name, 'ficha.pdf');
assert.equal(attachmentState.manual_path, '/Adjuntos/manual.pdf', 'La ficha técnica no debe sustituir el manual existente.');
assert.equal(attachmentState.reviews.length, 25, 'No debe haber límite artificial de revisiones.');
assert.equal(attachmentState.reviews[0].date, '2025-02-25', 'El historial se muestra de más reciente a más antiguo.');
assert.equal(attachmentState.reviews.at(-1).date, '2025-02-01');
const attachmentRoundtrip = parseWorkbook(serializeWorkbook(doc));
assert.equal(attachmentRoundtrip.attachments.length, 27);
assert.equal(attachmentRoundtrip.attachments.find(item => item.kind === 'review').performed_date, '2025-02-01');
assert.equal(attachmentRoundtrip.control.schema_version, '1.4');
const reviewEditDoc = JSON.parse(JSON.stringify(doc));
const updatedReview = mutateDoc(reviewEditDoc, 'update_review', { attachment_id:3, performed_date:'2025-02-02' });
assert.equal(updatedReview.result.attachment_id,3);
assert.equal(reviewEditDoc.attachments.find(item=>item.attachment_id===3).performed_date,'2025-02-02','La fecha de una revisión existente debe poder corregirse sin cambiar la fila Adjuntos.');
assert.throws(()=>mutateDoc(reviewEditDoc,'update_review',{attachment_id:3,performed_date:'2025-02-30'}),/no es válida/,'No debe aceptar una fecha de revisión imposible.');
const removedReview = mutateDoc(reviewEditDoc,'delete_review',{attachment_id:3});
assert.equal(removedReview.result.deleted_review_id,3);
assert.equal(removedReview.result.removed_path,'/Adjuntos/revision-1.pdf');
assert.equal(reviewEditDoc.attachments.filter(item=>item.kind==='review').length,24,'Eliminar una revisión debe quitar solo la fila elegida.');
assert.equal(reviewEditDoc.attachments.some(item=>item.attachment_id===4),true,'Las demás revisiones deben conservarse.');
assert.equal(parseWorkbook(serializeWorkbook(reviewEditDoc)).control.schema_version,'1.4','El libro se serializa con el esquema actualizado, sin perder el historial de revisiones.');
assert.throws(()=>mutateDoc(reviewEditDoc,'delete_review',{attachment_id:999}),/ya no está disponible/,'No debe aceptar una revisión inexistente.');
const attachmentWorkbook = XLSX.read(serializeWorkbook(doc), { type:'array' });
assert.deepEqual(XLSX.utils.sheet_to_json(attachmentWorkbook.Sheets.Adjuntos, { header:1 })[0], ['attachment_id','tool_id','kind','slot','dropbox_path','name','mime_type','size_bytes','created_at','performed_date']);
const technicalSheetRemoval = mutateDoc(doc, 'remove_attachment', { tool_id:1, kind:'technical_sheet' });
assert.equal(technicalSheetRemoval.result.removed_path, '/Adjuntos/ficha.pdf');
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(tool => tool.id === 1).technical_sheet_path, '');
assert.equal(doc.attachments.filter(item => item.kind === 'review').length, 25, 'Quitar la ficha técnica no debe borrar revisiones anteriores.');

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

// Revertir salidas crea filas correctivas vinculadas, conserva las originales y bloquea una segunda reversión.
doc = freshDoc();
const reversalDay = new Date().toISOString().slice(0, 10);
const stockTool = doc.tools.find(tool => tool.tracking_type === 'cantidad');
const exitOne = mutateDoc(doc, 'move_quantity', { tool_id:stockTool.tool_id, mode:'out', from_location_id:1, quantity:2, date:reversalDay, notes:'Salida accidental' });
const firstExitId = doc.movements[doc.movements.length - 1].movement_id;
const exitOneSnapshot = JSON.stringify(doc.movements[doc.movements.length - 1]);
const exitTwo = mutateDoc(doc, 'move_quantity', { tool_id:stockTool.tool_id, mode:'out', from_location_id:1, quantity:1, date:reversalDay, notes:'Otra salida' });
const secondExitId = doc.movements[doc.movements.length - 1].movement_id;
const beforeReversalCount = doc.movements.length;
let reversalState = getState(doc, '/Modelo_inventario.xlsx');
assert.equal(reversalState.movements.find(movement => movement.id === firstExitId).to_name, 'Salida de stock', 'La salida se presenta como destino sin crear una localización ficticia.');
assert.equal(reversalState.movements.find(movement => movement.id === firstExitId).can_reverse, true);
assert.equal(reversalState.movements.find(movement => movement.id === secondExitId).can_reverse, true);
assert.equal(reversalState.movements.find(movement => movement.id === 1).can_reverse, false, 'Las entradas no se pueden seleccionar para revertir.');
assert.equal(doc.locations.length, 2, 'Representar la salida no añade una localización.');
const reversalOne = mutateDoc(doc, 'reverse_stock_outs', { movement_ids:[firstExitId] });
assert.equal(reversalOne.result.reversed_count, 1);
assert.equal(doc.movements.length, beforeReversalCount + 1, 'La reversión añade exactamente una fila nueva.');
assert.equal(JSON.stringify(doc.movements.find(movement => movement.movement_id === firstExitId)), exitOneSnapshot, 'La fila original permanece intacta.');
let correctiveRow = doc.movements.find(movement => movement.movement_id === reversalOne.result.movement_ids[0]);
assert.equal(correctiveRow.movement_type, 'revertido');
assert.equal(correctiveRow.from_location_id, null);
assert.equal(correctiveRow.to_location_id, 1, 'La cantidad vuelve a la localización de origen de la salida.');
assert.equal(correctiveRow.quantity, 2);
assert.equal(correctiveRow.reversal_of_movement_id, firstExitId);
reversalState = getState(doc, '/Modelo_inventario.xlsx');
assert.equal(reversalState.movements.find(movement => movement.id === firstExitId).is_reversed, true);
assert.equal(reversalState.movements.find(movement => movement.id === firstExitId).can_reverse, false, 'Tras una reversión desaparece la casilla de selección de esa salida.');
assert.equal(reversalState.tools.find(tool => tool.id === stockTool.tool_id).stock_by_location['1'], 4);
const beforeRejectedBulk = doc.movements.length;
assert.throws(() => mutateDoc(doc, 'reverse_stock_outs', { movement_ids:[firstExitId, secondExitId] }), /ya fue revertida/, 'Una selección mixta con una salida ya revertida debe rechazarse de forma atómica.');
assert.equal(doc.movements.length, beforeRejectedBulk, 'Un lote rechazado no debe dejar reversiones parciales.');
assert.equal(getState(doc, '/Modelo_inventario.xlsx').movements.find(movement => movement.id === secondExitId).can_reverse, true);
const reversalTwo = mutateDoc(doc, 'reverse_stock_outs', { movement_ids:[secondExitId] });
assert.equal(reversalTwo.result.reversed_count, 1);
assert.throws(() => mutateDoc(doc, 'reverse_stock_outs', { movement_ids:[firstExitId] }), /ya fue revertida/, 'No se debe permitir revertir dos veces la misma salida.');
assert.equal(getState(doc, '/Modelo_inventario.xlsx').tools.find(tool => tool.id === stockTool.tool_id).stock_by_location['1'], 5, 'El saldo vuelve exactamente a la cantidad previa a las dos salidas.');
const reversalWorkbookBytes = serializeWorkbook(doc);
const reversalWorkbook = XLSX.read(reversalWorkbookBytes, { type:'array' });
const reversalHeaders = XLSX.utils.sheet_to_json(reversalWorkbook.Sheets.Movimientos, { header:1 })[0];
assert.ok(reversalHeaders.includes('reversal_of_movement_id'));
assert.equal(XLSX.utils.sheet_to_json(reversalWorkbook.Sheets.Control, { header:1 }).find(row => row[0] === 'schema_version')[1], '1.4');
const reversalRoundtrip = parseWorkbook(reversalWorkbookBytes);
assert.equal(reversalRoundtrip.movements.find(movement => movement.movement_id === reversalOne.result.movement_ids[0]).reversal_of_movement_id, firstExitId);
assert.equal(getState(reversalRoundtrip, '/Modelo_inventario.xlsx').movements.find(movement => movement.id === firstExitId).can_reverse, false);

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

// Eliminar la ficha de un cliente inactivo conserva las localizaciones y su historial.
doc = freshDoc();
const clientToDelete = mutateDoc(doc, 'add_client', { name:'Cliente histórico', tax_id:'B-87654321' }).result.id;
const historicalLocationId = mutateDoc(doc, 'add_location', { name:'Obra con histórico', kind:'obra', client_id:clientToDelete }).result.id;
const fallbackLocationId = mutateDoc(doc, 'add_location', { name:'Almacén con histórico', kind:'almacen', client_id:clientToDelete }).result.id;
const historicalLocationRow = doc.locations.find(location => location.location_id === historicalLocationId);
historicalLocationRow.client_name = 'Nombre histórico anterior';
historicalLocationRow.client_tax_id = 'CIF-HISTÓRICO-01';
const fallbackLocationRow = doc.locations.find(location => location.location_id === fallbackLocationId);
fallbackLocationRow.client_name = '';
fallbackLocationRow.client_tax_id = '';
mutateDoc(doc, 'add_tool', { tracking_type:'individual', code:'CLIENT-DELETE-001', name:'Herramienta de obra', initial_location_id:historicalLocationId, initial_date:'2026-12-09' });
mutateDoc(doc, 'move_tool', { tool_id:3, to_location_id:1, date:'2026-12-10' });
const movementsBeforeClientDelete = JSON.stringify(doc.movements);
const historyBeforeClientDelete = JSON.stringify(queryLocation(doc, { location_id:historicalLocationId, date:'2026-12-09' }));
const stateBeforeActiveDelete = JSON.stringify({ clients:doc.clients, locations:doc.locations, movements:doc.movements });
let activeClientDeleteBlocked = false;
try { mutateDoc(doc, 'delete_client', { id:clientToDelete }); }
catch (e) { activeClientDeleteBlocked = /Solo se pueden eliminar clientes inactivos/.test(e.message); }
assert.ok(activeClientDeleteBlocked, 'No debe eliminar una ficha de cliente activa.');
assert.equal(JSON.stringify({ clients:doc.clients, locations:doc.locations, movements:doc.movements }), stateBeforeActiveDelete, 'Rechazar un cliente activo no debe alterar ningún dato.');
mutateDoc(doc, 'set_client_active', { id:clientToDelete, active:false });
const clientDeletion = mutateDoc(doc, 'delete_client', { id:clientToDelete });
assert.equal(clientDeletion.result.deleted_client_id, clientToDelete);
assert.equal(clientDeletion.result.unlinked_locations, 2, 'La respuesta debe indicar cuántas localizaciones quedan desvinculadas.');
assert.equal(doc.clients.some(client => client.client_id === clientToDelete), false, 'La ficha del cliente se elimina.');
assert.equal(doc.locations.find(location => location.location_id === historicalLocationId).client_id, null, 'Se quita el vínculo identificador con el cliente.');
assert.equal(doc.locations.find(location => location.location_id === historicalLocationId).client_name, 'Nombre histórico anterior', 'Se conserva el nombre histórico existente.');
assert.equal(doc.locations.find(location => location.location_id === historicalLocationId).client_tax_id, 'CIF-HISTÓRICO-01', 'Se conserva el CIF/NIF histórico existente.');
assert.equal(doc.locations.find(location => location.location_id === fallbackLocationId).client_name, 'Cliente histórico', 'Si falta el nombre copiado, se usa como respaldo el de la ficha eliminada.');
assert.equal(doc.locations.find(location => location.location_id === fallbackLocationId).client_tax_id, 'B-87654321', 'Si falta el CIF/NIF copiado, se usa como respaldo el de la ficha eliminada.');
assert.equal(JSON.stringify(doc.movements), movementsBeforeClientDelete, 'Eliminar un cliente no debe borrar ni modificar sus movimientos o historial.');
assert.equal(JSON.stringify(queryLocation(doc, { location_id:historicalLocationId, date:'2026-12-09' })), historyBeforeClientDelete, 'Las consultas históricas de las obras siguen funcionando.');
assert.equal(getState(doc, '/Modelo_inventario.xlsx').locations.find(location => location.id === historicalLocationId).client_id, null);
mutateDoc(doc, 'update_location', { id:historicalLocationId, name:'Obra con histórico editada', kind:'obra', client_id:'', client_snapshot_action:'keep' });
assert.equal(doc.locations.find(location => location.location_id === historicalLocationId).client_name, 'Nombre histórico anterior', 'Editar la localización sin cliente conserva el histórico si el usuario no lo quita.');
assert.equal(doc.locations.find(location => location.location_id === historicalLocationId).client_tax_id, 'CIF-HISTÓRICO-01');
const historyAfterLocationEdit = JSON.stringify(queryLocation(doc, { location_id:historicalLocationId, date:'2026-12-09' }));
const clientDeletionRoundtrip = parseWorkbook(serializeWorkbook(doc));
assert.equal(clientDeletionRoundtrip.control.schema_version, '1.4', 'El esquema 1.4 incorpora el vínculo de las reversiones de salidas.');
assert.equal(clientDeletionRoundtrip.clients.some(client => client.client_id === clientToDelete), false);
assert.equal(clientDeletionRoundtrip.locations.find(location => location.location_id === historicalLocationId).client_id, null);
assert.equal(clientDeletionRoundtrip.locations.find(location => location.location_id === historicalLocationId).client_name, 'Nombre histórico anterior');
assert.equal(clientDeletionRoundtrip.locations.find(location => location.location_id === historicalLocationId).client_tax_id, 'CIF-HISTÓRICO-01');
assert.equal(clientDeletionRoundtrip.locations.find(location => location.location_id === fallbackLocationId).client_name, 'Cliente histórico');
assert.equal(clientDeletionRoundtrip.locations.find(location => location.location_id === fallbackLocationId).client_tax_id, 'B-87654321');
assert.equal(clientDeletionRoundtrip.movements.length, doc.movements.length, 'La serialización XLSX conserva todos los movimientos.');
assert.equal(JSON.stringify(queryLocation(clientDeletionRoundtrip, { location_id:historicalLocationId, date:'2026-12-09' })), historyAfterLocationEdit, 'La historia de la obra se conserva también tras guardar y volver a leer el XLSX.');
mutateDoc(doc, 'update_location', { id:fallbackLocationId, name:'Almacén con histórico', kind:'almacen', client_id:'', client_snapshot_action:'clear' });
assert.equal(doc.locations.find(location => location.location_id === fallbackLocationId).client_name, '', 'El usuario puede quitar expresamente el nombre histórico desde la ficha de localización.');
assert.equal(doc.locations.find(location => location.location_id === fallbackLocationId).client_tax_id, '', 'El usuario puede quitar expresamente el CIF/NIF histórico desde la ficha de localización.');
console.log('PASS: eliminar clientes inactivos mantiene las localizaciones, los movimientos, el historial y la copia histórica de nombre/CIF-NIF; los activos se rechazan.');

// Eliminar solo artículos inactivos, con historial y referencias de adjuntos.
doc = freshDoc();
doc.tools.find(tool => tool.tool_id === 1).active = false;
doc.attachments = [
  { attachment_id:1, tool_id:1, kind:'image', slot:1, dropbox_path:'/Adjuntos/compartido.png', name:'compartido.png' },
  { attachment_id:2, tool_id:1, kind:'manual', slot:0, dropbox_path:'/Adjuntos/manual.pdf', name:'manual.pdf' },
  { attachment_id:3, tool_id:2, kind:'image', slot:1, dropbox_path:'/Adjuntos/compartido.png', name:'compartido.png' },
];
let activeToolDeleteBlocked = false;
try { mutateDoc(doc, 'delete_tool', { tool_id:2 }); }
catch (e) { activeToolDeleteBlocked = /Solo se pueden eliminar artículos inactivos/.test(e.message); }
assert.ok(activeToolDeleteBlocked, 'No debe permitir eliminar fichas activas.');
const toolDeletion = mutateDoc(doc, 'delete_tool', { tool_id:1 });
assert.equal(toolDeletion.result.deleted_movements, 1);
assert.equal(toolDeletion.result.deleted_attachments, 2);
assert.deepEqual(Array.from(toolDeletion.result.attachment_paths).sort(), ['/Adjuntos/compartido.png','/Adjuntos/manual.pdf']);
assert.equal(doc.tools.some(tool => tool.tool_id === 1), false);
assert.equal(doc.movements.some(movement => movement.tool_id === 1), false);
assert.equal(doc.attachments.some(attachment => attachment.tool_id === 1), false);
assert.equal(doc.attachments.some(attachment => attachment.tool_id === 2 && attachment.dropbox_path === '/Adjuntos/compartido.png'), true, 'Una referencia compartida de otra ficha debe conservarse.');

// Reiniciar vacía las hojas de datos y las notas de importación sin alterar el esquema en memoria.
doc = freshDoc();
doc.control.import_notes = JSON.stringify(['Nota de importación de prueba']);
const resetSchemaVersion = doc.control.schema_version;
const resetResult = mutateDoc(doc, 'reset_database');
assert.equal(JSON.stringify(resetResult.result.cleared), JSON.stringify({ clients:0, locations:2, tools:2, movements:2, attachments:0, import_notes:1 }));
assert.equal(doc.control.schema_version, resetSchemaVersion);
assert.equal(doc.control.import_notes, '[]');
assert.deepEqual([doc.clients.length,doc.locations.length,doc.tools.length,doc.movements.length,doc.attachments.length], [0,0,0,0,0]);
const resetWorkbook = XLSX.read(serializeWorkbook(doc), { type:'array' });
assert.deepEqual(resetWorkbook.SheetNames, ['Control','Clientes','Localizaciones','Herramientas','Movimientos','Adjuntos']);
for (const [sheet, headers] of Object.entries({
  Control:['clave','valor'], Clientes:['client_id','name','tax_id','address','postal_code','municipality','province','phone','email','contact_person','notes','active','created_at'],
  Localizaciones:['location_id','name','kind','active','notes','created_at','client_id','client_name','client_tax_id','maps_url'],
  Herramientas:['tool_id','code','tracking_type','name','category','brand','model','serial','manufacture_date','purchase_date','expiry_date','expiry_ignored','attributes_json','notes','unit','minimum_stock','active','deactivated_at','deactivation_reason','source_file'],
  Movimientos:['movement_id','tool_id','effective_date','movement_type','from_location_id','to_location_id','quantity','responsible','due_date','notes','created_at','reversal_of_movement_id'],
  Adjuntos:['attachment_id','tool_id','kind','slot','dropbox_path','name','mime_type','size_bytes','created_at','performed_date'],
})) assert.deepEqual(XLSX.utils.sheet_to_json(resetWorkbook.Sheets[sheet], { header:1 })[0], headers, `El reinicio debe mantener los encabezados de ${sheet}.`);
assert.equal(parseWorkbook(serializeWorkbook(doc)).control.import_notes, '[]');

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
