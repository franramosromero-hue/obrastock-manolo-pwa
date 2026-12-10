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
async function setupStore({ race = false } = {}) {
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
  const dropboxFetch = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/users/get_current_account')) return makeResponse({ account_id:'dbid:fake', email:'test@example.invalid', name:{display_name:'Prueba'} });
    if (u.includes('/files/get_metadata')) {
      const body = JSON.parse(options.body || '{}');
      if (body.path.startsWith('/Copias_de_seguridad/')) {
        if (backupFiles.has(body.path)) return makeResponse({ '.tag':'file', path_display:body.path, rev:'backup-file-rev', size:100 });
        return makeResponse({ error_summary:'path/not_found/' },409);
      }
      metadataCalls++;
      if (race && metadataCalls === 3) currentRev = 'rev-external';
      return makeResponse({ '.tag':'file', name:'Modelo_inventario.xlsx', path_display:body.path, rev:currentRev, size:activeBytes.length });
    }
    if (u.includes('/files/download')) {
      return makeResponse(activeBytes, 200, { 'Dropbox-API-Result':JSON.stringify({ rev:currentRev, name:'Modelo_inventario.xlsx' }) });
    }
    if (u.includes('/files/create_folder_v2')) return makeResponse({ metadata:{'.tag':'folder',name:JSON.parse(options.body).path.split('/').pop()} });
    if (u.includes('/files/delete_v2')) {
      const path=JSON.parse(options.body).path;
      const matches=[...backupFiles].filter(p=>p===path||p.startsWith(`${path}/`));
      matches.forEach(p=>backupFiles.delete(p));
      return matches.length ? makeResponse({ metadata:{'.tag':'folder',path_display:path} }) : makeResponse({ error_summary:'path/not_found/' },409);
    }
    if (u.includes('/files/list_folder')) return makeResponse({ entries:[], cursor:'test-cursor', has_more:false });
    if (u.includes('/files/upload')) {
      const args = JSON.parse(options.headers['Dropbox-API-Arg']);
      uploads.push({ path:args.path, mode:args.mode });
      const bytes = options.body instanceof Uint8Array ? options.body : new Uint8Array(await options.body.arrayBuffer());
      if (args.path === '/Modelo_inventario.xlsx') {
        if (args.mode?.['.tag'] !== 'update' || args.mode.update !== currentRev) return makeResponse({ error_summary:'path/conflict/file/' },409);
        activeBytes = bytes; currentRev = `rev-${uploads.length+1}`;
        return makeResponse({ '.tag':'file', name:'Modelo_inventario.xlsx', path_display:args.path, rev:currentRev, size:bytes.length });
      }
      backupFiles.add(args.path);
      return makeResponse({ '.tag':'file', name:args.path.split('/').pop(), path_display:args.path, rev:`backup-${uploads.length}`, size:bytes.length });
    }
    throw new Error(`Unexpected Dropbox request: ${u}`);
  };
  const location = { href:'https://example.test/obrastock/', assigned:'', assign(url){ this.assigned=url; } };
  const window = { XLSX, isSecureContext:true, location, confirm:()=>true };
  const sandbox = {
    window, localStorage, sessionStorage, crypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer,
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
  return { store:window.ObraStore, uploads, window, session, getRev:()=>currentRev, getBytes:()=>activeBytes, setRev:v=>{currentRev=v;}, setRaceRev:()=>{race=true;}, getMetadataCalls:()=>metadataCalls };
}

(async()=>{
  const test = await setupStore();
  assert.equal(test.store.getPrefs().backupPolicy,'daily');
  assert.equal(test.store.getPrefs().retention,10);
  test.store.savePrefs({ backupPolicy:'manual' });
  const created = await test.store.action('add_location',{name:'Lugar añadido',kind:'otro'});
  assert.equal(created.id,2);
  assert.equal(test.store.getState().locations.length,2);
  assert.equal(test.uploads.some(u=>u.path.startsWith('/Copias_de_seguridad/')),false,'No debe ejecutar copias automáticas con la opción inicial manual.');
  const liveWrite = test.uploads.find(u=>u.path==='/Modelo_inventario.xlsx');
  assert.ok(liveWrite);
  assert.equal(liveWrite.mode['.tag'],'update');
  assert.equal(liveWrite.mode.update,'rev-1');
  assert.notEqual(test.getRev(),'rev-1');
  const reread = XLSX.read(test.getBytes(),{type:'array'});
  assert.equal(XLSX.utils.sheet_to_json(reread.Sheets.Localizaciones,{header:1})[2][1],'Lugar añadido');
  const backup = await test.store.createBackup();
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
  console.log('PASS: almacenamiento usa revisión condicional de Dropbox y evita sobrescribir un cambio externo.');
})().catch(error=>{console.error(error);process.exitCode=1;});
