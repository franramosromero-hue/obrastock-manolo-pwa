// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const XLSX = require('../vendor/xlsx.full.min.js');

function fixtureBytes() {
  const wb = XLSX.utils.book_new();
  const sheets = {
    Control: [['clave','valor'],['formato','ObraStock-XLSX-DB'],['schema_version','1.0'],['import_notes','[]']],
    Localizaciones: [['location_id','name','kind','active','notes','created_at'],[1,'Almacén','almacen',true,'','2025-01-01T00:00:00Z']],
    Herramientas: [['tool_id','code','tracking_type','name','category','brand','model','serial','manufacture_date','purchase_date','expiry_date','expiry_ignored','attributes_json','notes','unit','minimum_stock','active','deactivated_at','deactivation_reason','source_file'],[1,'T-01','individual','Taladro de prueba','Taladro','','','','','','',false,'{}','','unidades',0,true,'','','']],
    Movimientos: [['movement_id','tool_id','effective_date','movement_type','from_location_id','to_location_id','quantity','responsible','due_date','notes','created_at'],[1,1,'2025-01-01','alta',null,1,1,'','','','2025-01-01T00:00:00Z']],
    Adjuntos: [['attachment_id','tool_id','kind','slot','dropbox_path','name','mime_type','size_bytes','created_at']],
  };
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return new Uint8Array(XLSX.write(wb, { bookType:'xlsx', type:'array' }));
}
function makeResponse(data, status = 200, headers = {}) {
  const body = data instanceof Uint8Array ? data : JSON.stringify(data);
  return new Response(body, { status, headers: { ...(data instanceof Uint8Array ? {} : { 'Content-Type':'application/json' }), ...headers } });
}
async function setupStore({ race = false, attachmentWriteRace = false, folderConflict = false, backupFailure = false, externalToolConflict = false } = {}) {
  const prefs = new Map();
  prefs.set('obrastock.dropbox.auth.v1', JSON.stringify({ access_token:'fake-access', refresh_token:'', expires_at:Date.now()+60*60*1000, account:null }));
  const localStorage = { getItem:k=>prefs.has(k)?prefs.get(k):null, setItem:(k,v)=>prefs.set(k,v), removeItem:k=>prefs.delete(k) };
  const session = new Map();
  const sessionStorage = { getItem:k=>session.has(k)?session.get(k):null, setItem:(k,v)=>session.set(k,v), removeItem:k=>session.delete(k) };
  let activeBytes = fixtureBytes();
  let currentRev = 'rev-1';
  let metadataCalls = 0;
  const uploads = [];
  const backupFiles = new Set();
  const folderPaths = new Set();
  const filePaths = new Set();
  const attachmentBytes = new Map();
  const progressEvents = [];
  let attachmentWriteRaceTriggered = false;
  if (folderConflict) folderPaths.add('/Adjuntos');
  const dropboxFetch = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/users/get_current_account')) return makeResponse({ account_id:'dbid:fake', email:'test@example.invalid', name:{display_name:'Prueba'} });
    if (u.includes('/files/get_metadata')) {
      const body = JSON.parse(options.body || '{}');
      if (backupFiles.has(body.path)) return makeResponse({ '.tag':'file', path_display:body.path, rev:'backup-file-rev', size:100 });
      if (folderPaths.has(body.path)) return makeResponse({ '.tag':'folder', name:body.path.split('/').pop(), path_display:body.path });
      if (filePaths.has(body.path)) return makeResponse({ '.tag':'file', name:body.path.split('/').pop(), path_display:body.path, rev:'attachment-rev', size:12 });
      if (body.path.startsWith('/Copias_de_seguridad/')) return makeResponse({ error_summary:'path/not_found/' },409);
      metadataCalls++;
      if (race && metadataCalls === 3) currentRev = 'rev-external';
      return makeResponse({ '.tag':'file', name:'Modelo_inventario.xlsx', path_display:body.path, rev:currentRev, size:activeBytes.length });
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
      const matches=[...backupFiles,...filePaths].filter(p=>p===path||p.startsWith(`${path}/`));
      matches.forEach(p=>{backupFiles.delete(p);filePaths.delete(p);attachmentBytes.delete(p);});
      return matches.length ? makeResponse({ metadata:{'.tag':'folder',path_display:path} }) : makeResponse({ error_summary:'path/not_found/' },409);
    }
    if (u.includes('/files/copy_v2')) {
      const body=JSON.parse(options.body);
      backupFiles.add(body.to_path);
      return makeResponse({ metadata:{'.tag':'file',path_display:body.to_path,name:body.to_path.split('/').pop()} });
    }
    if (u.includes('/files/list_folder')) return makeResponse({ entries:[], cursor:'test-cursor', has_more:false });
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
          currentRev = 'rev-external-during-attachment-save';
          return makeResponse({ error_summary:'path/conflict/file/' },409);
        }
        if (args.mode?.['.tag'] !== 'update' || args.mode.update !== currentRev) return makeResponse({ error_summary:'path/conflict/file/' },409);
        activeBytes = bytes; currentRev = `rev-${uploads.length+1}`;
        return makeResponse({ '.tag':'file', name:'Modelo_inventario.xlsx', path_display:args.path, rev:currentRev, size:bytes.length });
      }
      if (args.path.startsWith('/Copias_de_seguridad/')) {
        if (backupFailure && args.path.endsWith('/backup_complete.txt')) return makeResponse({ error_summary:'server_error' },500);
        backupFiles.add(args.path);
        return makeResponse({ '.tag':'file', name:args.path.split('/').pop(), path_display:args.path, rev:`backup-${uploads.length}`, size:bytes.length });
      }
      if (filePaths.has(args.path)) return makeResponse({ error_summary:'path/conflict/file/' },409);
      filePaths.add(args.path);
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
  return { store:window.ObraStore, uploads, window, session, progressEvents, filePaths, folderPaths, attachmentBytes, getRev:()=>currentRev, getBytes:()=>activeBytes, setRev:v=>{currentRev=v;}, setRaceRev:()=>{race=true;}, getMetadataCalls:()=>metadataCalls };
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
  assert.equal(XLSX.utils.sheet_to_json(reread.Sheets.Control,{header:1}).find(row=>row[0]==='schema_version')[1],'1.2');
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

  const backupFailureTest = await setupStore({ backupFailure:true });
  backupFailureTest.store.savePrefs({ backupPolicy:'manual' });
  await assert.rejects(backupFailureTest.store.createBackup(),/Dropbox: server_error/);
  assert.equal(backupFailureTest.progressEvents.map(e=>`${e.active}:${e.operation}`).join(','),'true:backup,false:','El progreso debe terminar también cuando falla la copia.');

  const orphanCleanupTest = await setupStore({ backupFailure:true });
  const cleanupImage = { name:'temporal.png', type:'image/png', size:pngBytes.length, arrayBuffer:async()=>pngBytes.buffer };
  await assert.rejects(orphanCleanupTest.store.uploadAttachment(1,'image1',cleanupImage),/Dropbox: server_error/);
  assert.equal(orphanCleanupTest.filePaths.size,0,'Si el XLSX no llega a escribirse, elimina el archivo nuevo que quedó sin vínculo.');
  assert.equal(orphanCleanupTest.store.getState().tools.find(tool=>tool.id===1).images[0].path,'');

  console.log('PASS: conflictos de Dropbox, vínculo seguro de adjuntos, progreso de guardados, adjuntos y copias, y almacenamiento XLSX.');
})().catch(error=>{console.error(error);process.exitCode=1;});
