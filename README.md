# ObraStock PWA 0.4.31

Aplicación estática e instalable para inventario de herramientas, clientes y localizaciones. Cada instalación se ejecuta por separado en el iPad y el Mac; ambas se conectan directamente a Dropbox y comparten el libro XLSX y los adjuntos. No requiere mantener el Mac como servidor.

La 0.4.31 permite revertir una o varias **salidas de stock** desde la pestaña **Localizaciones y movimientos** de la ficha: se seleccionan solo salidas pendientes, se conserva cada fila original y se añade un movimiento **Revertido** con la misma cantidad de vuelta al origen. La columna `reversal_of_movement_id` vincula la corrección con la salida y evita revertirla otra vez. En las tablas, **Salida de stock** aparece en rojo como destino de la salida y como origen visible de su reversión; **Revertido** se resalta en amarillo. Son etiquetas visuales: los identificadores de localización siguen vacíos en el extremo que representa la salida, sin inventar una ubicación ni alterar el cálculo de stock. El esquema XLSX pasa de 1.3 a 1.4; los libros 1.3 siguen siendo legibles y, en el primer guardado de un libro antiguo, la app crea una copia completa de seguridad antes de migrarlo y conserva el control estricto de revisión de Dropbox.

La 0.4.30 retiró los botones de exportación CSV de **Inventario** y **Movimientos**, junto con el código dedicado a esas descargas. La 0.4.29 organizó los formularios de alta y edición en las pestañas **Datos** y **Documentación e imágenes**; puedes elegir archivos antes de crear la ficha, y al guardarla primero se crea el registro y después se suben sus adjuntos a Dropbox. **Añadir revisión periódica en PDF** queda resaltado. Consulta [`CHANGELOG.md`](CHANGELOG.md) para el detalle.

- **Datos de la cuenta:** Dropbox, dentro de la carpeta privada de la aplicación. El código publicado no incluye datos, adjuntos, tokens ni App Key.
- **Compatibilidad:** requiere HTTPS para OAuth y para instalar la PWA.
- **Primeros pasos:** consulta [`LEEME.md`](LEEME.md).
- **Publicación pública y registro PKCE de Dropbox:** consulta [`PUBLICAR.md`](PUBLICAR.md).
- **Pruebas locales:** consulta `tests/`; usan datos sintéticos y no contactan con Dropbox.

La versión preparada documenta una carpeta App Folder `ObraStockManolo` y el archivo `/Modelo_inventario.xlsx` relativo a esa carpeta. Registra la aplicación con los permisos indicados en `PUBLICAR.md` y usa la URL de retorno que muestra Configuración. No pongas secretos ni tokens en el repositorio.

## Licencias

El código de ObraStock se ofrece bajo **GNU AGPL v3 o cualquier versión posterior** (`AGPL-3.0-or-later`). Al publicar una versión modificada accesible por red, ofrece a sus usuarios acceso gratuito al código fuente correspondiente. El aviso y los enlaces están en la página **Código y licencia** de la app. La licencia no cubre el inventario, los adjuntos, OAuth ni otros datos de Dropbox. El componente SheetJS incluido en `vendor/` conserva su licencia independiente Apache 2.0; consulta `COPYRIGHT` y `vendor/SHEETJS-LICENSE.txt`.
