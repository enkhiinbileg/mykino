import { storage } from "./storage";
import { getSupabase, isSupabaseReady } from "./supabase";
import {
  idbSet,
  MEDIA_STORES,
  uploadPosterDataUrlToSupabaseStorage,
} from "./mediaStorage";

export const ADMIN_CATALOG_KEY = "adminCatalog";

export const ADMIN_CATEGORIES = [
  { id: "featured", label: "Онцлох (Нүүр хуудасны эхэнд)" },
  { id: "kdrama", label: "К-Драма" },
  { id: "cdrama", label: "Хятад драма" },
  { id: "jdrama", label: "Япон драма & Анимэ" },
  { id: "movies", label: "Кино" },
  { id: "series", label: "Цуврал" },
  { id: "top10", label: "Шилдэг 10" },
];

function itemToDbRow(entry) {
  const mediaType = entry.media_type || (entry.first_air_date ? "tv" : "movie");
  return {
    item_key: `${mediaType}_${entry.id}`,
    tmdb_id: Number(entry.id),
    media_type: mediaType,
    title: entry.title || "",
    name: entry.name || entry.title || "",
    original_title: entry.originalTitle || entry.title || "",
    overview: entry.overview || "",
    poster_path: entry.poster_path || null,
    backdrop_path: entry.backdrop_path || null,
    vote_average: Number(entry.vote_average) || 0,
    release_date: entry.release_date || "",
    first_air_date: entry.first_air_date || "",
    origin_country: Array.isArray(entry.origin_country)
      ? entry.origin_country
      : [],
    categories:
      Array.isArray(entry.categories) && entry.categories.length > 0
        ? entry.categories
        : ["featured"],
    is_hero: Boolean(entry.isHero),
    custom_title: entry.customTitle || "",
    custom_overview: entry.customOverview || "",
    custom_video_url: entry.customVideoUrl || "",
    added_at: Number(entry.addedAt) || Date.now(),
    updated_at: new Date().toISOString(),
  };
}

function dbRowToItem(row) {
  const id = Number(row.tmdb_id);
  let customTitle = row.custom_title || "";
  if (id === 135157 && customTitle === "Сүнсний хувирал") {
    customTitle = "Сүнсний алхими";
  }
  return {
    id,
    media_type: row.media_type,
    title: customTitle || row.title || row.name || "",
    name: customTitle || row.name || row.title || "",
    originalTitle: row.original_title || row.title || row.name || "",
    overview: row.custom_overview || row.overview || "",
    poster_path: row.poster_path || null,
    backdrop_path: row.backdrop_path || null,
    vote_average: Number(row.vote_average) || 0,
    release_date: row.release_date || row.first_air_date || "",
    first_air_date: row.first_air_date || row.release_date || "",
    origin_country: Array.isArray(row.origin_country) ? row.origin_country : [],
    categories:
      Array.isArray(row.categories) && row.categories.length > 0
        ? row.categories
        : ["featured"],
    isHero: Boolean(row.is_hero),
    customTitle,
    customOverview: row.custom_overview || "",
    customVideoUrl: row.custom_video_url || "",
    addedAt: Number(row.added_at) || Date.now(),
    _adminAdded: true,
  };
}

export function getAdminCatalog() {
  const list = storage.get(ADMIN_CATALOG_KEY);
  if (!Array.isArray(list)) return [];
  return list.map((item) => {
    if (Number(item?.id) === 135157 && item.customTitle === "Сүнсний хувирал") {
      return {
        ...item,
        customTitle: "Сүнсний алхими",
        title: "Сүнсний алхими",
        name: "Сүнсний алхими",
      };
    }
    return item;
  });
}

export function saveAdminCatalog(list) {
  storage.set(ADMIN_CATALOG_KEY, list);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("streambert:admin-catalog-changed"));
  }
}

export async function pushLocalCatalogToSupabase(localList = null) {
  const sb = getSupabase();
  if (!sb) return { ok: false, count: 0 };
  const items = Array.isArray(localList) ? localList : getAdminCatalog();
  if (items.length === 0) return { ok: true, count: 0 };

  try {
    const rows = items.map(itemToDbRow);
    const { error } = await sb
      .from("streambert_catalog")
      .upsert(rows, { onConflict: "item_key" });
    if (error) return { ok: false, error: error.message, count: 0 };
    return { ok: true, count: rows.length };
  } catch (err) {
    return { ok: false, error: err?.message, count: 0 };
  }
}

let _initialSyncPromise = null;
let _initialSyncDone = false;

export function hasCompletedInitialCatalogSync() {
  return _initialSyncDone;
}

export async function syncAdminCatalogFromSupabase() {
  const sb = getSupabase();
  if (!sb) {
    _initialSyncDone = true;
    return getAdminCatalog();
  }

  try {
    const { data, error } = await sb
      .from("streambert_catalog")
      .select("*")
      .order("added_at", { ascending: false });

    if (error || !Array.isArray(data)) {
      return getAdminCatalog();
    }

    const localList = getAdminCatalog();
    // If Supabase table is empty but local has items, seed Supabase with local items
    if (data.length === 0 && localList.length > 0) {
      await pushLocalCatalogToSupabase(localList);
      return localList;
    }

    const localMap = new Map(
      localList.map((item) => [`${item.media_type}_${item.id}`, item]),
    );
    const remoteItems = data.map((row) => {
      const mapped = dbRowToItem(row);
      const prev = localMap.get(`${mapped.media_type}_${mapped.id}`);
      if (prev?.originalPosterPath && !mapped.originalPosterPath) {
        mapped.originalPosterPath = prev.originalPosterPath;
      }
      if (prev?.originalBackdropPath && !mapped.originalBackdropPath) {
        mapped.originalBackdropPath = prev.originalBackdropPath;
      }
      return mapped;
    });
    saveAdminCatalog(remoteItems);
    return remoteItems;
  } catch {
    return getAdminCatalog();
  } finally {
    _initialSyncDone = true;
  }
}

/**
 * Resolves once the initial Supabase catalog sync has completed (or timed out),
 * so direct route visits and cold page loads don't falsely treat uncached titles as missing.
 */
export function ensureAdminCatalogSynced(timeoutMs = 5000) {
  if (_initialSyncDone || !isSupabaseReady()) {
    return Promise.resolve(getAdminCatalog());
  }
  if (!_initialSyncPromise) {
    _initialSyncPromise = syncAdminCatalogFromSupabase().finally(() => {
      _initialSyncDone = true;
    });
  }
  if (!timeoutMs || timeoutMs <= 0) return _initialSyncPromise;
  return Promise.race([
    _initialSyncPromise,
    new Promise((resolve) =>
      setTimeout(() => resolve(getAdminCatalog()), timeoutMs),
    ),
  ]);
}

if (typeof window !== "undefined") {
  ensureAdminCatalogSynced();
  window.addEventListener("streambert:supabase-config-changed", () => {
    _initialSyncDone = false;
    _initialSyncPromise = null;
    ensureAdminCatalogSynced();
  });
}

const _supabaseUpsertChains = new Map();

function _hasCyrillic(str) {
  return /[А-Яа-яӨөҮүЁё]/.test(String(str || ""));
}

export function addOrUpdateAdminItem(tmdbItem, options = {}) {
  const list = getAdminCatalog();
  const media_type =
    tmdbItem.media_type || (tmdbItem.first_air_date ? "tv" : "movie");
  const key = `${media_type}_${tmdbItem.id}`;
  const existingItem = list.find(
    (item) => `${item.media_type}_${item.id}` === key,
  );

  const customTitle =
    options.customTitle !== undefined
      ? (options.customTitle || "").trim()
      : (existingItem?.customTitle || "").trim();
  const customOverview =
    options.customOverview !== undefined
      ? (options.customOverview || "").trim()
      : (existingItem?.customOverview || "").trim();
  const customVideoUrl =
    options.customVideoUrl !== undefined
      ? (options.customVideoUrl || "").trim()
      : (existingItem?.customVideoUrl || "").trim();
  const poster_path =
    options.posterPath !== undefined
      ? (options.posterPath || "").trim() || null
      : tmdbItem.poster_path || existingItem?.poster_path || null;
  const backdrop_path =
    options.backdropPath !== undefined
      ? (options.backdropPath || "").trim() || null
      : tmdbItem.backdrop_path || existingItem?.backdrop_path || null;
  const categories =
    Array.isArray(options.categories) && options.categories.length > 0
      ? options.categories
      : Array.isArray(existingItem?.categories) && existingItem.categories.length > 0
        ? existingItem.categories
        : ["featured"];
  const isHero =
    options.isHero !== undefined ? !!options.isHero : !!existingItem?.isHero;

  const resolvedOriginalTitle =
    (tmdbItem.originalTitle && !_hasCyrillic(tmdbItem.originalTitle)
      ? tmdbItem.originalTitle
      : "") ||
    (existingItem?.originalTitle && !_hasCyrillic(existingItem.originalTitle)
      ? existingItem.originalTitle
      : "") ||
    tmdbItem.originalTitle ||
    existingItem?.originalTitle ||
    tmdbItem.title ||
    tmdbItem.name ||
    "";

  const entry = {
    id: tmdbItem.id,
    media_type,
    title: customTitle || tmdbItem.title || tmdbItem.name || existingItem?.title || "",
    name: customTitle || tmdbItem.name || tmdbItem.title || existingItem?.name || "",
    originalTitle: resolvedOriginalTitle,
    overview: customOverview || tmdbItem.overview || existingItem?.overview || "",
    poster_path,
    backdrop_path,
    originalPosterPath:
      tmdbItem.originalPosterPath &&
      !String(tmdbItem.originalPosterPath).startsWith("data:")
        ? tmdbItem.originalPosterPath
        : !String(tmdbItem.poster_path || "").startsWith("data:")
          ? tmdbItem.poster_path || existingItem?.originalPosterPath || null
          : tmdbItem.originalPosterPath || existingItem?.originalPosterPath || null,
    originalBackdropPath:
      tmdbItem.originalBackdropPath &&
      !String(tmdbItem.originalBackdropPath).startsWith("data:")
        ? tmdbItem.originalBackdropPath
        : !String(tmdbItem.backdrop_path || "").startsWith("data:")
          ? tmdbItem.backdrop_path || existingItem?.originalBackdropPath || null
          : tmdbItem.originalBackdropPath || existingItem?.originalBackdropPath || null,
    vote_average: tmdbItem.vote_average || existingItem?.vote_average || 0,
    release_date:
      tmdbItem.release_date ||
      tmdbItem.first_air_date ||
      existingItem?.release_date ||
      "",
    first_air_date:
      tmdbItem.first_air_date ||
      tmdbItem.release_date ||
      existingItem?.first_air_date ||
      "",
    origin_country:
      Array.isArray(tmdbItem.origin_country) && tmdbItem.origin_country.length > 0
        ? tmdbItem.origin_country
        : existingItem?.origin_country || [],
    categories,
    isHero,
    customTitle,
    customOverview,
    customVideoUrl,
    addedAt: existingItem?.addedAt || Number(tmdbItem.addedAt) || Date.now(),
    _adminAdded: true,
  };

  let nextList = list.map((item) =>
    isHero ? { ...item, isHero: false } : item,
  );

  const existingIdx = nextList.findIndex(
    (item) => `${item.media_type}_${item.id}` === key,
  );
  if (existingIdx >= 0) {
    nextList[existingIdx] = { ...nextList[existingIdx], ...entry };
  } else {
    nextList = [entry, ...nextList];
  }

  saveAdminCatalog(nextList);

  // Cache inline data URLs in IndexedDB and promote them to Supabase Storage URLs
  const sb = getSupabase();
  if (String(poster_path || "").startsWith("data:")) {
    idbSet(MEDIA_STORES.POSTERS, `${key}_poster`, poster_path);
  }
  if (String(backdrop_path || "").startsWith("data:")) {
    idbSet(MEDIA_STORES.POSTERS, `${key}_backdrop`, backdrop_path);
  }

  if (sb) {
    const prevChain = _supabaseUpsertChains.get(key) || Promise.resolve();
    const nextChain = prevChain
      .catch(() => {})
      .then(async () => {
        try {
          const latestBefore = getAdminItem(media_type, tmdbItem.id);
          if (!latestBefore) return;
          let finalEntry = { ...latestBefore, ...entry };
          // Keep newer translated customTitle/customOverview if another update arrived while waiting
          if (
            !finalEntry.customTitle &&
            latestBefore.customTitle &&
            options.customTitle === undefined
          ) {
            finalEntry.customTitle = latestBefore.customTitle;
            finalEntry.title = latestBefore.customTitle;
            finalEntry.name = latestBefore.customTitle;
          }
          if (
            !finalEntry.customOverview &&
            latestBefore.customOverview &&
            options.customOverview === undefined
          ) {
            finalEntry.customOverview = latestBefore.customOverview;
            finalEntry.overview = latestBefore.customOverview;
          }
          let promoted = false;
          if (String(finalEntry.poster_path || "").startsWith("data:")) {
            const uploadedPoster = await uploadPosterDataUrlToSupabaseStorage(
              key,
              finalEntry.poster_path,
              "poster",
            );
            if (uploadedPoster) {
              finalEntry.poster_path = uploadedPoster;
              promoted = true;
            }
          }
          if (String(finalEntry.backdrop_path || "").startsWith("data:")) {
            const uploadedBackdrop = await uploadPosterDataUrlToSupabaseStorage(
              key,
              finalEntry.backdrop_path,
              "backdrop",
            );
            if (uploadedBackdrop) {
              finalEntry.backdrop_path = uploadedBackdrop;
              promoted = true;
            }
          }
          if (promoted) {
            const latestList = getAdminCatalog();
            const currentLatest = latestList.find(
              (item) => `${item.media_type}_${item.id}` === key,
            );
            if (!currentLatest) return;
            finalEntry = {
              ...currentLatest,
              poster_path: finalEntry.poster_path,
              backdrop_path: finalEntry.backdrop_path,
            };
            saveAdminCatalog(
              latestList.map((item) =>
                `${item.media_type}_${item.id}` === key ? finalEntry : item,
              ),
            );
          }
          if (isHero) {
            await sb
              .from("streambert_catalog")
              .update({ is_hero: false })
              .eq("is_hero", true)
              .neq("item_key", key);
          }
          await sb
            .from("streambert_catalog")
            .upsert(itemToDbRow(finalEntry), { onConflict: "item_key" });
        } catch {}
      });
    _supabaseUpsertChains.set(key, nextChain);
  }

  return nextList;
}

export function removeAdminItem(mediaType, id) {
  const list = getAdminCatalog();
  const key = `${mediaType}_${id}`;
  const nextList = list.filter((i) => `${i.media_type}_${i.id}` !== key);
  saveAdminCatalog(nextList);

  const sb = getSupabase();
  if (sb) {
    sb.from("streambert_catalog")
      .delete()
      .eq("item_key", key)
      .then(() => {})
      .catch(() => {});
  }

  return nextList;
}

export function getAdminItem(mediaType, id) {
  const list = getAdminCatalog();
  const key = `${mediaType}_${id}`;
  return list.find((i) => `${i.media_type}_${i.id}` === key) || null;
}

export function normalizeCatalogMediaType(item) {
  if (!item) return "movie";
  if (item.media_type === "tv") return "tv";
  if (item.media_type === "movie") return "movie";
  return item.first_air_date ? "tv" : "movie";
}

export function getCatalogItemKey(item) {
  const id = Number(item?.id);
  if (!Number.isFinite(id) || id <= 0) return "";
  return `${normalizeCatalogMediaType(item)}_${id}`;
}

export function buildAdminCatalogMap(catalog = null) {
  const list = Array.isArray(catalog) ? catalog : getAdminCatalog();
  const map = new Map();
  for (const entry of list) {
    const key = getCatalogItemKey(entry);
    if (key && !map.has(key)) {
      map.set(key, entry);
    }
  }
  return map;
}

export function isItemInAdminCatalog(item, catalog = null) {
  const key = getCatalogItemKey(item);
  if (!key) return false;
  if (catalog instanceof Map) return catalog.has(key);
  return buildAdminCatalogMap(catalog).has(key);
}

/**
 * Keep only items that exist in the site's admin catalog, optionally merging
 * catalog display overrides (custom title/poster/video) onto each kept item.
 */
export function filterItemsToAdminCatalog(
  items = [],
  catalog = null,
  { mergeAdminFields = true } = {},
) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const adminMap =
    catalog instanceof Map ? catalog : buildAdminCatalogMap(catalog);
  if (adminMap.size === 0) return [];

  const out = [];
  for (const item of items) {
    const key = getCatalogItemKey(item);
    const adminEntry = key ? adminMap.get(key) : null;
    if (!adminEntry) continue;
    if (!mergeAdminFields) {
      out.push(item);
      continue;
    }
    const mergedTitle =
      adminEntry.customTitle || adminEntry.title || adminEntry.name || item.title || item.name;
    out.push({
      ...adminEntry,
      ...item,
      media_type: adminEntry.media_type || normalizeCatalogMediaType(item),
      title: mergedTitle,
      name: adminEntry.customTitle || adminEntry.name || adminEntry.title || item.name || item.title,
      poster_path: adminEntry.poster_path || item.poster_path || null,
      backdrop_path: adminEntry.backdrop_path || item.backdrop_path || null,
      customTitle: adminEntry.customTitle || item.customTitle || "",
      customOverview: adminEntry.customOverview || item.customOverview || "",
      customVideoUrl: adminEntry.customVideoUrl || item.customVideoUrl || "",
      categories: adminEntry.categories || item.categories,
      _adminAdded: true,
    });
  }
  return out;
}

export function guessDefaultAdminCategories(item, mt = null) {
  if (Array.isArray(item?.categories) && item.categories.length > 0) {
    return item.categories;
  }
  const resolvedType = mt || normalizeCatalogMediaType(item);
  const defaults = ["featured"];
  const countries =
    item?.origin_country ||
    (Array.isArray(item?.production_countries)
      ? item.production_countries.map((c) => c.iso_3166_1)
      : []);
  const lang = item?.original_language || "";
  if (countries.includes("KR") || lang === "ko") defaults.push("kdrama");
  else if (countries.includes("CN") || lang === "zh") defaults.push("cdrama");
  else if (countries.includes("JP") || lang === "ja") defaults.push("jdrama");
  else if (resolvedType === "movie") defaults.push("movies");
  else defaults.push("series");
  return defaults;
}

/**
 * Parse a TMDB URL, shorthand ("tv/135157", "movie:550"), or bare numeric ID.
 */
export function parseTmdbLookupInput(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return null;

  const urlMatch = s.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i);
  if (urlMatch) {
    return {
      type: urlMatch[1].toLowerCase(),
      id: Number(urlMatch[2]),
    };
  }

  const shortMatch = s.match(/^(movie|tv)\s*[:/]\s*(\d+)$/i);
  if (shortMatch) {
    return {
      type: shortMatch[1].toLowerCase(),
      id: Number(shortMatch[2]),
    };
  }

  if (/^\d{1,10}$/.test(s)) {
    const id = Number(s);
    if (Number.isFinite(id) && id > 0) {
      return { type: null, id };
    }
  }

  return null;
}

/**
 * Extract season & episode numbers from common subtitle filenames
 * (e.g. "S01E05.srt", "1x03.srt", "Ep 12.srt", "04.srt").
 */
export function parseSrtEpisodeFilename(filename = "") {
  const base = String(filename || "").replace(/\.[^.]+$/, "");
  if (!base) return null;

  const seMatch = base.match(/s(\d{1,2})[\s._-]*e(\d{1,4})/i);
  if (seMatch) {
    const season = Number(seMatch[1]);
    const episode = Number(seMatch[2]);
    if (season > 0 && episode > 0) return { season, episode };
  }

  const xMatch = base.match(/(?:^|\D)(\d{1,2})x(\d{1,4})(?:\D|$)/i);
  if (xMatch) {
    const season = Number(xMatch[1]);
    const episode = Number(xMatch[2]);
    if (season > 0 && episode > 0) return { season, episode };
  }

  const epWordMatch = base.match(
    /(?:^|[\s._-])(?:ep(?:isode)?|e|анги)[\s._-]*(\d{1,4})(?:\D|$)/i,
  );
  if (epWordMatch) {
    const episode = Number(epWordMatch[1]);
    if (episode > 0 && episode <= 2000) return { season: null, episode };
  }

  const leadingNum = base.match(/^(\d{1,4})(?:\D|$)/);
  if (leadingNum) {
    const episode = Number(leadingNum[1]);
    if (episode > 0 && episode < 1900) return { season: null, episode };
  }

  const trailingNum = base.match(/(?:^|[\s._-])(\d{1,4})$/);
  if (trailingNum) {
    const episode = Number(trailingNum[1]);
    if (episode > 0 && episode < 1900) return { season: null, episode };
  }

  return null;
}

export function getAdminItemCompleteness(
  item,
  subManifest = {},
  cachedMeta = null,
) {
  if (!item?.id) {
    return {
      hasMnTitle: false,
      hasMnOverview: false,
      hasLocalizedPoster: false,
      hasCustomVideo: false,
      hasMnSub: false,
      mnSubEpisodeCount: 0,
    };
  }
  const mt = normalizeCatalogMediaType(item);
  const titleCandidate = String(
    item.customTitle || cachedMeta?.title || "",
  ).trim();
  const overviewCandidate = String(
    item.customOverview || cachedMeta?.overview || "",
  ).trim();

  const hasCyrillic = (txt) => /[\u0400-\u04FF]/.test(txt);
  const hasMnTitle = Boolean(
    titleCandidate &&
      (hasCyrillic(titleCandidate) || /^[\d\s:.\-!?]+$/.test(titleCandidate)),
  );
  const hasMnOverview = Boolean(
    overviewCandidate && hasCyrillic(overviewCandidate),
  );
  const posterStr = String(item.poster_path || "");
  const hasLocalizedPoster = Boolean(
    posterStr &&
      (posterStr.startsWith("data:") ||
        posterStr.includes("supabase") ||
        (item.originalPosterPath && posterStr !== item.originalPosterPath)),
  );
  const hasCustomVideo = Boolean(String(item.customVideoUrl || "").trim());

  let mnSubEpisodeCount = 0;
  if (mt === "movie") {
    mnSubEpisodeCount = subManifest?.[`movie_${item.id}`] ? 1 : 0;
  } else {
    const prefix = `tv_${item.id}_`;
    for (const key of Object.keys(subManifest || {})) {
      if (key.startsWith(prefix)) mnSubEpisodeCount++;
    }
  }

  return {
    hasMnTitle,
    hasMnOverview,
    hasLocalizedPoster,
    hasCustomVideo,
    hasMnSub: mnSubEpisodeCount > 0,
    mnSubEpisodeCount,
  };
}

export function getItemReleaseYear(item) {
  const raw = String(
    item?.release_date || item?.first_air_date || item?.year || "",
  ).trim();
  const m = raw.match(/^(\d{4})/);
  return m ? m[1] : "";
}

export function getAvailableCatalogYears(items = []) {
  const years = new Set();
  for (const item of items || []) {
    const y = getItemReleaseYear(item);
    if (y) years.add(y);
  }
  return Array.from(years).sort((a, b) => Number(b) - Number(a));
}

export function getAvailableYearBuckets(items = []) {
  const years = getAvailableCatalogYears(items);
  const nums = years.map(Number);
  const decades = [];
  if (nums.some((y) => y >= 2020 && y <= 2029)) {
    decades.push({ id: "2020s", label: "2020-оод он (2020–2029)" });
  }
  if (nums.some((y) => y >= 2010 && y <= 2019)) {
    decades.push({ id: "2010s", label: "2010-аад он (2010–2019)" });
  }
  if (nums.some((y) => y >= 2000 && y <= 2009)) {
    decades.push({ id: "2000s", label: "2000-аад он (2000–2009)" });
  }
  if (nums.some((y) => y > 0 && y < 2000)) {
    decades.push({ id: "older", label: "2000 оноос өмнө" });
  }
  return { years, decades };
}

export function matchesYearFilter(item, yearFilter = "all") {
  if (!yearFilter || yearFilter === "all") return true;
  const yearStr = getItemReleaseYear(item);
  if (!yearStr) return false;
  const yearNum = Number(yearStr);

  if (yearFilter === "2020s") return yearNum >= 2020 && yearNum <= 2029;
  if (yearFilter === "2010s") return yearNum >= 2010 && yearNum <= 2019;
  if (yearFilter === "2000s") return yearNum >= 2000 && yearNum <= 2009;
  if (yearFilter === "older") return yearNum > 0 && yearNum < 2000;
  return yearStr === String(yearFilter);
}

export function filterItemsByYear(items = [], yearFilter = "all") {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (!yearFilter || yearFilter === "all") return items;
  return items.filter((item) => matchesYearFilter(item, yearFilter));
}

export function formatYearFilterLabel(yearFilter = "all") {
  if (!yearFilter || yearFilter === "all") return "Бүх он";
  if (yearFilter === "2020s") return "2020-оод он";
  if (yearFilter === "2010s") return "2010-аад он";
  if (yearFilter === "2000s") return "2000-аад он";
  if (yearFilter === "older") return "2000 оноос өмнө";
  return `${yearFilter} он`;
}
