import { storage } from "./storage";
import { getSupabase, isSupabaseReady } from "./supabase";
import { logAdminActivity } from "./adminActivityLog";
import {
  idbSet,
  MEDIA_STORES,
  uploadPosterDataUrlToSupabaseStorage,
} from "./mediaStorage";
import {
  HENTAI_CATEGORIES_CATALOG,
  DEFAULT_HENTAI_CATEGORY_LABELS,
  HENTAI_CATEGORY_LABELS_STORAGE_KEY,
  SUPABASE_CATEGORY_LABELS_SUB_KEY,
  getDefaultHentaiCategoryLabels,
  getHentaiCategoryLabelOverrides,
  hasRemoteCategoryLabelsSynced,
  applyHentaiCategoryLabelOverrides,
  saveHentaiCategoryLabelOverrides,
  syncHentaiCategoryLabelsFromSupabase,
  resetHentaiCategoryLabelOverrides,
  classifyHentaiCategoriesFromSignals,
  autoClassifyHentaiMetadata,
} from "./hentaiAutoTagger";

export {
  HENTAI_CATEGORIES_CATALOG,
  DEFAULT_HENTAI_CATEGORY_LABELS,
  HENTAI_CATEGORY_LABELS_STORAGE_KEY,
  SUPABASE_CATEGORY_LABELS_SUB_KEY,
  getDefaultHentaiCategoryLabels,
  getHentaiCategoryLabelOverrides,
  hasRemoteCategoryLabelsSynced,
  applyHentaiCategoryLabelOverrides,
  saveHentaiCategoryLabelOverrides,
  syncHentaiCategoryLabelsFromSupabase,
  resetHentaiCategoryLabelOverrides,
  classifyHentaiCategoriesFromSignals,
  autoClassifyHentaiMetadata,
};

export const ADMIN_CATALOG_KEY = "adminCatalog";

/**
 * Эхний ээлжинд зөвхөн Хентай (18+) сайт болгож бусад ангилал (К-драма, Кино,
 * Цуврал, 18+ Порн) болон Энгийн VIP-ийг түр нуух горим.
 * Сүүлд бүх ангилал болон Энгийн VIP-ийг буцаан нээхдээ `false` болгоход хангалттай.
 */
export const HENTAI_ONLY_MODE = true;

let _hentaiOnlyModeOverride = null;

export function isHentaiOnlyMode() {
  return _hentaiOnlyModeOverride !== null
    ? _hentaiOnlyModeOverride
    : HENTAI_ONLY_MODE;
}

export function _setHentaiOnlyModeForTests(value) {
  _hentaiOnlyModeOverride = value === null ? null : Boolean(value);
}

export const ANIME_CATEGORY_ID = "anime";
export const ADULT_MOVIE_CATEGORY_ID = "adult";
export const KINO_CATEGORY_ID = "kino";

export const KINO_GENRES = [
  {
    id: "kino_action",
    label: "Тулаант",
    shortLabel: "Тулаант",
    enLabel: "ACTION",
    emoji: "💥",
    monogram: "AC",
    subtitle: "Адал явдал, тулаант кино",
    accent: "#f97316",
    accentBg: "rgba(249, 115, 22, 0.2)",
    tmdbGenreIds: [28, 12, 10759, 10752],
    keywords: ["тулаант", "адал явдал", "action", "adventure", "war", "кино"],
  },
  {
    id: "kino_drama",
    label: "Драма",
    shortLabel: "Драма",
    enLabel: "DRAMA",
    emoji: "🎭",
    monogram: "DR",
    subtitle: "Амьдрал, сэтгэл зүйн драма",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.2)",
    tmdbGenreIds: [18, 36],
    keywords: ["драма", "түүхэн", "drama", "history", "кино"],
  },
  {
    id: "kino_comedy",
    label: "Инээдмийн",
    shortLabel: "Инээдмийн",
    enLabel: "COMEDY",
    emoji: "😂",
    monogram: "CM",
    subtitle: "Хөгжилтэй, инээдмийн кино",
    accent: "#facc15",
    accentBg: "rgba(250, 204, 21, 0.2)",
    tmdbGenreIds: [35],
    keywords: ["инээдмийн", "хошин", "comedy", "кино"],
  },
  {
    id: "kino_romance",
    label: "Хайр дурлал",
    shortLabel: "Хайр дурлал",
    enLabel: "ROMANCE",
    emoji: "❤️",
    monogram: "RM",
    subtitle: "Романтик, хайр дурлалын кино",
    accent: "#fb7185",
    accentBg: "rgba(244, 63, 94, 0.2)",
    tmdbGenreIds: [10749],
    keywords: ["хайр дурлал", "романтик", "romance", "love", "кино"],
  },
  {
    id: "kino_scifi",
    label: "Уран зөгнөлт",
    shortLabel: "Уран зөгнөлт",
    enLabel: "SCI-FI & FANTASY",
    emoji: "🚀",
    monogram: "SF",
    subtitle: "Шинжлэх ухаан, уран зөгнөлт кино",
    accent: "#34d399",
    accentBg: "rgba(52, 211, 153, 0.2)",
    tmdbGenreIds: [878, 14, 10765],
    keywords: ["уран зөгнөлт", "зөгнөлт", "scifi", "sci-fi", "fantasy", "кино"],
  },
  {
    id: "kino_horror",
    label: "Аймшгийн",
    shortLabel: "Аймшгийн",
    enLabel: "HORROR",
    emoji: "👻",
    monogram: "HR",
    subtitle: "Аймшгийн, ер бусын кино",
    accent: "#ef4444",
    accentBg: "rgba(239, 68, 68, 0.2)",
    tmdbGenreIds: [27],
    keywords: ["аймшгийн", "horror", "scary", "кино"],
  },
  {
    id: "kino_thriller",
    label: "Триллер / Гэмт хэрэг",
    shortLabel: "Триллер",
    enLabel: "THRILLER & CRIME",
    emoji: "🔪",
    monogram: "TH",
    subtitle: "Хүчдэлтэй, нууцлаг, гэмт хэргийн кино",
    accent: "#f59e0b",
    accentBg: "rgba(245, 158, 11, 0.2)",
    tmdbGenreIds: [53, 80, 9648],
    keywords: ["триллер", "гэмт хэрэг", "нууцлаг", "thriller", "crime", "mystery", "кино"],
  },
  {
    id: "kino_kdrama",
    label: "К-Драма / Ази",
    shortLabel: "К-Драма",
    enLabel: "K-DRAMA & ASIA",
    emoji: "🇰🇷",
    monogram: "KR",
    subtitle: "Солонгос, Япон, Хятад кино & драма",
    accent: "#ec4899",
    accentBg: "rgba(236, 72, 153, 0.2)",
    tmdbGenreIds: [],
    keywords: ["к-драма", "солонгос", "ази", "kdrama", "korean", "asian", "драма"],
  },
  {
    id: "kino_series",
    label: "Цуврал",
    shortLabel: "Цуврал",
    enLabel: "TV SERIES",
    emoji: "📺",
    monogram: "TV",
    subtitle: "Олон ангит энгийн цувралууд",
    accent: "#60a5fa",
    accentBg: "rgba(96, 165, 250, 0.2)",
    tmdbGenreIds: [],
    keywords: ["цуврал", "олон ангит", "series", "tv"],
  },
  {
    id: "kino_animation",
    label: "Анимац / Гэр бүл",
    shortLabel: "Анимац",
    enLabel: "ANIMATION & FAMILY",
    emoji: "✨",
    monogram: "FM",
    subtitle: "Гэр бүлийн болон хүүхэлдэйн кино",
    accent: "#a78bfa",
    accentBg: "rgba(167, 139, 250, 0.2)",
    tmdbGenreIds: [16, 10751],
    keywords: ["анимац", "гэр бүл", "хүүхэлдэй", "animation", "family", "кино"],
  },
];

export const KINO_GENRE_IDS = new Set(KINO_GENRES.map((g) => g.id));
export const KINO_GENRE_MAP = new Map(KINO_GENRES.map((g) => [g.id, g]));
export const KINO_CATEGORY_IDS = new Set([KINO_CATEGORY_ID, ...KINO_GENRE_IDS]);
const LEGACY_REGULAR_KINO_IDS = new Set([
  "kdrama",
  "cdrama",
  "jdrama",
  "movies",
  "series",
  "top10",
]);

let _currentUserAdminAccess = false;
let _adminAccessTestOverride = null;

export function canCurrentUserAccessAdminMovies() {
  return _adminAccessTestOverride !== null
    ? _adminAccessTestOverride
    : _currentUserAdminAccess;
}

export function setCurrentUserAdminAccess(allowed) {
  const next = Boolean(allowed);
  if (_currentUserAdminAccess === next) return;
  _currentUserAdminAccess = next;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:admin-access-changed", {
        detail: { allowed: next },
      }),
    );
    window.dispatchEvent(new CustomEvent("streambert:admin-catalog-changed"));
  }
}

export function _setAdminAccessForTests(value) {
  _adminAccessTestOverride = value === null ? null : Boolean(value);
}

export const ADULT_MOVIE_GENRES = [
  {
    id: "adult_erotic_drama",
    label: "Эротик драма",
    shortLabel: "Эротик драма",
    enLabel: "EROTIC DRAMA",
    emoji: "🎭",
    monogram: "ED",
    subtitle: "Хайр дурлал, сэтгэл зүйн 18+ кино",
    accent: "#fb7185",
    accentBg: "rgba(244, 63, 94, 0.2)",
    keywords: ["эротик", "драма", "erotic", "drama", "romance", "18+", "насанд хүрэгчдийн"],
  },
  {
    id: "adult_korean",
    label: "Солонгос 18+",
    shortLabel: "Солонгос 18+",
    enLabel: "KOREAN 18+",
    emoji: "🇰🇷",
    monogram: "KR",
    subtitle: "Солонгосын насанд хүрэгчдийн кино",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.22)",
    keywords: ["солонгос", "korean", "kr", "к-кино", "18+"],
  },
  {
    id: "adult_japanese",
    label: "Япон 18+",
    shortLabel: "Япон 18+",
    enLabel: "JAPANESE 18+",
    emoji: "🇯🇵",
    monogram: "JP",
    subtitle: "Японы насанд хүрэгчдийн кино & JAV",
    accent: "#e879f9",
    accentBg: "rgba(217, 70, 239, 0.2)",
    keywords: ["япон", "japanese", "jav", "jp", "18+"],
  },
  {
    id: "adult_western",
    label: "Өрнөдийн 18+",
    shortLabel: "Өрнөдийн 18+",
    enLabel: "WESTERN 18+",
    emoji: "🎬",
    monogram: "US",
    subtitle: "Америк, Европын 18+ бүрэн хэмжээний кино",
    accent: "#f97316",
    accentBg: "rgba(249, 115, 22, 0.2)",
    keywords: ["өрнөд", "америк", "европ", "western", "hollywood", "us", "eu", "18+"],
  },
  {
    id: "adult_series",
    label: "18+ Цуврал",
    shortLabel: "18+ Цуврал",
    enLabel: "18+ SERIES",
    emoji: "📺",
    monogram: "TV",
    subtitle: "Олон ангит насанд хүрэгчдийн цуврал",
    accent: "#a78bfa",
    accentBg: "rgba(139, 92, 246, 0.2)",
    keywords: ["цуврал", "series", "tv", "олон ангит", "18+"],
  },
  {
    id: "adult_thriller",
    label: "Триллер / Нууцлаг 18+",
    shortLabel: "Триллер 18+",
    enLabel: "THRILLER 18+",
    emoji: "🔪",
    monogram: "TH",
    subtitle: "Хүчдэлтэй, нууцлаг насанд хүрэгчдийн кино",
    accent: "#ef4444",
    accentBg: "rgba(239, 68, 68, 0.2)",
    keywords: ["триллер", "нууцлаг", "thriller", "mystery", "crime", "18+"],
  },
  {
    id: "adult_uncensored",
    label: "Цензургүй 18+",
    shortLabel: "Цензургүй 18+",
    enLabel: "UNCENSORED 18+",
    emoji: "🔥",
    monogram: "UC",
    subtitle: "Бүрэн хасалтгүй, цензургүй хувилбар",
    accent: "#f59e0b",
    accentBg: "rgba(245, 158, 11, 0.22)",
    keywords: ["цензургүй", "uncensored", "unrated", "хасалтгүй", "18+"],
  },
  {
    id: "adult_short",
    label: "Богино / Клип",
    shortLabel: "Богино / Клип",
    enLabel: "SHORT / CLIP",
    emoji: "🎞️",
    monogram: "SH",
    subtitle: "Богино хэмжээний 18+ видео & клип",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.2)",
    keywords: ["богино", "клип", "short", "clip", "видео", "18+"],
  },
];

export const ADULT_MOVIE_GENRE_IDS = new Set(ADULT_MOVIE_GENRES.map((g) => g.id));
export const ADULT_MOVIE_GENRE_MAP = new Map(ADULT_MOVIE_GENRES.map((g) => [g.id, g]));
export const ADULT_MOVIE_CATEGORY_IDS = new Set([
  ADULT_MOVIE_CATEGORY_ID,
  ...ADULT_MOVIE_GENRE_IDS,
]);

let _currentUserAnimeAccess = false;
let _animeAccessTestOverride = null;

export function canCurrentUserAccessAnime() {
  return _animeAccessTestOverride !== null
    ? _animeAccessTestOverride
    : _currentUserAnimeAccess;
}

export function setCurrentUserAnimeAccess(allowed) {
  const next = Boolean(allowed);
  if (_currentUserAnimeAccess === next) return;
  _currentUserAnimeAccess = next;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:anime-access-changed", {
        detail: { allowed: next },
      }),
    );
    window.dispatchEvent(new CustomEvent("streambert:admin-catalog-changed"));
  }
}

export function _setAnimeAccessForTests(value) {
  _animeAccessTestOverride = value === null ? null : Boolean(value);
}

export const HENTAI_GENRES = HENTAI_CATEGORIES_CATALOG;
export const HENTAI_NAV_GENRES = HENTAI_GENRES.filter((g) => g.featuredInNav);

const LEGACY_HENTAI_GENRE_ALIASES = {
  hentai_romance: "hentai_vanilla",
};

export const HENTAI_GENRE_IDS = new Set(HENTAI_GENRES.map((g) => g.id));
export const HENTAI_GENRE_MAP = new Map(HENTAI_GENRES.map((g) => [g.id, g]));
export const HENTAI_CATEGORY_IDS = new Set([
  "hentai",
  ...HENTAI_GENRE_IDS,
  ...Object.keys(LEGACY_HENTAI_GENRE_ALIASES),
]);

export const LEGACY_NON_HENTAI_CATEGORIES = [
  { id: "kdrama", label: "К-Драма" },
  { id: "cdrama", label: "Хятад драма" },
  { id: "jdrama", label: "Япон драма & Анимэ" },
  { id: "movies", label: "Кино" },
  { id: "series", label: "Цуврал" },
  { id: "top10", label: "Шилдэг 10" },
];

export const HENTAI_ADMIN_CATEGORIES = [
  { id: "featured", label: "Онцлох (Нүүр хуудасны эхэнд)" },
  { id: "hentai", label: "🔞 Хентай (18+)" },
  { id: "adult", label: "🔞 18+ Кино (Насанд хүрэгчдийн)" },
  { id: "kino", label: "🎬 Кино (Зөвхөн Админд)" },
  { id: "anime", label: "🎌 Анимэ (Зөвхөн эрхтэй хүмүүст)" },
  ...KINO_GENRES.map((g) => ({
    id: g.id,
    label: `${g.emoji} ${g.label}`,
  })),
  ...ADULT_MOVIE_GENRES.map((g) => ({
    id: g.id,
    label: `${g.emoji} ${g.label}`,
  })),
  ...HENTAI_GENRES.map((g) => ({
    id: g.id,
    label: `${g.emoji} ${g.label}`,
  })),
];

export const ADMIN_CATEGORIES = [
  { id: "featured", label: "Онцлох (Нүүр хуудасны эхэнд)" },
  { id: "hentai", label: "🔞 Хентай (18+)" },
  { id: "adult", label: "🔞 18+ Кино (Насанд хүрэгчдийн)" },
  { id: "kino", label: "🎬 Кино (Зөвхөн Админд)" },
  { id: "anime", label: "🎌 Анимэ (Зөвхөн эрхтэй хүмүүст)" },
  ...KINO_GENRES.map((g) => ({
    id: g.id,
    label: `${g.emoji} ${g.label}`,
  })),
  ...ADULT_MOVIE_GENRES.map((g) => ({
    id: g.id,
    label: `${g.emoji} ${g.label}`,
  })),
  ...HENTAI_GENRES.map((g) => ({
    id: g.id,
    label: `${g.emoji} ${g.label}`,
  })),
  ...LEGACY_NON_HENTAI_CATEGORIES,
];

function refreshDerivedAdminCategoryLabels() {
  for (const list of [HENTAI_ADMIN_CATEGORIES, ADMIN_CATEGORIES]) {
    for (const entry of list) {
      const g = HENTAI_GENRE_MAP.get(entry.id);
      if (g) {
        entry.label = `${g.emoji} ${g.label}`;
      }
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener(
    "streambert:hentai-categories-changed",
    refreshDerivedAdminCategoryLabels,
  );
}

export function getVisibleAdminCategories() {
  return isHentaiOnlyMode() ? HENTAI_ADMIN_CATEGORIES : ADMIN_CATEGORIES;
}

export function getHentaiGenreById(id) {
  const mapped = LEGACY_HENTAI_GENRE_ALIASES[id] || id;
  return HENTAI_GENRE_MAP.get(mapped) || null;
}

export function getAdultMovieGenreById(id) {
  return ADULT_MOVIE_GENRE_MAP.get(id) || null;
}

export function getItemAdultMovieGenres(item) {
  if (!Array.isArray(item?.categories)) return [];
  const catSet = new Set(item.categories);
  return ADULT_MOVIE_GENRES.filter((g) => catSet.has(g.id));
}

export function hasAdultMovieGenreAssigned(item) {
  return (
    Array.isArray(item?.categories) &&
    item.categories.some((c) => ADULT_MOVIE_GENRE_IDS.has(c))
  );
}

export function isAdultMovieCategoryId(catId) {
  return ADULT_MOVIE_CATEGORY_IDS.has(String(catId || "").trim());
}

export function getKinoGenreById(id) {
  return KINO_GENRE_MAP.get(id) || null;
}

export function getItemKinoGenres(item) {
  if (!Array.isArray(item?.categories)) return [];
  const catSet = new Set(item.categories);
  return KINO_GENRES.filter((g) => catSet.has(g.id));
}

export function isKinoCategoryId(catId) {
  return KINO_CATEGORY_IDS.has(String(catId || "").trim());
}

/**
 * Automatically infer regular movie/series sub-genres (`kino_*`) from a TMDB item's
 * `genre_ids`, `origin_country`, `original_language`, and `media_type`.
 */
export function inferKinoGenresFromTmdbItem(item, mediaType = null) {
  if (!item || typeof item !== "object") return [];
  const mt =
    mediaType || item.media_type || (item.first_air_date ? "tv" : "movie");
  const rawIds = [
    ...(Array.isArray(item.genre_ids) ? item.genre_ids : []),
    ...(Array.isArray(item.genres)
      ? item.genres.map((g) => Number(g?.id)).filter(Number.isFinite)
      : []),
  ];
  const idSet = new Set(rawIds.map(Number));
  const out = new Set();
  for (const genre of KINO_GENRES) {
    if (genre.tmdbGenreIds?.some((gid) => idSet.has(gid))) {
      out.add(genre.id);
    }
  }
  const countries = Array.isArray(item.origin_country)
    ? item.origin_country.map((c) => String(c).toUpperCase())
    : [];
  const lang = String(item.original_language || "").toLowerCase();
  if (
    countries.includes("KR") ||
    countries.includes("JP") ||
    countries.includes("CN") ||
    lang === "ko"
  ) {
    out.add("kino_kdrama");
  }
  if (mt === "tv") {
    out.add("kino_series");
  }
  return Array.from(out).slice(0, 4);
}

export function getItemHentaiGenres(item) {
  if (!Array.isArray(item?.categories)) return [];
  const normalized = new Set(
    item.categories.map((c) => LEGACY_HENTAI_GENRE_ALIASES[c] || c),
  );
  return HENTAI_GENRES.filter((g) => normalized.has(g.id));
}

export function hasHentaiGenreAssigned(item) {
  return (
    Array.isArray(item?.categories) &&
    item.categories.some((c) => {
      const mapped = LEGACY_HENTAI_GENRE_ALIASES[c] || c;
      return HENTAI_GENRE_IDS.has(mapped);
    })
  );
}

export function normalizeSiteCategory(
  catId,
  {
    allowAnime = canCurrentUserAccessAnime(),
    allowAdminMovies = canCurrentUserAccessAdminMovies(),
  } = {},
) {
  const clean = String(catId || "").trim();
  if (clean === ANIME_CATEGORY_ID) {
    return allowAnime ? ANIME_CATEGORY_ID : "all";
  }
  if (KINO_CATEGORY_IDS.has(clean)) {
    return allowAdminMovies ? clean : "all";
  }
  if (ADULT_MOVIE_CATEGORY_IDS.has(clean)) {
    return clean;
  }
  if (isHentaiOnlyMode()) {
    if (!clean || clean === "all" || clean === "hentai") return "all";
    if (clean === "categories" || clean === "catalog") return clean;
    const aliased = LEGACY_HENTAI_GENRE_ALIASES[clean] || clean;
    return HENTAI_GENRE_IDS.has(aliased) ? aliased : "all";
  }
  return clean || "all";
}

export const ADULT_CATEGORY_IDS = new Set([
  "hentai",
  "adult",
  ...ADULT_MOVIE_GENRE_IDS,
  ...HENTAI_GENRE_IDS,
  ...Object.keys(LEGACY_HENTAI_GENRE_ALIASES),
]);
export const CUSTOM_MANUAL_ID_MIN = 900000000;
export const HIDDEN_CATEGORY_MARKER = "__hidden__";

let _catalogIsHiddenColumnSupported = null;

export function _resetCatalogSchemaProbeForTests() {
  _catalogIsHiddenColumnSupported = null;
}

export function stripHiddenCategoryMarker(categories) {
  if (!Array.isArray(categories)) return [];
  return categories.filter((c) => c && c !== HIDDEN_CATEGORY_MARKER);
}

export function isCatalogItemHidden(item) {
  if (!item) return false;
  if (
    item.isHidden === true ||
    item.is_hidden === true ||
    item.isPublished === false
  ) {
    return true;
  }
  return (
    Array.isArray(item.categories) &&
    item.categories.includes(HIDDEN_CATEGORY_MARKER)
  );
}

export function isCatalogItemVisibleOnSite(
  item,
  {
    ignoreSiteMode = false,
    allowAnime = canCurrentUserAccessAnime(),
    allowAdminMovies = canCurrentUserAccessAdminMovies(),
  } = {},
) {
  if (!item || isCatalogItemHidden(item)) return false;
  if (isAnimeCatalogItem(item)) {
    return Boolean(allowAnime);
  }
  if (isExplicitAdminKinoItem(item)) {
    return Boolean(allowAdminMovies);
  }
  if (!ignoreSiteMode && isHentaiOnlyMode()) {
    if (isHentaiCatalogItem(item) || isAdultMovieCatalogItem(item)) return true;
    return Boolean(allowAdminMovies) && isAdminMovieCatalogItem(item);
  }
  return true;
}

export function getPublicAdminCatalog(
  catalog = null,
  {
    ignoreSiteMode = false,
    allowAnime = canCurrentUserAccessAnime(),
    allowAdminMovies = canCurrentUserAccessAdminMovies(),
  } = {},
) {
  const list = Array.isArray(catalog) ? catalog : getAdminCatalog();
  return list.filter((item) =>
    isCatalogItemVisibleOnSite(item, {
      ignoreSiteMode,
      allowAnime,
      allowAdminMovies,
    }),
  );
}

function isMissingIsHiddenColumnError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const text = `${error.message || ""} ${error.details || ""} ${error.hint || ""}`;
  if (code === "PGRST204" && /is_hidden/i.test(text)) return true;
  return /is_hidden/i.test(text) && /(column|schema cache|does not exist)/i.test(text);
}

export function isHentaiCatalogItem(item) {
  return (
    Array.isArray(item?.categories) &&
    item.categories.some((c) => HENTAI_CATEGORY_IDS.has(c))
  );
}

export function isAdultMovieCatalogItem(item) {
  return (
    Array.isArray(item?.categories) &&
    item.categories.some((c) => ADULT_MOVIE_CATEGORY_IDS.has(c))
  );
}

export function isAdultCatalogItem(item) {
  return (
    Array.isArray(item?.categories) &&
    item.categories.some((c) => ADULT_CATEGORY_IDS.has(c))
  );
}

export function isAnimeCatalogItem(item) {
  return (
    Array.isArray(item?.categories) &&
    item.categories.includes(ANIME_CATEGORY_ID) &&
    !isAdultCatalogItem(item)
  );
}

export function isExplicitAdminKinoItem(item) {
  return (
    Array.isArray(item?.categories) &&
    item.categories.some((c) => KINO_CATEGORY_IDS.has(c)) &&
    !isAdultCatalogItem(item) &&
    !isAnimeCatalogItem(item)
  );
}

export function isAdminMovieCatalogItem(item) {
  return (
    Array.isArray(item?.categories) &&
    !isAdultCatalogItem(item) &&
    !isAnimeCatalogItem(item) &&
    item.categories.some(
      (c) => KINO_CATEGORY_IDS.has(c) || LEGACY_REGULAR_KINO_IDS.has(c),
    )
  );
}

export function isCustomManualItemId(id) {
  const n = Number(id);
  return Number.isFinite(n) && n >= CUSTOM_MANUAL_ID_MIN;
}

export function generateCustomManualItemId() {
  const base = CUSTOM_MANUAL_ID_MIN + (Date.now() % 900000000);
  const jitter = Math.floor(Math.random() * 900) + 100;
  return base * 1000 + jitter;
}

function itemToDbRow(
  entry,
  { useIsHiddenColumn = _catalogIsHiddenColumnSupported !== false } = {},
) {
  const mediaType = entry.media_type || (entry.first_air_date ? "tv" : "movie");
  const cleanCategories = stripHiddenCategoryMarker(entry.categories);
  const resolvedCategories =
    cleanCategories.length > 0 ? cleanCategories : ["featured"];
  const hidden = isCatalogItemHidden(entry);
  const dbCategories =
    !useIsHiddenColumn && hidden
      ? [...resolvedCategories, HIDDEN_CATEGORY_MARKER]
      : resolvedCategories;

  const row = {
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
    categories: dbCategories,
    is_hero: hidden ? false : Boolean(entry.isHero),
    custom_title: entry.customTitle || "",
    custom_overview: entry.customOverview || "",
    custom_video_url: entry.customVideoUrl || "",
    added_at: Number(entry.addedAt) || Date.now(),
    updated_at: new Date().toISOString(),
  };

  if (useIsHiddenColumn) {
    row.is_hidden = hidden;
  }

  return row;
}

async function upsertCatalogRowsToSupabase(sb, entries) {
  const list = Array.isArray(entries) ? entries : [entries];
  if (list.length === 0) return { error: null };

  const tryWithColumn = _catalogIsHiddenColumnSupported !== false;
  const rows = list.map((entry) =>
    itemToDbRow(entry, { useIsHiddenColumn: tryWithColumn }),
  );
  const { error } = await sb
    .from("streambert_catalog")
    .upsert(rows, { onConflict: "item_key" });

  if (!error) {
    if (tryWithColumn) _catalogIsHiddenColumnSupported = true;
    return { error: null };
  }

  if (tryWithColumn && isMissingIsHiddenColumnError(error)) {
    _catalogIsHiddenColumnSupported = false;
    const fallbackRows = list.map((entry) =>
      itemToDbRow(entry, { useIsHiddenColumn: false }),
    );
    const retryRes = await sb
      .from("streambert_catalog")
      .upsert(fallbackRows, { onConflict: "item_key" });
    return { error: retryRes.error || null };
  }

  return { error };
}

function dbRowToItem(row) {
  const id = Number(row.tmdb_id);
  let customTitle = row.custom_title || "";
  if (id === 135157 && customTitle === "Сүнсний хувирал") {
    customTitle = "Сүнсний алхими";
  }
  const rawCategories = Array.isArray(row.categories) ? row.categories : [];
  const hasHiddenMarker = rawCategories.includes(HIDDEN_CATEGORY_MARKER);
  const cleanCategories = stripHiddenCategoryMarker(rawCategories);
  const isHidden = Boolean(row.is_hidden) || hasHiddenMarker;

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
    categories: cleanCategories.length > 0 ? cleanCategories : ["featured"],
    isHero: isHidden ? false : Boolean(row.is_hero),
    isHidden,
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
    const rawCats = Array.isArray(item?.categories) ? item.categories : null;
    const hasMarker = rawCats ? rawCats.includes(HIDDEN_CATEGORY_MARKER) : false;
    const isHidden = isCatalogItemHidden(item);
    const needsTitleFix =
      Number(item?.id) === 135157 && item.customTitle === "Сүнсний хувирал";

    if (
      !hasMarker &&
      !needsTitleFix &&
      typeof item?.isHidden === "boolean" &&
      !(isHidden && item?.isHero)
    ) {
      return item;
    }

    const cleanCats = rawCats ? stripHiddenCategoryMarker(rawCats) : undefined;
    return {
      ...item,
      ...(needsTitleFix
        ? {
            customTitle: "Сүнсний алхими",
            title: "Сүнсний алхими",
            name: "Сүнсний алхими",
          }
        : {}),
      ...(hasMarker
        ? {
            categories: cleanCats.length > 0 ? cleanCats : ["featured"],
          }
        : {}),
      isHidden,
      ...(isHidden ? { isHero: false } : {}),
    };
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
    const { error } = await upsertCatalogRowsToSupabase(sb, items);
    if (error) return { ok: false, error: error.message, count: 0 };
    return { ok: true, count: items.length };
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

    if (data.length > 0) {
      _catalogIsHiddenColumnSupported = Object.prototype.hasOwnProperty.call(
        data[0],
        "is_hidden",
      );
    }

    const localList = getAdminCatalog();
    // If Supabase table is empty (or all rows hidden by RLS) and local has items,
    // attempt seeding; non-admins will be rejected by RLS and should reflect the empty remote result.
    if (data.length === 0 && localList.length > 0) {
      const pushed = await pushLocalCatalogToSupabase(localList);
      if (pushed.ok) return localList;
      saveAdminCatalog([]);
      return [];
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
  const rawOptionCategories = stripHiddenCategoryMarker(options.categories);
  const rawExistingCategories = stripHiddenCategoryMarker(existingItem?.categories);
  const categories =
    rawOptionCategories.length > 0
      ? rawOptionCategories
      : rawExistingCategories.length > 0
        ? rawExistingCategories
        : ["featured"];
  const isHidden =
    options.isHidden !== undefined
      ? Boolean(options.isHidden)
      : existingItem
        ? isCatalogItemHidden(existingItem)
        : isCatalogItemHidden(tmdbItem);
  const isHero = isHidden
    ? false
    : options.isHero !== undefined
      ? !!options.isHero
      : !!existingItem?.isHero;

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
    isHidden,
    customTitle,
    customOverview,
    customVideoUrl,
    addedAt: existingItem?.addedAt || Number(tmdbItem.addedAt) || Date.now(),
    _adminAdded: true,
  };

  const resolveHeroSection = (it) =>
    isAnimeCatalogItem(it)
      ? "anime"
      : isAdminMovieCatalogItem(it)
        ? "kino"
        : isAdultMovieCatalogItem(it) && !isHentaiCatalogItem(it)
          ? "adult"
          : "hentai";
  const entrySection = resolveHeroSection(entry);
  let nextList = list.map((item) =>
    isHero && resolveHeroSection(item) === entrySection
      ? { ...item, isHero: false }
      : item,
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

  if (!existingItem) {
    logAdminActivity({
      actionType: "hentai_add",
      targetKey: key,
      tmdbId: Number(tmdbItem.id) || null,
      mediaType: media_type,
      title: entry.customTitle || entry.title || entry.name || key,
      source: "catalog",
      timestamp: entry.addedAt,
    }).catch(() => {});
  }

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
          if (
            options.isHidden === undefined &&
            typeof latestBefore.isHidden === "boolean"
          ) {
            finalEntry.isHidden = latestBefore.isHidden;
            if (finalEntry.isHidden) finalEntry.isHero = false;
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
          if (finalEntry.isHero && !finalEntry.isHidden) {
            const finalIsAnime = isAnimeCatalogItem(finalEntry);
            const sameSectionHeroKeys = getAdminCatalog()
              .filter(
                (item) =>
                  `${item.media_type}_${item.id}` !== key &&
                  isAnimeCatalogItem(item) === finalIsAnime,
              )
              .map((item) => `${item.media_type}_${item.id}`);
            if (sameSectionHeroKeys.length > 0) {
              await sb
                .from("streambert_catalog")
                .update({ is_hero: false })
                .eq("is_hero", true)
                .in("item_key", sameSectionHeroKeys);
            }
          }
          await upsertCatalogRowsToSupabase(sb, [finalEntry]);
        } catch {}
      });
    _supabaseUpsertChains.set(key, nextChain);
  }

  return nextList;
}

export function setAdminItemSiteVisibility(mediaType, id, visibleOnSite) {
  const mt = mediaType === "tv" ? "tv" : "movie";
  const existing = getAdminItem(mt, id);
  if (!existing) return getAdminCatalog();
  const isHidden = !visibleOnSite;
  return addOrUpdateAdminItem(existing, {
    isHidden,
    ...(isHidden ? { isHero: false } : {}),
  });
}

export function setAdminItemsSiteVisibilityBulk(items = [], visibleOnSite = true) {
  const targetKeys = new Set(
    (Array.isArray(items) ? items : [])
      .map((item) => getCatalogItemKey(item))
      .filter(Boolean),
  );
  if (targetKeys.size === 0) return getAdminCatalog();

  const isHidden = !visibleOnSite;
  const list = getAdminCatalog();
  const changed = [];
  const nextList = list.map((item) => {
    const key = getCatalogItemKey(item);
    if (!targetKeys.has(key)) return item;
    if (Boolean(item.isHidden) === isHidden && !(isHidden && item.isHero)) {
      return item;
    }
    const updated = {
      ...item,
      isHidden,
      isHero: isHidden ? false : Boolean(item.isHero),
    };
    changed.push(updated);
    return updated;
  });

  if (changed.length === 0) return list;

  saveAdminCatalog(nextList);

  const sb = getSupabase();
  if (sb) {
    upsertCatalogRowsToSupabase(sb, changed).catch(() => {});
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

export function buildAdminCatalogMap(
  catalog = null,
  {
    includeHidden = false,
    ignoreSiteMode = false,
    allowAnime = canCurrentUserAccessAnime(),
    allowAdminMovies = canCurrentUserAccessAdminMovies(),
  } = {},
) {
  const list = Array.isArray(catalog) ? catalog : getAdminCatalog();
  const map = new Map();
  for (const entry of list) {
    if (
      !includeHidden &&
      !isCatalogItemVisibleOnSite(entry, {
        ignoreSiteMode,
        allowAnime,
        allowAdminMovies,
      })
    ) {
      continue;
    }
    const key = getCatalogItemKey(entry);
    if (key && !map.has(key)) {
      map.set(key, entry);
    }
  }
  return map;
}

export function isItemInAdminCatalog(
  item,
  catalog = null,
  {
    includeHidden = false,
    ignoreSiteMode = false,
    allowAnime = canCurrentUserAccessAnime(),
    allowAdminMovies = canCurrentUserAccessAdminMovies(),
  } = {},
) {
  const key = getCatalogItemKey(item);
  if (!key) return false;
  if (catalog instanceof Map) {
    const entry = catalog.get(key);
    if (!entry) return false;
    return includeHidden
      ? true
      : isCatalogItemVisibleOnSite(entry, {
          ignoreSiteMode,
          allowAnime,
          allowAdminMovies,
        });
  }
  return buildAdminCatalogMap(catalog, {
    includeHidden,
    ignoreSiteMode,
    allowAnime,
    allowAdminMovies,
  }).has(key);
}

/**
 * Keep only items that exist in the site's admin catalog (and are publicly visible
 * unless includeHidden is explicitly true), optionally merging catalog display
 * overrides (custom title/poster/video) onto each kept item.
 */
export function filterItemsToAdminCatalog(
  items = [],
  catalog = null,
  {
    mergeAdminFields = true,
    includeHidden = false,
    ignoreSiteMode = false,
    allowAnime = canCurrentUserAccessAnime(),
    allowAdminMovies = canCurrentUserAccessAdminMovies(),
  } = {},
) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const adminMap =
    catalog instanceof Map
      ? catalog
      : buildAdminCatalogMap(catalog, {
          includeHidden,
          ignoreSiteMode,
          allowAnime,
          allowAdminMovies,
        });
  if (adminMap.size === 0) return [];

  const out = [];
  for (const item of items) {
    const key = getCatalogItemKey(item);
    const adminEntry = key ? adminMap.get(key) : null;
    if (!adminEntry) continue;
    if (
      !includeHidden &&
      !isCatalogItemVisibleOnSite(adminEntry, {
        ignoreSiteMode,
        allowAnime,
        allowAdminMovies,
      })
    ) {
      continue;
    }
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
      isHidden: isCatalogItemHidden(adminEntry),
      _adminAdded: true,
    });
  }
  return out;
}

export function guessDefaultAdminCategories(item, mt = null) {
  const existingCleanCats = stripHiddenCategoryMarker(item?.categories);
  if (existingCleanCats.length > 0) {
    return existingCleanCats;
  }
  const countries =
    item?.origin_country ||
    (Array.isArray(item?.production_countries)
      ? item.production_countries.map((c) => c.iso_3166_1)
      : []);
  const lang = item?.original_language || "";
  const genreIds = Array.isArray(item?.genre_ids)
    ? item.genre_ids
    : Array.isArray(item?.genres)
      ? item.genres.map((g) => (typeof g === "object" ? g?.id : g))
      : [];
  const isJapaneseAnime =
    genreIds.includes(16) && (countries.includes("JP") || lang === "ja");
  if (item?._presetCategory && HENTAI_GENRE_IDS.has(item._presetCategory)) {
    return classifyHentaiCategoriesFromSignals({
      item,
      existingCategories: ["hentai", item._presetCategory],
    }).categories;
  }
  if (item?._presetCategory === ANIME_CATEGORY_ID) {
    return [ANIME_CATEGORY_ID];
  }
  if (item?._presetCategory === KINO_CATEGORY_ID) {
    return Array.from(
      new Set([KINO_CATEGORY_ID, ...inferKinoGenresFromTmdbItem(item, mt)]),
    );
  }
  if (item?._presetCategory === "adult") {
    return ["adult"];
  }
  if (item?._presetCategory === "hentai" || (item?.adult === true && isJapaneseAnime)) {
    return classifyHentaiCategoriesFromSignals({
      item,
      existingCategories: ["hentai"],
    }).categories;
  }
  if (item?.adult === true) {
    return ["adult"];
  }
  const resolvedType = mt || normalizeCatalogMediaType(item);
  const defaults = ["featured"];
  if (countries.includes("KR") || lang === "ko") defaults.push("kdrama");
  else if (countries.includes("CN") || lang === "zh") defaults.push("cdrama");
  else if (countries.includes("JP") || lang === "ja") defaults.push("jdrama");
  else if (resolvedType === "movie") defaults.push("movies");
  else defaults.push("series");
  return defaults;
}

/**
 * Automatically fetches TMDB keywords + AniList official adult tags for a catalog item,
 * classifies it into all matching Hentai categories, and persists the updated categories.
 */
export async function autoTagAndSaveHentaiCatalogItem(
  item,
  { apiKey = "", extraCategories = [], saveToCatalog = true } = {},
) {
  if (!item?.id) {
    return { categories: ["hentai"], detectedGenres: [], addedGenres: [], sources: {} };
  }
  const mt = normalizeCatalogMediaType(item);
  const existing = getAdminItem(mt, item.id);
  const currentCats = stripHiddenCategoryMarker(
    existing?.categories || item.categories || ["hentai"],
  );
  const mergedBase = Array.from(
    new Set(["hentai", ...currentCats, ...(extraCategories || [])]),
  );

  const res = await autoClassifyHentaiMetadata(
    { ...item, ...(existing || {}), media_type: mt },
    { apiKey, existingCategories: mergedBase },
  );

  const prevSet = new Set(currentCats);
  const addedGenres = res.detectedGenres.filter((g) => !prevSet.has(g));

  if (saveToCatalog && existing) {
    const latest = getAdminItem(mt, item.id) || existing;
    const latestCats = stripHiddenCategoryMarker(latest.categories || []);
    const finalCats = Array.from(
      new Set(["hentai", ...latestCats, ...res.categories]),
    );
    const changed =
      finalCats.length !== latestCats.length ||
      finalCats.some((c) => !latestCats.includes(c));
    if (changed) {
      addOrUpdateAdminItem(latest, { categories: finalCats });
    }
    return {
      ...res,
      categories: finalCats,
      addedGenres,
    };
  }

  return {
    ...res,
    addedGenres,
  };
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
  const rawBase = String(filename || "").replace(/\.[^.]+$/, "").trim();
  if (!rawBase) return null;
  // Strip browser duplicate suffixes like " (1)", "-copy", and trailing lang tags like ".mn"
  const base = rawBase
    .replace(/(?:\s*\(\d+\)|\s*[-_ ]?copy|\.(?:mn|en|ko|ja|zh|ru))+$/gi, "")
    .trim() || rawBase;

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

export const RATING_FILTER_OPTIONS = [
  { id: "all", label: "⭐ Бүх үнэлгээ" },
  { id: "9", label: "⭐ 9.0+" },
  { id: "8", label: "⭐ 8.0+" },
  { id: "7", label: "⭐ 7.0+" },
  { id: "6", label: "⭐ 6.0+" },
  { id: "5", label: "⭐ 5.0+" },
];

export function matchesRatingFilter(item, ratingFilter = "all") {
  if (!ratingFilter || ratingFilter === "all") return true;
  const minRating = Number(ratingFilter);
  if (!Number.isFinite(minRating) || minRating <= 0) return true;
  const score = Number(item?.vote_average);
  return Number.isFinite(score) && score >= minRating;
}

export function filterItemsByRating(items = [], ratingFilter = "all") {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (!ratingFilter || ratingFilter === "all") return items;
  return items.filter((item) => matchesRatingFilter(item, ratingFilter));
}

export function formatRatingFilterLabel(ratingFilter = "all") {
  if (!ratingFilter || ratingFilter === "all") return "Бүх үнэлгээ";
  const minRating = Number(ratingFilter);
  if (!Number.isFinite(minRating) || minRating <= 0) return "Бүх үнэлгээ";
  return `★ ${minRating}+ үнэлгээтэй`;
}
