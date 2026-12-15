# ObraStock PWA 0.4.31 · guía rápida

## Qué cambia

Esta versión es una **aplicación web instalable e independiente en cada dispositivo**. Ya no necesita que el Mac actúe como servidor: el iPad y el Mac abren su propia instalación y cada uno se conecta directamente a Dropbox. El libro XLSX de Dropbox es la base compartida; usad solo un dispositivo a la vez.

- En 0.4.31, abre una ficha de material y entra en **Localizaciones y movimientos**. Marca **Seleccionar salidas para revertir**; solo aparecen casillas en las salidas de stock que aún no se han revertido. El botón **Revertir** solo se muestra mientras esa pestaña está activa y vuelve a ocultarse al cambiar a otra; se habilita al marcar una o varias salidas. Al confirmar, se añade una fila por salida con tipo **Revertido** y la misma cantidad. En la tabla se muestra **Salida de stock** como origen y la localización original como destino; la salida original no se modifica y los identificadores de localización siguen vacíos en el extremo de salida. Las entradas, traslados y otros movimientos no se pueden revertir desde este control.
- En 0.4.31, las tablas muestran **Salida de stock** en rojo como destino de la salida y como origen visible de su reversión; **Revertido** lleva un resaltado amarillento. Son etiquetas visuales: `to_location_id` de la salida y `from_location_id` de la reversión siguen vacíos; no se crea ninguna localización ficticia ni cambia el cálculo del stock. La nueva columna `Movimientos.reversal_of_movement_id` identifica qué salida corrige cada fila. El esquema pasa a 1.4; los libros 1.3 siguen siendo legibles y, en la primera escritura, se crea una copia completa antes de migrarlos. La migración respeta la revisión estricta de Dropbox.
- En 0.4.30 se retiraron **Exportar CSV** de Inventario y **Exportar historial** de Movimientos, junto con el código que generaba esas descargas. Se conservan los informes y las copias de seguridad.
- En 0.4.29, los formularios para crear y editar fichas tienen dos pestañas: **Datos** y **Documentación e imágenes**. Puedes seleccionar los archivos antes de crear la ficha; al guardarla, primero se crea el registro y después se suben los adjuntos vinculados a Dropbox. **Añadir revisión periódica en PDF** aparece resaltado en la pestaña documental.
- En 0.4.28, las pestañas inactivas quedan perfiladas. En cada revisión puedes **Editar** su fecha y mantener o sustituir opcionalmente el PDF; **Eliminar** pide confirmación, guarda el XLSX con control estricto de revisión y borra el archivo de Dropbox solo después del guardado y si ya no está referenciado. Si la misma revisión cambió remotamente, la app detiene la operación; los PDF compartidos se conservan. Se mantiene XLSX 1.3, sin migración.
- Las fichas se dividen en pestañas independientes **Datos**, **Revisiones** y **Localizaciones y movimientos**. Cada historial se consulta en una tabla compacta con desplazamiento propio y cabecera fija; cada revisión ofrece **Previsualizar** en el visor PDF.
- En las fichas individuales, **Ficha técnica PDF vigente** guarda un único documento que se puede reemplazar. **Historial de revisiones** admite cualquier cantidad de PDFs; cada revisión requiere la fecha en que se realizó, se conserva al añadir las siguientes y se puede abrir en el visor PDF existente. No calcula vencimientos ni envía avisos de revisión.

- Libro activo preparado en Dropbox: `/Apps/ObraStockManolo/Modelo_inventario.xlsx`.
- Se han importado **4 localizaciones, 20 fichas y 24 movimientos** desde una copia de la base SQLite anterior. El archivo SQLite original no se modificó.
- La página **Clientes** permite buscar, crear y editar clientes, además de desactivar y reactivar sus fichas. También puedes **Eliminar** una ficha inactiva: primero hay que desactivarla. La eliminación no borra obras/localizaciones ni movimientos; quita la asociación y conserva el nombre y CIF/NIF como datos históricos. Al editar una localización, puedes quitar ese histórico expresamente o vincular otro cliente.
- En **Inventario**, **Generar informe** abre un modal con filtros de localización, tipo de control y estado (por defecto, activos), y opciones para el formato **Formal y completo** o **Compacto** (inicialmente preseleccionado) y la orientación **Vertical (A4)** (inicialmente preseleccionada) u **Horizontal (A4)**. El campo de artículos no admite escritura: déjalo sin selección para incluir todos los artículos que cumplan esos filtros, o pulsa **Elegir artículos** para abrir una tabla modal con casillas. Al aplicar, los artículos elegidos aparecen en un desplegable y solo ellos se incluyen; la selección se conserva al volver a filtros dentro del flujo. Si cierras la ventana del informe, la selección manual se borra y el desplegable vuelve a **Todos los artículos**. Compacto muestra cada herramienta individual en una fila breve (código, nombre, localización y estado) y mantiene materiales por localización con totales; formal incluye el detalle completo. Vertical puede necesitar más páginas. La vista previa se abre en un segundo modal, se adapta a orientación y pantalla, y desde ahí puedes **Imprimir / Guardar PDF**. Es de solo lectura y no modifica el libro ni su esquema.
- En los formularios de creación y edición de localizaciones puedes buscar un cliente en la tabla y vincularlo; usa doble clic en ordenador o un toque en móvil/tablet. La ficha muestra el nombre y CIF/NIF. La asociación puede cambiarse o quitarse después.
- **Localizaciones** usa una tabla buscable, ordenada por tipo (Almacén, Taller, Obras y otros). Al hacer doble clic en ordenador o tocar una fila en móvil/tablet, se abre una vista a pantalla completa con el contenido actual sincronizado, sin historial. Desde la tabla puedes editar, desactivar o reactivar; también eliminar una localización inactiva tras confirmar que se borrarán sus movimientos vinculados.
- En la versión 0.4.14 ya no se muestra el aviso amarillo de revisión de datos de origen en Resumen e Inventario. Las notas de importación se conservan en el libro; solo se oculta el aviso.
- En 0.4.19, la PWA instalada comprueba el service worker al abrir. Si hay una actualización, la activa y recarga la interfaz cuando termina el arranque. Los recursos del shell llevan versión y se descargan saltándose la caché HTTP para evitar combinar el HTML nuevo con JavaScript anterior.
- En Configuración, **Limpiar caché de ObraStock y recargar** fuerza una comprobación del service worker y renueva solo la caché propia de la PWA. Requiere Internet; no borra la caché general del navegador, el libro, los adjuntos ni los ajustes locales.
- En **Inventario**, al filtrar por inactivos, **Eliminar** borra una ficha con confirmación, sus movimientos y referencias de adjuntos. Después de guardar el XLSX, intenta borrar los archivos vinculados en Dropbox; los archivos aún compartidos por otra ficha se conservan.
- **Configuración → Reiniciar base de datos** exige marcar una casilla y confirmar otra vez. Vacía las filas de las hojas de datos y las notas de importación, y borra todos los archivos dentro de la carpeta de adjuntos configurada, también los no vinculados en el XLSX y los que estén en subcarpetas. Conserva las hojas/encabezados, conexión, preferencias locales y copias existentes. Por seguridad, la ruta de adjuntos no puede ser `/` ni coincidir o solaparse con la del libro o la carpeta de copias. Si la limpieza no se completa, la app lo informa y permite reintentar.
- En el formulario de localización puedes pegar un enlace HTTPS de Google Maps. En la tabla aparece **Ver en Google Maps**, que abre otra pestaña; al editar, el botón **Copiar** copia la dirección para compartirla.
- El libro utiliza las hojas `Control`, `Clientes`, `Localizaciones`, `Herramientas`, `Movimientos` y `Adjuntos`. El esquema actual es 1.4: mantiene `Localizaciones.maps_url` y `Adjuntos.performed_date`, y añade `Movimientos.reversal_of_movement_id`. Los libros 1.3 y anteriores que no tienen esta columna siguen leyéndose; la primera escritura crea una copia completa y añade la columna sin perder movimientos.
- El programa y sus archivos estáticos no contienen el inventario. El código puede estar en un repositorio público; los datos y las autorizaciones permanecen en Dropbox y en cada navegador.

## Antes de usarla

1. Publica los archivos de este paquete en una web HTTPS. Consulta `PUBLICAR.md`.
2. Registra **una sola aplicación de Dropbox** llamada `ObraStockManolo`, con acceso **App Folder** y PKCE. No uses la contraseña de Dropbox ni un secreto de cliente dentro del código.
3. En el apartado **Configuración**, copia la App Key, guarda y pulsa **Conectar con Dropbox**. La pantalla de configuración muestra la URL de retorno que hay que registrar en Dropbox.
4. Repite la App Key y la autorización en cada dispositivo. La configuración, el tema, la contraseña local y el permiso OAuth se guardan por separado en el iPad y en el Mac.
5. Para instalarla en el iPad, abre la dirección publicada en Safari y usa **Compartir → Añadir a pantalla de inicio**. En el Mac, usa la opción del navegador para instalar/añadir la web al Dock.

El libro ya está en la carpeta de aplicación de Dropbox que corresponde a `ObraStockManolo`. Con el permiso App Folder, la ruta que se introduce en Configuración es `/Modelo_inventario.xlsx` (la ruta API es relativa a esa carpeta). La app crea `Adjuntos` y `Copias_de_seguridad` cuando se necesitan.

## Uso y sincronización

- Al abrir, la app descarga el libro desde Dropbox. Cada cambio se sube al momento.
- Antes de guardar se comprueba la revisión del libro. Si Dropbox la cambia justo durante la escritura, ObraStock sincroniza y solo reintenta automáticamente cuando puede conservar los cambios remotos sin pisar ediciones simultáneas en los mismos campos. Si la ficha también cambió, detiene el guardado y pide volver a abrirla para revisar los datos actuales.
- Al guardar un adjunto, si cambia el libro durante la escritura, ObraStock sincroniza e intenta vincularlo una vez solo si ese hueco sigue intacto. La Ficha técnica reemplaza su documento anterior solo después de guardar con éxito; las revisiones se añaden como filas nuevas y nunca sustituyen otras fechas.
- La barra verde animada aparece mientras ObraStock sincroniza y guarda cambios en Dropbox, sube un adjunto, crea un libro o genera una copia. Es indeterminada; no representa un porcentaje.
- En las fichas, los botones de acción quedan en el pie fijo del diálogo. Los historiales de Revisiones y Localizaciones y movimientos tienen desplazamiento propio y cabecera fija; en móvil, la tabla de movimientos permite desplazamiento horizontal.
- Los manuales, la Ficha técnica, cada PDF de revisión y las imágenes se abren en la vista previa a pantalla completa ya existente, con descarga opcional; al cerrar, vuelves a la app tal como estaba.
- No editéis el Excel con Numbers o Excel mientras la aplicación lo está usando. Cerrad o sincronizad un dispositivo antes de pasar al otro.
- Se necesita Internet para consultar o guardar la base compartida. La app puede recordar su interfaz sin conexión, pero no promete edición offline ni sincronización aplazada.
- Los adjuntos se suben a Dropbox con un nombre único y quedan referenciados en la hoja `Adjuntos`. Si el guardado del libro se rechaza, la app limpia el archivo sin vincular cuando puede confirmar que no se guardó.

## Configuración por dispositivo

En **Configuración** puedes:

- guardar la App Key, la ruta del libro y la carpeta de adjuntos;
- conectar o desconectar Dropbox solo en ese dispositivo, o sincronizar de nuevo;
- elegir tema claro u oscuro;
- activar, cambiar o quitar una contraseña local;
- elegir copias manuales, antes de cada cambio, diarias o semanales, su carpeta y cuántas conservar;
- reiniciar la base con una confirmación adicional, respetando la política de copia configurada y sin aplicar la limpieza de retención durante ese reinicio para conservar las copias que ya existían.

Valores iniciales acordados: **copia diaria y conservar las últimas 10**. La copia diaria se crea al guardar el primer cambio del día, mientras la app está abierta y conectada; si el libro no cambia ese día, no se genera. En los guardados normales, al superar diez copias se eliminan las más antiguas. Incluye una copia del libro y los adjuntos vinculados. No es un proceso programado cuando la PWA está cerrada o suspendida. Puedes cambiar la política y el límite en Configuración; esos ajustes siguen siendo independientes por dispositivo.

La contraseña local es opcional y se guarda como verificador PBKDF2; bloquea la interfaz de esa instalación tras 30 minutos de inactividad. **No cifra los archivos de Dropbox ni sustituye la protección de la cuenta o del dispositivo.** La autorización y los tokens OAuth también quedan almacenados en el navegador de ese dispositivo; no se suben al repositorio ni al libro.

## Licencia y auditoría

El código de ObraStock se distribuye bajo **GNU AGPL v3 o cualquier versión posterior**. Si alguien publica una versión modificada para que otras personas la usen por red, debe ofrecer a esos usuarios acceso gratuito al código fuente correspondiente. No exige enviar cambios al repositorio original ni garantiza que una copia modificada sea segura: conviene revisar la fuente antes de instalarla. La interfaz incluye una página **Código y licencia** con los archivos fuente de la versión publicada.

La licencia cubre el software, no el inventario privado de Dropbox, los adjuntos, los tokens OAuth ni los datos de las cuentas. SheetJS Community Edition en `vendor/` mantiene su licencia independiente Apache 2.0. Texto de la licencia del proyecto: `LICENSE`; avisos y alcance: `COPYRIGHT`.

## Archivos

- `index.html`, `app.js`, `storage.js`, `style.css`, `settings.css`: interfaz y conexión directa con Dropbox mediante OAuth PKCE.
- `source.html`, `LICENSE`, `COPYRIGHT`: página pública de código/licencia y avisos del proyecto.
- `vendor/xlsx.full.min.js`: lector/escritor XLSX incluido localmente (SheetJS Community Edition; licencia en `vendor/SHEETJS-LICENSE.txt`).
- `sw.js`, `manifest.webmanifest`, iconos: instalación PWA y caché de la interfaz.
- `tests/`: pruebas con hojas ficticias; no incluye el inventario real.
- `PUBLICAR.md`: pasos de publicación HTTPS y registro de Dropbox.
