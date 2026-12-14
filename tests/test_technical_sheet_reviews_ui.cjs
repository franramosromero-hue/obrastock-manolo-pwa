// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const storage = fs.readFileSync(require.resolve('../storage.js'), 'utf8');
const css = fs.readFileSync(require.resolve('../style.css'), 'utf8');
const settingsCss = fs.readFileSync(require.resolve('../settings.css'), 'utf8');

const addStart = app.indexOf('function openAddIndividual()');
const addEnd = app.indexOf('function openAddQuantity()', addStart);
const addForm = app.slice(addStart, addEnd);
assert.match(addForm, /attachmentEditor\(null, 'technical_sheet'\)/, 'El alta individual debe permitir adjuntar una Ficha técnica vigente.');
assert.match(addForm, /reviewUploader\(\)/, 'El alta individual debe permitir registrar revisiones iniciales.');
assert.match(addForm, /validateReviewUpload\(form\)/, 'La fecha se valida antes de crear la ficha.');
assert.match(addForm, /const body = renderToolFormTabs\(dataPanel, documentationPanel\)/, 'El alta individual debe separar los datos y los adjuntos en pestañas del mismo formulario.');
assert.match(addForm, /const created = await postAction\('add_tool'[\s\S]*?saveFormAttachments\(created\.id, form\)/, 'Los archivos elegidos antes de guardar se vinculan después de crear la ficha.');

const quantityStart = app.indexOf('function openAddQuantity()');
const quantityEnd = app.indexOf('function openEditTool(', quantityStart);
const quantityAddForm = app.slice(quantityStart, quantityEnd);
assert.match(quantityAddForm, /renderToolFormTabs\(dataPanel, documentationPanel\)/, 'El alta de artículos por cantidad también debe separar datos y documentación.');
assert.match(quantityAddForm, /attachmentEditor\(null, 'manual'\)[\s\S]*?attachmentEditor\(null, 'image1'\)/, 'La pestaña documental del alta debe conservar el manual y las imágenes.');

const formTabsStart = app.indexOf('function renderToolFormTabs(');
const formTabsEnd = app.indexOf('function attachmentTabNotice(', formTabsStart);
const formTabs = app.slice(formTabsStart, formTabsEnd);
assert.match(formTabs, /role="tablist"[\s\S]*?data-form-tab="data"[\s\S]*?data-form-tab="documents"/, 'El formulario debe ofrecer pestañas accesibles de Datos y Documentación e imágenes.');
assert.match(formTabs, /data-form-panel="data"[\s\S]*?data-form-panel="documents"[^>]*hidden/, 'La pestaña documental debe empezar oculta sin sacar sus campos del formulario.');
assert.match(app, /function selectToolFormTab\([\s\S]*?aria-selected[\s\S]*?panel\.hidden = panel\.dataset\.formPanel !== selected/, 'Las pestañas del formulario deben actualizar estado accesible y mostrar un solo panel.');
assert.match(app, /const tabSelector = tab\.hasAttribute\('data-form-tab'\)[\s\S]*?ArrowRight[\s\S]*?ArrowLeft[\s\S]*?tabs\[nextIndex\]\?\.click\(\)/, 'Las pestañas del formulario deben admitir navegación con teclado.');
assert.match(app, /Puedes seleccionar los archivos antes de crear la ficha[\s\S]*?primero se crea el registro y después se suben los adjuntos/, 'La interfaz debe explicar que los archivos se pueden elegir antes de crear la ficha y se suben tras crearla.');
assert.match(app, /class="[^"]*review-uploader[\s\S]*?review-uploader-summary[\s\S]*?status-dot[\s\S]*?Añadir revisión periódica en PDF/, 'La sección para añadir una revisión periódica debe destacarse visualmente.');

const editStart = app.indexOf('function openEditTool(');
const editEnd = app.indexOf('function locationClientSelectionMarkup(', editStart);
const editForm = app.slice(editStart, editEnd);
assert.match(editForm, /attachmentEditor\(tool, 'technical_sheet'\)/, 'La ficha técnica debe poder reemplazarse desde la edición.');
assert.match(app, /Subir otro reemplaza el vigente cuando el libro se guarda correctamente/, 'La interfaz debe explicar que la Ficha técnica vigente se sustituye al subir otra.');
assert.match(editForm, /reviewUploader\(\)/, 'La edición debe permitir añadir revisiones sin eliminar las anteriores.');
assert.match(editForm, /validateReviewUpload\(form\)/, 'La fecha obligatoria debe validarse antes de actualizar la ficha.');

assert.match(app, /function reviewUploader\(\)[\s\S]*?name="review_file" type="file" accept="\.pdf,application\/pdf"[\s\S]*?name="review_date" type="date"[\s\S]*?no reemplaza las anteriores/, 'El formulario debe pedir un PDF y comunicar que la fecha es obligatoria y que el historial se conserva.');
assert.match(app, /dateInput\.required = !!fileInput\.files\?\.length/, 'La fecha debe marcarse como obligatoria cuando se selecciona un PDF.');
const detailStart = app.indexOf('function openDetail(id)');
const detailEnd = app.indexOf('function openDetailForLocation(', detailStart);
const detail = app.slice(detailStart, detailEnd);
assert.match(detail, /data-detail-tab="data"[^>]*>Datos/, 'La ficha debe ofrecer la pestaña Datos.');
assert.match(detail, /data-detail-tab="reviews"[^>]*>Revisiones/, 'La ficha debe ofrecer la pestaña Revisiones.');
assert.match(detail, /data-detail-tab="locations"[^>]*>[^<]*<span class="detail-tab-label">Localizaciones y movimientos<\/span>/, 'La ficha debe ofrecer la pestaña Localizaciones y movimientos.');
assert.match(detail, /data-detail-panel="data"[\s\S]*?data-detail-panel="reviews"[\s\S]*?data-detail-panel="locations"/, 'Cada pestaña debe tener un panel independiente.');
assert.match(detail, /const reviewRows = reviews\.map\(review =>[\s\S]*?data-attachment-preview data-preview-type="pdf" data-preview-path="\$\{escapeHtml\(review\.path\)\}[\s\S]*?>Previsualizar/, 'Cada fila de revisión debe tener un botón que use el visor PDF existente.');
assert.match(detail, /data-action="edit-review" data-id="\$\{review\.id\}"[\s\S]*?data-action="delete-review" data-id="\$\{review\.id\}"/, 'Cada revisión debe ofrecer acciones para editarla y eliminarla.');
assert.match(detail, /detail-review-table[\s\S]*?Documento PDF[\s\S]*?Vista previa[\s\S]*?Acciones/, 'El historial de revisiones debe mostrarse como tabla con sus acciones.');
const reviewEditStart = app.indexOf('function openEditReview(');
const reviewEditEnd = app.indexOf('async function deleteReviewAction(', reviewEditStart);
const reviewEdit = app.slice(reviewEditStart, reviewEditEnd);
assert.match(reviewEdit, /field\('Fecha en la que se realizó', 'performed_date', review\.date \|\| '', \{ type:'date', required:true/, 'El formulario de edición debe precargar y permitir corregir la fecha obligatoria.');
assert.match(reviewEdit, /name="review_replacement_file" type="file" accept="\.pdf,application\/pdf"/, 'El formulario debe permitir reemplazar opcionalmente el PDF.');
assert.match(reviewEdit, /updateReview\(review\.id, date, replacement\)/, 'El formulario debe conservar el PDF si no se selecciona un reemplazo.');
assert.match(app, /function deleteReviewAction\([\s\S]*?window\.confirm\([\s\S]*?postAction\('delete_review'[\s\S]*?file_cleanup/, 'Eliminar una revisión debe pedir confirmación y presentar el resultado de limpieza del PDF.');
assert.match(detail, /Historial de localizaciones y movimientos[\s\S]*?detail-location-table[\s\S]*?Observaciones/, 'El historial de localizaciones y movimientos debe mostrarse como tabla.');
assert.match(app, /const detailTab = event\.target\.closest\('\[data-detail-tab\]'\)[\s\S]*?aria-selected[\s\S]*?panel\.hidden = panel\.dataset\.detailPanel !== selected/, 'Las pestañas deben actualizar su estado accesible y mostrar un solo panel.');
assert.match(app, /ArrowRight[\s\S]*?ArrowLeft[\s\S]*?tabs\[nextIndex\]\?\.click\(\)/, 'Las pestañas deben poder recorrerse con las flechas del teclado.');
assert.match(app, /technical_sheet_path[\s\S]*?Ficha técnica vigente/, 'La ficha de detalle debe mostrar la Ficha técnica vigente.');

assert.match(storage, /Adjuntos: \[[^\]]*'performed_date'\]/, 'El esquema Adjuntos debe incluir la fecha realizada.');
assert.match(storage, /rowsToObjects\(wb\.Sheets\.Adjuntos, HEADERS\.Adjuntos, \['performed_date'\]\)/, 'Los XLSX antiguos sin la columna nueva deben seguir leyéndose.');
assert.match(storage, /const reviewDate = isReview \? validateDate\(performedDate, 'fecha de realización de la revisión'\) : ''/, 'El almacenamiento debe rechazar revisiones sin fecha válida.');
assert.match(storage, /const reviews = linked\.filter\(a => a\.kind === 'review'\)[\s\S]*?performed_date[\s\S]*?\.map\(a => \(\{ id:Number\(a\.attachment_id\), date:String\(a\.performed_date \|\| ''\)/, 'El estado debe devolver todas las revisiones con su fecha realizada.');
assert.match(storage, /normalizedKind === 'technical_sheet' \? a\.kind === 'technical_sheet'/, 'La Ficha técnica debe ser un único adjunto reemplazable.');
assert.match(storage, /if \(normalizedKind === 'review'\) return null/, 'Las revisiones nuevas se añaden sin sustituir una revisión previa.');
assert.match(storage, /action === 'update_review' \|\| action === 'delete_review'[\s\S]*?validateDate\(data\.performed_date[\s\S]*?removed_path/, 'El almacenamiento debe permitir corregir la fecha o eliminar una revisión existente.');
assert.match(storage, /sameReviewEntry\(originalReview, latestReview\)[\s\S]*?deleteLinkedAttachmentFiles\(\[removePath\], documentData\.attachments, prefs\.attachmentsPath\)/, 'Las ediciones concurrentes deben proteger la fila revisada y limpiar el PDF solo tras guardar y comprobar referencias.');
assert.match(storage, /async function updateReview\(attachmentId, performedDate, file = null\)[\s\S]*?runAction\('update_review'[\s\S]*?uploadAttachment\(review\.tool_id, 'review', file, performedDate, reviewId\)/, 'La API de almacenamiento debe permitir editar la fecha y reemplazar opcionalmente el PDF.');
assert.match(css, /\.detail-tab:not\(\.is-active\)\{[^}]*border-color:#394c58/, 'Las pestañas inactivas deben aparecer perfiladas.');
assert.match(css, /\.review-uploader\{[^}]*border:1px solid rgba\(86,214,189,.2\)[^}]*background:rgba\(86,214,189,.04\)/, 'La zona de alta de revisión debe tener un panel destacado.');
assert.match(settingsCss, /html\[data-theme="light"\] \.review-uploader-summary strong\{color:#20574d\}/, 'El panel de revisión debe conservar contraste en el tema claro.');
assert.match(settingsCss, /html\[data-theme="light"\] \.tool-form-tabs \.detail-tab\.is-active/, 'Las nuevas pestañas deben adaptarse al tema claro.');
assert.match(css, /\.detail-history-table-wrap\{[^}]*max-height:[^}]*overflow:auto/, 'Cada historial debe tener una zona propia de desplazamiento.');
assert.match(css, /\.detail-history-table th\{[^}]*position:sticky;top:0/, 'Las cabeceras de las tablas deben permanecer fijas al recorrer el historial.');
assert.match(css, /\.detail-location-table\{min-width:/, 'La tabla de movimientos debe conservar sus columnas y permitir desplazamiento horizontal en móvil.');

console.log('PASS: interfaz de Ficha técnica vigente y revisiones con fecha, historial y vista previa PDF.');
