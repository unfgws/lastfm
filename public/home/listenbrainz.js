(() => {
  const user = "unfgws";
  const api = "https://api.listenbrainz.org/1/user/" + encodeURIComponent(user);
  const profileUrl = "https://listenbrainz.org/user/" + encodeURIComponent(user) + "/";
  let cachedActivity = null;
  let cachedAt = 0;
  let request = null;
  const artworkCache = new Map();

  async function getJson(path) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(api + path, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal
      });
      if (!response.ok) throw new Error("ListenBrainz returned HTTP " + response.status);
      return response.json();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function getPlayingNow() {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(api + "/playing-now", {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("ListenBrainz returned HTTP " + response.status);
      const data = await response.json();
      return data?.payload?.listens?.[0] || null;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  const normalise = (value) => String(value || "").normalize("NFKC").trim().toLocaleLowerCase();

  function imageLoads(url) {
    return new Promise((resolve) => {
      const image = new Image();
      const timeout = window.setTimeout(() => {
        image.onload = image.onerror = null;
        resolve(false);
      }, 4500);
      image.onload = () => {
        window.clearTimeout(timeout);
        resolve(true);
      };
      image.onerror = () => {
        window.clearTimeout(timeout);
        resolve(false);
      };
      image.src = url;
    });
  }

  async function workingImages(urls) {
    const unique = [...new Set(urls.filter((url) =>
      typeof url === "string" && /^https:\/\//i.test(url)
    ))];
    const results = await Promise.all(unique.map(async (url) => ({
      url,
      works: await imageLoads(url)
    })));
    return results.filter((item) => item.works).map((item) => item.url);
  }

  async function itunesArtwork(metadata) {
    const artist = metadata.artist_name || "";
    const album = metadata.release_name || "";
    const track = metadata.track_name || "";
    const searches = [
      ...(album ? [{ term: artist + " " + album, entity: "album", match: album }] : []),
      { term: artist + " " + track, entity: "song", match: track }
    ];
    const candidates = [];

    for (const search of searches) {
      try {
        const url = "https://itunes.apple.com/search?limit=12&entity=" +
          search.entity + "&term=" + encodeURIComponent(search.term);
        const response = await fetch(url, { cache: "force-cache" });
        if (!response.ok) continue;
        const data = await response.json();
        const results = data.results || [];
        const exact = results.filter((item) =>
          normalise(item.artistName) === normalise(artist) &&
          normalise(search.entity === "album" ? item.collectionName : item.trackName) === normalise(search.match)
        );
        const sameArtist = results.filter((item) =>
          normalise(item.artistName) === normalise(artist) && !exact.includes(item)
        );
        for (const item of [...exact, ...sameArtist]) {
          if (item.artworkUrl100) candidates.push(item.artworkUrl100.replace(/\\d+x\\d+bb\\./, "600x600bb."));
        }
      } catch {
        // Continue to the next artwork source.
      }
    }
    return workingImages(candidates);
  }

  async function artworkFor(metadata) {
    const key = [metadata.artist_name, metadata.release_name, metadata.track_name].map(normalise).join("|");
    if (artworkCache.has(key)) return artworkCache.get(key);

    const info = metadata.additional_info || {};
    const mapping = metadata.mbid_mapping || {};
    const releaseMbid = mapping.caa_release_mbid || mapping.release_mbid ||
      info.caa_release_mbid || info.release_mbid;
    const releaseGroupMbid = mapping.release_group_mbid || info.release_group_mbid;
    const direct = [
      info.artwork_url, info.cover_art_url, info.album_art_url, info.image_url,
      mapping.artwork_url, mapping.cover_art_url
    ];
    const coverArt = [];
    if (mapping.caa_id && releaseMbid) {
      coverArt.push("https://coverartarchive.org/release/" +
        encodeURIComponent(releaseMbid) + "/" + encodeURIComponent(mapping.caa_id) + "-500.jpg");
    }
    if (releaseMbid) {
      coverArt.push(
        "https://coverartarchive.org/release/" + encodeURIComponent(releaseMbid) + "/front-500",
        "https://coverartarchive.org/release/" + encodeURIComponent(releaseMbid) + "/front-250"
      );
    }
    if (releaseGroupMbid) {
      coverArt.push(
        "https://coverartarchive.org/release-group/" + encodeURIComponent(releaseGroupMbid) + "/front-500",
        "https://coverartarchive.org/release-group/" + encodeURIComponent(releaseGroupMbid) + "/front-250"
      );
    }

    const primaryCandidates = await workingImages([...direct, ...coverArt]);
    const catalogueCandidates = await itunesArtwork(metadata);
    const candidates = [...new Set([...primaryCandidates, ...catalogueCandidates])];

    artworkCache.set(key, candidates);
    if (artworkCache.size > 100) artworkCache.delete(artworkCache.keys().next().value);
    return candidates;
  }

  async function fetchActivity() {
    if (cachedActivity && Date.now() - cachedAt < 20_000) return cachedActivity;
    if (request) return request;

    request = (async () => {
      const [playing, recentData] = await Promise.all([
        getPlayingNow(),
        getJson("/listens?count=10")
      ]);
      const listens = recentData?.payload?.listens || [];
      let selected = playing;
      const nowPlaying = Boolean(playing);

      if (playing) {
        const live = playing.track_metadata || {};
        const matchingRecent = listens.find((listen) => {
          const recent = listen.track_metadata || {};
          return normalise(recent.track_name) === normalise(live.track_name) &&
            normalise(recent.artist_name) === normalise(live.artist_name) &&
            (!live.release_name || !recent.release_name ||
              normalise(recent.release_name) === normalise(live.release_name));
        });
        if (matchingRecent?.track_metadata?.mbid_mapping && !live.mbid_mapping) {
          selected = {
            ...playing,
            track_metadata: {
              ...live,
              mbid_mapping: matchingRecent.track_metadata.mbid_mapping
            }
          };
        }
        if (matchingRecent?.track_metadata?.additional_info && !selected.track_metadata.additional_info) {
          selected = {
            ...selected,
            track_metadata: {
              ...selected.track_metadata,
              additional_info: matchingRecent.track_metadata.additional_info
            }
          };
        }
      } else {
        selected = listens[0] || null;
      }

      const metadata = selected?.track_metadata;
      if (!metadata?.track_name || !metadata?.artist_name) {
        throw new Error("No ListenBrainz listening activity found");
      }

      const listenedAt = Number(selected.listened_at);
      const imageCandidates = await artworkFor(metadata);
      const imageUrl = imageCandidates[0] || "";
      const timestamp = Number.isFinite(listenedAt) && listenedAt > 0 ? listenedAt * 1000 : null;
      const activity = Object.freeze({
        nowPlaying,
        scrobbleTimestamp: timestamp,
        trackName: metadata.track_name,
        artistName: metadata.artist_name,
        albumName: metadata.release_name || "",
        trackUrl: profileUrl,
        artistUrl: profileUrl,
        albumUrl: profileUrl,
        imageUrl,
        imageCandidates,
        profileUrl,
        provider: "listenbrainz",
        isFallback: false,
        stale: false
      });

      cachedActivity = activity;
      cachedAt = Date.now();
      return activity;
    })();

    try {
      return await request;
    } finally {
      request = null;
    }
  }

  window.UNFGWS_LISTENBRAINZ = Object.freeze({ fetch: fetchActivity });
})();
