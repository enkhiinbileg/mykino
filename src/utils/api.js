import { getAdminItem } from "./adminCatalog";
import { getMongolSubtitleEntry, getSubKey } from "./mongolSubtitles";

const TMDB_BASE = "https://api.themoviedb.org/3";
const IMG_BASE = "https://image.tmdb.org/t/p";

// ── TMDB metadata language ────────────────────────────────────────────────────
// Read lazily from localStorage so it always reflects the current setting.
// Falls back to "en-US".
function getTmdbLanguage() {
  try {
    const raw = localStorage.getItem("streambert_tmdbLang");
    return raw ? JSON.parse(raw) : "en-US";
  } catch {
    return "en-US";
  }
}

// Append the language query param to a TMDB path.
function withLanguage(path) {
  const lang = getTmdbLanguage();
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}language=${lang}`;
}

export const imgUrl = (path, size = "w500") => {
  if (!path) return null;
  if (
    /^(https?:\/\/|data:|blob:)/i.test(path) ||
    path.startsWith("/posters/")
  ) {
    return path;
  }
  return `${IMG_BASE}/${size}${path}`;
};

// Global auth-error callback, registered by App on mount
let _onAuthError = null;
let _onUnreachable = null;
export const setApiErrorHandlers = (onAuth, onUnreachable) => {
  _onAuthError = onAuth;
  _onUnreachable = onUnreachable;
};

// ── In-memory TMDB response cache (session-scoped, cleared on page reload) ───
// Avoids redundant network calls when navigating back to the same show.
// TTL: 5 minutes
const _tmdbCache = new Map(); // key → { data, expiresAt }
const TMDB_CACHE_TTL = 5 * 60 * 1000;

/** Clears the in-memory TMDB cache and the persisted trending cache.
 * Calling this when the metadata language changes. */
export function clearTmdbCache() {
  _tmdbCache.clear();
  try {
    localStorage.removeItem("streambert_trendingCache");
  } catch {}
}

// ── Request queue (max 4 concurrent TMDB fetches) ────────────────────────────
// Prevents bursts of 10-20 parallel requests from carousel/similar-rows rapid
// navigation from hammering the API and triggering rate-limit responses.
let _inflight = 0;
const MAX_INFLIGHT = 4;
const _waiters = [];

function _acquireSlot() {
  if (_inflight < MAX_INFLIGHT) {
    _inflight++;
    return Promise.resolve();
  }
  return new Promise((resolve) => _waiters.push(resolve));
}

function _releaseSlot() {
  _inflight--;
  if (_waiters.length > 0) {
    _inflight++;
    _waiters.shift()();
  }
}

export const tmdbFetch = async (path, apiKey) => {
  const localizedPath = withLanguage(path);
  const cacheKey = `${apiKey}|${localizedPath}`;
  const cached = _tmdbCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.data;

  await _acquireSlot();

  const isJwt = typeof apiKey === "string" && apiKey.startsWith("eyJ");
  const sep = localizedPath.includes("?") ? "&" : "?";
  const url = isJwt
    ? `${TMDB_BASE}${localizedPath}`
    : `${TMDB_BASE}${localizedPath}${sep}api_key=${encodeURIComponent(apiKey || "")}`;
  const headers = isJwt ? { Authorization: `Bearer ${apiKey}` } : {};

  let res;
  try {
    res = await fetch(url, { headers });
  } catch {
    _releaseSlot();
    _onUnreachable?.();
    throw new Error("TMDB unreachable");
  } finally {
    // releaseSlot is called in the catch above for network errors;
    // for successful responses it is called immediately below, before
    // parsing, so the slot is held only during the actual in-flight
    // request, not during res.json().
  }

  _releaseSlot();

  if (res.status === 401 || res.status === 403) {
    _onAuthError?.();
    throw new Error(`TMDB ${res.status}`);
  }

  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  const data = await res.json();
  _tmdbCache.set(cacheKey, { data, expiresAt: Date.now() + TMDB_CACHE_TTL });

  // Evict stale entries to prevent unbounded memory growth
  if (_tmdbCache.size > 80) {
    const now = Date.now();
    for (const [k, v] of _tmdbCache) {
      if (now >= v.expiresAt) _tmdbCache.delete(k);
    }
  }

  return data;
};

// Documentation:
// https://vsembed.su/api/
// https://peachify.top/
// https://vidfast.vc
// https://vidlove.cc/#embed
// https://rentry.co/aetherdomains
// https://vidrift.net/docs
// https://vidnest.fun
// https://devideosrc.co/docs
// https://frembed.bar/api-docs
// https://on.kinohub.vip/

// ── Player Sources ────────────────────────────────────────────────────────────
// supportsProgress: true = executeJavaScript tracking works for this source
// cleanUserAgent:   true = load this source with the cleaned Chromium UA
//                   (default Electron UA minus the "Electron/x.y.z" and app
//                   tokens). Omit/false = Electron's untouched default UA.
//
export const PLAYER_SOURCES = [
  {
    id: "vidsrc",
    label: "VidSrc",
    tag: null,
    note: null,
    sandboxFriendly: true,
    supportsProgress: true,
    progressViaFrames: true, // video is in a nested iframe, needs main-process frame query
    supportsPostMessageSync: false,
    colorParam: null, // vidsrc doesn't support color param
    langParam: "ds_lang", // ISO 639-1 language code
    params: {
      autoplay: "1"
    },
    movieUrl: (id) => `https://vsembed.su/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vsembed.su/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidfast",
    label: "Vidfast",
    tag: null,
    note: null,
    sandboxFriendly: true,
    supportsProgress: true,
    supportsPostMessageSync: true,
    cleanUserAgent: true,
    colorParam: "theme", // hex without # → e.g. "e50914"
    langParam: "sub",
    params: {
      autoPlay: "true",
      poster: "true",
      title: "true",
      pip: "hide",
    },
    movieUrl: (id) => `https://vidfast.vc/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidfast.vc/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidlove",
    label: "Vidlove",
    tag: null,
    note: null,
    supportsProgress: true,
    supportsPostMessageSync: false,
    skipAutoFallback: true,
    colorParam: "primarycolor", // hex without # → e.g. "e50914"
    params: {
      autoplay: "true",
      autonext: "false",
      tour: "true",
      showNextEpisode: "false",
      hideautonext: "true",
      hidenextbutton: "true",
    },
    movieUrl: (id) => `https://player.vidlove.cc/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://player.vidlove.cc/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "aether",
    label: "Aether",
    tag: null,
    note: "Multi Lang", // Has multiple audio languages
    supportsProgress: true,
    supportsPostMessageSync: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://aether.ist/media/tmdb-movie-${id}`,
    tvUrl: (id, season, ep) =>
      `https://aether.ist/media/tmdb-tv-${id}/${season}/${ep}`,
  },
  {
    id: "vidrift",
    label: "Vidrift",
    tag: null,
    note: "Multi Lang, Anime ✓", // Has Anime sub/dub and multi language support but not with anilistId
    supportsProgress: true,
    supportsPostMessageSync: true,
    supportsNativeSubControl: true,
    animeCapable: true,
    colorParam: "brandColor",
    langParam: null,
    params: {
      hide: "next,episodes,cast",
      fs: "parent",
      pref: "orion",
    },
    movieUrl: (id) => `https://embed.vidrift.net/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://embed.vidrift.net/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidnest",
    label: "Vidnest",
    tag: null, // not anime-only -> works for movies/TV as well
    note: "Anime ✓",
    supportsProgress: true,
    progressViaFrames: false,
    supportsPostMessageSync: true,
    supportsAnime: true, // has a dedicated anime route (AniList id + sub/dub)
    colorParam: null, // no accent-colour query param documented
    langParam: null,
    params: {},
    movieUrl: (id) => `https://vidnest.fun/movie/${id}`,
    tvUrl: (id, season, ep) => `https://vidnest.fun/tv/${id}/${season}/${ep}`,
    // Anime route: AniList id (not TMDB), episode number, "sub" | "dub"
    animeUrl: (anilistId, ep, lang) =>
      `https://vidnest.fun/anime/${anilistId}/${ep}/${lang}`,
  },
  {
    id: "devideosrc",
    label: "DeVideoSrc",
    tag: null,
    note: "🇩🇪 Герман",
    foreignDub: true,
    supportsProgress: true,
    progressViaFrames: true, // player may sit in a nested provider iframe -> main-process frame query
    supportsPostMessageSync: false,
    skipResetGuard: true, // no quality-change reset -> don't "seek back" after a manual rewind
    idType: "imdb", // needs an IMDb ID (tt…) instead of the TMDB ID
    colorParam: "color", // hex WITH # (URLSearchParams encodes it as %23)
    colorWithHash: true,
    langParam: null,
    params: {
      autoplay: "1",
      muted: "0",
    },
    movieUrl: (id) => `https://devideosrc.co/custom/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://devideosrc.co/custom/serial/${id}/${season}/${ep}`,
  },
  {
    id: "frembed",
    label: "Frembed",
    tag: null, // movies, TV and anime (anime uses the normal movie/serie endpoints)
    note: "🇫🇷 Франц",
    foreignDub: true,
    supportsProgress: true,
    progressViaFrames: true,
    supportsPostMessageSync: false,
    skipResetGuard: true, // no quality-change reset -> don't "seek back" after a manual rewind
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://frembed.uno/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://frembed.uno/embed/serie/${id}?sa=${season}&epi=${ep}`,
  },
  {
    id: "kinohub",
    label: "KinoHub",
    tag: null,
    note: "🇷🇺 Орос",
    foreignDub: true,
    supportsProgress: true,
    progressViaFrames: true, // player may sit in a nested iframe -> main-process frame query
    supportsPostMessageSync: false,
    idType: "kinopoisk", // needs a Kinopoisk ID (resolved via Wikidata)
    movieOnly: true, // series support not implemented yet
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://on.kinohub.vip/movie/${id}`,
  },
  {
    id: "hianime",
    label: "HiAnime",
    tag: "ANIME",
    note: null,
    supportsProgress: true,
    async: true,
    params: {},
    movieUrl: (_id) => "https://hianime.at",
    tvUrl: (_id, _season, _ep) => "https://hianime.at",
  },
];

// Sources that require a transparent webRequest intercept to load properly
export const NEEDS_INTERCEPT = ["vidsrc", "devideosrc", "frembed", "kinohub"];

export const getSourceUrl = (
  sourceId,
  type,
  id,
  season,
  ep,
  extraParams = {},
  // Optional: accent hex (with or without #) and subtitle ISO lang code
  accentColor = null,
  subtitleLang = null,
  { suppressNativeSubtitles } = {},
) => {
  const src =
    PLAYER_SOURCES.find((s) => s.id === sourceId) ?? PLAYER_SOURCES[0];
  // No usable ID yet (e.g. IMDb/Kinopoisk ID still being resolved) -> no URL
  if (!id) return null;
  const adminItem = getAdminItem(type === "movie" ? "movie" : "tv", id);
  if (adminItem?.customVideoUrl) {
    return adminItem.customVideoUrl;
  }
  // Movie-only source requested for a series -> no URL
  if (type !== "movie" && !src.tvUrl) return null;
  const baseUrl =
    type === "movie" ? src.movieUrl(id) : src.tvUrl(id, season, ep);
  const url = new URL(baseUrl);

  Object.entries(src.params || {}).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });

  // Determine whether a Mongolian overlay subtitle is active for this title/episode
  const shouldSuppressNativeSubs =
    typeof suppressNativeSubtitles === "boolean"
      ? suppressNativeSubtitles
      : Boolean(
          getMongolSubtitleEntry(
            getSubKey(type === "movie" ? "movie" : "tv", id, season, ep),
          ),
        );

  if (shouldSuppressNativeSubs && src.id === "vidrift") {
    const existingHide = (url.searchParams.get("hide") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!existingHide.includes("subtitles")) {
      existingHide.push("subtitles");
      url.searchParams.set("hide", existingHide.join(","));
    }
  }

  // Inject accent color into the player if the source supports it
  if (accentColor && src.colorParam) {
    const hex = accentColor.replace(/^#/, "");
    url.searchParams.set(src.colorParam, src.colorWithHash ? `#${hex}` : hex);
  }

  // Skip embed auto-subtitle lang param when Mongolian overlay subtitle is active
  // so third-party iframes (Vidfast / VidSrc) don't auto-enable duplicate captions.
  const effectiveSubLang = shouldSuppressNativeSubs ? null : subtitleLang || "mn";
  if (effectiveSubLang && src.langParam) {
    url.searchParams.set(src.langParam, effectiveSubLang);
  }

  Object.entries(extraParams).forEach(([key, value]) => {
    if (value != null) {
      url.searchParams.set(key, value);
    }
  });

  return url.toString();
};

// ── Per-source user agent ─────────────────────────────────────────────────────
// Provided by the main process (buildCleanUserAgent() in index.js) via preload.
export const CLEAN_USER_AGENT =
  (typeof window !== "undefined" && window.electron?.cleanUserAgent) || "";

// Source should be loaded with the cleaned Chromium UA
export const sourceUsesCleanUa = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.cleanUserAgent ?? false;

export const sourceNeedsImdb = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.idType === "imdb";

// ── TMDB -> IMDb ID conversion ────────────────────────────────────────────────
// IMDb IDs never change, so they are cached for the whole session (separately
// from the 5 min tmdbFetch cache). In-flight requests are de-duplicated.
const _imdbCache = new Map(); // "movie:123" -> "tt0123456"
const _imdbPending = new Map(); // "movie:123" -> Promise<string>

/**
 * Resolve the IMDb ID for a TMDB movie / TV show.
 * @param {"movie"|"tv"} type
 * @param {number|string} tmdbId
 * @param {string} apiKey
 * @returns {Promise<string>} e.g. "tt0133093" (rejects if TMDB has none)
 */
export function fetchImdbId(type, tmdbId, apiKey) {
  const kind = type === "movie" ? "movie" : "tv";
  const key = `${kind}:${tmdbId}`;
  if (_imdbCache.has(key)) return Promise.resolve(_imdbCache.get(key));
  if (_imdbPending.has(key)) return _imdbPending.get(key);

  const p = tmdbFetch(`/${kind}/${tmdbId}/external_ids`, apiKey)
    .then((data) => {
      const imdb = data?.imdb_id;
      if (!imdb || !/^tt\d+$/.test(imdb)) {
        throw new Error(`No IMDb ID found for TMDB ${kind} ${tmdbId}`);
      }
      _imdbCache.set(key, imdb);
      return imdb;
    })
    .finally(() => _imdbPending.delete(key));
  _imdbPending.set(key, p);
  return p;
}

// Which ID a source expects: "tmdb" (default) | "imdb" | "kinopoisk"
export const sourceIdType = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.idType ?? "tmdb";

export const sourceNeedsKinopoisk = (sourceId) =>
  sourceIdType(sourceId) === "kinopoisk";

// Source can only play movies (no series route yet)
export const sourceIsMovieOnly = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.movieOnly ?? false;

// ── TMDB -> Kinopoisk ID conversion (via Wikidata) ────────────────────────────
// Wikidata properties: P2603 Kinopoisk film ID, P4947 TMDB movie ID,
// P4983 TMDB TV series ID, P345 IMDb ID.
// Kinopoisk IDs never change -> cached for the whole session, in-flight
// requests are de-duplicated.
const WIKIDATA_SPARQL = "https://query.wikidata.org/sparql";
const _kpCache = new Map(); // "movie:123" -> "5494049"
const _kpPending = new Map(); // "movie:123" -> Promise<string>

// value is validated by the callers (digits / tt+digits) before interpolation
async function _wikidataKinopoisk(prop, value) {
  const query = `SELECT ?kp WHERE { ?item wdt:${prop} "${value}" . ?item wdt:P2603 ?kp . } LIMIT 1`;
  const res = await fetch(
    `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(query)}`,
  );
  if (!res.ok) throw new Error(`Wikidata ${res.status}`);
  const data = await res.json();
  const kp = data?.results?.bindings?.[0]?.kp?.value;
  return /^\d+$/.test(kp ?? "") ? kp : null;
}

/**
 * Resolve the Kinopoisk ID for a TMDB movie / TV show via Wikidata.
 * 1st try: TMDB ID, 2nd try (fallback): IMDb ID.
 * @returns {Promise<string>} e.g. "5494049" (rejects if Wikidata has none)
 */
export function fetchKinopoiskId(type, tmdbId, apiKey) {
  const kind = type === "movie" ? "movie" : "tv";
  const key = `${kind}:${tmdbId}`;
  if (_kpCache.has(key)) return Promise.resolve(_kpCache.get(key));
  if (_kpPending.has(key)) return _kpPending.get(key);

  const p = (async () => {
    if (!/^\d+$/.test(String(tmdbId))) {
      throw new Error(`Invalid TMDB id ${tmdbId}`);
    }
    const tmdbProp = kind === "movie" ? "P4947" : "P4983";
    let kp = await _wikidataKinopoisk(tmdbProp, String(tmdbId));
    if (!kp) {
      // Fallback: some Wikidata items only carry the IMDb ID
      const imdb = await fetchImdbId(kind, tmdbId, apiKey).catch(() => null);
      if (imdb && /^tt\d+$/.test(imdb)) {
        kp = await _wikidataKinopoisk("P345", imdb);
      }
    }
    if (!kp) throw new Error(`No Kinopoisk ID found for TMDB ${kind} ${tmdbId}`);
    _kpCache.set(key, kp);
    return kp;
  })().finally(() => _kpPending.delete(key));
  _kpPending.set(key, p);
  return p;
}

export const sourceSupportsProgress = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.supportsProgress ?? false;

export const sourceProgressViaFrames = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.progressViaFrames ?? false;

export const sourceSkipsResetGuard = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.skipResetGuard ?? false;

export const sourceIsAsync = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.async ?? false;

// Source has its own anime route (AniList id + sub/dub) but is not anime-only
export const sourceSupportsAnime = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.supportsAnime ?? false;

// Source is usable for anime: anime-only (tagged) or anime-capable (Vidrift / Vidnest)
export const sourceIsAnimeCapable = (sourceId) => {
  const src = PLAYER_SOURCES.find((s) => s.id === sourceId);
  return !!(src && (src.tag || src.supportsAnime || src.animeCapable));
};

/**
 * Build the anime-route URL for sources that support it (e.g. Vidnest).
 * @param {string} sourceId
 * @param {number|string} anilistId AniList media id of the season/movie
 * @param {number|string} episode   episode number inside that AniList entry
 * @param {"sub"|"dub"} dubMode
 * @returns {string|null} null if the source has no anime route or id is missing
 */
export const getAnimeSourceUrl = (
  sourceId,
  anilistId,
  episode,
  dubMode = "sub",
  extraParams = {},
) => {
  const src = PLAYER_SOURCES.find((s) => s.id === sourceId);
  if (!src?.animeUrl || !anilistId || !episode) return null;
  const url = new URL(
    src.animeUrl(anilistId, episode, dubMode === "dub" ? "dub" : "sub"),
  );
  Object.entries(src.params || {}).forEach(([k, v]) =>
    url.searchParams.set(k, v),
  );
  Object.entries(extraParams).forEach(([k, v]) => {
    if (v != null) url.searchParams.set(k, v);
  });
  return url.toString();
};

/** Check whether a player source is locked to a regional foreign dub (DE/FR/RU). */
export const sourceIsForeignDub = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.foreignDub ?? false;

/** Check whether a browser iframe player reliably emits postMessage playback sync events. */
export const sourceSupportsPostMessageSync = (sourceId) =>
  Boolean(PLAYER_SOURCES.find((s) => s.id === sourceId)?.supportsPostMessageSync);

/** Check whether a browser iframe player supports programmatically turning off built-in subtitles. */
export const sourceSupportsNativeSubControl = (sourceId) =>
  Boolean(PLAYER_SOURCES.find((s) => s.id === sourceId)?.supportsNativeSubControl);

export const sourceSupportsSandbox = (sourceId) =>
  Boolean(PLAYER_SOURCES.find((s) => s.id === sourceId)?.sandboxFriendly);

export const SANDBOX_RECOMMENDED_SOURCE = "vidfast";

/** Return a human-readable label for a player source ID. */
export const getPlayerSourceLabel = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.label ?? sourceId ?? "Сервер";

/** Persist an explicit user-selected player source and track foreign-dub opt-in separately. */
export const saveManualPlayerSource = (storageApi, sourceId) => {
  if (!storageApi?.set || !sourceId) return;
  storageApi.set("playerSource", sourceId);
  storageApi.set(MANUAL_PLAYER_SOURCE_KEY, sourceId);
  if (sourceIsForeignDub(sourceId)) {
    storageApi.set(FOREIGN_DUB_OPT_IN_KEY, sourceId);
  } else {
    storageApi.remove?.(FOREIGN_DUB_OPT_IN_KEY);
  }
};

/**
 * Return the next safe non-async fallback source after `currentId`.
 * Skips regional foreign-dubbed servers and unreachable endpoints by default
 * so automatic or slow-server switching never lands users on another language.
 */
export const getNextNonAsyncSource = (
  currentId,
  {
    excludeMovieOnly = false,
    includeForeignDub = false,
    includeUnreachable = false,
  } = {},
) => {
  const pool = PLAYER_SOURCES.filter(
    (s) =>
      !s.async &&
      (!excludeMovieOnly || !s.movieOnly) &&
      (includeForeignDub || !s.foreignDub) &&
      (includeUnreachable || !s.skipAutoFallback),
  );
  if (pool.length === 0) return null;
  const idx = pool.findIndex((s) => s.id === currentId);
  // Leaving an async, foreign-dub, or unreachable source snaps back to default when available.
  if (idx < 0) {
    const preferred = pool.find((s) => s.id === NON_ANIME_DEFAULT_SOURCE);
    return preferred ? preferred.id : pool[0].id;
  }
  return pool[(idx + 1) % pool.length].id;
};

// ── AniList API (anime metadata) ──────────────────────────────────────────────
const ANILIST_API = "https://graphql.anilist.co";

// Strip "(Source: ...)", "Note: ..." and similar attribution lines from AniList descriptions
export const cleanAnilistDescription = (desc) => {
  if (!desc) return desc;
  // Remove HTML by stripping all < and > characters and anything between them.
  // Splitting on < and dropping the tag portion of each chunk is immune to
  // unclosed/malformed tags and avoids any regex that starts with "<" (which
  // static analysers flag as potentially incomplete).
  let clean = desc
    .split("<")
    .map((chunk, i) => (i === 0 ? chunk : chunk.slice(chunk.indexOf(">") + 1)))
    .join("")
    .replace(/>/g, "");
  // Remove everything from "(Source:" onwards (including multi-line variants)
  clean = clean.replace(/\(Source:[^)]*\)/gi, "");
  // Remove "Note: ..." sentences/paragraphs at the end
  clean = clean.replace(/\bNote:[^\n]*/gi, "");
  // Remove trailing whitespace, newlines, punctuation left over
  clean = clean.replace(/[\s\n]+$/, "").trim();
  return clean;
};

const ANILIST_QUERY = `
query ($search: String, $type: MediaType) {
  Media(search: $search, type: $type, sort: SEARCH_MATCH) {
    id
    idMal
    title { romaji english native }
    description(asHtml: false)
    coverImage { extraLarge large }
    bannerImage
    genres
    averageScore
    episodes
    status
    season
    seasonYear
    studios(isMain: true) { nodes { name } }
    startDate { year month }
    relations {
      edges {
        relationType
        node {
          id
          type
          format
          title { romaji english }
          episodes
          startDate { year month }
          seasonYear
        }
      }
    }
  }
}`;

// ── AniList cache (localStorage + in-memory) ──────────────────────────────────
const ANILIST_CACHE_KEY = "streambert_anilistCache";
const ANILIST_CACHE_TTL = 1000 * 60 * 60 * 24 * 7; // 7 days

// loaded once on first use, flushed to localStorage on write.
let _anilistCache = null;

function getAnilistCache() {
  if (_anilistCache) return _anilistCache;
  try {
    const raw = localStorage.getItem(ANILIST_CACHE_KEY);
    _anilistCache = raw ? JSON.parse(raw) : {};
  } catch {
    _anilistCache = {};
  }
  // Evict stale entries once on load
  const now = Date.now();
  for (const key of Object.keys(_anilistCache)) {
    if (now - _anilistCache[key].ts > ANILIST_CACHE_TTL) {
      delete _anilistCache[key];
    }
  }
  return _anilistCache;
}

let _anilistFlushTimer = null;
function flushAnilistCache() {
  if (_anilistFlushTimer) clearTimeout(_anilistFlushTimer);
  _anilistFlushTimer = setTimeout(() => {
    _anilistFlushTimer = null;
    try {
      localStorage.setItem(ANILIST_CACHE_KEY, JSON.stringify(_anilistCache));
    } catch {}
  }, 500);
}

// tmdbId is used as the cache key (unique per show) while title is used for the AniList search query.
export const fetchAnilistData = async (
  title,
  type = "ANIME",
  tmdbId = null,
) => {
  const cleanTitle = String(title ?? "").trim();
  if (!cleanTitle) return null;
  // Do not query AniList with a purely Cyrillic (Mongolian translated) title
  if (
    /^[\u0400-\u04FF\s\d.,!?'"():;\-–—]+$/.test(cleanTitle) &&
    /[А-Яа-яӨөҮүЁё]/.test(cleanTitle)
  ) {
    return null;
  }

  const cacheKey = tmdbId
    ? `${type}__tmdb_${tmdbId}`
    : `${type}__${cleanTitle.toLowerCase()}`;

  const cache = getAnilistCache();
  const entry = cache[cacheKey];
  if (entry && entry.data && Date.now() - entry.ts <= ANILIST_CACHE_TTL) {
    // Sanity-check: make sure cached data actually belongs to this title.
    const cachedTitles = [
      entry.data?.title?.romaji,
      entry.data?.title?.english,
      entry.data?.title?.native,
    ]
      .filter(Boolean)
      .map((t) => t.toLowerCase());
    const searchTitle = cleanTitle.toLowerCase();
    const isMismatch =
      cachedTitles.length > 0 &&
      !cachedTitles.some(
        (t) => t.includes(searchTitle) || searchTitle.includes(t),
      );
    if (!isMismatch) return entry.data;
    // Mismatch detected
    delete cache[cacheKey];
    flushAnilistCache();
  }

  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
  try {
    const res = await fetch(ANILIST_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      ...(controller ? { signal: controller.signal } : {}),
      body: JSON.stringify({
        query: ANILIST_QUERY,
        variables: { search: cleanTitle, type },
      }),
    });
    const json = await res.json();
    const data = json?.data?.Media || null;

    if (data) {
      cache[cacheKey] = { data, ts: Date.now() };
      flushAnilistCache();
    }

    return data;
  } catch {
    if (entry) return entry.data;
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

/**
 * Build an ordered list of seasons from AniList data.
 * AniList represents each season of a series as a separate Media entry
 * linked by SEQUEL/PREQUEL relations. This function walks the SEQUEL chain
 * starting from the fetched entry and returns seasons sorted by air date.
 *
 * Returns: [{ seasonNum, title, episodes, year, month }]
 */
export const buildAnilistSeasons = (anilistData) => {
  if (!anilistData) return null;

  const main = {
    id: anilistData.id,
    title:
      anilistData.title?.english ||
      anilistData.title?.romaji ||
      anilistData.title?.native,
    episodes: anilistData.episodes || null,
    year: anilistData.startDate?.year || anilistData.seasonYear || 9999,
    month: anilistData.startDate?.month || 0,
  };

  // Collect direct TV-format sequels from relations
  const sequels = (anilistData.relations?.edges || [])
    .filter(
      (e) =>
        e.relationType === "SEQUEL" &&
        e.node.type === "ANIME" &&
        (e.node.format === "TV" || e.node.format === "TV_SHORT"),
    )
    .map((e) => ({
      id: e.node.id,
      title: e.node.title?.english || e.node.title?.romaji,
      episodes: e.node.episodes || null,
      year: e.node.startDate?.year || e.node.seasonYear || 9999,
      month: e.node.startDate?.month || 0,
    }));

  const all = [main, ...sequels].sort((a, b) =>
    a.year !== b.year ? a.year - b.year : a.month - b.month,
  );

  return all.map((s, i) => ({ seasonNum: i + 1, ...s }));
};

// TMDB genre ID 16 = Animation. Treat it as anime when origin_country includes JP or language is jp
export const isAnimeContent = (item, details) => {
  const d = details || item;
  const lang = d.original_language;
  const countries = d.origin_country || [];
  const genreIds = d.genre_ids || (d.genres || []).map((g) => g.id);
  const hasAnimation = genreIds.includes(16);
  return hasAnimation && (lang === "ja" || countries.includes("JP"));
};

// Default sources
export const ANIME_DEFAULT_SOURCE = "hianime";
export const NON_ANIME_DEFAULT_SOURCE = "vidrift";

export const getDefaultAnimeSource = (isElectronEnv = false) =>
  isElectronEnv ? "hianime" : "vidnest";

export const getAvailablePlayerSources = (
  isElectronEnv = false,
  { excludeMovieOnly = false } = {},
) =>
  PLAYER_SOURCES.filter(
    (src) =>
      (!src.async || isElectronEnv) && (!excludeMovieOnly || !src.movieOnly),
  );

export const pickInitialPlayerSource = (savedSource, isElectronEnv = false) => {
  const known = PLAYER_SOURCES.some((s) => s.id === savedSource);
  return savedSource && known && (!sourceIsAsync(savedSource) || isElectronEnv)
    ? savedSource
    : NON_ANIME_DEFAULT_SOURCE;
};

const UNSANDBOXED_RESTORE_KEY = "unsandboxedPlayerSourceRestoredV1";
export const FOREIGN_DUB_OPT_IN_KEY = "foreignDubPlayerSource";
export const MANUAL_PLAYER_SOURCE_KEY = "manualPlayerSourceChoice";

export const resolveInitialBrowserPlayerSource = (
  storageApi,
  isElectronEnv = false,
) => {
  const saved = storageApi?.get?.("playerSource");
  if (
    !isElectronEnv &&
    !storageApi?.get?.(UNSANDBOXED_RESTORE_KEY) &&
    (storageApi?.get?.("sandboxSafePlayerSourceV1") ||
      storageApi?.get?.("sandboxSafePlayerSourceV2"))
  ) {
    storageApi?.set?.(UNSANDBOXED_RESTORE_KEY, true);
    storageApi?.remove?.("sandboxSafePlayerSourceV1");
    storageApi?.remove?.("sandboxSafePlayerSourceV2");
    if (saved === "vidfast" || saved === "vidsrc") {
      storageApi?.set?.("playerSource", NON_ANIME_DEFAULT_SOURCE);
      return NON_ANIME_DEFAULT_SOURCE;
    }
  }
  const currentSaved = storageApi?.get?.("playerSource");
  // Recover users accidentally stuck on regional foreign-dub servers via legacy slow-server failover.
  if (
    sourceIsForeignDub(currentSaved) &&
    storageApi?.get?.(FOREIGN_DUB_OPT_IN_KEY) !== currentSaved
  ) {
    storageApi?.set?.("playerSource", NON_ANIME_DEFAULT_SOURCE);
    return NON_ANIME_DEFAULT_SOURCE;
  }
  // Recover browser users auto-switched onto Vidnest by legacy anime auto-switch without manual selection.
  if (
    !isElectronEnv &&
    currentSaved === "vidnest" &&
    storageApi?.get?.(MANUAL_PLAYER_SOURCE_KEY) !== "vidnest"
  ) {
    storageApi?.set?.("playerSource", NON_ANIME_DEFAULT_SOURCE);
    return NON_ANIME_DEFAULT_SOURCE;
  }
  if (!isElectronEnv && currentSaved && !PLAYER_SOURCES.some((s) => s.id === currentSaved)) {
    storageApi?.set?.("playerSource", NON_ANIME_DEFAULT_SOURCE);
    return NON_ANIME_DEFAULT_SOURCE;
  }
  return pickInitialPlayerSource(currentSaved, isElectronEnv);
};

export const pickAutoPlayerSource = ({
  isAnime,
  currentSource,
  savedSource,
  isElectronEnv = false,
}) => {
  const isAllowed = (id) =>
    Boolean(id) &&
    PLAYER_SOURCES.some((s) => s.id === id) &&
    (!sourceIsAsync(id) || isElectronEnv);
  if (isAnime) {
    if (!sourceIsAnimeCapable(currentSource) || (!isElectronEnv && sourceIsAsync(currentSource))) {
      return sourceIsAnimeCapable(savedSource) && isAllowed(savedSource)
        ? savedSource
        : getDefaultAnimeSource(isElectronEnv);
    }
    return null;
  }
  const currentSrc = PLAYER_SOURCES.find((s) => s.id === currentSource);
  if (currentSrc?.tag) {
    const savedSrc = PLAYER_SOURCES.find((s) => s.id === savedSource);
    return !savedSrc?.tag && !savedSrc?.foreignDub && isAllowed(savedSource)
      ? savedSource
      : NON_ANIME_DEFAULT_SOURCE;
  }
  if (!isElectronEnv && sourceIsAsync(currentSource)) {
    return getNextNonAsyncSource(currentSource) || NON_ANIME_DEFAULT_SOURCE;
  }
  return null;
};

// ── Episode Group fetch (localStorage + in-memory cache, 7-day TTL) ─────────
// Episode groups almost never change -> cache aggressively across sessions.
const EG_CACHE_KEY = "streambert_episodeGroupCache";
const EG_CACHE_TTL = 1000 * 60 * 60 * 24 * 7; // 7 days

let _egCache = null;

function getEgCache() {
  if (_egCache) return _egCache;
  try {
    const raw = localStorage.getItem(EG_CACHE_KEY);
    _egCache = raw ? JSON.parse(raw) : {};
  } catch {
    _egCache = {};
  }
  // Evict stale entries once on load
  const now = Date.now();
  for (const key of Object.keys(_egCache)) {
    if (now - _egCache[key].ts > EG_CACHE_TTL) delete _egCache[key];
  }
  return _egCache;
}

let _egFlushTimer = null;
function flushEgCache() {
  if (_egFlushTimer) clearTimeout(_egFlushTimer);
  _egFlushTimer = setTimeout(() => {
    _egFlushTimer = null;
    try {
      localStorage.setItem(EG_CACHE_KEY, JSON.stringify(_egCache));
    } catch {}
  }, 500);
}

export const fetchEpisodeGroup = async (groupId, apiKey) => {
  const cache = getEgCache();
  const entry = cache[groupId];
  if (entry && Date.now() - entry.ts <= EG_CACHE_TTL) return entry.data;

  const data = await tmdbFetch(`/tv/episode_group/${groupId}`, apiKey);
  cache[groupId] = { data, ts: Date.now() };
  flushEgCache();
  return data;
};
