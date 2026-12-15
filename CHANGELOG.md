<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Registro de cambios de ObraStock PWA

## 0.4.31 · 15 de diciembre de 2026

- Añadida en **Localizaciones y movimientos** la casilla de selección de salidas de stock. Solo se pueden marcar salidas pendientes; entradas, traslados y otros movimientos no se ofrecen para revertir. **Revertir** empieza desactivado y se habilita al marcar una o varias salidas.
- **Revertir** permanece oculto en **Datos** y **Revisiones**; solo se muestra al entrar en **Localizaciones y movimientos** y vuelve a ocultarse al cambiar a otra pestaña.
- La reversión conserva intactas las filas originales y añade una fila por cada salida, con movimiento **Revertido**, la misma cantidad y como destino la localización de origen. `reversal_of_movement_id` vincula cada fila correctiva con su salida e impide revertirla dos veces.
- En las tablas, **Salida de stock** aparece en rojo como destino de la salida y como origen visible de su reversión; **Revertido** lleva un resaltado amarillento. Son etiquetas de presentación: las salidas conservan `to_location_id` vacío y las reversiones `from_location_id` vacío, por lo que no se inventan localizaciones ni cambia el cálculo del stock.
- El esquema XLSX pasa de 1.3 a 1.4 por la nueva columna de `Movimientos`. Los libros antiguos siguen siendo legibles; el primer guardado migra con una copia completa previa, incluso con política de copias manual, y mantiene el control estricto de revisión.
- Pruebas sintéticas de almacenamiento, migración, selección, guardado condicional y conflicto de Dropbox simulado. No se realizaron operaciones reales en Dropbox ni en Google Drive.

## 0.4.30 · 13 de diciembre de 2026

- Retirados **Exportar CSV** de Inventario y **Exportar historial** de Movimientos.
- Eliminado el código de serialización, descarga y enrutamiento dedicado a esas exportaciones. Se mantienen las copias de seguridad, los informes imprimibles y las acciones de gestión.
- No cambia el esquema XLSX 1.3 ni se realizaron operaciones reales en Dropbox al preparar esta versión.

## 0.4.29 · 13 de diciembre de 2026

- Los formularios de creación y edición se separan en pestañas **Datos** y **Documentación e imágenes**, con navegación accesible por teclado.
- Es posible seleccionar PDFs e imágenes antes de crear la ficha. Al guardar, se crea primero la herramienta y después se suben y vinculan sus adjuntos; la selección de archivos permanece en el mismo formulario.
- **Añadir revisión periódica en PDF** queda resaltado con un panel de color y borde para localizarlo con facilidad.
- Sin cambios en el esquema XLSX 1.3 ni operaciones reales en Dropbox al preparar esta versión.

## 0.4.28 · 13 de diciembre de 2026

- Las pestañas inactivas de las fichas ahora aparecen perfiladas, para distinguirlas claramente de los encabezados de sección.
- Cada revisión permite **Editar** su fecha y conservar o sustituir opcionalmente el PDF, y **Eliminar** la revisión con confirmación.
- La escritura usa control estricto de revisión; si cambia la misma revisión en Dropbox, se detiene para no pisar el cambio remoto. Tras guardar, solo se borra el PDF anterior si ya no está referenciado; los archivos compartidos se conservan.
- No cambia el esquema XLSX 1.3 ni se hizo ninguna operación en Dropbox al preparar este paquete.

## 0.4.27 · 13 de diciembre de 2026

- Rediseñadas las fichas de herramientas con pestañas independientes **Datos**, **Revisiones** y **Localizaciones y movimientos**.
- Los historiales se muestran en tablas compactas con desplazamiento propio y cabecera fija; cada fila de revisión incluye **Previsualizar** mediante el visor PDF existente.
- El cambio es solo visual: no altera el esquema XLSX 1.3 ni modifica el libro o los adjuntos de Dropbox.

## 0.4.26 · 9 de diciembre de 2026

- Añadida a las fichas individuales una **Ficha técnica PDF vigente**: hay un solo documento y subir otro lo reemplaza tras guardar correctamente el libro.
- Añadido un **historial ilimitado de revisiones**. Cada PDF exige la fecha en que se realizó, conserva las revisiones anteriores y aparece en orden de fecha descendente.
- La Ficha técnica y cada revisión se abren con el visor PDF existente. No se calculan vencimientos ni se envían avisos de revisión.
- El esquema XLSX pasa de 1.2 a 1.3 al añadir `performed_date` en `Adjuntos`. Los libros anteriores sin esa columna siguen siendo legibles y conservan todos sus datos al migrarse.
- Pruebas de almacenamiento y Dropbox simulado cubren la compatibilidad, el historial de varias revisiones, validación de fecha y reemplazo de la Ficha técnica.

## 0.4.25 · 9 de diciembre de 2026

- El formulario de **Generar informe** abre con **Compacto** y **Vertical (A4)** preseleccionados; se mantienen las opciones Formal y Horizontal.
- Al cerrar el flujo del informe se borra la selección manual de artículos: al volver a abrir, el desplegable muestra **Todos los artículos**. Volver a filtros desde la tabla o la vista previa sigue conservando la selección durante el mismo flujo.
- El cambio solo afecta a la interfaz y a los valores iniciales; no modifica el esquema XLSX 1.2 ni los datos de Dropbox.

## 0.4.24 · 9 de diciembre de 2026

- Sustituido el texto libre del informe por un selector de artículos de solo lectura y un botón **Elegir artículos**.
- El botón abre una tabla modal de artículos que respetan localización, tipo y estado; cada fila tiene una casilla. Al aplicar la selección, sus nombres quedan disponibles en un desplegable y el informe incluye solo esos registros. Si no se selecciona ninguno, se incluyen todos los artículos que cumplan los demás filtros.
- Se conserva la selección al volver a los filtros. No cambia el esquema XLSX 1.2 ni modifica Dropbox o los datos.

## 0.4.23 · 9 de diciembre de 2026

- Ajustado el modo **Compacto**: ahora también lista cada herramienta individual en una fila breve con código, nombre, localización y estado. Omite marca/modelo/serie, responsable y fechas, y mantiene los materiales por localización con sus totales.
- El cambio aclara el contenido compacto sin alterar el modo **Formal y completo** ni los filtros elegidos.
- No cambia el esquema XLSX 1.2 ni modifica Dropbox o los datos.

## 0.4.22 · 9 de diciembre de 2026

- Añadida la opción para generar el informe en páginas A4 **Vertical** o **Horizontal**. La orientación predeterminada sigue siendo horizontal; la elección se conserva al volver a los filtros y se aplica a la vista previa y al PDF/impresión.
- El modo vertical usa una hoja más estrecha y ajusta las tablas para mantener sus columnas dentro de la página; puede necesitar más páginas.
- No cambia el esquema XLSX 1.2 ni modifica Dropbox o los datos.

## 0.4.21 · 9 de diciembre de 2026

- Ajustada la vista previa adaptable: el modal puede aprovechar pantallas de escritorio; en iPad la hoja se contrae al ancho disponible, con tablas de ancho fijo y texto envolvente para evitar columnas cortadas.
- Cambiado a negro el texto gris del informe para mejorar el contraste en pantalla e impresión.
- Añadidos botones de opción para elegir **Formal y completo** o **Compacto**. El compacto omite el listado detallado de herramientas individuales y conserva el resumen y los materiales desglosados por localización con sus totales.
- No cambia el esquema XLSX 1.2 ni modifica Dropbox o los datos.

## 0.4.20 · 9 de diciembre de 2026

- Separado el informe en dos pantallas modales: primero se eligen los filtros; después se abre un modal independiente a pantalla completa con la vista previa final.
- Desde la vista previa se puede **Imprimir / Guardar PDF** o volver a los filtros conservados. Cerrar el modal limpia el documento temporal de impresión.
- La revisión mantiene el informe de solo lectura, el esquema XLSX 1.2 y la actualización de PWA incorporada en 0.4.19; no modifica Dropbox ni los datos.

## 0.4.19 · 9 de diciembre de 2026

- Corregida la transición de actualización de la PWA instalada: comprueba el service worker al arrancar, salta la caché HTTP para el propio script y recarga la interfaz una vez que el nuevo controlador toma el control (sin interrumpir la carga inicial).
- Versionadas las URL de los recursos estáticos y precargados con una solicitud que evita respuestas HTTP antiguas; la nueva caché solo se activa tras descargar el shell completo y elimina únicamente las cachés anteriores de ObraStock.
- Añadidas pruebas para el versionado y la recarga al actualizar. No cambia el XLSX 1.2 ni modifica los datos, la autorización o los ajustes locales.

## 0.4.18 · 9 de diciembre de 2026

- Añadido en **Inventario** el botón **Generar informe**, que abre filtros independientes de búsqueda, localización, tipo de control y estado, sincroniza una vista previa del estado actual y permite imprimir o guardar como PDF desde el navegador.
- El informe formal incluye fecha de emisión, criterios aplicados, resumen, herramientas individuales con ubicación/estado/responsable/fechas, y materiales por cantidad desglosados por localización con su total dentro de los filtros elegidos. Añade espacios para firmas y numeración de página; usa una composición A4 horizontal.
- La operación es de solo lectura: no modifica el XLSX ni cambia el esquema 1.2. Se añade cobertura de pruebas para filtros independientes, desgloses y totales por unidad/localización, impresión y estructura del informe.

## 0.4.17 · 9 de diciembre de 2026

- En **Clientes**, las fichas inactivas ahora ofrecen **Eliminar** además de Reactivar. Un cliente activo debe desactivarse primero; la interfaz confirma la operación y el almacenamiento también la bloquea si sigue activo.
- Eliminar quita únicamente la ficha del cliente y desvincula su identificador de las localizaciones. Conserva las obras/localizaciones, herramientas, movimientos y todo su historial; el nombre y CIF/NIF copiados quedan como datos históricos, usando los de la ficha eliminada solo si falta alguna copia.
- Al editar una localización sin cliente asociado, el histórico se conserva por defecto y se puede quitar expresamente desde el formulario o sustituir vinculando otro cliente.
- Pruebas verifican el rechazo de clientes activos, la conservación de copias históricas y movimientos tras guardar/leer el XLSX. No cambia el esquema XLSX 1.2.

## 0.4.16 · 9 de diciembre de 2026

- Añadida la acción **Eliminar** para artículos inactivos del Inventario, con confirmación. Borra la ficha, todos sus movimientos y referencias de adjuntos en el XLSX; tras guardar con control de revisión, intenta borrar los archivos físicos vinculados en Dropbox. Un archivo compartido por otra ficha se conserva y los fallos de limpieza se informan.
- Añadido en **Configuración** el reinicio completo de la base, protegido por casilla y confirmación. Vacía Clientes, Localizaciones, Herramientas, Movimientos, Adjuntos y notas de importación; conserva hojas/encabezados, conexión, preferencias locales y copias existentes.
- El reinicio borra todos los archivos de la carpeta de adjuntos configurada, incluidos huérfanos y archivos en subcarpetas. Protege la ruta raíz, el libro y las copias; respeta la política automática de copias y no aplica la retención durante el reinicio para no borrar copias preexistentes. Si la revisión del libro cambia durante la limpieza, se detiene antes de borrar más archivos.
- Pruebas de almacenamiento y Dropbox simulado cubren eliminación, limpieza recursiva, preservación de copias, rutas inseguras y conflictos de revisión. No se requiere migrar el esquema XLSX 1.2.

## 0.4.15 · 9 de diciembre de 2026

- Añadido en **Configuración** el botón **Limpiar caché de ObraStock y recargar**. Comprueba la conexión y si hay una actualización, reconstruye únicamente la caché propia de la PWA y vuelve a cargarla. No borra la caché general del navegador, datos o adjuntos de Dropbox ni preferencias locales; requiere Internet.
- El service worker limpia solo cachés con el prefijo de ObraStock, sin eliminar cachés de otros sitios alojados en el mismo origen.

## 0.4.14 · 9 de diciembre de 2026

- Eliminado de **Resumen** e **Inventario** el aviso amarillo «Antes de empezar: algunos datos de origen necesitan revisión». Solo se retira su presentación en esas pantallas; las notas de importación se conservan en el XLSX.

## 0.4.13 · 9 de diciembre de 2026

- Las localizaciones inactivas incluyen la acción **Eliminar** además de Editar y Reactivar. Antes de borrar, ObraStock advierte que también se eliminarán todos los movimientos cuyo origen o destino sea esa localización y que esto puede alterar el historial o las ubicaciones calculadas.
- La operación está protegida en almacenamiento: no permite eliminar una localización activa y devuelve el número de movimientos asociados eliminados.

## 0.4.12 · 9 de diciembre de 2026

- La página Localizaciones sustituye las tarjetas por una tabla con búsqueda y filtro de estado; ordena primero Almacén, después Taller y luego Obras y otros lugares.
- Doble clic en ordenador o un toque en móvil/tablet abre una ventana casi a pantalla completa con el contenido actual de la localización, sincronizado al abrir y sin mostrar movimientos históricos.
- La tabla mantiene las acciones de edición y desactivación/reactivación; la vista de contenido muestra herramientas individuales, existencias agrupadas, responsables y devoluciones previstas.
- Cada localización puede guardar un enlace HTTPS de Google Maps: se muestra como enlace que abre una pestaña nueva y, al editarla, incluye un botón pequeño para copiar la URL y compartirla.
- El esquema XLSX pasa a 1.2 para añadir `maps_url`; los libros anteriores siguen siendo compatibles y se amplían al guardarlos.

## 0.4.11 · 9 de diciembre de 2026

- Añadida una cartera de clientes con razón social/nombre, CIF/NIF, dirección, código postal, municipio, provincia, teléfono, email, contacto y observaciones; permite buscar, crear, editar, desactivar y reactivar.
- Las localizaciones se pueden vincular o desvincular de un cliente al crearlas y editarlas. La ficha muestra el nombre y CIF/NIF, y mantiene la asociación si el cliente se desactiva.
- El selector de cliente en la ficha de localización filtra una tabla: doble clic en ordenador, un toque en móvil/tablet y soporte por teclado.
- Los libros anteriores siguen siendo válidos: la primera escritura añade la hoja `Clientes` y las columnas opcionales de cliente en `Localizaciones`.
- Pruebas ampliadas para clientes, asociaciones, persistencia XLSX y migración compatible de Dropbox.

## 0.4.10 · 9 de diciembre de 2026

- Corregido el guardado de respuestas en el service worker: ahora se clonan antes de iniciar la escritura asíncrona en caché, evitando el error «Response body is already used».
- Añadido el metadato estándar `mobile-web-app-capable` junto al de Apple para quitar el aviso de compatibilidad de Chrome.
- Añadida una prueba sintética que reproduce una escritura de caché demorada y comprueba que la respuesta original llega intacta al navegador.

## 0.4.9 · 9 de diciembre de 2026

- Las imágenes y los PDF adjuntos se muestran en una vista previa a pantalla completa superpuesta a la app; al cerrarla, se vuelve a la ficha o al formulario que estaba abierto.
- Añadido un botón de descarga explícito en la vista previa. La apertura obtiene el archivo desde Dropbox y lo presenta como imagen o PDF local, sin abrir la URL temporal de Dropbox ni descargarlo inmediatamente.
- La vista previa cubre tanto los adjuntos de la ficha como los enlaces de los formularios de edición.
- Pruebas sintéticas ampliadas para comprobar la descarga byte a byte de adjuntos desde Dropbox.

## 0.4.8 · 9 de diciembre de 2026

- La barra indeterminada ahora permanece visible en la parte superior durante la sincronización y cualquier escritura en Dropbox: guardado del libro, subida de adjuntos, creación de un libro y copias. Se mantiene activa durante los reintentos y se oculta al terminar, incluso si falla.
- Los diálogos de ficha usan un área de desplazamiento independiente para el contenido y el historial; los botones de acción quedan en un pie fijo, fuera del carril del scroll.
- Pruebas ampliadas para comprobar el progreso durante los guardados y la subida de adjuntos.

## 0.4.7 · 9 de diciembre de 2026

- Diagnóstico de errores HTTP 409 de Dropbox con la operación y la ruta implicadas, en lugar de mostrar un mensaje genérico para todos los conflictos.
- Creación de carpetas idempotente: un conflicto solo se considera «carpeta ya existente» cuando Dropbox confirma que la ruta corresponde realmente a una carpeta.
- Al editar una ficha, si cambia la revisión del XLSX durante la escritura, ObraStock sincroniza y reintenta una sola vez únicamente cuando los campos de esa misma ficha no han cambiado en remoto. Si detecta una edición simultánea de la ficha, no la sobrescribe.
- Al subir un adjunto, sincroniza y vuelve a intentar una sola vez el vínculo en el XLSX únicamente cuando el hueco de ese adjunto sigue intacto. Si no puede guardar el vínculo y confirma que no se escribió, elimina el archivo nuevo no vinculado.
- Barra animada indeterminada en la cabecera mientras se crea una copia manual o automática; se detiene también si falla la operación.
- Pruebas sintéticas añadidas para conflictos de revisión, colisión de carpeta, reintento seguro de adjuntos y progreso en éxito y error. No contactan con Dropbox real.

El libro XLSX sigue siendo la fuente de datos. Esta actualización no incluye inventario, tokens, credenciales ni archivos privados de Dropbox.
