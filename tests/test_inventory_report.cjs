// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const index = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const css = fs.readFileSync(require.resolve('../style.css'), 'utf8');

assert.match(app, /data-action="inventory-report"[^>]*>▤ Generar informe/, 'Inventario debe ofrecer la generación del informe.');
assert.match(app, /case 'inventory-report': openInventoryReportModal\(\); break;/, 'La acción de informe debe abrir sus filtros.');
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
assert.match(filtersModalSource, /data-action="build-inventory-report"/);
assert.doesNotMatch(filtersModalSource, /inventoryReportPreviewScreen/, 'El formulario de filtros no debe contener la pantalla final de vista previa.');
assert.match(previewModalSource, /inventoryReportPreviewScreen[\s\S]*fullScreen:true/, 'La vista previa debe abrirse en un segundo modal amplio.');
assert.match(previewModalSource, /data-action="back-inventory-report-filters"[\s\S]*data-action="print-inventory-report"/, 'El segundo modal debe ofrecer volver a filtros e imprimir desde ahí.');
assert.match(generatePreviewSource, /openInventoryReportPreviewModal\(markup, model\.tools\.length, filters\.mode, filters\.orientation\)/, 'Al generar, debe abrirse el modal independiente con el formato y la orientación elegidos.');
assert.match(app, /inventoryReportFilterDraft = readInventoryReportFilterDraft/, 'Los filtros deben conservarse al volver desde la vista previa.');
assert.match(app, /if \(\$\('#inventoryReportPreviewScreen'\)\) \$\('#inventoryReportPrintRoot'\)\.innerHTML = ''/, 'Cerrar la vista previa debe limpiar el documento preparado para imprimir.');
assert.match(app, /id="inventoryReportQuery"[\s\S]*id="inventoryReportLocation"[\s\S]*id="inventoryReportTracking"[\s\S]*id="inventoryReportStatus"/, 'El informe debe tener filtros propios de texto, lugar, tipo y estado.');
assert.ok(filtersModalSource.includes('name="inventoryReportMode" value="formal"') && filtersModalSource.includes('name="inventoryReportMode" value="compact"'), 'El formulario debe permitir elegir entre formato formal y compacto.');
assert.ok(filtersModalSource.includes('name="inventoryReportOrientation" value="portrait"') && filtersModalSource.includes('name="inventoryReportOrientation" value="landscape"'), 'El formulario debe permitir elegir página vertical u horizontal.');
assert.match(app, /mode:\$\('input\[name="inventoryReportMode"\]:checked', root\)\?\.value \|\| 'formal'/, 'El modo del informe debe conservarse junto con los filtros.');
assert.match(app, /orientation:\$\('input\[name="inventoryReportOrientation"\]:checked', root\)\?\.value \|\| 'landscape'/, 'La orientación debe conservarse en los filtros y usar horizontal por defecto.');
assert.match(app, /const orientation = \['portrait','landscape'\]\.includes\(filters\.orientation\) \? filters\.orientation : 'landscape'/, 'La orientación debe normalizarse a vertical u horizontal y mantener horizontal por defecto.');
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
assert.match(app, /filtros independientes del Inventario[\s\S]*El informe no modifica el libro/, 'El informe debe explicar que sus filtros son independientes y no modifica datos.');
assert.match(app, /function renderInventoryReportDocument[\s\S]*?Criterios del informe[\s\S]*?Herramientas individuales[\s\S]*?Materiales por cantidad[\s\S]*?Preparado por[\s\S]*?Revisado \/ recibido/, 'La impresión debe incluir encabezado formal, filtros, secciones y espacios de firma.');
assert.match(app, /function printInventoryReport\(\)[\s\S]*?window\.print\(\)/, 'La acción debe invocar el diálogo nativo de impresión/PDF.');
assert.match(index, /<div id="inventoryReportPrintRoot"><\/div>/, 'La página debe reservar un contenedor aislado para imprimir solo el informe.');
assert.match(css, /@page\{size:A4 landscape/, 'El informe debe usar una página A4 horizontal adecuada para sus columnas.');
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
vm.runInNewContext(`${helperSource}\n${renderSource}\nglobalThis.reportHelpers = { selectInventoryReportTools, inventoryReportStockRows, buildInventoryReportModel, renderInventoryReportDocument, normalizeInventoryReportFilters };`, context, { filename:'inventory-report-helpers.js' });
const { selectInventoryReportTools, inventoryReportStockRows, buildInventoryReportModel, renderInventoryReportDocument, normalizeInventoryReportFilters } = context.reportHelpers;
assert.equal(normalizeInventoryReportFilters({ orientation:'portrait' }).orientation, 'portrait', 'La orientación elegida debe mantenerse en los filtros normalizados.');
assert.equal(normalizeInventoryReportFilters({ orientation:'invalid' }).orientation, 'landscape', 'La orientación predeterminada o inválida debe conservar el formato horizontal.');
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
assert.ok(reportHtml.includes('Almacén') && reportHtml.includes('Obra Norte'), 'El informe debe imprimir el desglose por nombre de localización.');
assert.ok(reportHtml.includes('8 uds.'), 'El informe debe mostrar el total por unidad.');
assert.ok(reportHtml.includes('Sin existencias'), 'El informe debe identificar materiales sin saldo.');
assert.ok(reportHtml.includes('Preparado por') && reportHtml.includes('Revisado / recibido'), 'El informe formal debe incluir espacios de firma.');
assert.ok(reportHtml.includes('report-page-landscape') && reportHtml.includes('Orientación:</strong> Horizontal (A4)'), 'El formato predeterminado mantiene la página A4 horizontal.');
const portraitHtml = renderInventoryReportDocument({ query:'', locationId:'', tracking:'all', status:'active', mode:'formal', orientation:'portrait' }, active);
assert.ok(portraitHtml.includes('report-page-portrait') && portraitHtml.includes('Orientación:</strong> Vertical (A4)'), 'El informe debe reflejar la orientación A4 vertical elegida.');
const compactHtml = renderInventoryReportDocument({ query:'', locationId:'', tracking:'all', status:'active', mode:'compact' }, active);
assert.match(compactHtml, /report-compact[\s\S]*RESUMEN COMPACTO[\s\S]*Formato:<\/strong> Compacto/);
assert.match(compactHtml, /Herramientas individuales · resumen[\s\S]*<th>Código<\/th><th>Herramienta<\/th><th>Localización<\/th><th>Estado<\/th>/, 'El formato compacto debe listar las herramientas individuales con las columnas breves acordadas.');
assert.ok(compactHtml.includes('H-01') && compactHtml.includes('Martillo') && compactHtml.includes('Almacén') && compactHtml.includes('Activa'), 'El formato compacto debe conservar código, nombre, localización y estado de cada herramienta.');
assert.ok(!compactHtml.includes('Bosch') && !compactHtml.includes('GBH') && !compactHtml.includes('Serie-H01') && !compactHtml.includes('Luis') && !compactHtml.includes('2026-12-12') && !compactHtml.includes('2027-12-01'), 'El formato compacto debe omitir los detalles ampliados de las herramientas individuales.');
assert.ok(compactHtml.includes('Materiales por cantidad') && compactHtml.includes('Obra Norte') && compactHtml.includes('8 uds.'), 'El formato compacto debe conservar materiales por lugar y sus totales.');
assert.ok(compactHtml.includes('Preparado por') && compactHtml.includes('Revisado / recibido'), 'El resumen compacto conserva los espacios de firma.');
console.log('PASS: informe formal y compacto con listado individual breve, orientación A4 vertical/horizontal, filtros, stock por localización y vista previa adaptable.');
