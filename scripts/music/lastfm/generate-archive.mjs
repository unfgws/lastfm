import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildArchiveIndex, createEmptyArchive, validateArchive } from '../../../src/lib/music/lastfm/archive.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const archivePath = resolve(root, 'src/data/music/lastfm/normalized/archive.json');
const indexPath = resolve(root, 'src/data/music/lastfm/generated/archive-index.json');

let archive;
try {
  archive = JSON.parse(await readFile(archivePath, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  archive = createEmptyArchive();
}
validateArchive(archive);
const index = buildArchiveIndex(archive);
const temporaryPath = `${indexPath}.tmp`;
await writeFile(temporaryPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
await rename(temporaryPath, indexPath);
process.stdout.write(`Generated Last.fm archive index: ${archive.scrobbles.length} scrobbles, ${index.entities.artists.length} artists, ${index.entities.albums.length} albums, ${index.entities.tracks.length} tracks.\n`);
