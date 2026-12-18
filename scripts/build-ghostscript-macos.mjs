// Builds a self-contained Ghostscript for the macOS app from the official source.
// Homebrew/MacPorts binaries link to libraries missing on the user's Mac.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, chmodSync, createReadStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { downloadFile } from './download-file.mjs';

const VERSION = '10.08.1';
const SHA256 = 'a5e504299d3a605b86d7306d73f8be37a4531a492de2bccc22f4c3ff3b1c6594';
const URL_SOURCE = `https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/gs${VERSION.replaceAll('.', '')}/ghostscript-${VERSION}.tar.gz`;
// Same minimum as the bundled Node 24 runtime.
const DEPLOYMENT_TARGET = '13.5';
const CONFIGURE = [
  '--without-x', '--disable-gtk', '--disable-cups', '--disable-dbus', '--disable-fontconfig',
  '--without-libidn', '--without-libpaper', '--without-tesseract', '--without-ijs',
];

/** Libraries listed by `otool -L` that are not part of macOS. */
export function foreignLibraries(otoolOutput) {
  return otoolOutput.split('\n').slice(1)
    .map(line => line.trim().replace(/ \(compatibility version .*$/, ''))
    .filter(library => library && !/^(\/usr\/lib|\/System\/Library)\//.test(library));
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} terminó con código ${result.status ?? result.signal}`);
  return result.stdout;
}

export async function buildGhostscript(root) {
  if (process.platform !== 'darwin') throw new Error('Este script requiere macOS.');
  const work = path.join(root, 'tmp/ghostscript-build');
  const destination = path.join(root, 'build/bin/mac');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  try {
    const archive = path.join(work, 'ghostscript.tar.gz');
    await downloadFile(URL_SOURCE, archive);
    const hash = createHash('sha256');
    await pipeline(createReadStream(archive), hash);
    if (hash.digest('hex') !== SHA256) throw new Error('El SHA-256 del código de Ghostscript no coincide.');
    run('tar', ['-xzf', archive, '-C', work]);

    const source = path.join(work, `ghostscript-${VERSION}`);
    // A failing pkg-config keeps configure from finding Homebrew libraries.
    const env = { ...process.env, MACOSX_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET, PKGCONFIG: '/usr/bin/false' };
    run('./configure', CONFIGURE, { cwd: source, env });
    run('make', [`-j${availableParallelism()}`], { cwd: source, env });

    const binary = path.join(source, 'bin/gs');
    const foreign = foreignLibraries(run('otool', ['-L', binary], { stdio: 'pipe', encoding: 'utf8' }));
    if (foreign.length) throw new Error(`Ghostscript depende de bibliotecas ajenas a macOS: ${foreign.join(', ')}`);

    rmSync(destination, { recursive: true, force: true });
    mkdirSync(destination, { recursive: true });
    const output = path.join(destination, 'gs');
    copyFileSync(binary, output);
    chmodSync(output, 0o755);
    copyFileSync(path.join(source, 'LICENSE'), path.join(destination, 'LICENSE'));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  // The source tree is gone: this also proves that the resources are embedded.
  const output = path.join(destination, 'gs');
  const check = path.join(destination, 'check.pdf');
  try {
    run(output, ['-q', '-dNOPAUSE', '-dBATCH', '-dPDFX', '-sDEVICE=pdfwrite', '-sColorConversionStrategy=CMYK',
      `-sOutputFile=${check}`, '-c', '/Helvetica findfont 12 scalefont setfont 72 72 moveto (Libria) show showpage']);
    if (!existsSync(check)) throw new Error('El Ghostscript compilado no genera PDF.');
  } finally {
    rmSync(check, { force: true });
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    console.log(await buildGhostscript(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
