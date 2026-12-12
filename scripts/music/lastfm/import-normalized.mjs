import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmptyArchive, mergeNormalizedImport, validateArchive, validateLovedTracksEnvelope, validateNormalizedEnvelope } from '../../../src/lib/music/lastfm/archive.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const defaults = {
  archive: resolve(root, 'src/data/music/lastfm/normalized/archive.json'),
  rawDirectory: resolve(root, 'src/data/music/lastfm/raw'),
};

function parseArgs(args) {
  const result = {};
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!['--raw', '--normalized', '--archive-file', '--raw-directory'].includes(key) || !args[index + 1]) throw new Error('Usage: node scripts/music/lastfm/import-normalized.mjs --raw <original-export.json> --normalized <normalized-envelope.json> [--archive-file <archive.json> --raw-directory <dir>]');
    result[key.slice(2)] = args[++index];
  }
  if (!result.raw || !result.normalized) throw new Error('Both --raw and --normalized are required.');
  result.archiveFile = resolve(process.cwd(), result['archive-file'] ?? defaults.archive);
  result.rawDirectory = resolve(process.cwd(), result['raw-directory'] ?? defaults.rawDirectory);
  return result;
}

const { raw, normalized, archiveFile: archivePath, rawDirectory } = parseArgs(process.argv.slice(2));
const rawPath = resolve(process.cwd(), raw);
const normalizedPath = resolve(process.cwd(), normalized);
const rawBytes = await readFile(rawPath);
const rawSha256 = createHash('sha256').update(rawBytes).digest('hex');
const envelope = JSON.parse(await readFile(normalizedPath, 'utf8'));
if (envelope?.contract === 'lastfm-loved-tracks-v1') validateLovedTracksEnvelope(envelope);
else validateNormalizedEnvelope(envelope);
let archive;
try { archive = JSON.parse(await readFile(archivePath, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; archive = createEmptyArchive(); }
validateArchive(archive);

await mkdir(rawDirectory, { recursive: true });
const rawStoredPath = resolve(rawDirectory, `${rawSha256}-${basename(rawPath)}`);
try { await copyFile(rawPath, rawStoredPath, 1); }
catch (error) {
  if (error.code !== 'EEXIST') throw error;
  const stored = await readFile(rawStoredPath);
  if (!stored.equals(rawBytes)) throw new Error(`Immutable raw export path exists with different contents: ${rawStoredPath}`);
}

const { archive: nextArchive, report } = mergeNormalizedImport(archive, envelope, {
  rawSha256,
  filename: basename(rawPath),
  importedAt: new Date().toISOString(),
});
if (!report.alreadyImported) {
  const temporaryPath = `${archivePath}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(nextArchive, null, 2)}\n`, 'utf8');
  await rename(temporaryPath, archivePath);
}
process.stdout.write(`${JSON.stringify({ ...report, rawStoredPath: rawStoredPath.slice(root.length + 1) }, null, 2)}\n`);
