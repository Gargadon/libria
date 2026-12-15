// Keep Studio, Gradle and Tauri on the same SDK and NDK.
import { existsSync, mkdirSync, renameSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env };
const home = homedir();
const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || [
  join(home, 'Android', 'Sdk'),
  join(home, 'Library', 'Android', 'sdk'),
  join(home, 'AppData', 'Local', 'Android', 'Sdk'),
].find(existsSync);
if (!sdk) throw new Error('Define ANDROID_HOME con el directorio del SDK de Android.');
env.ANDROID_HOME = sdk;
env.NDK_HOME ||= join(sdk, 'ndk', '27.1.12297006');
if (!existsSync(join(env.NDK_HOME, 'source.properties'))) {
  throw new Error('Instala NDK 27.1.12297006 en SDK Manager.');
}
const jbr = ['/opt/android-studio/jbr', '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
  'C:/Program Files/Android/Android Studio/jbr'].find(existsSync);
if (!env.JAVA_HOME && jbr) env.JAVA_HOME = jbr;
env.PATH = [env.JAVA_HOME && join(env.JAVA_HOME, 'bin'), join(sdk, 'platform-tools'), env.PATH]
  .filter(Boolean).join(delimiter);

const [task, ...extra] = process.argv.slice(2);
// Gradle can also be launched directly by Android Studio, without Tauri's
// temporary CLI server. Never invoke android build here: it runs Gradle itself.
const tauri = join(root, 'src-tauri');
const android = join(tauri, 'gen', 'android');
if (task === 'frontend') {
  if (existsSync(join(android, '.tauri', 'cli-options-server.json'))) process.exit(0);
  const result = spawnSync('bun', ['run', 'build'], { cwd: root, stdio: 'inherit', env });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
if (task === 'native') {
  const [arch, profile] = extra;
  if (!['aarch64', 'x86_64'].includes(arch) || !['debug', 'release'].includes(profile)) {
    throw new Error('Destino Android no soportado');
  }
  const triple = arch + '-linux-android';
  const abi = arch === 'aarch64' ? 'arm64-v8a' : 'x86_64';
  const host = process.platform === 'win32' ? 'windows' : process.platform;
  const bin = join(env.NDK_HOME, 'toolchains', 'llvm', 'prebuilt', host + '-x86_64', 'bin');
  const clang = join(bin, triple + '26-clang' + (host === 'windows' ? '.cmd' : ''));
  const prefix = 'CARGO_TARGET_' + triple.toUpperCase().replaceAll('-', '_');
  const main = join(android, 'app', 'src', 'main');
  const generated = join(main, 'java', 'com', 'bi', 'libria', 'generated');
  mkdirSync(generated, { recursive: true });
  Object.assign(env, {
    CARGO_TARGET_DIR: join(tauri, 'target'),
    [prefix + '_LINKER']: clang,
    [prefix + '_RUSTFLAGS']: '-Clink-arg=-landroid -Clink-arg=-llog -Clink-arg=-lOpenSLES',
    ['CC_' + triple.replaceAll('-', '_')]: clang,
    ['AR_' + triple.replaceAll('-', '_')]: join(bin, 'llvm-ar'),
    WRY_ANDROID_PACKAGE: 'com.bi.libria',
    WRY_ANDROID_LIBRARY: 'libria_lib',
    WRY_ANDROID_KOTLIN_FILES_OUT_DIR: generated,
  });
  const args = ['build', '--lib', '--target', triple, '--features', 'custom-protocol'];
  if (profile === 'release') args.push('--release');
  const result = spawnSync('cargo', args, { cwd: tauri, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  const name = 'liblibria_lib.so';
  const dir = join(main, 'jniLibs', abi);
  mkdirSync(dir, { recursive: true });
  // Replace the CLI symlink atomically, never write through it into another profile.
  const tmp = join(dir, name + '.tmp');
  copyFileSync(join(env.CARGO_TARGET_DIR, triple, profile, name), tmp);
  renameSync(tmp, join(dir, name));
  process.exit(0);
}
if (task === 'dev') {
  if (extra.length > 1) throw new Error('Usa android:dev [serial de ADB].');
  if (extra[0]) env.ANDROID_SERIAL = extra[0];
  const gradle = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  const build = spawnSync(gradle, [':app:assembleUniversalDebug'], {
    cwd: android, stdio: 'inherit', env, shell: process.platform === 'win32',
  });
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);
  const apk = join(android, 'app', 'build', 'outputs', 'apk', 'universal', 'debug', 'app-universal-debug.apk');
  const install = spawnSync('adb', ['install', '-r', apk], { stdio: 'inherit', env });
  if (install.error) throw install.error;
  if (install.status !== 0) process.exit(install.status ?? 1);
  const launch = spawnSync('adb', ['shell', 'am', 'start', '-n', 'com.bi.libria/.MainActivity'], {
    cwd: android, stdio: 'inherit', env,
  });
  if (launch.error) throw launch.error;
  process.exit(launch.status ?? 1);
}
const commands = {
  apk: ['build', '--debug', '--apk', '--target', 'aarch64', 'x86_64'],
  studio: ['dev', '--open'],
  bundle: ['build', '--aab', '--target', 'aarch64', 'x86_64'],
};
if (!Object.hasOwn(commands, task)) throw new Error('Usa apk, studio, dev o bundle.');
const result = spawnSync(process.execPath, [
  join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'android', ...commands[task], ...extra,
], { cwd: root, stdio: 'inherit', env });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
