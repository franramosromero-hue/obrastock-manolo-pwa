# Publicar ObraStock en GitHub Pages y configurar Dropbox

## 1. Publicar el código en un repositorio propio

Este paquete es una web estática: no requiere servidor de aplicación, Python ni base de datos. Se puede guardar en un repositorio **público** (por ejemplo, GitHub) y activar GitHub Pages. Publica el contenido de esta carpeta como sitio; conserva las rutas relativas, `vendor/`, iconos, `manifest.webmanifest` y `sw.js`.

### Actualizar una instalación publicada a 0.4.18

Si GitHub Pages y Dropbox ya están configurados, no vuelvas a configurar OAuth ni cambies la App Key. Reemplaza en el repositorio los archivos actualizados del paquete (`index.html`, `app.js`, `storage.js`, `style.css`, `settings.css`, `sw.js`, `README.md`, `LEEME.md`, `PUBLICAR.md`, `CHANGELOG.md` y las pruebas de `tests/`) conservando sus rutas, y confirma los cambios en la rama/carpeta que publica Pages. Después de que termine el despliegue, recarga la PWA; si aún muestra la versión anterior, ciérrala y vuelve a abrirla para que el nuevo service worker cambie la caché.

La versión 0.4.18 añade en **Inventario** un informe con filtros propios de búsqueda, localización, tipo de control y estado. La vista previa se genera tras sincronizar el estado actual y puede imprimirse o guardarse como PDF desde el navegador. Incluye filtros aplicados, resumen, herramientas individuales, materiales por cantidad con desglose por localización y total, espacios de firma y numeración de página; se presenta en A4 horizontal. Es de solo lectura: no modifica el libro ni el esquema XLSX 1.2. También conserva la eliminación de clientes inactivos de la 0.4.17 (solo desaparece la ficha; las localizaciones, movimientos e historial permanecen y el nombre/CIF-NIF queda como dato histórico) y las funciones de la 0.4.16: eliminar artículos inactivos y reiniciar la base con confirmación. El reinicio vacía los datos de Clientes, Localizaciones, Herramientas, Movimientos y Adjuntos, además de las notas de importación; elimina también todos los archivos de la carpeta de adjuntos configurada, incluidos huérfanos y archivos anidados. Conserva las hojas/encabezados, conexión, preferencias locales y copias de seguridad existentes. Respeta la política de copias configurada, pero no aplica retención durante el reinicio; comprueba que las rutas de adjuntos, libro y copias sean distintas y que la carpeta de adjuntos no sea `/`. La función de caché de ObraStock sigue limitada a recursos propios y requiere Internet. Antes de publicar, ejecuta las pruebas con datos sintéticos; no edites el XLSX a la vez desde Numbers/Excel y ObraStock.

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
node tests/test_service_worker.cjs
node tests/test_import_notice.cjs
node tests/test_cache_refresh.cjs
node tests/test_destructive_actions_ui.cjs
node tests/test_inventory_report.cjs
```

Las pruebas de `tests/` usan datos sintéticos y un Dropbox simulado. No demuestran que tu App Key, URI de retorno, permisos o conexión real estén configurados correctamente. Haz la primera prueba de cambio con una copia de seguridad manual habilitada y comprueba después el libro y la carpeta de copias en Dropbox.
