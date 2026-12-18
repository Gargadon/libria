import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtime = path.resolve(process.argv[2] || path.join(root, 'build/tauri-resources'));
// Verify the bundled browser even on builders with a compatible system browser.
const { executable } = JSON.parse(readFileSync(path.join(runtime, 'browser.json'), 'utf8'));
const browser = path.resolve(runtime, executable);
const relativeBrowser = path.relative(runtime, browser);
if (path.isAbsolute(executable) || !relativeBrowser.startsWith(`browsers${path.sep}`)) {
  throw new Error('El manifiesto PDF debe apuntar a un navegador empaquetado.');
}
accessSync(browser, constants.X_OK);
const env = { ...process.env };
delete env.LIBRIA_PDF_BROWSER;
delete env.LIBRIA_GHOSTSCRIPT;

const scratch = path.join(root, 'tmp');
mkdirSync(scratch, { recursive: true });
const directory = mkdtempSync(path.join(scratch, 'pdf-runtime-check-'));
try {
  const input = path.join(directory, 'book.html');
  const output = path.join(directory, 'book.pdf');
  const options = path.join(directory, 'options.json');
  // Exercise offline assets, paged CSS, accented text and image embedding.
  const fonts = readFileSync(path.join(runtime, 'assets/fonts.css'), 'utf8').replace(
    /url\(([^)]+)\)/g,
    (_, relative) => `url(data:font/woff2;base64,${readFileSync(path.join(runtime, 'assets', relative)).toString('base64')})`,
  );
  const image = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="blue"/></svg>').toString('base64')}`;
  writeFileSync(input, `<!doctype html><html lang="es"><head><title>Libria</title><meta name="author" content="Autora de prueba"><style>
    ${fonts}
    body { font-family: 'DM Serif Display'; }
    section + section { break-before: page; }
  </style></head><body><section><h1>Exportación de Libria</h1>
    <p>Español: áéíóú, ü, ñ. Français: œ, ç. Português: ã, õ.</p>
    <img alt="Imagen de prueba" src="${image}"></section>
    <section><h2>Segunda página</h2><p>Fuentes y recursos sin conexión.</p></section></body></html>`);
  writeFileSync(options, JSON.stringify({ pageSize: { width: 5, height: 8 }, title: 'Libria', author: 'Autora de prueba' }));
  const result = spawnSync(path.join(runtime, process.platform === 'win32' ? 'node.exe' : 'node'), [
    path.join(runtime, 'pdf/pdf-export.mjs'), input, output, options, runtime,
  ], { env, stdio: 'inherit', windowsHide: true, timeout: 180_000 });
  if (result.error) throw result.error;
  if (result.status !== 0 || readFileSync(output).subarray(0, 5).toString() !== '%PDF-') {
    throw new Error('El runtime empaquetado no pudo generar un PDF válido');
  }
  const { PDFDocument, PDFDict, PDFName } = createRequire(path.join(runtime, 'pdf/package.json'))('pdf-lib');
  const document = await PDFDocument.load(readFileSync(output));
  if (document.getAuthor() !== 'Autora de prueba') throw new Error('El PDF no conserva el metadato de autor');
  if (document.getPageCount() !== 2) throw new Error('La exportación no conserva los saltos de página');
  for (const page of document.getPages()) {
    if (Math.abs(page.getWidth() - 360) > 1 || Math.abs(page.getHeight() - 576) > 1) {
      throw new Error('La exportación no conserva el tamaño de página');
    }
  }
  const fontNames = document.getPages().flatMap(page => {
    const fonts = page.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
    return (fonts?.values() || []).map(reference =>
      document.context.lookup(reference, PDFDict).lookupMaybe(PDFName.of('BaseFont'), PDFName)?.decodeText())
      .filter(Boolean);
  });
  if (!fontNames.some(name => /DM\s*Serif\s*Display/i.test(name))) {
    throw new Error(`La fuente local no se ha incorporado al PDF: ${fontNames.join(', ')}`);
  }
  // Windows and macOS must not fall back to a system Ghostscript; Linux uses the system package.
  if (process.platform !== 'linux') {
    accessSync(path.join(runtime, 'gs', process.platform === 'win32' ? 'bin/gswin64c.exe' : 'gs'), constants.X_OK);
  }
  const pdfx = path.join(directory, 'book-pdfx.pdf');
  writeFileSync(options, JSON.stringify({ pageSize: { width: 5, height: 8 }, title: 'Libria', author: 'Autora de prueba', pdfx: true }));
  const conversion = spawnSync(path.join(runtime, process.platform === 'win32' ? 'node.exe' : 'node'), [
    path.join(runtime, 'pdf/pdf-export.mjs'), input, pdfx, options, runtime,
  ], { env, stdio: 'inherit', windowsHide: true, timeout: 180_000 });
  if (conversion.error) throw conversion.error;
  if (conversion.status !== 0) throw new Error('El runtime empaquetado no pudo generar un PDF/X');
  const converted = await PDFDocument.load(readFileSync(pdfx), { updateMetadata: false });
  if (converted.getPageCount() !== 2) throw new Error('La conversión PDF/X no conserva las páginas');
  if (converted.getTitle() !== document.getTitle() || converted.getAuthor() !== document.getAuthor()) throw new Error('La conversión PDF/X no conserva el título y el autor');
  if (!converted.catalog.has(PDFName.of('OutputIntents'))) throw new Error('El PDF/X no incluye el perfil de salida');
  console.log('PDF/X-3 generado con el runtime empaquetado');
  console.log(`PDF generado con el runtime empaquetado (${process.platform}-${process.arch})`);
} finally {
  if (path.dirname(directory) !== scratch) throw new Error('Directorio de prueba inválido');
  rmSync(directory, { recursive: true, force: true });
}
