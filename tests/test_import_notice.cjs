// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const storage = fs.readFileSync(path.join(__dirname, '..', 'storage.js'), 'utf8');

assert.doesNotMatch(app, /function\s+renderImportNotes\s*\(/, 'El helper que renderizaba la nota amarilla debe retirarse.');
assert.doesNotMatch(app, /renderImportNotes\s*\(/, 'Resumen e Inventario no deben insertar la nota de importación.');
assert.doesNotMatch(app, /Antes de empezar:\s*algunos datos de origen necesitan revisión/i, 'El texto del aviso no debe mostrarse en la interfaz.');
assert.match(storage, /import_notes/, 'Las notas de importación deben conservarse en el almacenamiento XLSX; solo se oculta su aviso.');

console.log('PASS: el aviso de revisión ya no se renderiza y las notas de importación permanecen en el almacenamiento.');
