# Last.fm archive

Static archive of [unfgws on Last.fm](https://www.last.fm/user/unfgws), published at <https://unfgws.github.io/lastfm/>.

## Develop

Requires Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

On Android shared storage, use `npm run android:dev` and `npm run android:build`.

## Update the archive

Keep each original export in `src/data/music/lastfm/raw/`. To replace the active archive from a fresh full-history export and its loved-track export, run:

```sh
npm run music:lastfm:sync-authoritative -- --scrobbles <full-history.json> --loved <loved-tracks.json>
npm run music:lastfm:generate
```

This rebuilds the active archive from only those two exports, while retaining prior raw snapshots for provenance. It rejects exports whose records cannot be imported one-for-one. Loved tracks are matched to the full scrobble history and marked throughout the scrobble and track lists. Commit the raw exports, normalized archive, and generated index. A push to `main` deploys the site.

CSS-only changes refresh the stylesheet and font in the cached Pages output without prerendering every archive page. Changes to scrobble data, page templates, or other build inputs invalidate that cache and run a full build.

## Build

```sh
npm run build
```
