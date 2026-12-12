# ObraStock PWA 0.4.17

Aplicación estática e instalable para inventario de herramientas, clientes y localizaciones. Cada instalación se ejecuta por separado en el iPad y el Mac; ambas se conectan directamente a Dropbox y comparten el libro XLSX y los adjuntos. No requiere mantener el Mac como servidor.

La versión 0.4.17 añade la eliminación confirmada de clientes inactivos: solo se quita la ficha, se desvinculan las localizaciones y se conserva su historial junto con el nombre y CIF/NIF como datos históricos. Los clientes activos deben desactivarse primero. No cambia el esquema XLSX 1.2. También incluye las funciones de la 0.4.16: eliminación de artículos inactivos y reinicio completo de la base, protegido por confirmación y limpieza de adjuntos. El reinicio conserva las copias de seguridad existentes. Consulta [`CHANGELOG.md`](CHANGELOG.md) para el detalle.

- **Datos de la cuenta:** Dropbox, dentro de la carpeta privada de la aplicación. El código publicado no incluye datos, adjuntos, tokens ni App Key.
- **Compatibilidad:** requiere HTTPS para OAuth y para instalar la PWA.
- **Primeros pasos:** consulta [`LEEME.md`](LEEME.md).
- **Publicación pública y registro PKCE de Dropbox:** consulta [`PUBLICAR.md`](PUBLICAR.md).
- **Pruebas locales:** consulta `tests/`; usan datos sintéticos y no contactan con Dropbox.

La versión preparada documenta una carpeta App Folder `ObraStockManolo` y el archivo `/Modelo_inventario.xlsx` relativo a esa carpeta. Registra la aplicación con los permisos indicados en `PUBLICAR.md` y usa la URL de retorno que muestra Configuración. No pongas secretos ni tokens en el repositorio.

## Licencias

El código de ObraStock se ofrece bajo **GNU AGPL v3 o cualquier versión posterior** (`AGPL-3.0-or-later`). Al publicar una versión modificada accesible por red, ofrece a sus usuarios acceso gratuito al código fuente correspondiente. El aviso y los enlaces están en la página **Código y licencia** de la app. La licencia no cubre el inventario, los adjuntos, OAuth ni otros datos de Dropbox. El componente SheetJS incluido en `vendor/` conserva su licencia independiente Apache 2.0; consulta `COPYRIGHT` y `vendor/SHEETJS-LICENSE.txt`.
