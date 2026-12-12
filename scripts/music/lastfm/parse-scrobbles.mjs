import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLACEHOLDER_ART_HASH = '2a96cbd8b46e442fc41c2b86b821562f';

function requireObject(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${path}: expected an object`);
  return value;
}

function requiredString(value, path) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new TypeError(`${path}: expected a non-empty string`);
  return value;
}

function rawMbid(value, path) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new TypeError(`${path}: expected a string`);
  return value;
}

function lastfmUrl(value, path) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new TypeError(`${path}: expected a string`);
  let parsed;
  try { parsed = new URL(value); } catch { throw new TypeError(`${path}: expected a valid URL`); }
  if (parsed.protocol !== 'https:' || !['www.last.fm', 'last.fm'].includes(parsed.hostname)) {
    throw new TypeError(`${path}: expected an HTTPS Last.fm URL`);
  }
  return value;
}

function parseRecord(raw, pageIndex, rowIndex) {
  const path = `pages[${pageIndex}][${rowIndex}]`;
  requireObject(raw, path);
  const artistRaw = requireObject(raw.artist, `${path}.artist`);
  const albumRaw = requireObject(raw.album, `${path}.album`);
  const dateRaw = requireObject(raw.date, `${path}.date`);
  const artistName = requiredString(artistRaw['#text'], `${path}.artist.#text`);
  const trackName = requiredString(raw.name, `${path}.name`);
  const albumNameRaw = typeof albumRaw['#text'] === 'string' ? albumRaw['#text'] : null;
  if (albumRaw['#text'] !== undefined && albumRaw['#text'] !== null && typeof albumRaw['#text'] !== 'string') {
    throw new TypeError(`${path}.album.#text: expected a string or null`);
  }
  const sourceTimestamp = dateRaw.uts;
  if (typeof sourceTimestamp !== 'string' || !/^\d+$/u.test(sourceTimestamp)) {
    throw new TypeError(`${path}.date.uts: expected a Unix timestamp string`);
  }
  const unixSeconds = Number(sourceTimestamp);
  if (!Number.isSafeInteger(unixSeconds) || unixSeconds < 0 || !Number.isFinite(new Date(unixSeconds * 1000).getTime())) {
    throw new TypeError(`${path}.date.uts: timestamp is outside the supported range`);
  }
  if (dateRaw['#text'] !== undefined && dateRaw['#text'] !== null && typeof dateRaw['#text'] !== 'string') {
    throw new TypeError(`${path}.date.#text: expected a string or null`);
  }

  let artwork;
  if (raw.image !== undefined && raw.image !== null) {
    if (!Array.isArray(raw.image)) throw new TypeError(`${path}.image: expected an array`);
    artwork = raw.image.map((imageRaw, imageIndex) => {
      const imagePath = `${path}.image[${imageIndex}]`;
      requireObject(imageRaw, imagePath);
      const imageUrl = imageRaw['#text'];
      if (imageUrl !== undefined && imageUrl !== null && typeof imageUrl !== 'string') throw new TypeError(`${imagePath}.#text: expected a string or null`);
      if (imageRaw.size !== undefined && imageRaw.size !== null && typeof imageRaw.size !== 'string') throw new TypeError(`${imagePath}.size: expected a string or null`);
      return {
        size: imageRaw.size ?? null,
        url: imageUrl ?? null,
        placeholder: typeof imageUrl === 'string' && imageUrl.includes(PLACEHOLDER_ART_HASH),
      };
    });
  }

  if (raw.streamable !== undefined && raw.streamable !== null && typeof raw.streamable !== 'string') {
    throw new TypeError(`${path}.streamable: expected a string or null`);
  }

  return {
    artist: {
      name: artistName,
      mbid: rawMbid(artistRaw.mbid, `${path}.artist.mbid`),
      url: null,
    },
    track: {
      name: trackName,
      mbid: rawMbid(raw.mbid, `${path}.mbid`),
      url: lastfmUrl(raw.url, `${path}.url`),
    },
    album: albumNameRaw?.trim() ? {
      name: albumNameRaw,
      mbid: rawMbid(albumRaw.mbid, `${path}.album.mbid`),
      url: null,
    } : null,
    timestamp: {
      unixSeconds,
      sourceValue: sourceTimestamp,
      sourceText: typeof dateRaw['#text'] === 'string' ? dateRaw['#text'] : null,
      quality: 'exact',
    },
    source: { section: 'scrobbles', page: pageIndex + 1, row: rowIndex + 1 },
    sourceValues: {
      artistMbid: rawMbid(artistRaw.mbid, `${path}.artist.mbid`),
      trackMbid: rawMbid(raw.mbid, `${path}.mbid`),
      albumMbid: rawMbid(albumRaw.mbid, `${path}.album.mbid`),
      albumName: albumNameRaw,
      streamable: raw.streamable ?? null,
      artwork: artwork ?? null,
    },
  };
}

export function parseScrobblesExport(root, { account = 'unfgws', sourceFilename = null, completeness = 'complete' } = {}) {
  if (!Array.isArray(root) || root.length === 0 || root.some((page) => !Array.isArray(page) || page.length === 0)) {
    throw new TypeError('root: expected a non-empty array of non-empty page arrays');
  }
  if (!['complete', 'partial', 'unknown'].includes(completeness)) throw new TypeError('completeness: expected complete, partial, or unknown');
  const scrobbles = root.flatMap((page, pageIndex) => page.map((row, rowIndex) => parseRecord(row, pageIndex, rowIndex)));
  const timestamps = scrobbles.map((row) => row.timestamp.unixSeconds);
  return {
    contract: 'lastfm-normalized-v1',
    account,
    source: {
      name: 'Last.fm downloaded scrobbles JSON',
      version: 'observed-nested-pages-v1',
      filename: sourceFilename,
      pageCount: root.length,
      recordCount: scrobbles.length,
    },
    coverage: {
      completeness,
      completenessBasis: completeness === 'complete' ? 'user-identified-full-history-export' : 'not-declared-complete',
      fromUnixSeconds: Math.min(...timestamps),
      toUnixSeconds: Math.max(...timestamps),
    },
    scrobbles,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const inputIndex = args.indexOf('--input');
  const outputIndex = args.indexOf('--output');
  if (inputIndex < 0 || outputIndex < 0 || !args[inputIndex + 1] || !args[outputIndex + 1]) {
    throw new Error('Usage: node scripts/music/lastfm/parse-scrobbles.mjs --input <export.json> --output <normalized.json>');
  }
  const inputPath = args[inputIndex + 1];
  const outputPath = args[outputIndex + 1];
  const parsed = parseScrobblesExport(JSON.parse(await readFile(inputPath, 'utf8')), {
    sourceFilename: inputPath.split(/[\\/]/u).at(-1),
  });
  await writeFile(outputPath, `${JSON.stringify(parsed, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`Parsed ${parsed.scrobbles.length} scrobbles from ${parsed.source.pageCount} pages into ${outputPath}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
