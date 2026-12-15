# Publicar ObraStock en GitHub Pages y configurar Dropbox

## 1. Publicar el código en un repositorio propio

Este paquete es una web estática: no requiere servidor de aplicación, Python ni base de datos. Se puede guardar en un repositorio **público** (por ejemplo, GitHub) y activar GitHub Pages. Publica el contenido de esta carpeta como sitio; conserva las rutas relativas, `vendor/`, iconos, `manifest.webmanifest` y `sw.js`.

### Preparar una instalación para 0.4.31

Sustituye el contenido publicado por todos los archivos de este paquete, conservando las rutas relativas, incluida la carpeta `vendor/`; no publiques solo `index.html`. Si GitHub Pages y Dropbox ya están configurados, no vuelvas a configurar OAuth ni cambies la App Key. Espera a que termine el despliegue y abre ObraStock desde el icono instalado. La aplicación comprueba el service worker al arrancar y debe recargarse una vez si activa una versión nueva, después de completar la carga inicial. La 0.4.31 permite revertir salidas de stock desde la ficha de material, conserva intactas las filas originales y registra cada corrección con `movement_type = Revertido` y `reversal_of_movement_id`. El esquema XLSX pasa de 1.3 a 1.4; los libros antiguos siguen siendo legibles y, antes de la primera escritura que los migre, ObraStock crea una copia completa de seguridad incluso si las copias automáticas están desactivadas. La subida del libro sigue protegida por la revisión estricta de Dropbox. La 0.4.30 retiró las dos exportaciones CSV; se mantienen las copias y los informes imprimibles.

Antes de guardar el libro compartido en formato 1.4, actualiza y recarga ObraStock en todos los dispositivos que lo usan. Un cliente antiguo puede no conservar columnas que desconoce. La preparación y las pruebas de este paquete no accedieron a Dropbox real ni modificaron el libro alojado.

Si el cambio visual no aparece tras abrir la versión publicada, usa **Configuración → Limpiar caché de ObraStock y recargar** con Internet. La acción borra únicamente cachés que empiezan por `obrastock-pwa-`, descarga el shell completo antes de sustituir la caché activa y no toca los datos de Dropbox ni las cachés de otras aplicaciones del mismo origen. Si persiste, anota el dispositivo, sistema operativo, navegador y URL publicada para reproducir el caso.

La 0.4.28 conserva las pestañas **Datos**, **Revisiones** y **Localizaciones y movimientos**, perfila las pestañas inactivas y mantiene las tablas compactas con desplazamiento propio y cabecera fija, además de **Previsualizar** para cada revisión. Añade **Editar** para corregir la fecha y, opcionalmente, reemplazar el PDF; si no se selecciona otro, conserva el actual. **Eliminar** pide confirmación y solo borra el PDF de Dropbox después de guardar el XLSX y comprobar que ninguna otra fila lo referencia. Si la misma revisión cambió en Dropbox, la app detiene la operación para no pisar el cambio. Se mantiene el esquema 1.3 y las funciones de la 0.4.26: Ficha técnica PDF vigente reemplazable e historial de revisiones con fecha obligatoria. La columna `performed_date` de `Adjuntos` pertenece a la migración 1.3 de 0.4.26; la 0.4.28 no necesitó otra migración.

**Licencia del proyecto:** el código de ObraStock se ofrece bajo `AGPL-3.0-or-later`. El paquete incluye el texto oficial en `LICENSE`, el aviso en `COPYRIGHT` y una página `source.html` enlazada desde la interfaz. La licencia de SheetJS que está en `vendor/` sigue siendo Apache 2.0 y conserva su aviso independiente. La AGPL cubre el software, no el inventario privado, los adjuntos ni los tokens de Dropbox.

Antes de publicar, verifica que el repositorio solo contenga el código de esta carpeta. No añadas la antigua SQLite, exportaciones de inventario, adjuntos, tokens ni archivos de configuración personal. Comprueba también el contenido con `git status` antes de hacer el primer push.

Con GitHub Pages puedes publicar desde una rama/carpeta o mediante GitHub Actions. En *Settings → Pages*, selecciona el origen de publicación y espera a que Pages muestre la URL HTTPS. También se puede usar otro alojamiento estático gratuito que sirva HTTPS y permita que la página invoque la API de Dropbox.

## 2. Registrar una aplicación de Dropbox

En la consola de aplicaciones de Dropbox, crea una aplicación y configura:

- **Access type:** `App folder`.
- **Nombre:** `ObraStockManolo` (o el nombre que decidas; debe corresponder con la carpeta que se preparó en Dropbox).
- **Permisos mínimos:** `account_info.read`, `files.metadata.read`, `files.metadata.write`, `files.content.read` y `files.content.write`.
- Activa el flujo **OAuth 2** y usa **Authorization Code + PKCE** para el cliente web. No uses ni incrustes un client secret.
- Copia la **App key** (es el identificador público de la app) y guárdala en Configuración de la PWA, no como token ni como secreto del repositorio.

Después de desplegar el sitio, abre Configuración en la PWA y copia el valor que muestra **URL de retorno OAuth**. Añádelo, carácter por carácter, a la lista de redirect URIs de la consola de Dropbox. La app elimina la query y el fragmento al calcular esa dirección. Si la consola no admite una ruta de GitHub Pages concreta, cambia a un host estático que sí la acepte; **no cambies la validación PKCE por un token permanente**.

Si registras una app con otro nombre, revisa la ubicación App Folder correspondiente. La carpeta de datos ya creada es `/Apps/ObraStockManolo/`, con el libro `/Modelo_inventario.xlsx` relativo a dicha raíz. No crees una aplicación distinta para cada dispositivo: configura la misma App Key y el mismo Dropbox en ambos.

## 3. Preparar iPad y Mac

1. Abre el sitio HTTPS en el dispositivo.
2. En Configuración, establece App Key, ruta `/Modelo_inventario.xlsx`, carpeta de adjuntos `/Adjuntos` y carpeta de copias `/Copias_de_seguridad`.
3. Guarda, selecciona **Conectar con Dropbox** e inicia sesión con la cuenta común.
4. Comprueba que aparezca la cuenta y que se carguen 4 localizaciones, 20 fichas y 24 movimientos.
5. Repite en el otro dispositivo. Añade el sitio a la pantalla de inicio del iPad y al Dock del Mac si lo deseas.

## 4. Copias de seguridad y pruebas

Las opciones de copia se configuran por dispositivo, pero las copias se almacenan en el Dropbox de la App Folder. Los valores iniciales acordados son copia diaria y retención de 10; se crea al primer cambio que se guarde cada día, solo mientras el dispositivo está abierto y conectado. Una aplicación web no puede ejecutar un calendario de fondo fiable en iOS. Al superar diez copias se borran las más antiguas. Prueba una copia manual antes de usar el inventario en producción.

Las pruebas locales (sin OAuth real) se ejecutan con:

```bash
node --check app.js
node --check storage.js
node --check sw.js
node tests/test_storage.cjs
node tests/test_dropbox_store.cjs
node tests/test_csv_export_removal.cjs
node tests/test_service_worker.cjs
node tests/test_import_notice.cjs
node tests/test_cache_refresh.cjs
node tests/test_destructive_actions_ui.cjs
node tests/test_technical_sheet_reviews_ui.cjs
node tests/test_stock_exit_reversal_ui.cjs
node tests/test_inventory_report.cjs
node tests/test_pwa_update_lifecycle.cjs
```

Las pruebas de `tests/` usan datos sintéticos y un Dropbox simulado. No demuestran que tu App Key, URI de retorno, permisos o conexión real estén configurados correctamente. Haz la primera prueba de cambio con una copia de seguridad manual habilitada y comprueba después el libro y la carpeta de copias en Dropbox.
