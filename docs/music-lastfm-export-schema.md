# Observed Last.fm exports and import mapping

**Account:** `unfgws`
**Inspected inputs:** `src/data/music/lastfm/raw/ee3b90440251640af458836fb493da73f31bb32fe410c628dcde6dded50c642d-scrobbles-Unfgws-1793271260.json` and `src/data/music/lastfm/raw/5dae940497d9cf082eb01792a41179efe3c3efb9b788e8490ea31c4c58eb097d-lovedtracks-Unfgws-1792854664.json`
**Parser tests:** `npm run test:music-lastfm-scrobbles-parser` and `npm run test:music-lastfm-loved-parser`

## Scrobbles export

The root is an array of 24 page arrays. Pages 1–23 contain 200 records each and page 24 contains 61, for 4,661 rows. The file has no wrapper object, pagination metadata, total count, account field, or completeness marker. The user identified it as the full history export; the normalized import records that declared completeness basis explicitly as `user-identified-full-history-export` rather than treating it as metadata encoded in the file.

All records share the same keys and nested shapes:

```text
artist: object { "#text": string, mbid: string }
album: object { "#text": string, mbid: string }
date: object { uts: decimal Unix-seconds string, "#text": formatted date string }
mbid: string                         # track MBID
name: string                         # track name
url: string                          # Last.fm track URL
image: array of four { size, "#text" }
streamable: string
```

Every row has nonempty artist and track names, a track URL, and both timestamp fields. There are 90 empty album names; these normalize to `album: null` while original album name/MBID values remain in source values. Artist MBID is empty in 1,554 rows, track MBID in 1,983, and album MBID in 1,926. Empty MBIDs become normalized `null`, with the original empty strings preserved. Artist and album URLs are not present in this export and are left null; the parser does not manufacture them. `streamable` is retained as the original string.

The image array has the same four sizes on each record. Across 18,644 image slots, 1,732 point to Last.fm's default placeholder hash `2a96cbd8b46e442fc41c2b86b821562f` and 360 have an empty URL. The parser records those URLs and flags placeholders. No artwork is rendered or copied into the public site.

The rows are newest-first, with no ordering violations. Timestamp coverage in this file runs from `1785384912` (`2026-07-30 04:15:12 UTC`) to `1793271260` (`2026-10-29 10:54:20 UTC`). No duplicate `(timestamp, artist name, track name)` identities were found. Original Unix timestamp strings and formatted date strings are retained, and page/row positions are stored as provenance.

[`parse-scrobbles.mjs`](../scripts/music/lastfm/parse-scrobbles.mjs) maps the nested pages into `lastfm-normalized-v1`. It accepts only this observed root/page structure, validates timestamp and URL types, leaves missing metadata absent, and makes no claims beyond the user's complete-history declaration. The export is also preserved byte-for-byte under `src/data/music/lastfm/raw/` on import.

## Loved-tracks export

The root is a one-item array whose item is an array of 100 records. Every record has the same keys:

```text
artist: object { url: string, name: string, mbid: string }
date: object { uts: decimal Unix-seconds string, "#text": formatted date string }
mbid: string                         # track MBID
url: string                          # Last.fm track URL
name: string                         # track name
image: array of four { size, "#text" }
streamable: object { fulltrack: string, "#text": string }
```

All records have nonempty names, URLs, and timestamp values. Artist MBID is empty in 34 records; track MBID is empty in 48. Every artwork URL is Last.fm's default placeholder. The other three loved-track snapshots in Downloads have the same nesting and fields, with 44, 54, and 68 rows; snapshots are not combined. The project fixture is a byte-for-byte copy of the latest supplied `unfgws` file.

These rows are **loved-track events**, not listening events. Their timestamps mean when each track was loved, so they are stored in `lovedTracks` and excluded from scrobble history, charts, and play totals. The export has no coverage or total-count declaration; its 100 rows are not claimed to be the complete loved library.

[`parse-loved-tracks.mjs`](../scripts/music/lastfm/parse-loved-tracks.mjs) emits `lastfm-loved-tracks-v1`. Loved and scrobble events use the same stable artist/track entity IDs where their MBIDs or exact normalized names match. Both retain their own event timestamp and provenance.

## Import and duplicate handling

Each raw file is copied unchanged into the raw layer and keyed by SHA-256. Importing the same bytes again is a no-op. Scrobbles deduplicate by source event ID when available or exact timestamp plus stable artist and track identity; repeated same-second indistinguishable plays within the same export retain their multiplicity. Differing metadata for an existing event is recorded as a review conflict rather than overwriting it. Loved events deduplicate by artist, track, and loved timestamp; a repeated loved event with changed metadata is similarly reported for review. Loved events never change scrobble counts.

Current production imports contain 4,661 scrobbles and 100 loved events, with no import conflicts. The archive index and `/music/saurbfm/loved/` page are rebuilt from normalized data. Source artwork is retained as source metadata but is not published as image content.

## Profile obsessions capture

The user supplied a Last.fm profile screenshot captured on 30 October 2026 showing 12 past obsessions. The current scrobbles and loved-track JSON exports contain no obsession fields, so these are transcribed into `src/data/music/lastfm/normalized/obsessions.json` as a separate static dataset. It preserves only the visible track title, artist, and displayed calendar date; it does not infer timestamps, artwork, or catalogue URLs. Ten entries match a scrobble entity using the exact title and artist shown in the screenshot. `Runaway` links to both scrobble naming variants because neither matches both fields exactly. `Disappointment (feat. Rxseboy)` has no matching scrobble in the current 4,661-record export. The page is `/music/saurbfm/obsessions/`. Future updates can use another profile screenshot or a supported export if Last.fm provides one.

For a future update, parse and import each source independently so the original bytes are retained with their own checksum:

```sh
npm run music:lastfm:parse-scrobbles -- --input <scrobbles.json> --output <scrobbles-normalized.json>
npm run music:lastfm:import -- --raw <scrobbles.json> --normalized <scrobbles-normalized.json>
npm run music:lastfm:parse-loved-tracks -- --input <lovedtracks.json> --output <lovedtracks-normalized.json>
npm run music:lastfm:import -- --raw <lovedtracks.json> --normalized <lovedtracks-normalized.json>
npm run music:lastfm:generate
```

## Limitations

- The scrobbles export contains no intrinsic pagination total or full-history marker. Completeness is declared from the user's statement and should be revisited if a future export has explicit bounds or a different acquisition method.
- The loved export is a single 100-row list with no total count. Its range is not proof that it covers all loved tracks.
- A later export with fields, nesting, or types outside these observed structures is rejected and must be inspected before parser changes.
- Rankings are computed from archived scrobbles and are not snapshots of Last.fm's own charts.
- Placeholder artwork is identified; no image is downloaded, copied, or rendered.
