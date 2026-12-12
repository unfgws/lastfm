import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOVED_TRACK_CONTRACT = 'lastfm-loved-tracks-v1';
const PLACEHOLDER_ART_HASH = '2a96cbd8b46e442fc41c2b86b821562f';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const textOrNull = (value) => typeof value === 'string' && value.length > 0 ? value : null;

function optionalString(value, path) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new TypeError(`${path}: expected a string or null`);
  return value;
}

function parseLastfmUrl(value, path) {
  const raw = optionalString(value, path);
  if (raw === null) return null;
  let parsed;
  try { parsed = new URL(raw); } catch { throw new TypeError(`${path}: expected a valid URL`); }
  if (parsed.protocol !== 'https:' || !['www.last.fm', 'last.fm'].includes(parsed.hostname)) {
    throw new TypeError(`${path}: expected an HTTPS Last.fm URL`);
  }
  return raw;
}

function entity(type, name, mbid, url, artist = null) {
  const normalizedMbid = textOrNull(mbid);
  const identity = normalizedMbid
    ? `${type}:mbid:${normalizedMbid.toLocaleLowerCase('en')}`
    : `${type}:name:${name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en')}${artist ? `:artist:${artist.mbid ? `mbid:${artist.mbid.toLocaleLowerCase('en')}` : artist.name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en')}` : ''}`;
  return {
    id: `${type}-${sha256(identity).slice(0, 20)}`,
    name,
    mbid: normalizedMbid,
    url,
  };
}

function requiredName(value, path) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new TypeError(`${path}: expected a non-empty string`);
  return value;
}

function normalizeLovedRecord(raw, index) {
  const path = `records[${index}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError(`${path}: expected an object`);
  if (!raw.artist || typeof raw.artist !== 'object' || Array.isArray(raw.artist)) throw new TypeError(`${path}.artist: expected an object`);
  if (!raw.date || typeof raw.date !== 'object' || Array.isArray(raw.date)) throw new TypeError(`${path}.date: expected an object`);

  const artistName = requiredName(raw.artist.name, `${path}.artist.name`);
  const trackName = requiredName(raw.name, `${path}.name`);
  const artistMbid = optionalString(raw.artist.mbid, `${path}.artist.mbid`);
  const trackMbid = optionalString(raw.mbid, `${path}.mbid`);
  const artist = entity('artist', artistName, artistMbid, parseLastfmUrl(raw.artist.url, `${path}.artist.url`));
  const track = entity('track', trackName, trackMbid, parseLastfmUrl(raw.url, `${path}.url`), artist);
  const sourceValue = raw.date.uts;
  if (typeof sourceValue !== 'string' || !/^\d+$/u.test(sourceValue)) throw new TypeError(`${path}.date.uts: expected a Unix timestamp string`);
  const unixSeconds = Number(sourceValue);
  if (!Number.isSafeInteger(unixSeconds) || unixSeconds < 0) throw new TypeError(`${path}.date.uts: timestamp is outside the supported range`);

  if (raw.image !== undefined && raw.image !== null && !Array.isArray(raw.image)) throw new TypeError(`${path}.image: expected an array or null`);
  const artwork = Array.isArray(raw.image) ? raw.image.map((entry, imageIndex) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError(`${path}.image[${imageIndex}]: expected an object`);
    return {
      size: optionalString(entry.size, `${path}.image[${imageIndex}].size`),
      url: optionalString(entry['#text'], `${path}.image[${imageIndex}].#text`),
      placeholder: typeof entry['#text'] === 'string' && entry['#text'].includes(PLACEHOLDER_ART_HASH),
    };
  }) : undefined;

  if (raw.streamable !== undefined && raw.streamable !== null && (typeof raw.streamable !== 'object' || Array.isArray(raw.streamable))) {
    throw new TypeError(`${path}.streamable: expected an object or null`);
  }
  const streamable = raw.streamable ? {
    fulltrack: optionalString(raw.streamable.fulltrack, `${path}.streamable.fulltrack`),
    text: optionalString(raw.streamable['#text'], `${path}.streamable.#text`),
  } : undefined;

  return {
    id: `loved-${sha256(`${artist.id}\n${track.id}\n${sourceValue}`).slice(0, 24)}`,
    artist,
    track,
    timestamp: {
      unixSeconds,
      isoUtc: new Date(unixSeconds * 1000).toISOString(),
      sourceValue,
      sourceText: textOrNull(raw.date['#text']),
      quality: 'exact',
    },
    ...(artwork ? { artwork } : {}),
    ...(streamable ? { streamable } : {}),
    sourceValues: {
      artistMbid,
      trackMbid,
    },
  };
}

export function parseLovedTracksExport(root, { account = 'unfgws', sourceFilename = null } = {}) {
  if (!Array.isArray(root) || root.length !== 1 || !Array.isArray(root[0])) {
    throw new TypeError('root: expected a one-item array containing the loved-track records array');
  }
  const records = root[0].map((record, index) => ({
    ...normalizeLovedRecord(record, index),
    source: { section: 'lovedTracks', page: 1, row: index + 1 },
  }));
  return {
    contract: LOVED_TRACK_CONTRACT,
    account,
    source: { name: 'Last.fm downloaded loved-tracks JSON', version: 'observed-single-list-v1', filename: sourceFilename, rootShape: 'array-of-one-record-array' },
    semantics: 'loved-track; date is when the track was loved, not a scrobble timestamp',
    lovedTracks: records,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const inputIndex = args.indexOf('--input');
  const outputIndex = args.indexOf('--output');
  if (inputIndex < 0 || outputIndex < 0 || !args[inputIndex + 1] || !args[outputIndex + 1]) {
    throw new Error('Usage: node scripts/music/lastfm/parse-loved-tracks.mjs --input <export.json> --output <normalized.json>');
  }
  const inputPath = args[inputIndex + 1];
  const outputPath = args[outputIndex + 1];
  const source = await readFile(inputPath, 'utf8');
  const parsed = parseLovedTracksExport(JSON.parse(source), { sourceFilename: inputPath.split(/[\\/]/u).at(-1) });
  await writeFile(outputPath, `${JSON.stringify(parsed, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`Parsed ${parsed.lovedTracks.length} loved tracks into ${outputPath}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
