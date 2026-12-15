// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const XLSX = require('../vendor/xlsx.full.min.js');

function fixtureBytes() {
  const wb = XLSX.utils.book_new();
  const sheets = {
    Control: [['clave','valor'],['formato','ObraStock-XLSX-DB'],['schema_version','1.4'],['import_notes','[]']],
    Localizaciones: [['location_id','name','kind','active','notes','created_at'],[1,'Almacén','almacen',true,'','2025-01-01T00:00:00Z']],
    Herramientas: [['tool_id','code','tracking_type','name','category','brand','model','serial','manufacture_date','purchase_date','expiry_date','expiry_ignored','attributes_json','notes','unit','minimum_stock','active','deactivated_at','deactivation_reason','source_file'],[1,'T-01','individual','Taladro de prueba','Taladro','','','','','','',false,'{}','','unidades',0,true,'','','']],
    Movimientos: [['movement_id','tool_id','effective_date','movement_type','from_location_id','to_location_id','quantity','responsible','due_date','notes','created_at','reversal_of_movement_id'],[1,1,'2025-01-01','alta',null,1,1,'','','','2025-01-01T00:00:00Z','']],
    Adjuntos: [['attachment_id','tool_id','kind','slot','dropbox_path','name','mime_type','size_bytes','created_at']],
  };
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return new Uint8Array(XLSX.write(wb, { bookType:'xlsx', type:'array' }));
}
function stockFixtureBytes() {
  const wb = XLSX.utils.book_new();
  const sheets = {
    Control: [['clave','valor'],['formato','ObraStock-XLSX-DB'],['schema_version','1.3'],['import_notes','[]']],
    Localizaciones: [['location_id','name','kind','active','notes','created_at'],[1,'Almacén','almacen',true,'','2025-01-01T00:00:00Z']],
    Herramientas: [
      ['tool_id','code','tracking_type','name','category','brand','model','serial','manufacture_date','purchase_date','expiry_date','expiry_ignored','attributes_json','notes','unit','minimum_stock','active','deactivated_at','deactivation_reason','source_file'],
      [1,'T-01','individual','Taladro de prueba','Taladro','','','','','','',false,'{}','','unidades',0,true,'','',''],
      [2,'','cantidad','Ranas de prueba','Ranas','','','','','','',false,'{}','','unidades',0,true,'','',''],
    ],
    Movimientos: [
      ['movement_id','tool_id','effective_date','movement_type','from_location_id','to_location_id','quantity','responsible','due_date','notes','created_at'],
      [1,1,'2025-01-01','alta',null,1,1,'','','','2025-01-01T00:00:00Z'],
      [2,2,'2025-01-01','entrada',null,1,15,'','','Existencias iniciales','2025-01-01T00:00:00Z'],
      [3,2,'2025-01-02','salida',1,null,10,'','','Salida accidental','2025-01-02T00:00:00Z'],
    ],
    Adjuntos: [['attachment_id','tool_id','kind','slot','dropbox_path','name','mime_type','size_bytes','created_at']],
  };
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return new Uint8Array(XLSX.write(wb, { bookType:'xlsx', type:'array' }));
}
function makeResponse(data, status = 200, headers = {}) {
  const body = data instanceof Uint8Array ? data : JSON.stringify(data);
  return new Response(body, { status, headers: { ...(data instanceof Uint8Array ? {} : { 'Content-Type':'application/json' }), ...headers } });
}
async function setupStore({ race = false, attachmentWriteRace = false, folderConflict = false, backupFailure = false, externalToolConflict = false, externalReviewConflict = false, folderListRace = false, resetCleanupRace = false, deleteCleanupRace = false, attachmentFiles = [], existingBackupFiles = [], initialBytes = null } = {}) {
  const prefs = new Map();
  prefs.set('obrastock.dropbox.auth.v1', JSON.stringify({ access_token:'fake-access', refresh_token:'', expires_at:Date.now()+60*60*1000, account:null }));
  const localStorage = { getItem:k=>prefs.has(k)?prefs.get(k):null, setItem:(k,v)=>prefs.set(k,v), removeItem:k=>prefs.delete(k) };
  const session = new Map();
  const sessionStorage = { getItem:k=>session.has(k)?session.get(k):null, setItem:(k,v)=>session.set(k,v), removeItem:k=>session.delete(k) };
  let activeBytes = initialBytes ? new Uint8Array(initialBytes) : fixtureBytes();
  let currentRev = 'rev-1';
  let metadataCalls = 0;
  const uploads = [];
  const backupFiles = new Set();
  const folderPaths = new Set();
  const filePaths = new Set();
  const attachmentBytes = new Map();
  const deleteFailurePaths = new Set();
  const progressEvents = [];
  let attachmentWriteRaceTriggered = false;
  let folderListRaceTriggered = false;
  let resetCleanupRaceTriggered = false;
  let deleteCleanupRaceTriggered = false;
  let lastUploadedAttachmentPath = '';
  const addFolderWithParents = path => {
    let current = path;
    while (current && current !== '/') {
      folderPaths.add(current);
      const slash = current.lastIndexOf('/');
      current = slash > 0 ? current.slice(0, slash) : '/';
    }
  };
  const addFile = (path, isBackup = false) => {
    (isBackup ? backupFiles : filePaths).add(path);
    const parent = path.slice(0, path.lastIndexOf('/')) || '/';
    addFolderWithParents(parent);
  };
  if (folderConflict) addFolderWithParents('/Adjuntos');
  for (const path of attachmentFiles) addFile(path);
  for (const path of existingBackupFiles) addFile(path, true);
  const dropboxFetch = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/users/get_current_account')) return makeResponse({ account_id:'dbid:fake', email:'test@example.invalid', name:{display_name:'Prueba'} });
    if (u.includes('/files/get_metadata')) {
      const body = JSON.parse(options.body || '{}');
      if (backupFiles.has(body.path)) return makeResponse({ '.tag':'file', path_display:body.path, rev:'backup-file-rev', size:100 });
      if (folderPaths.has(body.path)) return makeResponse({ '.tag':'folder', name:body.path.split('/').pop(), path_display:body.path });
      if (filePaths.has(body.path)) return makeResponse({ '.tag':'file', name:body.path.split('/').pop(), path_display:body.path, rev:'attachment-rev', size:12 });
      if (body.path === '/Modelo_inventario.xlsx') {
        metadataCalls++;
        if (race && metadataCalls === 3) currentRev = 'rev-external';
        return makeResponse({ '.tag':'file', name:'Modelo_inventario.xlsx', path_display:body.path, rev:currentRev, size:activeBytes.length });
      }
      return makeResponse({ error_summary:'path/not_found/' },409);
    }
    if (u.includes('/files/download')) {
      const path = JSON.parse(options.headers['Dropbox-API-Arg'] || '{}').path || '';
      if (attachmentBytes.has(path)) return makeResponse(attachmentBytes.get(path), 200, { 'Dropbox-API-Result':JSON.stringify({ name:path.split('/').pop() }) });
      return makeResponse(activeBytes, 200, { 'Dropbox-API-Result':JSON.stringify({ rev:currentRev, name:'Modelo_inventario.xlsx' }) });
    }
    if (u.includes('/files/create_folder_v2')) {
      const path=JSON.parse(options.body).path;
      if (folderConflict && path==='/Adjuntos' && folderPaths.has(path)) return makeResponse({ error_summary:'path/conflict/folder/', error:{'.tag':'path',path:{'.tag':'conflict',conflict:{'.tag':'folder'}}} },409);
      folderPaths.add(path);
      return makeResponse({ metadata:{'.tag':'folder',name:path.split('/').pop()} });
    }
    if (u.includes('/files/delete_v2')) {
      const path=JSON.parse(options.body).path;
      if (deleteFailurePaths.has(path)) return makeResponse({ error_summary:'server_error' },500);
      const wasFolder=folderPaths.has(path);
      const matches=[...backupFiles,...filePaths].filter(p=>p===path||p.startsWith(`${path}/`));
      matches.forEach(p=>{backupFiles.delete(p);filePaths.delete(p);attachmentBytes.delete(p);});
      if (!matches.length && wasFolder) folderPaths.delete(path);
      return matches.length || wasFolder ? makeResponse({ metadata:{'.tag':'folder',path_display:path} }) : makeResponse({ error_summary:'path/not_found/' },409);
    }
    if (u.includes('/files/copy_v2')) {
      const body=JSON.parse(options.body);
      backupFiles.add(body.to_path);
      return makeResponse({ metadata:{'.tag':'file',path_display:body.to_path,name:body.to_path.split('/').pop()} });
    }
    if (u.includes('/files/list_folder/continue')) return makeResponse({ entries:[], cursor:'test-cursor', has_more:false });
    if (u.includes('/files/list_folder')) {
      const body=JSON.parse(options.body || '{}');
      const parent=body.path || '/';
      if (folderListRace && parent === '/Adjuntos' && !folderListRaceTriggered) {
        folderListRaceTriggered = true;
        currentRev = 'rev-external-during-reset-list';
      }
      const parentOf=path=>path.slice(0,path.lastIndexOf('/')) || '/';
      const entries=[];
      for (const path of folderPaths) if (path !== parent && parentOf(path) === parent) entries.push({ '.tag':'folder', name:path.split('/').pop(), path_display:path, path_lower:path.toLowerCase() });
      for (const path of [...filePaths,...backupFiles]) if (parentOf(path) === parent) entries.push({ '.tag':'file', name:path.split('/').pop(), path_display:path, path_lower:path.toLowerCase(), size:12 });
      return makeResponse({ entries, cursor:'test-cursor', has_more:false });
    }
    if (u.includes('/files/upload')) {
      const args = JSON.parse(options.headers['Dropbox-API-Arg']);
      uploads.push({ path:args.path, mode:args.mode });
      const bytes = options.body instanceof Uint8Array ? options.body : new Uint8Array(await options.body.arrayBuffer());
      if (args.path === '/Modelo_inventario.xlsx') {
        if (attachmentWriteRace && !attachmentWriteRaceTriggered) {
          attachmentWriteRaceTriggered = true;
          if (externalToolConflict) {
            const remoteWb = XLSX.read(activeBytes,{type:'array'});
            const remoteRows = XLSX.utils.sheet_to_json(remoteWb.Sheets.Herramientas,{header:1});
            remoteRows[1][3] = 'Edición remota';
            remoteWb.Sheets.Herramientas = XLSX.utils.aoa_to_sheet(remoteRows);
            activeBytes = new Uint8Array(XLSX.write(remoteWb,{bookType:'xlsx',type:'array'}));
          }
          if (externalReviewConflict) {
            const remoteWb = XLSX.read(activeBytes,{type:'array'});
            const remoteRows = XLSX.utils.sheet_to_json(remoteWb.Sheets.Adjuntos,{header:1});
            const headers = remoteRows[0] || [];
            const reviewRow = remoteRows.find(row => row[headers.indexOf('kind')] === 'review');
            if (reviewRow && headers.includes('performed_date')) {
              reviewRow[headers.indexOf('performed_date')] = '2025-02-15';
              remoteWb.Sheets.Adjuntos = XLSX.utils.aoa_to_sheet(remoteRows);
              activeBytes = new Uint8Array(XLSX.write(remoteWb,{bookType:'xlsx',type:'array'}));
            }
          }
          currentRev = 'rev-external-during-attachment-save';
          return makeResponse({ error_summary:'path/conflict/file/' },409);
        }
        if (args.mode?.['.tag'] !== 'update' || args.mode.update !== currentRev) return makeResponse({ error_summary:'path/conflict/file/' },409);
        activeBytes = bytes; currentRev = `rev-${uploads.length+1}`;
        const uploadedRev = currentRev;
        if (resetCleanupRace && !resetCleanupRaceTriggered) {
          resetCleanupRaceTriggered = true;
          currentRev = 'rev-external-after-reset-save';
        }
        if (deleteCleanupRace && !deleteCleanupRaceTriggered && lastUploadedAttachmentPath) {
          const uploadedBook = XLSX.read(activeBytes,{type:'array'});
          const toolRows = XLSX.utils.sheet_to_json(uploadedBook.Sheets.Herramientas,{header:1});
          if (toolRows.length === 1) {
            const attachmentRows = XLSX.utils.sheet_to_json(uploadedBook.Sheets.Adjuntos,{header:1});
            attachmentRows.push([99,1,'image',1,lastUploadedAttachmentPath,'shared-remotely.png','image/png',12,'2025-01-03T00:00:00Z']);
            uploadedBook.Sheets.Adjuntos = XLSX.utils.aoa_to_sheet(attachmentRows);
            activeBytes = new Uint8Array(XLSX.write(uploadedBook,{bookType:'xlsx',type:'array'}));
            currentRev = 'rev-external-after-delete-save';
            deleteCleanupRaceTriggered = true;
          }
        }
        return makeResponse({ '.tag':'file', name:'Modelo_inventario.xlsx', path_display:args.path, rev:uploadedRev, size:bytes.length });
      }
      if (args.path.startsWith('/Copias_de_seguridad/')) {
        if (backupFailure && args.path.endsWith('/backup_complete.txt')) return makeResponse({ error_summary:'server_error' },500);
        backupFiles.add(args.path);
        return makeResponse({ '.tag':'file', name:args.path.split('/').pop(), path_display:args.path, rev:`backup-${uploads.length}`, size:bytes.length });
      }
      if (filePaths.has(args.path)) return makeResponse({ error_summary:'path/conflict/file/' },409);
      filePaths.add(args.path);
      lastUploadedAttachmentPath = args.path;
      attachmentBytes.set(args.path, bytes);
      return makeResponse({ '.tag':'file', name:args.path.split('/').pop(), path_display:args.path, rev:`attachment-${uploads.length}`, size:bytes.length });
    }
    throw new Error(`Unexpected Dropbox request: ${u}`);
  };
  const location = { href:'https://example.test/obrastock/', assigned:'', assign(url){ this.assigned=url; } };
  class TestCustomEvent { constructor(type, init = {}) { this.type=type; this.detail=init.detail || {}; } }
  const window = { XLSX, isSecureContext:true, location, confirm:()=>true, dispatchEvent(event){ if (event.type==='obrastock:operation-progress') progressEvents.push({ ...event.detail }); return true; } };
  const sandbox = {
    window, localStorage, sessionStorage, crypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, CustomEvent:TestCustomEvent,
    URL, URLSearchParams, Date, Math, Number, String, Object, Map, Set, JSON, btoa, atob,
    fetch:dropboxFetch, Response, console,
  };
  const source = fs.readFileSync(require.resolve('../storage.js'),'utf8');
  vm.runInNewContext(source,sandbox,{filename:'storage.js'});
  window.ObraStore.savePrefs({ appKey:'fake-app-key' });
  // savePrefs clears existing auth if the key changes; restore the fake test token.
  localStorage.setItem('obrastock.dropbox.auth.v1',JSON.stringify({ access_token:'fake-access', refresh_token:'', expires_at:Date.now()+60*60*1000, account:null }));
  await window.ObraStore.initialize();
  await window.ObraStore.loadWorkbook();
  return { store:window.ObraStore, uploads, window, session, progressEvents, filePaths, folderPaths, backupFiles, attachmentBytes, getRev:()=>currentRev, getBytes:()=>activeBytes, setBytes:bytes=>{activeBytes=bytes;}, setRev:v=>{currentRev=v;}, setRaceRev:()=>{race=true;}, setAttachmentWriteRace:()=>{attachmentWriteRace=true;attachmentWriteRaceTriggered=false;}, setDeleteFailure:path=>deleteFailurePaths.add(path), getMetadataCalls:()=>metadataCalls };
}

(async()=>{
  const test = await setupStore();
  assert.equal(test.store.getPrefs().backupPolicy,'daily');
  assert.equal(test.store.getPrefs().retention,10);
  test.store.savePrefs({ backupPolicy:'manual' });
  const testMapUrl = 'https://maps.app.goo.gl/abc123';
  const created = await test.store.action('add_location',{name:'Lugar añadido',kind:'otro',maps_url:testMapUrl});
  assert.equal(test.progressEvents.slice(0,4).map(e=>`${e.active}:${e.operation}`).join(','),'true:save,true:save,true:save,false:','La barra debe cubrir la sincronización y mantenerse activa hasta completar el guardado del XLSX.');
  assert.equal(created.id,2);
  assert.equal(test.store.getState().locations.length,2);
  assert.equal(test.uploads.some(u=>u.path.startsWith('/Copias_de_seguridad/')),false,'No debe ejecutar copias automáticas con la opción inicial manual.');
  const liveWrite = test.uploads.find(u=>u.path==='/Modelo_inventario.xlsx');
  assert.ok(liveWrite);
  assert.equal(liveWrite.mode['.tag'],'update');
  assert.equal(liveWrite.mode.update,'rev-1');
  assert.notEqual(test.getRev(),'rev-1');
  const reread = XLSX.read(test.getBytes(),{type:'array'});
  const savedLocationRows = XLSX.utils.sheet_to_json(reread.Sheets.Localizaciones,{header:1});
  assert.equal(savedLocationRows[2][1],'Lugar añadido');
  const savedLocationHeaders = savedLocationRows[0];
  const savedLocation = savedLocationRows.find(row=>row[savedLocationHeaders.indexOf('location_id')]===created.id);
  assert.equal(savedLocation[savedLocationHeaders.indexOf('maps_url')],testMapUrl,'El enlace de Google Maps debe guardarse en la columna opcional de Localizaciones.');
  assert.ok(reread.SheetNames.includes('Clientes'), 'La primera escritura migra el libro antiguo añadiendo la hoja Clientes.');
  assert.equal(XLSX.utils.sheet_to_json(reread.Sheets.Control,{header:1}).find(row=>row[0]==='schema_version')[1],'1.4');
  const savedClient = await test.store.action('add_client',{name:'Cliente Dropbox de prueba',tax_id:'B90000001',municipality:'Sevilla'});
  const linkedLocation = await test.store.action('add_location',{name:'Obra con cliente',kind:'obra',client_id:savedClient.id});
  assert.equal(test.store.getState().clients.find(client=>client.id===savedClient.id).tax_id,'B90000001');
  const linkedState = test.store.getState().locations.find(location=>location.id===linkedLocation.id);
  assert.equal(linkedState.client_name,'Cliente Dropbox de prueba');
  assert.equal(linkedState.client_tax_id,'B90000001');
  const clientBook = XLSX.read(test.getBytes(),{type:'array'});
  const locationRows = XLSX.utils.sheet_to_json(clientBook.Sheets.Localizaciones,{header:1});
  const locationHeaders = locationRows[0];
  const savedLocationRow = locationRows.find(row=>row[locationHeaders.indexOf('location_id')]===linkedLocation.id);
  assert.equal(savedLocationRow[locationHeaders.indexOf('client_id')],savedClient.id);
  assert.equal(savedLocationRow[locationHeaders.indexOf('client_name')],'Cliente Dropbox de prueba');
  assert.equal(savedLocationRow[locationHeaders.indexOf('client_tax_id')],'B90000001');
  const backupProgressStart = test.progressEvents.length;
  const backup = await test.store.createBackup();
  assert.equal(test.progressEvents.slice(backupProgressStart).map(e=>`${e.active}:${e.operation}`).join(','),'true:backup,false:','La copia debe emitir el inicio y el fin del progreso.');
  assert.match(backup.name,/^manual_/);
  assert.ok(test.uploads.some(u=>u.path===`/Copias_de_seguridad/${backup.name}/Modelo_inventario.xlsx`));
  assert.ok(test.uploads.some(u=>u.path===`/Copias_de_seguridad/${backup.name}/backup_complete.txt`));
  const metadataBeforeExternalBackup=test.getMetadataCalls();
  test.setRev('rev-external-before-manual-backup');
  await test.store.action('backup');
  assert.ok(test.getMetadataCalls()>=metadataBeforeExternalBackup+2,'La copia manual debe sincronizar si la revisión remota ha cambiado.');

  // Automatic daily backup writes one complete snapshot, then skips further changes that day.
  test.store.savePrefs({ backupPolicy:'daily' });
  await test.store.action('add_location',{name:'Lugar diario',kind:'otro'});
  const dailyBackups = test.uploads.filter(u=>u.path.startsWith('/Copias_de_seguridad/backup_'));
  assert.equal(dailyBackups.length,2,'La copia diaria debe incluir libro y marcador de completado.');
  await test.store.action('add_location',{name:'Segundo cambio diario',kind:'otro'});
  assert.equal(test.uploads.filter(u=>u.path.startsWith('/Copias_de_seguridad/backup_')).length,2,'No debe crear otra copia diaria tras confirmar la completa.');

  test.store.clearAuth();
  await test.store.startOAuth();
  const authUrl = new URL(test.window.location.assigned);
  assert.equal(authUrl.searchParams.get('token_access_type'),'offline');
  assert.equal(authUrl.searchParams.get('code_challenge_method'),'S256');
  assert.ok(authUrl.searchParams.get('scope').includes('files.metadata.write'));
  assert.ok(authUrl.searchParams.get('scope').includes('files.content.write'));
  assert.ok(test.session.has('obrastock.dropbox.oauth_pending.v1'));

  // Reversión de stock con libro XLSX 1.3 legado y escritura condicional de Dropbox.
  const stockReversalTest = await setupStore({ initialBytes:stockFixtureBytes() });
  stockReversalTest.store.savePrefs({ backupPolicy:'manual' });
  const stockRevisionBefore = stockReversalTest.getRev();
  assert.equal(stockReversalTest.store.getState().tools.find(tool=>tool.id===2).stock_by_location['1'],5);
  const stockReversal = await stockReversalTest.store.action('reverse_stock_outs',{movement_ids:[3]});
  assert.ok(stockReversalTest.backupFiles.size >= 2,'La migración de XLSX 1.3 debe crear una copia completa antes de la primera escritura incluso con copias automáticas desactivadas.');
  assert.equal(stockReversal.reversed_count,1);
  assert.equal(stockReversalTest.store.getState().tools.find(tool=>tool.id===2).stock_by_location['1'],15);
  assert.equal(stockReversalTest.store.getState().movements.find(movement=>movement.id===3).can_reverse,false);
  const stockReversalBook = XLSX.read(stockReversalTest.getBytes(),{type:'array'});
  const stockMovementRows = XLSX.utils.sheet_to_json(stockReversalBook.Sheets.Movimientos,{header:1});
  const stockMovementHeaders = stockMovementRows[0];
  assert.ok(stockMovementHeaders.includes('reversal_of_movement_id'));
  const savedReversalRow = stockMovementRows.find(row=>row[stockMovementHeaders.indexOf('movement_type')]==='revertido');
  assert.equal(savedReversalRow[stockMovementHeaders.indexOf('reversal_of_movement_id')],3);
  assert.equal(savedReversalRow[stockMovementHeaders.indexOf('to_location_id')],1);
  assert.equal(savedReversalRow[stockMovementHeaders.indexOf('quantity')],10);
  assert.equal(stockReversalTest.uploads.find(upload=>upload.path==='/Modelo_inventario.xlsx').mode.update,stockRevisionBefore,'La reversión conserva el guardado condicional por revisión estricta.');
  assert.equal(XLSX.utils.sheet_to_json(stockReversalBook.Sheets.Control,{header:1}).find(row=>row[0]==='schema_version')[1],'1.4','El primer guardado migra el XLSX legado a 1.4.');

  const stockReversalConflict = await setupStore({ initialBytes:stockFixtureBytes(), race:true });
  stockReversalConflict.store.savePrefs({ backupPolicy:'manual' });
  await assert.rejects(stockReversalConflict.store.action('reverse_stock_outs',{movement_ids:[3]}),error=>error.code==='DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced,'Una edición remota concurrente debe detener la reversión sin sobrescribirla.');
  assert.equal(stockReversalConflict.uploads.filter(upload=>upload.path==='/Modelo_inventario.xlsx').length,0,'No se debe guardar ninguna reversión tras un conflicto de revisión.');
  assert.equal(stockReversalConflict.store.getState().tools.find(tool=>tool.id===2).stock_by_location['1'],5,'El stock remoto o previo debe quedar intacto tras el conflicto.');

  const conflict = await setupStore({race:true});
  let conflicted = false;
  try { await conflict.store.action('add_location',{name:'No debe pisar',kind:'otro'}); }
  catch (e) { conflicted = /El libro cambió/.test(e.message); }
  assert.ok(conflicted,'Debe detectar cambios en Dropbox antes de sobrescribir.');
  assert.equal(conflict.uploads.filter(u=>u.path==='/Modelo_inventario.xlsx').length,0,'No se debe subir el cambio en caso de conflicto.');

  const toolEditRace = await setupStore({ attachmentWriteRace:true });
  const toolEdit = { id:1, code:'T-01', name:'Taladro actualizado', category:'Taladro', brand:'', model:'', serial:'', manufacture_date:'', purchase_date:'', expiry_date:'', expiry_ignored:false, attributes:'', notes:'', unit:'unidades', minimum_stock:0 };
  await toolEditRace.store.action('update_tool',toolEdit);
  assert.equal(toolEditRace.uploads.filter(u=>u.path==='/Modelo_inventario.xlsx').length,2,'La edición de ficha debe reintentarse tras sincronizar una revisión concurrente.');
  assert.equal(toolEditRace.store.getState().tools.find(tool=>tool.id===1).name,'Taladro actualizado');

  const sameToolConflict = await setupStore({ attachmentWriteRace:true, externalToolConflict:true });
  let protectedEdit = false;
  try { await sameToolConflict.store.action('update_tool',toolEdit); }
  catch (e) { protectedEdit = e.code==='DROPBOX_WORKBOOK_REVISION_CONFLICT' && /no pisarlos/.test(e.message); }
  assert.ok(protectedEdit,'No debe reintentar sobre cambios remotos concurrentes en los mismos campos de la ficha.');
  assert.equal(sameToolConflict.uploads.filter(u=>u.path==='/Modelo_inventario.xlsx').length,1,'No debe sobrescribir la ficha que ya cambió en Dropbox.');
  assert.equal(sameToolConflict.store.getState().tools.find(tool=>tool.id===1).name,'Edición remota');

  const attachmentTest = await setupStore({ folderConflict:true, attachmentWriteRace:true });
  attachmentTest.store.savePrefs({ backupPolicy:'manual' });
  const pngBytes = new Uint8Array([137,80,78,71,13,10,26,10]);
  const imageFile = { name:'prueba-temporal.png', type:'image/png', size:pngBytes.length, arrayBuffer:async()=>pngBytes.buffer };
  const uploaded = await attachmentTest.store.uploadAttachment(1,'image1',imageFile);
  assert.ok(attachmentTest.folderPaths.has('/Adjuntos'),'La carpeta ya existente debe reconocerse después del conflicto de creación.');
  const downloadedAttachment = await attachmentTest.store.downloadAttachment(uploaded.path);
  assert.equal(downloadedAttachment.name,uploaded.path.split('/').pop(),'La descarga previa debe conservar el nombre del archivo de Dropbox.');
  assert.deepEqual(Array.from(downloadedAttachment.bytes),Array.from(pngBytes),'El archivo descargado para la vista previa debe coincidir byte a byte con el adjunto.');
  assert.ok(attachmentTest.filePaths.has(uploaded.path),'La imagen debe haberse subido a Dropbox.');
  assert.equal(attachmentTest.uploads.filter(u=>u.path==='/Modelo_inventario.xlsx').length,2,'Ante un cambio concurrente, debe sincronizar y reintentar de forma segura el vínculo del adjunto.');
  assert.equal(attachmentTest.progressEvents[0].operation,'attachment','El progreso debe empezar antes de subir el archivo de imagen.');
  assert.ok(attachmentTest.progressEvents.slice(0,-1).every(e=>e.active),'La barra debe mantenerse activa a través del reintento de imagen y su guardado en XLSX.');
  assert.equal(attachmentTest.progressEvents.at(-1).active,false,'La barra debe ocultarse al terminar el guardado del adjunto.');
  const linkedTool = attachmentTest.store.getState().tools.find(tool=>tool.id===1);
  assert.equal(linkedTool.images[0].path,uploaded.path,'La imagen debe quedar vinculada en el libro XLSX tras el reintento.');
  const attachmentBook = XLSX.read(attachmentTest.getBytes(),{type:'array'});
  const attachmentRows = XLSX.utils.sheet_to_json(attachmentBook.Sheets.Adjuntos,{header:1});
  assert.equal(attachmentRows[1][4],uploaded.path,'El XLSX debe guardar la ruta de Dropbox de la imagen.');

  const pdfStore = await setupStore({ folderConflict:true });
  pdfStore.store.savePrefs({ backupPolicy:'manual' });
  const pdfBytes = new TextEncoder().encode('%PDF-1.4\nObraStock test\n%%EOF');
  const makePdfFile = name => ({ name, type:'application/pdf', size:pdfBytes.length, arrayBuffer:async()=>pdfBytes.buffer });
  const beforeInvalidReviewUploads = pdfStore.uploads.length;
  await assert.rejects(pdfStore.store.uploadAttachment(1,'review',makePdfFile('revision-sin-fecha.pdf')),/fecha de realización/,'No debe guardar una revisión sin fecha obligatoria.');
  await assert.rejects(pdfStore.store.uploadAttachment(1,'review',makePdfFile('revision-fecha-invalida.pdf'),'2025-02-30'),/no es válida/,'No debe aceptar una fecha imposible.');
  assert.equal(pdfStore.uploads.length,beforeInvalidReviewUploads,'La validación de fecha ocurre antes de subir archivos o modificar el XLSX.');
  const technicalV1 = await pdfStore.store.uploadAttachment(1,'technical_sheet',makePdfFile('ficha-v1.pdf'));
  const reviewOlder = await pdfStore.store.uploadAttachment(1,'review',makePdfFile('revision-2025.pdf'),'2025-01-12');
  const reviewNewer = await pdfStore.store.uploadAttachment(1,'review',makePdfFile('revision-2026.pdf'),'2026-12-08');
  const technicalV2 = await pdfStore.store.uploadAttachment(1,'technical_sheet',makePdfFile('ficha-v2.pdf'));
  const pdfTool = pdfStore.store.getState().tools.find(tool=>tool.id===1);
  assert.equal(pdfTool.technical_sheet_path,technicalV2.path,'La Ficha técnica vigente debe apuntar al archivo más reciente.');
  assert.equal(pdfTool.technical_sheet_name,'ficha-v2.pdf');
  assert.equal(pdfStore.filePaths.has(technicalV1.path),false,'Al reemplazar la Ficha técnica, el archivo vigente anterior se limpia tras guardar el libro.');
  assert.equal(pdfTool.reviews.length,2,'Cada nueva revisión se añade al historial, sin sustituir la anterior.');
  assert.equal(pdfTool.reviews[0].date,'2026-12-08');
  assert.equal(pdfTool.reviews[0].path,reviewNewer.path);
  assert.equal(pdfTool.reviews[1].date,'2025-01-12');
  assert.equal(pdfTool.reviews[1].path,reviewOlder.path);
  assert.equal(pdfStore.filePaths.has(reviewOlder.path),true,'Los PDFs históricos de revisión deben permanecer guardados.');
  const pdfWorkbook = XLSX.read(pdfStore.getBytes(),{type:'array'});
  const pdfRows = XLSX.utils.sheet_to_json(pdfWorkbook.Sheets.Adjuntos,{header:1});
  const pdfHeaders = pdfRows[0];
  assert.equal(pdfHeaders.at(-1),'performed_date','El XLSX incorpora la columna de fecha realizada.');
  const savedReviewRows = pdfRows.slice(1).filter(row=>row[pdfHeaders.indexOf('kind')]==='review');
  assert.equal(savedReviewRows.length,2);
  assert.deepEqual(savedReviewRows.map(row=>row[pdfHeaders.indexOf('performed_date')]).sort(),['2025-01-12','2026-12-08']);
  const correctedDate = await pdfStore.store.updateReview(reviewOlder.attachment_id,'2025-01-13');
  assert.equal(correctedDate.attachment_id,reviewOlder.attachment_id);
  let currentOlderReview = pdfStore.store.getState().tools.find(tool=>tool.id===1).reviews.find(review=>review.id===reviewOlder.attachment_id);
  assert.equal(currentOlderReview.date,'2025-01-13','La fecha de una revisión existente debe poder corregirse.');
  assert.equal(currentOlderReview.path,reviewOlder.path,'Corregir la fecha sin adjuntar un PDF debe conservar el archivo actual.');
  const replacementFile = makePdfFile('revision-2025-corregida.pdf');
  const replacedReview = await pdfStore.store.updateReview(reviewOlder.attachment_id,'2025-01-14',replacementFile);
  assert.equal(replacedReview.attachment_id,reviewOlder.attachment_id,'Reemplazar el PDF debe conservar la identidad de la revisión.');
  assert.notEqual(replacedReview.path,reviewOlder.path);
  assert.equal(replacedReview.name,'revision-2025-corregida.pdf');
  assert.equal(pdfStore.filePaths.has(reviewOlder.path),false,'El PDF anterior se limpia después de guardar y comprobar que no tiene referencias.');
  assert.ok(replacedReview.file_cleanup.deleted.includes(reviewOlder.path));
  currentOlderReview = pdfStore.store.getState().tools.find(tool=>tool.id===1).reviews.find(review=>review.id===reviewOlder.attachment_id);
  assert.equal(currentOlderReview.date,'2025-01-14');
  assert.equal(currentOlderReview.path,replacedReview.path);
  assert.equal(pdfStore.store.getState().tools.find(tool=>tool.id===1).reviews.length,2,'Reemplazar un PDF no debe crear otra fila ni perder otras revisiones.');

  const sharedReviewWb = XLSX.read(pdfStore.getBytes(),{type:'array'});
  const sharedReviewRows = XLSX.utils.sheet_to_json(sharedReviewWb.Sheets.Adjuntos,{header:1});
  const sharedHeaders = sharedReviewRows[0];
  const sharedOriginal = sharedReviewRows.find(row=>row[sharedHeaders.indexOf('attachment_id')]===reviewNewer.attachment_id);
  const sharedCopy = sharedOriginal.slice();
  sharedCopy[sharedHeaders.indexOf('attachment_id')] = 100;
  sharedCopy[sharedHeaders.indexOf('name')] = 'shared-review-reference.pdf';
  sharedReviewRows.push(sharedCopy);
  sharedReviewWb.Sheets.Adjuntos = XLSX.utils.aoa_to_sheet(sharedReviewRows);
  pdfStore.setBytes(new Uint8Array(XLSX.write(sharedReviewWb,{bookType:'xlsx',type:'array'})));
  pdfStore.setRev('rev-external-shared-review-reference');
  await pdfStore.store.loadWorkbook();
  const deletedSharedReview = await pdfStore.store.action('delete_review',{attachment_id:reviewNewer.attachment_id});
  assert.equal(deletedSharedReview.deleted_review_id,reviewNewer.attachment_id);
  assert.equal(pdfStore.store.getState().tools.find(tool=>tool.id===1).reviews.some(review=>review.id===reviewNewer.attachment_id),false,'La fila de revisión elegida debe salir del historial.');
  assert.equal(pdfStore.filePaths.has(reviewNewer.path),true,'Si otro registro conserva la misma ruta, el PDF debe permanecer en Dropbox.');
  assert.equal(deletedSharedReview.file_cleanup.still_referenced.length,1,'La eliminación debe informar que el PDF sigue referenciado.');
  const deletedLastReference = await pdfStore.store.action('delete_review',{attachment_id:100});
  assert.equal(pdfStore.filePaths.has(reviewNewer.path),false,'Al quitar la última referencia, el PDF puede borrarse de Dropbox.');
  assert.ok(deletedLastReference.file_cleanup.deleted.includes(reviewNewer.path));
  await pdfStore.store.action('remove_attachment',{tool_id:1,kind:'technical_sheet'});
  assert.equal(pdfStore.filePaths.has(technicalV2.path),false,'Quitar la Ficha técnica debe limpiar el archivo físico solo después de guardar el libro.');
  assert.equal(pdfStore.store.getState().tools.find(tool=>tool.id===1).reviews.length,1,'Quitar la Ficha técnica no debe afectar a la revisión que sigue en el historial.');

  const reviewRetryStore = await setupStore();
  reviewRetryStore.store.savePrefs({ backupPolicy:'manual' });
  const retryReview = await reviewRetryStore.store.uploadAttachment(1,'review',makePdfFile('revision-reintento.pdf'),'2025-02-01');
  reviewRetryStore.setAttachmentWriteRace();
  const retryDateResult = await reviewRetryStore.store.updateReview(retryReview.attachment_id,'2025-02-02');
  assert.equal(retryDateResult.attachment_id,retryReview.attachment_id,'Una edición de fecha debe conservar la identidad de la revisión tras un reintento seguro.');
  assert.equal(reviewRetryStore.store.getState().tools.find(tool=>tool.id===1).reviews[0].date,'2025-02-02');
  assert.equal(reviewRetryStore.uploads.filter(item=>item.path==='/Modelo_inventario.xlsx').length,3,'Si solo cambió la revisión del libro y la fila sigue intacta, la corrección puede reintentarse sobre el estado sincronizado.');
  reviewRetryStore.setAttachmentWriteRace();
  const retryDeleteResult = await reviewRetryStore.store.action('delete_review',{attachment_id:retryReview.attachment_id});
  assert.equal(retryDeleteResult.file_cleanup.deleted.length,1,'La eliminación reintentada debe retirar el PDF solo después del guardado.');
  assert.equal(reviewRetryStore.store.getState().tools.find(tool=>tool.id===1).reviews.length,0);
  assert.equal(reviewRetryStore.filePaths.has(retryReview.path),false);

  const changedReviewConflict = await setupStore({ externalReviewConflict:true });
  changedReviewConflict.store.savePrefs({ backupPolicy:'manual' });
  const protectedReview = await changedReviewConflict.store.uploadAttachment(1,'review',makePdfFile('revision-remota.pdf'),'2025-02-01');
  changedReviewConflict.setAttachmentWriteRace();
  await assert.rejects(changedReviewConflict.store.updateReview(protectedReview.attachment_id,'2025-02-02',makePdfFile('no-vincular.pdf')),/otra edición ya modificó este documento/,'Un reemplazo no debe pisar si Dropbox modificó la misma revisión durante la subida.');
  const protectedReviewState = changedReviewConflict.store.getState().tools.find(tool=>tool.id===1).reviews[0];
  assert.equal(protectedReviewState.date,'2025-02-15','Debe conservarse la fecha que llegó desde Dropbox.');
  assert.equal(protectedReviewState.path,protectedReview.path,'Debe conservarse el PDF remoto ya vinculado.');
  assert.equal(changedReviewConflict.filePaths.has(protectedReview.path),true,'El PDF original no se elimina cuando hay un conflicto sobre la misma revisión.');
  assert.equal([...changedReviewConflict.filePaths].some(path=>path.endsWith('_no-vincular.pdf')),false,'El nuevo PDF no vinculado se limpia si el conflicto impide sustituir la revisión.');

  const changedReviewDeleteConflict = await setupStore({ externalReviewConflict:true });
  changedReviewDeleteConflict.store.savePrefs({ backupPolicy:'manual' });
  const protectedDeleteReview = await changedReviewDeleteConflict.store.uploadAttachment(1,'review',makePdfFile('revision-no-borrar.pdf'),'2025-02-01');
  changedReviewDeleteConflict.setAttachmentWriteRace();
  await assert.rejects(changedReviewDeleteConflict.store.action('delete_review',{attachment_id:protectedDeleteReview.attachment_id}),/cambios en esta misma revisión/,'Una eliminación debe detenerse si Dropbox modificó esa misma revisión.');
  assert.equal(changedReviewDeleteConflict.store.getState().tools.find(tool=>tool.id===1).reviews[0].date,'2025-02-15','La eliminación conflictiva debe conservar los cambios remotos a la revisión.');
  assert.equal(changedReviewDeleteConflict.store.getState().tools.find(tool=>tool.id===1).reviews.length,1);
  assert.equal(changedReviewDeleteConflict.filePaths.has(protectedDeleteReview.path),true,'Un conflicto debe conservar el PDF que sigue referenciado.');

  const reviewDeleteFailure = await setupStore();
  reviewDeleteFailure.store.savePrefs({ backupPolicy:'manual' });
  const reviewWithPendingCleanup = await reviewDeleteFailure.store.uploadAttachment(1,'review',makePdfFile('revision-limpieza-pendiente.pdf'),'2025-02-01');
  reviewDeleteFailure.setDeleteFailure(reviewWithPendingCleanup.path);
  const reviewCleanupResult = await reviewDeleteFailure.store.action('delete_review',{attachment_id:reviewWithPendingCleanup.attachment_id});
  assert.equal(reviewDeleteFailure.store.getState().tools.find(tool=>tool.id===1).reviews.length,0,'El registro debe quitarse del historial cuando el XLSX se guarda aunque falle la limpieza física.');
  assert.equal(reviewDeleteFailure.filePaths.has(reviewWithPendingCleanup.path),true,'Si Dropbox rechaza el borrado, el PDF queda intacto para poder revisarlo.');
  assert.equal(reviewCleanupResult.file_cleanup.failed.length,1,'La app debe informar de la limpieza física pendiente.');

  const backupFailureTest = await setupStore({ backupFailure:true });
  backupFailureTest.store.savePrefs({ backupPolicy:'manual' });
  await assert.rejects(backupFailureTest.store.createBackup(),/Dropbox: server_error/);
  assert.equal(backupFailureTest.progressEvents.map(e=>`${e.active}:${e.operation}`).join(','),'true:backup,false:','El progreso debe terminar también cuando falla la copia.');

  const orphanCleanupTest = await setupStore({ backupFailure:true });
  const cleanupImage = { name:'temporal.png', type:'image/png', size:pngBytes.length, arrayBuffer:async()=>pngBytes.buffer };
  await assert.rejects(orphanCleanupTest.store.uploadAttachment(1,'image1',cleanupImage),/Dropbox: server_error/);
  assert.equal(orphanCleanupTest.filePaths.size,0,'Si el XLSX no llega a escribirse, elimina el archivo nuevo que quedó sin vínculo.');
  assert.equal(orphanCleanupTest.store.getState().tools.find(tool=>tool.id===1).images[0].path,'');

  const deleteToolTest = await setupStore({ folderConflict:true });
  deleteToolTest.store.savePrefs({ backupPolicy:'manual' });
  await assert.rejects(deleteToolTest.store.action('delete_tool',{tool_id:1}),/Solo se pueden eliminar artículos inactivos/);
  const deleteImageFile = { name:'herramienta.png', type:'image/png', size:pngBytes.length, arrayBuffer:async()=>pngBytes.buffer };
  const deleteUploaded = await deleteToolTest.store.uploadAttachment(1,'image1',deleteImageFile);
  await deleteToolTest.store.action('deactivate_tool',{tool_id:1,date:'2025-01-02',reason:'Prueba de eliminación'});
  const deletedTool = await deleteToolTest.store.action('delete_tool',{tool_id:1});
  assert.equal(deleteToolTest.store.getState().tools.length,0,'La ficha inactiva debe eliminarse del estado.');
  assert.equal(deleteToolTest.store.getState().movements.length,0,'El historial de movimientos de la ficha debe eliminarse.');
  assert.equal(deleteToolTest.filePaths.has(deleteUploaded.path),false,'El archivo físico vinculado debe borrarse de Dropbox simulado.');
  assert.equal(deletedTool.deleted_movements,2);
  assert.equal(deletedTool.deleted_attachments,1);
  assert.equal(deletedTool.file_cleanup.deleted.length,1);
  assert.equal(deletedTool.file_cleanup.failed.length,0);

  const partialDeleteTest = await setupStore({ folderConflict:true });
  partialDeleteTest.store.savePrefs({ backupPolicy:'manual' });
  const partialImage = { name:'no_borrar.png', type:'image/png', size:pngBytes.length, arrayBuffer:async()=>pngBytes.buffer };
  const partialUploaded = await partialDeleteTest.store.uploadAttachment(1,'image1',partialImage);
  await partialDeleteTest.store.action('deactivate_tool',{tool_id:1,date:'2025-01-02',reason:'Prueba parcial'});
  partialDeleteTest.setDeleteFailure(partialUploaded.path);
  const partialDelete = await partialDeleteTest.store.action('delete_tool',{tool_id:1});
  assert.equal(partialDeleteTest.store.getState().tools.length,0,'La ficha queda eliminada aunque Dropbox rechace borrar el archivo físico.');
  assert.equal(partialDeleteTest.filePaths.has(partialUploaded.path),true,'El resultado parcial debe dejar intacto el archivo que Dropbox no pudo borrar.');
  assert.equal(partialDelete.file_cleanup.failed.length,1,'La operación debe informar del archivo físico que quedó pendiente.');

  const sharedDeleteRaceTest = await setupStore({ folderConflict:true, deleteCleanupRace:true });
  sharedDeleteRaceTest.store.savePrefs({ backupPolicy:'manual' });
  const sharedRaceImage = { name:'compartido.png', type:'image/png', size:pngBytes.length, arrayBuffer:async()=>pngBytes.buffer };
  const sharedRaceUploaded = await sharedDeleteRaceTest.store.uploadAttachment(1,'image1',sharedRaceImage);
  await sharedDeleteRaceTest.store.action('deactivate_tool',{tool_id:1,date:'2025-01-02',reason:'Conflicto de adjunto compartido'});
  const sharedRaceDelete = await sharedDeleteRaceTest.store.action('delete_tool',{tool_id:1});
  assert.equal(sharedDeleteRaceTest.filePaths.has(sharedRaceUploaded.path),true,'Si una revisión remota vuelve a referenciar el archivo tras borrar la ficha, se debe conservar.');
  assert.equal(sharedRaceDelete.file_cleanup.still_referenced.length,1);
  assert.equal(sharedRaceDelete.file_cleanup.failed.length,0);

  const oldBackupFile = '/Copias_de_seguridad/backup_legacy/Modelo_inventario.xlsx';
  const resetTest = await setupStore({
    attachmentFiles:['/Adjuntos/orphan.bin','/Adjuntos/nested/no_vinculado.pdf','/Otra_carpeta/conservar.txt'],
    existingBackupFiles:[oldBackupFile],
  });
  resetTest.store.savePrefs({ backupPolicy:'daily', retention:1, theme:'light' });
  const resetPrefs = JSON.stringify(resetTest.store.getPrefs());
  const resetAuth = resetTest.store.getAuth()?.access_token;
  const resetResult = await resetTest.store.action('reset_database');
  assert.equal(resetResult.file_cleanup.complete,true,JSON.stringify(resetResult.file_cleanup));
  assert.equal(resetResult.file_cleanup.deleted.length,2,'El reinicio debe borrar también archivos huérfanos y los anidados en subcarpetas.');
  assert.equal(resetTest.filePaths.has('/Adjuntos/orphan.bin'),false);
  assert.equal(resetTest.filePaths.has('/Adjuntos/nested/no_vinculado.pdf'),false);
  assert.equal(resetTest.filePaths.has('/Otra_carpeta/conservar.txt'),true,'El reinicio no debe borrar archivos fuera de la carpeta configurada.');
  assert.equal(resetTest.backupFiles.has(oldBackupFile),true,'Las copias de seguridad existentes deben conservarse aunque la retención esté limitada.');
  assert.deepEqual(JSON.parse(JSON.stringify(resetTest.store.getPrefs())),JSON.parse(resetPrefs),'El reinicio no debe cambiar preferencias locales.');
  assert.equal(resetTest.store.getAuth()?.access_token,resetAuth,'El reinicio no debe desconectar Dropbox.');
  assert.equal(resetTest.store.getState().tools.length,0);
  assert.equal(resetTest.store.getState().locations.length,0);
  assert.equal(resetTest.store.getState().clients.length,0);
  assert.equal(resetTest.store.getState().movements.length,0);
  assert.deepEqual(JSON.parse(JSON.stringify(resetTest.store.getState().import_notes)),[]);
  const resetBook = XLSX.read(resetTest.getBytes(),{type:'array'});
  assert.deepEqual(resetBook.SheetNames,['Control','Clientes','Localizaciones','Herramientas','Movimientos','Adjuntos'],'El reinicio conserva las hojas del libro.');
  assert.deepEqual(XLSX.utils.sheet_to_json(resetBook.Sheets.Herramientas,{header:1})[0],['tool_id','code','tracking_type','name','category','brand','model','serial','manufacture_date','purchase_date','expiry_date','expiry_ignored','attributes_json','notes','unit','minimum_stock','active','deactivated_at','deactivation_reason','source_file']);
  assert.ok(resetTest.backupFiles.size >= 3,'La política diaria puede crear una copia previa, sin borrar las anteriores.');

  const resetRaceTest = await setupStore({ attachmentFiles:['/Adjuntos/no_tocar.png'], folderListRace:true });
  resetRaceTest.store.savePrefs({ backupPolicy:'manual' });
  await assert.rejects(resetRaceTest.store.action('reset_database'),error=>error.code==='DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced,'Si el libro cambia mientras se prepara el reinicio, debe abortarse antes de borrar archivos.');
  assert.equal(resetRaceTest.filePaths.has('/Adjuntos/no_tocar.png'),true,'Un conflicto concurrente no debe borrar adjuntos.');
  assert.equal(resetRaceTest.store.getState().tools.length,1,'Un conflicto concurrente no debe vaciar el libro.');

  const resetCleanupRaceTest = await setupStore({ attachmentFiles:['/Adjuntos/proteger.png'], resetCleanupRace:true });
  resetCleanupRaceTest.store.savePrefs({ backupPolicy:'manual' });
  const resetCleanupRace = await resetCleanupRaceTest.store.action('reset_database');
  assert.equal(resetCleanupRace.file_cleanup.complete,false,'Si el libro cambia justo después del reinicio, la limpieza física debe marcarse incompleta.');
  assert.ok(resetCleanupRace.file_cleanup.scan_errors.some(message=>/volvió a cambiar/.test(message)));
  assert.equal(resetCleanupRaceTest.filePaths.has('/Adjuntos/proteger.png'),true,'Si cambia la revisión después del reinicio, los archivos no deben borrarse.');
  assert.equal(resetCleanupRaceTest.store.getState().tools.length,0,'La escritura vacía queda guardada aunque la limpieza se detenga por un cambio posterior.');

  const unsafeResetTest = await setupStore();
  unsafeResetTest.store.savePrefs({ attachmentsPath:'/' });
  await assert.rejects(unsafeResetTest.store.action('reset_database'),/raíz de Dropbox/,'El reinicio debe impedir que la ruta de adjuntos sea la raíz de Dropbox.');
  assert.equal(unsafeResetTest.store.getState().tools.length,1);
  const overlapResetTest = await setupStore();
  overlapResetTest.store.savePrefs({ attachmentsPath:'/Copias_de_seguridad/Adjuntos' });
  await assert.rejects(overlapResetTest.store.action('reset_database'),/se solapa con la carpeta de copias/,'El reinicio debe proteger cualquier copia que pudiera quedar dentro de Adjuntos.');
  assert.equal(overlapResetTest.store.getState().tools.length,1);

  console.log('PASS: reversión de salidas con migración XLSX 1.4 y Dropbox simulado; conflictos, eliminación segura y reinicio con adjuntos y copias.');
})().catch(error=>{console.error(error);process.exitCode=1;});
