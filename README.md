# Saurb.fm Last.fm archive

Standalone static archive for the Last.fm account [unfgws](https://www.last.fm/user/unfgws). It is built with Astro and published to GitHub Pages at <https://unfgws.github.io/lastfm/>.

## Local development

Requires Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

The site is configured with the `/lastfm/` base used by GitHub Pages project sites. `SITE_BASE=/` builds it at the domain root if a custom domain is configured later. On Android shared storage, use `npm run android:dev` and `npm run android:build`; the helper runs Astro from Termux’s private cache because Android blocks npm’s executable symlinks in shared-storage `node_modules`.

## Build and preview

```sh
npm run build
npm run preview
```

The build regenerates `src/data/music/lastfm/generated/archive-index.json` from the normalized archive before Astro writes the static site to `dist/`.

## Updating archive data

Keep original exports unchanged under `src/data/music/lastfm/raw/`. Inspect a new export and normalize it with the matching parser or an adapter before merging it into `src/data/music/lastfm/normalized/archive.json`:

```sh
npm run music:lastfm:parse-scrobbles -- --input <raw-export.json> --output <normalized-envelope.json>
npm run music:lastfm:import -- --raw <raw-export.json> --normalized <normalized-envelope.json>
npm run music:lastfm:generate
```

The repo currently contains the previously imported archive snapshot. A newer export should be checked for account, format, and coverage before import; do not assume it is an incremental update or a full replacement.

## GitHub Pages

The workflow in `.github/workflows/deploy.yml` builds and deploys this repo on pushes to `main`. In the GitHub repo settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.

`SITE_BASE=/lastfm` is supplied by the workflow. The source code uses a shared path helper so internal routes and static asset paths receive the project prefix in this deployment, without embedding it into every asset or link.

## Attribution

This is an independent archive and is not affiliated with Last.fm. Listening data is attributed to the Last.fm account and links back to the source profile and catalogue pages.
