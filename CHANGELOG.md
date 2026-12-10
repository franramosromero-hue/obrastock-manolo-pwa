<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Registro de cambios de ObraStock PWA

## 0.4.7 · 9 de diciembre de 2026

- Diagnóstico de errores HTTP 409 de Dropbox con la operación y la ruta implicadas, en lugar de mostrar un mensaje genérico para todos los conflictos.
- Creación de carpetas idempotente: un conflicto solo se considera «carpeta ya existente» cuando Dropbox confirma que la ruta corresponde realmente a una carpeta.
- Al editar una ficha, si cambia la revisión del XLSX durante la escritura, ObraStock sincroniza y reintenta una sola vez únicamente cuando los campos de esa misma ficha no han cambiado en remoto. Si detecta una edición simultánea de la ficha, no la sobrescribe.
- Al subir un adjunto, sincroniza y vuelve a intentar una sola vez el vínculo en el XLSX únicamente cuando el hueco de ese adjunto sigue intacto. Si no puede guardar el vínculo y confirma que no se escribió, elimina el archivo nuevo no vinculado.
- Barra animada indeterminada en la cabecera mientras se crea una copia manual o automática; se detiene también si falla la operación.
- Pruebas sintéticas añadidas para conflictos de revisión, colisión de carpeta, reintento seguro de adjuntos y progreso en éxito y error. No contactan con Dropbox real.

El libro XLSX sigue siendo la fuente de datos. Esta actualización no incluye inventario, tokens, credenciales ni archivos privados de Dropbox.
