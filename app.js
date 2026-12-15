/* SPDX-License-Identifier: AGPL-3.0-or-later
 * ObraStock PWA independiente; los datos se leen y guardan en el libro XLSX de Dropbox.
 */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

let state = { clients: [], locations: [], tools: [], movements: [], summary: {}, import_notes: [] };
let currentPage = 'dashboard';
let inventoryFilters = { query: '', location: '', tracking: 'all', status: 'active' };
let locationFilters = { query: '', status: 'all' };
let clientFilters = { query: '', status: 'all' };
let locationRowTouchStart = null;
let locationClientTouchStart = null;
let movementQuery = '';
let startupAlertHandled = false;
let accessGateOpen = false;
let modalCanClose = true;
let hasLoadedState = false;
let lastUserActivity = Date.now();
let idleLockTimer = null;
let localUnlocked = !window.ObraStore?.getPrefs().localPassword;
let loadError = '';
let workbookLoaded = false;
let attachmentPreviewObjectUrl = '';
let attachmentPreviewBlob = null;
let attachmentPreviewName = '';
let attachmentPreviewDownloadName = '';
let attachmentPreviewRequestId = 0;
let attachmentPreviewReturnFocus = null;
const ACCESS_IDLE_MS = 30 * 60 * 1000;

const PAGE_INFO = {
  dashboard: ['Resumen', 'Una vista rápida de las herramientas, las obras y los avisos pendientes.'],
  inventory: ['Inventario', 'Busca fichas, comprueba ubicaciones y registra movimientos de máquinas o stock.'],
  locations: ['Localizaciones', 'Administra almacenes, talleres y obras en una única lista.'],
  clients: ['Clientes', 'Mantén la cartera de clientes y asígnalos a sus localizaciones.'],
  movements: ['Movimientos', 'Historial de entradas, salidas, traslados y bajas.'],
  queries: ['Consultas', 'Consulta la ubicación actual, el historial o lo que había en un lugar en una fecha concreta.'],
  settings: ['Configuración', 'Dropbox, copias de seguridad, aspecto y bloqueo local de esta instalación.'],
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function formatDate(value) {
  if (!value) return '—';
  const text = String(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return text;
}
function formatNumber(value) {
  const number = Number(value || 0);
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(number);
}
function locationName(id) {
  if (id === null || id === undefined || id === '') return 'Sin ubicación';
  return state.locations.find(loc => String(loc.id) === String(id))?.name || 'Localización archivada';
}
function googleMapsHref(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    const host = url.hostname.toLowerCase();
    const mapsPath = /^\/maps(?:\/|$)/i.test(url.pathname);
    const allowed = host === 'maps.app.goo.gl'
      || host === 'maps.google.com' || host === 'maps.google.es'
      || (['google.com', 'www.google.com', 'google.es', 'www.google.es'].includes(host) && mapsPath)
      || (host === 'goo.gl' && /^\/maps(?:\/|$)/i.test(url.pathname));
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && allowed ? url.href : '';
  } catch (_) { return ''; }
}
function locationMapLinkMarkup(location) {
  const href = googleMapsHref(location.maps_url);
  return href ? `<a class="location-map-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" aria-label="Abrir ${escapeHtml(location.name)} en Google Maps">Ver en Google Maps <span aria-hidden="true">↗</span></a>` : '';
}
function getTool(id) { return state.tools.find(tool => String(tool.id) === String(id)); }
function getLocation(id) { return state.locations.find(loc => String(loc.id) === String(id)); }
function activeLocations() { return state.locations.filter(loc => loc.active); }
function kindLabel(kind) {
  return ({ almacen:'Almacén', taller:'Taller', obra:'Obra', otro:'Otro lugar' })[kind] || 'Localización';
}
function movementLabel(kind) {
  return ({ alta:'Alta / asignación', traslado:'Traslado', entrada:'Entrada de stock', salida:'Salida de stock', revertido:'Revertido', baja:'Baja' })[kind] || kind || 'Movimiento';
}
function movementLocationIsStockExit(movement, side) {
  if (side === 'from') return movement.movement_type === 'revertido' && Number(movement.reversal_of_movement_id) > 0;
  return side === 'to' && movement.movement_type === 'salida' && movement.to_location_id == null;
}
function movementLocationText(movement, side, fallback = '—') {
  if (movementLocationIsStockExit(movement, side)) return 'Salida de stock';
  const name = side === 'from' ? movement.from_name : movement.to_name;
  return name || fallback;
}
function movementLocationHtml(movement, side, fallback = '—') {
  const label = movementLocationText(movement, side, fallback);
  return movementLocationIsStockExit(movement, side)
    ? `<span class="movement-stock-exit-label">${escapeHtml(label)}</span>`
    : escapeHtml(label);
}
function movementTypeHtml(movement, useStatusChip = false) {
  const label = escapeHtml(movementLabel(movement.movement_type));
  if (movement.movement_type === 'salida') return `<span class="movement-stock-exit-label">${label}</span>`;
  if (movement.movement_type === 'revertido') return `<span class="movement-reverted-highlight">${label}</span>`;
  return useStatusChip
    ? `<span class="status-chip ${movement.movement_type === 'baja' ? 'inactive' : ''}">${label}</span>`
    : label;
}
function toolSubtitle(tool) {
  const details = [tool.brand, tool.model].filter(Boolean).join(' ');
  const serial = tool.serial ? `Serie ${tool.serial}` : '';
  return [tool.category || tool.name, details, serial].filter(Boolean).join(' · ');
}
function stockTotalAtWork() {
  let total = 0;
  const workIds = new Set(state.locations.filter(l => l.kind === 'obra').map(l => String(l.id)));
  state.tools.filter(t => t.active).forEach(tool => {
    if (tool.tracking_type === 'individual') {
      if (tool.current_location_id !== null && workIds.has(String(tool.current_location_id))) total += 1;
    } else {
      Object.entries(tool.stock_by_location || {}).forEach(([id, qty]) => { if (workIds.has(String(id))) total += Number(qty || 0); });
    }
  });
  return total;
}
function locationCounts(locationId) {
  let individual = 0, quantity = 0;
  state.tools.filter(t => t.active).forEach(tool => {
    if (tool.tracking_type === 'individual' && String(tool.current_location_id) === String(locationId)) individual += 1;
    if (tool.tracking_type === 'cantidad') quantity += Number((tool.stock_by_location || {})[String(locationId)] || 0);
  });
  return { individual, quantity, total: individual + quantity };
}
function typeBadge(tool) {
  const isQty = tool.tracking_type === 'cantidad';
  return `<span class="kind-chip ${isQty ? 'quantity' : 'individual'}">${isQty ? 'Por cantidad' : 'Individual'}</span>`;
}
function locationChip(name) {
  if (!name || name === 'Sin ubicación') return `<span class="location-chip"><span class="chip-dot" style="background:#82929d"></span>Sin ubicación</span>`;
  return `<span class="location-chip"><span class="chip-dot"></span>${escapeHtml(name)}</span>`;
}
function statIcon(name) {
  const icons = {
    tools:'<svg viewBox="0 0 24 24"><path d="M14.5 6.5a5 5 0 0 0-6.8 6.8L3 18l3 3 4.7-4.7a5 5 0 0 0 6.8-6.8l-3 3-3-3z"/><path d="m16 4 4 4"/></svg>',
    quantity:'<svg viewBox="0 0 24 24"><path d="m4 7 8-4 8 4v10l-8 4-8-4z"/><path d="m4 7 8 4 8-4M12 11v10"/></svg>',
    work:'<svg viewBox="0 0 24 24"><path d="M3 20h18M5 20V8l7-4 7 4v12M9 20v-5h6v5"/><path d="M9 10h.01M15 10h.01"/></svg>',
    locations:'<svg viewBox="0 0 24 24"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  };
  return icons[name] || '';
}
function header(title, subtitle, actions = '') {
  return `<div class="page-header"><div class="page-heading"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div><div class="header-actions">${actions}</div></div>`;
}
function actionButton(label, action, id = '', cls = 'button button-secondary', title = '') {
  return `<button type="button" class="${cls}" data-action="${escapeHtml(action)}" ${id !== '' ? `data-id="${escapeHtml(id)}"` : ''} ${title ? `title="${escapeHtml(title)}"` : ''}>${escapeHtml(label)}</button>`;
}
function locationOptions(selected = '', includeInactive = false, allLabel = '') {
  const locs = includeInactive ? state.locations : activeLocations();
  let options = allLabel ? `<option value="">${escapeHtml(allLabel)}</option>` : '';
  options += locs.map(loc => `<option value="${loc.id}" ${String(loc.id) === String(selected) ? 'selected' : ''}>${escapeHtml(loc.name)}${loc.active ? '' : ' · Inactiva'}</option>`).join('');
  return options;
}

async function postAction(action, data = {}) {
  return window.ObraStore.action(action, data);
}
function updateConnectionStatus() {
  const auth = window.ObraStore?.getAuth();
  const connected = !!auth?.access_token;
  const label = $('#connectionLabel');
  const dot = $('#connectionDot');
  const db = $('#dbFileName');
  const footer = $('#footerDb');
  const lock = $('#lockBtn');
  if (label) label.textContent = connected ? `Dropbox · ${auth.account?.name?.display_name || auth.account?.email || 'Conectado'}` : 'Dropbox sin conectar';
  if (dot) dot.classList.toggle('offline', !connected);
  const filename = window.ObraStore?.workbookPath()?.split('/').pop() || 'Modelo_inventario.xlsx';
  if (db) db.textContent = filename;
  if (footer) footer.textContent = `Base compartida · ${filename}`;
  if (lock) lock.classList.toggle('hidden', !window.ObraStore?.getPrefs().localPassword);
}
function applyTheme(theme) {
  const selected = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = selected;
  const color = selected === 'light' ? '#f4f7f8' : '#0c1218';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute('content', selected === 'light' ? 'default' : 'black-translucent');
}
function emptyAppState() { return { clients:[], locations:[], tools:[], movements:[], summary:{}, import_notes:[] }; }
function showLocalUnlock() {
  if (accessGateOpen) return;
  accessGateOpen = true;
  if (idleLockTimer) clearTimeout(idleLockTimer);
  state = emptyAppState();
  hasLoadedState = false;
  const root = $('#pageRoot');
  if (root) root.innerHTML = `<div class="empty-state"><div class="empty-mark">🔒</div><strong>ObraStock está bloqueada en este dispositivo</strong><p>Introduce la contraseña local configurada para esta instalación. La configuración de la app no se comparte entre dispositivos.</p></div>`;
  openModal({
    title:'Desbloquear ObraStock', description:'Contraseña local de esta instalación.',
    body:`<div class="form-field"><label for="localUnlockPassword">Contraseña local</label><input id="localUnlockPassword" name="password" type="password" autocomplete="current-password" required></div>`,
    submitText:'Desbloquear', closeable:false, kicker:'BLOQUEO LOCAL',
    onSubmit:async fd => {
      if (!await verifyLocalPassword(String(fd.get('password') || ''))) throw new Error('La contraseña local no es correcta.');
      localUnlocked = true;
      return 'Instalación desbloqueada.';
    }
  });
}
function lockLocalApp() {
  if (!window.ObraStore?.getPrefs().localPassword) { toast('La contraseña local está desactivada en esta instalación.', 'error'); return; }
  localUnlocked = false;
  state = emptyAppState();
  hasLoadedState = false;
  if (idleLockTimer) clearTimeout(idleLockTimer);
  showLocalUnlock();
}
function resetIdleLockTimer() {
  if (idleLockTimer) clearTimeout(idleLockTimer);
  if (!hasLoadedState || accessGateOpen || !window.ObraStore?.getPrefs().localPassword) return;
  lastUserActivity = Date.now();
  idleLockTimer = window.setTimeout(() => {
    if (Date.now() - lastUserActivity >= ACCESS_IDLE_MS) lockLocalApp();
    else resetIdleLockTimer();
  }, ACCESS_IDLE_MS);
}
function noteUserActivity() {
  if (hasLoadedState && !accessGateOpen) resetIdleLockTimer();
}
function checkIdleWhenVisible() {
  if (document.hidden || !hasLoadedState || accessGateOpen || !window.ObraStore?.getPrefs().localPassword) return;
  if (Date.now() - lastUserActivity >= ACCESS_IDLE_MS) lockLocalApp();
  else if (!idleLockTimer) resetIdleLockTimer();
}
async function loadState(options = {}) {
  const prefs = window.ObraStore.getPrefs();
  applyTheme(prefs.theme);
  updateConnectionStatus();
  if (prefs.localPassword && !localUnlocked) { showLocalUnlock(); return; }
  if (!window.ObraStore.getAuth()?.access_token) {
    state = emptyAppState();
    hasLoadedState = true;
    workbookLoaded = false;
    loadError = '';
    currentPage = 'settings';
    renderPage();
    return;
  }
  try {
    const payload = options.useCurrent && window.ObraStore.getState() ? window.ObraStore.getState() : await window.ObraStore.loadWorkbook();
    state = payload;
    hasLoadedState = true;
    workbookLoaded = true;
    loadError = '';
    resetIdleLockTimer();
    const navCount = $('#navInventoryCount');
    if (navCount) navCount.textContent = String(payload.tools.filter(t => t.active).length);
    if (!PAGE_INFO[currentPage]) currentPage = 'dashboard';
    renderPage();
    updateConnectionStatus();
    if (!startupAlertHandled) {
      startupAlertHandled = true;
      window.setTimeout(showExpiryAlert, 180);
    }
  } catch (error) {
    state = emptyAppState();
    hasLoadedState = true;
    workbookLoaded = false;
    loadError = error.message || 'No se pudo leer el libro de Dropbox.';
    currentPage = 'settings';
    renderPage();
    updateConnectionStatus();
    if (!options.silent) toast(loadError, 'error');
  }
}
function toast(message, type = 'success') {
  const region = $('#toastRegion');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-mark">${type === 'error' ? '!' : '✓'}</span><span class="toast-text">${escapeHtml(message)}</span>`;
  region.appendChild(el);
  setTimeout(() => el.remove(), 4600);
}
function showPage(page) {
  if (!PAGE_INFO[page]) return;
  if (page !== 'settings' && !window.ObraStore?.getAuth()?.access_token) page = 'settings';
  currentPage = page;
  $$('.nav-button').forEach(button => button.classList.toggle('active', button.dataset.page === page));
  renderPage();
  if (window.innerWidth < 780) window.scrollTo({ top: 0, behavior: 'smooth' });
}
function renderPage() {
  const root = $('#pageRoot');
  if (!state.tools) return;
  $$('.nav-button').forEach(button => button.classList.toggle('active', button.dataset.page === currentPage));
  if (currentPage === 'dashboard') root.innerHTML = renderDashboard();
  else if (currentPage === 'inventory') root.innerHTML = renderInventory();
  else if (currentPage === 'locations') root.innerHTML = renderLocations();
  else if (currentPage === 'clients') root.innerHTML = renderClients();
  else if (currentPage === 'movements') root.innerHTML = renderMovements();
  else if (currentPage === 'queries') root.innerHTML = renderQueries();
  else if (currentPage === 'settings') root.innerHTML = renderSettings();
  if (currentPage === 'inventory') renderInventoryRows();
  if (currentPage === 'locations') renderLocationRows();
  if (currentPage === 'clients') renderClientRows();
  if (currentPage === 'movements') renderMovementRows();
  hydrateDropboxLinks(root);
}

function renderSettings() {
  const prefs = window.ObraStore.getPrefs();
  const auth = window.ObraStore.getAuth();
  const connected = !!auth?.access_token;
  const missingBook = /No encuentro ese archivo o carpeta|path\/not_found/i.test(loadError);
  const redirect = new URL(window.location.href); redirect.search = ''; redirect.hash = '';
  const redirectValue = redirect.href;
  const connectionLine = connected
    ? `<div class="connection-summary connected"><span class="status-dot"></span><span><strong>Conectado en este dispositivo</strong><small>${escapeHtml(auth.account?.name?.display_name || auth.account?.email || 'Cuenta Dropbox autorizada')}</small></span></div>`
    : `<div class="connection-summary"><span class="status-dot offline"></span><span><strong>Dropbox aún no está conectado</strong><small>La autorización se realiza por separado en cada dispositivo.</small></span></div>`;
  const errorLine = loadError ? `<div class="inline-info ${missingBook ? '' : 'warn'}" style="margin:10px 0"><span class="info-badge">${missingBook ? 'i' : '!'}</span><span>${escapeHtml(loadError)}</span></div>` : '';
  const connectButtons = connected
    ? `<button class="button button-secondary" data-action="dropbox-sync" type="button">Sincronizar ahora</button><button class="button button-quiet" data-action="dropbox-disconnect" type="button">Desconectar este dispositivo</button>`
    : `<button class="button button-primary" data-action="dropbox-connect" type="button">Conectar con Dropbox</button>`;
  const createButton = connected && missingBook
    ? `<button class="button button-secondary" data-action="dropbox-create-workbook" type="button">Crear un libro vacío aquí</button>` : '';
  const themeButton = theme => `<button class="theme-choice ${prefs.theme === theme ? 'selected' : ''}" data-action="set-theme" data-theme="${theme}" type="button" aria-pressed="${prefs.theme === theme}"><span class="theme-preview ${theme}"></span><span>${theme === 'dark' ? 'Oscuro' : 'Claro'}</span></button>`;
  const resetReady = connected && workbookLoaded;
  const resetRequirement = !connected ? 'Conecta Dropbox en este dispositivo para habilitar el reinicio.' : !workbookLoaded ? 'Carga primero el libro XLSX desde Dropbox para habilitar el reinicio.' : 'La base está cargada y lista para reiniciar.';
  const passStatus = prefs.localPassword ? 'Activa en este dispositivo' : 'Desactivada en este dispositivo';
  return `${header('Configuración', PAGE_INFO.settings[1])}
    <div class="settings-grid">
      <section class="panel settings-card settings-card-wide">
        <div class="settings-card-heading"><div class="settings-card-icon">☁</div><div><h2>Dropbox y libro de datos</h2><p>Este dispositivo se conecta directamente a Dropbox; no depende del Mac.</p></div></div>
        ${connectionLine}${errorLine}
        <form id="appSettingsForm" class="settings-form">
          <div class="form-grid">
            <div class="form-section-title">Conexión de esta instalación</div>
            ${field('Dropbox App Key', 'appKey', prefs.appKey, { full:true, placeholder:'La clave pública de la aplicación Dropbox', help:'No es la contraseña de Dropbox. Es el identificador público de la app que se registra una vez en Dropbox Developers.' })}
            <div class="form-field full"><label>URL de retorno OAuth que debes registrar en Dropbox</label><input type="text" value="${escapeHtml(redirectValue)}" readonly><small>Se calcula automáticamente con la dirección HTTPS publicada de ObraStock.</small></div>
            ${field('Ruta del libro XLSX', 'workbookPath', prefs.workbookPath, { full:true, required:true, help:'Con «App Folder», empieza por / y la ruta es relativa a la carpeta privada de la app. Con «Full Dropbox», usa la ruta absoluta, por ejemplo /Aplicacion_Manolo/Modelo_inventario.xlsx.' })}
            ${field('Carpeta de adjuntos', 'attachmentsPath', prefs.attachmentsPath, { full:true, required:true, help:'Ruta dentro de la zona a la que Dropbox dio permiso. Las imágenes y PDF se guardan aquí.' })}
            <div class="form-field full"><div class="inline-info"><span class="info-badge">i</span><span>La conexión de Dropbox que habilitaste para este chat no se transfiere a la aplicación. Cada iPad/Mac autoriza su propio acceso con OAuth. Se recomienda registrar la app con acceso «App Folder» para que solo pueda ver sus archivos.</span></div></div>
            <div class="form-section-title">Copias de seguridad en Dropbox</div>
            ${selectField('Cuándo crear copias', 'backupPolicy', `<option value="manual" ${prefs.backupPolicy==='manual'?'selected':''}>Solo cuando pulse «Copia de seguridad»</option><option value="before_each" ${prefs.backupPolicy==='before_each'?'selected':''}>Antes de cada cambio</option><option value="daily" ${prefs.backupPolicy==='daily'?'selected':''}>Diaria, al guardar el primer cambio del día</option><option value="weekly" ${prefs.backupPolicy==='weekly'?'selected':''}>Semanal, al guardar el primer cambio de la semana</option>`, { help:'Las copias automáticas se hacen mientras la app está abierta y conectada. Incluyen el libro y los adjuntos referenciados.' })}
            ${field('Carpeta de copias', 'backupPath', prefs.backupPath, { required:true, help:'Se crea si no existe.' })}
            ${field('Conservar últimas copias', 'retention', String(prefs.retention), { type:'number', min:'0', step:'1', help:'Escribe 0 para conservar todas; si indicas un límite, las copias más antiguas se eliminarán al superarlo.' })}
          </div>
          <div class="settings-form-footer"><span class="field-help">La configuración de Dropbox y las copias es independiente en cada dispositivo.</span><button class="button button-primary" type="submit">Guardar configuración</button></div>
        </form>
        <div class="settings-actions">${connectButtons}${createButton}<button class="button button-quiet" data-action="backup" type="button">Crear copia ahora</button></div>
      </section>

      <section class="panel settings-card settings-card-wide">
        <div class="settings-card-heading"><div class="settings-card-icon">↻</div><div><h2>Caché de la aplicación</h2><p>Úsalo si ObraStock sigue mostrando una versión antigua.</p></div></div>
        <div class="inline-info" style="margin-bottom:12px"><span class="info-badge">i</span><span>El botón renueva solo la caché de ObraStock y recarga la aplicación; no puede borrar la caché general del navegador ni la de otros sitios. Necesita Internet. No borra el libro ni los adjuntos de Dropbox, la App Key, la autorización ni los ajustes de este dispositivo.</span></div>
        <div class="settings-actions"><button class="button button-secondary" data-action="refresh-app-cache" type="button">Limpiar caché de ObraStock y recargar</button></div>
      </section>

      <section class="panel settings-card settings-card-wide reset-card">
        <div class="settings-card-heading"><div class="settings-card-icon">!</div><div><h2>Reiniciar base de datos</h2><p>Operación destructiva; vacía el contenido del XLSX sin crear otra plantilla.</p></div></div>
        <div class="inline-info warn reset-warning"><span class="info-badge">!</span><span>Se borrarán todas las filas de Clientes, Localizaciones, Herramientas, Movimientos y Adjuntos, además de las notas de importación. También se eliminarán todos los archivos que haya dentro de <code>${escapeHtml(prefs.attachmentsPath)}</code>, incluso si no aparecen en el libro y también dentro de sus subcarpetas. Se conservarán las hojas y encabezados, la conexión, las preferencias locales y las copias de seguridad existentes. No se podrá deshacer desde ObraStock.</span></div>
        <div class="reset-guard"><label class="check-line" for="resetDatabaseAck"><input id="resetDatabaseAck" type="checkbox" ${resetReady ? '' : 'disabled'}><span>He leído la advertencia y autorizo el reinicio completo de la base y la carpeta de adjuntos indicada.</span></label></div>
        <p class="field-help reset-availability">${escapeHtml(resetRequirement)}</p>
        <div class="settings-actions"><button id="resetDatabaseBtn" class="button button-danger" data-action="reset-database" type="button" disabled aria-disabled="true">Reiniciar base</button></div>
      </section>

      <section class="panel settings-card">
        <div class="settings-card-heading"><div class="settings-card-icon">◐</div><div><h2>Aspecto</h2><p>Se guarda solo en este navegador/dispositivo.</p></div></div>
        <div class="theme-choices">${themeButton('dark')}${themeButton('light')}</div>
      </section>

      <section class="panel settings-card">
        <div class="settings-card-heading"><div class="settings-card-icon">🔒</div><div><h2>Contraseña local</h2><p>Bloquea esta instalación, sin cambiar la autorización de Dropbox.</p></div></div>
        <div class="connection-summary ${prefs.localPassword ? 'connected' : ''}"><span class="status-dot ${prefs.localPassword ? '' : 'offline'}"></span><span><strong>${passStatus}</strong><small>El bloqueo se activa tras 30 minutos sin actividad.</small></span></div>
        <div class="settings-actions"><button class="button button-secondary" data-action="local-password" type="button">${prefs.localPassword ? 'Cambiar o quitar contraseña' : 'Activar contraseña local'}</button></div>
        <div class="inline-info warn" style="margin-top:12px"><span class="info-badge">!</span><span>Es un bloqueo local para evitar accesos casuales. No sustituye la seguridad de Dropbox ni cifra el contenido de la cuenta.</span></div>
      </section>

      <section class="panel settings-card">
        <div class="settings-card-heading"><div class="settings-card-icon">⇄</div><div><h2>Cómo se comparte</h2><p>Un mismo libro, instalaciones independientes.</p></div></div>
        <ul class="settings-list"><li>El Excel y los adjuntos se guardan en Dropbox.</li><li>Cada dispositivo conserva su propio tema, autorización y contraseña local.</li><li>Usad solo un dispositivo a la vez; al guardar se comprueba la revisión de Dropbox para evitar pisar cambios.</li><li>Para sincronizar, el dispositivo necesita conexión a Internet y Dropbox disponible.</li></ul>
      </section>

      <section class="panel settings-card settings-card-wide">
        <div class="settings-card-heading"><div class="settings-card-icon">§</div><div><h2>Código fuente y licencia</h2><p>ObraStock se distribuye bajo GNU AGPL versión 3 o cualquier versión posterior.</p></div></div>
        <p class="license-copy">Copyright © 2026 ObraStock contributors. Si publicas una versión modificada para que otras personas la utilicen por red, ofrece a sus usuarios acceso gratuito al código fuente correspondiente. El programa se ofrece sin garantía. La licencia no cubre tu inventario privado, adjuntos ni tokens de Dropbox.</p>
        <div class="settings-actions"><a class="button button-secondary" href="./source.html">Ver código fuente y licencia</a></div>
      </section>
    </div>`;
}
function waitForServiceWorkerActivation(worker) {
  if (!worker || worker.state === 'activated') return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      worker.removeEventListener('statechange', onStateChange);
      error ? reject(error) : resolve();
    };
    const onStateChange = () => {
      if (worker.state === 'activated') finish();
      else if (worker.state === 'redundant') finish(new Error('El navegador no pudo activar la actualización de ObraStock.'));
    };
    const timer = window.setTimeout(() => finish(new Error('La actualización de ObraStock tarda demasiado. Vuelve a intentarlo con una conexión estable.')), 30000);
    worker.addEventListener('statechange', onStateChange);
    onStateChange();
  });
}
function requestAppCacheRefresh(worker) {
  return new Promise((resolve, reject) => {
    if (typeof MessageChannel === 'undefined') { reject(new Error('Este navegador no permite comunicarse con el service worker.')); return; }
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => {
      channel.port1.close();
      reject(new Error('El service worker no respondió a tiempo.'));
    }, 30000);
    channel.port1.onmessage = event => {
      window.clearTimeout(timer);
      channel.port1.close();
      resolve(event.data || { ok:false, error:'Respuesta vacía del service worker.' });
    };
    channel.port1.onmessageerror = () => {
      window.clearTimeout(timer);
      channel.port1.close();
      reject(new Error('No se pudo leer la respuesta del service worker.'));
    };
    try { worker.postMessage({ type:'OBRASTOCK_REFRESH_CACHE' }, [channel.port2]); }
    catch (error) {
      window.clearTimeout(timer);
      channel.port1.close();
      reject(error);
    }
  });
}
async function refreshAppCacheAction() {
  if (!navigator.onLine) { toast('Conéctate a Internet antes de renovar la caché de ObraStock.', 'error'); return; }
  if (!('serviceWorker' in navigator) || !('caches' in window)) {
    toast('Este navegador no permite administrar la caché de la aplicación.', 'error');
    return;
  }
  const warning = 'ObraStock comprobará si hay una versión nueva, reconstruirá únicamente su propia caché y se recargará. Necesita una conexión estable a Internet. No se borrará la caché general del navegador, el XLSX, los adjuntos ni otros datos de Dropbox, ni la App Key, la autorización o los ajustes locales. ¿Continuar?';
  if (!window.confirm(warning)) return;
  toast('Comprobando la conexión y renovando la caché de ObraStock…');
  try {
    const probeUrl = new URL('./sw.js', window.location.href);
    probeUrl.searchParams.set('cache_probe', String(Date.now()));
    const probe = await fetch(probeUrl.href, { cache:'no-store', credentials:'same-origin' });
    if (!probe.ok) throw new Error('No se pudo comprobar el sitio publicado. Revisa tu conexión e inténtalo de nuevo.');
    let registration = await navigator.serviceWorker.getRegistration();
    if (!registration) registration = await navigator.serviceWorker.register('./sw.js');
    await registration.update();
    await waitForServiceWorkerActivation(registration.installing);
    const worker = registration.active || navigator.serviceWorker.controller;
    if (!worker) throw new Error('No hay un service worker activo para renovar la caché.');
    const result = await requestAppCacheRefresh(worker);
    if (!result?.ok) throw new Error(result?.error || 'No se pudo reconstruir la caché de ObraStock.');
    toast('Caché de ObraStock renovada. Recargando la aplicación…');
    window.setTimeout(() => window.location.reload(), 700);
  } catch (error) {
    toast(`No se pudo renovar la caché de ObraStock. No se han modificado los datos de Dropbox. ${error.message || ''}`, 'error');
  }
}
function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64UrlToBytes(value) {
  const padded = String(value || '').replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(value || '').length + 3) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
async function hashLocalPassword(password, salt = null, iterations = 210000) {
  if (!crypto?.subtle) throw new Error('El bloqueo local necesita abrir la app en HTTPS.');
  const saltBytes = salt ? base64UrlToBytes(salt) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name:'PBKDF2', salt:saltBytes, iterations, hash:'SHA-256' }, key, 256);
  return { salt:bytesToBase64Url(saltBytes), hash:bytesToBase64Url(new Uint8Array(bits)), iterations };
}
async function verifyLocalPassword(password) {
  const saved = window.ObraStore.getPrefs().localPassword;
  if (!saved?.salt || !saved?.hash) return false;
  const result = await hashLocalPassword(password, saved.salt, Number(saved.iterations) || 210000);
  const expected = base64UrlToBytes(saved.hash), actual = base64UrlToBytes(result.hash);
  if (expected.length !== actual.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
  return diff === 0;
}
function openLocalPasswordSettings() {
  const existing = window.ObraStore.getPrefs().localPassword;
  const body = `<div class="inline-info" style="margin-bottom:12px"><span class="info-badge">i</span><span>${existing ? 'Introduce la contraseña actual. Deja la contraseña nueva vacía para desactivar el bloqueo; escribe una nueva para cambiarla.' : 'La contraseña solo se aplica a esta instalación. Deja la app sin contraseña si no quieres bloquearla.'}</span></div>
    <div class="form-grid">${existing ? field('Contraseña actual', 'currentPassword', '', { type:'password', required:true, full:true }) : ''}
      ${field(existing ? 'Nueva contraseña (opcional)' : 'Nueva contraseña', 'newPassword', '', { type:'password', full:true, help:'Si la activas, usa al menos 10 caracteres.' })}
      ${field('Repite la nueva contraseña', 'confirmPassword', '', { type:'password', full:true })}</div>`;
  openModal({ title:existing ? 'Cambiar bloqueo local' : 'Activar bloqueo local', description:'Se configura solo en este dispositivo.', body, submitText:'Guardar', kicker:'CONFIGURACIÓN LOCAL', onSubmit:async fd => {
    const prefs = window.ObraStore.getPrefs();
    if (prefs.localPassword && !await verifyLocalPassword(String(fd.get('currentPassword') || ''))) throw new Error('La contraseña actual no es correcta.');
    const next = String(fd.get('newPassword') || '');
    if (!next) {
      if (!prefs.localPassword) throw new Error('Escribe una contraseña nueva o cierra esta ventana para no activar el bloqueo.');
      window.ObraStore.savePrefs({ localPassword:null });
      localUnlocked = true;
      updateConnectionStatus();
      return 'Contraseña local desactivada en este dispositivo.';
    }
    if (next.length < 10 || next.length > 256 || !next.trim()) throw new Error('La contraseña debe tener al menos 10 caracteres.');
    if (next !== String(fd.get('confirmPassword') || '')) throw new Error('Las dos contraseñas nuevas no coinciden.');
    const credential = await hashLocalPassword(next);
    window.ObraStore.savePrefs({ localPassword:credential });
    localUnlocked = true;
    updateConnectionStatus();
    resetIdleLockTimer();
    return 'Contraseña local guardada en este dispositivo.';
  }});
}
async function hydrateDropboxLinks(root = document) {
  if (!window.ObraStore?.getAuth()?.access_token) return;
  const targets = [...root.querySelectorAll('[data-dropbox-image]')];
  const paths = [...new Set(targets.map(el => el.dataset.dropboxImage).filter(Boolean))];
  await Promise.all(paths.map(async path => {
    try {
      const link = await window.ObraStore.fileLink(path);
      for (const el of targets) if (el.dataset.dropboxImage === path) el.src = link;
    } catch (_) { /* la miniatura puede quedar vacía; su botón de vista previa sigue disponible */ }
  }));
}
function safeAttachmentFilename(name, path = '') {
  const fallback = String(path || '').split('/').pop() || 'adjunto';
  return String(name || fallback).split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180) || 'adjunto';
}
function attachmentMimeType(type, name) {
  if (type === 'pdf' || String(name).toLowerCase().endsWith('.pdf')) return 'application/pdf';
  const extension = String(name || '').split('.').pop().toLowerCase();
  return ({ jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp' })[extension] || (type === 'image' ? 'image/jpeg' : 'application/octet-stream');
}
function closeAttachmentPreview() {
  attachmentPreviewRequestId++;
  const root = $('#previewRoot');
  if (root) root.innerHTML = '';
  if (attachmentPreviewObjectUrl) URL.revokeObjectURL(attachmentPreviewObjectUrl);
  attachmentPreviewObjectUrl = '';
  attachmentPreviewBlob = null;
  attachmentPreviewName = '';
  attachmentPreviewDownloadName = '';
  document.body.classList.remove('attachment-preview-open');
  const returnFocus = attachmentPreviewReturnFocus;
  attachmentPreviewReturnFocus = null;
  if (returnFocus?.isConnected && typeof returnFocus.focus === 'function') setTimeout(() => returnFocus.focus(), 0);
}
async function openAttachmentPreview(path, type, name = '') {
  const root = $('#previewRoot');
  if (!root || !path) return;
  if (attachmentPreviewObjectUrl) URL.revokeObjectURL(attachmentPreviewObjectUrl);
  attachmentPreviewObjectUrl = '';
  attachmentPreviewBlob = null;
  attachmentPreviewDownloadName = '';
  const requestId = ++attachmentPreviewRequestId;
  attachmentPreviewName = safeAttachmentFilename(name, path);
  attachmentPreviewReturnFocus = document.activeElement;
  document.body.classList.add('attachment-preview-open');
  const kindLabel = type === 'pdf' ? 'PDF' : 'imagen';
  root.innerHTML = `<section class="attachment-preview-overlay" role="dialog" aria-modal="true" aria-labelledby="attachmentPreviewTitle">
    <header class="attachment-preview-toolbar"><div class="attachment-preview-heading"><span class="attachment-preview-kicker">VISTA PREVIA</span><h2 id="attachmentPreviewTitle">${escapeHtml(attachmentPreviewName)}</h2></div>
      <div class="attachment-preview-controls"><button class="button button-secondary" id="attachmentPreviewDownload" data-preview-download type="button" disabled>Descargar</button><button class="button button-primary" data-preview-close type="button">Cerrar</button></div>
    </header>
    <main id="attachmentPreviewStage" class="attachment-preview-stage" tabindex="0"><div class="attachment-preview-loading" role="status"><span class="spinner"></span><span>Cargando ${kindLabel} desde Dropbox…</span></div></main>
  </section>`;
  root.querySelector('[data-preview-close]')?.focus();
  try {
    const file = await window.ObraStore.downloadAttachment(path);
    if (requestId !== attachmentPreviewRequestId || !root.querySelector('.attachment-preview-overlay')) return;
    const downloadedName = safeAttachmentFilename(file.name, path);
    attachmentPreviewName = safeAttachmentFilename(name || downloadedName, path);
    const title = $('#attachmentPreviewTitle', root);
    if (title) title.textContent = attachmentPreviewName;
    const mime = attachmentMimeType(type, downloadedName || attachmentPreviewName);
    const extension = type === 'pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const downloadCandidate = /\.(?:pdf|jpe?g|png|webp)$/i.test(attachmentPreviewName) ? attachmentPreviewName : downloadedName;
    attachmentPreviewDownloadName = /\.(?:pdf|jpe?g|png|webp)$/i.test(downloadCandidate) ? downloadCandidate : `${downloadCandidate}.${extension}`;
    attachmentPreviewBlob = new Blob([file.bytes], { type:mime });
    attachmentPreviewObjectUrl = URL.createObjectURL(attachmentPreviewBlob);
    const stage = $('#attachmentPreviewStage', root);
    if (stage && mime === 'application/pdf') stage.innerHTML = `<iframe class="attachment-preview-pdf" src="${escapeHtml(attachmentPreviewObjectUrl)}" title="Vista previa de ${escapeHtml(attachmentPreviewName)}"></iframe>`;
    else if (stage) stage.innerHTML = `<img class="attachment-preview-image" src="${escapeHtml(attachmentPreviewObjectUrl)}" alt="Vista previa de ${escapeHtml(attachmentPreviewName)}">`;
    const download = $('#attachmentPreviewDownload', root);
    if (download) download.disabled = false;
  } catch (error) {
    if (requestId !== attachmentPreviewRequestId || !root.querySelector('.attachment-preview-overlay')) return;
    const stage = $('#attachmentPreviewStage', root);
    if (stage) stage.innerHTML = `<div class="attachment-preview-error"><strong>No se pudo abrir la vista previa.</strong><p>${escapeHtml(error.message || 'Comprueba la conexión con Dropbox e inténtalo de nuevo.')}</p></div>`;
  }
}
function downloadAttachmentPreview() {
  if (!attachmentPreviewBlob) return;
  const downloadUrl = URL.createObjectURL(attachmentPreviewBlob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = attachmentPreviewDownloadName || attachmentPreviewName || 'adjunto';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 60_000);
}

function renderDashboard() {
  const activeIndividuals = state.tools.filter(t => t.active && t.tracking_type === 'individual');
  const activeQty = state.tools.filter(t => t.active && t.tracking_type === 'cantidad');
  const qtyTotal = activeQty.reduce((sum, tool) => sum + Number(tool.total_stock || 0), 0);
  const lowStock = activeQty.filter(t => t.low_stock);
  const overdue = activeIndividuals.filter(t => t.due_date && t.due_date < todayISO());
  const expired = activeIndividuals.filter(t => t.expired);
  const alerts = [];
  expired.forEach(tool => alerts.push(`<div class="alert-item"><span class="alert-symbol red">!</span><div><strong>Caducada: ${escapeHtml(tool.name)}${tool.code ? ` · ${escapeHtml(tool.code)}` : ''}</strong><span>Fecha de caducidad: ${formatDate(tool.expiry_date)}. Revisa el aviso de inicio y decide si debe seguir supervisándose.</span></div></div>`));
  lowStock.forEach(tool => alerts.push(`<div class="alert-item"><span class="alert-symbol">!</span><div><strong>Stock bajo: ${escapeHtml(tool.name)}</strong><span>Quedan ${formatNumber(tool.total_stock)} ${escapeHtml(tool.unit)} en total; mínimo configurado: ${formatNumber(tool.minimum_stock)}.</span></div></div>`));
  overdue.forEach(tool => alerts.push(`<div class="alert-item"><span class="alert-symbol red">↩</span><div><strong>Devolución vencida: ${escapeHtml(tool.name)}${tool.code ? ` · ${escapeHtml(tool.code)}` : ''}</strong><span>Prevista para ${formatDate(tool.due_date)}${tool.responsible ? ` · Responsable: ${escapeHtml(tool.responsible)}` : ''}.</span></div></div>`));
  const currentLocations = state.locations.filter(loc => loc.active);
  const locationCards = currentLocations.map(loc => {
    const counts = locationCounts(loc.id);
    return `<div class="location-summary-card">
      <div class="location-summary-top"><div style="min-width:0"><div class="location-summary-name">${escapeHtml(loc.name)}</div><div class="location-summary-kind">${escapeHtml(kindLabel(loc.kind))}</div></div><div class="location-summary-count">${formatNumber(counts.total)} <small>en total</small></div></div>
      <div class="location-summary-foot"><span><i class="location-mini-dot"></i>${counts.individual} identificadas</span><span>${formatNumber(counts.quantity)} uds. por cantidad</span></div>
    </div>`;
  }).join('');
  const recent = state.movements.slice(0, 6);
  const recentRows = recent.length ? recent.map(m => `<tr>
      <td>${formatDate(m.date)}</td>
      <td><div class="cell-primary">${escapeHtml(m.tool_name)}</div><div class="cell-secondary">${escapeHtml(m.tool_code || (m.tracking_type === 'cantidad' ? 'Control por cantidad' : ''))}</div></td>
      <td>${movementTypeHtml(m)}</td>
      <td><span class="muted">${movementLocationHtml(m, 'from')} → ${movementLocationHtml(m, 'to')}</span></td>
      <td>${m.tracking_type === 'cantidad' ? `${formatNumber(m.quantity)} ${escapeHtml(m.unit)}` : '1 ud.'}</td>
    </tr>`).join('') : `<tr><td colspan="5"><div class="empty-state"><strong>Aún no hay movimientos</strong><p>Al asignar una herramienta o registrar stock, aparecerá aquí su historial.</p></div></td></tr>`;
  const unlocated = activeIndividuals.filter(t => !t.current_location_id).length;
  return `${header(...PAGE_INFO.dashboard, `<button class="button button-secondary" data-action="create-location" type="button">＋ Nueva localización</button><button class="button button-primary" data-action="create-individual" type="button">＋ Nueva herramienta</button>`)}
    <div class="stats-grid">
      <div class="stat-card" style="--stat-color:#7fb5ec;--stat-wash:rgba(127,181,236,.11)"><div class="stat-top"><span>Máquinas identificadas</span><span class="stat-icon">${statIcon('tools')}</span></div><div class="stat-value">${activeIndividuals.length}</div><div class="stat-foot">Fichas con código individual</div></div>
      <div class="stat-card" style="--stat-color:#c4b2f6;--stat-wash:rgba(181,155,238,.11)"><div class="stat-top"><span>Unidades por cantidad</span><span class="stat-icon">${statIcon('quantity')}</span></div><div class="stat-value">${formatNumber(qtyTotal)}</div><div class="stat-foot">En ${activeQty.length} tipos de material</div></div>
      <div class="stat-card" style="--stat-color:#56d6bd;--stat-wash:rgba(86,214,189,.11)"><div class="stat-top"><span>En obras</span><span class="stat-icon">${statIcon('work')}</span></div><div class="stat-value">${formatNumber(stockTotalAtWork())}</div><div class="stat-foot">Máquinas y unidades por cantidad</div></div>
      <div class="stat-card" style="--stat-color:#f1bd67;--stat-wash:rgba(241,189,103,.11)"><div class="stat-top"><span>Localizaciones activas</span><span class="stat-icon">${statIcon('locations')}</span></div><div class="stat-value">${currentLocations.length}</div><div class="stat-foot">${unlocated ? `${unlocated} máquinas sin ubicación asignada` : 'Almacenes, talleres y obras'}</div></div>
    </div>
    <div class="quick-actions">
      <button class="quick-action" type="button" data-action="assign-tool"><span class="quick-action-icon"><svg viewBox="0 0 24 24"><path d="M4 7h13l-3-3M20 17H7l3 3"/><path d="M17 7a5 5 0 0 1 0 10M7 17A5 5 0 0 1 7 7"/></svg></span><span><strong>Asignar o trasladar</strong><small>Registrar un cambio de ubicación</small></span></button>
      <button class="quick-action" type="button" data-action="create-quantity"><span class="quick-action-icon"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span><span><strong>Controlar por cantidades</strong><small>Ranas, consumibles y material suelto</small></span></button>
      <button class="quick-action" type="button" data-action="query"><span class="quick-action-icon"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg></span><span><strong>Consultar inventario</strong><small>Buscar una máquina o una ubicación</small></span></button>
    </div>
    <div class="dashboard-grid">
      <section class="panel">
        <div class="panel-header"><div><h2>Stock por localización</h2><p>Máquinas identificadas y unidades agrupadas</p></div><button class="button-link" data-action="go-locations" type="button">Ver todas →</button></div>
        <div class="panel-body"><div class="location-summary-grid">${locationCards || '<div class="empty-state"><strong>Aún no hay localizaciones</strong><p>Añade un almacén, taller u obra para empezar.</p></div>'}</div></div>
      </section>
      <section class="panel">
        <div class="panel-header"><div><h2>Avisos</h2><p>Caducidades, devoluciones y stock bajo mínimo</p></div><span class="status-chip ${alerts.length ? 'warning' : 'active'}">${alerts.length} ${alerts.length === 1 ? 'aviso' : 'avisos'}</span></div>
        <div class="panel-body"><div class="alert-list">${alerts.length ? alerts.join('') : '<div class="empty-alerts">Todo al día. Cuando configures mínimos o fechas de devolución, los avisos aparecerán aquí.</div>'}</div></div>
      </section>
    </div>
    <section class="panel">
      <div class="panel-header"><div><h2>Actividad reciente</h2><p>Últimas entradas, traslados y movimientos registrados</p></div><button class="button-link" data-action="go-movements" type="button">Ver historial →</button></div>
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Herramienta</th><th>Movimiento</th><th>Origen → destino</th><th>Cantidad</th></tr></thead><tbody>${recentRows}</tbody></table></div>
    </section>`;
}

function renderInventory() {
  const actions = `<button class="button button-secondary" data-action="inventory-report" type="button">▤ Generar informe</button>
    <button class="button button-secondary" data-action="create-quantity" type="button">＋ Artículo por cantidad</button>
    <button class="button button-primary" data-action="create-individual" type="button">＋ Nueva herramienta</button>`;
  return `${header(...PAGE_INFO.inventory, actions)}
    <section class="panel">
      <div class="list-toolbar">
        <div class="search-field"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input id="inventorySearch" type="search" value="${escapeHtml(inventoryFilters.query)}" placeholder="Buscar por nombre, código, marca o serie…" aria-label="Buscar inventario"></div>
        <select id="inventoryLocation" class="filter-select" aria-label="Filtrar por localización"><option value="">Todas las localizaciones</option>${state.locations.map(loc => `<option value="${loc.id}" ${String(inventoryFilters.location)===String(loc.id)?'selected':''}>${escapeHtml(loc.name)}${loc.active?'':' · Inactiva'}</option>`).join('')}</select>
        <select id="inventoryTracking" class="filter-select" aria-label="Filtrar por tipo"><option value="all" ${inventoryFilters.tracking==='all'?'selected':''}>Todos los controles</option><option value="individual" ${inventoryFilters.tracking==='individual'?'selected':''}>Individuales</option><option value="cantidad" ${inventoryFilters.tracking==='cantidad'?'selected':''}>Por cantidades</option></select>
        <select id="inventoryStatus" class="filter-select" aria-label="Filtrar por estado"><option value="active" ${inventoryFilters.status==='active'?'selected':''}>Activos</option><option value="inactive" ${inventoryFilters.status==='inactive'?'selected':''}>Inactivos</option><option value="all" ${inventoryFilters.status==='all'?'selected':''}>Todos los estados</option></select>
        <span id="inventoryCount" class="list-count"></span>
      </div>
      <div class="table-wrap"><table><thead><tr><th>Código / nombre</th><th>Tipo de control</th><th>Ubicación / existencias</th><th>Estado</th><th>Responsable / devolución</th><th>Acciones</th></tr></thead><tbody id="inventoryRows"></tbody></table></div>
    </section>`;
}
function renderInventoryRows() {
  const rows = $('#inventoryRows');
  if (!rows) return;
  const q = normalize(inventoryFilters.query);
  const filtered = state.tools.filter(tool => {
    const matchesText = !q || normalize([tool.code,tool.name,tool.category,tool.brand,tool.model,tool.serial].join(' ')).includes(q);
    const matchesLocation = !inventoryFilters.location || (tool.tracking_type === 'individual'
      ? String(tool.current_location_id || '') === String(inventoryFilters.location)
      : Number((tool.stock_by_location || {})[String(inventoryFilters.location)] || 0) > 0);
    const matchesTracking = inventoryFilters.tracking === 'all' || tool.tracking_type === inventoryFilters.tracking;
    const matchesStatus = inventoryFilters.status === 'all' || (inventoryFilters.status === 'active' ? tool.active : !tool.active);
    return matchesText && matchesLocation && matchesTracking && matchesStatus;
  });
  const count = $('#inventoryCount');
  if (count) count.textContent = `${filtered.length} ${filtered.length === 1 ? 'registro' : 'registros'}`;
  if (!filtered.length) {
    rows.innerHTML = `<tr><td colspan="6"><div class="empty-state"><div class="empty-mark">⌕</div><strong>No hay resultados</strong><p>Prueba otra búsqueda o registra una herramienta nueva.</p></div></td></tr>`;
    return;
  }
  rows.innerHTML = filtered.map(tool => {
    const title = tool.tracking_type === 'individual'
      ? `<div class="cell-primary">${escapeHtml(tool.name)}</div><div class="cell-secondary">${escapeHtml(toolSubtitle(tool))}</div>`
      : `<div class="cell-primary">${escapeHtml(tool.name)}</div><div class="cell-secondary">${escapeHtml(tool.category || 'Stock por cantidad')}</div>`;
    const code = tool.tracking_type === 'individual' ? `<div class="mono">${escapeHtml(tool.code || '—')}</div>` : `<div class="mono">Sin código individual</div>`;
    let place = '';
    if (tool.tracking_type === 'individual') {
      place = locationChip(tool.current_location_name);
    } else {
      const distribution = Object.entries(tool.stock_by_location || {}).map(([id, amount]) => `${formatNumber(amount)} ${escapeHtml(tool.unit)} · ${escapeHtml(locationName(id))}`).join(' · ');
      place = `<div class="cell-primary">${formatNumber(tool.total_stock)} ${escapeHtml(tool.unit)}</div><div class="cell-secondary">${distribution || 'Sin existencias registradas'}</div>`;
    }
    let status;
    if (!tool.active) {
      status = `<span class="status-chip inactive">Inactiva${tool.deactivated_at ? ` · ${formatDate(tool.deactivated_at)}` : ''}</span>`;
    } else if (tool.tracking_type === 'individual' && tool.expiry_date && tool.expiry_date <= todayISO()) {
      status = `<span class="status-chip warning">Caducada</span><div class="cell-secondary">${tool.expiry_ignored ? 'Aviso silenciado' : 'Aviso al iniciar'} · ${formatDate(tool.expiry_date)}</div>`;
    } else if (tool.low_stock) {
      status = `<span class="status-chip warning">Stock bajo</span>`;
    } else {
      status = `<span class="status-chip active">Activa</span>${tool.expiry_date ? `<div class="cell-secondary">Caduca: ${formatDate(tool.expiry_date)}</div>` : ''}`;
    }
    const responsible = tool.tracking_type === 'individual'
      ? (tool.responsible || tool.due_date ? `<div class="cell-primary">${escapeHtml(tool.responsible || 'Sin responsable')}</div><div class="cell-secondary">${tool.due_date ? `Devolución: ${formatDate(tool.due_date)}` : ''}</div>` : `<span class="muted">—</span>`)
      : `<span class="muted">—</span>`;
    let actions = `<button class="row-link" data-action="show-tool" data-id="${tool.id}" type="button">Ficha</button>`;
    if (tool.active) {
      actions += `<button class="row-link" data-action="edit-tool" data-id="${tool.id}" type="button">Editar</button>`;
      actions += tool.tracking_type === 'individual'
        ? `<button class="row-link" data-action="assign-tool" data-id="${tool.id}" type="button">Trasladar</button>`
        : `<button class="row-link" data-action="quantity-move" data-id="${tool.id}" type="button">Mover stock</button>`;
    } else {
      if (tool.tracking_type === 'individual') actions += `<button class="row-link" data-action="reactivate-tool" data-id="${tool.id}" type="button">Reactivar</button>`;
      actions += `<button class="row-link danger" data-action="delete-tool" data-id="${tool.id}" type="button" aria-label="Eliminar definitivamente ${escapeHtml(tool.name)}">Eliminar</button>`;
    }
    return `<tr>
      <td><div class="cell-primary">${code}</div>${title}</td>
      <td>${typeBadge(tool)}<div class="cell-secondary">${escapeHtml(tool.category || '')}</div></td>
      <td>${place}</td><td>${status}</td><td>${responsible}</td><td><div class="table-actions">${actions}</div></td>
    </tr>`;
  }).join('');
}

function renderClients() {
  const actions = `<button class="button button-primary" data-action="create-client" type="button">＋ Nuevo cliente</button>`;
  return `${header(...PAGE_INFO.clients, actions)}
    <section class="panel">
      <div class="list-toolbar">
        <div class="search-field"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input id="clientSearch" type="search" value="${escapeHtml(clientFilters.query)}" placeholder="Buscar por nombre, CIF/NIF, municipio o contacto…" aria-label="Buscar clientes"></div>
        <select class="filter-select" id="clientStatusFilter" aria-label="Filtrar clientes por estado"><option value="all" ${clientFilters.status==='all'?'selected':''}>Todos los estados</option><option value="active" ${clientFilters.status==='active'?'selected':''}>Activos</option><option value="inactive" ${clientFilters.status==='inactive'?'selected':''}>Inactivos</option></select>
        <span id="clientCount" class="list-count"></span>
      </div>
      <div class="table-wrap"><table class="client-table"><thead><tr><th>Razón social / nombre</th><th>Municipio / provincia</th><th>Persona de contacto</th><th>Teléfono / email</th><th>Estado</th><th>Acciones</th></tr></thead><tbody id="clientRows"></tbody></table></div>
    </section>
    <p class="muted" style="margin:10px 3px 0">Desactivar un cliente conserva sus vínculos. Si eliminas una ficha inactiva, las localizaciones y sus movimientos permanecen; el nombre y CIF/NIF quedan como datos históricos sin asociación activa.</p>`;
}
function renderClientRows() {
  const tbody = $('#clientRows');
  if (!tbody) return;
  const q = normalize(clientFilters.query);
  const filtered = (state.clients || []).filter(client => {
    const textMatch = !q || normalize([client.name, client.tax_id, client.address, client.postal_code, client.municipality, client.province, client.phone, client.email, client.contact_person, client.notes].join(' ')).includes(q);
    const statusMatch = clientFilters.status === 'all' || (clientFilters.status === 'active' ? client.active : !client.active);
    return textMatch && statusMatch;
  });
  const count = $('#clientCount');
  if (count) count.textContent = `${filtered.length} ${filtered.length === 1 ? 'cliente' : 'clientes'}`;
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><div class="empty-mark">⌕</div><strong>${q ? 'No hay resultados' : 'Aún no hay clientes'}</strong><p>${q ? 'Prueba otro CIF/NIF, nombre o municipio.' : 'Crea una ficha para empezar la cartera de clientes.'}</p></div></td></tr>`;
    return;
  }
  tbody.innerHTML = filtered.map(client => {
    const location = [client.municipality, client.province].filter(Boolean).join(' · ') || '—';
    const actions = `<button class="row-link" data-action="edit-client" data-id="${client.id}" type="button">Editar</button>${client.active
      ? `<button class="row-link danger" data-action="deactivate-client" data-id="${client.id}" type="button">Desactivar</button>`
      : `<button class="row-link" data-action="reactivate-client" data-id="${client.id}" type="button">Reactivar</button><button class="row-link danger" data-action="delete-client" data-id="${client.id}" type="button" aria-label="Eliminar definitivamente ${escapeHtml(client.name)}">Eliminar</button>`}`;
    return `<tr>
      <td><div class="cell-primary">${escapeHtml(client.name)}</div><div class="cell-secondary">${client.tax_id ? `CIF/NIF · ${escapeHtml(client.tax_id)}` : 'Sin CIF/NIF'}</div></td>
      <td>${escapeHtml(location)}<div class="cell-secondary">${escapeHtml([client.postal_code, client.address].filter(Boolean).join(' · ') || '')}</div></td>
      <td>${escapeHtml(client.contact_person || '—')}</td>
      <td>${client.phone ? `<div class="cell-primary">${escapeHtml(client.phone)}</div>` : ''}<div class="cell-secondary">${client.email ? escapeHtml(client.email) : '—'}</div></td>
      <td><span class="status-chip ${client.active ? 'active' : 'inactive'}">${client.active ? 'Activo' : 'Inactivo'}</span></td>
      <td><div class="table-actions">${actions}</div></td>
    </tr>`;
  }).join('');
}
function openClientModal(id = null) {
  const client = id ? (state.clients || []).find(row => String(row.id) === String(id)) : null;
  if (id && !client) { toast('No encuentro ese cliente.', 'error'); return; }
  const body = `<div class="form-grid">
    ${field('Razón social / nombre', 'name', client?.name || '', { full:true, required:true, placeholder:'Nombre de la empresa o de la persona' })}
    ${field('CIF / NIF', 'tax_id', client?.tax_id || '', { placeholder:'Por ejemplo, B12345678 o 12345678Z' })}
    ${field('Persona de contacto', 'contact_person', client?.contact_person || '', { placeholder:'Nombre de contacto' })}
    ${field('Dirección', 'address', client?.address || '', { full:true, placeholder:'Calle, número, planta…' })}
    ${field('Código postal', 'postal_code', client?.postal_code || '', { placeholder:'41000' })}
    ${field('Municipio', 'municipality', client?.municipality || '', { placeholder:'Municipio' })}
    ${field('Provincia', 'province', client?.province || '', { placeholder:'Provincia' })}
    ${field('Teléfono', 'phone', client?.phone || '', { type:'tel', placeholder:'Teléfono de contacto' })}
    ${field('Email', 'email', client?.email || '', { type:'email', placeholder:'contacto@empresa.es' })}
    ${textareaField('Observaciones', 'notes', client?.notes || '', { full:true, rows:3, placeholder:'Información adicional del cliente…' })}
  </div>`;
  openModal({ title:client ? 'Editar cliente' : 'Nuevo cliente', description:'Los datos del cliente se guardan en el libro compartido de ObraStock.', body, submitText:client ? 'Guardar cambios' : 'Crear cliente', wide:true, onSubmit:async fd => {
    await postAction(client ? 'update_client' : 'add_client', { ...formObject(fd), id:client?.id });
    return client ? 'Cliente actualizado.' : 'Cliente añadido a la cartera.';
  }});
}
function clientAction(id, active) {
  const client = (state.clients || []).find(row => String(row.id) === String(id));
  if (!client) return;
  const message = active
    ? `¿Reactivar a “${client.name}”? Volverá a estar disponible en la cartera.`
    : `¿Desactivar a “${client.name}”? Se conservarán sus datos y los vínculos con sus localizaciones.`;
  if (!window.confirm(message)) return;
  postAction('set_client_active', { id:client.id, active }).then(async () => {
    await loadState(); toast(active ? 'Cliente reactivado.' : 'Cliente desactivado; sus localizaciones siguen vinculadas.');
  }).catch(error => toast(error.message, 'error'));
}

async function deleteClientAction(id) {
  const client = (state.clients || []).find(row => String(row.id) === String(id));
  if (!client) return;
  if (client.active) { toast('Desactiva primero el cliente antes de eliminarlo.', 'error'); return; }
  const linkedLocations = (state.locations || []).filter(location => Number(location.client_id) === Number(client.id)).length;
  const linkedLabel = linkedLocations === 1 ? '1 localización/obra vinculada' : `${linkedLocations} localizaciones/obras vinculadas`;
  const warning = `¿Eliminar definitivamente la ficha de «${client.name}»?\n\nSolo se eliminará el registro del cliente. Se conservarán ${linkedLabel} y todos sus movimientos e historial. Se quitará la asociación con el cliente, manteniendo su nombre y CIF/NIF como datos históricos en cada localización vinculada.\n\nLa eliminación no se puede deshacer desde ObraStock. ¿Continuar?`;
  if (!window.confirm(warning)) return;
  try {
    const result = await postAction('delete_client', { id:client.id });
    await loadState();
    const count = Number(result?.unlinked_locations || 0);
    const savedLocationsLabel = count === 1 ? '1 localización/obra' : `${count} localizaciones/obras`;
    toast(`Ficha de «${client.name}» eliminada. Se conservaron ${savedLocationsLabel} y sus historiales; el nombre y CIF/NIF quedan como datos históricos.`);
  } catch (error) {
    if (error.code === 'DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced) await loadState({ silent:true });
    toast(error.message || 'No se pudo eliminar la ficha del cliente.', 'error');
  }
}
function locationTypeOrder(kind) { return ({ almacen:0, taller:1, obra:2, otro:3 })[kind] ?? 4; }
function sortLocationsForDisplay(locations) {
  return [...locations].sort((a, b) => locationTypeOrder(a.kind) - locationTypeOrder(b.kind)
    || Number(b.active) - Number(a.active) || String(a.name).localeCompare(String(b.name), 'es'));
}
function renderLocations() {
  const actions = `<button class="button button-primary" data-action="create-location" type="button">＋ Nueva localización</button>`;
  return `${header(...PAGE_INFO.locations, actions)}
    <section class="panel">
      <div class="list-toolbar">
        <div class="search-field"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input id="locationSearch" type="search" value="${escapeHtml(locationFilters.query)}" placeholder="Buscar localización, cliente o CIF/NIF…" aria-label="Buscar localizaciones"></div>
        <select class="filter-select" id="locationStatusFilter" aria-label="Filtrar localizaciones por estado"><option value="all" ${locationFilters.status==='all'?'selected':''}>Todos los estados</option><option value="active" ${locationFilters.status==='active'?'selected':''}>Activas</option><option value="inactive" ${locationFilters.status==='inactive'?'selected':''}>Inactivas</option></select>
        <span id="locationCount" class="list-count"></span>
      </div>
      <div class="table-wrap"><table class="locations-table"><thead><tr><th>Localización</th><th>Tipo</th><th>Cliente</th><th>Contenido actual</th><th>Estado</th><th>Acciones</th></tr></thead><tbody id="locationRows"></tbody></table></div>
    </section>
    <p class="muted location-list-help">Orden: Almacén, Taller, Obras y otros. Doble clic sobre una fila para ver el contenido actual; en móvil o tablet, toca una vez. El enlace de Google Maps abre en una pestaña nueva. En Acciones puedes editar, activar o desactivar; las inactivas también se pueden eliminar.</p>`;
}
function renderLocationRows() {
  const tbody = $('#locationRows');
  if (!tbody) return;
  const q = normalize(locationFilters.query);
  const filtered = sortLocationsForDisplay(state.locations).filter(loc => {
    const textMatch = !q || normalize([loc.name, kindLabel(loc.kind), loc.client_name, loc.client_tax_id, loc.notes, loc.maps_url].join(' ')).includes(q);
    const statusMatch = locationFilters.status === 'all' || (locationFilters.status === 'active' ? loc.active : !loc.active);
    return textMatch && statusMatch;
  });
  const count = $('#locationCount');
  if (count) count.textContent = `${filtered.length} ${filtered.length === 1 ? 'localización' : 'localizaciones'}`;
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><div class="empty-mark">⌕</div><strong>${q ? 'No hay resultados' : 'Aún no hay localizaciones'}</strong><p>${q ? 'Prueba otra búsqueda o estado.' : 'Añade un almacén, taller u obra para empezar.'}</p></div></td></tr>`;
    return;
  }
  tbody.innerHTML = filtered.map(loc => {
    const counts = locationCounts(loc.id);
    const hasClientSnapshot = !!(loc.client_name || loc.client_tax_id);
    const linkedClient = (state.clients || []).find(row => String(row.id) === String(loc.client_id));
    const historicalClient = hasClientSnapshot && !linkedClient;
    const client = hasClientSnapshot
      ? `<div class="cell-primary">${escapeHtml(loc.client_name || 'Cliente')}</div><div class="cell-secondary">CIF/NIF · ${escapeHtml(loc.client_tax_id || 'No indicado')}${historicalClient ? ' · Histórico' : ''}</div>`
      : `<span class="muted">Sin cliente</span>`;
    const content = `<div class="cell-primary">${counts.individual} ${counts.individual === 1 ? 'máquina' : 'máquinas'}</div><div class="cell-secondary">${formatNumber(counts.quantity)} unidades agrupadas</div>`;
    const status = `<span class="status-chip ${loc.active ? 'active' : 'inactive'}">${loc.active ? 'Activa' : 'Inactiva'}</span>`;
    const mapLink = locationMapLinkMarkup(loc);
    const actions = `<button class="row-link" data-action="edit-location" data-id="${loc.id}" type="button">Editar</button>${loc.active
      ? `<button class="row-link danger" data-action="deactivate-location" data-id="${loc.id}" type="button">Desactivar</button>`
      : `<button class="row-link" data-action="reactivate-location" data-id="${loc.id}" type="button">Reactivar</button><button class="row-link danger" data-action="delete-location" data-id="${loc.id}" type="button" aria-label="Eliminar definitivamente ${escapeHtml(loc.name)}">Eliminar</button>`}`;
    return `<tr class="location-table-row" data-location-open data-location-id="${loc.id}" tabindex="0" role="button" title="Doble clic para consultar el contenido actual" aria-label="Ver contenido actual de ${escapeHtml(loc.name)}">
      <td><div class="cell-primary">${escapeHtml(loc.name)}</div>${loc.notes ? `<div class="cell-secondary">${escapeHtml(loc.notes)}</div>` : ''}${mapLink}</td>
      <td><span class="kind-chip ${loc.kind === 'obra' ? 'individual' : ''}">${escapeHtml(kindLabel(loc.kind))}</span></td>
      <td>${client}</td><td>${content}</td><td>${status}</td><td><div class="table-actions">${actions}</div></td>
    </tr>`;
  }).join('');
}

function renderMovements() {
  const actions = `<button class="button button-primary" data-action="assign-tool" type="button">＋ Registrar traslado</button>`;
  return `${header(...PAGE_INFO.movements, actions)}
    <section class="panel">
      <div class="list-toolbar"><div class="search-field"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input id="movementSearch" type="search" value="${escapeHtml(movementQuery)}" placeholder="Buscar por código, herramienta, lugar o nota…" aria-label="Buscar movimientos"></div><span id="movementCount" class="list-count"></span></div>
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Herramienta / material</th><th>Movimiento</th><th>Origen</th><th>Destino</th><th>Cantidad</th><th>Responsable / nota</th></tr></thead><tbody id="movementRows"></tbody></table></div>
    </section><p class="muted" style="margin:10px 3px 0">El historial se conserva para poder reconstruir la ubicación en fechas pasadas.</p>`;
}
function renderMovementRows() {
  const tbody = $('#movementRows');
  if (!tbody) return;
  const q = normalize(movementQuery);
  const filtered = state.movements.filter(m => normalize([m.tool_code,m.tool_name,movementLocationText(m, 'from', ''),movementLocationText(m, 'to', ''),m.notes,m.responsible,movementLabel(m.movement_type)].join(' ')).includes(q));
  const count = $('#movementCount');
  if (count) count.textContent = `${filtered.length} movimientos`;
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><div class="empty-mark">↔</div><strong>No hay movimientos</strong><p>Los traslados y las entradas o salidas de stock aparecerán aquí.</p></div></td></tr>`;
    return;
  }
  tbody.innerHTML = filtered.map(m => `<tr>
    <td>${formatDate(m.date)}</td><td><div class="cell-primary">${escapeHtml(m.tool_name)}</div><div class="cell-secondary">${escapeHtml(m.tool_code || 'Por cantidad')}</div></td>
    <td>${movementTypeHtml(m, true)}</td>
    <td>${movementLocationHtml(m, 'from')}</td><td>${movementLocationHtml(m, 'to', m.movement_type === 'baja' ? 'Baja' : '—')}</td>
    <td>${m.tracking_type === 'cantidad' ? `${formatNumber(m.quantity)} ${escapeHtml(m.unit)}` : '1 ud.'}</td>
    <td>${m.responsible ? `<div class="cell-primary">${escapeHtml(m.responsible)}</div>` : ''}<div class="cell-secondary" style="max-width:250px;white-space:normal">${m.due_date ? `Devolución: ${formatDate(m.due_date)} · ` : ''}${escapeHtml(m.notes || '—')}</div></td>
  </tr>`).join('');
}

function renderQueries() {
  const allLocationOptions = locationOptions('', true, 'Selecciona una localización');
  return `${header(...PAGE_INFO.queries)}
    <div class="query-grid">
      <section class="panel query-panel">
        <h2>Buscar una herramienta</h2><p>Busca por código interno, nombre, marca o número de serie. La ficha muestra su ubicación actual y el historial.</p>
        <form id="toolQueryForm" class="query-form">
          <div class="search-field"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input id="toolQueryText" name="q" type="search" placeholder="Ejemplo: TR-09 o Taladro" required></div>
          <button class="button button-primary" type="submit">Buscar</button>
        </form>
        <div id="toolQueryResult" class="query-result"></div>
      </section>
      <section class="panel query-panel">
        <h2>¿Qué había en un lugar?</h2><p>Consulta las máquinas y cantidades que constaban en un almacén, taller u obra en una fecha concreta.</p>
        <form id="locationQueryForm" class="query-form">
          <div class="query-form-row two"><div class="form-field"><label for="queryLocation">Localización</label><select id="queryLocation" name="location_id" required>${allLocationOptions}</select></div><div class="form-field"><label for="queryDate">Fecha de consulta</label><input id="queryDate" name="date" type="date" value="${todayISO()}" required></div></div>
          <button class="button button-primary" type="submit">Consultar ubicación</button>
        </form>
        <div id="locationQueryResult" class="query-result"></div>
      </section>
    </div>
    <div class="callout" style="margin-top:15px"><strong>Cómo se calcula:</strong> para una fecha pasada se toma el último movimiento registrado hasta ese día. En el stock por cantidad se suman las entradas y se restan las salidas de cada localización.</div>`;
}

function openModal({ title, description = '', body = '', submitText = 'Guardar', cancelText = 'Cancelar', onSubmit = null, wide = false, fullScreen = false, kicker = 'GESTIÓN', closeable = true, footerActions = '' }) {
  const root = $('#modalRoot');
  modalCanClose = closeable;
  const formStart = onSubmit ? '<form id="modalForm" novalidate>' : '';
  const cancelButton = closeable ? `<button class="button button-quiet" type="button" data-modal-close>${escapeHtml(cancelText)}</button>` : '';
  const footerActionGroup = footerActions ? `<div class="modal-footer-actions">${footerActions}</div>` : '';
  const formEnd = onSubmit ? `<div class="modal-footer">${cancelButton}<button class="button button-primary" id="modalSubmit" type="submit">${escapeHtml(submitText)}</button></div></form>` : ((closeable || footerActions) ? `<div class="modal-footer ${footerActions ? 'modal-footer-custom' : ''}">${footerActionGroup}${closeable ? '<button class="button button-secondary" type="button" data-modal-close>Cerrar</button>' : ''}</div>` : '');
  const closeButton = closeable ? `<button type="button" class="modal-close" data-modal-close aria-label="Cerrar">×</button>` : '';
  root.innerHTML = `<div class="modal-backdrop ${fullScreen ? 'modal-backdrop-fullscreen' : ''}"><section class="modal ${wide ? 'wide' : ''} ${fullScreen ? 'fullscreen' : ''}" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
    <header class="modal-header"><div><div class="modal-kicker">${escapeHtml(kicker)}</div><h2 id="modalTitle">${escapeHtml(title)}</h2>${description ? `<p id="modalDescription">${escapeHtml(description)}</p>` : ''}</div>${closeButton}</header>
    ${formStart}<div class="modal-body"><div id="modalError" class="modal-error hidden"></div>${body}</div>${formEnd}
  </section></div>`;
  document.body.classList.add('modal-root-open');
  const close = root.querySelector('[data-modal-close]');
  const initialFocus = close || root.querySelector('#modalForm input:not([type="hidden"])');
  if (initialFocus) setTimeout(() => initialFocus.focus(), 0);
  hydrateDropboxLinks(root);
  if (onSubmit) {
    $('#modalForm', root).addEventListener('submit', async event => {
      event.preventDefault();
      const button = $('#modalSubmit', root);
      button.disabled = true;
      button.textContent = 'Guardando…';
      $('#modalError', root).classList.add('hidden');
      try {
        const result = await onSubmit(new FormData(event.currentTarget), event.currentTarget);
        if (result === false) { button.disabled = false; button.textContent = submitText; return; }
        closeModal();
        await loadState();
        const message = result && typeof result === 'object' && result.message ? result.message : (typeof result === 'string' ? result : 'Cambios guardados.');
        const toastType = result && typeof result === 'object' && result.type ? result.type : 'success';
        toast(message, toastType);
      } catch (error) {
        if (error.code === 'DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced) {
          try { await loadState({ silent:true }); } catch (_) {}
        }
        const errorBox = $('#modalError', root);
        if (errorBox) { errorBox.textContent = error.message || 'No se pudo guardar.'; errorBox.classList.remove('hidden'); }
        button.disabled = false;
        button.textContent = submitText;
      }
    });
  }
}
function closeModal() {
  const modalRoot = $('#modalRoot');
  const reportFiltersRoot = $('#inventoryReportFilters', modalRoot);
  const isInventoryReportModal = Boolean(reportFiltersRoot || $('#inventoryReportSelectionTable', modalRoot) || $('#inventoryReportPreviewScreen', modalRoot));
  if (isInventoryReportModal) {
    const currentFilters = reportFiltersRoot ? readInventoryReportFilterDraft(modalRoot) : inventoryReportFilterDraft;
    inventoryReportFilterDraft = clearInventoryReportArticleSelection(currentFilters);
  }
  if ($('#inventoryReportPreviewScreen', modalRoot)) $('#inventoryReportPrintRoot').innerHTML = '';
  modalRoot.innerHTML = '';
  document.body.classList.remove('modal-root-open');
  modalCanClose = true;
  accessGateOpen = false;
}
function field(label, name, value = '', options = {}) {
  const { type = 'text', required = false, placeholder = '', help = '', full = false, min = '', step = '', list = '' } = options;
  const requiredAttr = required ? 'required' : '';
  const valueAttr = type === 'password' ? '' : `value="${escapeHtml(value)}"`;
  const extra = `${min !== '' ? `min="${escapeHtml(min)}"` : ''} ${step !== '' ? `step="${escapeHtml(step)}"` : ''} ${list ? `list="${escapeHtml(list)}"` : ''}`;
  return `<div class="form-field ${full ? 'full' : ''}"><label for="field-${escapeHtml(name)}">${escapeHtml(label)}${required ? ' *' : ''}</label><input id="field-${escapeHtml(name)}" name="${escapeHtml(name)}" type="${escapeHtml(type)}" ${valueAttr} ${requiredAttr} ${placeholder ? `placeholder="${escapeHtml(placeholder)}"` : ''} ${extra}>${help ? `<small>${escapeHtml(help)}</small>` : ''}</div>`;
}
function textareaField(label, name, value = '', options = {}) {
  const { placeholder = '', help = '', full = false, rows = 3 } = options;
  return `<div class="form-field ${full ? 'full' : ''}"><label for="field-${escapeHtml(name)}">${escapeHtml(label)}</label><textarea id="field-${escapeHtml(name)}" name="${escapeHtml(name)}" rows="${rows}" ${placeholder ? `placeholder="${escapeHtml(placeholder)}"` : ''}>${escapeHtml(value)}</textarea>${help ? `<small>${escapeHtml(help)}</small>` : ''}</div>`;
}
function selectField(label, name, optionsHtml, options = {}) {
  const { required = false, full = false, help = '', id = `field-${name}` } = options;
  return `<div class="form-field ${full ? 'full' : ''}"><label for="${escapeHtml(id)}">${escapeHtml(label)}${required ? ' *' : ''}</label><select id="${escapeHtml(id)}" name="${escapeHtml(name)}" ${required ? 'required' : ''}>${optionsHtml}</select>${help ? `<small>${escapeHtml(help)}</small>` : ''}</div>`;
}
function attributesToText(attributes) {
  if (!attributes || typeof attributes !== 'object') return '';
  return Object.entries(attributes).map(([key, value]) => `${key}: ${value}`).join('\n');
}
function parseAttributesText(text) {
  const out = {};
  String(text || '').split('\n').forEach(line => {
    const index = line.indexOf(':');
    if (index > 0) {
      const key = line.slice(0, index).trim();
      const value = line.slice(index + 1).trim();
      if (key) out[key] = value;
    }
  });
  return out;
}
function formObject(formData) {
  const data = {};
  for (const [key, value] of formData.entries()) {
    if (value instanceof File) continue;
    data[key] = value;
  }
  if (Object.prototype.hasOwnProperty.call(data, 'attributes')) data.attributes = parseAttributesText(data.attributes);
  return data;
}
function fileUrl(relativePath) { return '#'; }
async function uploadAttachment(toolId, kind, file, performedDate = '') {
  return window.ObraStore.uploadAttachment(toolId, kind, file, performedDate);
}
function selectToolFormTab(tab) {
  const group = tab?.closest('.tool-form-tabs');
  if (!group) return;
  const selected = tab.dataset.formTab;
  group.querySelectorAll('[data-form-tab]').forEach(item => {
    const isSelected = item.dataset.formTab === selected;
    item.classList.toggle('is-active', isSelected);
    item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    item.tabIndex = isSelected ? 0 : -1;
  });
  group.querySelectorAll('[data-form-panel]').forEach(panel => {
    panel.hidden = panel.dataset.formPanel !== selected;
  });
}
function validateReviewUpload(form) {
  const file = form.querySelector('[name="review_file"]')?.files?.[0];
  const dateInput = form.querySelector('[name="review_date"]');
  const date = dateInput?.value || '';
  if (file && !date) {
    const documentsTab = form.querySelector('[data-form-tab="documents"]');
    if (documentsTab) selectToolFormTab(documentsTab);
    dateInput?.focus();
    throw new Error('Indica la fecha en la que se realizó la revisión antes de guardar el PDF.');
  }
}
async function saveFormAttachments(toolId, form) {
  const errors = [];
  for (const kind of ['manual','technical_sheet','image1','image2','image3']) {
    const file = form.querySelector(`[name="${kind}_file"]`)?.files?.[0];
    const remove = form.querySelector(`[name="remove_${kind}"]`)?.checked;
    const label = kind === 'manual' ? 'Manual PDF' : kind === 'technical_sheet' ? 'Ficha técnica' : `Imagen ${kind.slice(-1)}`;
    if (file) {
      try { await uploadAttachment(toolId, kind, file); }
      catch (error) { errors.push(`${label}: ${error.message}`); }
    } else if (remove) {
      try { await postAction('remove_attachment', { tool_id:toolId, kind }); }
      catch (error) { errors.push(`${label}: ${error.message}`); }
    }
  }
  const reviewFile = form.querySelector('[name="review_file"]')?.files?.[0];
  if (reviewFile) {
    const reviewDate = form.querySelector('[name="review_date"]')?.value || '';
    try { await uploadAttachment(toolId, 'review', reviewFile, reviewDate); }
    catch (error) { errors.push(`Revisión: ${error.message}`); }
  }
  return errors;
}
function attachmentEditor(tool, kind) {
  const isManual = kind === 'manual';
  const isTechnicalSheet = kind === 'technical_sheet';
  const isPdf = isManual || isTechnicalSheet;
  const slot = isPdf ? 0 : Number(kind.slice(-1));
  const image = !isPdf ? (tool?.images || []).find(item => Number(item.slot) === slot) : null;
  const path = isManual ? tool?.manual_path : isTechnicalSheet ? tool?.technical_sheet_path : (image?.path || (slot===1 ? tool?.image_path : ''));
  const name = isManual ? tool?.manual_name : isTechnicalSheet ? tool?.technical_sheet_name : (image?.name || (slot===1 ? tool?.image_name : ''));
  const label = isManual ? 'Manual de uso en PDF' : isTechnicalSheet ? 'Ficha técnica PDF vigente' : `Imagen ${slot} de la máquina`;
  const previewName = name || (isManual ? 'Manual PDF' : isTechnicalSheet ? 'Ficha técnica PDF' : `Imagen ${slot}`);
  const previewType = isPdf ? 'pdf' : 'image';
  const previewData = `data-attachment-preview data-preview-type="${previewType}" data-preview-path="${escapeHtml(path)}" data-preview-name="${escapeHtml(previewName)}"`;
  const fieldName = `${kind}_file`;
  const removeName = `remove_${kind}`;
  const accept = isPdf ? '.pdf,application/pdf' : 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
  const help = isManual ? 'PDF de hasta 30 MB. Se guarda en Dropbox.' : isTechnicalSheet ? 'PDF de hasta 30 MB. Subir otro reemplaza el vigente cuando el libro se guarda correctamente.' : 'JPG, PNG o WEBP de hasta 12 MB. Se guarda en Dropbox.';
  const existing = path ? `<div class="attachment-current">${isPdf ? `<span class="attachment-file-icon">PDF</span>` : `<button class="attachment-thumb-button" type="button" ${previewData} aria-label="Vista previa de ${escapeHtml(label)}"><img class="attachment-thumb" data-dropbox-image="${escapeHtml(path)}" alt="${escapeHtml(label)} de ${escapeHtml(tool?.name || 'la herramienta')}"></button>`}<div class="attachment-current-info"><button class="attachment-preview-link" type="button" ${previewData}>${escapeHtml(previewName)}</button><small>Archivo guardado en Dropbox · pulsa para previsualizar</small></div><label class="attachment-remove"><input type="checkbox" name="${removeName}" value="1"> Quitar</label></div>` : '';
  return `<div class="form-field full"><label for="${fieldName}">${label}</label><input id="${fieldName}" name="${fieldName}" type="file" accept="${accept}"><small>${help}</small>${existing}</div>`;
}
function renderToolFormTabs(dataContent, documentationContent) {
  return `<div class="tool-form-tabs">
    <div class="detail-tabs tool-form-tabs-nav" role="tablist" aria-label="Secciones de la ficha">
      <button class="detail-tab is-active" id="toolFormTabData" type="button" role="tab" data-form-tab="data" aria-selected="true" aria-controls="toolFormPanelData" tabindex="0"><span class="detail-tab-label">Datos</span></button>
      <button class="detail-tab" id="toolFormTabDocuments" type="button" role="tab" data-form-tab="documents" aria-selected="false" aria-controls="toolFormPanelDocuments" tabindex="-1"><span class="detail-tab-label">Documentación e imágenes</span></button>
    </div>
    <section class="detail-tab-panel tool-form-tab-panel" id="toolFormPanelData" data-form-panel="data" role="tabpanel" aria-labelledby="toolFormTabData" tabindex="0">${dataContent}</section>
    <section class="detail-tab-panel tool-form-tab-panel" id="toolFormPanelDocuments" data-form-panel="documents" role="tabpanel" aria-labelledby="toolFormTabDocuments" tabindex="0" hidden>${documentationContent}</section>
  </div>`;
}
function attachmentTabNotice(isNew) {
  const message = isNew
    ? 'Puedes seleccionar los archivos antes de crear la ficha. Al guardarla, primero se crea el registro y después se suben los adjuntos a Dropbox vinculados a esta herramienta.'
    : 'Selecciona aquí los archivos que quieras añadir o reemplazar. Se guardarán en Dropbox al guardar la ficha; lo que no cambies se conserva.';
  return `<div class="form-field full"><div class="inline-info attachment-tab-info"><span class="info-badge">i</span><span>${message}</span></div></div>`;
}
function reviewUploader() {
  return `<section class="form-field full review-uploader" aria-labelledby="reviewUploaderHeading">
    <div class="review-uploader-summary"><span class="status-dot" aria-hidden="true"></span><span><strong id="reviewUploaderHeading">Añadir revisión periódica en PDF</strong><small>Registra una nueva revisión en el historial sin sustituir las anteriores.</small></span></div>
    <div class="review-uploader-fields">
      <div class="form-field full"><label for="review_file">Documento PDF</label><input id="review_file" name="review_file" type="file" accept=".pdf,application/pdf"><small>PDF de hasta 30 MB. La fecha es obligatoria si seleccionas un archivo.</small></div>
      <div class="review-date-field"><label for="review_date">Fecha en la que se realizó</label><input id="review_date" name="review_date" type="date"></div>
      <small>Cada revisión se añade al historial y no reemplaza las anteriores.</small>
    </div>
  </section>`;
}

function openAddIndividual() {
  if (!activeLocations().length) { toast('Añade primero una localización activa.', 'error'); showPage('locations'); return; }
  const locOptions = locationOptions('', false, 'Sin ubicación por ahora');
  const dataPanel = `<div class="form-grid">
    <div class="form-section-title">Datos principales</div>
    ${field('Código interno', 'code', '', { required:true, placeholder:'Ejemplo: TR-01', help:'Debe ser único para cada máquina o herramienta.' })}
    ${field('Nombre / tipo', 'name', '', { required:true, placeholder:'Ejemplo: Tronzadora' })}
    ${field('Categoría', 'category', '', { placeholder:'Ejemplo: Corte (opcional)' })}
    ${field('Marca', 'brand', '', { placeholder:'Marca' })}
    ${field('Modelo', 'model', '', { placeholder:'Modelo' })}
    ${field('Número de serie', 'serial', '', { placeholder:'Si tiene' })}
    ${field('Fecha de fabricación', 'manufacture_date', '', { placeholder:'AAAA-MM o AAAA-MM-DD' })}
    ${field('Fecha de compra', 'purchase_date', '', { placeholder:'AAAA-MM-DD' })}
    ${field('Fecha de caducidad', 'expiry_date', '', { type:'date', help:'Opcional; si vence, aparecerá un aviso al abrir la aplicación.' })}
    <div class="form-section-title">Ubicación inicial (opcional)</div>
    ${selectField('Localización', 'initial_location_id', locOptions, { help:'Si no la conoces ahora, podrás asignarla después.' })}
    ${field('Fecha de alta / ubicación', 'initial_date', todayISO(), { type:'date' })}
    ${field('Responsable', 'responsible', '', { placeholder:'Opcional' })}
    ${field('Devolución prevista', 'due_date', '', { type:'date' })}
    <div class="form-section-title">Características y notas</div>
    ${textareaField('Características específicas', 'attributes', '', { full:true, rows:3, placeholder:'Una por línea, por ejemplo:\nPicador: Sí\nHomologado para uso horizontal: Sí', help:'Añade aquí atributos que varían según el tipo de herramienta.' })}
    ${textareaField('Observaciones', 'notes', '', { full:true, rows:2, placeholder:'Detalles adicionales, estado u otra información…' })}
  </div>`;
  const documentationPanel = `<div class="form-grid">
    ${attachmentTabNotice(true)}
    ${attachmentEditor(null, 'manual')}
    ${attachmentEditor(null, 'technical_sheet')}
    ${attachmentEditor(null, 'image1')}
    ${attachmentEditor(null, 'image2')}
    ${attachmentEditor(null, 'image3')}
    ${reviewUploader()}
  </div>`;
  const body = renderToolFormTabs(dataPanel, documentationPanel);
  openModal({ title:'Nueva máquina o herramienta', description:'Crea una ficha individual. La ubicación inicial es opcional: también puedes registrarla después con un traslado.', body, wide:true, submitText:'Crear ficha', onSubmit:async (fd, form) => {
    validateReviewUpload(form);
    const created = await postAction('add_tool', { ...formObject(fd), tracking_type:'individual', initial_notes:'' });
    const errors = await saveFormAttachments(created.id, form);
    return errors.length ? { message:`La ficha se creó, pero no se pudieron guardar todos los adjuntos: ${errors.join(' · ')}`, type:'error' } : 'Herramienta añadida.';
  }});
}
function openAddQuantity() {
  if (!activeLocations().length) { toast('Añade primero una localización activa.', 'error'); showPage('locations'); return; }
  const locOptions = locationOptions('', false, 'Selecciona dónde está');
  const dataPanel = `<div class="inline-info tool-quantity-info"><span class="info-badge">i</span><span>Usa este formulario para material que no necesita un código por unidad, como las ranas. Las entradas, devoluciones y traslados se registran como cantidades.</span></div>
    <div class="form-grid">
      ${field('Nombre del material', 'name', '', { required:true, placeholder:'Ejemplo: Ranas' })}
      ${field('Tipo / categoría', 'category', '', { placeholder:'Ejemplo: Tensores' })}
      ${field('Unidad', 'unit', 'unidades', { required:true, placeholder:'unidades, cajas, metros…' })}
      ${field('Avisar si el total llega a', 'minimum_stock', '0', { type:'number', min:'0', step:'any', help:'0 desactiva el aviso de stock bajo.' })}
      <div class="form-section-title">Existencias iniciales (opcional)</div>
      ${field('Cantidad inicial', 'initial_quantity', '0', { type:'number', min:'0', step:'any' })}
      ${selectField('Localización inicial', 'initial_location_id', locOptions, { help:'Obligatoria si registras una cantidad mayor que cero.' })}
      ${field('Fecha de entrada', 'initial_date', todayISO(), { type:'date' })}
      ${textareaField('Observaciones', 'notes', '', { full:true, rows:2, placeholder:'Detalles del material' })}
    </div>`;
  const documentationPanel = `<div class="form-grid">
    ${attachmentTabNotice(true)}
    ${attachmentEditor(null, 'manual')}
    ${attachmentEditor(null, 'image1')}
    ${attachmentEditor(null, 'image2')}
    ${attachmentEditor(null, 'image3')}
  </div>`;
  const body = renderToolFormTabs(dataPanel, documentationPanel);
  openModal({ title:'Nuevo artículo por cantidad', description:'Una sola ficha por tipo de material; el stock se calcula con sus movimientos.', body, wide:true, submitText:'Crear artículo', onSubmit:async (fd, form) => {
    const created = await postAction('add_tool', { ...formObject(fd), tracking_type:'cantidad' });
    const errors = await saveFormAttachments(created.id, form);
    return errors.length ? { message:`El artículo se creó, pero no se pudieron guardar todos los adjuntos: ${errors.join(' · ')}`, type:'error' } : 'Artículo de stock añadido.';
  }});
}
function openEditTool(id) {
  const tool = getTool(id);
  if (!tool) return;
  let dataPanel;
  let documentationPanel;
  if (tool.tracking_type === 'individual') {
    dataPanel = `<div class="form-grid">
      ${field('Código interno', 'code', tool.code, { required:true })}
      ${field('Nombre / tipo', 'name', tool.name, { required:true })}
      ${field('Categoría', 'category', tool.category)}
      ${field('Marca', 'brand', tool.brand)}
      ${field('Modelo', 'model', tool.model)}
      ${field('Número de serie', 'serial', tool.serial)}
      ${field('Fecha de fabricación', 'manufacture_date', tool.manufacture_date, { placeholder:'AAAA-MM o AAAA-MM-DD' })}
      ${field('Fecha de compra', 'purchase_date', tool.purchase_date, { placeholder:'AAAA-MM-DD' })}
      ${field('Fecha de caducidad', 'expiry_date', tool.expiry_date, { type:'date', help:'Opcional; si vence, aparecerá un aviso al abrir la aplicación.' })}
      <div class="form-field full"><input type="hidden" name="expiry_ignored" value="0"><label class="check-line"><input type="checkbox" name="expiry_ignored" value="1" ${tool.expiry_ignored ? 'checked' : ''}> No volver a avisar de la caducidad de este artículo</label><small>La ficha seguirá activa; solo se silencia el aviso.</small></div>
      ${textareaField('Características específicas', 'attributes', attributesToText(tool.attributes), { full:true, rows:3, placeholder:'Picador: Sí' })}
      ${textareaField('Observaciones', 'notes', tool.notes, { full:true, rows:2 })}
    </div>`;
    documentationPanel = `<div class="form-grid">
      ${attachmentTabNotice(false)}
      ${attachmentEditor(tool, 'manual')}
      ${attachmentEditor(tool, 'technical_sheet')}
      ${attachmentEditor(tool, 'image1')}
      ${attachmentEditor(tool, 'image2')}
      ${attachmentEditor(tool, 'image3')}
      ${reviewUploader()}
    </div>`;
  } else {
    dataPanel = `<div class="form-grid">
      ${field('Nombre del material', 'name', tool.name, { required:true })}
      ${field('Tipo / categoría', 'category', tool.category)}
      ${field('Unidad', 'unit', tool.unit, { required:true })}
      ${field('Avisar si el total llega a', 'minimum_stock', String(tool.minimum_stock || 0), { type:'number', min:'0', step:'any', help:'0 desactiva el aviso.' })}
      ${textareaField('Observaciones', 'notes', tool.notes, { full:true, rows:3 })}
      <div class="form-field full"><div class="inline-info"><span class="info-badge">i</span><span>El stock no se corrige aquí: registra una entrada, salida o traslado para conservar el historial.</span></div></div>
    </div>`;
    documentationPanel = `<div class="form-grid">
      ${attachmentTabNotice(false)}
      ${attachmentEditor(tool, 'manual')}
      ${attachmentEditor(tool, 'image1')}
      ${attachmentEditor(tool, 'image2')}
      ${attachmentEditor(tool, 'image3')}
    </div>`;
  }
  const body = renderToolFormTabs(dataPanel, documentationPanel);
  openModal({ title:'Editar ficha', description:tool.code ? `${tool.code} · ${tool.name}` : `${tool.name} · control por cantidades`, body, wide:true, submitText:'Guardar cambios', onSubmit:async (fd, form) => {
    if (tool.tracking_type === 'individual') validateReviewUpload(form);
    await postAction('update_tool', { ...formObject(fd), id:tool.id });
    const errors = await saveFormAttachments(tool.id, form);
    return errors.length ? { message:`La ficha se guardó, pero no se pudieron guardar todos los adjuntos: ${errors.join(' · ')}`, type:'error' } : 'Ficha actualizada.';
  }});
}
function locationClientSelectionMarkup(client, fallbackName = '', fallbackTaxId = '') {
  const name = client?.name || fallbackName;
  const taxId = client?.tax_id || fallbackTaxId;
  if (!name && !taxId) return `<span class="client-picker-empty-selection">Sin cliente asociado.</span>`;
  const historical = !client;
  const status = client ? (!client.active ? ' · Inactivo' : '') : ' · Histórico, sin vínculo';
  return `<span class="client-picker-current-details"><strong>${escapeHtml(name || 'Cliente')}</strong><small>CIF/NIF · ${escapeHtml(taxId || 'No indicado')}${status}</small></span><button class="button button-quiet button-small" data-action="clear-location-client" type="button">${historical ? 'Quitar histórico' : 'Quitar'}</button>`;
}
function renderLocationClientRows(term = '', selectedId = '') {
  const q = normalize(term);
  const clients = (state.clients || []).filter(client => !q || normalize([client.name, client.tax_id, client.municipality, client.province, client.contact_person, client.phone, client.email, client.address].join(' ')).includes(q));
  if (!clients.length) return `<tr><td colspan="4"><div class="empty-state client-picker-no-results"><strong>${q ? 'Sin coincidencias' : 'Aún no hay clientes'}</strong><p>${q ? 'Modifica la búsqueda o borra el texto.' : 'Añade clientes desde la página Clientes.'}</p></div></td></tr>`;
  return clients.map(client => `<tr class="client-picker-row ${String(client.id) === String(selectedId) ? 'selected' : ''}" data-location-client-choice data-client-id="${client.id}" tabindex="0" role="button" aria-selected="${String(client.id) === String(selectedId)}" aria-label="Seleccionar ${escapeHtml(client.name)}${client.tax_id ? `, CIF o NIF ${escapeHtml(client.tax_id)}` : ''}">
    <td><div class="cell-primary">${escapeHtml(client.name)}</div><div class="cell-secondary">${escapeHtml(client.contact_person || '')}</div></td>
    <td>${escapeHtml(client.tax_id || '—')}</td><td>${escapeHtml([client.municipality, client.province].filter(Boolean).join(' · ') || '—')}</td>
    <td><span class="status-chip ${client.active ? 'active' : 'inactive'}">${client.active ? 'Activo' : 'Inactivo'}</span></td>
  </tr>`).join('');
}
function selectLocationClient(id = '') {
  const input = $('#locationClientId', $('#modalRoot'));
  if (!input) return;
  const client = id === '' ? null : (state.clients || []).find(row => String(row.id) === String(id));
  if (id !== '' && !client) return;
  input.value = client ? String(client.id) : '';
  const historyAction = $('#locationClientSnapshotAction', $('#modalRoot'));
  if (historyAction) historyAction.value = client ? '' : 'clear';
  const selected = $('#locationClientSelected', $('#modalRoot'));
  if (selected) selected.innerHTML = locationClientSelectionMarkup(client);
  $$('#locationClientRows [data-location-client-choice]', $('#modalRoot')).forEach(row => {
    const isSelected = client && String(row.dataset.clientId) === String(client.id);
    row.classList.toggle('selected', !!isSelected);
    row.setAttribute('aria-selected', isSelected ? 'true' : 'false');
  });
}
function openLocationModal(id = null) {
  const loc = id ? getLocation(id) : null;
  const kindOptions = ['almacen','taller','obra','otro'].map(kind => `<option value="${kind}" ${loc?.kind===kind?'selected':''}>${kindLabel(kind)}</option>`).join('');
  const currentClient = loc?.client_id ? (state.clients || []).find(client => String(client.id) === String(loc.client_id)) : null;
  const selectedClientId = currentClient ? String(currentClient.id) : '';
  const selectedMarkup = currentClient
    ? locationClientSelectionMarkup(currentClient)
    : locationClientSelectionMarkup(null, loc?.client_name || '', loc?.client_tax_id || '');
  const clientSnapshotAction = !currentClient && (loc?.client_name || loc?.client_tax_id) ? 'keep' : '';
  const body = `<div class="form-grid">
    ${field('Nombre', 'name', loc?.name || '', { required:true, placeholder:'Ejemplo: Obra Calle Mayor' })}
    ${selectField('Tipo', 'kind', kindOptions, { required:true })}
    <div class="form-field full location-map-field">
      <label for="locationMapsUrl">Enlace de Google Maps</label>
      <div class="location-map-input-row">
        <input id="locationMapsUrl" name="maps_url" type="url" maxlength="2048" value="${escapeHtml(loc?.maps_url || '')}" placeholder="https://maps.app.goo.gl/…" autocomplete="url">
        <button class="button button-secondary button-small location-map-copy" data-action="copy-location-map-link" type="button" title="Copiar el enlace al portapapeles" aria-label="Copiar enlace de Google Maps"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg><span>Copiar</span></button>
      </div>
      <small>Pega un enlace HTTPS compartido desde Google Maps. El acceso de la tabla se abre en una pestaña nueva; este botón copia el enlace para enviarlo.</small>
    </div>
    <div class="form-section-title">Cliente asociado (opcional)</div>
    <div class="client-picker form-field full">
      <input type="hidden" id="locationClientId" name="client_id" value="${escapeHtml(selectedClientId)}">
      <input type="hidden" id="locationClientSnapshotAction" name="client_snapshot_action" value="${clientSnapshotAction}">
      <div class="client-picker-selection" id="locationClientSelected" aria-live="polite">${selectedMarkup}</div>
      <label for="locationClientSearch">Buscar cliente</label>
      <input id="locationClientSearch" type="search" placeholder="Nombre, CIF/NIF, municipio o contacto…" autocomplete="off">
      <small>En ordenador, haz doble clic en una fila. En móvil o tablet, toca una vez. Si se elimina una ficha de cliente, sus obras conservan el nombre y CIF/NIF como datos históricos hasta que los quites o vincules otro cliente.</small>
      <div class="client-picker-table-wrap"><table class="client-picker-table"><thead><tr><th>Razón social / nombre</th><th>CIF/NIF</th><th>Municipio / provincia</th><th>Estado</th></tr></thead><tbody id="locationClientRows">${renderLocationClientRows('', selectedClientId)}</tbody></table></div>
    </div>
    ${textareaField('Observaciones', 'notes', loc?.notes || '', { full:true, rows:2, placeholder:'Opcional' })}
  </div>`;
  openModal({ title:loc ? 'Editar localización' : 'Nueva localización', description:'Almacenes, talleres y obras se guardan en una lista común. Puedes vincular un cliente y guardar un enlace opcional a Google Maps.', body, wide:true, submitText:loc ? 'Guardar cambios' : 'Crear localización', onSubmit:async fd => {
    const data = { ...formObject(fd), id:loc?.id };
    await postAction(loc ? 'update_location' : 'add_location', data);
    return loc ? 'Localización actualizada.' : 'Localización añadida.';
  }});
}
function renderLocationCurrentInventory(result) {
  const rows = [...(result.results || [])].sort((a, b) => normalize(a.name).localeCompare(normalize(b.name), 'es') || String(a.code || '').localeCompare(String(b.code || ''), 'es'));
  const individualCount = rows.filter(item => item.tracking_type === 'individual').length;
  const groupedByUnit = new Map();
  rows.filter(item => item.tracking_type === 'cantidad').forEach(item => {
    const unit = item.unit || 'unidades';
    groupedByUnit.set(unit, (groupedByUnit.get(unit) || 0) + Number(item.quantity || 0));
  });
  const groupedSummary = [...groupedByUnit].map(([unit, quantity]) => `${formatNumber(quantity)} ${unit}`).join(' · ') || '0 unidades';
  const summary = `<div class="location-current-overview"><span class="status-chip active">Situación actual</span><span>${rows.length} ${rows.length === 1 ? 'referencia' : 'referencias'}</span><span>${individualCount} ${individualCount === 1 ? 'máquina individual' : 'máquinas individuales'}</span><span>Stock agrupado: ${escapeHtml(groupedSummary)}</span></div>`;
  if (!rows.length) return `${summary}<div class="empty-state location-current-empty"><div class="empty-mark">⌕</div><strong>No consta material actualmente en esta localización</strong><p>La vista refleja el contenido actual; no muestra el historial de movimientos.</p></div>`;
  const htmlRows = rows.map(item => {
    const details = [item.category, [item.brand, item.model].filter(Boolean).join(' '), item.serial ? `Serie ${item.serial}` : ''].filter(Boolean).join(' · ');
    const individual = item.tracking_type === 'individual';
    return `<tr>
      <td><div class="mono">${escapeHtml(item.code || '—')}</div></td>
      <td><div class="cell-primary">${escapeHtml(item.name)}</div><div class="cell-secondary location-current-details">${escapeHtml(details || (individual ? 'Herramienta individual' : 'Artículo por cantidad'))}</div></td>
      <td>${individual ? 'Individual' : 'Por cantidad'}</td>
      <td><strong>${individual ? '1 ud.' : `${formatNumber(item.quantity)} ${escapeHtml(item.unit || 'unidades')}`}</strong></td>
      <td>${escapeHtml(item.responsible || '—')}</td><td>${item.due_date ? formatDate(item.due_date) : '—'}</td>
    </tr>`;
  }).join('');
  return `${summary}<div class="table-wrap location-current-table-wrap"><table class="location-current-table"><thead><tr><th>Código</th><th>Herramienta / material</th><th>Control</th><th>Cantidad actual</th><th>Responsable</th><th>Devolución prevista</th></tr></thead><tbody>${htmlRows}</tbody></table></div><p class="muted location-current-note">Consulta actualizada al abrir. No se muestra el historial de movimientos.</p>`;
}
function locationClientDescription(location) {
  if (!location.client_name && !location.client_tax_id) return '';
  const linkedClient = (state.clients || []).find(row => String(row.id) === String(location.client_id));
  const status = linkedClient ? (!linkedClient.active ? ' · Inactivo' : '') : ' · Histórico, sin vínculo';
  return `${location.client_name || 'Cliente'}${location.client_tax_id ? ` · CIF/NIF ${location.client_tax_id}` : ''}${status}`;
}
async function openLocationContents(id) {
  const location = getLocation(id);
  if (!location) return;
  const description = [kindLabel(location.kind), locationClientDescription(location)].filter(Boolean).join(' · ');
  openModal({
    title:location.name, description, kicker:'CONTENIDO ACTUAL', wide:true, fullScreen:true,
    body:`<div id="locationCurrentContents" class="location-current-root location-current-loading"><span class="spinner"></span><span>Cargando el contenido actual de Dropbox…</span></div>`,
  });
  const modal = $('#modalRoot .modal');
  if (!modal) return;
  modal.dataset.locationInventoryId = String(location.id);
  try {
    const result = await postAction('query_location', { location_id:location.id, date:todayISO() });
    const currentState = window.ObraStore.getState();
    if (currentState) {
      state = currentState;
      if (currentPage === 'locations') renderPage();
    }
    if (!$('#modalRoot .modal') || $('#modalRoot .modal').dataset.locationInventoryId !== String(location.id)) return;
    const liveLocation = getLocation(location.id) || location;
    $('#modalTitle').textContent = liveLocation.name;
    const liveDescription = [kindLabel(liveLocation.kind), locationClientDescription(liveLocation)].filter(Boolean).join(' · ');
    const descriptionNode = $('#modalDescription');
    if (descriptionNode) descriptionNode.textContent = liveDescription;
    const content = $('#locationCurrentContents');
    if (content) { content.classList.remove('location-current-loading'); content.innerHTML = renderLocationCurrentInventory(result); }
  } catch (error) {
    if ($('#modalRoot .modal')?.dataset.locationInventoryId !== String(location.id)) return;
    const content = $('#locationCurrentContents');
    if (content) { content.classList.remove('location-current-loading'); content.innerHTML = `<div class="modal-error">${escapeHtml(error.message || 'No se pudo consultar la localización.')}</div>`; }
  }
}
function openAssignmentModal(selectedId = '') {
  const choices = state.tools.filter(t => t.active && t.tracking_type === 'individual');
  const locs = activeLocations();
  if (!choices.length) { toast('No hay herramientas individuales activas para trasladar.', 'error'); return; }
  if (!locs.length) { toast('Añade primero una localización activa.', 'error'); showPage('locations'); return; }
  const toolOptions = `<option value="">Selecciona una herramienta</option>` + choices.map(tool => `<option value="${tool.id}" ${String(tool.id)===String(selectedId)?'selected':''}>${escapeHtml(tool.code)} · ${escapeHtml(tool.name)}${tool.current_location_name ? ` — ${escapeHtml(tool.current_location_name)}` : ''}</option>`).join('');
  const destOptions = `<option value="">Selecciona el destino</option>` + locs.map(loc => `<option value="${loc.id}">${escapeHtml(loc.name)} · ${escapeHtml(kindLabel(loc.kind))}</option>`).join('');
  const body = `<div class="form-grid">
      ${selectField('Herramienta / código interno', 'tool_id', toolOptions, { required:true, full:true, id:'assignmentTool' })}
      <div class="form-field full"><div class="inline-info" id="assignmentContext"><span class="info-badge">i</span><span>Elige una herramienta para ver su ubicación actual.</span></div></div>
      ${selectField('Nueva localización', 'to_location_id', destOptions, { required:true, full:true, id:'assignmentDestination' })}
      ${field('Fecha del movimiento', 'date', todayISO(), { type:'date', required:true })}
      ${field('Responsable', 'responsible', '', { placeholder:'Opcional' })}
      ${field('Devolución prevista', 'due_date', '', { type:'date', help:'Opcional; genera un aviso si vence.' })}
      ${textareaField('Observaciones', 'notes', '', { full:true, rows:2, placeholder:'Motivo, estado, incidencia…' })}
    </div>`;
  openModal({ title:'Asignar o trasladar herramienta', description:'La aplicación conserva la localización anterior y registra el nuevo destino con la fecha elegida.', body, submitText:'Registrar movimiento', wide:true, onSubmit:async fd => {
    const data = Object.fromEntries(fd.entries());
    const tool = getTool(data.tool_id);
    if (!tool) throw new Error('Selecciona una herramienta.');
    const target = getLocation(data.to_location_id);
    if (!target || !target.active) throw new Error('Selecciona una localización activa.');
    if (tool.current_location_id && String(tool.current_location_id) === String(target.id)) throw new Error('La herramienta ya consta en esa localización.');
    if (tool.current_location_id && !window.confirm(`La herramienta ${tool.code} figura actualmente en “${tool.current_location_name}”. ¿Confirmas que la trasladas a “${target.name}”?`)) return false;
    if (tool.latest_movement_date && data.date < tool.latest_movement_date && !window.confirm(`La fecha elegida (${formatDate(data.date)}) es anterior al último movimiento (${formatDate(tool.latest_movement_date)}). ¿Quieres registrar el movimiento con esa fecha?`)) return false;
    await postAction('move_tool', data);
    return 'Movimiento registrado y añadido al historial.';
  }});
  const toolSelect = $('#assignmentTool');
  const refreshContext = () => {
    const selected = getTool(toolSelect.value);
    const context = $('#assignmentContext');
    if (!context) return;
    if (!selected) {
      context.innerHTML = '<span class="info-badge">i</span><span>Elige una herramienta para ver su ubicación actual.</span>';
      return;
    }
    const place = selected.current_location_name || 'Sin ubicación asignada';
    const detail = selected.current_location_name ? `Actualmente figura en <strong>${escapeHtml(place)}</strong>.` : 'No tiene una localización actual registrada.';
    const className = selected.current_location_name ? 'inline-info warn' : 'inline-info';
    context.className = className;
    context.innerHTML = `<span class="info-badge">!</span><span>${detail} Al confirmar un destino distinto, se guardará el cambio en su historial.${selected.latest_movement_date ? ` Último movimiento: ${formatDate(selected.latest_movement_date)}.` : ''}</span>`;
  };
  toolSelect?.addEventListener('change', refreshContext);
  refreshContext();
}
function openQuantityMoveModal(selectedId = '') {
  const choices = state.tools.filter(t => t.active && t.tracking_type === 'cantidad');
  const locs = activeLocations();
  if (!choices.length) { toast('No hay artículos activos controlados por cantidades.', 'error'); return; }
  if (!locs.length) { toast('Añade primero una localización activa.', 'error'); showPage('locations'); return; }
  const itemOptions = choices.map(tool => `<option value="${tool.id}" ${String(tool.id)===String(selectedId)?'selected':''}>${escapeHtml(tool.name)} · ${formatNumber(tool.total_stock)} ${escapeHtml(tool.unit)}</option>`).join('');
  const locOpts = `<option value="">Selecciona localización</option>` + locs.map(loc => `<option value="${loc.id}">${escapeHtml(loc.name)}</option>`).join('');
  const modeOpts = `<option value="transfer">Traslado entre localizaciones</option><option value="entry">Entrada de stock</option><option value="out">Salida / consumo o pérdida</option>`;
  const body = `<div class="form-grid">
      ${selectField('Artículo', 'tool_id', itemOptions, { required:true, full:true, id:'quantityTool' })}
      <div class="form-field full"><div class="inline-info" id="quantityContext"><span class="info-badge">i</span><span></span></div></div>
      ${selectField('Tipo de movimiento', 'mode', modeOpts, { required:true, full:true, id:'quantityMode' })}
      <div class="form-field" id="quantityFromWrap"><label for="quantityFrom">Origen *</label><select id="quantityFrom" name="from_location_id">${locOpts}</select><small id="quantityAvailable" class="field-help"></small></div>
      <div class="form-field" id="quantityToWrap"><label for="quantityTo">Destino *</label><select id="quantityTo" name="to_location_id">${locOpts}</select></div>
      ${field('Cantidad', 'quantity', '1', { type:'number', min:'0.01', step:'any', required:true })}
      ${field('Fecha del movimiento', 'date', todayISO(), { type:'date', required:true })}
      ${textareaField('Observaciones', 'notes', '', { full:true, rows:2, placeholder:'Ejemplo: se devuelven 8 ranas; faltan 4' })}
    </div>`;
  openModal({ title:'Registrar movimiento de stock', description:'El stock se calcula por localización. No se asigna un código a cada unidad.', body, submitText:'Guardar movimiento', onSubmit:async fd => {
    const data = Object.fromEntries(fd.entries());
    const item = getTool(data.tool_id);
    if (!item) throw new Error('Selecciona un artículo.');
    if (data.mode !== 'entry' && !data.from_location_id) throw new Error('Selecciona el origen.');
    if (data.mode !== 'out' && !data.to_location_id) throw new Error('Selecciona el destino.');
    if (data.mode === 'transfer' && String(data.from_location_id) === String(data.to_location_id)) throw new Error('El origen y el destino deben ser distintos.');
    await postAction('move_quantity', data);
    return 'Movimiento de stock registrado.';
  }});
  const modeEl = $('#quantityMode');
  const toolEl = $('#quantityTool');
  const fromEl = $('#quantityFrom');
  const updateContext = () => {
    const item = getTool(toolEl.value);
    const mode = modeEl.value;
    $('#quantityFromWrap').classList.toggle('hidden', mode === 'entry');
    $('#quantityToWrap').classList.toggle('hidden', mode === 'out');
    const context = $('#quantityContext');
    const available = $('#quantityAvailable');
    if (!item) {
      context.innerHTML = '<span class="info-badge">i</span><span>Elige un artículo para ver las existencias.</span>';
      if (available) available.textContent = '';
      return;
    }
    const distribution = Object.entries(item.stock_by_location || {}).map(([id, qty]) => `${formatNumber(qty)} ${item.unit} en ${locationName(id)}`).join(' · ') || 'No hay existencias registradas.';
    context.innerHTML = `<span class="info-badge">i</span><span>Stock total: <strong>${formatNumber(item.total_stock)} ${escapeHtml(item.unit)}</strong>. ${escapeHtml(distribution)}</span>`;
    const balance = Number((item.stock_by_location || {})[String(fromEl.value)] || 0);
    if (available) available.textContent = mode === 'entry' ? '' : `Disponibles en este origen: ${formatNumber(balance)} ${item.unit}`;
  };
  modeEl?.addEventListener('change', updateContext);
  toolEl?.addEventListener('change', updateContext);
  fromEl?.addEventListener('change', updateContext);
  updateContext();
}
function openDeactivateTool(id) {
  const tool = getTool(id);
  if (!tool) return;
  const body = `<div class="inline-info warn" style="margin-bottom:13px"><span class="info-badge">!</span><span>La ficha y su historial se conservarán. Dejará de aparecer en las listas de herramientas activas y no se podrá asignar a una obra.</span></div>
    <div class="form-grid">${field('Fecha de baja', 'date', todayISO(), { type:'date', required:true })}${field('Motivo', 'reason', '', { required:true, placeholder:'Robo, irreparable, retirada…' })}</div>`;
  openModal({ title:`Dar de baja ${tool.code}`, description:tool.name, body, submitText:'Confirmar baja', onSubmit:async fd => {
    const data = Object.fromEntries(fd.entries()); data.tool_id = tool.id;
    await postAction('deactivate_tool', data);
    return `La herramienta ${tool.code} se ha dado de baja.`;
  }});
}
function openReactivateTool(id) {
  const tool = getTool(id);
  if (!tool) return;
  const body = `<div class="form-grid">
    ${field('Fecha de reactivación', 'date', todayISO(), { type:'date', required:true })}
    ${selectField('Localización actual (opcional)', 'to_location_id', locationOptions('', false, 'Dejar sin ubicación'), { help:'Puedes asignarla ahora o hacerlo más tarde.' })}
    ${textareaField('Observaciones', 'notes', '', { full:true, rows:2 })}
  </div>`;
  openModal({ title:`Reactivar ${tool.code}`, description:tool.name, body, submitText:'Reactivar ficha', onSubmit:async fd => {
    const data = Object.fromEntries(fd.entries()); data.tool_id = tool.id;
    await postAction('reactivate_tool', data);
    return `La herramienta ${tool.code} vuelve a estar activa.`;
  }});
}
async function deleteInactiveTool(id) {
  const tool = getTool(id);
  if (!tool) return;
  if (tool.active) { toast('Solo se pueden eliminar artículos inactivos.', 'error'); return; }
  const label = tool.code ? `${tool.code} · ${tool.name}` : tool.name;
  const warning = `¿Eliminar definitivamente «${label}»?\n\nSe borrarán la ficha, todo su historial de movimientos y las referencias a sus adjuntos. También se intentarán eliminar de Dropbox los archivos vinculados. Si un archivo sigue compartido por otra ficha, se conservará para no romper ese vínculo.\n\nLa eliminación no se puede deshacer desde ObraStock. ¿Continuar?`;
  if (!window.confirm(warning)) return;
  try {
    const result = await postAction('delete_tool', { tool_id:tool.id });
    await loadState();
    const cleanup = result?.file_cleanup || { deleted:[], missing:[], still_referenced:[], failed:[] };
    const failedCount = (cleanup.failed || []).length;
    const sharedCount = (cleanup.still_referenced || []).length;
    if (failedCount) {
      toast(`La ficha «${label}» se eliminó, pero no se pudieron borrar ${failedCount} archivo(s) físico(s) de Dropbox. Revisa esos archivos manualmente.`, 'error');
    } else if (sharedCount) {
      toast(`Ficha «${label}» eliminada con ${result.deleted_movements || 0} movimiento(s). Se conservaron ${sharedCount} archivo(s) que siguen vinculados a otra ficha.`);
    } else {
      const fileCount = (cleanup.deleted || []).length;
      toast(`Ficha «${label}» eliminada con ${result.deleted_movements || 0} movimiento(s)${fileCount ? ` y ${fileCount} archivo(s) de Dropbox` : ''}.`);
    }
  } catch (error) {
    if (error.code === 'DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced) await loadState({ silent:true });
    toast(error.message || 'No se pudo eliminar la ficha.', 'error');
  }
}
async function resetDatabaseAction() {
  const checkbox = $('#resetDatabaseAck');
  const button = $('#resetDatabaseBtn');
  if (!checkbox?.checked) { toast('Marca la casilla de confirmación antes de reiniciar la base.', 'error'); return; }
  if (!window.ObraStore.getAuth()?.access_token || !workbookLoaded) { toast('Conecta Dropbox y carga el libro antes de reiniciar la base.', 'error'); return; }
  const attachmentsPath = window.ObraStore.getPrefs().attachmentsPath;
  const warning = `Vas a vaciar el libro XLSX y borrar todos los archivos dentro de «${attachmentsPath}», también los no vinculados en Adjuntos y los de sus subcarpetas. Se mantendrán las hojas y sus encabezados, la conexión, las preferencias locales y las copias de seguridad existentes. No se puede deshacer desde ObraStock.\n\n¿Confirmas el reinicio completo?`;
  if (!window.confirm(warning)) return;
  if (button) { button.disabled = true; button.textContent = 'Reiniciando…'; button.setAttribute('aria-disabled', 'true'); }
  try {
    const result = await postAction('reset_database');
    await loadState({ useCurrent:true });
    const cleanup = result?.file_cleanup || { deleted:[], missing:[], failed:[], scan_errors:[], remaining:[], complete:false };
    if (!cleanup.complete) {
      const failedCount = (cleanup.failed || []).length + (cleanup.scan_errors || []).length;
      const retryCheck = $('#resetDatabaseAck');
      const retryButton = $('#resetDatabaseBtn');
      if (retryCheck && retryButton) {
        retryCheck.checked = true;
        retryButton.disabled = false;
        retryButton.setAttribute('aria-disabled', 'false');
      }
      toast(`La base ya se vació, pero la limpieza de Adjuntos quedó incompleta (${failedCount || (cleanup.remaining || []).length} problema(s)). Vuelve a intentarlo con la casilla marcada o revisa Dropbox.`, 'error');
      return;
    }
    toast(`Base reiniciada. Se eliminaron ${cleanup.deleted.length} archivo(s) de Adjuntos; se conservaron la configuración y las copias de seguridad existentes.`);
  } catch (error) {
    const current = window.ObraStore.getState();
    if (current) {
      state = current;
      workbookLoaded = true;
      loadError = '';
      const navCount = $('#navInventoryCount');
      if (navCount) navCount.textContent = String(current.tools.filter(tool => tool.active).length);
      renderPage();
      updateConnectionStatus();
    }
    const retryCheck = $('#resetDatabaseAck');
    const retryButton = $('#resetDatabaseBtn');
    if (retryCheck && retryButton) {
      retryCheck.checked = true;
      retryButton.disabled = !window.ObraStore.getAuth()?.access_token || !workbookLoaded;
      retryButton.textContent = 'Reiniciar base';
      retryButton.setAttribute('aria-disabled', retryButton.disabled ? 'true' : 'false');
    }
    toast(error.message || 'No se pudo reiniciar la base.', 'error');
  }
}
function getReviewContext(reviewId) {
  const targetId = String(reviewId);
  for (const tool of state.tools || []) {
    const review = (tool.reviews || []).find(item => String(item.id) === targetId);
    if (review) return { tool, review };
  }
  return null;
}
function openEditReview(reviewId) {
  const context = getReviewContext(reviewId);
  if (!context) { toast('La revisión ya no está disponible. Sincroniza y vuelve a abrir la ficha.', 'error'); return; }
  const { tool, review } = context;
  const currentName = review.name || `Revision_${review.date || 'sin_fecha'}.pdf`;
  const currentPdf = review.path
    ? `<button class="attachment-link review-edit-current-pdf" type="button" data-attachment-preview data-preview-type="pdf" data-preview-path="${escapeHtml(review.path)}" data-preview-name="${escapeHtml(currentName)}"><span class="attachment-file-icon">PDF</span><span><strong>PDF asociado actualmente</strong><small>${escapeHtml(currentName)}</small></span><span class="attachment-open">Previsualizar ↗</span></button>`
    : `<div class="attachment-empty">Esta revisión no tiene un PDF vinculado.</div>`;
  const body = `<div class="review-edit-content">
    <div class="inline-info"><span class="info-badge">i</span><span>Corrige la fecha o elige otro PDF si el archivo asociado también era incorrecto. Si no seleccionas un PDF nuevo, se conservará el actual.</span></div>
    <div class="review-edit-current-document">${currentPdf}</div>
    <div class="form-grid">
      ${field('Fecha en la que se realizó', 'performed_date', review.date || '', { type:'date', required:true, full:true })}
      <div class="form-field full"><label for="reviewReplacementFile">Reemplazar PDF (opcional)</label><input id="reviewReplacementFile" name="review_replacement_file" type="file" accept=".pdf,application/pdf"><small>PDF de hasta 30 MB. El archivo anterior solo se retirará después de guardar correctamente el libro y comprobar que no está vinculado a otra fila.</small></div>
    </div>
  </div>`;
  openModal({ title:'Editar revisión', description:`${tool.name} · ${currentName}`, body, submitText:'Guardar revisión', kicker:'HISTORIAL DE REVISIONES', onSubmit:async (fd, form) => {
    const date = String(fd.get('performed_date') || '');
    if (!date) throw new Error('Indica la fecha en la que se realizó la revisión.');
    const replacement = form.querySelector('[name="review_replacement_file"]')?.files?.[0] || null;
    const result = await window.ObraStore.updateReview(review.id, date, replacement);
    if (result.file_cleanup?.failed?.length) return { message:'La revisión se actualizó, pero no se pudo confirmar la limpieza del PDF anterior en Dropbox. Revisa la carpeta Adjuntos.', type:'error' };
    if (result.file_cleanup?.still_referenced?.length) return { message:'Revisión actualizada. El PDF anterior se conservó porque sigue vinculado a otro registro.', type:'success' };
    return 'Revisión actualizada.';
  }});
}
async function deleteReviewAction(reviewId) {
  const context = getReviewContext(reviewId);
  if (!context) { toast('La revisión ya no está disponible. Sincroniza y vuelve a abrir la ficha.', 'error'); return; }
  const { tool, review } = context;
  const reviewName = review.name || `Revision_${review.date || 'sin_fecha'}.pdf`;
  const confirmed = window.confirm(`¿Eliminar la revisión del ${formatDate(review.date)} de «${tool.name}» (${reviewName})? Se quitará del historial. Tras guardar el libro, el PDF se borrará de Dropbox solo si ya no está vinculado a otro registro. Esta acción no se puede deshacer.`);
  if (!confirmed) return;
  try {
    const result = await postAction('delete_review', { attachment_id:review.id });
    await loadState({ useCurrent:true });
    openDetail(tool.id);
    const cleanup = result.file_cleanup;
    if (cleanup?.failed?.length) toast('La revisión se quitó del historial, pero no se pudo confirmar la limpieza del PDF en Dropbox. Revisa la carpeta Adjuntos.', 'error');
    else if (cleanup?.still_referenced?.length) toast('Revisión eliminada del historial. El PDF se conservó porque sigue vinculado a otro registro.');
    else if (result.removed_path) toast('Revisión eliminada; su PDF se retiró de Dropbox si ya no estaba en uso.');
    else toast('Revisión eliminada del historial.');
  } catch (error) {
    if (error.code === 'DROPBOX_WORKBOOK_REVISION_CONFLICT' && error.synced) {
      await loadState({ useCurrent:true });
      openDetail(tool.id);
    }
    throw error;
  }
}
function openDetail(id) {
  const tool = getTool(id);
  if (!tool) return;
  const history = state.movements.filter(m => String(m.tool_id) === String(tool.id)).sort((a,b) => b.date.localeCompare(a.date) || b.id-a.id);
  const reviews = tool.reviews || [];
  const currentText = tool.tracking_type === 'individual' ? (tool.current_location_name || 'Sin ubicación') : `${formatNumber(tool.total_stock)} ${tool.unit} en total`;
  const attrs = Object.entries(tool.attributes || {});
  const attributesHtml = attrs.length ? attrs.map(([key,val]) => `<div class="detail-field"><span>${escapeHtml(key)}</span><strong>${escapeHtml(val || '—')}</strong></div>`).join('') : '';
  const stockHtml = tool.tracking_type === 'cantidad' ? Object.entries(tool.stock_by_location || {}).map(([id,qty]) => `<div class="detail-field"><span>${escapeHtml(locationName(id))}</span><strong>${formatNumber(qty)} ${escapeHtml(tool.unit)}</strong></div>`).join('') : '';
  const imageCards = (tool.images || []).filter(image => image.path).map(image => {
    const imageName = image.name || `Imagen ${image.slot}`;
    return `<button class="detail-image-link" type="button" data-attachment-preview data-preview-type="image" data-preview-path="${escapeHtml(image.path)}" data-preview-name="${escapeHtml(imageName)}" aria-label="Previsualizar ${escapeHtml(imageName)}"><img class="detail-image" data-dropbox-image="${escapeHtml(image.path)}" alt="Imagen ${image.slot} de ${escapeHtml(tool.name)}"><span>${escapeHtml(imageName)}</span></button>`;
  }).join('');
  const technicalSheetCard = tool.technical_sheet_path
    ? `<button class="attachment-link" type="button" data-attachment-preview data-preview-type="pdf" data-preview-path="${escapeHtml(tool.technical_sheet_path)}" data-preview-name="${escapeHtml(tool.technical_sheet_name || 'Ficha_tecnica.pdf')}"><span class="attachment-file-icon">PDF</span><span><strong>Ficha técnica vigente</strong><small>${escapeHtml(tool.technical_sheet_name || 'Previsualizar ficha técnica')}</small></span><span class="attachment-open">Vista previa ↗</span></button>`
    : `<div class="attachment-empty">Sin ficha técnica PDF</div>`;
  const manualCard = tool.manual_path
    ? `<button class="attachment-link" type="button" data-attachment-preview data-preview-type="pdf" data-preview-path="${escapeHtml(tool.manual_path)}" data-preview-name="${escapeHtml(tool.manual_name || 'Manual.pdf')}"><span class="attachment-file-icon">PDF</span><span><strong>Manual de uso</strong><small>${escapeHtml(tool.manual_name || 'Previsualizar documento PDF')}</small></span><span class="attachment-open">Vista previa ↗</span></button>`
    : `<div class="attachment-empty">Sin manual PDF añadido</div>`;
  const attachmentsHtml = `<div class="detail-section-heading">Manual, ficha técnica y fotografías</div><div class="detail-attachments">${manualCard}${technicalSheetCard}${imageCards || '<div class="attachment-empty">Sin imágenes añadidas</div>'}</div>`;
  const reviewRows = reviews.map(review => {
    const previewName = review.name || ('Revision_' + (review.date || 'sin_fecha') + '.pdf');
    const previewButton = review.path
      ? `<button class="button button-secondary button-small detail-history-preview-button" type="button" data-attachment-preview data-preview-type="pdf" data-preview-path="${escapeHtml(review.path)}" data-preview-name="${escapeHtml(previewName)}" aria-label="Previsualizar revisión del ${formatDate(review.date)}">Previsualizar</button>`
      : `<span class="muted">Sin PDF</span>`;
    return `<tr><td class="detail-history-date">${formatDate(review.date)}</td><td class="detail-history-file-cell" title="${escapeHtml(previewName)}">${escapeHtml(previewName)}</td><td class="detail-history-action-cell">${previewButton}</td><td class="detail-history-action-cell"><div class="detail-history-actions"><button class="button button-secondary button-small detail-history-action-button" type="button" data-action="edit-review" data-id="${review.id}" aria-label="Editar revisión del ${formatDate(review.date)}">Editar</button><button class="button button-danger button-small detail-history-action-button" type="button" data-action="delete-review" data-id="${review.id}" aria-label="Eliminar revisión del ${formatDate(review.date)}">Eliminar</button></div></td></tr>`;
  }).join('');
  const canManageStockReversals = tool.tracking_type === 'cantidad';
  const eligibleReversalCount = history.filter(m => m.can_reverse).length;
  const reversalStatusText = eligibleReversalCount
    ? `${eligibleReversalCount} ${eligibleReversalCount === 1 ? 'salida pendiente' : 'salidas pendientes'} de reversión`
    : 'No hay salidas de stock pendientes de reversión.';
  const reversalToolbar = canManageStockReversals
    ? `<div class="detail-reversal-toolbar"><label class="detail-reversal-mode" for="stockReversalModeToggle"><input id="stockReversalModeToggle" type="checkbox"> Seleccionar salidas para revertir</label><span class="detail-reversal-selection-status" id="stockReversalSelectionStatus">${reversalStatusText}</span></div>`
    : '';
  const reversalSelectionHeader = canManageStockReversals
    ? '<th class="detail-reversal-selection-cell hidden" scope="col">Revertir</th>'
    : '';
  const locationRows = history.map(m => {
    const quantity = m.tracking_type === 'cantidad' ? `${formatNumber(m.quantity)} ${escapeHtml(m.unit)}` : '—';
    const reversalSelectionCell = canManageStockReversals
      ? `<td class="detail-reversal-selection-cell hidden">${m.can_reverse ? `<input class="stock-reversal-row-checkbox" type="checkbox" data-stock-reversal-id="${m.id}" aria-label="Seleccionar salida del ${formatDate(m.date)}, ${formatNumber(m.quantity)} ${escapeHtml(m.unit)}, para revertir">` : ''}</td>`
      : '';
    const origin = movementLocationHtml(m, 'from');
    const destination = movementLocationHtml(m, 'to', m.movement_type === 'baja' ? 'Baja' : '—');
    return `<tr>${reversalSelectionCell}<td class="detail-history-date">${formatDate(m.date)}</td><td>${movementTypeHtml(m)}</td><td>${origin}</td><td>${destination}</td><td>${quantity}</td><td>${escapeHtml(m.responsible || '—')}</td><td>${formatDate(m.due_date)}</td><td class="detail-history-notes">${escapeHtml(m.notes || '—')}</td></tr>`;
  }).join('');
  const reviewCount = reviews.length;
  const locationCount = history.length;
  let controls = '';
  if (tool.active) {
    controls = tool.tracking_type === 'individual'
      ? `<button class="button button-secondary button-small" data-action="edit-tool" data-id="${tool.id}" type="button">Editar ficha</button><button class="button button-secondary button-small" data-action="assign-tool" data-id="${tool.id}" type="button">Trasladar</button><button class="button button-danger button-small" data-action="deactivate-tool" data-id="${tool.id}" type="button">Dar de baja</button>`
      : `<button class="button button-secondary button-small" data-action="edit-tool" data-id="${tool.id}" type="button">Editar ficha</button><button class="button button-secondary button-small" data-action="quantity-move" data-id="${tool.id}" type="button">Mover stock</button>`;
  } else {
    if (tool.tracking_type === 'individual') controls += `<button class="button button-secondary button-small" data-action="reactivate-tool" data-id="${tool.id}" type="button">Reactivar</button>`;
    controls += `<button class="button button-danger button-small" data-action="delete-tool" data-id="${tool.id}" type="button">Eliminar definitivamente</button>`;
  }
  const reversalButton = canManageStockReversals
    ? `<button class="button button-primary button-small detail-reversal-button" id="reverseStockExitsButton" data-action="reverse-stock-exits" data-id="${tool.id}" type="button" hidden disabled>Revertir</button>`
    : '';
  const detailFooterActions = `<div class="detail-modal-footer"><div class="detail-tool-actions">${controls}</div>${reversalButton}</div>`;
  const dataPanel = `<section class="detail-tab-panel" id="toolDetailPanelData" data-detail-panel="data" role="tabpanel" aria-labelledby="toolDetailTabData" tabindex="0">
    <div class="detail-grid">
      ${tool.tracking_type==='individual' ? `<div class="detail-field"><span>Ubicación actual</span><strong>${escapeHtml(currentText)}</strong></div><div class="detail-field"><span>Responsable</span><strong>${escapeHtml(tool.responsible || '—')}</strong></div><div class="detail-field"><span>Devolución prevista</span><strong>${formatDate(tool.due_date)}</strong></div><div class="detail-field"><span>Fecha de caducidad</span><strong>${formatDate(tool.expiry_date)}${tool.expiry_ignored ? ' · aviso silenciado' : ''}</strong></div>` : `<div class="detail-field"><span>Existencias totales</span><strong>${formatNumber(tool.total_stock)} ${escapeHtml(tool.unit)}</strong></div><div class="detail-field"><span>Stock mínimo</span><strong>${formatNumber(tool.minimum_stock)} ${escapeHtml(tool.unit)}</strong></div><div class="detail-field"><span>Tipo de control</span><strong>Por cantidades</strong></div>`}
      <div class="detail-field"><span>Tipo</span><strong>${escapeHtml(tool.category || tool.name)}</strong></div>
      ${tool.brand ? `<div class="detail-field"><span>Marca</span><strong>${escapeHtml(tool.brand)}</strong></div>` : ''}
      ${tool.model ? `<div class="detail-field"><span>Modelo</span><strong>${escapeHtml(tool.model)}</strong></div>` : ''}
      ${tool.serial ? `<div class="detail-field"><span>Número de serie</span><strong>${escapeHtml(tool.serial)}</strong></div>` : ''}
      ${tool.manufacture_date ? `<div class="detail-field"><span>Fabricación</span><strong>${escapeHtml(tool.manufacture_date)}</strong></div>` : ''}
      ${tool.purchase_date ? `<div class="detail-field"><span>Compra</span><strong>${escapeHtml(tool.purchase_date)}</strong></div>` : ''}
      ${attributesHtml}${stockHtml}
      ${!tool.active ? `<div class="detail-field"><span>Fecha de baja</span><strong>${formatDate(tool.deactivated_at)}</strong></div><div class="detail-field"><span>Motivo</span><strong>${escapeHtml(tool.deactivation_reason || '—')}</strong></div>` : ''}
      ${tool.notes ? `<div class="detail-field" style="grid-column:1/-1"><span>Observaciones</span><strong>${escapeHtml(tool.notes)}</strong></div>` : ''}
      ${tool.source_file ? `<div class="detail-field" style="grid-column:1/-1"><span>Origen de los datos</span><strong>${escapeHtml(tool.source_file)}</strong></div>` : ''}
    </div>
    ${attachmentsHtml}
  </section>`;
  const reviewsPanel = `<section class="detail-tab-panel" id="toolDetailPanelReviews" data-detail-panel="reviews" role="tabpanel" aria-labelledby="toolDetailTabReviews" tabindex="0" hidden>
    <div class="detail-tab-panel-heading"><div><h3>Historial de revisiones</h3><p>PDF escaneados con su fecha de realización.</p></div><span class="detail-tab-record-count">${reviewCount} ${reviewCount === 1 ? 'revisión' : 'revisiones'}</span></div>
    ${reviewCount ? `<div class="detail-history-table-wrap" role="region" aria-label="Tabla del historial de revisiones" tabindex="0"><table class="detail-history-table detail-review-table"><thead><tr><th scope="col">Fecha</th><th scope="col">Documento PDF</th><th scope="col">Vista previa</th><th scope="col">Acciones</th></tr></thead><tbody>${reviewRows}</tbody></table></div>` : `<div class="attachment-empty">Sin revisiones registradas</div>`}
  </section>`;
  const locationsPanel = `<section class="detail-tab-panel" id="toolDetailPanelLocations" data-detail-panel="locations" role="tabpanel" aria-labelledby="toolDetailTabLocations" tabindex="0" hidden>
    <div class="detail-tab-panel-heading"><div><h3>Historial de localizaciones y movimientos</h3><p>Ordenado desde el registro más reciente.</p></div><span class="detail-tab-record-count">${locationCount} ${locationCount === 1 ? 'registro' : 'registros'}</span></div>
    ${reversalToolbar}
    ${locationCount ? `<div class="detail-history-table-wrap" role="region" aria-label="Tabla del historial de localizaciones y movimientos" tabindex="0"><table class="detail-history-table detail-location-table" id="toolDetailMovementTable"><thead><tr>${reversalSelectionHeader}<th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col">Origen</th><th scope="col">Destino</th><th scope="col">Cantidad</th><th scope="col">Responsable</th><th scope="col">Devolución prevista</th><th scope="col">Observaciones</th></tr></thead><tbody>${locationRows}</tbody></table></div>` : `<div class="attachment-empty">No hay movimientos de esta ficha.</div>`}
  </section>`;
  const tabs = `<div class="detail-tabs" role="tablist" aria-label="Secciones de la ficha de herramienta">
    <button class="detail-tab is-active" id="toolDetailTabData" type="button" role="tab" aria-selected="true" aria-controls="toolDetailPanelData" tabindex="0" data-detail-tab="data">Datos</button>
    <button class="detail-tab" id="toolDetailTabReviews" type="button" role="tab" aria-selected="false" aria-controls="toolDetailPanelReviews" tabindex="-1" data-detail-tab="reviews">Revisiones <span class="detail-tab-count">${reviewCount}</span></button>
    <button class="detail-tab" id="toolDetailTabLocations" type="button" role="tab" aria-selected="false" aria-controls="toolDetailPanelLocations" tabindex="-1" data-detail-tab="locations"><span class="detail-tab-label">Localizaciones y movimientos</span><span class="detail-tab-count">${locationCount}</span></button>
  </div>`;
  const body = `<div class="detail-top"><div><h3 class="detail-title">${escapeHtml(tool.name)}</h3><p class="detail-subtitle">${escapeHtml(tool.code || 'Sin código individual')}${tool.category ? ` · ${escapeHtml(tool.category)}` : ''}</p></div><div>${tool.active ? '<span class="status-chip active">Activa</span>' : '<span class="status-chip inactive">Inactiva</span>'}</div></div>
    ${tabs}${dataPanel}${reviewsPanel}${locationsPanel}`;
  openModal({ title:'Ficha de herramienta', description:tool.tracking_type==='individual' ? `Código ${tool.code}` : 'Control de existencias por localización', body, wide:true, kicker:'FICHA E HISTORIAL', footerActions:detailFooterActions });
}

function updateStockReversalSelectionUI(root = $('#modalRoot')) {
  const mode = $('#stockReversalModeToggle', root);
  if (!mode) return;
  const active = mode.checked;
  const checkboxes = $$('.stock-reversal-row-checkbox', root);
  const available = checkboxes.length;
  if (!active) checkboxes.forEach(input => { input.checked = false; });
  root.querySelectorAll('.detail-reversal-selection-cell').forEach(cell => cell.classList.toggle('hidden', !active));
  checkboxes.forEach(input => input.closest('tr')?.classList.toggle('is-reversal-selected', input.checked));
  const selected = checkboxes.filter(input => input.checked).length;
  const button = $('#reverseStockExitsButton', root);
  if (button) button.disabled = !active || selected === 0;
  const status = $('#stockReversalSelectionStatus', root);
  if (!status) return;
  if (!available) status.textContent = 'No hay salidas de stock pendientes de reversión.';
  else if (active && selected) status.textContent = `${selected} ${selected === 1 ? 'salida seleccionada' : 'salidas seleccionadas'} para revertir`;
  else if (active) status.textContent = `0 seleccionadas · ${available} ${available === 1 ? 'salida disponible' : 'salidas disponibles'}`;
  else status.textContent = `${available} ${available === 1 ? 'salida pendiente' : 'salidas pendientes'} de reversión`;
}
async function reverseStockExitsAction(toolId) {
  const tool = getTool(toolId);
  const root = $('#modalRoot');
  if (!tool || tool.tracking_type !== 'cantidad') return;
  const selectedBoxes = $$('.stock-reversal-row-checkbox:checked', root);
  const movementIds = selectedBoxes.map(input => Number(input.dataset.stockReversalId));
  if (!movementIds.length) { toast('Activa el modo de selección y marca al menos una salida de stock.', 'error'); return; }
  const selectedRows = state.movements.filter(m => movementIds.includes(Number(m.id)) && Number(m.tool_id) === Number(tool.id) && m.can_reverse);
  if (selectedRows.length !== movementIds.length) { toast('La selección ha cambiado. Sincroniza y vuelve a marcar las salidas.', 'error'); return; }
  const totalQuantity = selectedRows.reduce((sum, movement) => sum + Number(movement.quantity || 0), 0);
  const confirmationAction = movementIds.length === 1 ? 'Se añadirá una fila nueva' : `Se añadirán ${movementIds.length} filas nuevas`;
  const warning = `${confirmationAction} con el movimiento «Revertido», por un total de ${formatNumber(totalQuantity)} ${tool.unit}. Cada cantidad volverá a la localización de origen de su salida. Las salidas originales se conservarán intactas. ¿Continuar?`;
  if (!window.confirm(warning)) return;
  const button = $('#reverseStockExitsButton', root);
  if (button) { button.disabled = true; button.textContent = 'Revirtiendo…'; }
  try {
    const result = await postAction('reverse_stock_outs', { movement_ids:movementIds, date:todayISO() });
    await loadState({ useCurrent:true });
    openDetail(tool.id);
    $('#toolDetailTabLocations')?.click();
    const reversedCount = Number(result?.reversed_count || movementIds.length);
    toast(`Se añadió ${reversedCount === 1 ? 'un movimiento' : `${reversedCount} movimientos`} «Revertido». ${reversedCount === 1 ? 'La salida original se conservó.' : 'Las salidas originales se conservaron.'}`);
  } catch (error) {
    await loadState({ useCurrent:true, silent:true });
    if (getTool(tool.id)) {
      openDetail(tool.id);
      $('#toolDetailTabLocations')?.click();
    }
    toast(error.message || 'No se pudieron revertir las salidas de stock.', 'error');
  } finally {
    const currentButton = $('#reverseStockExitsButton', $('#modalRoot'));
    if (currentButton) { currentButton.textContent = 'Revertir'; updateStockReversalSelectionUI(); }
  }
}
function openDetailForLocation(id) { openLocationModal(id); }
function locationAction(id, active) {
  const location = getLocation(id);
  if (!location) return;
  const message = active
    ? `¿Reactivar “${location.name}”? Volverá a estar disponible en los formularios de destino.`
    : `¿Desactivar “${location.name}”? Solo se podrá hacer si no tiene herramientas ni existencias asignadas.`;
  if (!window.confirm(message)) return;
  postAction('set_location_active', { id:location.id, active }).then(async () => {
    await loadState(); toast(active ? 'Localización reactivada.' : 'Localización desactivada.');
  }).catch(error => toast(error.message, 'error'));
}
async function deleteLocationAction(id) {
  const location = getLocation(id);
  if (!location) return;
  if (location.active) { toast('Desactiva la localización antes de eliminarla.', 'error'); return; }
  const warning = `¿Eliminar definitivamente “${location.name}”?\n\nSe eliminarán la localización y todos los movimientos cuyo origen o destino sea esta localización. Esto puede cambiar la ubicación o el stock calculado de algunas fichas.\n\nLa eliminación no se puede deshacer desde ObraStock. ¿Continuar?`;
  if (!window.confirm(warning)) return;
  try {
    const result = await postAction('delete_location', { id:location.id });
    await loadState();
    const deletedMovements = Number(result?.deleted_movements || 0);
    toast(deletedMovements
      ? `Localización eliminada; también se eliminaron ${deletedMovements} movimientos vinculados.`
      : 'Localización eliminada.');
  } catch (error) { toast(error.message, 'error'); }
}

function renderToolQueryResults(term) {
  const root = $('#toolQueryResult');
  if (!root) return;
  const q = normalize(term);
  if (!q) { root.innerHTML = ''; return; }
  const exact = state.tools.filter(tool => normalize(tool.code) === q);
  const matches = exact.length ? exact : state.tools.filter(tool => normalize([tool.code,tool.name,tool.category,tool.brand,tool.model,tool.serial].join(' ')).includes(q));
  if (!matches.length) { root.innerHTML = `<div class="empty-alerts">No se encontró ninguna herramienta con “${escapeHtml(term)}”.</div>`; return; }
  root.innerHTML = matches.slice(0,12).map(tool => `<div class="result-card"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div><h3>${escapeHtml(tool.name)} ${tool.code ? `<span class="mono">· ${escapeHtml(tool.code)}</span>` : ''}</h3><p>${escapeHtml(toolSubtitle(tool))}</p><p>${tool.tracking_type==='individual' ? `Ubicación actual: ${escapeHtml(tool.current_location_name || 'Sin ubicación')}` : `Stock: ${formatNumber(tool.total_stock)} ${escapeHtml(tool.unit)}`}${tool.active?'':' · Ficha inactiva'}</p></div><button class="button button-quiet button-small" data-action="show-tool" data-id="${tool.id}" type="button">Ver ficha</button></div></div>`).join('');
}
function renderLocationQueryResult(result) {
  const root = $('#locationQueryResult');
  if (!root) return;
  const rows = result.results || [];
  const htmlRows = rows.map(item => `<tr><td><div class="cell-primary">${escapeHtml(item.name)}</div><div class="cell-secondary">${escapeHtml(item.code || item.category || 'Por cantidad')}</div></td><td>${item.tracking_type==='cantidad'?'Por cantidad':'Individual'}</td><td>${formatNumber(item.quantity)} ${escapeHtml(item.unit)}</td><td>${escapeHtml(item.responsible || '—')}</td><td>${item.due_date ? formatDate(item.due_date) : '—'}</td></tr>`).join('');
  root.innerHTML = `<div class="result-card"><h3>${escapeHtml(result.location)} · ${formatDate(result.date)}</h3><p>${rows.length} registros encontrados en esa fecha.</p></div>${rows.length ? `<div class="result-table"><table><thead><tr><th>Herramienta / material</th><th>Control</th><th>Cantidad</th><th>Responsable</th><th>Devolución</th></tr></thead><tbody>${htmlRows}</tbody></table></div>` : '<div class="empty-alerts">No constan herramientas ni existencias en esa localización para la fecha indicada.</div>'}`;
}

function showExpiryAlert() {
  const expired = state.tools.filter(tool => tool.active && tool.tracking_type === 'individual' && tool.expiry_date && tool.expiry_date <= todayISO() && !tool.expiry_ignored);
  if (!expired.length) return;
  const rows = expired.map(tool => `<div class="expiry-row">
    <div class="expiry-row-main"><div class="expiry-row-title">${escapeHtml(tool.name)} <span class="mono">${escapeHtml(tool.code || '')}</span></div>
      <div class="expiry-row-meta">Caducó el ${formatDate(tool.expiry_date)} · ${escapeHtml(tool.current_location_name || 'Sin ubicación')}</div>
      ${tool.responsible ? `<div class="expiry-row-meta">Responsable: ${escapeHtml(tool.responsible)}</div>` : ''}
    </div>
    <label class="expiry-ignore"><input type="checkbox" name="ignore_expiry" value="${tool.id}"><span>No tener más en cuenta este artículo</span></label>
  </div>`).join('');
  const body = `<div class="inline-info warn" style="margin-bottom:12px"><span class="info-badge">!</span><span>Hay artículos cuya fecha de caducidad ha vencido. Este aviso volverá a aparecer al abrir la aplicación hasta que marques los artículos que ya no quieras supervisar y guardes la selección. Esto no da de baja la ficha.</span></div>
    <div class="expiry-list">${rows}</div>`;
  openModal({
    title:'Artículos con caducidad vencida',
    description:`${expired.length} ${expired.length === 1 ? 'artículo necesita' : 'artículos necesitan'} revisión.`,
    body, wide:true, kicker:'AVISO AL INICIAR', submitText:'Guardar selección', cancelText:'Cerrar por ahora',
    onSubmit:async fd => {
      const ids = fd.getAll('ignore_expiry');
      if (!ids.length) throw new Error('Marca la casilla de al menos un artículo o pulsa “Cerrar por ahora”.');
      for (const id of ids) await postAction('ignore_expiry', { tool_id:id });
      return `Se dejó de avisar por ${ids.length} ${ids.length === 1 ? 'artículo' : 'artículos'}. La ficha y su fecha se conservan.`;
    }
  });
}

function setOperationProgress(active, operation = '') {
  const indicator = $('#operationProgress');
  if (!indicator) return;
  const labels = {
    backup:'Creando una copia de seguridad en Dropbox…',
    attachment:'Guardando el adjunto en Dropbox…',
    save:'Guardando cambios en Dropbox…',
    reset:'Reiniciando la base y limpiando adjuntos en Dropbox…',
    create_workbook:'Creando el libro en Dropbox…',
  };
  const label = labels[operation] || 'Guardando en Dropbox…';
  indicator.hidden = !active;
  indicator.setAttribute('aria-busy', active ? 'true' : 'false');
  const labelElement = $('#operationProgressLabel');
  const bar = $('#operationProgressBar');
  if (labelElement) labelElement.textContent = label;
  if (bar) bar.setAttribute('aria-label', label.replace(/…$/, ''));
}
window.addEventListener('obrastock:operation-progress', event => setOperationProgress(!!event.detail?.active, event.detail?.operation || ''));
function openBackup() {
  postAction('backup').then(result => toast(`Copia guardada en ${result.folder}/${result.name}`)).catch(error => toast(error.message, 'error'));
}
async function copyTextToClipboard(text) {
  try {
    if (window.isSecureContext && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch (_) {}
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('No se pudo copiar automáticamente. Selecciona el enlace y cópialo manualmente.');
}
function selectInventoryReportTools(tools, filters = {}) {
  const query = normalize(filters.query || '');
  const locationId = String(filters.locationId || '');
  const tracking = filters.tracking || 'all';
  const status = filters.status || 'active';
  const selectedIds = new Set((Array.isArray(filters.selectedToolIds) ? filters.selectedToolIds : []).map(String));
  return (tools || []).filter(tool => {
    const matchesText = !query || normalize([tool.code,tool.name,tool.category,tool.brand,tool.model,tool.serial].join(' ')).includes(query);
    const matchesLocation = !locationId || (tool.tracking_type === 'individual'
      ? String(tool.current_location_id ?? '') === locationId
      : Number((tool.stock_by_location || {})[locationId] || 0) > 0);
    const matchesTracking = tracking === 'all' || tool.tracking_type === tracking;
    const matchesStatus = status === 'all' || (status === 'active' ? !!tool.active : !tool.active);
    const matchesSelection = !selectedIds.size || selectedIds.has(String(tool.id));
    return matchesText && matchesLocation && matchesTracking && matchesStatus && matchesSelection;
  });
}
function inventoryReportStockRows(tool, locationId = '', locations = []) {
  const locationById = new Map((locations || []).map(location => [String(location.id), location]));
  const entries = Object.entries(tool.stock_by_location || {})
    .filter(([id, quantity]) => Number(quantity) > 0 && (!locationId || String(id) === String(locationId)))
    .map(([id, quantity]) => ({
      locationId:String(id), locationName:locationById.get(String(id))?.name || 'Localización archivada', quantity:Number(quantity),
    }))
    .sort((a, b) => String(a.locationName).localeCompare(String(b.locationName), 'es'));
  return entries.length ? entries : [{ locationId:'', locationName:'Sin existencias', quantity:0 }];
}
function buildInventoryReportModel(tools, filters, locations) {
  const selected = selectInventoryReportTools(tools, filters).sort((a, b) => normalize(a.name).localeCompare(normalize(b.name), 'es') || String(a.code || '').localeCompare(String(b.code || ''), 'es'));
  const individualTools = selected.filter(tool => tool.tracking_type === 'individual');
  const quantityItems = selected.filter(tool => tool.tracking_type === 'cantidad').map(tool => {
    const rows = inventoryReportStockRows(tool, filters.locationId, locations);
    const total = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    return { tool, rows, total };
  });
  const totalsByUnit = new Map();
  quantityItems.forEach(item => {
    if (item.total <= 0) return;
    const unit = item.tool.unit || 'unidades';
    totalsByUnit.set(unit, (totalsByUnit.get(unit) || 0) + item.total);
  });
  return { tools:selected, individualTools, quantityItems, totalsByUnit:[...totalsByUnit] };
}
function inventoryReportStatus(tool) {
  if (!tool.active) return `Inactiva${tool.deactivated_at ? ` · ${formatDate(tool.deactivated_at)}` : ''}`;
  if (tool.expired) return 'Caducada';
  if (tool.low_stock) return 'Stock bajo';
  return 'Activa';
}
function renderInventoryReportDocument(filters, model) {
  filters = normalizeInventoryReportFilters(filters);
  const compact = filters.mode === 'compact';
  const reportModeLabel = compact ? 'Compacto' : 'Formal y completo';
  const orientation = filters.orientation;
  const orientationLabel = orientation === 'portrait' ? 'Vertical (A4)' : 'Horizontal (A4)';
  const issued = new Intl.DateTimeFormat('es-ES', { dateStyle:'long', timeStyle:'short' }).format(new Date());
  const location = filters.locationId ? state.locations.find(item => String(item.id) === String(filters.locationId))?.name || 'Localización archivada' : 'Todas las localizaciones';
  const trackingLabel = filters.tracking === 'individual' ? 'Herramientas individuales' : filters.tracking === 'cantidad' ? 'Materiales por cantidad' : 'Todos los controles';
  const statusLabel = filters.status === 'inactive' ? 'Inactivos' : filters.status === 'all' ? 'Todos los estados' : 'Activos';
  const selectedToolIds = Array.isArray(filters.selectedToolIds) ? filters.selectedToolIds : [];
  const articleSelectionLabel = selectedToolIds.length ? `${formatNumber(selectedToolIds.length)} artículos seleccionados` : 'Todos los artículos';
  const filterList = [
    `<li><strong>Artículos:</strong> ${escapeHtml(articleSelectionLabel)}</li>`,
    `<li><strong>Localización:</strong> ${escapeHtml(location)}</li>`,
    `<li><strong>Control:</strong> ${escapeHtml(trackingLabel)}</li>`,
    `<li><strong>Estado:</strong> ${escapeHtml(statusLabel)}</li>`,
    `<li><strong>Formato:</strong> ${escapeHtml(reportModeLabel)}</li>`,
    `<li><strong>Orientación:</strong> ${escapeHtml(orientationLabel)}</li>`,
  ].join('');
  const stockTotals = model.totalsByUnit.length
    ? model.totalsByUnit.map(([unit, quantity]) => `${formatNumber(quantity)} ${escapeHtml(unit)}`).join(' · ')
    : 'Sin existencias registradas';
  const individualRows = model.individualTools.length ? model.individualTools.map(tool => {
    const details = [tool.brand, tool.model].filter(Boolean).join(' · ');
    return `<tr>
      <td class="report-code">${escapeHtml(tool.code || '—')}</td>
      <td><strong>${escapeHtml(tool.name || 'Sin nombre')}</strong><small>${escapeHtml(tool.category || 'Sin categoría')}</small></td>
      <td>${details ? escapeHtml(details) : '—'}${tool.serial ? `<small>Serie · ${escapeHtml(tool.serial)}</small>` : ''}</td>
      <td>${escapeHtml(tool.current_location_name || 'Sin ubicación')}</td>
      <td>${escapeHtml(inventoryReportStatus(tool))}</td>
      <td>${escapeHtml(tool.responsible || '—')}</td>
      <td>${tool.due_date ? escapeHtml(formatDate(tool.due_date)) : '—'}</td>
      <td>${tool.expiry_date ? escapeHtml(formatDate(tool.expiry_date)) : '—'}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="8" class="report-empty-row">No hay herramientas individuales que coincidan con estos filtros.</td></tr>`;
  const individualCompactRows = model.individualTools.length ? model.individualTools.map(tool => `<tr>
    <td class="report-code">${escapeHtml(tool.code || '—')}</td>
    <td><strong>${escapeHtml(tool.name || 'Sin nombre')}</strong></td>
    <td>${escapeHtml(tool.current_location_name || 'Sin ubicación')}</td>
    <td>${escapeHtml(inventoryReportStatus(tool))}</td>
  </tr>`).join('') : `<tr><td colspan="4" class="report-empty-row">No hay herramientas individuales que coincidan con estos filtros.</td></tr>`;
  const individualCompactSection = `<section class="inventory-report-section"><h2>Herramientas individuales · resumen</h2><table class="inventory-report-table inventory-report-individual-compact-table"><thead><tr><th>Código</th><th>Herramienta</th><th>Localización</th><th>Estado</th></tr></thead><tbody>${individualCompactRows}</tbody></table></section>`;
  const individualDetailedSection = `<section class="inventory-report-section"><h2>Herramientas individuales</h2><table class="inventory-report-table"><thead><tr><th>Código</th><th>Herramienta / categoría</th><th>Marca, modelo y serie</th><th>Localización</th><th>Estado</th><th>Responsable</th><th>Devolución</th><th>Caducidad</th></tr></thead><tbody>${individualRows}</tbody></table></section>`;
  const individualSection = compact ? individualCompactSection : individualDetailedSection;
  const quantityGroups = model.quantityItems.length ? model.quantityItems.map(item => {
    const span = item.rows.length;
    const unit = item.tool.unit || 'unidades';
    return `<tbody class="report-stock-group">${item.rows.map((row, index) => `<tr>
      ${index === 0 ? `<td rowspan="${span}" class="report-stock-material"><strong>${escapeHtml(item.tool.name || 'Sin nombre')}</strong><small>${escapeHtml(item.tool.category || 'Sin categoría')}</small></td><td rowspan="${span}">${escapeHtml(unit)}</td>` : ''}
      <td>${escapeHtml(row.locationName)}</td><td class="report-number">${formatNumber(row.quantity)}</td>
      ${index === 0 ? `<td rowspan="${span}" class="report-stock-total"><strong>${formatNumber(item.total)} ${escapeHtml(unit)}</strong></td><td rowspan="${span}">${escapeHtml(inventoryReportStatus(item.tool))}</td>` : ''}
    </tr>`).join('')}</tbody>`;
  }).join('') : `<tbody><tr><td colspan="6" class="report-empty-row">No hay materiales por cantidad que coincidan con estos filtros.</td></tr></tbody>`;
  return `<article class="inventory-report-document ${compact ? 'report-compact' : 'report-formal'} report-page-${orientation}">
    <header class="inventory-report-header">
      <div class="inventory-report-brand"><span class="inventory-report-mark" aria-hidden="true">O</span><div><strong>OBRASTOCK</strong><small>Control de herramientas</small></div></div>
      <div class="inventory-report-heading"><p>${compact ? 'RESUMEN COMPACTO' : 'INFORME DE GESTIÓN'}</p><h1>Inventario actual</h1><span>Generado el ${escapeHtml(issued)}</span></div>
    </header>
    <section class="inventory-report-filter-summary"><h2>Criterios del informe</h2><ul>${filterList}</ul></section>
    <section class="inventory-report-summary" aria-label="Resumen">
      <div><span>Registros incluidos</span><strong>${formatNumber(model.tools.length)}</strong></div>
      <div><span>Herramientas individuales</span><strong>${formatNumber(model.individualTools.length)}</strong></div>
      <div><span>Materiales por cantidad</span><strong>${formatNumber(model.quantityItems.length)}</strong></div>
      <div><span>Existencias totales por unidad</span><strong>${stockTotals}</strong></div>
    </section>
    <p class="inventory-report-note">${compact ? 'Resumen compacto: lista las herramientas individuales con código, nombre, localización y estado; omite marca, modelo, serie, responsable y fechas. Conserva los materiales por cantidad desglosados por localización con sus totales.' : 'Este informe refleja el estado actual al generarlo. En materiales por cantidad, el desglose y el total respetan la localización seleccionada.'}</p>
    ${individualSection}
    <section class="inventory-report-section"><h2>Materiales por cantidad</h2><table class="inventory-report-table inventory-report-quantity-table"><thead><tr><th>Material / categoría</th><th>Unidad</th><th>Localización</th><th>Stock en lugar</th><th>Total del material</th><th>Estado</th></tr></thead>${quantityGroups}</table></section>
    <footer class="inventory-report-signatures"><div><span>Preparado por</span><i></i></div><div><span>Revisado / recibido</span><i></i></div></footer>
    <div class="inventory-report-footnote">ObraStock · Informe de situación actual del inventario</div>
  </article>`;
}
let inventoryReportFilterDraft = { query:'', locationId:'', tracking:'all', status:'active', mode:'compact', orientation:'portrait', selectedToolIds:[] };
function normalizeInventoryReportFilters(filters = {}) {
  const tracking = ['all','individual','cantidad'].includes(filters.tracking) ? filters.tracking : 'all';
  const status = ['active','inactive','all'].includes(filters.status) ? filters.status : 'active';
  const mode = ['formal','compact'].includes(filters.mode) ? filters.mode : 'compact';
  const orientation = ['portrait','landscape'].includes(filters.orientation) ? filters.orientation : 'portrait';
  const selectedToolIds = Array.isArray(filters.selectedToolIds)
    ? [...new Set(filters.selectedToolIds.map(id => String(id ?? '')).filter(id => id !== ''))]
    : [];
  return { query:String(filters.query ?? ''), locationId:String(filters.locationId ?? ''), tracking, status, mode, orientation, selectedToolIds };
}
function clearInventoryReportArticleSelection(filters) {
  return normalizeInventoryReportFilters({ ...(filters || {}), selectedToolIds:[] });
}
function readInventoryReportFilterDraft(root = $('#modalRoot')) {
  let selectedToolIds = [];
  try { selectedToolIds = JSON.parse($('#inventoryReportSelectedToolIds', root)?.value || '[]'); } catch (_) {}
  return normalizeInventoryReportFilters({
    query:'',
    locationId:$('#inventoryReportLocation', root)?.value || '',
    tracking:$('#inventoryReportTracking', root)?.value || 'all',
    status:$('#inventoryReportStatus', root)?.value || 'active',
    mode:$('input[name="inventoryReportMode"]:checked', root)?.value || 'compact',
    orientation:$('input[name="inventoryReportOrientation"]:checked', root)?.value || 'portrait',
    selectedToolIds,
  });
}
function rememberInventoryReportFilterDraft() {
  const filters = $('#inventoryReportFilters', $('#modalRoot'));
  if (filters) inventoryReportFilterDraft = readInventoryReportFilterDraft($('#modalRoot'));
}
function renderInventoryReportSelectionDropdown(selectedToolIds = []) {
  const ids = (Array.isArray(selectedToolIds) ? selectedToolIds : []).map(String);
  const selectedSet = new Set(ids);
  const toolsById = new Map((state.tools || []).map(tool => [String(tool.id), tool]));
  const selectedTools = ids.map(id => toolsById.get(id)).filter(Boolean);
  const missingCount = ids.length - selectedTools.length;
  const summary = ids.length ? `${formatNumber(ids.length)} ${ids.length === 1 ? 'artículo seleccionado' : 'artículos seleccionados'}` : 'Todos los artículos';
  const list = ids.length
    ? `<ul>${selectedTools.map(tool => `<li>${escapeHtml(`${tool.code ? `${tool.code} · ` : ''}${tool.name || 'Sin nombre'}`)}</li>`).join('')}${missingCount ? `<li>${formatNumber(missingCount)} artículo(s) ya no disponible(s)</li>` : ''}</ul>`
    : '<p>Sin selección: se incluirán todos los artículos que cumplan los demás filtros.</p>';
  return `<details class="inventory-report-selection-dropdown"><summary>${escapeHtml(summary)}</summary><div class="inventory-report-selection-dropdown-menu">${list}</div></details>`;
}
function openInventoryReportModal(filters = inventoryReportFilterDraft) {
  inventoryReportFilterDraft = normalizeInventoryReportFilters(filters);
  const selected = inventoryReportFilterDraft;
  const locations = sortLocationsForDisplay(state.locations || []);
  const locationOptionsMarkup = locations.map(location => `<option value="${escapeHtml(location.id)}" ${String(location.id) === selected.locationId ? 'selected' : ''}>${escapeHtml(location.name)}${location.active ? '' : ' · Inactiva'}</option>`).join('');
  const selectionDropdownMarkup = renderInventoryReportSelectionDropdown(selected.selectedToolIds);
  const selectedToolIdsValue = escapeHtml(JSON.stringify(selected.selectedToolIds));
  const body = `<div class="inventory-report-setup">
    <div class="callout inventory-report-callout"><strong>Informe imprimible</strong><span>Deja la selección de artículos vacía para incluir todos los que cumplan los filtros, o pulsa «Elegir artículos» para marcarlos en una tabla. Elige también el formato y la orientación; después podrás revisar e imprimir la vista previa. El informe no modifica el libro.</span></div>
    <div id="inventoryReportFilters" class="form-grid inventory-report-filters">
      <div class="form-field full"><label>Buscar por código, nombre, categoría, marca, modelo o serie</label><div class="inventory-report-selection-row">${selectionDropdownMarkup}<button class="button button-secondary" data-action="select-inventory-report-items" type="button">Elegir artículos</button></div><input id="inventoryReportSelectedToolIds" type="hidden" value="${selectedToolIdsValue}"><small class="inventory-report-selection-help">El campo no admite escritura. Déjalo sin selección para incluir todos los artículos que cumplan los demás filtros.</small></div>
      <div class="form-field"><label for="inventoryReportLocation">Localización</label><select id="inventoryReportLocation"><option value="" ${selected.locationId ? '' : 'selected'}>Todas las localizaciones</option>${locationOptionsMarkup}</select></div>
      <div class="form-field"><label for="inventoryReportTracking">Tipo de control</label><select id="inventoryReportTracking"><option value="all" ${selected.tracking === 'all' ? 'selected' : ''}>Todos los controles</option><option value="individual" ${selected.tracking === 'individual' ? 'selected' : ''}>Herramientas individuales</option><option value="cantidad" ${selected.tracking === 'cantidad' ? 'selected' : ''}>Materiales por cantidad</option></select></div>
      <div class="form-field"><label for="inventoryReportStatus">Estado</label><select id="inventoryReportStatus"><option value="active" ${selected.status === 'active' ? 'selected' : ''}>Activos</option><option value="inactive" ${selected.status === 'inactive' ? 'selected' : ''}>Inactivos</option><option value="all" ${selected.status === 'all' ? 'selected' : ''}>Todos los estados</option></select></div>
      <div class="form-field full"><fieldset class="inventory-report-format-fieldset"><legend>Formato del informe</legend><div class="inventory-report-format-options">
        <label class="inventory-report-format-option"><input type="radio" name="inventoryReportMode" value="formal" ${selected.mode === 'formal' ? 'checked' : ''}><span><strong>Formal y completo</strong><small>Incluye el detalle de las herramientas individuales y los materiales desglosados por localización.</small></span></label>
        <label class="inventory-report-format-option"><input type="radio" name="inventoryReportMode" value="compact" ${selected.mode === 'compact' ? 'checked' : ''}><span><strong>Compacto</strong><small>Lista código, nombre, localización y estado de cada herramienta; omite detalles ampliados y conserva materiales por localización con sus totales.</small></span></label>
      </div></fieldset></div>
      <div class="form-field full"><fieldset class="inventory-report-format-fieldset"><legend>Orientación de las páginas</legend><div class="inventory-report-format-options">
        <label class="inventory-report-format-option"><input type="radio" name="inventoryReportOrientation" value="portrait" ${selected.orientation === 'portrait' ? 'checked' : ''}><span><strong>Vertical</strong><small>A4 en formato vertical; puede ocupar más páginas.</small></span></label>
        <label class="inventory-report-format-option"><input type="radio" name="inventoryReportOrientation" value="landscape" ${selected.orientation === 'landscape' ? 'checked' : ''}><span><strong>Horizontal</strong><small>A4 apaisado; ofrece más anchura para las tablas.</small></span></label>
      </div></fieldset></div>
    </div>
  </div>`;
  const footerActions = `<button class="button button-primary" data-action="build-inventory-report" type="button">Generar vista previa</button>`;
  $('#inventoryReportPrintRoot').innerHTML = '';
  openModal({ title:'Generar informe de inventario', description:'Selecciona los criterios. Después podrás revisar el informe en una pantalla modal independiente antes de imprimirlo.', body, wide:true, footerActions });
}
function inventoryReportSelectionLocationLabel(tool, locationId = '') {
  if (tool.tracking_type === 'individual') return tool.current_location_name || 'Sin ubicación';
  return inventoryReportStockRows(tool, locationId, state.locations || [])
    .map(row => `${formatNumber(row.quantity)} ${tool.unit || 'unidades'} · ${row.locationName}`)
    .join(' / ');
}
function renderInventoryReportSelectionRows(tools, filters, selectedToolIds = []) {
  if (!tools.length) return '<tr><td colspan="6" class="report-empty-row">No hay artículos que cumplan estos filtros.</td></tr>';
  const selectedIds = new Set((Array.isArray(selectedToolIds) ? selectedToolIds : []).map(String));
  return tools.map(tool => `<tr>
    <td class="report-selection-check"><input type="checkbox" data-report-tool-id="${escapeHtml(tool.id)}" ${selectedIds.has(String(tool.id)) ? 'checked' : ''} aria-label="Incluir ${escapeHtml(tool.name || 'artículo sin nombre')}"></td>
    <td class="report-code">${escapeHtml(tool.code || '—')}</td>
    <td><strong>${escapeHtml(tool.name || 'Sin nombre')}</strong><small>${escapeHtml(tool.category || (tool.tracking_type === 'cantidad' ? 'Material por cantidad' : 'Sin categoría'))}</small></td>
    <td>${tool.tracking_type === 'individual' ? 'Herramienta individual' : 'Material por cantidad'}</td>
    <td>${escapeHtml(inventoryReportSelectionLocationLabel(tool, filters.locationId))}</td>
    <td>${escapeHtml(inventoryReportStatus(tool))}</td>
  </tr>`).join('');
}
function openInventoryReportSelectionModal() {
  const modalRoot = $('#modalRoot');
  if (!$('#inventoryReportFilters', modalRoot)) return;
  inventoryReportFilterDraft = readInventoryReportFilterDraft(modalRoot);
  const filters = inventoryReportFilterDraft;
  const matchingTools = selectInventoryReportTools(state.tools || [], { ...filters, selectedToolIds:[] })
    .sort((a, b) => normalize(a.name).localeCompare(normalize(b.name), 'es') || String(a.code || '').localeCompare(String(b.code || ''), 'es'));
  const rows = renderInventoryReportSelectionRows(matchingTools, filters, filters.selectedToolIds);
  const body = `<div class="inventory-report-selection-layout">
    <div class="callout inventory-report-selection-callout"><strong>Selecciona artículos</strong><span>La tabla ya respeta Localización, Tipo de control y Estado. Marca los artículos que quieres incluir. Si no marcas ninguno, se incluirán todos los artículos que cumplan esos filtros.</span></div>
    <div class="inventory-report-selection-count">${formatNumber(matchingTools.length)} ${matchingTools.length === 1 ? 'artículo coincide' : 'artículos coinciden'} con los filtros</div>
    <div class="inventory-report-selection-table-wrap"><table id="inventoryReportSelectionTable" class="inventory-report-selection-table"><thead><tr><th>Incluir</th><th>Código</th><th>Artículo</th><th>Tipo</th><th>Localización / stock</th><th>Estado</th></tr></thead><tbody>${rows}</tbody></table></div>
  </div>`;
  const footerActions = `<button class="button button-secondary" data-action="back-inventory-report-selection" type="button">Volver a filtros</button><button class="button button-primary" data-action="apply-inventory-report-selection" type="button">Aplicar selección</button>`;
  openModal({ title:'Seleccionar artículos del informe', description:'Marca con las casillas los artículos que quieres incluir. La lista se limita a los filtros que elegiste.', body, wide:true, fullScreen:true, kicker:'SELECCIÓN DEL INFORME', closeable:false, footerActions });
  $('#modalRoot .modal')?.classList.add('inventory-report-selection-modal');
}
function applyInventoryReportSelection() {
  const root = $('#inventoryReportSelectionTable');
  if (!root) return;
  const selectedToolIds = [...root.querySelectorAll('[data-report-tool-id]:checked')].map(input => input.dataset.reportToolId || '');
  inventoryReportFilterDraft = normalizeInventoryReportFilters({ ...inventoryReportFilterDraft, selectedToolIds });
  openInventoryReportModal(inventoryReportFilterDraft);
}
function setInventoryReportPageOrientation(orientation = 'portrait') {
  const pageOrientation = orientation === 'landscape' ? 'landscape' : 'portrait';
  let pageStyle = document.getElementById('inventoryReportPageStyle');
  if (!pageStyle) {
    pageStyle = document.createElement('style');
    pageStyle.id = 'inventoryReportPageStyle';
    document.head.appendChild(pageStyle);
  }
  pageStyle.textContent = `@page{size:A4 ${pageOrientation};margin:13mm 12mm 17mm;@bottom-right{content:"Página " counter(page);color:#000;font-size:8pt}}`;
}
function openInventoryReportPreviewModal(markup, recordCount, mode = 'compact', orientation = 'portrait') {
  const pageOrientation = orientation === 'landscape' ? 'landscape' : 'portrait';
  const orientationLabel = pageOrientation === 'portrait' ? 'A4 vertical' : 'A4 horizontal';
  setInventoryReportPageOrientation(pageOrientation);
  $('#inventoryReportPrintRoot').innerHTML = markup;
  const body = `<div id="inventoryReportPreviewScreen" class="inventory-report-final-preview preview-${pageOrientation}"><div class="inventory-report-final-preview-document">${markup}</div></div>`;
  const footerActions = `<button class="button button-secondary" data-action="back-inventory-report-filters" type="button">Volver a filtros</button><button id="printInventoryReportBtn" class="button button-primary" data-action="print-inventory-report" type="button">Imprimir / Guardar PDF</button>`;
  const modeLabel = mode === 'compact' ? 'Informe compacto' : 'Informe formal y completo';
  openModal({ title:'Vista previa del informe', description:`${modeLabel} · ${orientationLabel} · ${formatNumber(recordCount)} registros. Revísalo y, si es correcto, imprímelo o guárdalo como PDF desde aquí.`, body, wide:true, fullScreen:true, kicker:'INFORME DE INVENTARIO', footerActions });
  $('#modalRoot .modal')?.classList.add('inventory-report-preview-modal');
}
async function generateInventoryReportPreview() {
  const modalRoot = $('#modalRoot');
  const filtersRoot = $('#inventoryReportFilters', modalRoot);
  if (!filtersRoot) return;
  const filters = readInventoryReportFilterDraft(modalRoot);
  inventoryReportFilterDraft = filters;
  const buildButton = $('[data-action="build-inventory-report"]', modalRoot);
  const errorBox = $('#modalError', modalRoot);
  if (buildButton) { buildButton.disabled = true; buildButton.textContent = 'Sincronizando…'; }
  if (errorBox) { errorBox.textContent = ''; errorBox.classList.add('hidden'); }
  try {
    await loadState({ silent:true });
    if ($('#inventoryReportFilters', $('#modalRoot')) !== filtersRoot) return;
    if (!workbookLoaded) throw new Error(loadError || 'No se pudo sincronizar el libro para generar el informe.');
    const model = buildInventoryReportModel(state.tools || [], filters, state.locations || []);
    const markup = renderInventoryReportDocument(filters, model);
    openInventoryReportPreviewModal(markup, model.tools.length, filters.mode, filters.orientation);
  } catch (error) {
    if ($('#inventoryReportFilters', $('#modalRoot')) !== filtersRoot) return;
    if (errorBox) { errorBox.textContent = error.message || 'No se pudo generar el informe.'; errorBox.classList.remove('hidden'); }
    toast(error.message || 'No se pudo generar el informe.', 'error');
  } finally {
    if (buildButton?.isConnected) { buildButton.disabled = false; buildButton.textContent = 'Generar vista previa'; }
  }
}
function printInventoryReport() {
  const report = $('#inventoryReportPrintRoot .inventory-report-document');
  if (!report) {
    toast('Genera una vista previa antes de imprimir el informe.', 'error');
    return;
  }
  setInventoryReportPageOrientation(report.classList.contains('report-page-portrait') ? 'portrait' : 'landscape');
  window.print();
}
async function handleAction(action, id) {
  switch (action) {
    case 'create-individual': openAddIndividual(); break;
    case 'create-quantity': openAddQuantity(); break;
    case 'create-location': openLocationModal(); break;
    case 'edit-location': openDetailForLocation(id); break;
    case 'copy-location-map-link': {
      const input = $('#locationMapsUrl', $('#modalRoot'));
      const mapUrl = googleMapsHref(input?.value);
      if (!mapUrl) {
        toast(input?.value?.trim() ? 'Comprueba que has pegado un enlace HTTPS de Google Maps.' : 'Pega primero el enlace de Google Maps.', 'error');
        input?.focus();
        break;
      }
      await copyTextToClipboard(mapUrl);
      toast('Enlace de Google Maps copiado al portapapeles.');
      break;
    }
    case 'create-client': openClientModal(); break;
    case 'edit-client': openClientModal(id); break;
    case 'deactivate-client': clientAction(id, false); break;
    case 'reactivate-client': clientAction(id, true); break;
    case 'delete-client': await deleteClientAction(id); break;
    case 'clear-location-client': selectLocationClient(''); break;
    case 'deactivate-location': locationAction(id, false); break;
    case 'reactivate-location': locationAction(id, true); break;
    case 'delete-location': await deleteLocationAction(id); break;
    case 'edit-tool': openEditTool(id); break;
    case 'edit-review': openEditReview(id); break;
    case 'delete-review': await deleteReviewAction(id); break;
    case 'show-tool': openDetail(id); break;
    case 'reverse-stock-exits': await reverseStockExitsAction(id); break;
    case 'assign-tool': openAssignmentModal(id || ''); break;
    case 'quantity-move': openQuantityMoveModal(id || ''); break;
    case 'deactivate-tool': openDeactivateTool(id); break;
    case 'reactivate-tool': openReactivateTool(id); break;
    case 'delete-tool': await deleteInactiveTool(id); break;
    case 'inventory-report': openInventoryReportModal(); break;
    case 'select-inventory-report-items': openInventoryReportSelectionModal(); break;
    case 'back-inventory-report-selection': openInventoryReportModal(inventoryReportFilterDraft); break;
    case 'apply-inventory-report-selection': applyInventoryReportSelection(); break;
    case 'build-inventory-report': await generateInventoryReportPreview(); break;
    case 'back-inventory-report-filters': openInventoryReportModal(inventoryReportFilterDraft); break;
    case 'print-inventory-report': printInventoryReport(); break;
    case 'go-locations': showPage('locations'); break;
    case 'go-movements': showPage('movements'); break;
    case 'query': showPage('queries'); break;
    case 'dropbox-connect':
      try { await window.ObraStore.startOAuth(); } catch (error) { toast(error.message, 'error'); }
      break;
    case 'dropbox-disconnect':
      if (window.confirm('¿Desconectar Dropbox solo en este dispositivo? El archivo y los datos no se borrarán.')) {
        await window.ObraStore.disconnect();
        state = emptyAppState(); workbookLoaded = false; currentPage = 'settings';
        await loadState({ silent:true }); toast('Dropbox desconectado en este dispositivo.');
      }
      break;
    case 'dropbox-sync':
      await loadState({ silent:true });
      if (workbookLoaded) toast('Libro de Dropbox sincronizado.');
      else toast(loadError || 'No se pudo sincronizar.', 'error');
      break;
    case 'dropbox-create-workbook':
      if (window.confirm('No se encontró un libro en la ruta configurada. ¿Crear allí una plantilla vacía? Esta acción no importará los datos de la base antigua.')) {
        try {
          state = await window.ObraStore.createWorkbook();
          workbookLoaded = true; loadError = ''; hasLoadedState = true; currentPage = 'dashboard';
          renderPage(); updateConnectionStatus(); toast('Plantilla de datos creada en Dropbox.');
        } catch (error) { toast(error.message, 'error'); }
      }
      break;
    case 'backup': openBackup(); break;
    case 'reset-database': await resetDatabaseAction(); break;
    case 'refresh-app-cache': await refreshAppCacheAction(); break;
    case 'set-theme': {
      const theme = id === 'light' ? 'light' : 'dark';
      window.ObraStore.savePrefs({ theme }); applyTheme(theme); renderPage();
      break;
    }
    case 'local-password': openLocalPasswordSettings(); break;
    default: break;
  }
}

// Navegación, cierre automático por inactividad y acciones dinámicas.
document.addEventListener('pointerdown', noteUserActivity, { passive:true });
document.addEventListener('touchstart', noteUserActivity, { passive:true });
document.addEventListener('keydown', noteUserActivity);
document.addEventListener('input', noteUserActivity);
document.addEventListener('change', noteUserActivity);
document.addEventListener('change', event => {
  const fileInput = event.target;
  if (fileInput?.name !== 'review_file') return;
  const dateInput = fileInput.form?.querySelector('[name="review_date"]') || fileInput.closest('form')?.querySelector('[name="review_date"]');
  if (!dateInput) return;
  dateInput.required = !!fileInput.files?.length;
  if (!dateInput.required) dateInput.value = '';
});
window.addEventListener('scroll', noteUserActivity, { passive:true });
document.addEventListener('visibilitychange', checkIdleWhenVisible);
window.addEventListener('focus', checkIdleWhenVisible);
$$('.nav-button').forEach(button => button.addEventListener('click', () => showPage(button.dataset.page)));
$('#pageRoot').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button) handleAction(button.dataset.action, button.dataset.id || button.dataset.theme || '').catch(error => toast(error.message, 'error'));
});
$('#pageRoot').addEventListener('pointerdown', event => {
  const row = event.target.closest('[data-location-open]');
  const interactive = event.target.closest('button, a, input, select, textarea');
  locationRowTouchStart = row && event.pointerType === 'touch' && !interactive
    ? { id:row.dataset.locationId || '', pointerId:event.pointerId, x:event.clientX, y:event.clientY }
    : null;
});
$('#pageRoot').addEventListener('pointerup', event => {
  const start = locationRowTouchStart;
  locationRowTouchStart = null;
  const row = event.target.closest('[data-location-open]');
  const interactive = event.target.closest('button, a, input, select, textarea');
  const stayedInPlace = start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 12;
  if (row && event.pointerType === 'touch' && !interactive && start && event.pointerId === start.pointerId && stayedInPlace && row.dataset.locationId === start.id) {
    event.preventDefault();
    openLocationContents(row.dataset.locationId).catch(error => toast(error.message || 'No se pudo abrir la localización.', 'error'));
  }
});
$('#pageRoot').addEventListener('pointercancel', () => { locationRowTouchStart = null; });
$('#pageRoot').addEventListener('dblclick', event => {
  const row = event.target.closest('[data-location-open]');
  const interactive = event.target.closest('button, a, input, select, textarea');
  if (row && !interactive) openLocationContents(row.dataset.locationId).catch(error => toast(error.message || 'No se pudo abrir la localización.', 'error'));
});
$('#modalRoot').addEventListener('click', event => {
  if (modalCanClose && (event.target.closest('[data-modal-close]') || event.target.classList.contains('modal-backdrop'))) {
    closeModal(); return;
  }
  const detailTab = event.target.closest('[data-detail-tab]');
  if (detailTab) {
    const root = $('#modalRoot');
    const selected = detailTab.dataset.detailTab;
    root.querySelectorAll('[data-detail-tab]').forEach(tab => {
      const isSelected = tab.dataset.detailTab === selected;
      tab.classList.toggle('is-active', isSelected);
      tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      tab.tabIndex = isSelected ? 0 : -1;
    });
    root.querySelectorAll('[data-detail-panel]').forEach(panel => {
      panel.hidden = panel.dataset.detailPanel !== selected;
    });
    const reversalButton = $('#reverseStockExitsButton', root);
    if (reversalButton) reversalButton.hidden = selected !== 'locations';
    return;
  }
  const formTab = event.target.closest('[data-form-tab]');
  if (formTab) { selectToolFormTab(formTab); return; }
  const button = event.target.closest('[data-action]');
  if (button) handleAction(button.dataset.action, button.dataset.id || button.dataset.theme || '').catch(error => toast(error.message, 'error'));
});
$('#modalRoot').addEventListener('keydown', event => {
  const tab = event.target.closest('[data-detail-tab],[data-form-tab]');
  if (!tab) return;
  const tabSelector = tab.hasAttribute('data-form-tab') ? '[data-form-tab]' : '[data-detail-tab]';
  const tabs = [...$('#modalRoot').querySelectorAll(tabSelector)];
  const currentIndex = tabs.indexOf(tab);
  let nextIndex = currentIndex;
  if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
  else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = tabs.length - 1;
  else return;
  event.preventDefault();
  tabs[nextIndex]?.click();
  tabs[nextIndex]?.focus();
});
document.addEventListener('click', event => {
  const closeButton = event.target.closest('[data-preview-close]');
  if (closeButton && $('#previewRoot .attachment-preview-overlay')) { closeAttachmentPreview(); return; }
  const downloadButton = event.target.closest('[data-preview-download]');
  if (downloadButton && !downloadButton.disabled) { downloadAttachmentPreview(); return; }
  const previewTrigger = event.target.closest('[data-attachment-preview]');
  if (previewTrigger) {
    event.preventDefault();
    openAttachmentPreview(previewTrigger.dataset.previewPath, previewTrigger.dataset.previewType, previewTrigger.dataset.previewName).catch(error => toast(error.message || 'No se pudo abrir el adjunto.', 'error'));
  }
});
document.addEventListener('keydown', event => {
  const clientChoice = event.target.closest?.('[data-location-client-choice]');
  if (clientChoice && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    selectLocationClient(clientChoice.dataset.clientId || '');
    return;
  }
  const locationRow = event.target.closest?.('[data-location-open]');
  const locationInteractive = event.target.closest?.('button, a, input, select, textarea');
  if (!$('#modalRoot .modal-backdrop') && locationRow && !locationInteractive && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    openLocationContents(locationRow.dataset.locationId || '').catch(error => toast(error.message || 'No se pudo abrir la localización.', 'error'));
    return;
  }
  if (event.target.id === 'locationClientSearch' && event.key === 'Enter') event.preventDefault();
  const preview = $('#previewRoot .attachment-preview-overlay');
  if (preview) {
    if (event.key === 'Escape') { event.preventDefault(); closeAttachmentPreview(); return; }
    if (event.key === 'Tab') {
      const focusable = [...preview.querySelectorAll('button:not([disabled]), iframe, [tabindex="0"]')].filter(el => !el.hidden);
      if (focusable.length) {
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    return;
  }
  if (modalCanClose && event.key === 'Escape' && $('#modalRoot .modal-backdrop')) closeModal();
});
document.addEventListener('focusin', event => {
  const preview = $('#previewRoot .attachment-preview-overlay');
  if (preview && !preview.contains(event.target)) preview.querySelector('[data-preview-close]')?.focus();
});
$('#backupBtn').addEventListener('click', openBackup);
$('#lockBtn').addEventListener('click', lockLocalApp);
$('#pageRoot').addEventListener('input', event => {
  if (event.target.id === 'inventorySearch') { inventoryFilters.query = event.target.value; renderInventoryRows(); }
  if (event.target.id === 'locationSearch') { locationFilters.query = event.target.value; renderLocationRows(); }
  if (event.target.id === 'clientSearch') { clientFilters.query = event.target.value; renderClientRows(); }
  if (event.target.id === 'movementSearch') { movementQuery = event.target.value; renderMovementRows(); }
});
$('#pageRoot').addEventListener('change', event => {
  if (event.target.id === 'inventoryLocation') { inventoryFilters.location = event.target.value; renderInventoryRows(); }
  if (event.target.id === 'inventoryTracking') { inventoryFilters.tracking = event.target.value; renderInventoryRows(); }
  if (event.target.id === 'inventoryStatus') { inventoryFilters.status = event.target.value; renderInventoryRows(); }
  if (event.target.id === 'locationStatusFilter') { locationFilters.status = event.target.value; renderLocationRows(); }
  if (event.target.id === 'clientStatusFilter') { clientFilters.status = event.target.value; renderClientRows(); }
  if (event.target.id === 'resetDatabaseAck') {
    const button = $('#resetDatabaseBtn');
    if (button) {
      button.disabled = !event.target.checked || !window.ObraStore.getAuth()?.access_token || !workbookLoaded;
      button.setAttribute('aria-disabled', button.disabled ? 'true' : 'false');
    }
  }
});
$('#modalRoot').addEventListener('input', event => {
  if (event.target.id === 'locationClientSearch') {
    const rows = $('#locationClientRows');
    if (rows) rows.innerHTML = renderLocationClientRows(event.target.value, $('#locationClientId')?.value || '');
  }
  if (event.target.closest?.('#inventoryReportFilters')) rememberInventoryReportFilterDraft();
});
$('#modalRoot').addEventListener('change', event => {
  if (event.target.id === 'stockReversalModeToggle' || event.target.matches?.('.stock-reversal-row-checkbox')) updateStockReversalSelectionUI();
  if (event.target.closest?.('#inventoryReportFilters')) rememberInventoryReportFilterDraft();
});
$('#modalRoot').addEventListener('pointerdown', event => {
  const row = event.target.closest('[data-location-client-choice]');
  locationClientTouchStart = row && event.pointerType === 'touch'
    ? { id:row.dataset.clientId || '', pointerId:event.pointerId, x:event.clientX, y:event.clientY }
    : null;
});
$('#modalRoot').addEventListener('pointerup', event => {
  const start = locationClientTouchStart;
  locationClientTouchStart = null;
  const row = event.target.closest('[data-location-client-choice]');
  const stayedInPlace = start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 12;
  if (row && event.pointerType === 'touch' && start && event.pointerId === start.pointerId && stayedInPlace && row.dataset.clientId === start.id) {
    event.preventDefault();
    selectLocationClient(row.dataset.clientId || '');
  }
});
$('#modalRoot').addEventListener('pointercancel', () => { locationClientTouchStart = null; });
$('#modalRoot').addEventListener('dblclick', event => {
  const row = event.target.closest('[data-location-client-choice]');
  if (row) selectLocationClient(row.dataset.clientId || '');
});
$('#pageRoot').addEventListener('submit', async event => {
  if (event.target.id === 'appSettingsForm') {
    event.preventDefault();
    const form = event.target, button = form.querySelector('button[type=submit]');
    const previous = button.textContent; button.disabled = true; button.textContent = 'Guardando…';
    try {
      const fd = new FormData(form);
      const previousPrefs = window.ObraStore.getPrefs();
      window.ObraStore.savePrefs({
        appKey:String(fd.get('appKey') || ''),
        workbookPath:String(fd.get('workbookPath') || ''),
        attachmentsPath:String(fd.get('attachmentsPath') || ''),
        backupPolicy:String(fd.get('backupPolicy') || 'daily'),
        backupPath:String(fd.get('backupPath') || ''),
        retention:Number(fd.get('retention') || 10),
      });
      applyTheme(window.ObraStore.getPrefs().theme);
      const nextPrefs = window.ObraStore.getPrefs();
      if (previousPrefs.appKey !== nextPrefs.appKey || previousPrefs.workbookPath !== nextPrefs.workbookPath) {
        state = emptyAppState(); workbookLoaded = false;
        await loadState({ silent:true });
      } else { updateConnectionStatus(); renderPage(); }
      toast('Configuración guardada solo en este dispositivo.');
    } catch (error) { toast(error.message, 'error'); }
    finally { const submit = $('#pageRoot #appSettingsForm button[type=submit]'); if (submit) { submit.disabled = false; submit.textContent = previous; } }
  }
  if (event.target.id === 'toolQueryForm') {
    event.preventDefault();
    renderToolQueryResults($('#toolQueryText').value);
  }
  if (event.target.id === 'locationQueryForm') {
    event.preventDefault();
    const button = event.target.querySelector('button[type=submit]');
    const previous = button.textContent; button.disabled = true; button.textContent = 'Consultando…';
    try {
      const result = await postAction('query_location', Object.fromEntries(new FormData(event.target).entries()));
      renderLocationQueryResult(result);
    } catch (error) {
      const root = $('#locationQueryResult');
      if (root) root.innerHTML = `<div class="modal-error">${escapeHtml(error.message)}</div>`;
    } finally { button.disabled = false; button.textContent = previous; }
  }
});

const appServiceWorkerState = { startupComplete:false, reloadPending:false, reloading:false };
function reloadForServiceWorkerChange() {
  if (appServiceWorkerState.reloading) return;
  appServiceWorkerState.reloading = true;
  window.location.reload();
}
function registerObraStockServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  try {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!appServiceWorkerState.startupComplete) {
        appServiceWorkerState.reloadPending = true;
        return;
      }
      reloadForServiceWorkerChange();
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache:'none' })
      .then(registration => registration.update())
      .catch(error => console.warn('No se pudo comprobar la actualización de ObraStock.', error));
  } catch (error) {
    console.warn('No se pudo registrar la actualización de ObraStock.', error);
  }
}
function finishAppStartup() {
  appServiceWorkerState.startupComplete = true;
  if (appServiceWorkerState.reloadPending) {
    appServiceWorkerState.reloadPending = false;
    reloadForServiceWorkerChange();
  }
}
async function bootApp() {
  registerObraStockServiceWorker();
  applyTheme(window.ObraStore.getPrefs().theme);
  updateConnectionStatus();
  try {
    await window.ObraStore.initialize();
    updateConnectionStatus();
    if (window.ObraStore.getPrefs().localPassword && !localUnlocked) { showLocalUnlock(); return; }
    await loadState({ silent:true });
    if (loadError) toast(loadError, 'error');
  } catch (error) {
    loadError = error.message || 'No se pudo iniciar ObraStock.';
    state = emptyAppState(); hasLoadedState = true; currentPage = 'settings';
    renderPage(); updateConnectionStatus(); toast(loadError, 'error');
  } finally {
    finishAppStartup();
  }
}
bootApp();
