/* SPDX-License-Identifier: AGPL-3.0-or-later
 * ObraStock PWA: almacenamiento XLSX en Dropbox, OAuth PKCE y ajustes por dispositivo.
 */
(() => {
  'use strict';

  const PREF_KEY = 'obrastock.prefs.v1';
  const AUTH_KEY = 'obrastock.dropbox.auth.v1';
  const OAUTH_KEY = 'obrastock.dropbox.oauth_pending.v1';
  const XLSX = window.XLSX;
  const HEADERS = {
    Control: ['clave', 'valor'],
    Clientes: ['client_id', 'name', 'tax_id', 'address', 'postal_code', 'municipality', 'province', 'phone', 'email', 'contact_person', 'notes', 'active', 'created_at'],
    Localizaciones: ['location_id', 'name', 'kind', 'active', 'notes', 'created_at', 'client_id', 'client_name', 'client_tax_id', 'maps_url'],
    Herramientas: ['tool_id', 'code', 'tracking_type', 'name', 'category', 'brand', 'model', 'serial', 'manufacture_date', 'purchase_date', 'expiry_date', 'expiry_ignored', 'attributes_json', 'notes', 'unit', 'minimum_stock', 'active', 'deactivated_at', 'deactivation_reason', 'source_file'],
    Movimientos: ['movement_id', 'tool_id', 'effective_date', 'movement_type', 'from_location_id', 'to_location_id', 'quantity', 'responsible', 'due_date', 'notes', 'created_at', 'reversal_of_movement_id'],
    Adjuntos: ['attachment_id', 'tool_id', 'kind', 'slot', 'dropbox_path', 'name', 'mime_type', 'size_bytes', 'created_at', 'performed_date'],
  };
  const SUPPORTED_SCHEMA_MAJOR = 1;
  const SUPPORTED_SCHEMA_MINOR = 4;
  const DEFAULT_PREFS = {
    appKey: '',
    workbookPath: '/Modelo_inventario.xlsx',
    attachmentsPath: '/Adjuntos',
    backupPath: '/Copias_de_seguridad',
    backupPolicy: 'daily',
    retention: 10,
    theme: 'dark',
    localPassword: null,
  };

  function safeJson(text, fallback) {
    try { return JSON.parse(text); } catch (_) { return fallback; }
  }
  function readPrefs() {
    const saved = safeJson(localStorage.getItem(PREF_KEY) || '{}', {});
    return { ...DEFAULT_PREFS, ...(saved && typeof saved === 'object' ? saved : {}) };
  }
  let prefs = readPrefs();
  function getPrefs() { return { ...prefs }; }
  function savePrefs(changes) {
    const oldAppKey = prefs.appKey;
    const oldWorkbookPath = prefs.workbookPath;
    const next = { ...prefs, ...changes };
    next.appKey = String(next.appKey || '').trim();
    next.workbookPath = normalizeDropboxPath(next.workbookPath || DEFAULT_PREFS.workbookPath);
    next.attachmentsPath = normalizeDropboxPath(next.attachmentsPath || DEFAULT_PREFS.attachmentsPath);
    next.backupPath = normalizeDropboxPath(next.backupPath || DEFAULT_PREFS.backupPath);
    const retention = Number(next.retention);
    next.retention = Number.isFinite(retention) ? Math.floor(Math.max(0, Math.min(100, retention))) : DEFAULT_PREFS.retention;
    if (!['manual', 'before_each', 'daily', 'weekly'].includes(next.backupPolicy)) next.backupPolicy = 'daily';
    if (!['dark', 'light'].includes(next.theme)) next.theme = 'dark';
    const keyChanged = next.appKey !== oldAppKey;
    const pathChanged = next.workbookPath !== oldWorkbookPath;
    if (keyChanged) clearAuth();
    prefs = next;
    if (keyChanged || pathChanged) {
      documentData = null;
      workbookRev = '';
      workbookBytes = null;
      if (keyChanged) accountInfo = null;
    }
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    return getPrefs();
  }
  function normalizeDropboxPath(value) {
    let path = String(value || '').trim().replace(/\\/g, '/');
    if (!path.startsWith('/')) path = `/${path}`;
    path = path.replace(/\/{2,}/g, '/');
    if (path.length > 1) path = path.replace(/\/$/, '');
    if (path.split('/').some(part => part === '.' || part === '..')) throw new Error('La ruta de Dropbox no puede contener segmentos . o ..');
    return path || '/';
  }
  function getAuth() { return safeJson(localStorage.getItem(AUTH_KEY) || 'null', null); }
  function setAuth(value) { localStorage.setItem(AUTH_KEY, JSON.stringify(value)); }
  function clearAuth() { localStorage.removeItem(AUTH_KEY); }
  function accountLabel() { return getAuth()?.account?.name?.display_name || getAuth()?.account?.email || ''; }

  function base64Url(bytes) {
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function randomString(length = 64) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return [...bytes].map(b => alphabet[b % alphabet.length]).join('');
  }
  function redirectUri() {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    return url.href;
  }
  async function sha256(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return base64Url(new Uint8Array(digest));
  }

  async function handleOAuthReturn() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const returnedState = params.get('state');
    const denied = params.get('error_description') || params.get('error');
    if (!code && !denied) return false;
    const pending = safeJson(sessionStorage.getItem(OAUTH_KEY) || 'null', null);
    history.replaceState({}, document.title, redirectUri());
    sessionStorage.removeItem(OAUTH_KEY);
    if (denied) throw new Error(`Dropbox no autorizó la conexión: ${denied}`);
    if (!pending || !returnedState || pending.state !== returnedState || pending.appKey !== prefs.appKey) {
      throw new Error('La respuesta de Dropbox no coincide con esta solicitud. Pulsa «Conectar con Dropbox» otra vez.');
    }
    const body = new URLSearchParams({
      client_id: prefs.appKey,
      code,
      grant_type: 'authorization_code',
      redirect_uri: pending.redirectUri,
      code_verifier: pending.verifier,
    });
    const response = await fetch('https://api.dropbox.com/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error_description || payload.error || 'Dropbox no pudo completar la autorización. Comprueba la App Key y la URL de retorno.');
    const token = {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token || '',
      expires_at: Date.now() + (Number(payload.expires_in) || 14400) * 1000,
      account: null,
    };
    setAuth(token);
    const account = await rpc('/users/get_current_account', null);
    token.account = account;
    setAuth(token);
    return true;
  }

  async function startOAuth() {
    if (!prefs.appKey) throw new Error('Primero guarda la App Key de Dropbox en Configuración.');
    if (!window.isSecureContext) throw new Error('La conexión de Dropbox requiere abrir la aplicación desde una dirección HTTPS segura.');
    const verifier = randomString(64);
    const state = randomString(32);
    const uri = redirectUri();
    sessionStorage.setItem(OAUTH_KEY, JSON.stringify({ verifier, state, redirectUri: uri, appKey: prefs.appKey }));
    const challenge = await sha256(verifier);
    const query = new URLSearchParams({
      client_id: prefs.appKey,
      response_type: 'code',
      redirect_uri: uri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      token_access_type: 'offline',
      scope: 'account_info.read files.metadata.read files.metadata.write files.content.read files.content.write',
      include_granted_scopes: 'user',
    });
    window.location.assign(`https://www.dropbox.com/oauth2/authorize?${query.toString()}`);
  }

  async function accessToken(forceRefresh = false) {
    const auth = getAuth();
    if (!auth?.access_token) throw new Error('Dropbox no está conectado en este dispositivo. Abre Configuración y pulsa «Conectar con Dropbox».');
    if (!forceRefresh && auth.expires_at > Date.now() + 60_000) return auth.access_token;
    if (!auth.refresh_token) {
      clearAuth();
      throw new Error('La sesión de Dropbox caducó. Vuelve a autorizar este dispositivo desde Configuración.');
    }
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: auth.refresh_token,
      client_id: prefs.appKey,
    });
    const response = await fetch('https://api.dropbox.com/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) clearAuth();
      throw new Error(payload.error_description || payload.error || 'No se pudo renovar la autorización de Dropbox. Vuelve a conectarlo.');
    }
    const updated = {
      ...auth,
      access_token: payload.access_token,
      expires_at: Date.now() + (Number(payload.expires_in) || 14400) * 1000,
    };
    setAuth(updated);
    return updated.access_token;
  }

  function dropboxErrorSummary(payload) {
    const value = payload?.error_summary || payload?.error?.error_summary || payload?.error?.['.tag'] || payload?.error_description || payload?.error || '';
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value); } catch (_) { return String(value); }
  }
  function dropboxError(payload, status, context = {}) {
    const summary = dropboxErrorSummary(payload);
    const path = context.path ? `«${context.path}»` : 'la ruta solicitada';
    if (status === 401) return 'Dropbox ha rechazado la sesión. Vuelve a conectar esta instalación.';
    if (status === 409 && String(summary).includes('not_found')) return 'No encuentro ese archivo o carpeta en Dropbox. Comprueba la ruta configurada.';
    if (status === 409 && String(summary).includes('insufficient_space')) return 'No hay espacio suficiente en Dropbox para guardar el archivo.';
    if (status === 409 && String(summary).includes('conflict')) {
      if (context.operation === '/files/create_folder_v2') return `Dropbox no pudo crear la carpeta ${path}: hay otro elemento en conflicto con esa ruta.`;
      if (context.operation === 'upload' && context.mode?.['.tag'] === 'update') return `Dropbox rechazó la actualización del archivo ${path} porque su revisión cambió. No se ha sobrescrito.`;
      if (context.operation === 'upload' && context.mode?.['.tag'] === 'add') return `Dropbox ya contiene un elemento en ${path}. No se ha sobrescrito.`;
      return `Dropbox notificó un conflicto en ${path}. Comprueba la ruta y sincroniza antes de volver a intentarlo.`;
    }
    if (status === 403) return 'Dropbox no concedió los permisos necesarios. Revisa los permisos de la aplicación en Dropbox.';
    return summary ? `Dropbox: ${summary}` : `Dropbox devolvió un error (${status}).`;
  }
  function makeDropboxError(payload, status, context = {}) {
    const error = new Error(dropboxError(payload, status, context));
    error.status = status;
    error.dropboxSummary = dropboxErrorSummary(payload);
    error.dropboxPayload = payload;
    error.operation = context.operation || '';
    error.path = context.path || '';
    error.mode = context.mode || null;
    return error;
  }
  async function rpc(endpoint, body) {
    let token = await accessToken();
    const makeRequest = t => fetch(`https://api.dropboxapi.com/2${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: body === null ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    let response = await makeRequest(token);
    if (response.status === 401 && getAuth()?.refresh_token) {
      token = await accessToken(true);
      response = await makeRequest(token);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw makeDropboxError(payload, response.status, { operation:endpoint, path:body?.path || '' });
    return payload;
  }
  async function downloadFile(path) {
    let token = await accessToken();
    const makeRequest = t => fetch('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Dropbox-API-Arg': JSON.stringify({ path }) },
      cache: 'no-store',
    });
    let response = await makeRequest(token);
    if (response.status === 401 && getAuth()?.refresh_token) {
      token = await accessToken(true);
      response = await makeRequest(token);
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw makeDropboxError(payload, response.status, { operation:'download', path });
    }
    const meta = safeJson(response.headers.get('Dropbox-API-Result') || '{}', {});
    return { bytes: new Uint8Array(await response.arrayBuffer()), meta };
  }
  async function uploadFile(path, bytes, mode = 'add', rev = '') {
    const writeMode = rev ? { '.tag': 'update', update: rev } : { '.tag': mode };
    let token = await accessToken();
    const makeRequest = t => fetch('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${t}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({ path, mode: writeMode, autorename: false, mute: true }),
      },
      body: bytes,
      cache: 'no-store',
    });
    let response = await makeRequest(token);
    if (response.status === 401 && getAuth()?.refresh_token) {
      token = await accessToken(true);
      response = await makeRequest(token);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw makeDropboxError(payload, response.status, { operation:'upload', path, mode:writeMode });
    return payload;
  }
  async function getMetadata(path) { return rpc('/files/get_metadata', { path, include_media_info: false, include_deleted: false }); }
  async function createFolder(path) {
    try { return await rpc('/files/create_folder_v2', { path, autorename: false }); }
    catch (error) {
      const summary = String(error.dropboxSummary || '');
      const isFolderConflict = error.status === 409 && /path\/conflict\/folder(?:\/|$)/i.test(summary);
      if (isFolderConflict) {
        const existing = await getMetadata(path).catch(() => null);
        if (existing?.['.tag'] === 'folder') return { ok: true, exists: true };
        if (existing?.['.tag'] === 'file') {
          throw new Error(`No se pudo crear la carpeta de Dropbox «${path}»: ya hay un archivo con ese nombre. Cambia la ruta en Configuración.`);
        }
      }
      throw error;
    }
  }
  async function ensureFolderTree(path) {
    const normalized = normalizeDropboxPath(path);
    if (normalized === '/') return;
    let current = '';
    for (const part of normalized.split('/').filter(Boolean)) {
      current += `/${part}`;
      await createFolder(current);
    }
  }
  async function listFolder(path) {
    const all = [];
    let result = await rpc('/files/list_folder', { path, recursive: false, include_deleted: false, include_mounted_folders: false, limit: 2000 });
    all.push(...(result.entries || []));
    while (result.has_more) {
      result = await rpc('/files/list_folder/continue', { cursor: result.cursor });
      all.push(...(result.entries || []));
    }
    return all;
  }
  function isDropboxNotFound(error) {
    return error?.status === 409 && /not_found/i.test(String(error.dropboxSummary || error.message || ''));
  }
  function pathIsWithin(path, folder) {
    const candidate = normalizeDropboxPath(path).toLocaleLowerCase('en-US');
    const root = normalizeDropboxPath(folder).toLocaleLowerCase('en-US');
    return root === '/' ? candidate.startsWith('/') : candidate === root || candidate.startsWith(`${root}/`);
  }
  function pathIsStrictlyWithin(path, folder) {
    return pathIsWithin(path, folder) && normalizeDropboxPath(path).toLocaleLowerCase('en-US') !== normalizeDropboxPath(folder).toLocaleLowerCase('en-US');
  }
  function pathsOverlap(first, second) {
    return pathIsWithin(first, second) || pathIsWithin(second, first);
  }
  async function listDropboxFolderFiles(folderPath) {
    const root = normalizeDropboxPath(folderPath);
    let metadata;
    try { metadata = await getMetadata(root); }
    catch (error) { if (isDropboxNotFound(error)) return []; throw error; }
    if (metadata?.['.tag'] !== 'folder') throw new Error(`La ruta de adjuntos «${root}» no es una carpeta de Dropbox; no se ha reiniciado la base.`);
    const folders = [root];
    const visited = new Set();
    const files = new Map();
    while (folders.length) {
      const current = folders.shift();
      const currentKey = current.toLocaleLowerCase('en-US');
      if (visited.has(currentKey)) continue;
      visited.add(currentKey);
      const entries = await listFolder(current);
      for (const entry of entries) {
        const rawPath = entry.path_display || entry.path_lower || '';
        if (!rawPath) throw new Error(`Dropbox devolvió una entrada sin ruta al listar «${current}».`);
        const entryPath = normalizeDropboxPath(rawPath);
        if (!pathIsStrictlyWithin(entryPath, root)) throw new Error(`Dropbox devolvió una ruta fuera de la carpeta de adjuntos: «${entryPath}».`);
        if (entry['.tag'] === 'folder') folders.push(entryPath);
        else if (entry['.tag'] === 'file') files.set(entryPath.toLocaleLowerCase('en-US'), entryPath);
      }
    }
    return [...files.values()];
  }
  async function copyFile(fromPath, toPath) { return rpc('/files/copy_v2', { from_path: fromPath, to_path: toPath, autorename: false }); }
  async function deleteFile(path) { return rpc('/files/delete_v2', { path }); }
  function protectedAttachmentPath(path) {
    const normalized = normalizeDropboxPath(path);
    const workbookPath = normalizeDropboxPath(prefs.workbookPath);
    const backupPath = normalizeDropboxPath(prefs.backupPath);
    return normalized.toLocaleLowerCase('en-US') === workbookPath.toLocaleLowerCase('en-US') || pathIsWithin(normalized, backupPath);
  }
  async function deleteDropboxFileSafely(path, expectedFolder = '', beforeDelete = null) {
    const normalized = normalizeDropboxPath(path);
    if (expectedFolder && !pathIsStrictlyWithin(normalized, expectedFolder)) throw new Error(`El archivo «${normalized}» no está dentro de la carpeta configurada.`);
    if (protectedAttachmentPath(normalized)) throw new Error(`El archivo «${normalized}» está protegido porque coincide con el libro o está dentro de las copias de seguridad.`);
    let metadata;
    try { metadata = await getMetadata(normalized); }
    catch (error) { if (isDropboxNotFound(error)) return 'missing'; throw error; }
    if (metadata?.['.tag'] !== 'file') throw new Error(`No se borró «${normalized}» porque Dropbox indica que no es un archivo.`);
    if (beforeDelete && !(await beforeDelete())) return 'skipped';
    try { await deleteFile(normalized); return 'deleted'; }
    catch (error) { if (isDropboxNotFound(error)) return 'missing'; throw error; }
  }
  async function emptyDropboxFolderFiles(folderPath, initialPaths = [], expectedWorkbookRev = '') {
    const root = normalizeDropboxPath(folderPath);
    const discovered = new Map();
    const outcomes = new Map();
    const scanErrors = [];
    let revisionAborted = false;
    let revisionError = '';
    const addPath = value => {
      try {
        const path = normalizeDropboxPath(value);
        if (!pathIsStrictlyWithin(path, root)) throw new Error(`El archivo «${path}» no está dentro de la carpeta configurada.`);
        discovered.set(path.toLocaleLowerCase('en-US'), path);
      } catch (error) {
        scanErrors.push(error.message || String(error));
      }
    };
    const checkRevision = async () => {
      if (!expectedWorkbookRev || revisionAborted) return !revisionAborted;
      let latest;
      try { latest = await getMetadata(prefs.workbookPath); }
      catch (error) {
        revisionAborted = true;
        revisionError = `No se pudo comprobar la revisión del libro antes de limpiar adjuntos: ${error.message || String(error)}`;
        scanErrors.push(revisionError);
        return false;
      }
      if (latest.rev === expectedWorkbookRev) return true;
      revisionAborted = true;
      revisionError = 'El libro volvió a cambiar en Dropbox después del reinicio; se detuvo la limpieza de archivos para proteger los cambios concurrentes.';
      scanErrors.push(revisionError);
      try { await loadWorkbook(); } catch (_) {}
      return false;
    };
    for (const path of initialPaths) addPath(path);
    for (let pass = 0; pass < 3; pass++) {
      if (!(await checkRevision())) break;
      let current = null;
      try {
        current = await listDropboxFolderFiles(root);
        current.forEach(addPath);
      } catch (error) {
        scanErrors.push(error.message || String(error));
      }
      if (current && current.length === 0) {
        for (const [key] of discovered) if (!outcomes.has(key)) outcomes.set(key, { status:'missing' });
        break;
      }
      const currentKeys = new Set((current || []).map(path => normalizeDropboxPath(path).toLocaleLowerCase('en-US')));
      if (currentKeys.size) {
        for (const key of currentKeys) {
          const outcome = outcomes.get(key);
          if (outcome?.status === 'deleted') outcomes.delete(key);
        }
      }
      const pending = [...discovered.entries()].filter(([key]) => !['deleted', 'missing'].includes(outcomes.get(key)?.status));
      if (!pending.length && current && current.length) {
        for (const path of current) {
          const key = normalizeDropboxPath(path).toLocaleLowerCase('en-US');
          if (outcomes.get(key)?.status === 'deleted') outcomes.delete(key);
        }
      }
      for (const [key, path] of pending) {
        try {
          const status = await deleteDropboxFileSafely(path, root, checkRevision);
          if (status === 'skipped') {
            outcomes.set(key, { status:'failed', error:revisionError || 'Se detuvo la limpieza para proteger cambios concurrentes.' });
            if (revisionAborted) break;
          } else outcomes.set(key, { status });
        } catch (error) { outcomes.set(key, { status:'failed', error:error.message || String(error) }); }
        if (revisionAborted) break;
      }
      if (revisionAborted || (!pending.length && (!current || current.length === 0))) break;
    }
    let remaining = null;
    try {
      remaining = await listDropboxFolderFiles(root);
      remaining.forEach(addPath);
    } catch (error) { scanErrors.push(error.message || String(error)); }
    if (!revisionAborted) await checkRevision();
    const remainingKeys = new Set((remaining || []).map(path => normalizeDropboxPath(path).toLocaleLowerCase('en-US')));
    const deleted = [], missing = [], failed = [];
    for (const [key, path] of discovered) {
      const outcome = outcomes.get(key);
      if (remainingKeys.has(key)) failed.push({ path, error:outcome?.error || 'El archivo sigue dentro de la carpeta de adjuntos.' });
      else if (outcome?.status === 'deleted') deleted.push(path);
      else if (outcome?.status === 'missing' || !outcome) missing.push(path);
      else failed.push({ path, error:outcome.error || 'No se pudo confirmar la eliminación.' });
    }
    for (const path of remaining || []) {
      const key = normalizeDropboxPath(path).toLocaleLowerCase('en-US');
      if (!discovered.has(key)) failed.push({ path, error:'El archivo sigue dentro de la carpeta de adjuntos.' });
    }
    return {
      deleted, missing, failed, scan_errors:scanErrors,
      remaining:remaining || [],
      complete:scanErrors.length === 0 && failed.length === 0 && (!remaining || remaining.length === 0),
    };
  }
  async function deleteLinkedAttachmentFiles(paths, remainingAttachments = [], expectedFolder = '') {
    const unique = new Map();
    for (const value of paths || []) {
      try {
        const path = normalizeDropboxPath(value);
        unique.set(path.toLocaleLowerCase('en-US'), path);
      } catch (_) { unique.set(`invalid:${String(value)}`, String(value)); }
    }
    const isReferenced = path => {
      let key;
      try { key = normalizeDropboxPath(path).toLocaleLowerCase('en-US'); }
      catch (_) { key = `invalid:${String(path)}`; }
      const attachments = documentData?.attachments || remainingAttachments || [];
      return attachments.some(item => {
        try { return normalizeDropboxPath(item.dropbox_path).toLocaleLowerCase('en-US') === key; }
        catch (_) { return `invalid:${String(item.dropbox_path)}` === key; }
      });
    };
    const deleted = [], missing = [], still_referenced = [], failed = [];
    for (const [key, rawPath] of unique) {
      let path = rawPath;
      try {
        path = normalizeDropboxPath(rawPath);
        if (expectedFolder && !pathIsStrictlyWithin(path, expectedFolder)) {
          failed.push({ path, error:`No se borró el archivo «${path}» porque está fuera de la carpeta configurada de adjuntos.` });
          continue;
        }
        await syncIfChanged();
        if (isReferenced(path)) { still_referenced.push(path); continue; }
        const status = await deleteDropboxFileSafely(path, expectedFolder, async () => {
          await syncIfChanged();
          return !isReferenced(path);
        });
        if (status === 'skipped') still_referenced.push(path);
        else (status === 'deleted' ? deleted : missing).push(path);
      } catch (error) { failed.push({ path, error:error.message || String(error) }); }
    }
    return { deleted, missing, still_referenced, failed };
  }
  async function temporaryLink(path) {
    const result = await rpc('/files/get_temporary_link', { path });
    return result.link;
  }
  async function revokeToken() {
    const auth = getAuth();
    if (auth?.access_token) {
      try {
        await fetch('https://api.dropboxapi.com/2/auth/token/revoke', {
          method: 'POST', headers: { Authorization: `Bearer ${auth.access_token}` }, cache: 'no-store',
        });
      } catch (_) {}
    }
    clearAuth();
  }

  function clean(value, max = 500) { return String(value ?? '').trim().slice(0, max); }
  function normalizeGoogleMapsUrl(value) {
    const text = clean(value, 2048);
    if (!text) return '';
    let url;
    try { url = new URL(text); } catch (_) { throw new Error('Pega un enlace HTTPS válido de Google Maps.'); }
    const host = url.hostname.toLowerCase();
    const mapsPath = /^\/maps(?:\/|$)/i.test(url.pathname);
    const googleMapsHost = host === 'maps.app.goo.gl'
      || host === 'maps.google.com' || host === 'maps.google.es'
      || (['google.com', 'www.google.com', 'google.es', 'www.google.es'].includes(host) && mapsPath)
      || (host === 'goo.gl' && /^\/maps(?:\/|$)/i.test(url.pathname));
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !googleMapsHost) {
      throw new Error('Usa un enlace HTTPS de Google Maps (por ejemplo, https://maps.app.goo.gl/…).');
    }
    return url.href;
  }
  function number(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function yes(value) { return value === true || value === 1 || ['1', 'true', 'yes', 'on', 'sí'].includes(String(value ?? '').toLowerCase()); }
  function idValue(value) { return value === '' || value === null || value === undefined ? null : number(value, null); }
  function isoNow() { return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); }
  function dateToday() { return new Date().toISOString().slice(0, 10); }
  function validateDate(value, field = 'fecha') {
    const text = clean(value, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) throw new Error(`Indica ${field} con formato día/mes/año.`);
    const [y, m, d] = text.split('-').map(Number);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) throw new Error(`La ${field} no es válida.`);
    return text;
  }
  function optionalDate(value, label = 'fecha prevista de devolución') { return clean(value, 10) ? validateDate(value, label) : ''; }
  function parseAttributes(value) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k, 100), clean(v, 300)]).filter(([k]) => k));
    }
    const text = String(value || '');
    const parsed = safeJson(text, null);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parseAttributes(parsed);
    const result = {};
    for (const line of text.split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i > 0) { const k = clean(line.slice(0, i), 100); if (k) result[k] = clean(line.slice(i + 1), 300); }
    }
    return result;
  }
  function sameName(a, b) { return clean(a).toLocaleLowerCase('es') === clean(b).toLocaleLowerCase('es'); }
  function taxIdKey(value) { return clean(value, 60).toLocaleUpperCase('es').replaceAll(' ', '').replaceAll('-', '').replaceAll('.', ''); }
  function highestId(rows, key) { return rows.reduce((n, row) => Math.max(n, number(row[key], 0)), 0) + 1; }
  function asId(value, message) {
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) throw new Error(message);
    return n;
  }
  function ensureTool(doc, value) {
    const id = asId(value, 'Selecciona una herramienta válida.');
    const row = doc.tools.find(t => Number(t.tool_id) === id);
    if (!row) throw new Error('No encuentro esa herramienta.');
    return row;
  }
  function ensureLocation(doc, value, active = false) {
    const id = asId(value, 'Selecciona una localización válida.');
    const row = doc.locations.find(l => Number(l.location_id) === id);
    if (!row) throw new Error('No encuentro esa localización.');
    if (active && !yes(row.active)) throw new Error('Esa localización está inactiva; elige una localización activa.');
    return row;
  }
  function ensureClient(doc, value) {
    const id = asId(value, 'Selecciona un cliente válido.');
    const row = (doc.clients || []).find(c => Number(c.client_id) === id);
    if (!row) throw new Error('No encuentro ese cliente.');
    return row;
  }
  function clientSnapshot(doc, value) {
    if (value === null || value === undefined || value === '') return { client_id: null, client_name: '', client_tax_id: '' };
    const client = ensureClient(doc, value);
    return { client_id: Number(client.client_id), client_name: client.name || '', client_tax_id: client.tax_id || '' };
  }
  function latestMovement(doc, toolId) {
    return doc.movements.filter(m => Number(m.tool_id) === Number(toolId)).sort((a, b) => String(b.effective_date).localeCompare(String(a.effective_date)) || Number(b.movement_id) - Number(a.movement_id))[0] || null;
  }
  function movementAsOf(doc, toolId, day) {
    return doc.movements.filter(m => Number(m.tool_id) === Number(toolId) && String(m.effective_date) <= day).sort((a, b) => String(b.effective_date).localeCompare(String(a.effective_date)) || Number(b.movement_id) - Number(a.movement_id))[0] || null;
  }
  function currentLocationId(doc, toolId) {
    const event = latestMovement(doc, toolId);
    if (!event || event.movement_type === 'baja') return null;
    return idValue(event.to_location_id);
  }
  function stockBalance(doc, toolId, locationId, asOf = '') {
    let balance = 0;
    for (const m of doc.movements) {
      if (Number(m.tool_id) !== Number(toolId) || (asOf && String(m.effective_date) > asOf)) continue;
      if (idValue(m.to_location_id) === Number(locationId)) balance += number(m.quantity, 0);
      if (idValue(m.from_location_id) === Number(locationId)) balance -= number(m.quantity, 0);
    }
    return Math.round(balance * 10000) / 10000;
  }
  function addMovement(doc, toolId, type, day, from, to, qty = 1, notes = '', responsible = '', due = '') {
    doc.movements.push({
      movement_id: highestId(doc.movements, 'movement_id'), tool_id: Number(toolId),
      effective_date: day, movement_type: type,
      from_location_id: from === null || from === '' ? null : Number(from),
      to_location_id: to === null || to === '' ? null : Number(to),
      quantity: number(qty, 1), responsible: clean(responsible, 120), due_date: clean(due, 10),
      notes: clean(notes, 1500), created_at: isoNow(), reversal_of_movement_id: null,
    });
  }
  function movementName(doc, id) { return doc.locations.find(l => Number(l.location_id) === Number(id))?.name || ''; }
  function getState(doc, workbookPath) {
    const clients = [...(doc.clients || [])]
      .sort((a, b) => Number(yes(b.active)) - Number(yes(a.active)) || String(a.name).localeCompare(String(b.name), 'es'))
      .map(c => ({
        id: Number(c.client_id), name: c.name || '', tax_id: c.tax_id || '', address: c.address || '',
        postal_code: c.postal_code || '', municipality: c.municipality || '', province: c.province || '',
        phone: c.phone || '', email: c.email || '', contact_person: c.contact_person || '',
        notes: c.notes || '', active: yes(c.active),
      }));
    const clientById = new Map(clients.map(c => [c.id, c]));
    const locations = [...doc.locations].sort((a, b) => Number(yes(b.active)) - Number(yes(a.active)) || String(a.kind).localeCompare(String(b.kind)) || String(a.name).localeCompare(String(b.name), 'es'))
      .map(l => {
        const clientId = idValue(l.client_id);
        const client = clientId === null ? null : clientById.get(clientId);
        return {
          id: Number(l.location_id), name: l.name, kind: l.kind, active: yes(l.active), notes: l.notes || '', maps_url: l.maps_url || '',
          client_id: clientId, client_name: client?.name || l.client_name || '', client_tax_id: client?.tax_id || l.client_tax_id || '',
          client_active: client ? client.active : null,
        };
      });
    const attachmentsByTool = new Map();
    for (const a of doc.attachments) {
      const key = String(a.tool_id);
      if (!attachmentsByTool.has(key)) attachmentsByTool.set(key, []);
      attachmentsByTool.get(key).push(a);
    }
    const tools = [...doc.tools].sort((a, b) => Number(yes(b.active)) - Number(yes(a.active)) || String(a.tracking_type).localeCompare(String(b.tracking_type)) || String(a.name).localeCompare(String(b.name), 'es') || String(a.code || '').localeCompare(String(b.code || ''), 'es'))
      .map(t => {
        const id = Number(t.tool_id), isIndividual = t.tracking_type === 'individual';
        const last = latestMovement(doc, id);
        const currentId = isIndividual && last && last.movement_type !== 'baja' ? idValue(last.to_location_id) : null;
        const loc = currentId === null ? null : doc.locations.find(l => Number(l.location_id) === currentId);
        const stocks = {};
        if (!isIndividual) {
          for (const locRow of doc.locations) {
            const qty = stockBalance(doc, id, Number(locRow.location_id));
            if (qty) stocks[String(locRow.location_id)] = qty;
          }
        }
        const linked = attachmentsByTool.get(String(id)) || [];
        const manual = linked.find(a => a.kind === 'manual');
        const technicalSheet = linked.find(a => a.kind === 'technical_sheet');
        const reviews = linked.filter(a => a.kind === 'review')
          .sort((a, b) => String(b.performed_date || '').localeCompare(String(a.performed_date || '')) || Number(b.attachment_id) - Number(a.attachment_id))
          .map(a => ({ id:Number(a.attachment_id), date:String(a.performed_date || ''), path:a.dropbox_path || '', name:a.name || '', created_at:a.created_at || '' }));
        const images = [1, 2, 3].map(slot => {
          const row = linked.find(a => a.kind === 'image' && Number(a.slot) === slot) || linked.find(a => a.kind === `image${slot}`);
          return { slot, path: row?.dropbox_path || '', name: row?.name || '' };
        });
        const expiry = String(t.expiry_date || '');
        const expired = yes(t.active) && expiry && expiry <= dateToday() && !yes(t.expiry_ignored);
        const total = Math.round(Object.values(stocks).reduce((sum, n) => sum + Number(n), 0) * 10000) / 10000;
        return {
          id, code: t.code || '', tracking_type: t.tracking_type, name: t.name || '', category: t.category || '',
          brand: t.brand || '', model: t.model || '', serial: t.serial || '', manufacture_date: t.manufacture_date || '',
          purchase_date: t.purchase_date || '', attributes: safeJson(t.attributes_json || '{}', {}), notes: t.notes || '',
          unit: t.unit || 'unidades', minimum_stock: number(t.minimum_stock, 0), active: yes(t.active),
          deactivated_at: t.deactivated_at || '', deactivation_reason: t.deactivation_reason || '', source_file: t.source_file || '',
          manual_path: manual?.dropbox_path || '', manual_name: manual?.name || '',
          technical_sheet_path: technicalSheet?.dropbox_path || '', technical_sheet_name: technicalSheet?.name || '',
          reviews, images,
          expiry_date: expiry, expiry_ignored: yes(t.expiry_ignored), expired: !!expired,
          current_location_id: currentId, current_location_name: loc?.name || '', current_location_kind: loc?.kind || '',
          responsible: isIndividual && last ? last.responsible || '' : '', due_date: isIndividual && last ? last.due_date || '' : '',
          stock_by_location: stocks, total_stock: isIndividual ? 0 : total,
          low_stock: !isIndividual && number(t.minimum_stock, 0) > 0 && total <= number(t.minimum_stock, 0),
          latest_movement_date: last?.effective_date || '',
        };
      });
    const reversedMovementIds = new Set(doc.movements
      .filter(m => m.movement_type === 'revertido')
      .map(m => idValue(m.reversal_of_movement_id))
      .filter(id => Number.isSafeInteger(id) && id > 0));
    const movements = [...doc.movements].sort((a, b) => String(b.effective_date).localeCompare(String(a.effective_date)) || Number(b.movement_id) - Number(a.movement_id)).slice(0, 3000)
      .map(m => {
        const t = doc.tools.find(tool => Number(tool.tool_id) === Number(m.tool_id));
        const fromLocationId = idValue(m.from_location_id);
        const toLocationId = idValue(m.to_location_id);
        const isReversed = reversedMovementIds.has(Number(m.movement_id));
        const canReverse = t?.tracking_type === 'cantidad' && m.movement_type === 'salida'
          && fromLocationId !== null && doc.locations.some(location => Number(location.location_id) === fromLocationId)
          && toLocationId === null && number(m.quantity, 0) > 0 && !isReversed;
        return {
          id: Number(m.movement_id), tool_id: Number(m.tool_id), tool_code: t?.code || '', tool_name: t?.name || '',
          tracking_type: t?.tracking_type || 'individual', movement_type: m.movement_type, date: m.effective_date,
          from_location_id: fromLocationId, to_location_id: toLocationId,
          from_name: movementName(doc, m.from_location_id),
          to_name: m.movement_type === 'salida' && toLocationId === null ? 'Salida de stock' : movementName(doc, m.to_location_id),
          quantity: number(m.quantity, 0), unit: t?.unit || 'ud.', responsible: m.responsible || '', due_date: m.due_date || '', notes: m.notes || '',
          reversal_of_movement_id: idValue(m.reversal_of_movement_id), is_reversed: isReversed, can_reverse: canReverse,
        };
      });
    const activeIndividuals = tools.filter(t => t.active && t.tracking_type === 'individual');
    const activeQuantities = tools.filter(t => t.active && t.tracking_type === 'cantidad');
    let notes = safeJson(doc.control.import_notes || '[]', []);
    if (!Array.isArray(notes)) notes = [];
    return {
      clients, locations, tools, movements,
      summary: {
        individual_count: activeIndividuals.length,
        quantity_total: Math.round(activeQuantities.reduce((sum, t) => sum + t.total_stock, 0) * 10000) / 10000,
        unlocated_count: activeIndividuals.filter(t => !t.current_location_id).length,
        worksite_individuals: activeIndividuals.filter(t => t.current_location_kind === 'obra').length,
        active_locations: locations.filter(l => l.active).length,
        low_stock_count: activeQuantities.filter(t => t.low_stock).length,
        expired_count: tools.filter(t => t.expired).length,
      },
      import_notes: notes,
      server: { version: '0.4.31', database_file: workbookPath.split('/').pop() || 'Modelo_inventario.xlsx' },
    };
  }

  function emptyDoc() {
    return {
      control: {
        formato: 'ObraStock-XLSX-DB', schema_version: '1.4',
        ultima_modificacion_utc: isoNow(), revision: 'inicial', import_notes: '[]',
      },
      clients: [], locations: [], tools: [], movements: [], attachments: [],
    };
  }
  function rowsToObjects(sheet, headers, optionalHeaders = []) {
    if (!sheet) throw new Error('El libro no contiene una de las hojas necesarias. Comprueba que sea la plantilla ObraStock.');
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: false });
    const actual = (rows[0] || []).map(v => String(v ?? '').trim());
    const optional = new Set(optionalHeaders);
    for (const header of headers) if (!actual.includes(header) && !optional.has(header)) throw new Error(`La hoja «${sheet['!name'] || ''}» no incluye la columna «${header}». Usa la plantilla ObraStock.`);
    const positions = Object.fromEntries(headers.map(h => [h, actual.indexOf(h)]));
    return rows.slice(1).filter(row => row.some(v => v !== '' && v !== null && v !== undefined)).map(row => {
      const out = {};
      for (const key of headers) out[key] = positions[key] < 0 ? '' : row[positions[key]] ?? '';
      return out;
    });
  }
  function parseWorkbook(bytes) {
    if (!XLSX) throw new Error('No se pudo cargar el lector de Excel incluido en la aplicación.');
    let wb;
    try { wb = XLSX.read(bytes, { type: 'array', cellDates: false }); }
    catch (_) { throw new Error('Dropbox descargó un archivo, pero no parece ser una hoja Excel XLSX válida.'); }
    const controlRows = rowsToObjects(wb.Sheets.Control, HEADERS.Control);
    const control = Object.fromEntries(controlRows.map(r => [String(r.clave), String(r.valor ?? '')]));
    if (control.formato && control.formato !== 'ObraStock-XLSX-DB') throw new Error('Este archivo Excel no está preparado para la base de datos de ObraStock.');
    const schemaVersion = String(control.schema_version || '1.0');
    const schemaMatch = schemaVersion.match(/^(\d+)\.(\d+)$/);
    if (!schemaMatch) throw new Error('El libro no identifica una versión válida del esquema XLSX. Revisa una copia de seguridad antes de continuar.');
    const schemaMajor = Number(schemaMatch[1]), schemaMinor = Number(schemaMatch[2]);
    if (schemaMajor > SUPPORTED_SCHEMA_MAJOR || (schemaMajor === SUPPORTED_SCHEMA_MAJOR && schemaMinor > SUPPORTED_SCHEMA_MINOR)) {
      throw new Error(`Este libro usa el esquema XLSX ${schemaVersion}, más reciente que el compatible con esta versión de ObraStock (1.4). Actualiza ObraStock antes de abrirlo para no perder columnas.`);
    }
    const requiresReversalColumn = schemaMajor > SUPPORTED_SCHEMA_MAJOR
      || (schemaMajor === SUPPORTED_SCHEMA_MAJOR && schemaMinor >= 4);
    return {
      control: { ...emptyDoc().control, ...control, schema_version:control.schema_version || '1.0' },
      clients: (wb.Sheets.Clientes ? rowsToObjects(wb.Sheets.Clientes, HEADERS.Clientes) : []).map(r => ({
        client_id: Number(r.client_id), name: String(r.name || ''), tax_id: String(r.tax_id || ''),
        address: String(r.address || ''), postal_code: String(r.postal_code || ''), municipality: String(r.municipality || ''),
        province: String(r.province || ''), phone: String(r.phone || ''), email: String(r.email || ''),
        contact_person: String(r.contact_person || ''), notes: String(r.notes || ''), active: yes(r.active), created_at: String(r.created_at || ''),
      })).filter(r => r.client_id > 0),
      locations: rowsToObjects(wb.Sheets.Localizaciones, HEADERS.Localizaciones, ['client_id', 'client_name', 'client_tax_id', 'maps_url']).map(r => ({
        location_id: Number(r.location_id), name: String(r.name || ''), kind: String(r.kind || 'otro'),
        active: yes(r.active), notes: String(r.notes || ''), created_at: String(r.created_at || ''), maps_url: String(r.maps_url || ''),
        client_id: idValue(r.client_id), client_name: String(r.client_name || ''), client_tax_id: String(r.client_tax_id || ''),
      })).filter(r => r.location_id > 0),
      tools: rowsToObjects(wb.Sheets.Herramientas, HEADERS.Herramientas).map(r => ({
        tool_id: Number(r.tool_id), code: String(r.code || ''), tracking_type: String(r.tracking_type || 'individual'),
        name: String(r.name || ''), category: String(r.category || ''), brand: String(r.brand || ''), model: String(r.model || ''),
        serial: String(r.serial || ''), manufacture_date: String(r.manufacture_date || ''), purchase_date: String(r.purchase_date || ''),
        expiry_date: String(r.expiry_date || ''), expiry_ignored: yes(r.expiry_ignored), attributes_json: String(r.attributes_json || '{}'),
        notes: String(r.notes || ''), unit: String(r.unit || 'unidades'), minimum_stock: number(r.minimum_stock, 0), active: yes(r.active),
        deactivated_at: String(r.deactivated_at || ''), deactivation_reason: String(r.deactivation_reason || ''), source_file: String(r.source_file || ''),
      })).filter(r => r.tool_id > 0),
      movements: rowsToObjects(wb.Sheets.Movimientos, HEADERS.Movimientos, requiresReversalColumn ? [] : ['reversal_of_movement_id']).map(r => ({
        movement_id: Number(r.movement_id), tool_id: Number(r.tool_id), effective_date: String(r.effective_date || ''),
        movement_type: String(r.movement_type || ''), from_location_id: idValue(r.from_location_id), to_location_id: idValue(r.to_location_id),
        quantity: number(r.quantity, 0), responsible: String(r.responsible || ''), due_date: String(r.due_date || ''),
        notes: String(r.notes || ''), created_at: String(r.created_at || ''), reversal_of_movement_id: idValue(r.reversal_of_movement_id),
      })).filter(r => r.movement_id > 0 && r.tool_id > 0),
      attachments: rowsToObjects(wb.Sheets.Adjuntos, HEADERS.Adjuntos, ['performed_date']).map(r => ({
        attachment_id: Number(r.attachment_id), tool_id: Number(r.tool_id), kind: String(r.kind || ''), slot: Number(r.slot || 0),
        dropbox_path: String(r.dropbox_path || ''), name: String(r.name || ''), mime_type: String(r.mime_type || ''),
        size_bytes: number(r.size_bytes, 0), created_at: String(r.created_at || ''), performed_date: String(r.performed_date || ''),
      })).filter(r => r.attachment_id > 0 && r.tool_id > 0 && r.dropbox_path),
    };
  }
  function serializeWorkbook(doc) {
    const control = { ...doc.control, formato: 'ObraStock-XLSX-DB', schema_version: '1.4', ultima_modificacion_utc: isoNow() };
    const wb = XLSX.utils.book_new();
    const add = (name, headers, objects) => {
      const rows = [headers, ...objects.map(o => headers.map(h => o[h] ?? ''))];
      const ws = XLSX.utils.aoa_to_sheet(rows);
      if (name !== 'Control') {
        ws['!autofilter'] = { ref: `A1:${XLSX.utils.encode_col(headers.length - 1)}${Math.max(1, rows.length)}` };
        ws['!freeze'] = { xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft', state: 'frozen' };
      }
      XLSX.utils.book_append_sheet(wb, ws, name);
    };
    add('Control', HEADERS.Control, Object.entries(control).map(([clave, valor]) => ({ clave, valor: typeof valor === 'string' ? valor : JSON.stringify(valor) })));
    add('Clientes', HEADERS.Clientes, doc.clients || []);
    add('Localizaciones', HEADERS.Localizaciones, doc.locations);
    add('Herramientas', HEADERS.Herramientas, doc.tools);
    add('Movimientos', HEADERS.Movimientos, doc.movements);
    add('Adjuntos', HEADERS.Adjuntos, doc.attachments);
    return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true }));
  }

  function queryLocation(doc, data) {
    const loc = ensureLocation(doc, data.location_id);
    const day = validateDate(data.date || dateToday(), 'fecha de consulta');
    const result = [];
    for (const t of doc.tools) {
      const toolId = Number(t.tool_id);
      if (t.tracking_type === 'individual') {
        const event = movementAsOf(doc, toolId, day);
        if (!event || event.movement_type === 'baja' || idValue(event.to_location_id) !== Number(loc.location_id)) continue;
        result.push({ id: toolId, code: t.code || '', name: t.name, category: t.category, brand: t.brand, model: t.model, serial: t.serial, tracking_type: 'individual', quantity: 1, unit: 'ud.', responsible: event.responsible || '', due_date: event.due_date || '' });
      } else {
        const qty = stockBalance(doc, toolId, Number(loc.location_id), day);
        if (qty > 0) result.push({ id: toolId, code: '', name: t.name, category: t.category, brand: '', model: '', serial: '', tracking_type: 'cantidad', quantity: qty, unit: t.unit, responsible: '', due_date: '' });
      }
    }
    return { location: loc.name, date: day, results: result };
  }

  function clientInputData(data, current = {}) {
    const read = (key, limit) => clean(Object.hasOwn(data, key) ? data[key] : current[key], limit);
    const fields = {
      name: read('name', 180), tax_id: read('tax_id', 40), address: read('address', 300),
      postal_code: read('postal_code', 20), municipality: read('municipality', 120), province: read('province', 120),
      phone: read('phone', 60), email: read('email', 254), contact_person: read('contact_person', 160), notes: read('notes', 2000),
    };
    if (!fields.name) throw new Error('Escribe la razón social o el nombre del cliente.');
    if (fields.email) {
      const at = fields.email.indexOf('@'), dot = fields.email.lastIndexOf('.');
      if (at <= 0 || at !== fields.email.lastIndexOf('@') || dot <= at + 1 || dot === fields.email.length - 1 || fields.email.includes(' ')) {
        throw new Error('Comprueba el formato del email del cliente.');
      }
    }
    return fields;
  }
  function ensureUniqueClientTaxId(doc, taxId, exceptId = null) {
    const key = taxIdKey(taxId);
    if (key && (doc.clients || []).some(c => Number(c.client_id) !== Number(exceptId) && taxIdKey(c.tax_id) === key)) {
      throw new Error(`Ya existe un cliente con el CIF/NIF ${clean(taxId, 40)}.`);
    }
  }

  function mutateDoc(doc, action, data = {}) {
    if (action === 'state') return { result: getState(doc, prefs.workbookPath), changed: false };
    if (action === 'query_location') return { result: queryLocation(doc, data), changed: false };
    if (action === 'backup') return { result: null, changed: false, backup: true };
    if (action === 'ignore_expiry') {
      const tool = ensureTool(doc, data.tool_id);
      if (!tool.expiry_date) throw new Error('Esta ficha no tiene fecha de caducidad.');
      tool.expiry_ignored = true;
      return { result: { ok:true }, changed:true };
    }
    if (action === 'remove_attachment') {
      const tool = ensureTool(doc, data.tool_id);
      const kind = data.kind === 'image' ? 'image1' : clean(data.kind, 20);
      if (!['manual', 'technical_sheet', 'image1', 'image2', 'image3'].includes(kind)) throw new Error('Tipo de archivo desconocido.');
      const old = doc.attachments.find(a => Number(a.tool_id) === Number(tool.tool_id) && (
        kind === 'manual' ? a.kind === 'manual'
          : kind === 'technical_sheet' ? a.kind === 'technical_sheet'
            : a.kind === 'image' && Number(a.slot) === Number(kind.slice(-1))
      ));
      doc.attachments = doc.attachments.filter(a => a !== old);
      return { result: { ok: true, removed_path: old?.dropbox_path || '' }, changed: !!old };
    }
    if (action === 'update_review' || action === 'delete_review') {
      const reviewId = Number(data.attachment_id);
      if (!Number.isSafeInteger(reviewId) || reviewId <= 0) throw new Error('Selecciona una revisión válida.');
      const review = doc.attachments.find(item => Number(item.attachment_id) === reviewId && item.kind === 'review');
      if (!review) throw new Error('La revisión ya no está disponible. Sincroniza el libro y vuelve a abrir la ficha.');
      if (action === 'update_review') {
        const performedDate = validateDate(data.performed_date, 'fecha de realización de la revisión');
        const changed = String(review.performed_date || '') !== performedDate;
        review.performed_date = performedDate;
        return { result:{ ok:true, attachment_id:reviewId }, changed };
      }
      const removedPath = String(review.dropbox_path || '');
      doc.attachments = doc.attachments.filter(item => Number(item.attachment_id) !== reviewId || item.kind !== 'review');
      return { result:{ ok:true, deleted_review_id:reviewId, removed_path:removedPath }, changed:true };
    }
    if (action === 'add_client') {
      const fields = clientInputData(data);
      ensureUniqueClientTaxId(doc, fields.tax_id);
      const id = highestId(doc.clients || [], 'client_id');
      doc.clients ||= [];
      doc.clients.push({ client_id: id, ...fields, active: true, created_at: isoNow() });
      return { result: { id }, changed: true };
    }
    if (action === 'update_client') {
      const client = ensureClient(doc, data.id);
      const fields = clientInputData(data, client);
      ensureUniqueClientTaxId(doc, fields.tax_id, client.client_id);
      Object.assign(client, fields);
      for (const location of doc.locations) {
        if (Number(location.client_id) === Number(client.client_id)) {
          location.client_name = client.name;
          location.client_tax_id = client.tax_id;
        }
      }
      return { result: { ok: true }, changed: true };
    }
    if (action === 'set_client_active') {
      const client = ensureClient(doc, data.id);
      client.active = yes(data.active);
      return { result: { ok: true }, changed: true };
    }
    if (action === 'delete_client') {
      const client = ensureClient(doc, data.id);
      if (yes(client.active)) throw new Error('Solo se pueden eliminar clientes inactivos. Desactiva primero la ficha.');
      const clientId = Number(client.client_id);
      let unlinkedLocations = 0;
      for (const location of doc.locations || []) {
        if (Number(location.client_id) !== clientId) continue;
        location.client_id = null;
        location.client_name = String(location.client_name || client.name || '');
        location.client_tax_id = String(location.client_tax_id || client.tax_id || '');
        unlinkedLocations++;
      }
      doc.clients = (doc.clients || []).filter(item => Number(item.client_id) !== clientId);
      return { result:{ ok:true, deleted_client_id:clientId, unlinked_locations:unlinkedLocations }, changed:true };
    }
    if (action === 'add_location') {
      const name = clean(data.name, 140), kind = clean(data.kind, 20);
      if (!name) throw new Error('Escribe el nombre de la localización.');
      if (!['almacen', 'taller', 'obra', 'otro'].includes(kind)) throw new Error('Elige un tipo de localización válido.');
      if (doc.locations.some(l => sameName(l.name, name))) throw new Error('Ya existe una localización con ese nombre.');
      const id = highestId(doc.locations, 'location_id');
      const client = clientSnapshot(doc, data.client_id);
      const mapsUrl = normalizeGoogleMapsUrl(data.maps_url);
      doc.locations.push({ location_id: id, name, kind, active: true, notes: clean(data.notes, 1000), created_at: isoNow(), maps_url: mapsUrl, ...client });
      return { result: { id }, changed: true };
    }
    if (action === 'update_location') {
      const loc = ensureLocation(doc, data.id), name = clean(data.name, 140), kind = clean(data.kind, 20);
      if (!name) throw new Error('Escribe el nombre de la localización.');
      if (!['almacen', 'taller', 'obra', 'otro'].includes(kind)) throw new Error('Elige un tipo de localización válido.');
      if (doc.locations.some(l => Number(l.location_id) !== Number(loc.location_id) && sameName(l.name, name))) throw new Error('Ya existe una localización con ese nombre.');
      const keepClientHistory = data.client_snapshot_action === 'keep' && !data.client_id;
      const client = Object.hasOwn(data, 'client_id') ? (keepClientHistory
        ? { client_id:null, client_name:loc.client_name || '', client_tax_id:loc.client_tax_id || '' }
        : clientSnapshot(doc, data.client_id)) : {
        client_id: idValue(loc.client_id), client_name: loc.client_name || '', client_tax_id: loc.client_tax_id || '',
      };
      const mapsUrl = Object.hasOwn(data, 'maps_url') ? normalizeGoogleMapsUrl(data.maps_url) : String(loc.maps_url || '');
      Object.assign(loc, { name, kind, notes: clean(data.notes, 1000), maps_url: mapsUrl, ...client });
      return { result: { ok: true }, changed: true };
    }
    if (action === 'delete_location') {
      const loc = ensureLocation(doc, data.id);
      if (yes(loc.active)) throw new Error('Desactiva primero la localización antes de eliminarla.');
      const locationId = Number(loc.location_id);
      const removedMovements = doc.movements.filter(m => idValue(m.from_location_id) === locationId || idValue(m.to_location_id) === locationId);
      doc.movements = doc.movements.filter(m => idValue(m.from_location_id) !== locationId && idValue(m.to_location_id) !== locationId);
      doc.locations = doc.locations.filter(row => Number(row.location_id) !== locationId);
      return { result: { ok: true, deleted_movements: removedMovements.length }, changed: true };
    }
    if (action === 'set_location_active') {
      const loc = ensureLocation(doc, data.id), active = yes(data.active);
      if (!active) {
        for (const t of doc.tools.filter(t => t.tracking_type === 'individual' && yes(t.active))) {
          if (currentLocationId(doc, t.tool_id) === Number(loc.location_id)) throw new Error('Antes de desactivar esta localización, traslada las herramientas que aún tiene asignadas.');
        }
        for (const t of doc.tools.filter(t => t.tracking_type === 'cantidad' && yes(t.active))) {
          if (stockBalance(doc, t.tool_id, loc.location_id) > 0) throw new Error('Antes de desactivar esta localización, mueve las cantidades que aún tiene.');
        }
      }
      loc.active = active;
      return { result: { ok: true }, changed: true };
    }
    if (action === 'add_tool') {
      const tracking = clean(data.tracking_type, 20);
      if (!['individual', 'cantidad'].includes(tracking)) throw new Error('Elige seguimiento individual o por cantidades.');
      const name = clean(data.name, 160), category = clean(data.category, 120) || name;
      if (!name) throw new Error('Escribe el nombre o tipo de herramienta.');
      const code = tracking === 'individual' ? clean(data.code, 60) : '';
      if (tracking === 'individual' && !code) throw new Error('La herramienta individual necesita su código interno.');
      if (code && doc.tools.some(t => sameName(t.code, code))) throw new Error(`Ya existe una herramienta con el código ${code}.`);
      const minimum = tracking === 'cantidad' ? Math.max(0, number(data.minimum_stock, 0)) : 0;
      const id = highestId(doc.tools, 'tool_id');
      const expiry = tracking === 'individual' ? optionalDate(data.expiry_date, 'fecha de caducidad') : '';
      doc.tools.push({
        tool_id: id, code, tracking_type: tracking, name, category,
        brand: clean(data.brand, 120), model: clean(data.model, 120), serial: clean(data.serial, 120),
        manufacture_date: clean(data.manufacture_date, 30), purchase_date: clean(data.purchase_date, 30),
        expiry_date: expiry, expiry_ignored: false, attributes_json: JSON.stringify(parseAttributes(data.attributes)),
        notes: clean(data.notes, 2000), unit: clean(data.unit, 40) || 'unidades', minimum_stock: minimum,
        active: true, deactivated_at: '', deactivation_reason: '', source_file: '',
      });
      const locationId = data.initial_location_id;
      if (tracking === 'individual' && locationId !== null && locationId !== undefined && locationId !== '') {
        const loc = ensureLocation(doc, locationId, true);
        const day = validateDate(data.initial_date || dateToday(), 'fecha de alta');
        addMovement(doc, id, 'alta', day, null, Number(loc.location_id), 1, clean(data.initial_notes, 1000), clean(data.responsible, 120), optionalDate(data.due_date));
      } else if (tracking === 'cantidad') {
        const qty = number(data.initial_quantity, 0);
        if (qty < 0) throw new Error('La cantidad inicial no puede ser negativa.');
        if (qty > 0) {
          if (locationId === null || locationId === undefined || locationId === '') throw new Error('Indica dónde se encuentra la cantidad inicial.');
          const loc = ensureLocation(doc, locationId, true);
          const day = validateDate(data.initial_date || dateToday(), 'fecha de entrada');
          addMovement(doc, id, 'entrada', day, null, Number(loc.location_id), qty, clean(data.initial_notes, 1000));
        }
      }
      return { result: { id }, changed: true };
    }
    if (action === 'update_tool') {
      const tool = ensureTool(doc, data.id);
      const name = clean(data.name, 160);
      if (!name) throw new Error('Escribe el nombre o tipo de herramienta.');
      const tracking = tool.tracking_type;
      const code = tracking === 'individual' ? clean(data.code, 60) : '';
      if (tracking === 'individual' && !code) throw new Error('La herramienta individual necesita su código interno.');
      if (code && doc.tools.some(t => Number(t.tool_id) !== Number(tool.tool_id) && sameName(t.code, code))) throw new Error(`Ya existe otra herramienta con el código ${code}.`);
      const expiry = tracking === 'individual' ? optionalDate(data.expiry_date, 'fecha de caducidad') : String(tool.expiry_date || '');
      tool.code = code; tool.name = name; tool.category = clean(data.category, 120) || name;
      tool.brand = clean(data.brand, 120); tool.model = clean(data.model, 120); tool.serial = clean(data.serial, 120);
      tool.manufacture_date = clean(data.manufacture_date, 30); tool.purchase_date = clean(data.purchase_date, 30);
      tool.attributes_json = JSON.stringify(parseAttributes(data.attributes)); tool.notes = clean(data.notes, 2000);
      tool.unit = clean(data.unit, 40) || 'unidades';
      tool.minimum_stock = tracking === 'cantidad' ? Math.max(0, number(data.minimum_stock, number(tool.minimum_stock, 0))) : 0;
      tool.expiry_date = expiry;
      if (tracking === 'individual' && Object.hasOwn(data, 'expiry_ignored')) tool.expiry_ignored = yes(data.expiry_ignored);
      return { result: { ok: true }, changed: true };
    }
    if (action === 'move_tool') {
      const tool = ensureTool(doc, data.tool_id);
      if (tool.tracking_type !== 'individual') throw new Error('Esta referencia se controla por cantidades; usa el formulario de movimientos de stock.');
      if (!yes(tool.active)) throw new Error('La herramienta está inactiva y no se puede asignar. Reactívala primero.');
      const dest = ensureLocation(doc, data.to_location_id, true);
      const day = validateDate(data.date || dateToday(), 'fecha del traslado');
      const event = movementAsOf(doc, tool.tool_id, day);
      const source = event && event.movement_type !== 'baja' ? idValue(event.to_location_id) : null;
      if (source === Number(dest.location_id)) throw new Error('La herramienta ya aparece en esa localización en la fecha indicada.');
      addMovement(doc, tool.tool_id, source === null ? 'alta' : 'traslado', day, source, Number(dest.location_id), 1, clean(data.notes, 1500), clean(data.responsible, 120), optionalDate(data.due_date));
      return { result: { ok: true }, changed: true };
    }
    if (action === 'move_quantity') {
      const tool = ensureTool(doc, data.tool_id);
      if (tool.tracking_type !== 'cantidad') throw new Error('Esta herramienta se controla individualmente.');
      if (!yes(tool.active)) throw new Error('El artículo está inactivo.');
      const mode = clean(data.mode, 20);
      if (!['transfer', 'entry', 'out'].includes(mode)) throw new Error('Elige entrada, salida o traslado.');
      const qty = number(data.quantity, 0);
      if (qty <= 0) throw new Error('La cantidad debe ser mayor que cero.');
      const day = validateDate(data.date || dateToday(), 'fecha del movimiento');
      const last = latestMovement(doc, tool.tool_id);
      if (last && day < last.effective_date) throw new Error('Para evitar saldos incorrectos, registra los movimientos de cantidades en orden cronológico.');
      const note = clean(data.notes, 1500);
      if (mode === 'entry') {
        const dest = ensureLocation(doc, data.to_location_id, true);
        addMovement(doc, tool.tool_id, 'entrada', day, null, Number(dest.location_id), qty, note);
      } else if (mode === 'out') {
        const source = ensureLocation(doc, data.from_location_id, true), available = stockBalance(doc, tool.tool_id, source.location_id);
        if (qty > available + 1e-8) throw new Error(`En ${source.name} solo constan ${formatNumber(available)} ${tool.unit}.`);
        addMovement(doc, tool.tool_id, 'salida', day, Number(source.location_id), null, qty, note);
      } else {
        const source = ensureLocation(doc, data.from_location_id, true), dest = ensureLocation(doc, data.to_location_id, true);
        if (Number(source.location_id) === Number(dest.location_id)) throw new Error('El origen y el destino no pueden ser la misma localización.');
        const available = stockBalance(doc, tool.tool_id, source.location_id);
        if (qty > available + 1e-8) throw new Error(`En ${source.name} solo constan ${formatNumber(available)} ${tool.unit}.`);
        addMovement(doc, tool.tool_id, 'traslado', day, Number(source.location_id), Number(dest.location_id), qty, note);
      }
      return { result: { ok: true }, changed: true };
    }
    if (action === 'reverse_stock_outs') {
      if (!Array.isArray(data.movement_ids) || !data.movement_ids.length) throw new Error('Selecciona al menos una salida de stock para revertir.');
      if (data.movement_ids.length > 3000) throw new Error('La selección supera el máximo de 3.000 movimientos.');
      const movementIds = data.movement_ids.map(value => asId(value, 'La selección contiene un movimiento no válido.'));
      if (new Set(movementIds).size !== movementIds.length) throw new Error('La selección contiene movimientos repetidos.');
      const day = validateDate(data.date || dateToday(), 'fecha de reversión');
      const plans = movementIds.map(movementId => {
        const original = doc.movements.find(m => Number(m.movement_id) === movementId);
        if (!original) throw new Error(`No encuentro la salida de stock #${movementId}. Sincroniza el libro y vuelve a abrir la ficha.`);
        if (original.movement_type !== 'salida' || idValue(original.to_location_id) !== null) throw new Error('Solo se pueden revertir movimientos de salida de stock.');
        const tool = ensureTool(doc, original.tool_id);
        if (tool.tracking_type !== 'cantidad') throw new Error('La salida seleccionada no pertenece a un artículo controlado por cantidades.');
        if (doc.movements.some(m => m.movement_type === 'revertido' && idValue(m.reversal_of_movement_id) === movementId)) {
          throw new Error(`La salida de stock #${movementId} ya fue revertida. Sincroniza el libro y actualiza la ficha.`);
        }
        const sourceId = idValue(original.from_location_id);
        if (sourceId === null) throw new Error(`La salida de stock #${movementId} no tiene una localización de origen válida y no se puede revertir automáticamente.`);
        const source = ensureLocation(doc, sourceId);
        const quantity = number(original.quantity, 0);
        if (quantity <= 0) throw new Error(`La salida de stock #${movementId} no tiene una cantidad válida.`);
        const latest = latestMovement(doc, tool.tool_id);
        if (latest && day < String(latest.effective_date || '')) throw new Error('La fecha actual es anterior al último movimiento de este artículo. No se puede añadir la reversión sin alterar el orden cronológico.');
        return { movementId, original, tool, source, quantity };
      });
      const newMovementIds = [];
      for (const plan of plans) {
        const originalNote = clean(plan.original.notes, 1000);
        const note = originalNote
          ? `Reversión de salida de stock #${plan.movementId}. Nota original: ${originalNote}`
          : `Reversión de salida de stock #${plan.movementId}.`;
        addMovement(doc, plan.tool.tool_id, 'revertido', day, null, Number(plan.source.location_id), plan.quantity, note);
        const reversal = doc.movements[doc.movements.length - 1];
        reversal.reversal_of_movement_id = plan.movementId;
        newMovementIds.push(Number(reversal.movement_id));
      }
      return { result:{ ok:true, reversed_count:plans.length, movement_ids:newMovementIds }, changed:true };
    }
    if (action === 'deactivate_tool') {
      const tool = ensureTool(doc, data.tool_id);
      if (!yes(tool.active)) throw new Error('La herramienta ya está inactiva.');
      if (tool.tracking_type !== 'individual') throw new Error('En esta versión, la baja automática está disponible para herramientas individuales. Para el stock, registra una salida.');
      const day = validateDate(data.date || dateToday(), 'fecha de baja'), reason = clean(data.reason, 300);
      if (!reason) throw new Error('Indica el motivo de la baja (por ejemplo, robo o irreparable).');
      const last = latestMovement(doc, tool.tool_id);
      if (last && day < last.effective_date) throw new Error('La fecha de baja no puede ser anterior al último movimiento registrado.');
      const source = currentLocationId(doc, tool.tool_id);
      addMovement(doc, tool.tool_id, 'baja', day, source, null, 1, reason);
      tool.active = false; tool.deactivated_at = day; tool.deactivation_reason = reason;
      return { result: { ok: true }, changed: true };
    }
    if (action === 'reactivate_tool') {
      const tool = ensureTool(doc, data.tool_id);
      if (yes(tool.active)) throw new Error('La herramienta ya está activa.');
      if (tool.tracking_type !== 'individual') throw new Error('Este artículo de stock no se puede reactivar desde aquí.');
      const day = validateDate(data.date || dateToday(), 'fecha de reactivación');
      let dest = null;
      if (data.to_location_id !== null && data.to_location_id !== undefined && data.to_location_id !== '') dest = ensureLocation(doc, data.to_location_id, true);
      const last = latestMovement(doc, tool.tool_id);
      if (last && day < last.effective_date) throw new Error('La fecha de reactivación no puede ser anterior a la fecha de baja.');
      tool.active = true; tool.deactivated_at = ''; tool.deactivation_reason = '';
      if (dest) addMovement(doc, tool.tool_id, 'alta', day, null, Number(dest.location_id), 1, clean(data.notes, 1000));
      return { result: { ok: true }, changed: true };
    }
    if (action === 'delete_tool') {
      const tool = ensureTool(doc, data.tool_id);
      if (yes(tool.active)) throw new Error('Solo se pueden eliminar artículos inactivos. Da de baja la herramienta antes de eliminarla.');
      const toolId = Number(tool.tool_id);
      const removedMovements = doc.movements.filter(item => Number(item.tool_id) === toolId);
      const removedAttachments = doc.attachments.filter(item => Number(item.tool_id) === toolId);
      const attachmentPaths = [...new Set(removedAttachments.map(item => String(item.dropbox_path || '')).filter(Boolean))];
      doc.tools = doc.tools.filter(item => Number(item.tool_id) !== toolId);
      doc.movements = doc.movements.filter(item => Number(item.tool_id) !== toolId);
      doc.attachments = doc.attachments.filter(item => Number(item.tool_id) !== toolId);
      return { result:{ ok:true, deleted_tool_id:toolId, deleted_movements:removedMovements.length, deleted_attachments:removedAttachments.length, attachment_paths:attachmentPaths }, changed:true };
    }
    if (action === 'reset_database') {
      const cleared = {
        clients:(doc.clients || []).length,
        locations:(doc.locations || []).length,
        tools:(doc.tools || []).length,
        movements:(doc.movements || []).length,
        attachments:(doc.attachments || []).length,
        import_notes:Array.isArray(safeJson(doc.control?.import_notes || '[]', [])) ? safeJson(doc.control?.import_notes || '[]', []).length : 0,
      };
      doc.clients = [];
      doc.locations = [];
      doc.tools = [];
      doc.movements = [];
      doc.attachments = [];
      doc.control = { ...(doc.control || {}), import_notes:'[]' };
      return { result:{ ok:true, cleared }, changed:true };
    }
    throw new Error(`No se reconoce la operación «${clean(action, 60)}».`);
  }
  function formatNumber(value) { const s = Number(value || 0).toFixed(4).replace(/0+$/, '').replace(/\.$/, ''); return s || '0'; }

  let documentData = null;
  let workbookRev = '';
  let workbookBytes = null;
  let accountInfo = getAuth()?.account || null;
  let syncBusy = false;
  const tempLinks = new Map();

  async function ensureConnected() {
    if (!getAuth()?.access_token) throw new Error('Dropbox no está conectado en este dispositivo. Ve a Configuración y pulsa «Conectar con Dropbox».');
  }
  async function loadWorkbook() {
    await ensureConnected();
    if (syncBusy) throw new Error('La sincronización ya está en curso. Espera unos segundos.');
    syncBusy = true;
    try {
      const meta = await getMetadata(prefs.workbookPath);
      const file = await downloadFile(prefs.workbookPath);
      workbookRev = meta.rev || file.meta.rev || '';
      workbookBytes = file.bytes;
      documentData = parseWorkbook(workbookBytes);
      accountInfo = getAuth()?.account || accountInfo;
      return getState(documentData, prefs.workbookPath);
    } finally { syncBusy = false; }
  }
  async function syncIfChanged() {
    await ensureConnected();
    if (!documentData) return loadWorkbook();
    const meta = await getMetadata(prefs.workbookPath);
    if (meta.rev && meta.rev !== workbookRev) return loadWorkbook();
    return getState(documentData, prefs.workbookPath);
  }
  async function ensureBackupFolder() { await ensureFolderTree(prefs.backupPath); }
  async function keepBackupRetention() {
    if (!prefs.retention) return;
    const entries = await listFolder(prefs.backupPath).catch(() => []);
    const folders = entries.filter(e => e['.tag'] === 'folder' && /^(backup|manual)_/.test(e.name)).sort((a, b) => String(b.server_modified || b.name).localeCompare(String(a.server_modified || a.name)));
    for (const item of folders.slice(prefs.retention)) {
      try { await deleteFile(item.path_lower || item.path_display); } catch (_) {}
    }
  }
  async function backupDueName(manual = false) {
    const now = new Date();
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    if (manual) return `manual_${stamp}_${randomString(5)}`;
    if (prefs.backupPolicy === 'daily') return `backup_${now.toISOString().slice(0, 10)}`;
    if (prefs.backupPolicy === 'weekly') {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const day = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - day + 3);
      const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
      const week = 1 + Math.round(((d - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
      return `backup_${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
    }
    return `backup_${stamp}_${randomString(5)}`;
  }
  let backupQueue = Promise.resolve();
  const activeOperations = new Map();
  let progressSequence = 0;
  function dispatchOperationProgress() {
    try {
      if (typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
      const entries = [...activeOperations.values()];
      const current = entries[entries.length - 1] || {};
      window.dispatchEvent(new CustomEvent('obrastock:operation-progress', {
        detail: { active: entries.length > 0, operation: current.operation || '', manual: !!current.manual },
      }));
    } catch (_) { /* La interfaz de progreso nunca debe impedir una escritura. */ }
  }
  function beginOperationProgress(operation, manual = false) {
    const token = ++progressSequence;
    activeOperations.set(token, { operation, manual });
    dispatchOperationProgress();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      activeOperations.delete(token);
      dispatchOperationProgress();
    };
  }
  async function performBackup(manual = true, options = {}) {
    if (!documentData || !workbookBytes) await loadWorkbook();
    const preserveExisting = options.preserveExisting === true;
    let folderName = await backupDueName(manual);
    let folderPath = normalizeDropboxPath(`${prefs.backupPath}/${folderName}`);
    let completionPath = `${folderPath}/backup_complete.txt`;
    const useUnusedBackupName = () => {
      folderName = `${folderName}_reset_${randomString(5)}`;
      folderPath = normalizeDropboxPath(`${prefs.backupPath}/${folderName}`);
      completionPath = `${folderPath}/backup_complete.txt`;
    };
    if (!manual && (prefs.backupPolicy === 'daily' || prefs.backupPolicy === 'weekly')) {
      let complete = false;
      try { complete = (await getMetadata(completionPath))?.['.tag'] === 'file'; }
      catch (error) { if (!isDropboxNotFound(error)) throw error; }
      if (complete) return { ok:true, folder:prefs.backupPath, name:folderName, skipped:true };
      if (!preserveExisting) {
        try { await deleteFile(folderPath); }
        catch (removeError) { if (!isDropboxNotFound(removeError)) throw removeError; }
      } else {
        let existing = null;
        try { existing = await getMetadata(folderPath); }
        catch (error) { if (!isDropboxNotFound(error)) throw error; }
        if (existing) useUnusedBackupName();
      }
    }
    await ensureBackupFolder();
    try { await createFolder(folderPath); }
    catch (error) {
      const conflict = error.status === 409 && /conflict/i.test(String(error.dropboxSummary || ''));
      if (!preserveExisting || !conflict) throw error;
      useUnusedBackupName();
      await createFolder(folderPath);
    }
    const workbookName = (prefs.workbookPath.split('/').pop() || 'Modelo_inventario.xlsx');
    await uploadFile(`${folderPath}/${workbookName}`, workbookBytes, 'add');
    const attachmentsFolder = `${folderPath}/Adjuntos`;
    if (documentData.attachments.length) {
      await createFolder(attachmentsFolder);
      for (const item of documentData.attachments) {
        const from = normalizeDropboxPath(item.dropbox_path);
        const filename = from.split('/').pop();
        if (!filename) continue;
        try { await copyFile(from, `${attachmentsFolder}/${filename}`); }
        catch (error) { throw new Error(`La copia del libro se creó, pero no se pudo respaldar ${item.name || filename}: ${error.message}`); }
      }
    }
    const marker = new TextEncoder().encode(`ObraStock backup complete\n${new Date().toISOString()}\n`);
    await uploadFile(completionPath, marker, 'add');
    if (!preserveExisting) await keepBackupRetention();
    return { ok:true, folder:prefs.backupPath, name:folderName };
  }
  function createBackup(manual = true, options = {}) {
    const operation = backupQueue.catch(() => {}).then(async () => {
      const endProgress = beginOperationProgress('backup', manual);
      try { return await performBackup(manual, options); }
      finally { endProgress(); }
    });
    backupQueue = operation.catch(() => {});
    return operation;
  }
  function workbookRevisionConflict(backupCompleted, synced = true) {
    const message = synced
      ? 'El libro cambió en Dropbox mientras se guardaba. He sincronizado la versión más reciente y no he sobrescrito ningún dato.'
      : 'Dropbox rechazó el guardado porque el libro cambió, pero no pude sincronizarlo ahora. No se sobrescribió ningún dato; vuelve a sincronizar antes de reintentar.';
    const error = new Error(message);
    error.code = 'DROPBOX_WORKBOOK_REVISION_CONFLICT';
    error.synced = !!synced;
    error.backupCompleted = !!backupCompleted;
    error.safeToDeleteAttachment = true;
    return error;
  }
  async function saveDocument(nextDoc, options = {}) {
    const endProgress = beginOperationProgress('save');
    let backupCompleted = false;
    let workbookUploadStarted = false;
    try {
      if (!documentData || !workbookRev) throw new Error('Sincroniza el libro antes de guardar cambios.');
      const latest = await getMetadata(prefs.workbookPath);
      if (latest.rev !== workbookRev) {
        await loadWorkbook();
        throw workbookRevisionConflict(false, true);
      }
      const storedSchemaVersion = String(documentData.control?.schema_version || '1.0').match(/^(\d+)\.(\d+)$/);
      const schemaMajor = storedSchemaVersion ? Number(storedSchemaVersion[1]) : 1;
      const schemaMinor = storedSchemaVersion ? Number(storedSchemaVersion[2]) : 0;
      const requiresSchemaMigrationBackup = schemaMajor < SUPPORTED_SCHEMA_MAJOR
        || (schemaMajor === SUPPORTED_SCHEMA_MAJOR && schemaMinor < SUPPORTED_SCHEMA_MINOR);
      if (!options.skipBackup && requiresSchemaMigrationBackup) {
        await createBackup(true, { preserveExisting:true });
        backupCompleted = true;
      } else if (!options.skipBackup && (prefs.backupPolicy === 'before_each' || prefs.backupPolicy === 'daily' || prefs.backupPolicy === 'weekly')) {
        await createBackup(false, { preserveExisting:options.preserveExistingBackups === true });
        backupCompleted = true;
      }
      nextDoc.control ||= {};
      nextDoc.control.schema_version = '1.4';
      nextDoc.control.ultima_modificacion_utc = isoNow();
      const bytes = serializeWorkbook(nextDoc);
      workbookUploadStarted = true;
      let result;
      try { result = await uploadFile(prefs.workbookPath, bytes, 'update', workbookRev); }
      catch (error) {
        const isRevisionConflict = error.status === 409 && error.operation === 'upload' && error.mode?.['.tag'] === 'update' && String(error.dropboxSummary || '').includes('conflict');
        if (isRevisionConflict) {
          try { await loadWorkbook(); }
          catch (_) { throw workbookRevisionConflict(backupCompleted, false); }
          throw workbookRevisionConflict(backupCompleted, true);
        }
        if (error.status) error.safeToDeleteAttachment = true;
        throw error;
      }
      documentData = nextDoc;
      workbookRev = result.rev || '';
      workbookBytes = bytes;
    } catch (error) {
      if (!workbookUploadStarted) error.safeToDeleteAttachment = true;
      if (typeof error.backupCompleted === 'undefined') error.backupCompleted = backupCompleted;
      throw error;
    } finally {
      endProgress();
    }
  }
  const UPDATE_TOOL_FIELDS = ['code','name','category','brand','model','serial','manufacture_date','purchase_date','expiry_date','expiry_ignored','attributes_json','notes','unit','minimum_stock'];
  function toolFieldsChanged(baseDoc, latestDoc, toolId) {
    const base = baseDoc?.tools?.find(t => Number(t.tool_id) === Number(toolId));
    const latest = latestDoc?.tools?.find(t => Number(t.tool_id) === Number(toolId));
    if (!base || !latest) return true;
    return UPDATE_TOOL_FIELDS.some(field => JSON.stringify(base[field] ?? null) !== JSON.stringify(latest[field] ?? null));
  }
  function validateResetAttachmentsFolder() {
    const root = normalizeDropboxPath(prefs.attachmentsPath);
    const workbookPath = normalizeDropboxPath(prefs.workbookPath);
    const backupPath = normalizeDropboxPath(prefs.backupPath);
    if (root === '/') throw new Error('No se puede reiniciar la base mientras la carpeta de adjuntos sea la raíz de Dropbox (/). Cambia esa ruta en Configuración para evitar borrar otros archivos.');
    if (pathsOverlap(root, workbookPath) || pathsOverlap(root, backupPath)) {
      throw new Error(`La carpeta de adjuntos «${root}» coincide con el libro o se solapa con la carpeta de copias «${backupPath}». No se ha cambiado ningún dato; corrige las rutas en Configuración antes de reiniciar.`);
    }
    return root;
  }
  async function runAction(action, data = {}) {
    if (action === 'backup') {
      const endBackupProgress = beginOperationProgress('backup', true);
      try {
        await syncIfChanged();
        return await createBackup(true);
      } finally { endBackupProgress(); }
    }
    const isReadOnly = action === 'query_location' || action === 'state';
    const progressOperation = action === 'reset_database' ? 'reset' : 'save';
    const endActionProgress = isReadOnly ? null : beginOperationProgress(progressOperation);
    try {
      await syncIfChanged();
      if (action === 'reset_database') {
        const folder = validateResetAttachmentsFolder();
        const existingFiles = await listDropboxFolderFiles(folder);
        const working = JSON.parse(JSON.stringify(documentData));
        const result = mutateDoc(working, action, data);
        if (result.changed) await saveDocument(working, { preserveExistingBackups:true });
        const resetRevision = workbookRev;
        const fileCleanup = await emptyDropboxFolderFiles(folder, existingFiles, resetRevision);
        return { ...result.result, file_cleanup:fileCleanup };
      }
      const baseDocument = documentData;
      const working = JSON.parse(JSON.stringify(baseDocument));
      const result = mutateDoc(working, action, data);
      if (result.changed) {
        const removePath = result.result?.removed_path || '';
        try { await saveDocument(working); }
        catch (error) {
          const canRetryReview = ['update_review', 'delete_review'].includes(action)
            && error.code === 'DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced && documentData;
          if (canRetryReview) {
            const reviewId = Number(data.attachment_id);
            const originalReview = baseDocument.attachments.find(item => Number(item.attachment_id) === reviewId && item.kind === 'review');
            const latestReview = documentData.attachments.find(item => Number(item.attachment_id) === reviewId && item.kind === 'review');
            if (!sameReviewEntry(originalReview, latestReview)) {
              const conflict = new Error('Dropbox sincronizó cambios en esta misma revisión. No guardé la operación para conservarlos; vuelve a abrir la ficha y revisa el dato actual.');
              conflict.code = 'DROPBOX_WORKBOOK_REVISION_CONFLICT';
              conflict.synced = true;
              throw conflict;
            }
            const retryDocument = JSON.parse(JSON.stringify(documentData));
            const retryResult = mutateDoc(retryDocument, action, data);
            await saveDocument(retryDocument, { skipBackup:error.backupCompleted === true });
            Object.assign(result, retryResult);
          } else if (action === 'update_tool' && error.code === 'DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced && documentData) {
            if (toolFieldsChanged(baseDocument, documentData, data.id)) {
              const conflict = new Error('Dropbox sincronizó cambios recientes en esta misma ficha. No guardé el formulario para no pisarlos; cierra y vuelve a abrir la ficha, revisa los datos actuales y guarda de nuevo.');
              conflict.code = 'DROPBOX_WORKBOOK_REVISION_CONFLICT';
              conflict.synced = true;
              throw conflict;
            }
            const retryDocument = JSON.parse(JSON.stringify(documentData));
            mutateDoc(retryDocument, action, data);
            await saveDocument(retryDocument, { skipBackup:error.backupCompleted === true });
          } else throw error;
        }
        if (action === 'delete_review' && removePath) {
          result.result.file_cleanup = await deleteLinkedAttachmentFiles([removePath], documentData.attachments, prefs.attachmentsPath);
        } else if (removePath) await discardUnlinkedAttachment(removePath);
        if (action === 'delete_tool') {
          result.result.file_cleanup = await deleteLinkedAttachmentFiles(result.result.attachment_paths, documentData.attachments);
        }
      }
      return result.result;
    } finally { if (endActionProgress) endActionProgress(); }
  }
  async function createWorkbook() {
    const endProgress = beginOperationProgress('create_workbook');
    try {
      await ensureConnected();
      try { await getMetadata(prefs.workbookPath); throw new Error('Ya existe un archivo en esa ruta. No lo he sobrescrito.'); }
      catch (error) { if (!/not_found|No encuentro ese archivo|path\/not_found/i.test(error.message)) throw error; }
      const parent = prefs.workbookPath.slice(0, prefs.workbookPath.lastIndexOf('/'));
      if (parent) await ensureFolderTree(parent);
      const empty = emptyDoc();
      const bytes = serializeWorkbook(empty);
      const result = await uploadFile(prefs.workbookPath, bytes, 'add');
      documentData = empty; workbookRev = result.rev || ''; workbookBytes = bytes;
      return getState(documentData, prefs.workbookPath);
    } finally { endProgress(); }
  }
  function attachmentForSlot(attachments, toolId, normalizedKind) {
    if (normalizedKind === 'review') return null;
    return attachments.find(a => Number(a.tool_id) === Number(toolId) && (
      normalizedKind === 'manual' ? a.kind === 'manual'
        : normalizedKind === 'technical_sheet' ? a.kind === 'technical_sheet'
          : a.kind === 'image' && Number(a.slot) === Number(normalizedKind.slice(-1))
    ));
  }
  function sameAttachmentRef(a, b) {
    if (!a || !b) return a === b;
    return Number(a.attachment_id) === Number(b.attachment_id)
      && String(a.dropbox_path || '') === String(b.dropbox_path || '')
      && String(a.kind || '') === String(b.kind || '')
      && Number(a.slot || 0) === Number(b.slot || 0);
  }
  function sameReviewEntry(a, b) {
    if (!a || !b) return a === b;
    return Number(a.attachment_id) === Number(b.attachment_id)
      && Number(a.tool_id) === Number(b.tool_id)
      && String(a.kind || '') === String(b.kind || '')
      && Number(a.slot || 0) === Number(b.slot || 0)
      && String(a.dropbox_path || '') === String(b.dropbox_path || '')
      && String(a.name || '') === String(b.name || '')
      && String(a.mime_type || '') === String(b.mime_type || '')
      && Number(a.size_bytes || 0) === Number(b.size_bytes || 0)
      && String(a.created_at || '') === String(b.created_at || '')
      && String(a.performed_date || '') === String(b.performed_date || '');
  }
  async function discardUnlinkedAttachment(path) {
    const isLinked = (documentData?.attachments || []).some(a => String(a.dropbox_path || '') === String(path));
    if (isLinked) return;
    try { await deleteFile(path); } catch (_) {}
  }
  async function uploadAttachment(toolId, kind, file, performedDate = '', replaceReviewId = null) {
    const endProgress = beginOperationProgress('attachment');
    try { return await performUploadAttachment(toolId, kind, file, performedDate, replaceReviewId); }
    finally { endProgress(); }
  }
  async function updateReview(attachmentId, performedDate, file = null) {
    if (!file) return runAction('update_review', { attachment_id:attachmentId, performed_date:performedDate });
    const reviewId = Number(attachmentId);
    const review = (documentData?.attachments || []).find(item => Number(item.attachment_id) === reviewId && item.kind === 'review');
    if (!review) throw new Error('La revisión ya no está disponible. Sincroniza el libro y vuelve a abrir la ficha.');
    return uploadAttachment(review.tool_id, 'review', file, performedDate, reviewId);
  }
  async function performUploadAttachment(toolId, kind, file, performedDate = '', replaceReviewId = null) {
    await syncIfChanged();
    const tool = ensureTool(documentData, toolId);
    const normalizedKind = kind === 'image' ? 'image1' : String(kind);
    const isManual = normalizedKind === 'manual';
    const isTechnicalSheet = normalizedKind === 'technical_sheet';
    const isReview = normalizedKind === 'review';
    const isPdf = isManual || isTechnicalSheet || isReview;
    if (!isPdf && !['image1', 'image2', 'image3'].includes(normalizedKind)) throw new Error('Tipo de archivo desconocido.');
    const replaceReview = isReview && replaceReviewId !== null && replaceReviewId !== undefined && String(replaceReviewId) !== '';
    if (replaceReviewId !== null && replaceReviewId !== undefined && !replaceReview) throw new Error('Solo se puede sustituir el PDF de una revisión existente.');
    const requestedReviewId = replaceReview ? Number(replaceReviewId) : 0;
    if (replaceReview && (!Number.isSafeInteger(requestedReviewId) || requestedReviewId <= 0)) throw new Error('Selecciona una revisión válida para sustituir.');
    const reviewDate = isReview ? validateDate(performedDate, 'fecha de realización de la revisión') : '';
    const suffix = String(file.name || '').split('.').pop().toLowerCase();
    const allowed = isPdf ? ['pdf'] : ['jpg', 'jpeg', 'png', 'webp'];
    const limit = isPdf ? 30 * 1024 * 1024 : 12 * 1024 * 1024;
    if (!allowed.includes(suffix)) throw new Error(isPdf ? 'El archivo debe ser un PDF.' : 'La imagen debe ser JPG, PNG o WEBP.');
    if (!file.size || file.size > limit) throw new Error(`El archivo está vacío o supera el límite de ${isPdf ? '30 MB' : '12 MB'}.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isPdf && new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('El archivo seleccionado no parece un PDF válido.');
    const validImage = (suffix === 'jpg' || suffix === 'jpeg') ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : suffix === 'png' ? bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10'
      : suffix === 'webp' ? new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP' : false;
    if (!isPdf && !validImage) throw new Error('El archivo seleccionado no parece una imagen JPG, PNG o WEBP válida.');
    const safeCode = clean(tool.code || `articulo_${tool.tool_id}`, 60).replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^\.+|\.+$/g, '') || `articulo_${tool.tool_id}`;
    const cleanName = String(file.name || 'archivo').split(/[\\/]/).pop().replace(/[^A-Za-z0-9_.() -]+/g, '_').slice(-120) || 'archivo';
    const objectName = `${safeCode}_${randomString(8)}_${cleanName}`;
    const remotePath = normalizeDropboxPath(`${prefs.attachmentsPath}/${objectName}`);
    const previous = replaceReview
      ? documentData.attachments.find(item => Number(item.attachment_id) === requestedReviewId && Number(item.tool_id) === Number(tool.tool_id) && item.kind === 'review')
      : attachmentForSlot(documentData.attachments, tool.tool_id, normalizedKind);
    if (replaceReview && !previous) throw new Error('La revisión ya no está disponible. Sincroniza el libro y vuelve a abrir la ficha.');
    const createdAt = isoNow();
    const kindValue = isManual ? 'manual' : isTechnicalSheet ? 'technical_sheet' : isReview ? 'review' : 'image';
    const makeEntry = baseDoc => ({
      attachment_id: replaceReview ? Number(previous.attachment_id) : highestId(baseDoc.attachments, 'attachment_id'),
      tool_id: Number(tool.tool_id),
      kind: kindValue, slot: isPdf ? 0 : Number(normalizedKind.slice(-1)),
      dropbox_path: remotePath, name: file.name, mime_type: file.type || (isPdf ? 'application/pdf' : `image/${suffix === 'jpg' ? 'jpeg' : suffix}`),
      size_bytes: file.size, created_at: replaceReview ? (previous.created_at || createdAt) : createdAt, performed_date: reviewDate,
    });
    const makeNextDoc = (baseDoc, oldEntry) => {
      const next = JSON.parse(JSON.stringify(baseDoc));
      if (oldEntry) next.attachments = next.attachments.filter(a => Number(a.attachment_id) !== Number(oldEntry.attachment_id));
      next.attachments.push(makeEntry(baseDoc));
      return next;
    };
    const cleanupUnlinkedUpload = async error => {
      if (replaceReview) {
        const cleanup = await deleteLinkedAttachmentFiles([remotePath], documentData?.attachments || [], prefs.attachmentsPath);
        if (cleanup.failed.length) error.message += ' Además, no se pudo limpiar el PDF nuevo que quedó sin vincular; revisa la carpeta Adjuntos en Dropbox.';
      } else await discardUnlinkedAttachment(remotePath);
    };
    await ensureFolderTree(prefs.attachmentsPath);
    await uploadFile(remotePath, bytes, 'add');
    try {
      await saveDocument(makeNextDoc(documentData, previous));
    } catch (error) {
      if (error.code !== 'DROPBOX_WORKBOOK_REVISION_CONFLICT' || !documentData) {
        if (error.safeToDeleteAttachment) await cleanupUnlinkedUpload(error);
        throw error;
      }
      const latestSlot = replaceReview
        ? documentData.attachments.find(item => Number(item.attachment_id) === requestedReviewId && Number(item.tool_id) === Number(tool.tool_id) && item.kind === 'review')
        : attachmentForSlot(documentData.attachments, tool.tool_id, normalizedKind);
      const samePrevious = replaceReview ? sameReviewEntry(previous, latestSlot) : sameAttachmentRef(previous, latestSlot);
      if (!samePrevious) {
        const conflict = new Error('Dropbox cambió mientras se guardaba el adjunto y otra edición ya modificó este documento. El archivo nuevo no se vinculó; sincroniza y vuelve a intentarlo. No se sobrescribieron los cambios remotos.');
        conflict.code = 'DROPBOX_WORKBOOK_REVISION_CONFLICT';
        conflict.synced = true;
        await cleanupUnlinkedUpload(conflict);
        throw conflict;
      }
      try {
        await saveDocument(makeNextDoc(documentData, latestSlot), { skipBackup:error.backupCompleted === true });
      } catch (retryError) {
        if (retryError.safeToDeleteAttachment) await cleanupUnlinkedUpload(retryError);
        if (retryError.code === 'DROPBOX_WORKBOOK_REVISION_CONFLICT') {
          throw new Error('Dropbox volvió a cambiar durante el reintento. He sincronizado el libro, pero el adjunto no se vinculó. Vuelve a intentarlo; no se sobrescribieron los cambios remotos.');
        }
        throw retryError;
      }
    }
    let fileCleanup = null;
    if (previous?.dropbox_path && previous.dropbox_path !== remotePath) {
      if (replaceReview) fileCleanup = await deleteLinkedAttachmentFiles([previous.dropbox_path], documentData.attachments, prefs.attachmentsPath);
      else await discardUnlinkedAttachment(previous.dropbox_path);
    }
    const savedEntry = (documentData?.attachments || []).find(item => String(item.dropbox_path || '') === remotePath);
    return { ok:true, kind:normalizedKind, attachment_id:savedEntry ? Number(savedEntry.attachment_id) : (replaceReview ? requestedReviewId : undefined), name:file.name, path:remotePath, ...(fileCleanup ? { file_cleanup:fileCleanup } : {}) };
  }
  async function getFileLink(path) {
    const cached = tempLinks.get(path);
    if (cached && cached.expiresAt > Date.now() + 5 * 60_000) return cached.link;
    const link = await temporaryLink(path);
    tempLinks.set(path, { link, expiresAt: Date.now() + 3.5 * 60 * 60_000 });
    return link;
  }
  async function getAttachmentFile(path) {
    const normalized = normalizeDropboxPath(path);
    const file = await downloadFile(normalized);
    return { bytes:file.bytes, name:file.meta?.name || normalized.split('/').pop() || 'adjunto' };
  }
  async function initialize() {
    await handleOAuthReturn();
    if (getAuth()?.access_token) {
      try { accountInfo = await rpc('/users/get_current_account', null); const a = getAuth(); a.account = accountInfo; setAuth(a); }
      catch (_) { accountInfo = getAuth()?.account || null; }
    }
    return { connected: !!getAuth()?.access_token, account: accountInfo };
  }

  window.ObraStore = {
    getPrefs, savePrefs, getAuth, clearAuth, accountLabel, initialize, startOAuth,
    disconnect: revokeToken, loadWorkbook, refresh: syncIfChanged, action: runAction,
    createWorkbook, uploadAttachment, updateReview, fileLink: getFileLink, downloadAttachment: getAttachmentFile,
    getState: () => documentData ? getState(documentData, prefs.workbookPath) : null,
    isWorkbookLoaded: () => !!documentData,
    createBackup: () => createBackup(true),
    workbookPath: () => prefs.workbookPath,
  };
})();
