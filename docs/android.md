# Libria en Android Studio

El proyecto Gradle está en `src-tauri/gen/android`. Comparte el editor Angular y el formato de documentos con escritorio en la rama `tauri`. Android requiere API 26 o superior y un WebView actualizado. El APK universal incluye ARM64 y x86_64.

## Preparación

Instala Android Studio con su JBR, Android SDK Platform 37, Build Tools 37.0.0, Platform Tools y NDK 27.1.12297006 desde SDK Manager. También necesitas Rust con rustup, Node.js y Bun. Si usas ubicaciones personalizadas, configura `ANDROID_HOME`, `NDK_HOME` y `JAVA_HOME`.

Desde la raíz del repositorio ejecuta

```sh
bun install --frozen-lockfile
rustup target add aarch64-linux-android x86_64-linux-android
bun run android:apk
```

La primera compilación genera las rutas locales de los complementos de Tauri y descarga las dependencias de Gradle. Después abre `src-tauri/gen/android` en Android Studio, sincroniza Gradle y usa **Run** con el módulo `app`. El IDE debe encontrar Node.js, Bun y Cargo en el PATH. Gradle compila Angular una vez por ejecución e integra los archivos en la biblioteca Rust para cada arquitectura. Puedes cerrar la terminal.

Para trabajar con recarga en vivo usa `bun run android:studio` y conserva esa terminal abierta. Mientras exista la sesión de Tauri, Gradle delega la compilación en su CLI. El archivo `.tauri/cli-options-server.json` es temporal y lo administra Tauri. Evita repetir `tauri android init`, que puede sobrescribir las adaptaciones nativas.

## Compilaciones

- `bun run android:dev` instala y abre el APK universal de depuración en el dispositivo conectado. Si hay varios, añade su número de serie de ADB, por ejemplo `bun run android:dev emulator-5554`. Para recarga en vivo usa `bun run android:studio` en una red de confianza.
- `bun run android:apk` genera `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk` con la interfaz integrada y firma de depuración.
- `bun run android:bundle` prepara el AAB de distribución. Configura la firma de publicación fuera del repositorio antes de distribuirlo.

## Comprobaciones en dispositivo

Crea un libro, escribe con el teclado virtual, gira la pantalla y vuelve desde segundo plano. Guarda con el selector del sistema, vuelve a abrir desde recientes y comprueba el contenido en escritorio. Prueba también cancelar el selector, revocar el permiso y modificar el libro desde otra aplicación antes de guardar.

Android accede a documentos mediante proveedores del sistema, incluido Drive si está disponible. La persistencia del permiso depende del proveedor. Para dictar con Vosk, coloca el cursor en el texto y toca el botón de grabación de la barra inferior. Para PDF usa el diálogo de impresión de Android. La paginación puede variar y este flujo no genera PDF/X.

## Sincronización con Gradle

En Android Studio selecciona **Sync Project with Gradle Files** después de actualizar el proyecto. Elige `universalDebug` para pruebas o `universalRelease` para publicación. Ambas variantes incluyen ARM64 y x86_64.

El proyecto usa Kotlin integrado en AGP y JVM 17. Mientras los módulos de Tauri soliciten el complemento independiente de Kotlin, `settings.gradle` adapta sus scripts en `.tauri/modules` y conserva las fuentes y reglas de ProGuard originales. No edites esos scripts generados. Al actualizar Tauri revisa si sigue siendo necesaria esta adaptación.

## Páginas de memoria de 16 KB

Con el NDK r27, `src-tauri/build.rs` fija la alineación de los segmentos ELF de la biblioteca Android en 16 KB. Al actualizar el NDK o incorporar bibliotecas nativas, comprueba por separado la alineación del APK y la de cada archivo `.so`. Desde la raíz, con Android Build Tools y el NDK configurados, ejecuta en Linux

```sh
apk=src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
"$ANDROID_HOME/build-tools/37.0.0/zipalign" -c -P 16 -v 4 "$apk"
unzip -Z1 "$apk" | grep '\.so$' | while read -r lib; do
  echo "$lib"
  unzip -p "$apk" "$lib" | "$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf" -lW - | grep LOAD
done
```

Cada fila LOAD debe indicar una alineación mínima de `0x4000`. Para la prueba de arranque usa una imagen de Android donde `adb shell getconf PAGE_SIZE` devuelva `16384`.

## Google Drive

Para activar la conexión dentro de Libria, usa el mismo proyecto de Google Cloud que en escritorio. Habilita Google Drive API y registra un cliente OAuth de tipo Android con el paquete `com.bi.libria` y la huella SHA-1 del APK que vas a instalar. Añade tu cuenta a los usuarios de prueba si el proyecto está en modo Testing. Para una compilación firmada por Google Play, registra también la huella del certificado de firma de aplicaciones de Play.

Obtén la huella del APK con `apksigner verify --print-certs RUTA_AL_APK`. El cliente Android se identifica por paquete y firma. El APK no necesita un secreto OAuth, una clave API nueva ni un archivo de configuración de Firebase.

En un dispositivo con Google Play Services, abre **Configuración → Google Drive**, conecta la cuenta y guarda un libro nuevo en **Mi unidad**. La lista muestra los archivos que están autorizados para Libria mediante `drive.file`. Esta versión de Android no incorpora Google Picker para autorizar archivos o carpetas adicionales. El selector del sistema sigue disponible para abrir documentos por separado.

Después de crear un libro en Drive, ábrelo desde la lista de Drive y edítalo sin conexión. Guarda, cierra y vuelve a abrir la copia en **Drive en este equipo** para confirmar que se conserva. Recupera la red y usa **Sincronizar ahora** para verificar la subida.

## Publicidad con AdMob

Libria usa un banner únicamente en la bienvenida de Android. La publicidad ofrece una fuente de ingresos para financiar el desarrollo y el mantenimiento. El banner ocupa espacio propio cuando carga. El editor queda libre de anuncios.

Los APK de depuración usan los identificadores de prueba de Google y no generan ingresos. La versión de publicación muestra anuncios si se configuran ambos identificadores de producción:

1. En AdMob, registra Libria para Android con el paquete `com.bi.libria` y crea un bloque de anuncios de tipo **Banner**.
2. Configura los mensajes aplicables en **Privacidad y mensajes**. Libria consulta UMP antes de solicitar anuncios y ofrece acceso a sus opciones de privacidad cuando Google lo requiere.
3. Configura los valores en tu archivo de propiedades de Gradle personal o en el entorno de compilación.

```properties
libriaAdmobAppId=ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY
libriaAdmobBannerId=ca-app-pub-XXXXXXXXXXXXXXXX/ZZZZZZZZZZ
```

Antes de distribuir la aplicación, actualiza la política de privacidad y la ficha de Google Play con el uso de anuncios y las declaraciones de datos correspondientes al SDK.

## Dictado local con Vosk

El APK incluye el motor de dictado, sin modelos preinstalados. Al pulsar el botón de dictado por primera vez en un idioma, Libria pide acceso al micrófono y descarga el modelo del idioma del documento. Están disponibles español, inglés, francés, italiano, alemán y portugués. Cada descarga pesa entre 32 y 50 MB aproximadamente. Una vez instalado ese modelo, el dictado funciona sin conexión y el audio se procesa en el dispositivo.

Libria muestra el progreso, verifica el tamaño y el SHA-256 del archivo con el catálogo compartido de escritorio y guarda el modelo validado en los datos privados de la app. Puedes detener la descarga desde la barra de dictado. Si falla o se cancela, vuelve a pulsar **Iniciar dictado** para reintentar. Al borrar los datos de Libria será necesario descargar otra vez los modelos.
