import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = process.env.SITE_BASE ?? '/lastfm';
const runtimeRoot = process.env.LASTFM_ASTRO_RUNTIME_DIR ?? process.env.BLOG_ASTRO_RUNTIME_DIR;

function packageNameFrom(source) {
  const parts = source.split('/');
  return source.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function importTarget(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const candidate of value) {
      const target = importTarget(candidate);
      if (target) return target;
    }
  }
  if (!value || typeof value !== 'object') return null;
  for (const condition of ['browser', 'import', 'default', 'module', 'node']) {
    const target = importTarget(value[condition]);
    if (target) return target;
  }
  return null;
}

function resolveRuntimeImport(source) {
  const packageName = packageNameFrom(source);
  const packageRoot = join(runtimeRoot, 'node_modules', packageName);
  const manifestPath = join(packageRoot, 'package.json');
  if (!existsSync(manifestPath)) return null;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const suffix = source.slice(packageName.length);
  const exportKey = suffix ? `.${suffix}` : '.';
  const exportsField = manifest.exports;
  let target = null;
  if (exportsField !== undefined) {
    const hasMap = exportsField && typeof exportsField === 'object' && !Array.isArray(exportsField) && Object.keys(exportsField).some((key) => key.startsWith('.'));
    if (hasMap) {
      if (Object.hasOwn(exportsField, exportKey)) target = importTarget(exportsField[exportKey]);
      else {
        for (const [pattern, value] of Object.entries(exportsField)) {
          const star = pattern.indexOf('*');
          if (star < 0) continue;
          const prefix = pattern.slice(0, star);
          const tail = pattern.slice(star + 1);
          if (exportKey.startsWith(prefix) && exportKey.endsWith(tail)) {
            const replacement = exportKey.slice(prefix.length, exportKey.length - tail.length || undefined);
            target = importTarget(value)?.replaceAll('*', replacement) ?? null;
            break;
          }
        }
      }
    } else if (exportKey === '.') target = importTarget(exportsField);
  } else if (exportKey === '.') target = manifest.module || manifest.browser || manifest.main || null;
  else target = exportKey;
  if (typeof target !== 'string') return null;
  if (!target.startsWith('./')) target = `./${target}`;
  const resolved = resolve(packageRoot, target);
  return [resolved, `${resolved}.js`, `${resolved}.mjs`, `${resolved}.cjs`, join(resolved, 'index.js')].find(existsSync) ?? null;
}

const privateRuntimeResolver = runtimeRoot ? {
  name: 'lastfm-android-private-runtime',
  enforce: 'pre',
  resolveId(source) {
    if (source.startsWith('.') || source.startsWith('/') || source.startsWith('\0') || source.startsWith('node:')) return null;
    return resolveRuntimeImport(source);
  },
} : null;

export default {
  ...(runtimeRoot ? { cacheDir: join(runtimeRoot, 'lastfm-astro-cache'), devToolbar: { enabled: false } } : {}),
  site: 'https://unfgws.github.io',
  base,
  trailingSlash: 'always',
  vite: {
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    ...(privateRuntimeResolver ? {
      cacheDir: join(runtimeRoot, 'lastfm-vite-cache'),
      plugins: [privateRuntimeResolver],
      server: { fs: { allow: [process.cwd(), runtimeRoot] } },
    } : {}),
  },
};
