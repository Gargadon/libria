import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// These exit codes are handled by the native PDF command.
class PdfExportError extends Error {
  constructor(exitCode, message) {
    super(message);
    this.exitCode = exitCode;
  }
}

export function findBrowser(runtime, env = process.env, platform = process.platform) {
  const manifest = path.join(runtime, 'browser.json');
  const bundled = existsSync(manifest) ? path.join(runtime, JSON.parse(readFileSync(manifest, 'utf8')).executable) : null;
  const candidates = [env.LIBRIA_PDF_BROWSER, bundled];
  if (platform === 'win32') {
    for (const base of [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean)) {
      candidates.push(path.join(base, 'Microsoft/Edge/Application/msedge.exe'), path.join(base, 'Google/Chrome/Application/chrome.exe'));
    }
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    candidates.push('/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome');
  }
  const found = candidates.find(candidate => candidate && existsSync(candidate));
  if (!found) throw new PdfExportError(2, 'No se encontró el navegador PDF.');
  return found;
}

export function findGhostscript(runtime, env = process.env, platform = process.platform) {
  const bundled = path.join(runtime, 'gs', platform === 'win32' ? 'bin/gswin64c.exe' : 'gs');
  const candidates = [env.LIBRIA_GHOSTSCRIPT, bundled];
  // Development downloads live alongside the prepared runtime.
  candidates.push(path.resolve(runtime, '../bin', platform === 'win32' ? 'win/bin/gswin64c.exe' : platform === 'darwin' ? 'mac/gs' : 'linux/gs'));
  if (platform === 'win32') {
    const root = path.join(env.ProgramFiles || 'C:/Program Files', 'gs');
    if (existsSync(root)) for (const version of readdirSync(root).sort().reverse()) candidates.push(path.join(root, version, 'bin/gswin64c.exe'));
  } else candidates.push('/usr/bin/gs', '/opt/homebrew/bin/gs', '/usr/local/bin/gs');
  const found = candidates.find(candidate => candidate && existsSync(candidate));
  if (!found) throw new PdfExportError(4, 'Ghostscript es necesario para exportar PDF/X.');
  return found;
}

// PDF strings are written in hex (UTF-16BE) so titles never need PostScript escaping.
function pdfString(value) {
  return `<FEFF${Buffer.from(String(value), 'utf16le').swap16().toString('hex')}>`;
}

/** PostScript prologue with the metadata and output intent required by PDF/X-3. */
export function pdfxDefinition({ title, author }, profile) {
  // Embedding the profile in chunks avoids file access from Ghostscript's sandbox.
  const chunks = [];
  for (let offset = 0; offset < profile.length; offset += 16_000) {
    chunks.push(`[ {libria_icc} <${profile.subarray(offset, offset + 16_000).toString('hex')}> /PUT pdfmark`);
  }
  return `%!
[ /GTS_PDFXVersion (PDF/X-3:2002) /Trapped /False /Title ${pdfString(title || 'Libria')}${author ? ` /Author ${pdfString(author)}` : ''} /DOCINFO pdfmark
[ /_objdef {libria_icc} /type /stream /OBJ pdfmark
[ {libria_icc} << /N 4 >> /PUT pdfmark
${chunks.join('\n')}
[ {libria_icc} /CLOSE pdfmark
[ /_objdef {libria_intent} /type /dict /OBJ pdfmark
[ {libria_intent} << /Type /OutputIntent /S /GTS_PDFX /OutputCondition (Artifex CMYK SWOP Profile) /OutputConditionIdentifier (Custom) /Info (Artifex CMYK SWOP Profile) /DestOutputProfile {libria_icc} >> /PUT pdfmark
[ {Catalog} << /OutputIntents [ {libria_intent} ] >> /PUT pdfmark
`;
}

export async function exportPdf(input, output, options, runtime, dependencies = {}) {
  const width = Number(options?.pageSize?.width);
  const height = Number(options?.pageSize?.height);
  if (![width, height].every(value => Number.isFinite(value) && value > 0 && value <= 100)) throw new Error('Tamaño de página PDF inválido.');
  const executableBrowser = (dependencies.findBrowser || findBrowser)(runtime);
  const gs = options.pdfx ? (dependencies.findGhostscript || findGhostscript)(runtime) : null;
  const build = dependencies.build || (await import('@vivliostyle/cli')).build;
  try {
    await build({ input, output, title: options.title, author: options.author, size: `${width}in,${height}in`, logLevel: 'silent', renderMode: 'local', executableBrowser });
  } catch (error) {
    if (/Protocol error \(Page\.printToPDF\): Printing is not available/i.test(error?.message)) {
      throw new PdfExportError(3, 'El navegador PDF no admite la impresión.');
    }
    throw error;
  }
  if (gs) {
    const converted = output + '.pdfx';
    const definition = output + '.pdfx.ps';
    writeFileSync(definition, pdfxDefinition(options, readFileSync(new URL('pdfx-cmyk.icc', import.meta.url))));
    const result = (dependencies.spawnSync || spawnSync)(gs, [
      '-dPDFX', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', `-sOutputFile=${converted}`,
      '-sColorConversionStrategy=CMYK', '-dProcessColorModel=/DeviceCMYK', '-dRenderIntent=3',
      // Interactive links are not allowed inside a PDF/X page.
      '-dPreserveAnnots=false', definition, output,
    ], { timeout: 60000, windowsHide: true, stdio: 'pipe' });
    // Never silently return a normal PDF when PDF/X was requested.
    if (result.error || result.status !== 0 || !existsSync(converted)) throw new PdfExportError(5, 'Ghostscript no pudo convertir el PDF/X.');
    // Ghostscript can exit successfully after falling back to a normal PDF.
    const bytes = readFileSync(converted);
    if (!bytes.includes('/GTS_PDFXVersion') || !bytes.includes('/OutputIntents')) throw new PdfExportError(5, 'Ghostscript no pudo convertir el PDF/X.');
    renameSync(converted, output);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [input, output, options, runtime] = process.argv.slice(2);
    if (!input || !output || !options || !runtime) throw new Error('Argumentos PDF inválidos.');
    await exportPdf(input, output, JSON.parse(readFileSync(options, 'utf8')), runtime);
  } catch (error) {
    console.error(error instanceof PdfExportError ? error.message : 'No se pudo completar la exportación PDF.');
    // Vivliostyle can leave its local server open when composition throws.
    process.exit(error instanceof PdfExportError ? error.exitCode : 1);
  }
}
