// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const storage = fs.readFileSync(require.resolve('../storage.js'), 'utf8');
const css = fs.readFileSync(require.resolve('../style.css'), 'utf8');

const addStart = app.indexOf('function openAddIndividual()');
const addEnd = app.indexOf('function openAddQuantity()', addStart);
const addForm = app.slice(addStart, addEnd);
assert.match(addForm, /attachmentEditor\(null, 'technical_sheet'\)/, 'El alta individual debe permitir adjuntar una Ficha técnica vigente.');
assert.match(addForm, /reviewUploader\(\)/, 'El alta individual debe permitir registrar revisiones iniciales.');
assert.match(addForm, /validateReviewUpload\(form\)/, 'La fecha se valida antes de crear la ficha.');

const editStart = app.indexOf('function openEditTool(');
const editEnd = app.indexOf('function locationClientSelectionMarkup(', editStart);
const editForm = app.slice(editStart, editEnd);
assert.match(editForm, /attachmentEditor\(tool, 'technical_sheet'\)/, 'La ficha técnica debe poder reemplazarse desde la edición.');
assert.match(app, /Subir otro reemplaza el vigente cuando el libro se guarda correctamente/, 'La interfaz debe explicar que la Ficha técnica vigente se sustituye al subir otra.');
assert.match(editForm, /reviewUploader\(\)/, 'La edición debe permitir añadir revisiones sin eliminar las anteriores.');
assert.match(editForm, /validateReviewUpload\(form\)/, 'La fecha obligatoria debe validarse antes de actualizar la ficha.');

assert.match(app, /function reviewUploader\(\)[\s\S]*?name="review_file" type="file" accept="\.pdf,application\/pdf"[\s\S]*?name="review_date" type="date"[\s\S]*?no reemplaza las anteriores/, 'El formulario debe pedir un PDF y comunicar que la fecha es obligatoria y que el historial se conserva.');
assert.match(app, /dateInput\.required = !!fileInput\.files\?\.length/, 'La fecha debe marcarse como obligatoria cuando se selecciona un PDF.');
assert.match(app, /const reviewCards = \(tool\.reviews \|\| \[\]\)\.map\([\s\S]*?data-preview-type="pdf" data-preview-path="\$\{escapeHtml\(review\.path\)\}[\s\S]*?Historial de revisiones/, 'Cada revisión debe mostrarse con su fecha y abrirse en el visor PDF existente.');
assert.match(app, /technical_sheet_path[\s\S]*?Ficha técnica vigente/, 'La ficha de detalle debe mostrar la Ficha técnica vigente.');

assert.match(storage, /Adjuntos: \[[^\]]*'performed_date'\]/, 'El esquema Adjuntos debe incluir la fecha realizada.');
assert.match(storage, /rowsToObjects\(wb\.Sheets\.Adjuntos, HEADERS\.Adjuntos, \['performed_date'\]\)/, 'Los XLSX antiguos sin la columna nueva deben seguir leyéndose.');
assert.match(storage, /const reviewDate = isReview \? validateDate\(performedDate, 'fecha de realización de la revisión'\) : ''/, 'El almacenamiento debe rechazar revisiones sin fecha válida.');
assert.match(storage, /const reviews = linked\.filter\(a => a\.kind === 'review'\)[\s\S]*?performed_date[\s\S]*?\.map\(a => \(\{ id:Number\(a\.attachment_id\), date:String\(a\.performed_date \|\| ''\)/, 'El estado debe devolver todas las revisiones con su fecha realizada.');
assert.match(storage, /normalizedKind === 'technical_sheet' \? a\.kind === 'technical_sheet'/, 'La Ficha técnica debe ser un único adjunto reemplazable.');
assert.match(storage, /if \(normalizedKind === 'review'\) return null/, 'Las revisiones se añaden sin sustituir una revisión previa.');
assert.match(css, /\.review-history-list\{[^}]*overflow:auto/, 'El historial debe poder recorrerse aunque tenga muchas revisiones.');

console.log('PASS: interfaz de Ficha técnica vigente y revisiones con fecha, historial y vista previa PDF.');
