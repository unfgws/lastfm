#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packagePath = join(projectRoot, 'package.json');
const lockPath = join(projectRoot, 'package-lock.json');
const runtimeRoot = resolve(
  process.env.LASTFM_ASTRO_RUNTIME_DIR ?? join(process.env.HOME ?? '/public', '.cache', 'lastfm-astro-runtime'),
);
const args = process.argv.slice(2);
const installOnly = args[0] === '--install-only';

if (installOnly) args.shift();

const projectRelativeRuntime = relative(projectRoot, runtimeRoot);
if (
  projectRelativeRuntime === '' ||
  (!projectRelativeRuntime.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
    projectRelativeRuntime !== '..')
) {
  throw new Error(`LASTFM_ASTRO_RUNTIME_DIR must be outside the project: ${runtimeRoot}`);
}

if (!existsSync(packagePath) || !existsSync(lockPath)) {
  throw new Error('The project must contain package.json and package-lock.json.');
}

const packageContents = readFileSync(packagePath);
const lockContents = readFileSync(lockPath);
const installFingerprint = createHash('sha256')
  .update(packageContents)
  .update(lockContents)
  .digest('hex');
const fingerprintPath = join(runtimeRoot, '.project-lock-sha256');
const astroCliPath = join(runtimeRoot, 'node_modules', 'astro', 'bin', 'astro.mjs');
const satteriManifestPath = join(runtimeRoot, 'node_modules', 'satteri', 'package.json');

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
function runNpm(npmArgs) {
  const result = spawnSync(npmCommand, npmArgs, {
    cwd: runtimeRoot,
    env: {
      ...process.env,
      NPM_CONFIG_BIN_LINKS: 'true',
    },
    stdio: 'inherit',
  });

  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function ensureAndroidSatteriFallback() {
  if (process.platform !== 'android') return;
  if (!existsSync(satteriManifestPath)) {
    throw new Error(`Expected satteri in the Astro runtime: ${satteriManifestPath}`);
  }

  const satteriPackage = JSON.parse(readFileSync(satteriManifestPath, 'utf8'));
  const wasiVersion = satteriPackage.optionalDependencies?.['@bruits/satteri-wasm32-wasi'];
  if (!wasiVersion) {
    throw new Error(`satteri ${satteriPackage.version} does not declare its WASI fallback.`);
  }

  const wasiPackagePath = join(runtimeRoot, 'node_modules', '@bruits', 'satteri-wasm32-wasi', 'package.json');
  if (!existsSync(wasiPackagePath)) {
    console.log(`Installing satteri's WASI fallback in ${runtimeRoot}`);
    // npm omits this optional package on Android because its CPU is listed as wasm32.
    runNpm([
      'install',
      '--no-save',
      '--package-lock=false',
      '--force',
      '--no-audit',
      '--no-fund',
      `@bruits/satteri-wasm32-wasi@${wasiVersion}`,
    ]);
  }

  const wasiEntryPath = join(runtimeRoot, 'node_modules', '@bruits', 'satteri-wasm32-wasi', 'satteri_napi.wasi.cjs');
  if (!existsSync(wasiEntryPath)) {
    throw new Error(`satteri's WASI fallback is incomplete: ${wasiEntryPath}`);
  }

  // Node's WASI runtime cannot grant access to / under Android. satteri's
  // generated loader preopens /, although its WASI module only needs the cwd.
  const wasiSource = readFileSync(wasiEntryPath, 'utf8');
  const rootPreopen = "const __rootDir = __nodePath.parse(process.cwd()).root";
  const workingDirectoryPreopen = 'const __rootDir = process.cwd()';
  if (wasiSource.includes(rootPreopen)) {
    writeFileSync(wasiEntryPath, wasiSource.replace(rootPreopen, workingDirectoryPreopen));
  } else if (!wasiSource.includes(workingDirectoryPreopen)) {
    throw new Error(`Unrecognized satteri WASI loader; cannot apply Android access fix: ${wasiEntryPath}`);
  }
}

function verifySatteriRuntime() {
  if (process.platform !== 'android') return;
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    `await import(${JSON.stringify(pathToFileURL(join(dirname(satteriManifestPath), 'index.js')).href)})`,
  ], {
    cwd: projectRoot,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`The satteri runtime binding failed to load (exit ${result.status ?? 'unknown'}).`);
  }
}

mkdirSync(runtimeRoot, { recursive: true });
copyFileSync(packagePath, join(runtimeRoot, 'package.json'));
copyFileSync(lockPath, join(runtimeRoot, 'package-lock.json'));

const installedFingerprint = existsSync(fingerprintPath)
  ? readFileSync(fingerprintPath, 'utf8').trim()
  : '';

if (installedFingerprint !== installFingerprint || !existsSync(astroCliPath)) {
  console.log(`Installing Astro dependencies in ${runtimeRoot}`);

  runNpm(['ci', '--no-audit', '--no-fund']);
  ensureAndroidSatteriFallback();
  verifySatteriRuntime();
  writeFileSync(fingerprintPath, `${installFingerprint}\n`);
} else {
  console.log(`Using Astro dependencies in ${runtimeRoot}`);
  ensureAndroidSatteriFallback();
  verifySatteriRuntime();
}

if (installOnly) process.exit(0);

const astroArgs = ['--root', projectRoot, ...(args.length > 0 ? args : ['--help'])];
if (args[0] === 'dev' && !args.includes('--host') && !args.some((argument) => argument.startsWith('--host='))) {
  // The Android shell can deny os.networkInterfaces(), which Vite calls when
  // it discovers URLs for a wildcard host. Local editing only needs loopback.
  astroArgs.push('--host', '127.0.0.1');
}
const result = spawnSync(process.execPath, [astroCliPath, ...astroArgs], {
  cwd: projectRoot,
  env: {
    ...process.env,
    ASTRO_TELEMETRY_DISABLED: '1',
    LASTFM_ASTRO_RUNTIME_DIR: runtimeRoot,
  },
  stdio: 'inherit',
});

if (result.error) throw result.error;
process.exit(result.status ?? 1);
