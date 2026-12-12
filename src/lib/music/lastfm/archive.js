import { createHash } from 'node:crypto';

export const LASTFM_ACCOUNT = 'unfgws';
export const NORMALIZED_CONTRACT = 'lastfm-normalized-v1';
export const ARCHIVE_SCHEMA_VERSION = 1;
export const HISTORY_PAGE_SIZE = 50;

const PERIODS = [
  { id: 'overall', label: 'All time', subtract: null },
  { id: '7day', label: 'Last 7 days', subtract: (d) => new Date(d.getTime() - 7 * 86400_000) },
  { id: '30day', label: 'Last 30 days', subtract: (d) => new Date(d.getTime() - 30 * 86400_000) },
  { id: '90day', label: 'Last 90 days', subtract: (d) => new Date(d.getTime() - 90 * 86400_000) },
  { id: '180day', label: 'Last 180 days', subtract: (d) => new Date(d.getTime() - 180 * 86400_000) },
  { id: '365day', label: 'Last 365 days', subtract: (d) => new Date(d.getTime() - 365 * 86400_000) },
];

function shiftUtcMonth(date, delta) {
  const shifted = new Date(date);
  const day = shifted.getUTCDate();
  shifted.setUTCDate(1);
  shifted.setUTCMonth(shifted.getUTCMonth() + delta);
  const finalDay = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)).getUTCDate();
  shifted.setUTCDate(Math.min(day, finalDay));
  return shifted;
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const jsonKey = (value) => JSON.stringify(value);
const normalizedText = (value) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en');

function fail(path, message) {
  throw new TypeError(`${path}: ${message}`);
}

function optionalText(value, path) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') fail(path, 'expected a string or null');
  return value;
}

function safeLastfmUrl(value, path) {
  const url = optionalText(value, path);
  if (url === null) return null;
  let parsed;
  try { parsed = new URL(url); } catch { fail(path, 'expected a valid Last.fm URL'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.last.fm') fail(path, 'only https://www.last.fm URLs are accepted');
  return url;
}

function entityIdentity(type, entity, artist = null) {
  if (entity.mbid) return `${type}:mbid:${entity.mbid.toLocaleLowerCase('en')}`;
  const name = normalizedText(entity.name);
  const artistKey = artist ? (artist.mbid ? `mbid:${artist.mbid.toLocaleLowerCase('en')}` : normalizedText(artist.name)) : '';
  return `${type}:name:${name}${artistKey ? `:artist:${artistKey}` : ''}`;
}

function normalizeEntity(value, type, path, artist = null) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) fail(path, 'expected an entity object or null');
  if (typeof value.name !== 'string' || !value.name.trim()) fail(`${path}.name`, 'expected a non-empty string');
  const entity = {
    name: value.name,
    mbid: optionalText(value.mbid, `${path}.mbid`),
    url: safeLastfmUrl(value.url, `${path}.url`),
  };
  entity.id = `${type}-${sha256(entityIdentity(type, entity, artist)).slice(0, 20)}`;
  return entity;
}

function normalizeTimestamp(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'expected a timestamp object');
  const unixSeconds = value.unixSeconds;
  const quality = value.quality;
  if (unixSeconds !== null && (!Number.isSafeInteger(unixSeconds) || unixSeconds < 0)) fail(`${path}.unixSeconds`, 'expected a non-negative integer or null');
  if (!['exact', 'date-only', 'unknown'].includes(quality)) fail(`${path}.quality`, 'expected exact, date-only, or unknown');
  if (quality === 'exact' && unixSeconds === null) fail(`${path}.unixSeconds`, 'exact timestamps require unixSeconds');
  if (quality !== 'exact' && unixSeconds !== null) fail(`${path}.quality`, 'only exact timestamps may include unixSeconds');
  const sourceValue = value.sourceValue;
  if (sourceValue !== null && typeof sourceValue !== 'string' && typeof sourceValue !== 'number') fail(`${path}.sourceValue`, 'expected string, number, or null');
  let isoUtc = null;
  if (unixSeconds !== null) {
    const milliseconds = unixSeconds * 1000;
    const date = new Date(milliseconds);
    if (!Number.isFinite(date.getTime())) fail(`${path}.unixSeconds`, 'timestamp is outside the supported date range');
    isoUtc = date.toISOString();
  }
  const sourceText = value.sourceText;
  if (sourceText !== undefined && sourceText !== null && typeof sourceText !== 'string') fail(`${path}.sourceText`, 'expected a string or null');
  return { unixSeconds, isoUtc, sourceValue: sourceValue ?? null, quality, ...(sourceText !== undefined ? { sourceText } : {}) };
}

function normalizedRecord(raw, account, importId, sourceIndex) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`scrobbles[${sourceIndex}]`, 'expected an object');
  const artist = normalizeEntity(raw.artist, 'artist', `scrobbles[${sourceIndex}].artist`);
  const track = normalizeEntity(raw.track, 'track', `scrobbles[${sourceIndex}].track`, artist);
  const album = normalizeEntity(raw.album, 'album', `scrobbles[${sourceIndex}].album`, artist);
  if (!artist || !track) fail(`scrobbles[${sourceIndex}]`, 'artist and track are required');
  const timestamp = normalizeTimestamp(raw.timestamp, `scrobbles[${sourceIndex}].timestamp`);
  const sourceEventId = optionalText(raw.sourceEventId, `scrobbles[${sourceIndex}].sourceEventId`);
  const identity = sourceEventId
    ? ['event', account, sourceEventId]
    : timestamp.unixSeconds === null
      ? ['unkeyed', importId, sourceIndex]
      : ['play', timestamp.unixSeconds, entityIdentity('artist', artist), entityIdentity('track', track, artist)];
  const identityKey = sha256(jsonKey(identity));
  const sourceValues = raw.sourceValues && typeof raw.sourceValues === 'object' && !Array.isArray(raw.sourceValues) ? structuredClone(raw.sourceValues) : null;
  const metadataKey = sha256(jsonKey({ artist, track, album, timestamp, sourceEventId, sourceValues }));
  const source = raw.source && typeof raw.source === 'object' && !Array.isArray(raw.source)
    ? {
        importId,
        section: optionalText(raw.source.section, `scrobbles[${sourceIndex}].source.section`),
        page: raw.source.page ?? null,
        row: raw.source.row ?? sourceIndex,
      }
    : { importId, section: null, page: null, row: sourceIndex };
  return { account, artist, track, album, timestamp, sourceEventId, identityKey, metadataKey, source, sourceValues, id: null };
}

function normalizedLovedRecord(raw, account, importId, sourceIndex) {
  const path = `lovedTracks[${sourceIndex}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(path, 'expected an object');
  const artist = normalizeEntity(raw.artist, 'artist', `${path}.artist`);
  const track = normalizeEntity(raw.track, 'track', `${path}.track`, artist);
  if (!artist || !track) fail(path, 'artist and track are required');
  const timestamp = normalizeTimestamp(raw.timestamp, `${path}.timestamp`);
  if (timestamp.unixSeconds === null || timestamp.quality !== 'exact') fail(`${path}.timestamp`, 'loved-track dates must be exact timestamps');
  const identityKey = sha256(jsonKey(['love', entityIdentity('artist', artist), entityIdentity('track', track, artist), timestamp.unixSeconds]));
  const sourceValues = raw.sourceValues && typeof raw.sourceValues === 'object' && !Array.isArray(raw.sourceValues) ? structuredClone(raw.sourceValues) : null;
  const artwork = Array.isArray(raw.artwork) ? structuredClone(raw.artwork) : null;
  const streamable = raw.streamable && typeof raw.streamable === 'object' && !Array.isArray(raw.streamable) ? structuredClone(raw.streamable) : null;
  const metadataKey = sha256(jsonKey({ artist, track, timestamp, sourceValues, artwork, streamable }));
  const source = raw.source && typeof raw.source === 'object' && !Array.isArray(raw.source)
    ? { importId, section: optionalText(raw.source.section, `${path}.source.section`), page: raw.source.page ?? null, row: raw.source.row ?? sourceIndex }
    : { importId, section: 'lovedTracks', page: null, row: sourceIndex };
  return {
    id: null, account, artist, track, timestamp, identityKey, metadataKey, source,
    sourceValues, artwork, streamable,
  };
}

export function validateNormalizedEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) fail('envelope', 'expected an object');
  if (envelope.contract !== NORMALIZED_CONTRACT) fail('contract', `expected ${NORMALIZED_CONTRACT}; raw export adapters are intentionally not inferred`);
  if (envelope.account !== LASTFM_ACCOUNT) fail('account', `expected ${LASTFM_ACCOUNT}`);
  if (!Array.isArray(envelope.scrobbles)) fail('scrobbles', 'expected an array');
  if (envelope.source !== undefined && (!envelope.source || typeof envelope.source !== 'object' || Array.isArray(envelope.source))) fail('source', 'expected an object');
  if (envelope.coverage !== undefined) {
    const c = envelope.coverage;
    if (!c || typeof c !== 'object' || Array.isArray(c)) fail('coverage', 'expected an object');
    if (c.completeness !== undefined && !['complete', 'partial', 'unknown'].includes(c.completeness)) fail('coverage.completeness', 'expected complete, partial, or unknown');
    for (const key of ['fromUnixSeconds', 'toUnixSeconds']) {
      if (c[key] !== undefined && c[key] !== null && (!Number.isSafeInteger(c[key]) || c[key] < 0)) fail(`coverage.${key}`, 'expected a non-negative integer or null');
    }
    if (c.fromUnixSeconds != null && c.toUnixSeconds != null && c.fromUnixSeconds > c.toUnixSeconds) fail('coverage', 'fromUnixSeconds must not exceed toUnixSeconds');
  }
  envelope.scrobbles.forEach((record, index) => normalizedRecord(record, LASTFM_ACCOUNT, '0'.repeat(64), index));
  return true;
}

export function validateLovedTracksEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) fail('envelope', 'expected an object');
  if (envelope.contract !== 'lastfm-loved-tracks-v1') fail('contract', 'expected lastfm-loved-tracks-v1');
  if (envelope.account !== LASTFM_ACCOUNT) fail('account', `expected ${LASTFM_ACCOUNT}`);
  if (!Array.isArray(envelope.lovedTracks)) fail('lovedTracks', 'expected an array');
  envelope.lovedTracks.forEach((record, index) => normalizedLovedRecord(record, LASTFM_ACCOUNT, '0'.repeat(64), index));
  return true;
}

export function createEmptyArchive(account = LASTFM_ACCOUNT) {
  if (account !== LASTFM_ACCOUNT) fail('account', `expected ${LASTFM_ACCOUNT}`);
  return { schemaVersion: ARCHIVE_SCHEMA_VERSION, account, imports: [], scrobbles: [], lovedTracks: [], conflicts: [] };
}

export function validateArchive(archive) {
  if (!archive || typeof archive !== 'object' || Array.isArray(archive)) fail('archive', 'expected an object');
  if (archive.schemaVersion !== ARCHIVE_SCHEMA_VERSION) fail('archive.schemaVersion', `expected ${ARCHIVE_SCHEMA_VERSION}`);
  if (archive.account !== LASTFM_ACCOUNT) fail('archive.account', `expected ${LASTFM_ACCOUNT}`);
  for (const key of ['imports', 'scrobbles', 'lovedTracks', 'conflicts']) if (!Array.isArray(archive[key])) fail(`archive.${key}`, 'expected an array');
  const ids = new Set();
  for (const [index, entry] of archive.imports.entries()) {
    if (!entry || typeof entry !== 'object' || !/^[a-f0-9]{64}$/u.test(entry.id ?? '')) fail(`archive.imports[${index}].id`, 'expected a SHA-256 import id');
    if (!Number.isFinite(Date.parse(entry.importedAt))) fail(`archive.imports[${index}].importedAt`, 'expected an ISO timestamp');
    if (!Number.isInteger(entry.sourceRecordCount) || entry.sourceRecordCount < 0) fail(`archive.imports[${index}].sourceRecordCount`, 'expected a non-negative integer');
  }
  for (const [index, row] of archive.scrobbles.entries()) {
    const path = `archive.scrobbles[${index}]`;
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id.startsWith('scrobble-')) fail(`${path}.id`, 'expected a stable scrobble id');
    if (ids.has(row.id)) fail(`${path}.id`, 'duplicate stable scrobble id');
    ids.add(row.id);
    if (row.account !== archive.account) fail(`${path}.account`, 'does not match archive account');
    for (const key of ['identityKey', 'metadataKey']) if (!/^[a-f0-9]{64}$/u.test(row[key] ?? '')) fail(`${path}.${key}`, 'expected a SHA-256 fingerprint');
    for (const key of ['artist', 'track']) {
      const entity = row[key];
      if (!entity || typeof entity.name !== 'string' || !entity.name.trim() || typeof entity.id !== 'string') fail(`${path}.${key}`, 'expected a normalized entity');
    }
    if (row.album !== null && (!row.album || typeof row.album.name !== 'string' || !row.album.name.trim() || typeof row.album.id !== 'string')) fail(`${path}.album`, 'expected a normalized entity or null');
    const timestamp = normalizeTimestamp(row.timestamp, `${path}.timestamp`);
    if (row.timestamp.isoUtc !== timestamp.isoUtc) fail(`${path}.timestamp.isoUtc`, 'does not match unixSeconds');
    if (!row.source || typeof row.source !== 'object' || typeof row.source.importId !== 'string') fail(`${path}.source`, 'expected source provenance');
  }
  for (const [index, row] of archive.lovedTracks.entries()) {
    const path = `archive.lovedTracks[${index}]`;
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id.startsWith('loved-')) fail(`${path}.id`, 'expected a stable loved-track id');
    if (ids.has(row.id)) fail(`${path}.id`, 'duplicate stable event id');
    ids.add(row.id);
    if (row.account !== archive.account) fail(`${path}.account`, 'does not match archive account');
    for (const key of ['identityKey', 'metadataKey']) if (!/^[a-f0-9]{64}$/u.test(row[key] ?? '')) fail(`${path}.${key}`, 'expected a SHA-256 fingerprint');
    for (const key of ['artist', 'track']) {
      const entity = row[key];
      if (!entity || typeof entity.name !== 'string' || !entity.name.trim() || typeof entity.id !== 'string') fail(`${path}.${key}`, 'expected a normalized entity');
    }
    const timestamp = normalizeTimestamp(row.timestamp, `${path}.timestamp`);
    if (timestamp.unixSeconds === null || timestamp.quality !== 'exact') fail(`${path}.timestamp`, 'expected an exact loved timestamp');
    if (row.timestamp.isoUtc !== timestamp.isoUtc) fail(`${path}.timestamp.isoUtc`, 'does not match unixSeconds');
    if (!row.source || typeof row.source !== 'object' || typeof row.source.importId !== 'string') fail(`${path}.source`, 'expected source provenance');
  }
  for (const [index, conflict] of archive.conflicts.entries()) {
    if (!conflict || typeof conflict !== 'object' || !/^[a-f0-9]{64}$/u.test(conflict.identityKey ?? '') || conflict.status !== 'needs-review') fail(`archive.conflicts[${index}]`, 'invalid conflict record');
  }
  return true;
}

export function mergeNormalizedImport(archiveInput, envelope, options = {}) {
  validateArchive(archiveInput);
  const lovedImport = envelope?.contract === 'lastfm-loved-tracks-v1';
  if (lovedImport) validateLovedTracksEnvelope(envelope);
  else validateNormalizedEnvelope(envelope);
  const archive = structuredClone(archiveInput);
  const rawSha256 = options.rawSha256 ?? sha256(JSON.stringify(envelope));
  if (!/^[a-f0-9]{64}$/u.test(rawSha256)) fail('rawSha256', 'expected a lowercase SHA-256 hex digest');
  const importId = rawSha256;
  const prior = archive.imports.find((entry) => entry.id === importId);
  if (prior) return { archive, report: { importId, alreadyImported: true, imported: 0, added: 0, scrobblesAdded: 0, lovedTracksAdded: 0, duplicates: 0, conflicts: [], invalid: 0 } };

  const sourceRows = lovedImport ? [] : envelope.scrobbles.map((record, index) => normalizedRecord(record, archive.account, importId, index));
  const sourceLoved = lovedImport ? envelope.lovedTracks.map((record, index) => normalizedLovedRecord(record, archive.account, importId, index)) : [];
  const oldByIdentity = new Map();
  for (const row of archive.scrobbles) {
    const group = oldByIdentity.get(row.identityKey) ?? [];
    group.push(row);
    oldByIdentity.set(row.identityKey, group);
  }
  const incomingByIdentity = new Map();
  for (const row of sourceRows) {
    const group = incomingByIdentity.get(row.identityKey) ?? [];
    group.push(row);
    incomingByIdentity.set(row.identityKey, group);
  }

  const report = { importId, alreadyImported: false, imported: sourceRows.length + sourceLoved.length, added: 0, scrobblesAdded: 0, lovedTracksAdded: 0, duplicates: 0, conflicts: [], invalid: 0 };
  const addedRows = [];
  for (const [identityKey, incoming] of incomingByIdentity) {
    const existing = oldByIdentity.get(identityKey) ?? [];
    const existingMetaKeys = new Set(existing.map((row) => row.metadataKey));
    const incomingMetaKeys = new Set(incoming.map((row) => row.metadataKey));
    const hasConflict = existing.length > 0 && [...incomingMetaKeys].some((key) => !existingMetaKeys.has(key));
    if (hasConflict) {
      const conflict = {
        identityKey,
        existingIds: existing.map((row) => row.id).sort(),
        incoming: incoming.filter((row) => !existingMetaKeys.has(row.metadataKey)),
        importId,
        status: 'needs-review',
      };
      archive.conflicts.push(conflict);
      report.conflicts.push({ identityKey, existingIds: conflict.existingIds, incomingCount: conflict.incoming.length });
    }
    const variants = new Map();
    for (const row of incoming) {
      const group = variants.get(row.metadataKey) ?? [];
      group.push(row);
      variants.set(row.metadataKey, group);
    }
    for (const [metadataKey, rows] of variants) {
      const oldVariants = existing.filter((row) => row.metadataKey === metadataKey);
      if (oldVariants.length) report.duplicates += Math.min(oldVariants.length, rows.length);
      if (hasConflict && !existingMetaKeys.has(metadataKey)) continue;
      const addCount = Math.max(0, rows.length - oldVariants.length);
      for (let offset = 0; offset < addCount; offset += 1) {
        const row = rows[oldVariants.length + offset];
        row.id = `scrobble-${sha256(`${identityKey}:${metadataKey}:${oldVariants.length + offset}`).slice(0, 24)}`;
        addedRows.push(row);
      }
    }
  }
  archive.scrobbles.push(...addedRows);
  archive.scrobbles.sort(compareScrobbles);
  report.scrobblesAdded = addedRows.length;

  if (sourceLoved.length) {
    const oldLovedByIdentity = new Map();
    for (const row of archive.lovedTracks) {
      const group = oldLovedByIdentity.get(row.identityKey) ?? [];
      group.push(row);
      oldLovedByIdentity.set(row.identityKey, group);
    }
    const incomingLovedByIdentity = new Map();
    for (const row of sourceLoved) {
      const group = incomingLovedByIdentity.get(row.identityKey) ?? [];
      group.push(row);
      incomingLovedByIdentity.set(row.identityKey, group);
    }
    const lovedToAdd = [];
    for (const [identityKey, incoming] of incomingLovedByIdentity) {
      const existing = oldLovedByIdentity.get(identityKey) ?? [];
      const oldMetadata = new Set(existing.map((row) => row.metadataKey));
      const incomingMetadata = new Set(incoming.map((row) => row.metadataKey));
      const hasConflict = (existing.length > 0 && [...incomingMetadata].some((key) => !oldMetadata.has(key)))
        || (existing.length === 0 && incomingMetadata.size > 1);
      if (hasConflict) {
        const conflict = {
          kind: 'loved-track', identityKey, existingIds: existing.map((row) => row.id).sort(),
          incoming: incoming.filter((row) => !oldMetadata.has(row.metadataKey)), importId, status: 'needs-review',
        };
        archive.conflicts.push(conflict);
        report.conflicts.push({ identityKey, kind: 'loved-track', existingIds: conflict.existingIds, incomingCount: conflict.incoming.length });
      }
      const seen = new Set();
      for (const row of incoming) {
        if (oldMetadata.has(row.metadataKey) || seen.has(row.metadataKey)) {
          report.duplicates += 1;
          continue;
        }
        seen.add(row.metadataKey);
        if (existing.length > 0 || incomingMetadata.size > 1) continue;
        row.id = `loved-${sha256(`${identityKey}:${row.metadataKey}`).slice(0, 24)}`;
        lovedToAdd.push(row);
      }
    }
    archive.lovedTracks.push(...lovedToAdd);
    archive.lovedTracks.sort((a, b) => b.timestamp.unixSeconds - a.timestamp.unixSeconds || a.id.localeCompare(b.id));
    report.lovedTracksAdded = lovedToAdd.length;
  }
  report.added = report.scrobblesAdded + report.lovedTracksAdded;
  const importedAt = options.importedAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(importedAt))) fail('importedAt', 'expected an ISO timestamp');
  const source = envelope.source ?? {};
  archive.imports.push({
    id: importId,
    filename: optionalText(options.filename, 'filename'),
    importedAt,
    contract: envelope.contract,
    sourceName: optionalText(source.name, 'source.name'),
    sourceVersion: optionalText(source.version, 'source.version'),
    declaredCoverage: envelope.coverage ?? { completeness: 'unknown' },
    sourceRecordCount: report.imported,
    sourceCounts: { scrobbles: sourceRows.length, lovedTracks: sourceLoved.length },
    addedCount: report.added,
    duplicateCount: report.duplicates,
    conflictCount: report.conflicts.length,
    status: report.conflicts.length ? 'needs-review' : 'accepted',
  });
  return { archive, report };
}

function compareScrobbles(a, b) {
  const ta = a.timestamp.unixSeconds;
  const tb = b.timestamp.unixSeconds;
  if (ta === null && tb !== null) return 1;
  if (ta !== null && tb === null) return -1;
  return (tb ?? 0) - (ta ?? 0) || a.id.localeCompare(b.id);
}

function canonicalEntityKey(type, entity, artist = null) {
  return entityIdentity(type, entity, artist);
}

function aggregateEntities(scrobbles, type) {
  const groups = new Map();
  for (const row of scrobbles) {
    const entity = row[type];
    if (!entity) continue;
    const artist = type === 'artist' ? null : row.artist;
    const key = canonicalEntityKey(type, entity, artist);
    let group = groups.get(key);
    if (!group) {
      group = { id: entity.id, name: entity.name, mbid: entity.mbid, url: entity.url, ...(artist ? { artistId: artist.id, artistName: artist.name } : {}), key, playCount: 0, firstPlayedUnixSeconds: null, lastPlayedUnixSeconds: null };
      groups.set(key, group);
    }
    group.playCount += 1;
    const timestamp = row.timestamp.unixSeconds;
    if (timestamp !== null) {
      group.firstPlayedUnixSeconds = group.firstPlayedUnixSeconds === null ? timestamp : Math.min(group.firstPlayedUnixSeconds, timestamp);
      group.lastPlayedUnixSeconds = group.lastPlayedUnixSeconds === null ? timestamp : Math.max(group.lastPlayedUnixSeconds, timestamp);
    }
    if (type !== 'artist') {
      group.artistId = row.artist.id;
      group.artistName = row.artist.name;
    }
    if (type === 'track' && row.album) group.albumName = row.album.name;
  }
  return [...groups.values()].sort((a, b) => b.playCount - a.playCount || a.key.localeCompare(b.key)).map(({ key, ...entry }, index) => ({ rank: index + 1, ...entry }));
}

function chartFor(scrobbles, kind, period, end) {
  const definition = PERIODS.find((candidate) => candidate.id === period);
  if (!definition) return null;
  const start = definition.subtract && end ? Math.floor(definition.subtract(new Date(end * 1000)).getTime() / 1000) : null;
  const rows = scrobbles.filter((row) => {
    const time = row.timestamp.unixSeconds;
    return period === 'overall' || (time !== null && start !== null && time >= start && time <= end);
  });
  const type = ({ artists: 'artist', albums: 'album', tracks: 'track' })[kind];
  const rankings = aggregateEntities(rows, type);
  return { period, label: definition.label, kind, fromUnixSeconds: start, toUnixSeconds: period === 'overall' ? end : end, scope: 'archived-records', rankings };
}

export function buildArchiveIndex(archive, options = {}) {
  validateArchive(archive);
  const rows = [...archive.scrobbles].sort(compareScrobbles);
  const dated = rows.map((row) => row.timestamp.unixSeconds).filter((value) => value !== null);
  const first = dated.length ? dated.reduce((minimum, value) => Math.min(minimum, value), Number.POSITIVE_INFINITY) : null;
  const last = dated.length ? dated.reduce((maximum, value) => Math.max(maximum, value), Number.NEGATIVE_INFINITY) : null;
  const periodIds = last === null ? ['overall'] : PERIODS.map((period) => period.id);
  const charts = {};
  const recentScrobblesByPeriod = {};
  for (const period of periodIds) {
    charts[period] = {};
    for (const kind of ['artists', 'albums', 'tracks']) charts[period][kind] = chartFor(rows, kind, period, last);
    const definition = PERIODS.find((candidate) => candidate.id === period);
    const start = definition?.subtract && last !== null ? Math.floor(definition.subtract(new Date(last * 1000)).getTime() / 1000) : null;
    recentScrobblesByPeriod[period] = rows.filter((row) => {
      const time = row.timestamp.unixSeconds;
      return period === 'overall' || (time !== null && start !== null && time >= start && time <= last);
    }).slice(0, 50);
  }
  const years = [...new Set(dated.map((seconds) => new Date(seconds * 1000).getUTCFullYear()))].sort((a, b) => b - a);
  const monthGroups = new Map();
  for (const row of rows) {
    if (row.timestamp.unixSeconds === null) continue;
    const date = new Date(row.timestamp.unixSeconds * 1000);
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const key = `${year}/${month}`;
    const group = monthGroups.get(key) ?? { year, month, count: 0 };
    group.count += 1;
    monthGroups.set(key, group);
  }
  const imports = [...archive.imports].sort((a, b) => a.importedAt.localeCompare(b.importedAt) || a.id.localeCompare(b.id));
  const playedTrackIds = new Set(aggregateEntities(rows, 'track').map((entity) => entity.id));
  const lovedTracks = [...archive.lovedTracks]
    .sort((a, b) => b.timestamp.unixSeconds - a.timestamp.unixSeconds || a.id.localeCompare(b.id))
    .map((row) => ({
      id: row.id,
      artist: row.artist,
      track: row.track,
      timestamp: row.timestamp,
      lastfmUrl: row.track.url,
      archiveTrackHref: playedTrackIds.has(row.track.id) ? `/tracks/${row.track.id}/` : null,
    }));
  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    account: archive.account,
    dataState: rows.length ? 'imported' : archive.lovedTracks.length ? 'loved-only' : 'awaiting-export',
    coverage: rows.length ? {
      firstScrobbleUnixSeconds: first,
      lastScrobbleUnixSeconds: last,
      datedScrobbleCount: dated.length,
      undatedScrobbleCount: rows.length - dated.length,
      scrobbleCount: rows.length,
      completeness: imports.some((entry) => entry.declaredCoverage?.completeness === 'complete') ? 'declared-complete' : 'unknown-or-partial',
      lastImportedAt: imports.at(-1)?.importedAt ?? null,
    } : null,
    recentScrobbles: rows.slice(0, options.recentLimit ?? 12),
    recentScrobblesByPeriod,
    lovedTracks,
    lovedTrackCount: lovedTracks.length,
    charts,
    entities: {
      artists: aggregateEntities(rows, 'artist'),
      albums: aggregateEntities(rows, 'album'),
      tracks: aggregateEntities(rows, 'track'),
    },
    periods: periodIds,
    years,
    months: [...monthGroups.values()].sort((a, b) => b.year - a.year || b.month.localeCompare(a.month)),
    historyPageSize: options.historyPageSize ?? HISTORY_PAGE_SIZE,
    historyPageCount: Math.ceil(rows.length / (options.historyPageSize ?? HISTORY_PAGE_SIZE)),
    historyPages: rows.length > (options.historyPageSize ?? HISTORY_PAGE_SIZE)
      ? Array.from({ length: Math.ceil(rows.length / (options.historyPageSize ?? HISTORY_PAGE_SIZE)) - 1 }, (_, index) => index + 2)
      : [],
  };
}

export function selectHistoryPage(archive, page = 1, pageSize = HISTORY_PAGE_SIZE) {
  validateArchive(archive);
  if (!Number.isInteger(page) || page < 1) fail('page', 'must be a positive integer');
  if (!Number.isInteger(pageSize) || pageSize < 1) fail('pageSize', 'must be a positive integer');
  const rows = [...archive.scrobbles].sort(compareScrobbles);
  return rows.slice((page - 1) * pageSize, page * pageSize);
}

export function findEntity(archive, type, id) {
  validateArchive(archive);
  const mapKey = ({ artist: 'artists', album: 'albums', track: 'tracks' })[type];
  if (!mapKey) fail('type', 'expected artist, album, or track');
  return aggregateEntities(archive.scrobbles, type).find((entity) => entity.id === id) ?? null;
}

export const supportedChartPeriods = PERIODS.map(({ id, label }) => ({ id, label }));
