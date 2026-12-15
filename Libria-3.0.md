# Libria 3.0 · Plan de adaptación a tablets y celulares

**Estado** — Fases 0 y 1 en curso, 13 de diciembre de 2026. Base de trabajo en Libria 2.6.0, rama `tauri`. Las casillas indican trabajo pendiente. La numeración 3.0 identifica el objetivo del plan. El cambio de versión se reserva para la preparación del lanzamiento.

## Primer avance · Distribución del manuscrito

Prueba del 13 de diciembre en Chromium con un proyecto nuevo, altura de 844 px y configuración inicial. Se midió el ancho del contenedor del editor con los paneles predeterminados antes y después del cambio. El ancho corresponde al espacio disponible para el editor, incluido el margen de la hoja.

| Ancho de ventana | Entrada | Antes | Ahora |
|---|---|---:|---:|
| 320 px | Táctil simulada | 0 px | 320 px |
| 390 px | Táctil simulada | 0 px | 390 px |
| 768 px | Táctil simulada | 122 px | 768 px |
| 1024 px | Táctil simulada | 378 px | 1024 px |
| 1440 px | Ratón | 674 px | 674 px |

- [x] Seleccionar la distribución por ancho y precisión del puntero. En pantalla grande con puntero principal grueso se conserva la modalidad tablet.
- [x] Mostrar una vista en celular y permitir un panel auxiliar en tablet. Separar el panel temporal de las preferencias de escritorio.
- [x] Probar en Chromium la escritura, la navegación inferior, el diálogo de notas, la vista previa y el paso de celular a tablet con el cuaderno abierto.
- [x] Añadir pruebas de los umbrales, el retorno al editor y la restauración de la visibilidad de los paneles de escritorio.
- [ ] Completar la línea base de rendimiento y la matriz de escritorio, probar la bienvenida y los diálogos restantes y validar el foco y la selección con teclados virtuales reales.

## 1. Objetivo y decisiones

Una persona podrá comenzar una novela en escritorio, continuar un capítulo en una tablet, revisar una escena en el celular y volver al escritorio con su texto, formato, notas y planificación intactos.

- **Una sola base de código en la rama actual.** Mantener Angular, Tauri, el editor, el estado, los servicios y las pruebas en este repositorio. No crear una rama móvil, una segunda aplicación Angular ni una copia del editor.
- **Interfaz táctil simplificada.** Dar prioridad al manuscrito. Mostrar herramientas secundarias según la tarea, el espacio disponible y el método de entrada.
- **Continuidad de escritorio.** Conservar diseño, atajos, ventanas, funciones, preferencias y empaquetado de Linux, Windows y macOS. Verificarlo en cada etapa.
- **Un solo formato de proyecto.** Conservar el esquema 2 de `.libria` mientras sea suficiente. Mantener la edición local sin conexión. La sincronización será opcional.
- **Entrega progresiva propuesta.** Validar primero la experiencia adaptativa en navegador, después Android y finalmente iOS e iPadOS. Una prueba web permite evaluar la interfaz. Cada plataforma requiere además pruebas de su aplicación instalada.

## 2. Punto de partida

| Área | Evidencia en el repositorio | Trabajo previsto |
|---|---|---|
| Distribución | `src/app/app.html` y `src/styles.scss` organizan panel, editor, separador y vista previa en columnas | Reorganizar los contenedores y evitar anchos mínimos que desplacen el editor fuera de la pantalla |
| Edición | `src/app/components/editor/` usa bloques editables, selección DOM y eventos de ratón | Conservar el modelo y adaptar selección, foco, composición de texto y gestos |
| Estado | `src/app/store/book.store.ts` reúne documento, historial y opciones de interfaz | Separar las preferencias persistentes del estado transitorio de navegación táctil |
| Datos | `book.models.ts`, `document-validator.ts`, `file.service.ts` y `FORMATO_LIBRIA.md` describen el proyecto | Probar el intercambio entre dispositivos y la conservación de campos que una pantalla no edite |
| Servicios | Archivos, recuperación, Drive, fuentes, dictado y exportación dependen en parte de `desktopAPI` | Inventariar cada llamada y definir qué puede ejecutar cada destino |
| Aplicación nativa | `src-tauri/src/main.rs`, `Cargo.toml`, `capabilities/main.json` y `tauri.conf.json` parten de escritorio | Compartir la inicialización, aislar dependencias y permisos, preparar los proyectos nativos |
| Distribución | Los comandos previos de Tauri preparan Vosk y recursos de escritorio. La ventana tiene un mínimo de 900 × 600 | Separar preparación y configuración por destino sin alterar los instaladores actuales |
| Automatización | `package.json`, `scripts/` y `.github/workflows/release.yml` | Ampliar las comprobaciones y separar los artefactos de cada sistema |

## 3. Experiencia de uso

### Distribución adaptativa

Los anchos son hipótesis iniciales en píxeles CSS del área disponible. Ajustarlos después de probar libros reales, escalado de texto y ventanas divididas.

| Modalidad | Referencia inicial | Comportamiento |
|---|---|---|
| Celular | Menos de 768 px | Una vista principal. Navegación inferior, paneles a pantalla completa y herramientas contextuales |
| Tablet | 768 a 1199 px | Editor y un panel auxiliar si caben. Panel superpuesto en vertical y vista previa opcional junto al texto en horizontal |
| Escritorio | Desde 1200 px | Distribución completa, paneles configurables, menús y separador actual |

Combinar el ancho con el entorno de ejecución, la precisión del puntero y la disponibilidad de interacción al pasar el cursor. Una ventana de escritorio estrecha conservará los menús y atajos de escritorio, con paneles plegables. Una tablet grande seguirá ofreciendo controles táctiles. Conectar un teclado o ratón permitirá usar atajos sin cambiar de documento ni forzar otra disposición.

### Celular

- **Inicio.** Crear, abrir, recuperar y continuar un proyecto reciente. Mostrar la ubicación y el estado del último guardado.
- **Barra superior.** Capítulo activo, deshacer y menú de acciones. Ofrecer rehacer, búsqueda, guardado, exportación, ajustes y concentración sin saturar la barra.
- **Navegación inferior.** Libro, Editor, Notas y Vista. Libro reúne capítulos, esquema, fichas y cuaderno. Notas reúne comentarios y revisión. Vista abre la previsualización y da acceso a maquetación.
- **Al escribir.** Sustituir la navegación inferior por una barra sobre el teclado con negrita, cursiva, subrayado, tipo de bloque, insertar y más opciones. Mantener visibles el cursor y la selección. Al ocultar el teclado, recuperar la navegación.
- **Al seleccionar.** Respetar los tiradores y el menú nativo. Facilitar formato, notas, fragmentos y menciones desde una barra accesible sin depender de clic derecho.
- **Volver.** Cerrar primero la capa activa, regresar al editor conservando el punto de lectura y proteger los cambios pendientes antes de salir del proyecto.

### Tablet

- En vertical, abrir el índice y las herramientas como paneles plegables. Mantener un acceso directo al manuscrito.
- En horizontal, permitir editor con índice, cuaderno o vista previa. Mostrar simultáneamente más paneles solo cuando quede espacio de escritura suficiente.
- Conservar posición de lectura, selección, capítulo, diálogo y cambios en curso al rotar, dividir la pantalla o conectar un teclado.
- Permitir arrastrar cuando resulte cómodo y ofrecer siempre botones equivalentes para mover capítulos y escenas.

### Reglas comunes

- Objetivo táctil mínimo de 44 × 44 px CSS y preferencia de 48 × 48 para acciones frecuentes. Separar operaciones destructivas y ofrecer confirmación o deshacer.
- Respetar áreas seguras, barras del sistema, teclado flotante, escala de texto y orientación. Evitar desplazamiento horizontal global y controles ocultos.
- Proporcionar nombres accesibles, foco visible, orden de tabulación y retorno del foco al cerrar paneles. Validar contraste, temas, lectura en voz alta, TalkBack y VoiceOver.
- Incluir las seis traducciones actuales. Revisar cadenas largas, iconos en la fuente local y ausencia de recortes.
- No modificar las preferencias de escritorio al ocultar temporalmente un panel por falta de espacio.

## 4. Arquitectura compartida

### Interfaz y editor

1. Crear un servicio de diseño adaptativo con señales para espacio disponible, puntero, orientación y teclado. Usar CSS para distribución y señales para decisiones de interacción.
2. Mantener una sola instancia del editor durante los cambios de disposición. Reutilizar componentes de capítulos, fichas, cuaderno, revisión, estilos y vista previa.
3. Compartir las mismas acciones entre menú de escritorio, barras táctiles y atajos. Separar su presentación de la lógica que modifica el libro.
4. Centralizar el estado de paneles superpuestos, foco y retorno. Guardar la posición mediante identificadores de capítulo y bloque cuando sea posible.
5. Aislar la selección personalizada con ratón de la selección táctil nativa. Revisar `beforeinput`, composición, autocorrección, pegado, dictado del teclado, división y unión de bloques. Confirmar la edición pendiente antes de navegar, guardar o suspender.
6. Evitar renderizar vistas previas costosas cuando estén cerradas. Medir escritura, memoria y paginación antes de introducir optimizaciones.

### Servicios y Tauri

1. Clasificar cada uso de `desktopAPI` como compartido, específico de escritorio o pendiente de adaptador móvil. Exponer capacidades por operación y comprobarlas en la interfaz.
2. Conservar la implementación actual de escritorio. Añadir adaptadores para selección de documentos, lectura, escritura, compartir archivos, ciclo de vida y permisos móviles.
3. Extraer el inicio común de Rust a una biblioteca reutilizable y conservar el ejecutable de escritorio. Revisar compilación condicional de instancia única, ventanas, procesos externos, audio, fuentes, credenciales y actualizaciones.
4. Separar configuraciones, recursos y pasos previos de compilación por plataforma. Revisar permisos de Tauri y del sistema por función. Pedirlos cuando se utilicen.
5. Mantener proyectos nativos Android y Apple en el mismo repositorio. Documentar los archivos generados, los que deben versionarse y el procedimiento de regeneración. Mantener claves de firma y credenciales fuera del repositorio.

### Archivos, recuperación y continuidad

- Admitir documentos seleccionados mediante el proveedor del sistema. Distinguir una ubicación autorizada de una ruta de escritorio. Recordar permisos cuando el sistema lo permita.
- Mantener una copia recuperable local y separar su estado del último guardado confirmado. Si se revoca el acceso, ofrecer volver a seleccionar el destino o guardar una copia.
- Confirmar la escritura antes de marcar el proyecto como guardado. Ante falta de espacio, interrupción o conflicto, conservar la última versión válida y explicar cómo recuperar cambios.
- Realizar puntos de recuperación durante la sesión. Intentar persistir al pasar a segundo plano sin depender de una última notificación antes de que el sistema termine el proceso.
- Conservar capítulos, bloques, notas al pie, comentarios, revisiones, imágenes, fichas, cuaderno, temas y objetivos incluso si algún editor especializado no está disponible.
- Evitar sobrescrituras silenciosas entre dispositivos. Comparar revisiones, conservar ambas versiones ante conflictos y probar reconexión sin duplicar cambios.
- Excluir el material de planificación de las publicaciones. Aclarar que compartir el proyecto completo entrega también su cuaderno.

## 5. Alcance funcional propuesto

| Función | Objetivo de la primera versión móvil | Condición de aceptación |
|---|---|---|
| Proyectos locales | Crear, abrir, guardar, guardar copia, compartir y recuperar | Intercambio completo con escritorio y funcionamiento sin conexión |
| Escritura | Bloques, formato, imágenes, notas al pie, buscar, reemplazar, deshacer y rehacer | Selección fiable y cursor visible con teclado virtual |
| Organización | Capítulos, esquema, sinopsis, estados, fichas y cuaderno completo | Acciones accesibles con un dedo y referencias conservadas |
| Revisión | Comentarios, respuestas, estados y revisión de cambios | Mantener autoría y decisiones al regresar a escritorio |
| Productividad | Estadísticas, metas, concentración y temporizador | No perder progreso al suspender la aplicación |
| Vista previa | Lectura digital y acceso a configuración editorial | Fluidez sin bloquear el editor y conservación de preferencias |
| Exportación | Priorizar EPUB y compartir el archivo resultante | Verificar contenido, portada, imágenes, notas y ausencia de datos privados |
| DOCX, ODT, PDF y papel | Evaluar por separado generación, fuentes, memoria y dependencias | Activar cada opción tras validar el archivo en su lector de destino |
| Drive | Adaptar autenticación, credenciales, retorno a la aplicación y conflictos | Pruebas con cuenta de prueba y cambios simultáneos antes de habilitar |
| Ortografía, sinónimos y voz | Medir recursos por idioma y estudiar Vosk móvil | Mantener escritura funcional aunque falten modelos o permisos |
| Actualizaciones | Diferenciar distribución móvil y actualizador de escritorio | Evitar ofrecer instaladores de escritorio en dispositivos móviles |

Los límites de la primera entrega se decidirán con evidencia de las pruebas. Registrar por plataforma cualquier función aplazada y su alternativa. Ninguna limitación móvil debe eliminar datos o desactivar funciones de escritorio.

## 6. Etapas de ejecución

### Fase 0 · Línea base

- [ ] Registrar el estado actual de pruebas, compilaciones y capturas de escritorio en ambos temas.
- [ ] Preparar proyectos de prueba con texto largo, imágenes, tablas, conversaciones, notas, menciones y revisiones.
- [ ] Inventariar dependencias nativas y acciones que exigen ratón, teclado físico o interacción al pasar el cursor.
- [ ] Medir apertura, escritura, memoria, guardado y previsualización en equipos de referencia.

**Salida** — Matriz de capacidades, pruebas repetibles y referencia visual para detectar regresiones.

### Fase 1 · Distribución adaptativa

- [ ] Implementar detección de espacio y capacidades, navegación común y paneles plegables.
- [ ] Adaptar inicio, editor, barra superior y navegación inferior.
- [ ] Comprobar cambios de tamaño, orientación y preferencias de escritorio.

**Salida** — Abrir el mismo libro en las tres disposiciones y cambiar entre ellas sin recrear el proyecto ni perder el foco.

### Fase 2 · Herramientas táctiles

- [ ] Adaptar diálogos, menús, formularios, listas, esquema y selectores de archivos.
- [ ] Adaptar cuaderno, fichas, comentarios, revisión, productividad, búsqueda y vista previa.
- [ ] Completar traducciones, iconos, accesibilidad y alternativas al arrastre.

**Salida** — Recorrer las tareas principales sin ratón ni teclado físico.

### Fase 3 · Edición y persistencia

- [ ] Validar selección táctil, composición, autocorrección, teclado virtual y portapapeles.
- [ ] Proteger el texto pendiente al cambiar de capítulo, rotar, suspender o exportar.
- [ ] Probar edición de manuscritos extensos, recuperación, historial y compatibilidad del formato.

**Salida** — Completar una sesión de escritura, interrumpirla y retomarla sin pérdidas ni duplicados en los casos de prueba.

### Fase 4 · Android

- [x] Preparar el entorno de compilación, el arranque compartido de Tauri y el [proyecto Android](docs/android.md).
- [ ] Implementar apertura, guardado, compartir, botón Atrás, permisos y ciclo de vida.
- [ ] Validar almacenamiento local, exportación y servicios opcionales en teléfono y tablet físicos.
- [ ] Generar una APK de prueba y verificar instalación y actualización conservando los documentos.

**Salida** — Candidata Android instalable y lista de capacidades verificadas. Repetir las comprobaciones de escritorio tras cambiar Rust.

### Fase 5 · iOS e iPadOS

- [ ] Preparar macOS, Xcode, firma de desarrollo y proyecto Apple dentro del repositorio.
- [ ] Adaptar Archivos, compartir, áreas seguras, teclado, permisos y suspensión.
- [ ] Probar el editor en WebKit, iPhone, iPad, ventanas divididas y teclado externo.
- [ ] Verificar intercambio de documentos con Android y escritorio.

**Salida** — Candidata Apple instalada y probada en dispositivos físicos. Documentar diferencias respecto de Android.

### Fase 6 · Estabilización y lanzamiento

- [ ] Integrar comprobaciones automáticas por destino sin interrumpir los paquetes actuales.
- [ ] Ejecutar la matriz de aceptación, corregir bloqueos y repetir las pruebas de intercambio.
- [ ] Actualizar manual, formato, notas de versión y tabla pública de funciones por plataforma.
- [ ] Revisar permisos, privacidad, identificadores, firma, distribución y restauración de copias.
- [ ] Cambiar la versión al preparar la candidata final. Mantener publicación y firma de distribución como operaciones independientes del desarrollo.

**Salida** — Artefactos reproducibles por destino, evidencia de pruebas y procedimiento de recuperación documentado.

## 7. Verificación y criterios de salida

### Matriz mínima

| Entorno | Cobertura |
|---|---|
| Navegador | Anchos de 320, 360, 390, 430, 600, 768, 820, 1024, 1180, 1200 y 1440 px. Probar también ambos lados de cada umbral |
| Escritorio | Linux, Windows y macOS. Ventana mínima y maximizada, panel izquierdo y derecho, vista previa, temas y atajos |
| Android | Teléfono y tablet, vertical y horizontal, teclado virtual y físico, almacenamiento interno y proveedor de archivos |
| Apple | iPhone e iPad, áreas seguras, WebKit, teclado flotante, pantalla dividida y archivos locales |
| Condiciones adversas | Sin conexión, permisos denegados, poco espacio, cierre del proceso, cambios simultáneos y documento dañado |

### Recorridos que deben pasar

- [ ] Crear un libro en escritorio, editarlo en móvil y reabrirlo en escritorio. Comparar datos semánticos, identificadores, recursos y vínculos, descontando cambios de sesión y sellos de guardado.
- [ ] Escribir con acentos, emoji y autocorrección. Seleccionar varios párrafos, aplicar formato, pegar, deshacer y rehacer. Rotar con teclado abierto.
- [ ] Copiar un fragmento, vincular un personaje, mover una escena con comentarios y notas al pie, consultar una fuente y revisar la cronología.
- [ ] Cambiar de aplicación inmediatamente después de escribir. Reabrir el proyecto y comprobar la última recuperación disponible.
- [ ] Interrumpir el guardado, revocar el permiso de archivo y provocar un conflicto de Drive cuando esté habilitado. Verificar que siempre quede una versión recuperable.
- [ ] Exportar una obra con portada e imágenes. Buscar una cadena de prueba exclusiva del cuaderno en el contenido descomprimido de la publicación y confirmar su ausencia.
- [ ] Revisar los seis idiomas, tamaño de texto aumentado y lectores de pantalla. Comprobar que ninguna tarea esencial dependa de un gesto oculto.
- [ ] Comparar rendimiento con la línea base. Registrar dispositivos, tamaño del proyecto, latencia de escritura, memoria máxima y tiempos de apertura y guardado. Fijar límites cuantitativos tras la primera medición.

### Comprobaciones existentes

Ejecutar según el área modificada y registrar el resultado junto con la plataforma y la revisión probada.

```sh
bun run ng test --watch=false
bun run ng build
bun run test:desktop
bun run test:native
bun run test:drive
bun run test:paper-preview
```

Añadir pruebas automatizadas de navegación táctil, cambios de ancho, selección y recuperación. Complementarlas con pruebas de teclado y suspensión en hardware real.

## 8. Riesgos y decisiones abiertas

| Riesgo o decisión | Tratamiento |
|---|---|
| Pérdida de texto por eventos del teclado o suspensión | Bloquear el lanzamiento afectado hasta reproducir y resolver el fallo |
| Restricciones del proveedor de archivos | Mantener copia recuperable, gestionar acceso revocado y ofrecer guardar como |
| Dependencias de escritorio incompatibles | Separar la inicialización por destino y validar cada servicio antes de mostrarlo |
| Memoria limitada al paginar o cargar modelos | Carga bajo demanda, mediciones con manuscritos grandes y liberación de vistas inactivas |
| Diferencias tipográficas entre dispositivos | Conservar la fuente elegida, informar de sustituciones y comprobar las exportaciones |
| Versiones mínimas, dispositivos y canales de distribución | Decidir tras los prototipos nativos y documentar el soporte efectivo |
| Función móvil pendiente | Preservar sus datos y mantener disponible la edición completa en escritorio |

**Criterio final de 3.0** — El manuscrito se puede crear, editar, guardar, recuperar y volver a abrir en los destinos anunciados. La experiencia táctil permite completar las tareas esenciales y la edición de escritorio conserva sus funciones. Cualquier pérdida de datos, corrupción de archivo o regresión que impida escribir o guardar bloquea la entrega del destino afectado.
