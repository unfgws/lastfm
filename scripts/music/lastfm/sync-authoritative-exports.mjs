import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseScrobblesExport } from './parse-scrobbles.mjs';
import { parseLovedTracksExport } from './parse-loved-tracks.mjs';
import { createEmptyArchive, mergeNormalizedImport, validateArchive } from '../../../src/lib/music/lastfm/archive.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const archivePath = resolve(root, 'src/data/music/lastfm/normalized/archive.json');
const rawDirectory = resolve(root, 'src/data/music/lastfm/raw');

function parseArgs(args) {
  const result = {};
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!['--scrobbles', '--loved'].includes(key) || !args[index + 1]) {
      throw new Error('Usage: node scripts/music/lastfm/sync-authoritative-exports.mjs --scrobbles <full-history.json> --loved <loved-tracks.json>');
    }
    result[key.slice(2)] = resolve(process.cwd(), args[++index]);
  }
  if (!result.scrobbles || !result.loved) throw new Error('Both --scrobbles and --loved are required.');
  return result;
}

async function preserveRawFile(path) {
  const bytes = await readFile(path);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const storedPath = resolve(rawDirectory, `${hash}-${basename(path)}`);
  await mkdir(rawDirectory, { recursive: true });
  try { await copyFile(path, storedPath, 1); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!(await readFile(storedPath)).equals(bytes)) throw new Error(`Immutable raw export path exists with different contents: ${storedPath}`);
  }
  return { bytes, hash, filename: basename(path) };
}

const args = parseArgs(process.argv.slice(2));
const [scrobblesRaw, lovedRaw] = await Promise.all([preserveRawFile(args.scrobbles), preserveRawFile(args.loved)]);
const scrobblesRoot = JSON.parse(scrobblesRaw.bytes.toString('utf8'));
const lovedRoot = JSON.parse(lovedRaw.bytes.toString('utf8'));
const scrobblesEnvelope = parseScrobblesExport(scrobblesRoot, { sourceFilename: scrobblesRaw.filename, completeness: 'complete' });
const lovedEnvelope = parseLovedTracksExport(lovedRoot, { sourceFilename: lovedRaw.filename });

let archive = createEmptyArchive();
let scrobbleImport = mergeNormalizedImport(archive, scrobblesEnvelope, { rawSha256: scrobblesRaw.hash, filename: scrobblesRaw.filename });
if (scrobbleImport.report.scrobblesAdded !== scrobblesEnvelope.scrobbles.length || scrobbleImport.report.duplicates || scrobbleImport.report.conflicts.length) {
  throw new Error(`Scrobbles export did not import one-for-one: ${JSON.stringify(scrobbleImport.report)}`);
}
let lovedImport = mergeNormalizedImport(scrobbleImport.archive, lovedEnvelope, { rawSha256: lovedRaw.hash, filename: lovedRaw.filename });
if (lovedImport.report.lovedTracksAdded !== lovedEnvelope.lovedTracks.length || lovedImport.report.duplicates || lovedImport.report.conflicts.length) {
  throw new Error(`Loved export did not import one-for-one: ${JSON.stringify(lovedImport.report)}`);
}
archive = lovedImport.archive;
validateArchive(archive);
const temporaryPath = `${archivePath}.tmp`;
await writeFile(temporaryPath, `${JSON.stringify(archive, null, 2)}\n`, 'utf8');
await rename(temporaryPath, archivePath);
process.stdout.write(`${JSON.stringify({
  scrobbles: archive.scrobbles.length,
  lovedTracks: archive.lovedTracks.length,
  conflicts: archive.conflicts.length,
  sourceImports: archive.imports.map(({ filename, sourceRecordCount, id }) => ({ filename, sourceRecordCount, id })),
}, null, 2)}\n`);
