// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const index = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const css = fs.readFileSync(require.resolve('../style.css'), 'utf8');

assert.match(app, /data-action="inventory-report"[^>]*>▤ Generar informe/, 'Inventario debe ofrecer la generación del informe.');
assert.match(app, /case 'inventory-report': openInventoryReportModal\(\); break;/, 'La acción de informe debe abrir sus filtros.');
assert.match(app, /case 'select-inventory-report-items': openInventoryReportSelectionModal\(\); break;/, 'El botón de artículos debe abrir la tabla de selección.');
assert.match(app, /case 'back-inventory-report-selection': openInventoryReportModal\(inventoryReportFilterDraft\); break;/, 'La selección debe permitir volver a los filtros conservados.');
assert.match(app, /case 'apply-inventory-report-selection': applyInventoryReportSelection\(\); break;/, 'La selección marcada debe aplicarse a los filtros del informe.');
assert.match(app, /case 'build-inventory-report': await generateInventoryReportPreview\(\); break;/, 'La vista previa debe poder generarse desde el formulario.');
assert.match(app, /case 'print-inventory-report': printInventoryReport\(\); break;/, 'La vista previa debe poder imprimirse o guardarse como PDF.');
assert.match(app, /case 'back-inventory-report-filters': openInventoryReportModal\(inventoryReportFilterDraft\); break;/, 'La vista previa debe permitir volver a los filtros conservados.');
const filtersModalStart = app.indexOf('function openInventoryReportModal(');
const previewModalStart = app.indexOf('function openInventoryReportPreviewModal(');
const generatePreviewStart = app.indexOf('async function generateInventoryReportPreview(');
const printReportStart = app.indexOf('function printInventoryReport(');
assert.ok(filtersModalStart >= 0 && previewModalStart > filtersModalStart && generatePreviewStart > previewModalStart && printReportStart > generatePreviewStart, 'El flujo del informe debe separar filtros, vista previa y acción de impresión.');
const filtersModalSource = app.slice(filtersModalStart, previewModalStart);
const previewModalSource = app.slice(previewModalStart, generatePreviewStart);
const generatePreviewSource = app.slice(generatePreviewStart, printReportStart);
const selectionModalStart = app.indexOf('function openInventoryReportSelectionModal(');
const selectionModalEnd = app.indexOf('function applyInventoryReportSelection(', selectionModalStart);
assert.ok(selectionModalStart > filtersModalStart && selectionModalEnd > selectionModalStart, 'Debe existir un modal independiente para seleccionar artículos.');
const selectionModalSource = app.slice(selectionModalStart, selectionModalEnd);
assert.match(filtersModalSource, /data-action="build-inventory-report"/);
assert.match(filtersModalSource, /data-action="select-inventory-report-items"/);
assert.match(app, /function renderInventoryReportSelectionDropdown[\s\S]*inventory-report-selection-dropdown/, 'Los artículos seleccionados deben poder desplegarse en una lista de solo lectura.');
assert.match(filtersModalSource, /selectionDropdownMarkup[\s\S]*id="inventoryReportSelectedToolIds" type="hidden"/);
assert.doesNotMatch(filtersModalSource, /id="inventoryReportQuery"|type="search" value=/, 'El campo de artículos no debe permitir escritura libre.');
assert.doesNotMatch(filtersModalSource, /inventoryReportPreviewScreen/, 'El formulario de filtros no debe contener la pantalla final de vista previa.');
assert.match(app, /function renderInventoryReportSelectionRows[\s\S]*data-report-tool-id/, 'Cada registro de la tabla debe llevar su casilla con el ID del artículo.');
assert.match(selectionModalSource, /inventoryReportSelectionTable[\s\S]*Localización \/ stock/, 'El modal de selección debe ofrecer una tabla con información del artículo.');
assert.match(selectionModalSource, /selectedToolIds:\[\][\s\S]*renderInventoryReportSelectionRows/, 'La tabla debe mostrar todos los artículos que cumplen los otros filtros, no solo la selección previa.');
assert.match(selectionModalSource, /Volver a filtros[\s\S]*Aplicar selección/, 'El modal de selección debe permitir volver o aplicar las casillas.');
assert.match(previewModalSource, /inventoryReportPreviewScreen[\s\S]*fullScreen:true/, 'La vista previa debe abrirse en un segundo modal amplio.');
assert.match(previewModalSource, /data-action="back-inventory-report-filters"[\s\S]*data-action="print-inventory-report"/, 'El segundo modal debe ofrecer volver a filtros e imprimir desde ahí.');
assert.match(generatePreviewSource, /openInventoryReportPreviewModal\(markup, model\.tools\.length, filters\.mode, filters\.orientation\)/, 'Al generar, debe abrirse el modal independiente con el formato y la orientación elegidos.');
assert.match(app, /inventoryReportFilterDraft = readInventoryReportFilterDraft/, 'Los filtros deben conservarse al volver desde la vista previa.');
assert.match(app, /if \(\$\('#inventoryReportPreviewScreen', modalRoot\)\) \$\('#inventoryReportPrintRoot'\)\.innerHTML = ''/, 'Cerrar la vista previa debe limpiar el documento preparado para imprimir.');
const closeModalStart = app.indexOf('function closeModal(');
const closeModalEnd = app.indexOf('function field(', closeModalStart);
const closeModalSource = app.slice(closeModalStart, closeModalEnd);
assert.match(closeModalSource, /isInventoryReportModal[\s\S]*inventoryReportFilterDraft = clearInventoryReportArticleSelection\(currentFilters\)/, 'Al cerrar filtros, selección o vista previa del informe se debe volver a Todos los artículos.');
assert.match(app, /id="inventoryReportSelectedToolIds"[\s\S]*id="inventoryReportLocation"[\s\S]*id="inventoryReportTracking"[\s\S]*id="inventoryReportStatus"/, 'El informe debe conservar selección de artículos y filtros de lugar, tipo y estado.');
assert.ok(filtersModalSource.includes('name="inventoryReportMode" value="formal"') && filtersModalSource.includes('name="inventoryReportMode" value="compact"'), 'El formulario debe permitir elegir entre formato formal y compacto.');
assert.ok(filtersModalSource.includes('name="inventoryReportOrientation" value="portrait"') && filtersModalSource.includes('name="inventoryReportOrientation" value="landscape"'), 'El formulario debe permitir elegir página vertical u horizontal.');
assert.match(app, /let inventoryReportFilterDraft = \{[^}]*mode:'compact', orientation:'portrait'/, 'El modo Compacto y la orientación Vertical deben ser los valores iniciales.');
assert.match(app, /mode:\$\('input\[name="inventoryReportMode"\]:checked', root\)\?\.value \|\| 'compact'/, 'El modo Compacto debe ser la opción predeterminada al leer los filtros.');
assert.match(app, /orientation:\$\('input\[name="inventoryReportOrientation"\]:checked', root\)\?\.value \|\| 'portrait'/, 'La orientación Vertical debe ser la opción predeterminada al leer los filtros.');
assert.match(app, /const mode = \['formal','compact'\]\.includes\(filters\.mode\) \? filters\.mode : 'compact'/, 'El modo predeterminado o inválido debe normalizarse a Compacto.');
assert.match(app, /const orientation = \['portrait','landscape'\]\.includes\(filters\.orientation\) \? filters\.orientation : 'portrait'/, 'La orientación predeterminada o inválida debe normalizarse a Vertical.');
assert.ok(app.includes('@page{size:A4 ${pageOrientation};margin:13mm 12mm 17mm;'), 'La impresión debe aplicar dinámicamente el tamaño de página A4 elegido.');
const orientationStart = app.indexOf('function setInventoryReportPageOrientation(');
const orientationEnd = app.indexOf('function openInventoryReportPreviewModal(', orientationStart);
assert.ok(orientationStart >= 0 && orientationEnd > orientationStart, 'Debe existir una función aislada para establecer el tamaño de página.');
let pageStyleElement = null;
const orientationContext = { document:{
  getElementById(id) { return id === 'inventoryReportPageStyle' ? pageStyleElement : null; },
  createElement(name) { return { tagName:name }; },
  head:{ appendChild(element) { pageStyleElement = element; } },
} };
vm.runInNewContext(`${app.slice(orientationStart, orientationEnd)}\nglobalThis.setReportPageOrientation = setInventoryReportPageOrientation;`, orientationContext);
orientationContext.setReportPageOrientation('portrait');
assert.match(pageStyleElement.textContent, /size:A4 portrait/);
orientationContext.setReportPageOrientation('landscape');
assert.match(pageStyleElement.textContent, /size:A4 landscape/);
assert.match(app, /setInventoryReportPageOrientation\(report\.classList\.contains\('report-page-portrait'\) \? 'portrait' : 'landscape'\)/, 'El diálogo de impresión debe usar la orientación del informe generado.');
assert.match(css, /\.inventory-report-document\{[^}]*color:#000/, 'El texto base del informe debe ser negro para mejorar el contraste.');
assert.match(css, /#inventoryReportPrintRoot \.inventory-report-document\{[^}]*color:#000!important/, 'El informe debe conservar el texto negro también al imprimir o guardar como PDF.');
assert.match(css, /\.inventory-report-table\{[^}]*table-layout:fixed/, 'Las tablas deben ajustarse al ancho de vista previa disponible.');
assert.match(css, /\.inventory-report-final-preview-document\{[^}]*min-width:0/, 'La hoja de vista previa no debe imponer un ancho mínimo que recorte el iPad.');
assert.match(css, /\.modal\.fullscreen\.inventory-report-preview-modal\{width:min\(1440px,calc\(100vw - 24px\)\)/, 'En pantallas grandes, el modal debe adaptarse al ancho útil del informe.');
assert.match(css, /\.inventory-report-final-preview\.preview-portrait \.inventory-report-final-preview-document\{max-width:960px\}/, 'La vista previa vertical debe tener una anchura de página más estrecha.');
assert.match(css, /report-page-portrait \.inventory-report-table\{font-size:6pt\}/, 'La tabla debe compactarse al imprimir en orientación vertical.');
assert.match(app, /Elige los filtros independientes del Inventario[\s\S]*El informe no modifica el libro|Deja la selección de artículos vacía[\s\S]*El informe no modifica el libro/, 'El informe debe explicar la selección de artículos y que no modifica datos.');
assert.match(app, /function renderInventoryReportDocument[\s\S]*?Criterios del informe[\s\S]*?Herramientas individuales[\s\S]*?Materiales por cantidad[\s\S]*?Preparado por[\s\S]*?Revisado \/ recibido/, 'La impresión debe incluir encabezado formal, filtros, secciones y espacios de firma.');
assert.match(app, /function printInventoryReport\(\)[\s\S]*?window\.print\(\)/, 'La acción debe invocar el diálogo nativo de impresión/PDF.');
assert.match(index, /<div id="inventoryReportPrintRoot"><\/div>/, 'La página debe reservar un contenedor aislado para imprimir solo el informe.');
assert.match(css, /@page\{size:A4 portrait/, 'El tamaño de página predeterminado debe ser A4 vertical.');
assert.match(css, /@bottom-right\{content:"Página "\s*counter\(page\)/, 'La hoja impresa debe intentar incluir la numeración de página.');
assert.match(css, /@media print\{[\s\S]*?body>:not\(#inventoryReportPrintRoot\)[\s\S]*?#inventoryReportPrintRoot\{display:block/, 'Al imprimir, la hoja debe mostrar el informe y ocultar el resto de la aplicación.');

const start = app.indexOf('function selectInventoryReportTools(');
const helpersEnd = app.indexOf('function inventoryReportStatus(', start);
const renderStart = helpersEnd;
const renderEnd = app.indexOf('function openInventoryReportModal(', renderStart);
assert.ok(start >= 0 && helpersEnd > start && renderEnd > renderStart, 'Las funciones del informe deben estar disponibles para probar filtros, subtotales y composición.');
const helperSource = app.slice(start, helpersEnd);
const renderSource = app.slice(renderStart, renderEnd);
const context = {
  normalize(value) { return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); },
  escapeHtml(value) { return String(value ?? '').replace(/[&<>\"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '\"':'&quot;', "'":'&#39;' }[ch])); },
  formatDate(value) { return value || '—'; },
  formatNumber(value) { return String(value ?? 0); },
  state:{ locations:[] },
};
vm.runInNewContext(`${helperSource}\n${renderSource}\nglobalThis.reportHelpers = { selectInventoryReportTools, inventoryReportStockRows, buildInventoryReportModel, renderInventoryReportDocument, normalizeInventoryReportFilters, clearInventoryReportArticleSelection };`, context, { filename:'inventory-report-helpers.js' });
const { selectInventoryReportTools, inventoryReportStockRows, buildInventoryReportModel, renderInventoryReportDocument, normalizeInventoryReportFilters, clearInventoryReportArticleSelection } = context.reportHelpers;
assert.equal(normalizeInventoryReportFilters({}).mode, 'compact', 'El modo Compacto debe ser el predeterminado.');
assert.equal(normalizeInventoryReportFilters({}).orientation, 'portrait', 'La orientación Vertical debe ser la predeterminada.');
assert.equal(normalizeInventoryReportFilters({ orientation:'portrait' }).orientation, 'portrait', 'La orientación elegida debe mantenerse en los filtros normalizados.');
assert.equal(normalizeInventoryReportFilters({ orientation:'invalid' }).orientation, 'portrait', 'La orientación predeterminada o inválida debe ser A4 vertical.');
assert.equal(normalizeInventoryReportFilters({ mode:'invalid' }).mode, 'compact', 'El modo predeterminado o inválido debe ser compacto.');
assert.deepEqual(JSON.parse(JSON.stringify(normalizeInventoryReportFilters({ selectedToolIds:[1,'2',1,''] }).selectedToolIds)), ['1','2'], 'La selección debe normalizar IDs y quitar duplicados.');
const resetArticleSelection = clearInventoryReportArticleSelection({ locationId:'10', tracking:'cantidad', status:'inactive', mode:'formal', orientation:'landscape', selectedToolIds:['1','2'] });
assert.deepEqual(JSON.parse(JSON.stringify(resetArticleSelection.selectedToolIds)), [], 'Al cerrar el informe, se debe limpiar la selección manual de artículos.');
assert.equal(resetArticleSelection.locationId, '10');
assert.equal(resetArticleSelection.mode, 'formal', 'Al limpiar artículos se conservan los demás criterios.');
assert.equal(resetArticleSelection.orientation, 'landscape', 'Al limpiar artículos se conserva la orientación elegida.');
const tools = [
  { id:1, code:'H-01', name:'Martillo', category:'Manuales', brand:'Bosch', model:'GBH', serial:'Serie-H01', tracking_type:'individual', active:true, current_location_id:10, current_location_name:'Almacén', responsible:'Luis', due_date:'2026-12-12', expiry_date:'2027-12-01' },
  { id:2, code:'H-02', name:'Taladro', category:'Eléctrica', tracking_type:'individual', active:false, current_location_id:null },
  { id:3, code:'', name:'Tornillos', category:'Fijación', tracking_type:'cantidad', active:true, unit:'uds.', stock_by_location:{ '10':5, '20':3 } },
  { id:4, code:'', name:'Pintura', category:'Acabados', tracking_type:'cantidad', active:false, unit:'litros', stock_by_location:{ '10':2 } },
  { id:5, code:'', name:'Guantes', category:'Protección', tracking_type:'cantidad', active:true, unit:'pares', stock_by_location:{} },
];
const locations = [{ id:10, name:'Almacén' }, { id:20, name:'Obra Norte' }];
const active = buildInventoryReportModel(tools, { query:'', locationId:'', tracking:'all', status:'active' }, locations);
assert.equal(active.tools.length, 3, 'El estado predeterminado del informe incluye solo fichas activas.');
const allWithEmptySelection = buildInventoryReportModel(tools, { query:'', locationId:'', tracking:'all', status:'all', selectedToolIds:[] }, locations);
assert.equal(allWithEmptySelection.tools.length, 5, 'Sin selección manual, la búsqueda vacía incluye todos los artículos que pasan los filtros.');
const manualSelection = buildInventoryReportModel(tools, { query:'', locationId:'', tracking:'all', status:'all', selectedToolIds:[1,3] }, locations);
assert.deepEqual(JSON.parse(JSON.stringify(manualSelection.tools.map(tool => tool.id))), [1,3], 'Con selección manual, el informe solo incluye las fichas marcadas.');
assert.equal(active.individualTools.length, 1);
assert.equal(active.quantityItems.length, 2);
const activeScrews = active.quantityItems.find(item => item.tool.id === 3);
assert.equal(activeScrews.total, 8, 'El total por cantidades suma las localizaciones incluidas.');
assert.deepEqual(JSON.parse(JSON.stringify(activeScrews.rows.map(row => [row.locationName,row.quantity]))), [['Almacén',5],['Obra Norte',3]], 'El desglose debe conservar una fila por localización.');
assert.deepEqual(JSON.parse(JSON.stringify(active.totalsByUnit)), [['uds.',8]], 'El resumen debe agrupar existencias por unidad, sin sumar unidades incompatibles.');
const byLocation = buildInventoryReportModel(tools, { query:'', locationId:'10', tracking:'cantidad', status:'all' }, locations);
assert.equal(byLocation.tools.length, 2, 'La localización filtra artículos con existencia en ese lugar.');
const filteredScrews = byLocation.quantityItems.find(item => item.tool.id === 3);
assert.equal(filteredScrews.total, 5, 'Al elegir una localización, el total del material se limita a la localización seleccionada.');
assert.equal(filteredScrews.rows.length, 1);
const inactive = selectInventoryReportTools(tools, { query:'taladro', locationId:'', tracking:'individual', status:'inactive' });
assert.deepEqual(JSON.parse(JSON.stringify(inactive.map(tool => tool.id))), [2], 'La búsqueda, el tipo y el estado se aplican conjuntamente.');
const noStock = inventoryReportStockRows(tools.find(tool => tool.id === 5), '', locations);
assert.equal(noStock[0].locationName, 'Sin existencias', 'Los materiales sin saldo deben seguir visibles cuando no se filtra por localización.');
assert.equal(noStock[0].quantity, 0);
context.state.locations = locations;
const reportHtml = renderInventoryReportDocument({ query:'', locationId:'', tracking:'all', status:'active' }, active);
assert.match(reportHtml, /Inventario actual[\s\S]*Criterios del informe[\s\S]*Herramientas individuales[\s\S]*Materiales por cantidad/);
assert.ok(reportHtml.includes('Artículos:</strong> Todos los artículos'), 'El informe debe indicar que no se restringió la lista de artículos.');
const selectedReportHtml = renderInventoryReportDocument({ query:'', locationId:'', tracking:'all', status:'all', selectedToolIds:['1','3'] }, manualSelection);
assert.ok(selectedReportHtml.includes('Artículos:</strong> 2 artículos seleccionados'), 'El informe debe informar que se aplicó una selección manual.');
assert.ok(reportHtml.includes('Almacén') && reportHtml.includes('Obra Norte'), 'El informe debe imprimir el desglose por nombre de localización.');
assert.ok(reportHtml.includes('8 uds.'), 'El informe debe mostrar el total por unidad.');
assert.ok(reportHtml.includes('Sin existencias'), 'El informe debe identificar materiales sin saldo.');
assert.ok(reportHtml.includes('Preparado por') && reportHtml.includes('Revisado / recibido'), 'El informe debe incluir espacios de firma.');
assert.ok(reportHtml.includes('report-compact') && reportHtml.includes('Formato:</strong> Compacto'), 'El formato predeterminado del informe debe ser compacto.');
assert.ok(reportHtml.includes('report-page-portrait') && reportHtml.includes('Orientación:</strong> Vertical (A4)'), 'La orientación predeterminada debe ser A4 vertical.');
const portraitHtml = renderInventoryReportDocument({ query:'', locationId:'', tracking:'all', status:'active', mode:'formal', orientation:'portrait' }, active);
assert.ok(portraitHtml.includes('report-page-portrait') && portraitHtml.includes('Orientación:</strong> Vertical (A4)'), 'El informe debe reflejar la orientación A4 vertical elegida.');
const compactHtml = renderInventoryReportDocument({ query:'', locationId:'', tracking:'all', status:'active', mode:'compact' }, active);
assert.match(compactHtml, /report-compact[\s\S]*RESUMEN COMPACTO[\s\S]*Formato:<\/strong> Compacto/);
assert.match(compactHtml, /Herramientas individuales · resumen[\s\S]*<th>Código<\/th><th>Herramienta<\/th><th>Localización<\/th><th>Estado<\/th>/, 'El formato compacto debe listar las herramientas individuales con las columnas breves acordadas.');
assert.ok(compactHtml.includes('H-01') && compactHtml.includes('Martillo') && compactHtml.includes('Almacén') && compactHtml.includes('Activa'), 'El formato compacto debe conservar código, nombre, localización y estado de cada herramienta.');
assert.ok(!compactHtml.includes('Bosch') && !compactHtml.includes('GBH') && !compactHtml.includes('Serie-H01') && !compactHtml.includes('Luis') && !compactHtml.includes('2026-12-12') && !compactHtml.includes('2027-12-01'), 'El formato compacto debe omitir los detalles ampliados de las herramientas individuales.');
assert.ok(compactHtml.includes('Materiales por cantidad') && compactHtml.includes('Obra Norte') && compactHtml.includes('8 uds.'), 'El formato compacto debe conservar materiales por lugar y sus totales.');
assert.ok(compactHtml.includes('Preparado por') && compactHtml.includes('Revisado / recibido'), 'El resumen compacto conserva los espacios de firma.');
console.log('PASS: selección manual de artículos, informe formal/compacto, orientación A4, filtros y stock por localización.');
