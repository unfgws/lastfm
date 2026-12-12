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

Keep each original export in `src/data/music/lastfm/raw/`. Parse and import it, then regenerate the index:

```sh
npm run music:lastfm:parse-scrobbles -- --input <export.json> --output <normalized.json>
npm run music:lastfm:import -- --raw <export.json> --normalized <normalized.json>
npm run music:lastfm:generate
```

For loved-track exports, use `music:lastfm:parse-loved-tracks`. Commit the raw export, normalized archive, and generated index. A push to `main` deploys the site.

## Build

```sh
npm run build
```
