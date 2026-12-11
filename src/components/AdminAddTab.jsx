import { useState, useEffect, useMemo, useRef } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import { storage } from "../utils/storage";
import {
  ADMIN_CATEGORIES,
  HENTAI_ADMIN_CATEGORIES,
  HENTAI_GENRES,
  HENTAI_NAV_GENRES,
  HENTAI_GENRE_IDS,
  ADULT_MOVIE_CATEGORY_ID,
  ADULT_MOVIE_GENRES,
  ADULT_MOVIE_GENRE_IDS,
  KINO_CATEGORY_ID,
  KINO_GENRES,
  KINO_GENRE_IDS,
  inferKinoGenresFromTmdbItem,
  isHentaiOnlyMode,
  addOrUpdateAdminItem,
  buildAdminCatalogMap,
  isCatalogItemHidden,
  setAdminItemSiteVisibility,
  formatRatingFilterLabel,
  formatYearFilterLabel,
  generateCustomManualItemId,
  getCatalogItemKey,
  getHentaiGenreById,
  guessDefaultAdminCategories,
  classifyHentaiCategoriesFromSignals,
  autoTagAndSaveHentaiCatalogItem,
  matchesRatingFilter,
  matchesYearFilter,
  parseTmdbLookupInput,
  RATING_FILTER_OPTIONS,
} from "../utils/adminCatalog";
import {
  enqueueMediaAutoTranslateJob,
  normalizeVideoUrlInput,
} from "../utils/aiSubtitleTranslator";
import R2VideoUploadButton from "./R2VideoUploadButton";

const CURRENT_DISCOVER_YEAR = new Date().getFullYear();
const DISCOVER_YEAR_OPTIONS = Array.from(
  { length: Math.max(1, CURRENT_DISCOVER_YEAR - 1979) },
  (_, idx) => String(CURRENT_DISCOVER_YEAR - idx),
);

const DECADE_DATE_RANGES = {
  "2020s": { gte: "2020-01-01", lte: "2029-12-31" },
  "2010s": { gte: "2010-01-01", lte: "2019-12-31" },
  "2000s": { gte: "2000-01-01", lte: "2009-12-31" },
  older: { lte: "1999-12-31" },
};

export const DISCOVER_SORT_OPTIONS = [
  { id: "popularity.desc", label: "🔥 Эрэлттэй" },
  { id: "newest", label: "🆕 Шинэ гарсан" },
  { id: "top_rated", label: "⭐ Өндөр үнэлгээтэй" },
  { id: "vote_count.desc", label: "💬 Их үнэлэгдсэн" },
];

const CARD_SIZE_PRESETS = [
  { id: "sm", label: "Жижиг", minWidth: 165, posterSize: "w342" },
  { id: "md", label: "Дунд", minWidth: 210, posterSize: "w342" },
  { id: "lg", label: "Том", minWidth: 265, posterSize: "w500" },
];

const EPISODE_FILTER_OPTIONS = [
  { id: "all", label: "Бүгд" },
  { id: "2", label: "2+ анги" },
  { id: "6", label: "6+ анги" },
  { id: "12", label: "12+ анги" },
];

const PAGES_PER_BATCH = 3;

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

/** Builds a TMDB Discover endpoint filtered by year/decade, rating threshold, sort mode, and optional ecchi expansion. */
export function buildDiscoverEndpointWithYear(
  preset,
  yearFilter = "all",
  {
    sortBy = "popularity.desc",
    includeEcchi = false,
    minRating = "all",
  } = {},
) {
  if (!preset) return "/discover/movie?sort_by=popularity.desc";
  const hasYear = Boolean(yearFilter && yearFilter !== "all");
  const hasCustomSort = Boolean(sortBy && sortBy !== "popularity.desc");
  const minRatingNum =
    minRating && minRating !== "all" ? Number(minRating) : NaN;
  const hasMinRating = Number.isFinite(minRatingNum) && minRatingNum > 0;
  const expandHentai = Boolean(
    includeEcchi && preset.defaultCategory === "hentai",
  );

  if (!hasYear && !hasCustomSort && !hasMinRating && !expandHentai) {
    return preset.endpoint;
  }

  const isTv = preset.mediaType === "tv";
  let baseEndpoint = preset.endpoint;
  if (preset.id === "trending_movie") {
    baseEndpoint = "/discover/movie?sort_by=popularity.desc";
  } else if (preset.id === "trending_tv") {
    baseEndpoint = "/discover/tv?sort_by=popularity.desc";
  } else if (preset.id === "top_movie") {
    baseEndpoint = "/discover/movie?sort_by=vote_average.desc&vote_count.gte=200";
  }

  if (expandHentai) {
    baseEndpoint = baseEndpoint.replace(
      "with_keywords=198385",
      isTv
        ? "with_genres=16&with_keywords=198385|195669"
        : "with_genres=16&with_original_language=ja&with_keywords=198385|195669|161919",
    );
  }

  const dateField = isTv ? "first_air_date" : "primary_release_date";

  if (hasCustomSort) {
    let sortValue = "popularity.desc";
    if (sortBy === "newest") sortValue = `${dateField}.desc`;
    else if (sortBy === "top_rated") sortValue = "vote_average.desc";
    else if (sortBy === "vote_count.desc") sortValue = "vote_count.desc";

    if (/sort_by=[^&]+/.test(baseEndpoint)) {
      baseEndpoint = baseEndpoint.replace(/sort_by=[^&]+/, `sort_by=${sortValue}`);
    } else {
      const s = baseEndpoint.includes("?") ? "&" : "?";
      baseEndpoint = `${baseEndpoint}${s}sort_by=${sortValue}`;
    }

    if (sortBy === "top_rated" && !/vote_count\.gte=/.test(baseEndpoint)) {
      baseEndpoint += "&vote_count.gte=15";
    }
    if (sortBy === "newest" && !hasYear) {
      baseEndpoint += `&${dateField}.lte=${getTodayIsoDate()}`;
    }
  }

  if (hasMinRating) {
    const rSep = baseEndpoint.includes("?") ? "&" : "?";
    baseEndpoint = `${baseEndpoint}${rSep}vote_average.gte=${minRatingNum}`;
  }

  if (!hasYear) return baseEndpoint;

  const sep = baseEndpoint.includes("?") ? "&" : "?";
  if (/^\d{4}$/.test(yearFilter)) {
    const param = isTv ? "first_air_date_year" : "primary_release_year";
    return `${baseEndpoint}${sep}${param}=${yearFilter}`;
  }

  const range = DECADE_DATE_RANGES[yearFilter];
  if (!range) return baseEndpoint;
  const parts = [];
  if (range.gte) parts.push(`${dateField}.gte=${range.gte}`);
  if (range.lte) parts.push(`${dateField}.lte=${range.lte}`);
  return parts.length > 0 ? `${baseEndpoint}${sep}${parts.join("&")}` : baseEndpoint;
}

export const DISCOVER_PRESETS = [
  {
    id: "trending_movie",
    label: "🔥 Эрэлттэй кино",
    endpoint: "/trending/movie/week",
    mediaType: "movie",
  },
  {
    id: "kdrama",
    label: "🇰🇷 К-Драма",
    endpoint: "/discover/tv?with_origin_country=KR&sort_by=popularity.desc",
    mediaType: "tv",
  },
  {
    id: "trending_tv",
    label: "📺 Эрэлттэй цуврал",
    endpoint: "/trending/tv/week",
    mediaType: "tv",
  },
  {
    id: "cdrama",
    label: "🇨🇳 Хятад драма",
    endpoint: "/discover/tv?with_origin_country=CN&sort_by=popularity.desc",
    mediaType: "tv",
  },
  {
    id: "jdrama",
    label: "🇯🇵 Япон & Анимэ",
    endpoint: "/discover/tv?with_origin_country=JP&sort_by=popularity.desc",
    mediaType: "tv",
  },
  {
    id: "top_movie",
    label: "⭐ Шилдэг кино",
    endpoint: "/movie/top_rated",
    mediaType: "movie",
  },
  {
    id: "hentai_all",
    label: "🔞 Бүх Хентай",
    endpoint:
      "/discover/tv?include_adult=true&with_keywords=198385&sort_by=popularity.desc",
    mediaType: "mixed",
    defaultCategory: "hentai",
    combinedSources: ["hentai_tv", "hentai_movie"],
  },
  {
    id: "hentai_tv",
    label: "🔞 Хентай цуврал",
    endpoint:
      "/discover/tv?include_adult=true&with_keywords=198385&sort_by=popularity.desc",
    mediaType: "tv",
    defaultCategory: "hentai",
  },
  {
    id: "hentai_movie",
    label: "🔞 Хентай кино",
    endpoint:
      "/discover/movie?include_adult=true&with_keywords=198385&sort_by=popularity.desc",
    mediaType: "movie",
    defaultCategory: "hentai",
  },
  {
    id: "anime_all",
    label: "🎌 Бүх Анимэ",
    endpoint:
      "/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc",
    mediaType: "mixed",
    defaultCategory: "anime",
    combinedSources: ["anime_tv", "anime_movie"],
  },
  {
    id: "anime_tv",
    label: "🎌 Анимэ цуврал",
    endpoint:
      "/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc",
    mediaType: "tv",
    defaultCategory: "anime",
  },
  {
    id: "anime_movie",
    label: "🎌 Анимэ кино",
    endpoint:
      "/discover/movie?with_genres=16&with_original_language=ja&sort_by=popularity.desc",
    mediaType: "movie",
    defaultCategory: "anime",
  },
  {
    id: "adult_movies",
    label: "🔞 18+ Кино",
    endpoint:
      "/discover/movie?include_adult=true&with_keywords=445|389641|155477|256466&sort_by=popularity.desc",
    mediaType: "movie",
    defaultCategory: "adult",
  },
  {
    id: "adult_tv",
    label: "🔞 18+ Цуврал",
    endpoint:
      "/discover/tv?include_adult=true&with_keywords=445|389641|155477|256466&sort_by=popularity.desc",
    mediaType: "tv",
    defaultCategory: "adult",
  },
  {
    id: "kino_movies",
    label: "🎬 Бүх Кино (Админ)",
    endpoint: "/discover/movie?sort_by=popularity.desc",
    mediaType: "movie",
    defaultCategory: "kino",
  },
  {
    id: "kino_tv",
    label: "📺 Бүх Цуврал (Админ)",
    endpoint: "/discover/tv?sort_by=popularity.desc",
    mediaType: "tv",
    defaultCategory: "kino",
  },
  {
    id: "kino_kdrama",
    label: "🇰🇷 К-Драма (Админ)",
    endpoint: "/discover/tv?with_origin_country=KR&sort_by=popularity.desc",
    mediaType: "tv",
    defaultCategory: "kino",
  },
];

function sortCombinedBatch(items, sortBy) {
  return [...items].sort((a, b) => {
    if (sortBy === "newest") {
      const da = String(a.release_date || a.first_air_date || "");
      const db = String(b.release_date || b.first_air_date || "");
      return db.localeCompare(da);
    }
    if (sortBy === "top_rated") {
      return (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0);
    }
    if (sortBy === "vote_count.desc") {
      return (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0);
    }
    return (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
  });
}

function mergeUniqueByCatalogKey(prevItems, nextItems) {
  const seen = new Set();
  const out = [];
  for (const item of [...prevItems, ...nextItems]) {
    const key = getCatalogItemKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export default function AdminAddTab({
  apiKey,
  catalog = [],
  initialPreset = null,
  onOpenModal,
  onToast,
}) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchPage, setSearchPage] = useState(1);
  const [searchTotalPages, setSearchTotalPages] = useState(1);
  const [searchTotalResults, setSearchTotalResults] = useState(0);

  const hentaiOnly = isHentaiOnlyMode();
  const [showLegacyPresets, setShowLegacyPresets] = useState(false);
  const [quickHentaiGenres, setQuickHentaiGenres] = useState([]);
  const [quickAdultGenres, setQuickAdultGenres] = useState([]);
  const [quickKinoGenres, setQuickKinoGenres] = useState([]);
  const [showAllQuickGenres, setShowAllQuickGenres] = useState(false);
  const [quickGenreQuery, setQuickGenreQuery] = useState("");

  const [discoverPreset, setDiscoverPreset] = useState(() =>
    initialPreset && DISCOVER_PRESETS.some((p) => p.id === initialPreset)
      ? initialPreset
      : hentaiOnly
        ? "hentai_all"
        : "trending_movie",
  );
  const [discoverYear, setDiscoverYear] = useState("all");
  const [discoverMinRating, setDiscoverMinRating] = useState("all");
  const [mediaTypeFilter, setMediaTypeFilter] = useState("all");
  const [minEpisodeFilter, setMinEpisodeFilter] = useState("all");
  const [cardSize, setCardSize] = useState(() => {
    const saved = storage.get("adminAddCardSize");
    return CARD_SIZE_PRESETS.some((p) => p.id === saved) ? saved : "md";
  });
  const cardSizeObj = useMemo(
    () =>
      CARD_SIZE_PRESETS.find((p) => p.id === cardSize) || CARD_SIZE_PRESETS[1],
    [cardSize],
  );
  const handleChangeCardSize = (nextSize) => {
    setCardSize(nextSize);
    storage.set("adminAddCardSize", nextSize);
  };
  const [previewItem, setPreviewItem] = useState(null);
  const [previewDetails, setPreviewDetails] = useState(null);
  const [loadingPreviewDetails, setLoadingPreviewDetails] = useState(false);
  const [discoverSort, setDiscoverSort] = useState("popularity.desc");
  const [includeEcchi, setIncludeEcchi] = useState(false);
  const [onlyWithPoster, setOnlyWithPoster] = useState(false);
  const [discoverItems, setDiscoverItems] = useState([]);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [loadingMoreDiscover, setLoadingMoreDiscover] = useState(false);
  const [discoverMeta, setDiscoverMeta] = useState({
    totalResults: 0,
    nextPage: 1,
    totalPages: 1,
    nextTvPage: 1,
    totalTvPages: 1,
    nextMoviePage: 1,
    totalMoviePages: 1,
  });
  const discoverReqIdRef = useRef(0);

  const [hideAdded, setHideAdded] = useState(false);
  const [includeAdultSearch, setIncludeAdultSearch] = useState(
    () => storage.get("adminIncludeAdultSearch") ?? hentaiOnly,
  );

  const activePresetObj = useMemo(
    () =>
      DISCOVER_PRESETS.find((p) => p.id === discoverPreset) ||
      DISCOVER_PRESETS[0],
    [discoverPreset],
  );
  const isHentaiPreset = activePresetObj?.defaultCategory === "hentai";
  const isAnimePreset = activePresetObj?.defaultCategory === "anime";
  const isAdultPreset = activePresetObj?.defaultCategory === "adult";
  const isKinoPreset = activePresetObj?.defaultCategory === "kino";
  const isAny18Preset = isHentaiPreset || isAdultPreset;

  const [showManualVideoForm, setShowManualVideoForm] = useState(false);
  const [manualTitle, setManualTitle] = useState("");
  const [manualVideoUrl, setManualVideoUrl] = useState("");
  const [manualPosterUrl, setManualPosterUrl] = useState("");
  const [manualOverview, setManualOverview] = useState("");
  const [manualYear, setManualYear] = useState(String(CURRENT_DISCOVER_YEAR));
  const [manualRating, setManualRating] = useState("8.0");
  const [manualCategories, setManualCategories] = useState(() =>
    hentaiOnly ? ["hentai"] : ["adult"],
  );
  const [manualCatQuery, setManualCatQuery] = useState("");
  const [showAllManualCats, setShowAllManualCats] = useState(false);
  const [publishImmediatelyOnAdd, setPublishImmediatelyOnAdd] = useState(
    () => storage.get("adminPublishImmediatelyOnAdd") ?? true,
  );
  const [manualShowOnSite, setManualShowOnSite] = useState(
    () => storage.get("adminPublishImmediatelyOnAdd") ?? true,
  );

  const openManualFormForCategory = (catId) => {
    setManualCategories([
      catId || (hentaiOnly || isHentaiPreset ? "hentai" : "adult"),
    ]);
    setManualShowOnSite(publishImmediatelyOnAdd);
    setShowManualVideoForm(true);
  };

  const handleManualPosterUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setManualPosterUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleAddManualVideo = (e) => {
    e?.preventDefault?.();
    const cleanTitle = manualTitle.trim();
    const cleanUrl = normalizeVideoUrlInput(manualVideoUrl);
    if (!cleanTitle) {
      onToast?.("⚠️ Видеоны нэрийг оруулна уу.");
      return;
    }
    if (!cleanUrl) {
      onToast?.("⚠️ Видео линк (.mp4 / .m3u8 / embed / <iframe>) оруулна уу.");
      return;
    }
    const cleanYear = /^\d{4}$/.test(manualYear.trim())
      ? `${manualYear.trim()}-01-01`
      : `${CURRENT_DISCOVER_YEAR}-01-01`;
    const parsedScore = Number(manualRating);
    const voteAvg =
      Number.isFinite(parsedScore) && parsedScore >= 0 && parsedScore <= 10
        ? parsedScore
        : 0;
    const baseCats =
      manualCategories.length > 0
        ? manualCategories
        : hentaiOnly
          ? ["hentai"]
          : ["adult"];
    const customId = generateCustomManualItemId();
    const posterVal = manualPosterUrl.trim() || null;
    const isManualAnime =
      baseCats.includes("anime") &&
      !baseCats.includes("hentai") &&
      !baseCats.includes("adult") &&
      !baseCats.includes("kino") &&
      !baseCats.some((c) => ADULT_MOVIE_GENRE_IDS.has(c)) &&
      !baseCats.some((c) => KINO_GENRE_IDS.has(c)) &&
      !baseCats.some((c) => HENTAI_GENRE_IDS.has(c));
    const isManualKino =
      !isManualAnime &&
      (baseCats.includes("kino") ||
        baseCats.some((c) => KINO_GENRE_IDS.has(c))) &&
      !baseCats.includes("hentai") &&
      !baseCats.includes("adult") &&
      !baseCats.some((c) => ADULT_MOVIE_GENRE_IDS.has(c)) &&
      !baseCats.some((c) => HENTAI_GENRE_IDS.has(c));
    const isManualAdultMovie =
      !isManualAnime &&
      !isManualKino &&
      (baseCats.includes("adult") ||
        baseCats.some((c) => ADULT_MOVIE_GENRE_IDS.has(c))) &&
      !baseCats.includes("hentai") &&
      !baseCats.some((c) => HENTAI_GENRE_IDS.has(c));
    const isManualHentai =
      !isManualAnime &&
      !isManualKino &&
      !isManualAdultMovie &&
      (hentaiOnly ||
        baseCats.includes("hentai") ||
        baseCats.some((c) => HENTAI_GENRE_IDS.has(c)));

    const manualItemPayload = {
      id: customId,
      media_type: "movie",
      title: cleanTitle,
      name: cleanTitle,
      originalTitle: cleanTitle,
      overview: manualOverview.trim(),
      customVideoUrl: cleanUrl,
      poster_path: posterVal,
      backdrop_path: posterVal,
      vote_average: voteAvg,
      release_date: cleanYear,
      first_air_date: cleanYear,
      adult:
        !isManualAnime &&
        !isManualKino &&
        (baseCats.includes("adult") ||
          baseCats.some((c) => ADULT_MOVIE_GENRE_IDS.has(c)) ||
          baseCats.includes("hentai") ||
          baseCats.some((c) => HENTAI_GENRE_IDS.has(c))),
    };

    const finalCats = isManualAnime
      ? Array.from(
          new Set([
            ...(baseCats.includes("featured") ? ["featured"] : []),
            "anime",
          ]),
        )
      : isManualKino
        ? Array.from(
            new Set([
              ...(baseCats.includes("featured") ? ["featured"] : []),
              KINO_CATEGORY_ID,
              ...baseCats.filter((c) => KINO_GENRE_IDS.has(c)),
            ]),
          )
        : isManualAdultMovie
          ? Array.from(
              new Set([
                ...(baseCats.includes("featured") ? ["featured"] : []),
                ADULT_MOVIE_CATEGORY_ID,
                ...baseCats.filter((c) => ADULT_MOVIE_GENRE_IDS.has(c)),
              ]),
            )
          : isManualHentai
            ? classifyHentaiCategoriesFromSignals({
                item: manualItemPayload,
                existingCategories: baseCats,
              }).categories
            : baseCats;

    addOrUpdateAdminItem(manualItemPayload, {
      categories: finalCats,
      customTitle: cleanTitle,
      customOverview: manualOverview.trim(),
      customVideoUrl: cleanUrl,
      posterPath: posterVal || "",
      backdropPath: posterVal || "",
      isHero: false,
      isHidden: !manualShowOnSite,
    });

    if (isManualHentai) {
      void autoTagAndSaveHentaiCatalogItem(manualItemPayload, {
        apiKey,
        extraCategories: finalCats,
        saveToCatalog: true,
      })
        .then((res) => {
          if (res?.detectedGenres?.length > 0) {
            const labels = res.detectedGenres
              .slice(0, 4)
              .map(
                (id) =>
                  getHentaiGenreById(id)?.shortLabel ||
                  getHentaiGenreById(id)?.label ||
                  id,
              )
              .join(", ");
            const extra =
              res.detectedGenres.length > 4
                ? ` +${res.detectedGenres.length - 4}`
                : "";
            onToast?.(
              `🏷️ «${cleanTitle}» автоматаар ангилагдлаа: ${labels}${extra}`,
            );
          }
        })
        .catch(() => {});
    }

    setManualTitle("");
    setManualVideoUrl("");
    setManualPosterUrl("");
    setManualOverview("");
    onToast?.(
      manualShowOnSite
        ? isManualAnime
          ? `🎌 «${cleanTitle}» нууц Анимэ хэсэгт нэмэгдлээ (зөвхөн эрхтэй хэрэглэгчдэд харагдана)!`
          : isManualKino
            ? `🎬🔒 «${cleanTitle}» зөвхөн Админд харагдах Кино хэсэгт нэмэгдлээ!`
            : `✓ «${cleanTitle}» сайтад шууд харагдахаар нэмэгдлээ${isManualHentai ? " — авто ангилалт хийж байна..." : "!"}`
        : `🙈 «${cleanTitle}» нуусан (ноорог) төлөвтэй нэмэгдлээ — бэлэн болохоор сайтад гаргаарай!`,
    );
  };

  useEffect(() => {
    if (initialPreset && DISCOVER_PRESETS.some((p) => p.id === initialPreset)) {
      setDiscoverPreset(initialPreset);
      setQuery("");
    }
  }, [initialPreset]);
  const [autoTranslateOnAdd, setAutoTranslateOnAdd] = useState(
    () => storage.get("adminAutoTranslateMeta") ?? true,
  );
  const [autoTranslateSubsOnAdd, setAutoTranslateSubsOnAdd] = useState(
    () => storage.get("adminAutoTranslateSubs") ?? true,
  );
  const [autoLocalizePosterOnAdd, setAutoLocalizePosterOnAdd] = useState(
    () => storage.get("adminAutoLocalizePoster") ?? false,
  );
  const [quickAddingKey, setQuickAddingKey] = useState(null);

  const [selectedMap, setSelectedMap] = useState(() => new Map());
  const [bulkAdding, setBulkAdding] = useState(false);
  const [bulkProgress, setBulkProgress] = useState(null);
  const bulkAbortRef = useRef(null);

  const catalogMap = useMemo(
    () => buildAdminCatalogMap(catalog, { includeHidden: true }),
    [catalog],
  );

  const effectiveIncludeAdultSearch =
    !isAnimePreset && !isKinoPreset && (includeAdultSearch || isAny18Preset);

  // Search TMDB by title, TMDB URL, or TMDB ID
  useEffect(() => {
    const q = query.trim();
    if (!q || !apiKey) {
      setSearchResults([]);
      setSearchPage(1);
      setSearchTotalPages(1);
      setSearchTotalResults(0);
      setSearching(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const directLookup = parseTmdbLookupInput(q);
        if (directLookup) {
          const typesToCheck = directLookup.type
            ? [directLookup.type]
            : ["movie", "tv"];
          const settled = await Promise.allSettled(
            typesToCheck.map(async (mt) => {
              const data = await tmdbFetch(`/${mt}/${directLookup.id}`, apiKey);
              return data?.id
                ? {
                    ...data,
                    media_type: mt,
                    ...(isAnimePreset
                      ? { _presetCategory: "anime" }
                      : isKinoPreset
                        ? { _presetCategory: "kino" }
                        : isHentaiPreset
                          ? { _presetCategory: "hentai" }
                          : isAdultPreset
                            ? { _presetCategory: "adult" }
                            : {}),
                  }
                : null;
            }),
          );
          if (!cancelled) {
            const valid = settled
              .map((r) => (r.status === "fulfilled" ? r.value : null))
              .filter(Boolean);
            setSearchResults(valid);
            setSearchPage(1);
            setSearchTotalPages(1);
            setSearchTotalResults(valid.length);
          }
          return;
        }

        const adultParam = effectiveIncludeAdultSearch ? "&include_adult=true" : "";
        const data = await tmdbFetch(
          `/search/multi?query=${encodeURIComponent(q)}&page=1${adultParam}`,
          apiKey,
        );
        if (!cancelled) {
          const valid = (data.results || [])
            .filter((r) => r.media_type === "movie" || r.media_type === "tv")
            .map((r) => ({
              ...r,
              ...(isAnimePreset
                ? { _presetCategory: "anime" }
                : isKinoPreset
                  ? { _presetCategory: "kino" }
                  : isHentaiPreset
                    ? { _presetCategory: "hentai" }
                    : isAdultPreset
                      ? { _presetCategory: "adult" }
                      : {}),
            }));
          setSearchResults(valid);
          setSearchPage(1);
          setSearchTotalPages(Math.max(1, Number(data.total_pages) || 1));
          setSearchTotalResults(Number(data.total_results) || valid.length);
        }
      } catch {
        if (!cancelled) {
          setSearchResults([]);
          setSearchPage(1);
          setSearchTotalPages(1);
          setSearchTotalResults(0);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, apiKey, effectiveIncludeAdultSearch, isHentaiPreset, isAnimePreset, isAdultPreset, isKinoPreset]);

  const handleLoadMoreSearch = async () => {
    const q = query.trim();
    if (!q || !apiKey || loadingMoreSearch || searchPage >= searchTotalPages) {
      return;
    }
    const nextPg = searchPage + 1;
    setLoadingMoreSearch(true);
    try {
      const adultParam = effectiveIncludeAdultSearch ? "&include_adult=true" : "";
      const data = await tmdbFetch(
        `/search/multi?query=${encodeURIComponent(q)}&page=${nextPg}${adultParam}`,
        apiKey,
      );
      const valid = (data.results || [])
        .filter((r) => r.media_type === "movie" || r.media_type === "tv")
        .map((r) => ({
          ...r,
          ...(isAnimePreset
            ? { _presetCategory: "anime" }
            : isKinoPreset
              ? { _presetCategory: "kino" }
              : isHentaiPreset
                ? { _presetCategory: "hentai" }
                : isAdultPreset
                  ? { _presetCategory: "adult" }
                  : {}),
        }));
      setSearchResults((prev) => mergeUniqueByCatalogKey(prev, valid));
      setSearchPage(nextPg);
      setSearchTotalPages(Math.max(nextPg, Number(data.total_pages) || nextPg));
    } catch {
      // ignore transient errors
    } finally {
      setLoadingMoreSearch(false);
    }
  };

  const fetchDiscoverBatch = async (
    preset,
    {
      reset = false,
      batchMultiplier = 1,
      currentMeta = null,
    } = {},
  ) => {
    if (!apiKey || !preset) return;
    const reqId = ++discoverReqIdRef.current;
    if (reset) {
      setLoadingDiscover(true);
    } else {
      setLoadingMoreDiscover(true);
    }

    try {
      const sortOpts = {
        sortBy: discoverSort,
        includeEcchi,
        minRating: discoverMinRating,
      };

      if (preset.combinedSources) {
        const [tvSourceId, movieSourceId] = preset.combinedSources;
        const tvPreset = DISCOVER_PRESETS.find((p) => p.id === tvSourceId);
        const moviePreset = DISCOVER_PRESETS.find((p) => p.id === movieSourceId);
        const presetCat = preset.defaultCategory || "hentai";
        const tvEndpoint = buildDiscoverEndpointWithYear(
          tvPreset,
          discoverYear,
          sortOpts,
        );
        const movieEndpoint = buildDiscoverEndpointWithYear(
          moviePreset,
          discoverYear,
          sortOpts,
        );
        const tvSep = tvEndpoint.includes("?") ? "&" : "?";
        const movieSep = movieEndpoint.includes("?") ? "&" : "?";

        const startTv = reset ? 1 : currentMeta?.nextTvPage || 1;
        const maxTv = reset ? 999 : currentMeta?.totalTvPages || 1;
        const startMovie = reset ? 1 : currentMeta?.nextMoviePage || 1;
        const maxMovie = reset ? 999 : currentMeta?.totalMoviePages || 1;

        const tvPagesToFetch = [];
        for (let i = 0; i < 2 * batchMultiplier; i++) {
          const p = startTv + i;
          if (p <= maxTv && p <= 500) tvPagesToFetch.push(p);
        }
        const moviePagesToFetch = [];
        for (let i = 0; i < 1 * batchMultiplier; i++) {
          const p = startMovie + i;
          if (p <= maxMovie && p <= 500) moviePagesToFetch.push(p);
        }

        const [tvResponses, movieResponses] = await Promise.all([
          Promise.all(
            tvPagesToFetch.map((p) =>
              tmdbFetch(`${tvEndpoint}${tvSep}page=${p}`, apiKey).catch(
                () => null,
              ),
            ),
          ),
          Promise.all(
            moviePagesToFetch.map((p) =>
              tmdbFetch(`${movieEndpoint}${movieSep}page=${p}`, apiKey).catch(
                () => null,
              ),
            ),
          ),
        ]);

        if (discoverReqIdRef.current !== reqId) return;

        const validTv = tvResponses.filter(Boolean);
        const validMovie = movieResponses.filter(Boolean);
        const tvTotal =
          validTv[0]?.total_results ??
          (reset ? 0 : currentMeta?.tvTotalResults || 0);
        const tvTotalPages = Math.min(
          500,
          validTv[0]?.total_pages ??
            (reset ? 1 : currentMeta?.totalTvPages || 1),
        );
        const movieTotal =
          validMovie[0]?.total_results ??
          (reset ? 0 : currentMeta?.movieTotalResults || 0);
        const movieTotalPages = Math.min(
          500,
          validMovie[0]?.total_pages ??
            (reset ? 1 : currentMeta?.totalMoviePages || 1),
        );

        const batchRaw = [
          ...validTv.flatMap((d) =>
            (d.results || []).map((i) => ({
              ...i,
              media_type: "tv",
              _presetCategory: presetCat,
            })),
          ),
          ...validMovie.flatMap((d) =>
            (d.results || []).map((i) => ({
              ...i,
              media_type: "movie",
              _presetCategory: presetCat,
            })),
          ),
        ];
        const batchSorted = sortCombinedBatch(batchRaw, discoverSort);

        setDiscoverItems((prev) =>
          reset
            ? mergeUniqueByCatalogKey([], batchSorted)
            : mergeUniqueByCatalogKey(prev, batchSorted),
        );
        setDiscoverMeta({
          totalResults: tvTotal + movieTotal,
          tvTotalResults: tvTotal,
          movieTotalResults: movieTotal,
          nextPage: 1,
          totalPages: 1,
          nextTvPage:
            tvPagesToFetch.length > 0
              ? tvPagesToFetch[tvPagesToFetch.length - 1] + 1
              : startTv,
          totalTvPages: tvTotalPages,
          nextMoviePage:
            moviePagesToFetch.length > 0
              ? moviePagesToFetch[moviePagesToFetch.length - 1] + 1
              : startMovie,
          totalMoviePages: movieTotalPages,
        });
        return;
      }

      const endpoint = buildDiscoverEndpointWithYear(
        preset,
        discoverYear,
        sortOpts,
      );
      const sep = endpoint.includes("?") ? "&" : "?";
      const startPage = reset ? 1 : currentMeta?.nextPage || 1;
      const maxPage = reset ? 999 : currentMeta?.totalPages || 1;
      const pagesCount = PAGES_PER_BATCH * batchMultiplier;
      const pagesToFetch = [];
      for (let i = 0; i < pagesCount; i++) {
        const p = startPage + i;
        if (p <= maxPage && p <= 500) pagesToFetch.push(p);
      }

      if (pagesToFetch.length === 0) return;

      const responses = await Promise.all(
        pagesToFetch.map((p) =>
          tmdbFetch(`${endpoint}${sep}page=${p}`, apiKey).catch(() => null),
        ),
      );
      if (discoverReqIdRef.current !== reqId) return;

      const valid = responses.filter(Boolean);
      const firstValid = valid[0];
      const totalPages = Math.min(
        500,
        Number(firstValid?.total_pages) ||
          (reset ? 1 : currentMeta?.totalPages || 1),
      );
      const totalResults =
        Number(firstValid?.total_results) ||
        (reset ? 0 : currentMeta?.totalResults || 0);

      const batchItems = valid.flatMap((data) =>
        (data.results || []).map((i) => ({
          ...i,
          media_type: i.media_type || preset.mediaType,
          ...(preset.defaultCategory
            ? { _presetCategory: preset.defaultCategory }
            : {}),
        })),
      );

      setDiscoverItems((prev) =>
        reset
          ? mergeUniqueByCatalogKey([], batchItems)
          : mergeUniqueByCatalogKey(prev, batchItems),
      );
      setDiscoverMeta({
        totalResults,
        nextPage: pagesToFetch[pagesToFetch.length - 1] + 1,
        totalPages,
        nextTvPage: 1,
        totalTvPages: 1,
        nextMoviePage: 1,
        totalMoviePages: 1,
      });
    } catch {
      if (discoverReqIdRef.current === reqId && reset) {
        setDiscoverItems([]);
      }
    } finally {
      if (discoverReqIdRef.current === reqId) {
        setLoadingDiscover(false);
        setLoadingMoreDiscover(false);
      }
    }
  };

  // Load initial multi-page batch whenever discover preset, year, rating, sort, or ecchi toggle changes
  useEffect(() => {
    if (query.trim() || !apiKey) return;
    fetchDiscoverBatch(activePresetObj, { reset: true, batchMultiplier: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    query,
    apiKey,
    activePresetObj,
    discoverYear,
    discoverMinRating,
    discoverSort,
    includeEcchi,
  ]);

  const hasMoreDiscover = activePresetObj?.combinedSources
    ? discoverMeta.nextTvPage <= discoverMeta.totalTvPages ||
      discoverMeta.nextMoviePage <= discoverMeta.totalMoviePages
    : discoverMeta.nextPage <= discoverMeta.totalPages;

  const directLookupActive = useMemo(
    () => Boolean(parseTmdbLookupInput(query.trim())),
    [query],
  );
  const rawDisplayList = query.trim() ? searchResults : discoverItems;

  const { hasMovieInRaw, hasTvInRaw } = useMemo(() => {
    let hasMovie = false;
    let hasTv = false;
    for (const item of rawDisplayList) {
      if (item.media_type === "tv") hasTv = true;
      else hasMovie = true;
      if (hasMovie && hasTv) break;
    }
    return { hasMovieInRaw: hasMovie, hasTvInRaw: hasTv };
  }, [rawDisplayList]);

  useEffect(() => {
    setMediaTypeFilter("all");
    setMinEpisodeFilter("all");
  }, [discoverPreset]);

  const baseDisplayList = useMemo(() => {
    return rawDisplayList.filter((item) => {
      if (hideAdded && catalogMap.has(getCatalogItemKey(item))) return false;
      if (onlyWithPoster && !item.poster_path) return false;
      if (!directLookupActive) {
        if (mediaTypeFilter !== "all") {
          const mt = item.media_type === "tv" ? "tv" : "movie";
          if (mt !== mediaTypeFilter) return false;
        }
        if (
          discoverYear !== "all" &&
          !matchesYearFilter(item, discoverYear)
        ) {
          return false;
        }
        if (
          discoverMinRating !== "all" &&
          !matchesRatingFilter(item, discoverMinRating)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    rawDisplayList,
    hideAdded,
    onlyWithPoster,
    catalogMap,
    mediaTypeFilter,
    discoverYear,
    discoverMinRating,
    directLookupActive,
  ]);

  // Episode counts for TV cards (TMDB list endpoints omit number_of_episodes,
  // so fetch /tv/{id} with a small cancellable pool to avoid starving user actions).
  const [episodeCounts, setEpisodeCounts] = useState({});
  const episodeCountCacheRef = useRef(new Map());
  const episodeCountInFlightRef = useRef(new Set());
  const episodeCountPendingRef = useRef({});
  const episodeCountFlushRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (episodeCountFlushRef.current) {
        clearTimeout(episodeCountFlushRef.current);
        episodeCountFlushRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!apiKey) return;
    let cancelled = false;
    const pending = episodeCountPendingRef.current;

    const scheduleFlush = (delay) => {
      if (!isMountedRef.current || episodeCountFlushRef.current) return;
      episodeCountFlushRef.current = setTimeout(() => {
        episodeCountFlushRef.current = null;
        if (!isMountedRef.current) return;
        const batch = { ...pending };
        Object.keys(batch).forEach((k) => delete pending[k]);
        if (Object.keys(batch).length) {
          setEpisodeCounts((prev) => ({ ...prev, ...batch }));
        }
      }, delay);
    };

    const extractEpisodeInfo = (data) => {
      const mainEpisodes = Number(data?.number_of_episodes) || 0;
      const fallbackEpisodes =
        mainEpisodes > 0
          ? mainEpisodes
          : Array.isArray(data?.seasons)
            ? data.seasons.reduce(
                (sum, s) => sum + (Number(s?.episode_count) || 0),
                0,
              )
            : 0;
      return {
        episodes: fallbackEpisodes,
        seasons: Number(data?.number_of_seasons) || 0,
      };
    };

    const queue = [];
    let hasImmediate = false;
    for (const item of baseDisplayList) {
      if (item.media_type !== "tv" || !/^\d+$/.test(String(item.id))) continue;
      const k = `tv-${item.id}`;
      if (episodeCountCacheRef.current.has(k)) continue;
      if (Number.isFinite(item.number_of_episodes)) {
        const info = extractEpisodeInfo(item);
        episodeCountCacheRef.current.set(k, info);
        pending[k] = info;
        hasImmediate = true;
        continue;
      }
      if (episodeCountInFlightRef.current.has(k)) continue;
      queue.push({ id: item.id, key: k });
    }

    if (hasImmediate) scheduleFlush(0);
    if (queue.length === 0) return;

    let cursor = 0;
    const WORKER_COUNT = 2; // Keep 2 of tmdbFetch's 4 slots free for search/presets/adds
    const runWorker = async () => {
      while (!cancelled && cursor < queue.length) {
        const next = queue[cursor++];
        if (
          episodeCountCacheRef.current.has(next.key) ||
          episodeCountInFlightRef.current.has(next.key)
        ) {
          continue;
        }
        episodeCountInFlightRef.current.add(next.key);
        try {
          const data = await tmdbFetch(`/tv/${next.id}`, apiKey);
          const info = extractEpisodeInfo(data);
          episodeCountCacheRef.current.set(next.key, info);
          pending[next.key] = info;
          scheduleFlush(120);
        } catch {
          // Leave uncached so a later list update can retry
        } finally {
          episodeCountInFlightRef.current.delete(next.key);
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(WORKER_COUNT, queue.length) },
      () => runWorker(),
    );
    void Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [baseDisplayList, apiKey]);

  const pendingEpisodeCount = useMemo(() => {
    if (!apiKey) return 0;
    let count = 0;
    for (const item of baseDisplayList) {
      if (item.media_type === "tv" && /^\d+$/.test(String(item.id))) {
        if (!episodeCounts[`tv-${item.id}`]) count++;
      }
    }
    return count;
  }, [baseDisplayList, episodeCounts, apiKey]);

  const displayList = useMemo(() => {
    if (minEpisodeFilter === "all" || directLookupActive) {
      return baseDisplayList;
    }
    const minEp = Number(minEpisodeFilter) || 0;
    return baseDisplayList.filter((item) => {
      if (item.media_type !== "tv") return false;
      const info = episodeCounts[`tv-${item.id}`];
      return Boolean(info && info.episodes >= minEp);
    });
  }, [baseDisplayList, minEpisodeFilter, episodeCounts, directLookupActive]);

  // Fetch full TMDB details lazily when Quick Preview modal is opened
  useEffect(() => {
    if (!previewItem || !apiKey || !/^\d+$/.test(String(previewItem.id))) {
      setPreviewDetails(null);
      setLoadingPreviewDetails(false);
      return;
    }
    const mt = previewItem.media_type === "tv" ? "tv" : "movie";
    let cancelled = false;
    setLoadingPreviewDetails(true);
    setPreviewDetails(null);
    tmdbFetch(`/${mt}/${previewItem.id}`, apiKey)
      .then((data) => {
        if (!cancelled) setPreviewDetails(data || null);
      })
      .catch(() => {
        if (!cancelled) setPreviewDetails(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingPreviewDetails(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewItem, apiKey]);

  // Keyboard navigation (Escape / Left / Right) inside Quick Preview modal
  useEffect(() => {
    if (!previewItem) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPreviewItem(null);
        return;
      }
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const curKey = getCatalogItemKey(previewItem);
        const idx = displayList.findIndex(
          (it) =>
            getCatalogItemKey({
              ...it,
              media_type: it.media_type === "tv" ? "tv" : "movie",
            }) === curKey,
        );
        if (idx === -1) return;
        const nextIdx = e.key === "ArrowRight" ? idx + 1 : idx - 1;
        if (nextIdx >= 0 && nextIdx < displayList.length) {
          e.preventDefault();
          const target = displayList[nextIdx];
          setPreviewItem({
            ...target,
            media_type: target.media_type === "tv" ? "tv" : "movie",
          });
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [previewItem, displayList]);

  const addSingleItemNow = (
    item,
    {
      translateMeta = true,
      translateSubs = false,
      localizePoster = false,
      showOnSite = publishImmediatelyOnAdd,
      deferAutoTag = false,
    } = {},
  ) => {
    const mt = item.media_type === "tv" ? "tv" : "movie";
    let categories = guessDefaultAdminCategories(item, mt);
    const isAnimeTarget =
      item?._presetCategory === "anime" ||
      (categories.includes("anime") &&
        !categories.includes("hentai") &&
        !categories.includes("adult") &&
        !categories.includes("kino") &&
        !categories.some((c) => ADULT_MOVIE_GENRE_IDS.has(c)) &&
        !categories.some((c) => KINO_GENRE_IDS.has(c)) &&
        !categories.some((c) => HENTAI_GENRE_IDS.has(c))) ||
      (isAnimePreset &&
        !categories.includes("hentai") &&
        !categories.includes("adult") &&
        !categories.includes("kino") &&
        !categories.some((c) => ADULT_MOVIE_GENRE_IDS.has(c)) &&
        !categories.some((c) => KINO_GENRE_IDS.has(c)) &&
        !categories.some((c) => HENTAI_GENRE_IDS.has(c)));
    const isKinoTarget =
      !isAnimeTarget &&
      (item?._presetCategory === "kino" ||
        isKinoPreset ||
        categories.includes("kino") ||
        categories.some((c) => KINO_GENRE_IDS.has(c))) &&
      !categories.includes("hentai") &&
      !categories.includes("adult") &&
      !categories.some((c) => ADULT_MOVIE_GENRE_IDS.has(c)) &&
      !categories.some((c) => HENTAI_GENRE_IDS.has(c));
    const isAdultMovieTarget =
      !isAnimeTarget &&
      !isKinoTarget &&
      (item?._presetCategory === "adult" ||
        isAdultPreset ||
        categories.includes("adult") ||
        categories.some((c) => ADULT_MOVIE_GENRE_IDS.has(c))) &&
      !categories.includes("hentai") &&
      !categories.some((c) => HENTAI_GENRE_IDS.has(c));
    const isHentaiTarget =
      !isAnimeTarget &&
      !isKinoTarget &&
      !isAdultMovieTarget &&
      (hentaiOnly ||
        categories.includes("hentai") ||
        categories.some((c) => HENTAI_GENRE_IDS.has(c)));

    if (isAnimeTarget) {
      categories = categories.includes("featured")
        ? ["featured", "anime"]
        : ["anime"];
    } else if (isKinoTarget) {
      const inferred = inferKinoGenresFromTmdbItem(item, mt);
      const merged = new Set([KINO_CATEGORY_ID, ...inferred, ...quickKinoGenres]);
      for (const c of categories) {
        if (
          c === "featured" ||
          c === KINO_CATEGORY_ID ||
          KINO_GENRE_IDS.has(c)
        ) {
          merged.add(c);
        }
      }
      categories = Array.from(merged);
    } else if (isAdultMovieTarget) {
      const merged = new Set([ADULT_MOVIE_CATEGORY_ID, ...quickAdultGenres]);
      if (mt === "tv" && quickAdultGenres.length === 0) {
        merged.add("adult_series");
      }
      for (const c of categories) {
        if (
          c === "featured" ||
          c === ADULT_MOVIE_CATEGORY_ID ||
          ADULT_MOVIE_GENRE_IDS.has(c)
        ) {
          merged.add(c);
        }
      }
      categories = Array.from(merged);
    } else if (hentaiOnly) {
      const merged = new Set(["hentai", ...quickHentaiGenres]);
      for (const c of categories) {
        if (c === "featured" || c === "hentai" || HENTAI_GENRE_IDS.has(c)) {
          merged.add(c);
        }
      }
      categories = Array.from(merged);
    } else if (isHentaiTarget && quickHentaiGenres.length > 0) {
      categories = Array.from(new Set([...categories, ...quickHentaiGenres]));
    }

    const savedPayload = {
      ...item,
      media_type: mt,
      ...(isKinoTarget ? { adult: false } : {}),
      originalPosterPath: item.poster_path || null,
      originalBackdropPath: item.backdrop_path || null,
    };

    addOrUpdateAdminItem(savedPayload, {
      categories,
      isHero: false,
      isHidden: !showOnSite,
      posterPath: item.poster_path || "",
      backdropPath: item.backdrop_path || "",
    });

    if (isHentaiTarget && !deferAutoTag) {
      const itemLabel = item.title || item.name || `#${item.id}`;
      void autoTagAndSaveHentaiCatalogItem(savedPayload, {
        apiKey,
        extraCategories: categories,
        saveToCatalog: true,
      })
        .then((res) => {
          if (res?.detectedGenres?.length > 0) {
            const labels = res.detectedGenres
              .slice(0, 4)
              .map(
                (id) =>
                  getHentaiGenreById(id)?.shortLabel ||
                  getHentaiGenreById(id)?.label ||
                  id,
              )
              .join(", ");
            const extra =
              res.detectedGenres.length > 4
                ? ` +${res.detectedGenres.length - 4}`
                : "";
            onToast?.(
              `🏷️ «${itemLabel}» автоматаар ангилагдлаа: ${labels}${extra}`,
            );
          }
        })
        .catch(() => {});
    }

    if (translateMeta || translateSubs || localizePoster) {
      enqueueMediaAutoTranslateJob({
        item: {
          ...item,
          media_type: mt,
          title: item.title || item.name || "",
          originalTitle:
            item.original_title ||
            item.original_name ||
            item.title ||
            item.name ||
            "",
        },
        tmdbId: item.id,
        mediaType: mt,
        title: item.title || item.name || "",
        overview: item.overview || "",
        tmdbApiKey: apiKey,
        translateMetadata: translateMeta,
        translateSubtitles: translateSubs,
        localizePoster,
        onCompleteToast: onToast,
      });
    }
  };

  const handleQuickAdd = async (item) => {
    const key = getCatalogItemKey(item);
    if (!key || quickAddingKey || bulkAdding) return;
    setQuickAddingKey(key);
    try {
      addSingleItemNow(item, {
        translateMeta: autoTranslateOnAdd,
        translateSubs: autoTranslateSubsOnAdd,
        localizePoster: autoLocalizePosterOnAdd,
        showOnSite: publishImmediatelyOnAdd,
      });
      const aiEnabled =
        autoTranslateOnAdd || autoTranslateSubsOnAdd || autoLocalizePosterOnAdd;
      const itemLabel = item.title || item.name;
      if (!publishImmediatelyOnAdd) {
        onToast?.(
          aiEnabled
            ? `🙈 «${itemLabel}» нуусан (ноорог) төлөвтэй нэмэгдлээ — AI орчуулж дуусахаар сайтад гаргаарай!`
            : `🙈 «${itemLabel}» нуусан (ноорог) төлөвтэй каталогт нэмэгдлээ!`,
        );
      } else {
        onToast?.(
          aiEnabled
            ? `✓ «${itemLabel}» сайтад шууд нэмэгдлээ — AI бүх мэдээллийг Монгол болгож байна!`
            : `✓ «${itemLabel}» сайтад амжилттай нэмэгдлээ!`,
        );
      }
    } finally {
      setQuickAddingKey(null);
    }
  };

  const toggleSelectItem = (item) => {
    const key = getCatalogItemKey(item);
    if (!key) return;
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, item);
      return next;
    });
  };

  const selectFirstN = (limit) => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      let added = 0;
      for (const item of displayList) {
        if (added >= limit) break;
        const key = getCatalogItemKey(item);
        if (key && !catalogMap.has(key) && !next.has(key)) {
          next.set(key, item);
          added++;
        }
      }
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      for (const item of displayList) {
        const key = getCatalogItemKey(item);
        if (key && !catalogMap.has(key)) {
          next.set(key, item);
        }
      }
      return next;
    });
  };

  const unaddedVisibleCount = useMemo(
    () =>
      displayList.filter((item) => {
        const key = getCatalogItemKey(item);
        return Boolean(key && !catalogMap.has(key));
      }).length,
    [displayList, catalogMap],
  );

  const clearSelection = () => {
    setSelectedMap(new Map());
  };

  const handleBulkAddSelected = async () => {
    if (bulkAdding) {
      bulkAbortRef.current?.abort();
      setBulkAdding(false);
      return;
    }
    const items = Array.from(selectedMap.values());
    if (items.length === 0) return;

    const controller = new AbortController();
    bulkAbortRef.current = controller;
    setBulkAdding(true);

    let added = 0;
    const addedHentaiItems = [];
    for (let i = 0; i < items.length; i++) {
      if (controller.signal.aborted) break;
      const item = items[i];
      setBulkProgress({
        current: i + 1,
        total: items.length,
        label: item.title || item.name || `#${item.id}`,
      });
      await addSingleItemNow(item, {
        translateMeta: autoTranslateOnAdd,
        translateSubs: autoTranslateSubsOnAdd,
        localizePoster: autoLocalizePosterOnAdd,
        showOnSite: publishImmediatelyOnAdd,
        deferAutoTag: true,
      });
      if (
        (hentaiOnly || isHentaiPreset) &&
        !isAnimePreset &&
        !isAdultPreset &&
        !isKinoPreset &&
        item?._presetCategory !== "anime" &&
        item?._presetCategory !== "adult" &&
        item?._presetCategory !== "kino"
      ) {
        addedHentaiItems.push(item);
      }
      added++;
    }

    setBulkAdding(false);
    setBulkProgress(null);
    bulkAbortRef.current = null;
    setSelectedMap(new Map());
    onToast?.(
      publishImmediatelyOnAdd
        ? `✓ ${added} кино/цуврал сайтад шууд харагдахаар нэмэгдлээ${addedHentaiItems.length > 0 ? " — төрлүүдийг автоматаар ангилж байна..." : "!"}`
        : `🙈 ${added} кино/цуврал нуусан (ноорог) төлөвтэй нэмэгдлээ${addedHentaiItems.length > 0 ? " — төрлүүдийг автоматаар ангилж байна..." : "!"}`,
    );

    if (addedHentaiItems.length > 0) {
      void (async () => {
        let taggedCount = 0;
        for (const hItem of addedHentaiItems) {
          try {
            const mt = hItem.media_type === "tv" ? "tv" : "movie";
            const res = await autoTagAndSaveHentaiCatalogItem(
              { ...hItem, media_type: mt },
              {
                apiKey,
                extraCategories: quickHentaiGenres,
                saveToCatalog: true,
              },
            );
            if (res?.detectedGenres?.length > 0) taggedCount++;
          } catch {
            // ignore individual lookup failure
          }
          await new Promise((r) => setTimeout(r, 380));
        }
        if (taggedCount > 0) {
          onToast?.(
            `🏷️ ${taggedCount}/${addedHentaiItems.length} Хентай ангилал руу автоматаар хуваарилагдлаа!`,
          );
        }
      })();
    }
  };

  const isBusyList = query.trim() ? searching : loadingDiscover;

  return (
    <div
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 14,
        padding: "22px 24px",
      }}
    >
      {/* Header + Quick Search / TMDB URL Paste */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 14,
        }}
      >
        <div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>
            ➕ TMDB-ээс кино / драма хайж нэмэх
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text3)", marginTop: 2 }}>
            Киноны нэр, TMDB ID (ж: <code>135157</code>) эсвэл{" "}
            <code>themoviedb.org</code> линк шууд наах боломжтой
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              fontWeight: 700,
              color: publishImmediatelyOnAdd ? "#6ee7b7" : "#fbbf24",
              background: publishImmediatelyOnAdd
                ? "rgba(16, 185, 129, 0.12)"
                : "rgba(245, 158, 11, 0.14)",
              border: publishImmediatelyOnAdd
                ? "1px solid rgba(16, 185, 129, 0.42)"
                : "1px solid rgba(245, 158, 11, 0.45)",
              padding: "4px 10px",
              borderRadius: 8,
              cursor: "pointer",
            }}
            title="Идэвхтэй үед нэмсэн кино сайт дээр шууд харагдана. Унтраавал «Нуусан (Ноорог)» хэлбэрээр орж, бэлэн болсны дараа сайтад гаргана."
          >
            <input
              type="checkbox"
              checked={publishImmediatelyOnAdd}
              onChange={(e) => {
                const v = e.target.checked;
                setPublishImmediatelyOnAdd(v);
                storage.set("adminPublishImmediatelyOnAdd", v);
              }}
              disabled={bulkAdding}
              style={{ accentColor: publishImmediatelyOnAdd ? "#10b981" : "#f59e0b" }}
            />
            {publishImmediatelyOnAdd
              ? "👁 Сайтад шууд харуулах"
              : "🙈 Нуусан (Ноорог) нэмэх"}
          </label>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              color: "var(--text2)",
              cursor: "pointer",
            }}
            title="Нэр, тайлбар, жанр, цуглуулга, жүжигчид болон бүх бүлэг/ангийг автоматаар орчуулна"
          >
            <input
              type="checkbox"
              checked={autoTranslateOnAdd}
              onChange={(e) => {
                const v = e.target.checked;
                setAutoTranslateOnAdd(v);
                storage.set("adminAutoTranslateMeta", v);
              }}
              disabled={bulkAdding}
            />
            ✨ Шууд нэмэхдээ бүгдийг AI-аар орчуулах
          </label>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              color: "var(--text2)",
              cursor: "pointer",
            }}
            title="Кино/анги бүрийн Монгол .SRT хадмалыг дарааллаар автоматаар орчуулна"
          >
            <input
              type="checkbox"
              checked={autoTranslateSubsOnAdd}
              onChange={(e) => {
                const v = e.target.checked;
                setAutoTranslateSubsOnAdd(v);
                storage.set("adminAutoTranslateSubs", v);
              }}
              disabled={bulkAdding}
            />
            🤖 AI Хадмал (.SRT)
          </label>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              color: "var(--text2)",
              cursor: "pointer",
            }}
            title="AI-аар постерыг Монгол тексттэй болгоно (зургийн квот шаардана)"
          >
            <input
              type="checkbox"
              checked={autoLocalizePosterOnAdd}
              onChange={(e) => {
                const v = e.target.checked;
                setAutoLocalizePosterOnAdd(v);
                storage.set("adminAutoLocalizePoster", v);
              }}
              disabled={bulkAdding}
            />
            🎨 Постер AI
          </label>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              color: "var(--text2)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={hideAdded}
              onChange={(e) => setHideAdded(e.target.checked)}
            />
            Нэмснийг нуух
          </label>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              color: "var(--text2)",
              cursor: "pointer",
            }}
            title="TMDB хайлтад 18+ (adult) контентыг оруулж хайх"
          >
            <input
              type="checkbox"
              checked={includeAdultSearch}
              onChange={(e) => {
                const v = e.target.checked;
                setIncludeAdultSearch(v);
                storage.set("adminIncludeAdultSearch", v);
              }}
            />
            🔞 +18 хайх
          </label>
          <select
            className={`kat-year-select${discoverSort !== "popularity.desc" ? " active" : ""}`}
            value={discoverSort}
            onChange={(e) => setDiscoverSort(e.target.value)}
            aria-label="Эрэмбэлэх"
            title="Жагсаалтыг эрэмбэлэх"
          >
            {DISCOVER_SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            className={`kat-year-select${discoverMinRating !== "all" ? " active" : ""}`}
            value={discoverMinRating}
            onChange={(e) => setDiscoverMinRating(e.target.value)}
            aria-label="Үнэлгээгээр шүүх"
            title="Доод үнэлгээгээр шүүх"
          >
            {RATING_FILTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            className={`kat-year-select${discoverYear !== "all" ? " active" : ""}`}
            value={discoverYear}
            onChange={(e) => setDiscoverYear(e.target.value)}
            aria-label="Он шүүх"
            title="Киног оноор шүүх"
          >
            <option value="all">📅 Бүх он</option>
            <optgroup label="Арван жилээр">
              <option value="2020s">2020-оод он</option>
              <option value="2010s">2010-аад он</option>
              <option value="2000s">2000-аад он</option>
              <option value="older">2000-аас өмнөх</option>
            </optgroup>
            <optgroup label="Яг оноор">
              {DISCOVER_YEAR_OPTIONS.map((yr) => (
                <option key={yr} value={yr}>
                  {yr} он
                </option>
              ))}
            </optgroup>
          </select>
        </div>
      </div>

      {/* Search Bar */}
      <div style={{ position: "relative", marginBottom: 16 }}>
        <input
          className="apikey-input"
          style={{
            width: "100%",
            marginBottom: 0,
            padding: "13px 40px 13px 16px",
            fontSize: 14.5,
            borderRadius: 10,
          }}
          placeholder={
            isAnimePreset
              ? "Анимэ нэр, TMDB линк эсвэл ID бичээд хайх (🔒 Зөвхөн эрхтэй Анимэ хэсэгт нэмэгдэнэ)..."
              : isKinoPreset
                ? "Энгийн кино, цувралын нэр, TMDB линк эсвэл ID хайх (👑 Зөвхөн Админд харагдах Кино хэсэгт нэмэгдэнэ)..."
                : isAdultPreset
                  ? "18+ / Порн киноны нэр, TMDB линк эсвэл ID бичээд хайх (+18 хайлт идэвхтэй)..."
                  : isHentaiPreset
                    ? "Хентай нэр, TMDB линк эсвэл ID бичээд хайх (+18 хайлт автоматаар идэвхтэй)..."
                    : "Киноны нэр, TMDB линк (themoviedb.org/tv/...) эсвэл ID бичнэ үү..."
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            style={{
              position: "absolute",
              right: 12,
              top: "50%",
              transform: "translateY(-50%)",
              background: "none",
              border: "none",
              color: "var(--text3)",
              cursor: "pointer",
              fontSize: 18,
            }}
            title="Арилгах"
          >
            ×
          </button>
        )}
      </div>

      {/* Browse Presets (when query is empty) */}
      {!query.trim() && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            marginBottom: isAny18Preset ? 10 : 16,
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {(hentaiOnly && !showLegacyPresets
              ? DISCOVER_PRESETS.filter(
                  (p) =>
                    p.defaultCategory === "hentai" ||
                    p.defaultCategory === "adult" ||
                    p.defaultCategory === "kino" ||
                    p.defaultCategory === "anime",
                )
              : DISCOVER_PRESETS
            ).map((p) => {
              const active = discoverPreset === p.id;
              const isAnimePill = p.defaultCategory === "anime";
              const isAdultPill = p.defaultCategory === "adult";
              const isKinoPill = p.defaultCategory === "kino";
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setDiscoverPreset(p.id)}
                  style={{
                    padding: "6px 13px",
                    borderRadius: 20,
                    fontSize: 12.5,
                    fontWeight: 600,
                    border:
                      isAnimePill && !active
                        ? "1px solid rgba(129, 140, 248, 0.45)"
                        : isKinoPill && !active
                          ? "1px solid rgba(45, 212, 191, 0.48)"
                          : isAdultPill && !active
                            ? "1px solid rgba(251, 113, 133, 0.48)"
                            : "1px solid var(--border)",
                    cursor: "pointer",
                    background: active
                      ? isAnimePill
                        ? "#4f46e5"
                        : isKinoPill
                          ? "#0f766e"
                          : isAdultPill
                            ? "#e11d48"
                            : "var(--red)"
                      : isAnimePill
                        ? "rgba(99, 102, 241, 0.12)"
                        : isKinoPill
                          ? "rgba(20, 184, 166, 0.12)"
                          : isAdultPill
                            ? "rgba(244, 63, 94, 0.12)"
                            : "var(--surface2)",
                    color: active
                      ? "#fff"
                      : isAnimePill
                        ? "#c7d2fe"
                        : isKinoPill
                          ? "#5eead4"
                          : isAdultPill
                            ? "#fda4af"
                            : "var(--text2)",
                  }}
                >
                  {p.label}
                </button>
              );
            })}
            {hentaiOnly && (
              <button
                type="button"
                onClick={() => setShowLegacyPresets((v) => !v)}
                style={{
                  padding: "5px 10px",
                  borderRadius: 20,
                  fontSize: 11.5,
                  fontWeight: 600,
                  border: "1px dashed var(--border)",
                  cursor: "pointer",
                  background: "transparent",
                  color: "var(--text3)",
                }}
              >
                {showLegacyPresets ? "▲ Бусдыг нуух" : "▾ Бусад төрөл"}
              </button>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                showManualVideoForm
                  ? setShowManualVideoForm(false)
                  : openManualFormForCategory(
                      isAnimePreset
                        ? "anime"
                        : isKinoPreset
                          ? "kino"
                          : isAdultPreset
                            ? "adult"
                            : hentaiOnly || isHentaiPreset
                              ? "hentai"
                              : "adult",
                    )
              }
              style={{
                padding: "5px 11px",
                fontSize: 12,
                borderColor: "rgba(16, 185, 129, 0.55)",
                color: "#6ee7b7",
              }}
              title="TMDB дээр байхгүй видеог нэр, постер, линкээр нь шууд нэмэх"
            >
              {showManualVideoForm ? "✕ Форм хаах" : "➕ Өөрийн видео шууд нэмэх"}
            </button>
            <span style={{ fontSize: 12, color: "var(--text3)", fontWeight: 600 }}>
              Харагдаж буй: <strong style={{ color: "var(--text)" }}>{displayList.length}</strong>
              {discoverMeta.totalResults > 0 && (
                <> / Нийт {discoverMeta.totalResults.toLocaleString()}</>
              )}
            </span>
            {hasMoreDiscover && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={loadingDiscover || loadingMoreDiscover}
                onClick={() =>
                  fetchDiscoverBatch(activePresetObj, {
                    reset: false,
                    batchMultiplier: 1,
                    currentMeta: discoverMeta,
                  })
                }
                style={{ padding: "5px 10px", fontSize: 12 }}
              >
                {loadingMoreDiscover ? "⏳…" : "⬇️ +60 ачаалах"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Private Anime Helper Banner */}
      {isAnimePreset && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            marginBottom: 14,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(99, 102, 241, 0.12)",
            border: "1px solid rgba(129, 140, 248, 0.42)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "#c7d2fe" }}>
              🎌🔒 Нууц Анимэ сан
              {discoverMeta.totalResults > 0 && !query.trim()
                ? ` (${discoverMeta.totalResults.toLocaleString()} илэрц)`
                : ""}
            </span>
            <span style={{ fontSize: 12, color: "var(--text2)" }}>
              Эндээс нэмсэн бүх анимэ энгийн хэрэглэгчдэд огт харагдахгүй — зөвхөн{" "}
              <strong style={{ color: "#c7d2fe" }}>«👑 Хэрэглэгч &amp; VIP»</strong>{" "}
              хэсгээс <strong style={{ color: "#c7d2fe" }}>🎌 Анимэ эрх</strong> олгосон хүмүүст л харагдана.
            </span>
          </div>
          <button
            type="button"
            onClick={() => openManualFormForCategory("anime")}
            style={{
              padding: "4px 11px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
              border: "1px solid rgba(129, 140, 248, 0.65)",
              background: "rgba(99, 102, 241, 0.22)",
              color: "#c7d2fe",
            }}
          >
            ➕ Өөрийн анимэ видео нэмэх
          </button>
        </div>
      )}

      {/* Adult Movies (18+ Кино) Helper & Sub-Genre Pre-Selection Bar */}
      {isAdultPreset && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            marginBottom: 12,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(244, 63, 94, 0.09)",
            border: "1px solid rgba(251, 113, 133, 0.36)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#fda4af" }}>
                🔞 18+ Кино сан (Хентайгаас тусдаа · 18+ Secret VIP)
              </span>
              <span style={{ fontSize: 11.5, color: "var(--text2)" }}>
                Нэмэхдээ доорх дэд төрлөөс урьдчилан сонгож болно:
              </span>
            </div>
            <button
              type="button"
              onClick={() => openManualFormForCategory("adult")}
              style={{
                padding: "4px 11px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                border: "1px solid rgba(251, 113, 133, 0.6)",
                background: "rgba(244, 63, 94, 0.2)",
                color: "#ffe4e6",
              }}
            >
              ➕ Өөрийн 18+ кино/видео нэмэх
            </button>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {ADULT_MOVIE_GENRES.map((g) => {
              const active = quickAdultGenres.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() =>
                    setQuickAdultGenres((prev) =>
                      prev.includes(g.id)
                        ? prev.filter((id) => id !== g.id)
                        : [...prev, g.id],
                    )
                  }
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: "pointer",
                    border: active
                      ? `1px solid ${g.accent}`
                      : "1px solid var(--border)",
                    background: active ? g.accentBg : "var(--surface)",
                    color: active ? "#fff" : "var(--text2)",
                  }}
                >
                  {active ? "✓ " : ""}
                  {g.emoji} {g.shortLabel}
                </button>
              );
            })}
            {quickAdultGenres.length > 0 && (
              <button
                type="button"
                onClick={() => setQuickAdultGenres([])}
                style={{
                  padding: "4px 8px",
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: "none",
                  background: "transparent",
                  color: "#fda4af",
                }}
              >
                ✕ Цэвэрлэх
              </button>
            )}
          </div>
        </div>
      )}

      {/* Admin-Only Movies (🎬 Кино) Helper & Sub-Genre Pre-Selection Bar */}
      {isKinoPreset && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            marginBottom: 12,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(20, 184, 166, 0.09)",
            border: "1px solid rgba(45, 212, 191, 0.38)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#5eead4" }}>
                🎬🔒 Зөвхөн Админд харагдах энгийн Кино сан
              </span>
              <span style={{ fontSize: 11.5, color: "var(--text2)" }}>
                Эндээс нэмсэн кино, цуврал энгийн хэрэглэгчид болон VIP гишүүдэд огт харагдахгүй — зөвхөн Админ үзнэ. TMDB төрөл автоматаар танигдана:
              </span>
            </div>
            <button
              type="button"
              onClick={() => openManualFormForCategory("kino")}
              style={{
                padding: "4px 11px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                border: "1px solid rgba(45, 212, 191, 0.6)",
                background: "rgba(20, 184, 166, 0.2)",
                color: "#ccfbf1",
              }}
            >
              ➕ Өөрийн энгийн кино/видео нэмэх
            </button>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {KINO_GENRES.map((g) => {
              const active = quickKinoGenres.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() =>
                    setQuickKinoGenres((prev) =>
                      prev.includes(g.id)
                        ? prev.filter((id) => id !== g.id)
                        : [...prev, g.id],
                    )
                  }
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: "pointer",
                    border: active
                      ? `1px solid ${g.accent}`
                      : "1px solid var(--border)",
                    background: active ? g.accentBg : "var(--surface)",
                    color: active ? "#fff" : "var(--text2)",
                  }}
                >
                  {active ? "✓ " : ""}
                  {g.emoji} {g.shortLabel}
                </button>
              );
            })}
            {quickKinoGenres.length > 0 && (
              <button
                type="button"
                onClick={() => setQuickKinoGenres([])}
                style={{
                  padding: "4px 8px",
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: "none",
                  background: "transparent",
                  color: "#5eead4",
                }}
              >
                ✕ Цэвэрлэх
              </button>
            )}
          </div>
        </div>
      )}

      {/* Quick Hentai Genre Pre-Selection Bar for 1-Click & Bulk Adds */}
      {hentaiOnly && !isAnimePreset && !isAdultPreset && !isKinoPreset && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            marginBottom: 12,
            padding: "10px 12px",
            borderRadius: 10,
            background: "rgba(244, 63, 94, 0.06)",
            border: "1px solid rgba(244, 63, 94, 0.24)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: "#6ee7b7",
                  background: "rgba(16, 185, 129, 0.14)",
                  border: "1px solid rgba(16, 185, 129, 0.35)",
                  padding: "2px 8px",
                  borderRadius: 999,
                }}
              >
                🤖 Авто ангилалт идэвхтэй (AniList + TMDB)
              </span>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: "#fda4af",
                }}
              >
                + Нэмэлт төрөл урьдчилж сонгох (заавал биш):
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {quickHentaiGenres.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuickHentaiGenres([])}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text3)",
                    fontSize: 11.5,
                    cursor: "pointer",
                    padding: "2px 6px",
                  }}
                >
                  ✕ Цэвэрлэх ({quickHentaiGenres.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAllQuickGenres((v) => !v)}
                style={{
                  padding: "3px 9px",
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: "1px dashed rgba(244, 63, 94, 0.45)",
                  background: showAllQuickGenres
                    ? "rgba(244, 63, 94, 0.16)"
                    : "transparent",
                  color: "#fda4af",
                }}
              >
                {showAllQuickGenres
                  ? "▲ Хураах"
                  : `▾ Бүх ангилал (${HENTAI_GENRES.length})`}
              </button>
            </div>
          </div>

          {showAllQuickGenres && (
            <input
              type="search"
              className="apikey-input"
              style={{
                width: "100%",
                maxWidth: 320,
                marginBottom: 0,
                padding: "5px 10px",
                fontSize: 12,
              }}
              placeholder="Ангилал хайх (Maid, Creampie, NTR, 3D...)"
              value={quickGenreQuery}
              onChange={(e) => setQuickGenreQuery(e.target.value)}
            />
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
              maxHeight: showAllQuickGenres ? 160 : "none",
              overflowY: showAllQuickGenres ? "auto" : "visible",
            }}
          >
            {(() => {
              const q = quickGenreQuery.trim().toLowerCase();
              const baseList = showAllQuickGenres
                ? HENTAI_GENRES.filter((g) => {
                    if (!q) return true;
                    return (
                      g.label.toLowerCase().includes(q) ||
                      (g.enLabel || "").toLowerCase().includes(q) ||
                      g.shortLabel.toLowerCase().includes(q) ||
                      g.id.toLowerCase().includes(q)
                    );
                  })
                : [
                    ...HENTAI_NAV_GENRES,
                    ...HENTAI_GENRES.filter(
                      (g) =>
                        !g.featuredInNav && quickHentaiGenres.includes(g.id),
                    ),
                  ];
              return baseList.map((genre) => {
                const active = quickHentaiGenres.includes(genre.id);
                return (
                  <button
                    key={genre.id}
                    type="button"
                    onClick={() =>
                      setQuickHentaiGenres((prev) =>
                        prev.includes(genre.id)
                          ? prev.filter((id) => id !== genre.id)
                          : [...prev, genre.id],
                      )
                    }
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: "pointer",
                      border: active
                        ? `1px solid ${genre.accent}`
                        : "1px solid var(--border)",
                      background: active ? genre.accentBg : "var(--surface2)",
                      color: active ? "#fff" : "var(--text2)",
                    }}
                  >
                    {active ? "✓ " : ""}
                    {genre.emoji} {genre.shortLabel || genre.label}
                  </button>
                );
              });
            })()}
          </div>
        </div>
      )}

      {/* Dedicated 18+ Helper Bar (Hentai & Adult/Porn) */}
      {!query.trim() && isAny18Preset && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            marginBottom: 14,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(229, 9, 20, 0.08)",
            border: "1px solid rgba(229, 9, 20, 0.3)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "#fca5a5" }}>
              {isAdultPreset ? "🔞 TMDB 18+ / Порн сан" : "🔞 TMDB Хентай сан"}
              {discoverMeta.totalResults > 0
                ? ` (${discoverMeta.totalResults.toLocaleString()} илэрц)`
                : ""}
            </span>
            {isHentaiPreset && (
              <button
                type="button"
                onClick={() => setIncludeEcchi((v) => !v)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: includeEcchi
                    ? "1px solid rgba(244, 63, 94, 0.7)"
                    : "1px solid var(--border)",
                  background: includeEcchi
                    ? "rgba(244, 63, 94, 0.22)"
                    : "var(--surface2)",
                  color: includeEcchi ? "#fff" : "var(--text2)",
                }}
                title="Хентай дээр нэмж Ecchi болон 18+ анимэ оруулж илүү олон сонголт гаргах"
              >
                {includeEcchi
                  ? "✓ + Ecchi & 18+ Анимэ идэвхтэй"
                  : "+ Ecchi & 18+ Анимэ өргөтгөх"}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                openManualFormForCategory(isAdultPreset ? "adult" : "hentai")
              }
              style={{
                padding: "4px 11px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                border: "1px solid rgba(16, 185, 129, 0.65)",
                background: "rgba(16, 185, 129, 0.16)",
                color: "#6ee7b7",
              }}
            >
              ➕ TMDB-гүй өөрийн видео линкээр нэмэх
            </button>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12,
                color: "var(--text2)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={onlyWithPoster}
                onChange={(e) => setOnlyWithPoster(e.target.checked)}
              />
              🖼️ Зөвхөн постертой
            </label>
          </div>
          <span style={{ fontSize: 11.5, color: "var(--text3)" }}>
            💡 {isAdultPreset
              ? "TMDB-ээс нэмэх эсвэл дээрх ногоон товчоор шууд өөрийн видео линк + постер оруулж нэмнэ үү"
              : "Нэмснийхээ дараа ⚙️ Засах → Ангиуд хэсэгт өөрийн видео линкээ оруулаад тоглуулна"}
          </span>
        </div>
      )}

      {/* Direct Manual Video Add Form (No TMDB Required) */}
      {showManualVideoForm && (
        <form
          onSubmit={handleAddManualVideo}
          style={{
            marginBottom: 16,
            padding: "16px 18px",
            borderRadius: 12,
            background: "var(--surface2)",
            border: "1px solid rgba(16, 185, 129, 0.45)",
            display: "flex",
            flexDirection: "column",
            gap: 11,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div style={{ fontSize: 14.5, fontWeight: 700, color: "#6ee7b7" }}>
              ➕ Өөрийн видео шууд нэмэх (TMDB шаардлагагүй)
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setShowManualVideoForm(false)}
              style={{ padding: "3px 9px", fontSize: 12 }}
            >
              ✕ Хаах
            </button>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 10,
            }}
          >
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "var(--text3)", marginBottom: 4 }}>
                Видеоны нэр *
              </label>
              <input
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0, padding: "8px 11px", fontSize: 13 }}
                placeholder="Ж: Видеоны гарчиг..."
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                required
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "var(--text3)", marginBottom: 4 }}>
                Видео линк (.mp4 / .m3u8 / embed / &lt;iframe&gt;) эсвэл R2 руу хуулах *
              </label>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  className="apikey-input"
                  style={{ flex: "1 1 200px", marginBottom: 0, padding: "8px 11px", fontSize: 13 }}
                  placeholder='https://... эсвэл <iframe src="https://..."></iframe>'
                  value={manualVideoUrl}
                  onChange={(e) =>
                    setManualVideoUrl(normalizeVideoUrlInput(e.target.value))
                  }
                  required
                />
                <R2VideoUploadButton
                  mediaType="movie"
                  label="☁️ R2 Хуулах"
                  onToast={onToast}
                  onUploaded={(publicUrl, file) => {
                    setManualVideoUrl(publicUrl);
                    if (!manualTitle.trim() && file?.name) {
                      setManualTitle(file.name.replace(/\.[^.]+$/, ""));
                    }
                  }}
                />
              </div>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "2fr 100px 100px",
              gap: 10,
              alignItems: "end",
            }}
          >
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "var(--text3)", marginBottom: 4 }}>
                Постер / Зураг линк эсвэл файл оруулах
              </label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="apikey-input"
                  style={{ flex: 1, marginBottom: 0, padding: "8px 11px", fontSize: 12.5 }}
                  placeholder="https://.../thumbnail.jpg"
                  value={manualPosterUrl.startsWith("data:") ? "✓ Зураг файл сонгогдлоо" : manualPosterUrl}
                  onChange={(e) => setManualPosterUrl(e.target.value)}
                />
                <label
                  className="btn btn-secondary"
                  style={{
                    padding: "7px 11px",
                    fontSize: 12,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  📁 Зураг
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleManualPosterUpload}
                    style={{ display: "none" }}
                  />
                </label>
              </div>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "var(--text3)", marginBottom: 4 }}>
                Он
              </label>
              <input
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0, padding: "8px 10px", fontSize: 12.5 }}
                value={manualYear}
                onChange={(e) => setManualYear(e.target.value)}
                placeholder="2026"
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "var(--text3)", marginBottom: 4 }}>
                Үнэлгээ (0–10)
              </label>
              <input
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0, padding: "8px 10px", fontSize: 12.5 }}
                value={manualRating}
                onChange={(e) => setManualRating(e.target.value)}
                placeholder="8.0"
              />
            </div>
          </div>

          <textarea
            className="apikey-input"
            rows={2}
            style={{
              width: "100%",
              marginBottom: 0,
              padding: "8px 11px",
              fontSize: 12.5,
              resize: "vertical",
            }}
            placeholder="Тайлбар (заавал биш)..."
            value={manualOverview}
            onChange={(e) => setManualOverview(e.target.value)}
          />

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                flex: "1 1 320px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span style={{ fontSize: 11.5, color: "var(--text3)", fontWeight: 600 }}>
                  {hentaiOnly
                    ? "Хентай төрөл (нэмэх үед нэр & тайлбараас автоматаар ч ангилна):"
                    : "Ангилал:"}
                </span>
                {hentaiOnly && (
                  <>
                    <input
                      type="search"
                      className="apikey-input"
                      style={{
                        width: 190,
                        marginBottom: 0,
                        padding: "3px 8px",
                        fontSize: 11.5,
                      }}
                      placeholder="Төрөл хайх..."
                      value={manualCatQuery}
                      onChange={(e) => {
                        setManualCatQuery(e.target.value);
                        if (e.target.value.trim()) setShowAllManualCats(true);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAllManualCats((v) => !v)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#fda4af",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      {showAllManualCats
                        ? "▲ Хураах"
                        : `▾ Бүгд (${HENTAI_ADMIN_CATEGORIES.length})`}
                    </button>
                  </>
                )}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 6,
                  flexWrap: "wrap",
                  alignItems: "center",
                  maxHeight: showAllManualCats ? 150 : "none",
                  overflowY: showAllManualCats ? "auto" : "visible",
                }}
              >
                {(() => {
                  const fullList = hentaiOnly
                    ? HENTAI_ADMIN_CATEGORIES
                    : ADMIN_CATEGORIES;
                  const q = manualCatQuery.trim().toLowerCase();
                  const visibleList = hentaiOnly
                    ? showAllManualCats || q
                      ? fullList.filter((cat) => {
                          if (!q) return true;
                          return (
                            cat.label.toLowerCase().includes(q) ||
                            cat.id.toLowerCase().includes(q)
                          );
                        })
                      : fullList.filter(
                          (cat) =>
                            cat.id === "hentai" ||
                            cat.id === "adult" ||
                            cat.id === "kino" ||
                            cat.id === "anime" ||
                            cat.id === "featured" ||
                            ADULT_MOVIE_GENRE_IDS.has(cat.id) ||
                            KINO_GENRE_IDS.has(cat.id) ||
                            manualCategories.includes(cat.id) ||
                            HENTAI_NAV_GENRES.some((g) => g.id === cat.id),
                        )
                    : fullList;
                  return visibleList.map((cat) => {
                    const active = manualCategories.includes(cat.id);
                    const isAnimeCat = cat.id === "anime";
                    const isAdultCat =
                      cat.id === "adult" || ADULT_MOVIE_GENRE_IDS.has(cat.id);
                    const isKinoCat =
                      cat.id === "kino" || KINO_GENRE_IDS.has(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() =>
                          setManualCategories((prev) => {
                            if (prev.includes(cat.id)) {
                              return prev.filter((id) => id !== cat.id);
                            }
                            if (cat.id === "anime") {
                              return [
                                ...prev.filter(
                                  (id) =>
                                    id !== "hentai" &&
                                    id !== "adult" &&
                                    id !== "kino" &&
                                    !ADULT_MOVIE_GENRE_IDS.has(id) &&
                                    !KINO_GENRE_IDS.has(id) &&
                                    !HENTAI_GENRE_IDS.has(id),
                                ),
                                "anime",
                              ];
                            }
                            if (cat.id === "kino" || KINO_GENRE_IDS.has(cat.id)) {
                              const cleaned = prev.filter(
                                (id) =>
                                  id !== "anime" &&
                                  id !== "hentai" &&
                                  id !== "adult" &&
                                  !ADULT_MOVIE_GENRE_IDS.has(id) &&
                                  !HENTAI_GENRE_IDS.has(id),
                              );
                              if (
                                KINO_GENRE_IDS.has(cat.id) &&
                                !cleaned.includes("kino")
                              ) {
                                return [...cleaned, "kino", cat.id];
                              }
                              return [...cleaned, cat.id];
                            }
                            if (
                              cat.id === "adult" ||
                              ADULT_MOVIE_GENRE_IDS.has(cat.id)
                            ) {
                              const cleaned = prev.filter(
                                (id) =>
                                  id !== "anime" &&
                                  id !== "kino" &&
                                  id !== "hentai" &&
                                  !KINO_GENRE_IDS.has(id) &&
                                  !HENTAI_GENRE_IDS.has(id),
                              );
                              if (
                                ADULT_MOVIE_GENRE_IDS.has(cat.id) &&
                                !cleaned.includes("adult")
                              ) {
                                return [...cleaned, "adult", cat.id];
                              }
                              return [...cleaned, cat.id];
                            }
                            const cleaned =
                              cat.id === "hentai" || HENTAI_GENRE_IDS.has(cat.id)
                                ? prev.filter(
                                    (id) =>
                                      id !== "anime" &&
                                      id !== "adult" &&
                                      id !== "kino" &&
                                      !ADULT_MOVIE_GENRE_IDS.has(id) &&
                                      !KINO_GENRE_IDS.has(id),
                                  )
                                : prev;
                            if (
                              HENTAI_GENRE_IDS.has(cat.id) &&
                              !cleaned.includes("hentai")
                            ) {
                              return [...cleaned, "hentai", cat.id];
                            }
                            return [...cleaned, cat.id];
                          })
                        }
                        style={{
                          padding: "4px 10px",
                          borderRadius: 8,
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          border: active
                            ? isAnimeCat
                              ? "1px solid #818cf8"
                              : isKinoCat
                                ? "1px solid #2dd4bf"
                                : isAdultCat
                                  ? "1px solid #fb7185"
                                  : "1px solid var(--red)"
                            : "1px solid var(--border)",
                          background: active
                            ? isAnimeCat
                              ? "rgba(99, 102, 241, 0.28)"
                              : isKinoCat
                                ? "rgba(20, 184, 166, 0.24)"
                                : isAdultCat
                                  ? "rgba(244, 63, 94, 0.24)"
                                  : "rgba(229, 9, 20, 0.2)"
                            : "var(--surface)",
                          color: active ? "#fff" : "var(--text2)",
                        }}
                      >
                        {active ? "✓ " : ""}
                        {cat.label.split(" (")[0]}
                      </button>
                    );
                  });
                })()}
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 700,
                  color: manualShowOnSite ? "#6ee7b7" : "#fbbf24",
                  background: manualShowOnSite
                    ? "rgba(16, 185, 129, 0.12)"
                    : "rgba(245, 158, 11, 0.14)",
                  border: manualShowOnSite
                    ? "1px solid rgba(16, 185, 129, 0.42)"
                    : "1px solid rgba(245, 158, 11, 0.45)",
                  padding: "6px 10px",
                  borderRadius: 8,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={manualShowOnSite}
                  onChange={(e) => setManualShowOnSite(e.target.checked)}
                  style={{ accentColor: manualShowOnSite ? "#10b981" : "#f59e0b" }}
                />
                {manualShowOnSite ? "👁 Сайтад шууд харуулах" : "🙈 Нуусан (Ноорог)"}
              </label>

              <button
                type="submit"
                className="btn btn-primary"
                style={{
                  padding: "8px 18px",
                  fontSize: 13,
                  fontWeight: 700,
                  background: manualShowOnSite
                    ? "linear-gradient(135deg, #10b981, #059669)"
                    : "linear-gradient(135deg, #d97706, #b45309)",
                  border: "none",
                }}
              >
                {manualShowOnSite
                  ? "➕ Сайтад шууд нэмэх"
                  : "🙈 Ноорог хэлбэрээр нэмэх"}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Quick Year & Rating Filter Pill Strip */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 12,
          padding: "8px 12px",
          borderRadius: 10,
          background: "var(--surface2)",
          border: "1px solid var(--border)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11.5, color: "var(--text3)", fontWeight: 600 }}>
            📅 Он:
          </span>
          {[
            { id: "all", label: "Бүгд" },
            { id: String(CURRENT_DISCOVER_YEAR), label: String(CURRENT_DISCOVER_YEAR) },
            { id: String(CURRENT_DISCOVER_YEAR - 1), label: String(CURRENT_DISCOVER_YEAR - 1) },
            { id: String(CURRENT_DISCOVER_YEAR - 2), label: String(CURRENT_DISCOVER_YEAR - 2) },
            { id: "2020s", label: "2020-оод" },
            { id: "2010s", label: "2010-аад" },
            { id: "2000s", label: "2000-аад" },
            { id: "older", label: "<2000" },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`kat-year-pill${discoverYear === opt.id ? " active" : ""}`}
              onClick={() =>
                setDiscoverYear((prev) =>
                  opt.id !== "all" && prev === opt.id ? "all" : opt.id,
                )
              }
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11.5, color: "var(--text3)", fontWeight: 600 }}>
            ⭐ Үнэлгээ:
          </span>
          {[
            { id: "all", label: "Бүгд" },
            { id: "9", label: "★ 9+" },
            { id: "8", label: "★ 8+" },
            { id: "7", label: "★ 7+" },
            { id: "6", label: "★ 6+" },
            { id: "5", label: "★ 5+" },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`kat-year-pill${discoverMinRating === opt.id ? " active" : ""}`}
              onClick={() =>
                setDiscoverMinRating((prev) =>
                  opt.id !== "all" && prev === opt.id ? "all" : opt.id,
                )
              }
            >
              {opt.label}
            </button>
          ))}
          {(discoverYear !== "all" ||
            discoverMinRating !== "all" ||
            mediaTypeFilter !== "all" ||
            minEpisodeFilter !== "all") && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setDiscoverYear("all");
                setDiscoverMinRating("all");
                setMediaTypeFilter("all");
                setMinEpisodeFilter("all");
              }}
              style={{ padding: "3px 8px", fontSize: 11.5 }}
            >
              ✕ Цэвэрлэх
            </button>
          )}
        </div>

        {((hasMovieInRaw && hasTvInRaw) ||
          mediaTypeFilter !== "all" ||
          hasTvInRaw) && (
          <div
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              paddingTop: 6,
              borderTop: "1px solid rgba(255, 255, 255, 0.06)",
            }}
          >
            {((hasMovieInRaw && hasTvInRaw) || mediaTypeFilter !== "all") && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  flexWrap: "wrap",
                }}
              >
                <span
                  style={{
                    fontSize: 11.5,
                    color: "var(--text3)",
                    fontWeight: 600,
                  }}
                >
                  🎞️ Төрөл:
                </span>
                {[
                  { id: "all", label: "Бүгд" },
                  { id: "movie", label: "🎬 Кино" },
                  { id: "tv", label: "📺 Цуврал" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`kat-year-pill${mediaTypeFilter === opt.id ? " active" : ""}`}
                    onClick={() => {
                      const next =
                        opt.id !== "all" && mediaTypeFilter === opt.id
                          ? "all"
                          : opt.id;
                      setMediaTypeFilter(next);
                      if (next === "movie") setMinEpisodeFilter("all");
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {hasTvInRaw && mediaTypeFilter !== "movie" && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  flexWrap: "wrap",
                }}
              >
                <span
                  style={{
                    fontSize: 11.5,
                    color: "var(--text3)",
                    fontWeight: 600,
                  }}
                >
                  📺 Анги:
                </span>
                {EPISODE_FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`kat-year-pill${minEpisodeFilter === opt.id ? " active" : ""}`}
                    onClick={() =>
                      setMinEpisodeFilter((prev) =>
                        opt.id !== "all" && prev === opt.id ? "all" : opt.id,
                      )
                    }
                  >
                    {opt.label}
                  </button>
                ))}
                {minEpisodeFilter !== "all" && pendingEpisodeCount > 0 && (
                  <span style={{ fontSize: 11, color: "var(--text3)" }}>
                    ⏳ {pendingEpisodeCount} анги шалгаж байна…
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky Bulk Selection Bar */}
      <div
        style={{
          position: selectedMap.size > 0 ? "sticky" : "static",
          top: 10,
          zIndex: 20,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 14,
          padding: "9px 13px",
          borderRadius: 10,
          background:
            selectedMap.size > 0
              ? "rgba(18, 36, 28, 0.96)"
              : "var(--surface2)",
          backdropFilter: selectedMap.size > 0 ? "blur(8px)" : undefined,
          boxShadow:
            selectedMap.size > 0 ? "0 6px 20px rgba(0, 0, 0, 0.35)" : undefined,
          border:
            selectedMap.size > 0
              ? "1px solid rgba(72, 199, 116, 0.55)"
              : "1px solid var(--border)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => selectFirstN(20)}
            disabled={bulkAdding || unaddedVisibleCount === 0}
            style={{ padding: "4px 10px", fontSize: 12 }}
            title="Харагдаж буй нэмээгүй эхний 20-г сонгох"
          >
            ☑ +20 сонгох
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => selectFirstN(50)}
            disabled={bulkAdding || unaddedVisibleCount === 0}
            style={{ padding: "4px 10px", fontSize: 12 }}
            title="Харагдаж буй нэмээгүй эхний 50-г сонгох"
          >
            ☑ +50 сонгох
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={selectAllVisible}
            disabled={bulkAdding || unaddedVisibleCount === 0}
            style={{ padding: "4px 10px", fontSize: 12 }}
          >
            ☑ Бүгдийг сонгох ({unaddedVisibleCount})
          </button>
          {selectedMap.size > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={clearSelection}
              disabled={bulkAdding}
              style={{ padding: "4px 10px", fontSize: 12 }}
            >
              ✕ Цэвэрлэх ({selectedMap.size})
            </button>
          )}
          {bulkProgress && (
            <span style={{ fontSize: 12.5, color: "#6ee7b7", fontWeight: 600 }}>
              ⏳ ({bulkProgress.current}/{bulkProgress.total}) {bulkProgress.label}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
            title="Картын хэмжээ өөрчлөх"
          >
            <span style={{ fontSize: 11.5, color: "var(--text3)", fontWeight: 600 }}>
              🖼️ Хэмжээ:
            </span>
            {CARD_SIZE_PRESETS.map((sz) => (
              <button
                key={sz.id}
                type="button"
                className={`kat-year-pill${cardSize === sz.id ? " active" : ""}`}
                onClick={() => handleChangeCardSize(sz.id)}
              >
                {sz.label}
              </button>
            ))}
          </div>

          {selectedMap.size > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleBulkAddSelected}
              style={{
                padding: "7px 15px",
                fontSize: 12.5,
                fontWeight: 700,
                background: bulkAdding
                  ? "#d97706"
                  : "linear-gradient(135deg, #10b981, #059669)",
                border: "none",
              }}
            >
              {bulkAdding
                ? "⏹ Зогсоох"
                : publishImmediatelyOnAdd
                  ? `➕ Сонгосон ${selectedMap.size} киног сайтад нэмэх`
                  : `🙈 Сонгосон ${selectedMap.size} киног нооргоор нэмэх`}
            </button>
          )}
        </div>
      </div>

      {/* Results Grid */}
      {isBusyList ? (
        <div style={{ color: "var(--text3)", fontSize: 14, padding: "24px 0" }}>
          TMDB сангаас ачааллаж байна…
        </div>
      ) : displayList.length === 0 ? (
        <div
          style={{
            color: "var(--text3)",
            fontSize: 14,
            padding: "24px 0",
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span>
            {minEpisodeFilter !== "all" && pendingEpisodeCount > 0
              ? `⏳ ${minEpisodeFilter}+ ангитай цувралуудыг шалгаж байна… (${pendingEpisodeCount} үлдсэн)`
              : query.trim()
                ? `«${query}» хайлтаар${
                    discoverYear !== "all" || discoverMinRating !== "all"
                      ? ` (${[
                          discoverYear !== "all"
                            ? formatYearFilterLabel(discoverYear)
                            : null,
                          discoverMinRating !== "all"
                            ? formatRatingFilterLabel(discoverMinRating)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(", ")})`
                      : ""
                  } илэрц олдсонгүй.`
                : discoverYear !== "all" ||
                    discoverMinRating !== "all" ||
                    mediaTypeFilter !== "all" ||
                    minEpisodeFilter !== "all"
                  ? `${[
                      discoverYear !== "all"
                        ? formatYearFilterLabel(discoverYear)
                        : null,
                      discoverMinRating !== "all"
                        ? formatRatingFilterLabel(discoverMinRating)
                        : null,
                      mediaTypeFilter === "movie"
                        ? "Зөвхөн кино"
                        : mediaTypeFilter === "tv"
                          ? "Зөвхөн цуврал"
                          : null,
                      minEpisodeFilter !== "all"
                        ? `${minEpisodeFilter}+ ангитай`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")} шүүлтээр илэрц олдсонгүй.`
                  : "Одоогийн шүүлтээр нэмээгүй кино үлдсэнгүй."}
          </span>
          {(discoverYear !== "all" ||
            discoverMinRating !== "all" ||
            mediaTypeFilter !== "all" ||
            minEpisodeFilter !== "all") && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setDiscoverYear("all");
                setDiscoverMinRating("all");
                setMediaTypeFilter("all");
                setMinEpisodeFilter("all");
              }}
              style={{ padding: "4px 10px", fontSize: 12 }}
            >
              Шүүлт цэвэрлэх
            </button>
          )}
          {!query.trim() && hasMoreDiscover && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={loadingMoreDiscover}
              onClick={() =>
                fetchDiscoverBatch(activePresetObj, {
                  reset: false,
                  batchMultiplier: 1,
                  currentMeta: discoverMeta,
                })
              }
              style={{ padding: "5px 12px", fontSize: 12 }}
            >
              {loadingMoreDiscover ? "⏳ Ачаалж байна…" : "⬇️ Дараагийн 60-г ачаалах"}
            </button>
          )}
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fill, minmax(${cardSizeObj.minWidth}px, 1fr))`,
            gap: cardSizeObj.id === "lg" ? 16 : 14,
          }}
        >
          {displayList.map((item) => {
            const mt = item.media_type === "tv" ? "tv" : "movie";
            const key = getCatalogItemKey({ ...item, media_type: mt });
            const existingEntry = catalogMap.get(key);
            const isAdded = Boolean(existingEntry);
            const isHiddenAdded = isAdded && isCatalogItemHidden(existingEntry);
            const isSelected = selectedMap.has(key);
            const isQuickBusy = quickAddingKey === key;
            const epInfo =
              mt === "tv" ? episodeCounts[`tv-${item.id}`] : null;
            const poster = imgUrl(
              existingEntry?.poster_path || item.poster_path,
              cardSizeObj.posterSize,
            );
            const title =
              existingEntry?.customTitle || item.title || item.name;
            const year = (
              item.release_date ||
              item.first_air_date ||
              ""
            ).slice(0, 4);
            const voteAvg = Number(item.vote_average) || 0;
            const ratingColor =
              voteAvg >= 7.5
                ? "#4ade80"
                : voteAvg >= 6
                  ? "#facc15"
                  : "#cbd5e1";

            return (
              <div
                key={key}
                onClick={() => {
                  if (!bulkAdding && !isAdded) {
                    toggleSelectItem({ ...item, media_type: mt });
                  }
                }}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  height: "100%",
                  background: isSelected
                    ? "rgba(16, 185, 129, 0.14)"
                    : isAdded
                      ? isHiddenAdded
                        ? "rgba(245, 158, 11, 0.06)"
                        : "rgba(16, 185, 129, 0.05)"
                      : "var(--surface2)",
                  border: isAdded
                    ? isHiddenAdded
                      ? "1px dashed rgba(245, 158, 11, 0.65)"
                      : "1px solid rgba(72, 199, 116, 0.55)"
                    : isSelected
                      ? "1px solid rgba(16, 185, 129, 0.85)"
                      : "1px solid var(--border)",
                  borderRadius: 10,
                  padding: 8,
                  position: "relative",
                  cursor: !bulkAdding && !isAdded ? "pointer" : "default",
                  transition: "border-color 0.15s, background 0.15s",
                }}
              >
                <div
                  style={{
                    position: "relative",
                    borderRadius: 7,
                    overflow: "hidden",
                    background: "var(--surface3)",
                  }}
                >
                  {poster ? (
                    <img
                      src={poster}
                      alt={title}
                      loading="lazy"
                      style={{
                        width: "100%",
                        aspectRatio: "2 / 3",
                        objectFit: "cover",
                        display: "block",
                        opacity: isAdded ? 0.72 : 1,
                        transition: "opacity 0.15s",
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: "100%",
                        aspectRatio: "2 / 3",
                        background: "var(--surface3)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 36,
                        opacity: isAdded ? 0.72 : 1,
                      }}
                    >
                      🎬
                    </div>
                  )}

                  {/* Bottom scrim for legible poster badges */}
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background:
                        "linear-gradient(to top, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.12) 34%, transparent 60%)",
                      pointerEvents: "none",
                    }}
                  />

                  {/* Top-left: Rating pill */}
                  {voteAvg > 0 && (
                    <span
                      style={{
                        position: "absolute",
                        top: 6,
                        left: 6,
                        zIndex: 2,
                        fontSize: 11,
                        fontWeight: 700,
                        color: ratingColor,
                        background: "rgba(0, 0, 0, 0.76)",
                        backdropFilter: "blur(4px)",
                        border: "1px solid rgba(255, 255, 255, 0.14)",
                        padding: "2px 6px",
                        borderRadius: 5,
                        pointerEvents: "none",
                      }}
                    >
                      ★ {voteAvg.toFixed(1)}
                    </span>
                  )}

                  {/* Top-right: Added status pill OR Selection checkbox */}
                  {isAdded ? (
                    <span
                      style={{
                        position: "absolute",
                        top: 6,
                        right: 6,
                        zIndex: 2,
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: isHiddenAdded ? "#fde68a" : "#6ee7b7",
                        background: isHiddenAdded
                          ? "rgba(120, 53, 15, 0.88)"
                          : "rgba(6, 78, 59, 0.88)",
                        backdropFilter: "blur(4px)",
                        border: isHiddenAdded
                          ? "1px solid rgba(245, 158, 11, 0.65)"
                          : "1px solid rgba(16, 185, 129, 0.65)",
                        padding: "2px 7px",
                        borderRadius: 5,
                        pointerEvents: "none",
                      }}
                    >
                      {isHiddenAdded ? "🙈 Ноорог" : "✓ Сайтад"}
                    </span>
                  ) : (
                    <label
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        position: "absolute",
                        top: 6,
                        right: 6,
                        zIndex: 2,
                        display: "flex",
                        padding: 4,
                        borderRadius: 6,
                        background: isSelected
                          ? "rgba(16, 185, 129, 0.88)"
                          : "rgba(0, 0, 0, 0.68)",
                        border: isSelected
                          ? "1px solid rgba(110, 231, 183, 0.85)"
                          : "1px solid rgba(255, 255, 255, 0.18)",
                        cursor: "pointer",
                      }}
                      title="Олноор нэмэхэд сонгох"
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={bulkAdding}
                        onChange={() =>
                          toggleSelectItem({ ...item, media_type: mt })
                        }
                        style={{
                          width: 16,
                          height: 16,
                          margin: 0,
                          accentColor: "#10b981",
                        }}
                      />
                    </label>
                  )}

                  {/* Bottom-left: TV episode count OR Movie pill */}
                  {mt === "tv" ? (
                    (epInfo || (apiKey && /^\d+$/.test(String(item.id)))) && (
                      <span
                        title={
                          epInfo
                            ? epInfo.episodes > 0
                              ? `${epInfo.episodes} анги${epInfo.seasons > 1 ? ` · ${epInfo.seasons} улирал` : ""}`
                              : "Ангийн тоо TMDB дээр бүртгэлгүй"
                            : "Ангийн тоог ачаалж байна…"
                        }
                        style={{
                          position: "absolute",
                          left: 6,
                          bottom: 6,
                          zIndex: 2,
                          fontSize: 11,
                          fontWeight: 700,
                          color: "#fff",
                          background: "rgba(0, 0, 0, 0.78)",
                          backdropFilter: "blur(4px)",
                          border: "1px solid rgba(255, 255, 255, 0.2)",
                          padding: "2px 7px",
                          borderRadius: 5,
                          pointerEvents: "none",
                        }}
                      >
                        {epInfo
                          ? epInfo.episodes > 0
                            ? `📺 ${epInfo.episodes} анги${epInfo.seasons > 1 ? ` · ${epInfo.seasons} ул` : ""}`
                            : "📺 ? анги"
                          : "📺 …"}
                      </span>
                    )
                  ) : (
                    <span
                      style={{
                        position: "absolute",
                        left: 6,
                        bottom: 6,
                        zIndex: 2,
                        fontSize: 11,
                        fontWeight: 700,
                        color: "#e2e8f0",
                        background: "rgba(0, 0, 0, 0.75)",
                        backdropFilter: "blur(4px)",
                        border: "1px solid rgba(255, 255, 255, 0.18)",
                        padding: "2px 7px",
                        borderRadius: 5,
                        pointerEvents: "none",
                      }}
                    >
                      🎬 Кино
                    </span>
                  )}

                  {/* Bottom-right: Quick Preview button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPreviewItem({ ...item, media_type: mt });
                    }}
                    title="Дэлгэрэнгүй урьдчилан харах"
                    aria-label={`${title} урьдчилан харах`}
                    style={{
                      position: "absolute",
                      right: 6,
                      bottom: 6,
                      zIndex: 2,
                      width: 26,
                      height: 26,
                      borderRadius: 6,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12.5,
                      color: "#fff",
                      background: "rgba(0, 0, 0, 0.76)",
                      backdropFilter: "blur(4px)",
                      border: "1px solid rgba(255, 255, 255, 0.22)",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    ℹ️
                  </button>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    flex: 1,
                    minWidth: 0,
                    gap: 5,
                  }}
                >
                  <div
                    style={{
                      fontSize: cardSizeObj.id === "lg" ? 14 : 13,
                      fontWeight: 700,
                      color: "var(--text)",
                      lineHeight: 1.3,
                      minHeight: "2.6em",
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                    title={title}
                  >
                    {title}
                  </div>
                  <div
                    style={{
                      fontSize: 11.5,
                      color: "var(--text3)",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    <span>{year || "—"}</span>
                    <span style={{ color: "var(--red)", fontWeight: 600 }}>
                      {mt === "tv" ? "Цуврал" : "Кино"}
                    </span>
                    {(item.adult ||
                      item._presetCategory === "hentai" ||
                      item._presetCategory === "adult") && (
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: "#fca5a5",
                          background: "rgba(229, 9, 20, 0.2)",
                          border: "1px solid rgba(229, 9, 20, 0.45)",
                          padding: "0 5px",
                          borderRadius: 4,
                        }}
                      >
                        18+
                      </span>
                    )}
                    {item.original_language && (
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 600,
                          color: "var(--text3)",
                          textTransform: "uppercase",
                        }}
                      >
                        {item.original_language}
                      </span>
                    )}
                  </div>

                  {isAdded ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        display: "flex",
                        gap: 6,
                        marginTop: "auto",
                        paddingTop: 4,
                        alignItems: "center",
                        flexWrap: "nowrap",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const hiddenNow = isCatalogItemHidden(existingEntry);
                          setAdminItemSiteVisibility(mt, item.id, hiddenNow);
                          onToast?.(
                            hiddenNow
                              ? `👁 «${title}» сайт дээр шууд харагддаг боллоо!`
                              : `🙈 «${title}» сайтаас нуугдлаа`,
                          );
                        }}
                        title={
                          isHiddenAdded
                            ? "Дарж сайт дээр шууд харагддаг болгох"
                            : "Дарж сайтаас нуух"
                        }
                        style={{
                          flex: 1,
                          minWidth: 0,
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: isHiddenAdded ? "#fbbf24" : "#6ee7b7",
                          background: isHiddenAdded
                            ? "rgba(245, 158, 11, 0.18)"
                            : "rgba(72,199,116,0.16)",
                          border: isHiddenAdded
                            ? "1px solid rgba(245, 158, 11, 0.45)"
                            : "1px solid rgba(72,199,116,0.35)",
                          padding: "5px 8px",
                          borderRadius: 6,
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {isHiddenAdded ? "🙈 Нуусан" : "👁 Сайтад ил"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => onOpenModal?.({ ...item, media_type: mt })}
                        title="Админ студиэр засах"
                        style={{
                          flexShrink: 0,
                          padding: "5px 9px",
                          fontSize: 11.5,
                          whiteSpace: "nowrap",
                          justifyContent: "center",
                        }}
                      >
                        {cardSizeObj.id === "sm" ? "⚙️" : "⚙️ Засах"}
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        display: "flex",
                        gap: 6,
                        marginTop: "auto",
                        paddingTop: 4,
                        flexWrap: "nowrap",
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={Boolean(quickAddingKey) || bulkAdding}
                        onClick={() =>
                          handleQuickAdd({ ...item, media_type: mt })
                        }
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: "5px 8px",
                          fontSize: 11.5,
                          fontWeight: 700,
                          justifyContent: "center",
                          whiteSpace: "nowrap",
                          background: publishImmediatelyOnAdd
                            ? "linear-gradient(135deg, #10b981, #059669)"
                            : "linear-gradient(135deg, #d97706, #b45309)",
                          border: "none",
                        }}
                        title={
                          publishImmediatelyOnAdd
                            ? "Ангиллыг автоматаар тааруулаад сайтад шууд нэмэх"
                            : "Сайтаас нуусан (ноорог) төлөвтэйгөөр каталогт нэмэх"
                        }
                      >
                        {isQuickBusy
                          ? "⏳…"
                          : publishImmediatelyOnAdd
                            ? "⚡ Шууд"
                            : "🙈 Ноорог"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          onOpenModal?.({ ...item, media_type: mt })
                        }
                        style={{
                          flexShrink: 0,
                          padding: "5px 9px",
                          fontSize: 11.5,
                          whiteSpace: "nowrap",
                        }}
                        title="Ангилал, постер, хадмал тохируулж нэмэх"
                      >
                        ⚙️
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom Load More Bar (Discover or Search) */}
      {!isBusyList && !query.trim() && displayList.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            flexWrap: "wrap",
            marginTop: 20,
            paddingTop: 16,
            borderTop: "1px solid var(--border)",
          }}
        >
          <span style={{ fontSize: 12.5, color: "var(--text3)" }}>
            Харагдаж буй: <strong style={{ color: "var(--text)" }}>{displayList.length}</strong>
            {discoverMeta.totalResults > 0 && (
              <> / TMDB нийт {discoverMeta.totalResults.toLocaleString()}</>
            )}
          </span>
          {hasMoreDiscover ? (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={loadingMoreDiscover}
                onClick={() =>
                  fetchDiscoverBatch(activePresetObj, {
                    reset: false,
                    batchMultiplier: 1,
                    currentMeta: discoverMeta,
                  })
                }
                style={{ padding: "8px 18px", fontSize: 13 }}
              >
                {loadingMoreDiscover
                  ? "⏳ Ачаалж байна…"
                  : "⬇️ Илүү ачаалах (+60)"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={loadingMoreDiscover}
                onClick={() =>
                  fetchDiscoverBatch(activePresetObj, {
                    reset: false,
                    batchMultiplier: 2,
                    currentMeta: discoverMeta,
                  })
                }
                style={{ padding: "8px 14px", fontSize: 12.5 }}
              >
                ⚡ +120 ачаалах
              </button>
            </>
          ) : (
            <span style={{ fontSize: 12, color: "var(--text3)" }}>
              ✓ Бүх илэрц ачаалагдлаа
            </span>
          )}
        </div>
      )}

      {!isBusyList &&
        query.trim() &&
        !directLookupActive &&
        searchPage < searchTotalPages && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              marginTop: 20,
              paddingTop: 16,
              borderTop: "1px solid var(--border)",
            }}
          >
            <span style={{ fontSize: 12.5, color: "var(--text3)" }}>
              Хайлт: {searchResults.length} / {searchTotalResults.toLocaleString()}
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loadingMoreSearch}
              onClick={handleLoadMoreSearch}
              style={{ padding: "8px 18px", fontSize: 13 }}
            >
              {loadingMoreSearch
                ? "⏳ Ачаалж байна…"
                : "⬇️ Илүү хайлтын илэрц ачаалах"}
            </button>
          </div>
        )}

      {/* Quick Preview Modal */}
      {previewItem &&
        (() => {
          const pMt = previewItem.media_type === "tv" ? "tv" : "movie";
          const pKey = getCatalogItemKey({ ...previewItem, media_type: pMt });
          const pExisting = catalogMap.get(pKey);
          const pIsAdded = Boolean(pExisting);
          const pIsHidden = pIsAdded && isCatalogItemHidden(pExisting);
          const pIsSelected = selectedMap.has(pKey);
          const pIsBusy = quickAddingKey === pKey;
          const pDetail = previewDetails || previewItem;
          const pTitle =
            pExisting?.customTitle ||
            pDetail.title ||
            pDetail.name ||
            previewItem.title ||
            previewItem.name ||
            `#${previewItem.id}`;
          const pOrigTitle =
            pDetail.original_title ||
            pDetail.original_name ||
            previewItem.original_title ||
            previewItem.original_name ||
            "";
          const pYear = (
            pDetail.release_date ||
            pDetail.first_air_date ||
            previewItem.release_date ||
            previewItem.first_air_date ||
            ""
          ).slice(0, 4);
          const pPoster = imgUrl(
            pExisting?.poster_path ||
              pDetail.poster_path ||
              previewItem.poster_path,
            "w500",
          );
          const pBackdrop = imgUrl(
            pExisting?.backdrop_path ||
              pDetail.backdrop_path ||
              previewItem.backdrop_path,
            "w780",
          );
          const pEpInfo =
            pMt === "tv"
              ? episodeCounts[`tv-${previewItem.id}`] ||
                (Number.isFinite(pDetail.number_of_episodes)
                  ? {
                      episodes: Number(pDetail.number_of_episodes) || 0,
                      seasons: Number(pDetail.number_of_seasons) || 0,
                    }
                  : null)
              : null;
          const pRuntime =
            pMt === "movie" ? Number(pDetail.runtime) || 0 : 0;
          const pVote = Number(pDetail.vote_average ?? previewItem.vote_average) || 0;
          const pVoteCount =
            Number(pDetail.vote_count ?? previewItem.vote_count) || 0;
          const pOverview = (
            pExisting?.customOverview ||
            pDetail.overview ||
            previewItem.overview ||
            ""
          ).trim();
          const pGenres = Array.isArray(previewDetails?.genres)
            ? previewDetails.genres
            : [];
          const pIdx = displayList.findIndex(
            (it) =>
              getCatalogItemKey({
                ...it,
                media_type: it.media_type === "tv" ? "tv" : "movie",
              }) === pKey,
          );
          const hasPrev = pIdx > 0;
          const hasNext = pIdx >= 0 && pIdx < displayList.length - 1;
          const goToIdx = (nextIdx) => {
            const target = displayList[nextIdx];
            if (!target) return;
            setPreviewItem({
              ...target,
              media_type: target.media_type === "tv" ? "tv" : "movie",
            });
          };

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={pTitle}
              onClick={() => setPreviewItem(null)}
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 1200,
                background: "rgba(0, 0, 0, 0.78)",
                backdropFilter: "blur(6px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 16,
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: "min(760px, 94vw)",
                  maxHeight: "90vh",
                  overflowY: "auto",
                  borderRadius: 14,
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  boxShadow: "0 20px 60px rgba(0, 0, 0, 0.6)",
                  position: "relative",
                }}
              >
                {/* Header strip with optional subtle backdrop */}
                <div
                  style={{
                    position: "relative",
                    padding: "12px 16px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    borderBottom: "1px solid var(--border)",
                    background: pBackdrop
                      ? `linear-gradient(to right, rgba(15, 17, 23, 0.92), rgba(15, 17, 23, 0.78)), url(${pBackdrop}) center/cover`
                      : "var(--surface2)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!hasPrev}
                      onClick={() => goToIdx(pIdx - 1)}
                      style={{ padding: "4px 9px", fontSize: 12 }}
                      title="Өмнөх карт (←)"
                    >
                      ← Өмнөх
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!hasNext}
                      onClick={() => goToIdx(pIdx + 1)}
                      style={{ padding: "4px 9px", fontSize: 12 }}
                      title="Дараагийн карт (→)"
                    >
                      Дараах →
                    </button>
                    {pIdx >= 0 && (
                      <span style={{ fontSize: 11.5, color: "var(--text3)" }}>
                        {pIdx + 1} / {displayList.length}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setPreviewItem(null)}
                    style={{ padding: "4px 10px", fontSize: 13 }}
                    title="Хаах (Esc)"
                  >
                    ✕
                  </button>
                </div>

                {/* Body */}
                <div
                  style={{
                    display: "flex",
                    gap: 18,
                    padding: 18,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ width: 200, flexShrink: 0 }}>
                    {pPoster ? (
                      <img
                        src={pPoster}
                        alt={pTitle}
                        style={{
                          width: "100%",
                          aspectRatio: "2 / 3",
                          objectFit: "cover",
                          borderRadius: 10,
                          display: "block",
                          background: "var(--surface3)",
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: "100%",
                          aspectRatio: "2 / 3",
                          borderRadius: 10,
                          background: "var(--surface3)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 44,
                        }}
                      >
                        🎬
                      </div>
                    )}
                  </div>

                  <div
                    style={{
                      flex: "1 1 300px",
                      minWidth: 0,
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                    }}
                  >
                    <div>
                      <div
                        style={{
                          fontSize: 19,
                          fontWeight: 800,
                          color: "var(--text)",
                          lineHeight: 1.25,
                        }}
                      >
                        {pTitle}
                      </div>
                      {pOrigTitle && pOrigTitle !== pTitle && (
                        <div
                          style={{
                            fontSize: 12.5,
                            color: "var(--text3)",
                            marginTop: 3,
                          }}
                        >
                          {pOrigTitle}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                        fontSize: 12.5,
                        color: "var(--text2)",
                      }}
                    >
                      {pYear && <span>📅 {pYear}</span>}
                      <span style={{ color: "var(--red)", fontWeight: 700 }}>
                        {pMt === "tv" ? "📺 Цуврал" : "🎬 Кино"}
                      </span>
                      {pMt === "tv" && pEpInfo && pEpInfo.episodes > 0 && (
                        <span
                          style={{
                            background: "rgba(255, 255, 255, 0.08)",
                            padding: "2px 8px",
                            borderRadius: 5,
                            fontWeight: 700,
                            color: "#fff",
                          }}
                        >
                          {pEpInfo.episodes} анги
                          {pEpInfo.seasons > 1
                            ? ` · ${pEpInfo.seasons} улирал`
                            : ""}
                        </span>
                      )}
                      {pRuntime > 0 && <span>⏱ {pRuntime} мин</span>}
                      {pVote > 0 && (
                        <span style={{ color: "#facc15", fontWeight: 700 }}>
                          ★ {pVote.toFixed(1)}
                          {pVoteCount > 0 ? ` (${pVoteCount.toLocaleString()})` : ""}
                        </span>
                      )}
                      {(previewItem.adult ||
                        previewItem._presetCategory === "hentai" ||
                        previewItem._presetCategory === "adult") && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            color: "#fca5a5",
                            background: "rgba(229, 9, 20, 0.22)",
                            border: "1px solid rgba(229, 9, 20, 0.48)",
                            padding: "1px 6px",
                            borderRadius: 4,
                          }}
                        >
                          18+
                        </span>
                      )}
                      {pIsAdded && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: pIsHidden ? "#fbbf24" : "#6ee7b7",
                            background: pIsHidden
                              ? "rgba(245, 158, 11, 0.16)"
                              : "rgba(16, 185, 129, 0.16)",
                            border: pIsHidden
                              ? "1px solid rgba(245, 158, 11, 0.45)"
                              : "1px solid rgba(16, 185, 129, 0.45)",
                            padding: "1px 7px",
                            borderRadius: 5,
                          }}
                        >
                          {pIsHidden ? "🙈 Ноорог (Нуусан)" : "✓ Сайтад ил"}
                        </span>
                      )}
                    </div>

                    {pGenres.length > 0 && (
                      <div
                        style={{
                          display: "flex",
                          gap: 6,
                          flexWrap: "wrap",
                        }}
                      >
                        {pGenres.map((g) => (
                          <span
                            key={g.id || g.name}
                            style={{
                              fontSize: 11.5,
                              color: "var(--text2)",
                              background: "var(--surface2)",
                              border: "1px solid var(--border)",
                              padding: "2px 8px",
                              borderRadius: 999,
                            }}
                          >
                            {g.name}
                          </span>
                        ))}
                      </div>
                    )}

                    <div
                      style={{
                        fontSize: 13,
                        lineHeight: 1.55,
                        color: "var(--text2)",
                        maxHeight: 170,
                        overflowY: "auto",
                        background: "var(--surface2)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        padding: "10px 12px",
                      }}
                    >
                      {pOverview ? (
                        pOverview
                      ) : loadingPreviewDetails ? (
                        <span style={{ color: "var(--text3)" }}>
                          ⏳ Дэлгэрэнгүй мэдээлэл ачаалж байна…
                        </span>
                      ) : (
                        <span style={{ color: "var(--text3)" }}>
                          Тайлбар TMDB дээр байхгүй байна.
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                        marginTop: "auto",
                        paddingTop: 6,
                      }}
                    >
                      {pIsAdded ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => {
                              const hiddenNow = isCatalogItemHidden(pExisting);
                              setAdminItemSiteVisibility(
                                pMt,
                                previewItem.id,
                                hiddenNow,
                              );
                              onToast?.(
                                hiddenNow
                                  ? `👁 «${pTitle}» сайт дээр шууд харагддаг боллоо!`
                                  : `🙈 «${pTitle}» сайтаас нуугдлаа`,
                              );
                            }}
                          >
                            {pIsHidden ? "👁 Сайтад гаргах" : "🙈 Сайтаас нуух"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => {
                              setPreviewItem(null);
                              onOpenModal?.({ ...previewItem, media_type: pMt });
                            }}
                          >
                            ⚙️ Админ студиэр засах
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={Boolean(quickAddingKey) || bulkAdding}
                            onClick={() =>
                              handleQuickAdd({
                                ...previewItem,
                                media_type: pMt,
                              })
                            }
                            style={{
                              background: publishImmediatelyOnAdd
                                ? "linear-gradient(135deg, #10b981, #059669)"
                                : "linear-gradient(135deg, #d97706, #b45309)",
                              border: "none",
                            }}
                          >
                            {pIsBusy
                              ? "⏳ Нэмж байна…"
                              : publishImmediatelyOnAdd
                                ? "⚡ Шууд сайтад нэмэх"
                                : "🙈 Нооргоор нэмэх"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={bulkAdding}
                            onClick={() =>
                              toggleSelectItem({
                                ...previewItem,
                                media_type: pMt,
                              })
                            }
                          >
                            {pIsSelected ? "✓ Сонгосон" : "☑ Олноор сонгох"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => {
                              setPreviewItem(null);
                              onOpenModal?.({ ...previewItem, media_type: pMt });
                            }}
                          >
                            ⚙️ Студиэр тохируулах
                          </button>
                        </>
                      )}
                      {/^\d+$/.test(String(previewItem.id)) && (
                        <a
                          href={`https://www.themoviedb.org/${pMt}/${previewItem.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-ghost"
                          style={{ marginLeft: "auto", fontSize: 12 }}
                        >
                          ↗ TMDB
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
