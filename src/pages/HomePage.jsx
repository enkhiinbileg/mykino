import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import MediaCard from "../components/MediaCard";
import TrendingCarousel from "../components/TrendingCarousel";
import {
  PlayIcon,
  StarIcon,
  BookmarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FacebookIcon,
  ExternalLinkIcon,
  SocialIcon,
} from "../components/Icons";
import { FACEBOOK_PAGE_URL, openSocialLink } from "../utils/socialLinks";
import { imgUrl, tmdbFetch } from "../utils/api";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";
import {
  ADMIN_CATEGORIES,
  HENTAI_GENRES,
  HENTAI_NAV_GENRES,
  ADULT_MOVIE_CATEGORY_ID,
  ADULT_MOVIE_GENRES,
  KINO_CATEGORY_ID,
  KINO_GENRES,
  getHentaiGenreById,
  getItemHentaiGenres,
  getAdultMovieGenreById,
  getItemAdultMovieGenres,
  isAdultMovieCategoryId,
  getKinoGenreById,
  getItemKinoGenres,
  isKinoCategoryId,
  hasHentaiGenreAssigned,
  autoTagAndSaveHentaiCatalogItem,
  isHentaiOnlyMode,
  getPublicAdminCatalog,
  buildAdminCatalogMap,
  filterItemsToAdminCatalog,
  ensureAdminCatalogSynced,
  hasCompletedInitialCatalogSync,
  getAvailableYearBuckets,
  filterItemsByYear,
  formatYearFilterLabel,
  filterItemsByRating,
  formatRatingFilterLabel,
  RATING_FILTER_OPTIONS,
  isAdultCatalogItem,
  isAdultMovieCatalogItem,
  isAdminMovieCatalogItem,
  isHentaiCatalogItem,
  isAnimeCatalogItem,
  canCurrentUserAccessAnime,
  canCurrentUserAccessAdminMovies,
} from "../utils/adminCatalog";
import { isSupabaseReady } from "../utils/supabase";
import { getMongolSubsManifest } from "../utils/mongolSubtitles";
import {
  getCachedMediaMetadata,
  pickPreferredMongolianText,
} from "../utils/aiSubtitleTranslator";
import {
  getProgressKey,
  normalizeProgressPercent,
} from "../utils/watchProgress";

const KNOWN_CATEGORY_IDS = new Set(ADMIN_CATEGORIES.map((c) => c.id));

function getRecentHistoryItems(history, count = 5) {
  if (!history || history.length === 0) return [];
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const recent = history
    .filter((h) => h.watchedAt && h.watchedAt > thirtyDaysAgo)
    .sort((a, b) => b.watchedAt - a.watchedAt);

  const seen = new Set();
  const unique = [];
  for (const item of recent) {
    const key = `${item.media_type || "movie"}_${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    if (unique.length >= count) break;
  }
  return unique;
}

function formatHentaiGenreHeading(genre) {
  if (!genre) return "";
  return String(genre.label || genre.shortLabel || "").trim();
}

export default function HomePage({
  loading = false,
  onSelect,
  progress = {},
  inProgress = [],
  offline,
  onRetry,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  history = [],
  apiKey,
  isSaved = null,
  onToggleSave = null,
  activeCategory = "all",
  onSelectCategory,
  onOpenAdmin = null,
  onOpenSocial = null,
  canAccessAnime = undefined,
  canAccessAdminMovies = undefined,
}) {
  const [animeAccessState, setAnimeAccessState] = useState(() =>
    canCurrentUserAccessAnime(),
  );
  const [adminMoviesAccessState, setAdminMoviesAccessState] = useState(() =>
    canCurrentUserAccessAdminMovies(),
  );
  const allowAnime =
    canAccessAnime !== undefined ? Boolean(canAccessAnime) : animeAccessState;
  const allowAdminMovies =
    canAccessAdminMovies !== undefined
      ? Boolean(canAccessAdminMovies)
      : adminMoviesAccessState;
  const [recommendedItems, setRecommendedItems] = useState([]);
  const [adminItems, setAdminItems] = useState(() =>
    getPublicAdminCatalog(null, { allowAnime, allowAdminMovies }),
  );
  const [syncingCatalog, setSyncingCatalog] = useState(
    () =>
      getPublicAdminCatalog(null, { allowAnime, allowAdminMovies }).length ===
        0 &&
      !hasCompletedInitialCatalogSync() &&
      isSupabaseReady(),
  );
  const [onlyMongolSubs, setOnlyMongolSubs] = useState(false);
  const [selectedYear, setSelectedYear] = useState("all");
  const [selectedMinRating, setSelectedMinRating] = useState("all");
  const [sortBy, setSortBy] = useState("recent"); // "recent" | "rating" | "title"
  const [animeTypeFilter, setAnimeTypeFilter] = useState("all"); // "all" | "tv" | "movie"
  const [adultTypeFilter, setAdultTypeFilter] = useState("all"); // "all" | "movie" | "tv"
  const [kinoTypeFilter, setKinoTypeFilter] = useState("all"); // "all" | "movie" | "tv"
  const [heroSlideIdx, setHeroSlideIdx] = useState(0);
  const [heroHovered, setHeroHovered] = useState(false);
  const [catGridQuery, setCatGridQuery] = useState("");
  const [quickAutoTagging, setQuickAutoTagging] = useState(false);
  const [quickAutoTagProgress, setQuickAutoTagProgress] = useState(null);
  const [subManifest, setSubManifest] = useState(() => getMongolSubsManifest());
  const [hentaiConfirmed, setHentaiConfirmed] = useState(() => {
    try {
      return sessionStorage.getItem("streambert_hentaiAgeConfirmed") === "1";
    } catch {
      return false;
    }
  });

  const confirmHentaiAge = useCallback(() => {
    setHentaiConfirmed(true);
    try {
      sessionStorage.setItem("streambert_hentaiAgeConfirmed", "1");
    } catch {}
  }, []);

  useEffect(() => {
    const syncSubs = () => setSubManifest(getMongolSubsManifest());
    window.addEventListener("streambert:mongol-subs-changed", syncSubs);
    return () =>
      window.removeEventListener("streambert:mongol-subs-changed", syncSubs);
  }, []);

  const [metaTick, setMetaTick] = useState(0);
  const genreRailRef = useRef(null);
  const [genreRailEdges, setGenreRailEdges] = useState({
    left: false,
    right: false,
  });

  const syncGenreRailEdges = useCallback(() => {
    const el = genreRailRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const nextLeft = el.scrollLeft > 4;
    const nextRight = maxScroll > 4 && el.scrollLeft < maxScroll - 4;
    setGenreRailEdges((prev) =>
      prev.left === nextLeft && prev.right === nextRight
        ? prev
        : { left: nextLeft, right: nextRight },
    );
  }, []);

  const scrollGenreRailBy = useCallback((dir) => {
    const el = genreRailRef.current;
    if (!el) return;
    const step = Math.max(240, Math.round((el.clientWidth || 360) * 0.65));
    if (typeof el.scrollBy === "function") {
      el.scrollBy({ left: dir * step, behavior: "smooth" });
    } else {
      el.scrollLeft += dir * step;
    }
  }, []);

  useEffect(() => {
    const syncAdmin = () => {
      const nextAllow =
        canAccessAnime !== undefined
          ? Boolean(canAccessAnime)
          : canCurrentUserAccessAnime();
      const nextAllowAdminMovies =
        canAccessAdminMovies !== undefined
          ? Boolean(canAccessAdminMovies)
          : canCurrentUserAccessAdminMovies();
      setAnimeAccessState(canCurrentUserAccessAnime());
      setAdminMoviesAccessState(canCurrentUserAccessAdminMovies());
      setAdminItems(
        getPublicAdminCatalog(null, {
          allowAnime: nextAllow,
          allowAdminMovies: nextAllowAdminMovies,
        }),
      );
    };
    const syncMeta = () => setMetaTick((n) => n + 1);
    syncAdmin();
    window.addEventListener("streambert:admin-catalog-changed", syncAdmin);
    window.addEventListener("streambert:anime-access-changed", syncAdmin);
    window.addEventListener("streambert:admin-access-changed", syncAdmin);
    window.addEventListener("streambert:media-meta-changed", syncMeta);
    window.addEventListener("streambert:hentai-categories-changed", syncMeta);
    if (!hasCompletedInitialCatalogSync() && isSupabaseReady()) {
      ensureAdminCatalogSynced().finally(() => {
        syncAdmin();
        setSyncingCatalog(false);
      });
    } else {
      setSyncingCatalog(false);
    }
    return () => {
      window.removeEventListener("streambert:admin-catalog-changed", syncAdmin);
      window.removeEventListener("streambert:anime-access-changed", syncAdmin);
      window.removeEventListener("streambert:admin-access-changed", syncAdmin);
      window.removeEventListener("streambert:media-meta-changed", syncMeta);
      window.removeEventListener(
        "streambert:hentai-categories-changed",
        syncMeta,
      );
    };
  }, [canAccessAnime, canAccessAdminMovies]);

  useEffect(() => {
    if (activeCategory !== "anime" && animeTypeFilter !== "all") {
      setAnimeTypeFilter("all");
    }
    if (!isAdultMovieCategoryId(activeCategory) && adultTypeFilter !== "all") {
      setAdultTypeFilter("all");
    }
    if (!isKinoCategoryId(activeCategory) && kinoTypeFilter !== "all") {
      setKinoTypeFilter("all");
    }
  }, [activeCategory, animeTypeFilter, adultTypeFilter, kinoTypeFilter]);

  const isLoading = Boolean(loading || syncingCatalog);

  const adminCatalogMap = useMemo(
    () => buildAdminCatalogMap(adminItems, { allowAnime, allowAdminMovies }),
    [adminItems, allowAnime, allowAdminMovies],
  );

  const visibleInProgress = useMemo(
    () =>
      filterItemsToAdminCatalog(inProgress, adminCatalogMap, {
        allowAnime,
        allowAdminMovies,
      }),
    [inProgress, adminCatalogMap, allowAnime, allowAdminMovies],
  );

  const visibleHistory = useMemo(
    () =>
      filterItemsToAdminCatalog(history, adminCatalogMap, {
        allowAnime,
        allowAdminMovies,
      }),
    [history, adminCatalogMap, allowAnime, allowAdminMovies],
  );

  const subbedTitleKeys = useMemo(() => {
    const keys = new Set();
    for (const subKey of Object.keys(subManifest || {})) {
      if (subKey.startsWith("movie_")) {
        keys.add(subKey);
      } else {
        const m = subKey.match(/^tv_(\d+)_/);
        if (m) keys.add(`tv_${m[1]}`);
      }
    }
    return keys;
  }, [subManifest]);

  const hentaiOnly = isHentaiOnlyMode();
  const isAnimeView = Boolean(allowAnime && activeCategory === "anime");
  const isAdultMovieView = isAdultMovieCategoryId(activeCategory);
  const isKinoView = Boolean(
    allowAdminMovies && isKinoCategoryId(activeCategory),
  );
  const activeAdultGenre = useMemo(
    () => (isAdultMovieView ? getAdultMovieGenreById(activeCategory) : null),
    [isAdultMovieView, activeCategory],
  );
  const activeKinoGenre = useMemo(
    () => (isKinoView ? getKinoGenreById(activeCategory) : null),
    [isKinoView, activeCategory],
  );
  const activeHentaiGenre = useMemo(
    () =>
      hentaiOnly && !isAnimeView && !isAdultMovieView && !isKinoView
        ? getHentaiGenreById(activeCategory)
        : null,
    [hentaiOnly, isAnimeView, isAdultMovieView, isKinoView, activeCategory],
  );

  const yearBuckets = useMemo(() => {
    const source = isAnimeView
      ? adminItems.filter((a) => isAnimeCatalogItem(a))
      : isKinoView
        ? activeKinoGenre
          ? adminItems.filter((a) => {
              if (!isAdminMovieCatalogItem(a)) return false;
              const cats = a.categories || [];
              if (cats.includes(activeKinoGenre.id)) return true;
              if (activeKinoGenre.id === "kino_kdrama" && cats.includes("kdrama")) {
                return true;
              }
              if (
                activeKinoGenre.id === "kino_series" &&
                (cats.includes("series") ||
                  (a.media_type || (a.first_air_date ? "tv" : "movie")) === "tv")
              ) {
                return true;
              }
              return false;
            })
          : adminItems.filter((a) => isAdminMovieCatalogItem(a))
      : isAdultMovieView
        ? activeAdultGenre
          ? adminItems.filter(
              (a) =>
                isAdultMovieCatalogItem(a) &&
                (a.categories || []).includes(activeAdultGenre.id),
            )
          : adminItems.filter((a) => isAdultMovieCatalogItem(a))
        : hentaiOnly
          ? activeHentaiGenre
            ? adminItems.filter(
                (a) =>
                  isHentaiCatalogItem(a) &&
                  (a.categories || []).includes(activeHentaiGenre.id),
              )
            : adminItems.filter((a) => isHentaiCatalogItem(a))
          : activeCategory === "hentai"
            ? adminItems.filter((a) => isHentaiCatalogItem(a))
            : adminItems.filter(
                (a) => !isAdultCatalogItem(a) && !isAnimeCatalogItem(a),
              );
    return getAvailableYearBuckets(source);
  }, [
    adminItems,
    activeCategory,
    hentaiOnly,
    isAnimeView,
    isKinoView,
    activeKinoGenre,
    isAdultMovieView,
    activeAdultGenre,
    activeHentaiGenre,
  ]);

  const filterSubItems = useCallback(
    (list) => {
      let out = list || [];
      if (selectedYear && selectedYear !== "all") {
        out = filterItemsByYear(out, selectedYear);
      }
      if (selectedMinRating && selectedMinRating !== "all") {
        out = filterItemsByRating(out, selectedMinRating);
      }
      if (onlyMongolSubs) {
        out = out.filter((item) => {
          if (!item?.id) return false;
          const mt = item.media_type || (item.first_air_date ? "tv" : "movie");
          return subbedTitleKeys.has(`${mt}_${item.id}`);
        });
      }
      return out;
    },
    [selectedYear, selectedMinRating, onlyMongolSubs, subbedTitleKeys],
  );

  // All catalog items for batch ratings fetch
  const allItems = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const item of [...visibleInProgress, ...adminItems]) {
      if (!item?.id) continue;
      const mt = item.media_type === "tv" ? "tv" : "movie";
      const key = `${mt}_${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...item, media_type: mt });
    }
    return out;
  }, [visibleInProgress, adminItems]);

  const { ratingsMap, ageLimitSetting } = useRatings(allItems);

  const isAdultTab =
    !hentaiOnly && (activeCategory === "hentai" || isAdultMovieView);
  const isHentaiBlockedByAgeLimit =
    ageLimitSetting !== null &&
    ageLimitSetting !== undefined &&
    ageLimitSetting < 18;
  const showHentaiGate =
    isAdultTab && (isHentaiBlockedByAgeLimit || !hentaiConfirmed);

  const itemRestricted = useCallback(
    (item) =>
      isRestricted(getRatingForItem(item, ratingsMap).minAge, ageLimitSetting),
    [ratingsMap, ageLimitSetting],
  );

  const enrichedRatingsMap = useMemo(() => {
    const out = {};
    for (const [k, v] of Object.entries(ratingsMap)) {
      out[k] = { ...v, restricted: isRestricted(v.minAge, ageLimitSetting) };
    }
    return out;
  }, [ratingsMap, ageLimitSetting]);

  const filteredRecommendedItems = useMemo(() => {
    if (hentaiOnly) return [];
    return filterItemsToAdminCatalog(recommendedItems, adminCatalogMap, {
      allowAnime,
      allowAdminMovies,
    }).filter(
      (item) =>
        !itemRestricted(item) &&
        !isAdultCatalogItem(item) &&
        !isAnimeCatalogItem(item),
    );
  }, [
    hentaiOnly,
    recommendedItems,
    adminCatalogMap,
    allowAnime,
    allowAdminMovies,
    itemRestricted,
  ]);

  // Fetch personalised recommendations from recent history, strictly limited to site-added titles
  useEffect(() => {
    if (
      hentaiOnly ||
      !apiKey ||
      offline ||
      visibleHistory.length === 0 ||
      adminItems.length <= 1
    ) {
      setRecommendedItems([]);
      return;
    }
    const sources = getRecentHistoryItems(visibleHistory, 5);
    if (sources.length === 0) return;

    const watchedIds = new Set(
      visibleHistory.map((h) => `${h.media_type || "movie"}_${h.id}`),
    );

    let cancelled = false;
    const fetches = sources.map((source) => {
      const type = source.media_type === "tv" ? "tv" : "movie";
      return tmdbFetch(`/${type}/${source.id}/recommendations`, apiKey)
        .then((data) => {
          const results = (data.results || []).map((i) => ({
            ...i,
            media_type: type,
          }));
          if (results.length > 0) return results;
          return tmdbFetch(`/${type}/${source.id}/similar`, apiKey).then((d) =>
            (d.results || []).map((i) => ({ ...i, media_type: type })),
          );
        })
        .catch(() => []);
    });

    Promise.all(fetches)
      .then((arrays) => {
        if (cancelled) return;
        const merged = [];
        const maxLen = Math.max(...arrays.map((a) => a.length), 0);
        for (let i = 0; i < maxLen; i++) {
          for (const arr of arrays) {
            if (arr[i]) merged.push(arr[i]);
          }
        }
        const seen = new Set();
        const deduped = [];
        for (const item of merged) {
          const key = `${item.media_type}_${item.id}`;
          if (seen.has(key) || watchedIds.has(key)) continue;
          const adminMatch = adminCatalogMap.get(key);
          if (!adminMatch) continue;
          seen.add(key);
          deduped.push(adminMatch);
          if (deduped.length >= 20) break;
        }
        setRecommendedItems(deduped);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [apiKey, offline, visibleHistory.length, adminItems.length, adminCatalogMap]);

  // Strict admin-catalog category lists (no unadded TMDB titles)
  const nonAdultAdminItems = useMemo(
    () =>
      adminItems.filter(
        (a) => !isAdultCatalogItem(a) && !isAnimeCatalogItem(a),
      ),
    [adminItems],
  );

  const adminFeaturedItems = useMemo(
    () =>
      adminItems.filter((a) => {
        if (isAnimeCatalogItem(a)) return false;
        if (isAdultCatalogItem(a)) {
          return (a.categories || []).includes("featured");
        }
        return (
          !a.categories ||
          a.categories.length === 0 ||
          a.categories.includes("featured") ||
          !a.categories.some((c) => KNOWN_CATEGORY_IDS.has(c))
        );
      }),
    [adminItems],
  );

  const adminKdramaItems = useMemo(
    () =>
      adminItems.filter(
        (a) => !isAnimeCatalogItem(a) && (a.categories || []).includes("kdrama"),
      ),
    [adminItems],
  );
  const adminMovieItems = useMemo(
    () =>
      adminItems.filter(
        (a) => !isAnimeCatalogItem(a) && (a.categories || []).includes("movies"),
      ),
    [adminItems],
  );
  const adminSeriesItems = useMemo(
    () =>
      adminItems.filter(
        (a) => !isAnimeCatalogItem(a) && (a.categories || []).includes("series"),
      ),
    [adminItems],
  );
  const adminCdramaItems = useMemo(
    () =>
      adminItems.filter(
        (a) => !isAnimeCatalogItem(a) && (a.categories || []).includes("cdrama"),
      ),
    [adminItems],
  );
  const adminJdramaItems = useMemo(
    () =>
      adminItems.filter(
        (a) => !isAnimeCatalogItem(a) && (a.categories || []).includes("jdrama"),
      ),
    [adminItems],
  );
  const adminTop10Items = useMemo(
    () =>
      adminItems.filter(
        (a) => !isAnimeCatalogItem(a) && (a.categories || []).includes("top10"),
      ),
    [adminItems],
  );
  const adminHentaiItems = useMemo(
    () => adminItems.filter((a) => isHentaiCatalogItem(a)),
    [adminItems],
  );
  const adminAdultItems = useMemo(
    () => adminItems.filter((a) => isAdultMovieCatalogItem(a)),
    [adminItems],
  );
  const adultGenreItemsMap = useMemo(() => {
    const map = new Map();
    for (const genre of ADULT_MOVIE_GENRES) {
      map.set(
        genre.id,
        adminAdultItems.filter((a) => (a.categories || []).includes(genre.id)),
      );
    }
    return map;
  }, [adminAdultItems]);
  const adultFeaturedItems = useMemo(
    () =>
      adminAdultItems.filter(
        (a) => a.isHero || (a.categories || []).includes("featured"),
      ),
    [adminAdultItems],
  );
  const adultMovieOnlyItems = useMemo(
    () =>
      adminAdultItems.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "movie",
      ),
    [adminAdultItems],
  );
  const adultSeriesOnlyItems = useMemo(
    () =>
      adminAdultItems.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "tv",
      ),
    [adminAdultItems],
  );
  const adultSubbedCount = useMemo(
    () =>
      adminAdultItems.filter((item) => {
        const mt = item.media_type || (item.first_air_date ? "tv" : "movie");
        return subbedTitleKeys.has(`${mt}_${item.id}`);
      }).length,
    [adminAdultItems, subbedTitleKeys],
  );
  const activeAdultPool = useMemo(() => {
    const base = activeAdultGenre
      ? adultGenreItemsMap.get(activeAdultGenre.id) || []
      : adminAdultItems;
    if (adultTypeFilter === "movie") {
      return base.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "movie",
      );
    }
    if (adultTypeFilter === "tv") {
      return base.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "tv",
      );
    }
    return base;
  }, [activeAdultGenre, adultGenreItemsMap, adminAdultItems, adultTypeFilter]);
  const adultInProgress = useMemo(
    () => visibleInProgress.filter((i) => isAdultMovieCatalogItem(i)),
    [visibleInProgress],
  );
  const orderedAdultHomeGenres = useMemo(
    () =>
      ADULT_MOVIE_GENRES.filter(
        (g) => (adultGenreItemsMap.get(g.id) || []).length > 0,
      ).sort(
        (a, b) =>
          (adultGenreItemsMap.get(b.id) || []).length -
          (adultGenreItemsMap.get(a.id) || []).length,
      ),
    [adultGenreItemsMap],
  );
  const adminKinoItems = useMemo(
    () =>
      allowAdminMovies
        ? adminItems.filter((a) => isAdminMovieCatalogItem(a))
        : [],
    [adminItems, allowAdminMovies],
  );
  const kinoGenreItemsMap = useMemo(() => {
    const map = new Map();
    for (const genre of KINO_GENRES) {
      map.set(
        genre.id,
        adminKinoItems.filter((a) => {
          const cats = a.categories || [];
          if (cats.includes(genre.id)) return true;
          if (genre.id === "kino_kdrama" && cats.includes("kdrama")) return true;
          if (
            genre.id === "kino_series" &&
            (cats.includes("series") ||
              (a.media_type || (a.first_air_date ? "tv" : "movie")) === "tv")
          ) {
            return true;
          }
          return false;
        }),
      );
    }
    return map;
  }, [adminKinoItems]);
  const kinoFeaturedItems = useMemo(
    () =>
      adminKinoItems.filter(
        (a) => a.isHero || (a.categories || []).includes("featured"),
      ),
    [adminKinoItems],
  );
  const kinoMovieOnlyItems = useMemo(
    () =>
      adminKinoItems.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "movie",
      ),
    [adminKinoItems],
  );
  const kinoSeriesOnlyItems = useMemo(
    () =>
      adminKinoItems.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "tv",
      ),
    [adminKinoItems],
  );
  const kinoSubbedCount = useMemo(
    () =>
      adminKinoItems.filter((item) => {
        const mt = item.media_type || (item.first_air_date ? "tv" : "movie");
        return subbedTitleKeys.has(`${mt}_${item.id}`);
      }).length,
    [adminKinoItems, subbedTitleKeys],
  );
  const activeKinoPool = useMemo(() => {
    const base = activeKinoGenre
      ? kinoGenreItemsMap.get(activeKinoGenre.id) || []
      : adminKinoItems;
    if (kinoTypeFilter === "movie") {
      return base.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "movie",
      );
    }
    if (kinoTypeFilter === "tv") {
      return base.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "tv",
      );
    }
    return base;
  }, [activeKinoGenre, kinoGenreItemsMap, adminKinoItems, kinoTypeFilter]);
  const kinoInProgress = useMemo(
    () => visibleInProgress.filter((i) => isAdminMovieCatalogItem(i)),
    [visibleInProgress],
  );
  const orderedKinoHomeGenres = useMemo(
    () =>
      KINO_GENRES.filter(
        (g) => (kinoGenreItemsMap.get(g.id) || []).length > 0,
      ).sort(
        (a, b) =>
          (kinoGenreItemsMap.get(b.id) || []).length -
          (kinoGenreItemsMap.get(a.id) || []).length,
      ),
    [kinoGenreItemsMap],
  );
  const adminAnimeItems = useMemo(
    () => (allowAnime ? adminItems.filter((a) => isAnimeCatalogItem(a)) : []),
    [adminItems, allowAnime],
  );
  const animeFeaturedItems = useMemo(
    () =>
      adminAnimeItems.filter(
        (a) => a.isHero || (a.categories || []).includes("featured"),
      ),
    [adminAnimeItems],
  );
  const animeSeriesItems = useMemo(
    () =>
      adminAnimeItems.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "tv",
      ),
    [adminAnimeItems],
  );
  const animeMovieItems = useMemo(
    () =>
      adminAnimeItems.filter(
        (a) => (a.media_type || (a.first_air_date ? "tv" : "movie")) === "movie",
      ),
    [adminAnimeItems],
  );
  const animeSubbedCount = useMemo(
    () =>
      adminAnimeItems.filter((item) => {
        const mt = item.media_type || (item.first_air_date ? "tv" : "movie");
        return subbedTitleKeys.has(`${mt}_${item.id}`);
      }).length,
    [adminAnimeItems, subbedTitleKeys],
  );
  const activeAnimePool = useMemo(() => {
    if (animeTypeFilter === "tv") return animeSeriesItems;
    if (animeTypeFilter === "movie") return animeMovieItems;
    return adminAnimeItems;
  }, [animeTypeFilter, adminAnimeItems, animeSeriesItems, animeMovieItems]);
  const animeInProgress = useMemo(
    () => visibleInProgress.filter((i) => isAnimeCatalogItem(i)),
    [visibleInProgress],
  );
  const hentaiInProgress = useMemo(
    () => visibleInProgress.filter((i) => isHentaiCatalogItem(i)),
    [visibleInProgress],
  );

  const hentaiFeaturedItems = useMemo(
    () =>
      adminHentaiItems.filter((a) => (a.categories || []).includes("featured")),
    [adminHentaiItems],
  );

  const hentaiGenreItemsMap = useMemo(() => {
    const map = new Map();
    for (const genre of HENTAI_GENRES) {
      map.set(
        genre.id,
        adminHentaiItems.filter((a) => {
          const cats = a.categories || [];
          if (cats.includes(genre.id)) return true;
          if (genre.id === "hentai_vanilla" && cats.includes("hentai_romance")) {
            return true;
          }
          return false;
        }),
      );
    }
    return map;
  }, [adminHentaiItems]);

  const isCategoriesView =
    hentaiOnly &&
    !isAdultMovieView &&
    !isKinoView &&
    activeCategory === "categories";
  const isCatalogAllView =
    hentaiOnly &&
    !isAdultMovieView &&
    !isKinoView &&
    activeCategory === "catalog";

  const orderedRailGenres = useMemo(() => {
    const populated = HENTAI_GENRES.filter(
      (g) => (hentaiGenreItemsMap.get(g.id) || []).length > 0,
    ).sort(
      (a, b) =>
        (hentaiGenreItemsMap.get(b.id) || []).length -
        (hentaiGenreItemsMap.get(a.id) || []).length,
    );
    const seen = new Set();
    const out = [];
    const push = (g) => {
      if (!g || seen.has(g.id)) return;
      seen.add(g.id);
      out.push(g);
    };
    if (activeHentaiGenre) push(activeHentaiGenre);
    populated.forEach(push);
    return out.slice(0, 14);
  }, [hentaiGenreItemsMap, activeHentaiGenre]);

  useEffect(() => {
    const el = genreRailRef.current;
    if (!el) return undefined;
    syncGenreRailEdges();
    const rafId =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(syncGenreRailEdges)
        : null;
    const handleWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth + 2) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const atStart = el.scrollLeft <= 0 && e.deltaY < 0;
      const atEnd =
        el.scrollLeft >= el.scrollWidth - el.clientWidth - 1 && e.deltaY > 0;
      if (atStart || atEnd) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    window.addEventListener("resize", syncGenreRailEdges, { passive: true });
    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(syncGenreRailEdges);
      ro.observe(el);
    }
    return () => {
      if (rafId != null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      el.removeEventListener("wheel", handleWheel);
      window.removeEventListener("resize", syncGenreRailEdges);
      ro?.disconnect();
    };
  }, [
    syncGenreRailEdges,
    orderedRailGenres.length,
    activeCategory,
    metaTick,
    isLoading,
    isCategoriesView,
  ]);

  const orderedHomeRowGenres = useMemo(() => {
    return HENTAI_GENRES.filter(
      (g) => (hentaiGenreItemsMap.get(g.id) || []).length > 0,
    ).sort((a, b) => {
      const ca = (hentaiGenreItemsMap.get(a.id) || []).length;
      const cb = (hentaiGenreItemsMap.get(b.id) || []).length;
      if (cb !== ca) return cb - ca;
      return (b.featuredInNav ? 1 : 0) - (a.featuredInNav ? 1 : 0);
    });
  }, [hentaiGenreItemsMap]);

  const { populatedVisualGenres, emptyVisualGenres } = useMemo(() => {
    const q = catGridQuery.trim().toLowerCase();
    const matchesQuery = (g) => {
      if (!q) return true;
      const hay = [
        g.enLabel,
        g.label,
        g.shortLabel,
        g.subtitle,
        ...(g.keywords || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    };
    const populated = [];
    const empty = [];
    for (const g of HENTAI_GENRES) {
      if (!matchesQuery(g)) continue;
      if ((hentaiGenreItemsMap.get(g.id) || []).length > 0) {
        populated.push(g);
      } else {
        empty.push(g);
      }
    }
    populated.sort(
      (a, b) =>
        (hentaiGenreItemsMap.get(b.id) || []).length -
        (hentaiGenreItemsMap.get(a.id) || []).length,
    );
    empty.sort((a, b) =>
      (a.label || a.shortLabel).localeCompare(b.label || b.shortLabel, "mn"),
    );
    return { populatedVisualGenres: populated, emptyVisualGenres: empty };
  }, [hentaiGenreItemsMap, catGridQuery, metaTick]);

  const hentaiUncategorizedItems = useMemo(
    () => adminHentaiItems.filter((a) => !hasHentaiGenreAssigned(a)),
    [adminHentaiItems],
  );

  const handleQuickAutoTagUncategorized = useCallback(async () => {
    if (quickAutoTagging || hentaiUncategorizedItems.length === 0) return;
    setQuickAutoTagging(true);
    const targets = [...hentaiUncategorizedItems];
    try {
      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        const mt = item.media_type === "tv" ? "tv" : "movie";
        setQuickAutoTagProgress({
          current: i + 1,
          total: targets.length,
          label: item.customTitle || item.title || item.name || `#${item.id}`,
        });
        try {
          await autoTagAndSaveHentaiCatalogItem(
            { ...item, media_type: mt },
            { apiKey, saveToCatalog: true },
          );
        } catch {
          // ignore individual failure
        }
        if (i + 1 < targets.length) {
          await new Promise((r) => setTimeout(r, 380));
        }
      }
    } finally {
      setQuickAutoTagging(false);
      setQuickAutoTagProgress(null);
    }
  }, [quickAutoTagging, hentaiUncategorizedItems, apiKey]);

  const sortDisplayItems = useCallback(
    (list) => {
      if (!Array.isArray(list) || list.length <= 1 || sortBy === "recent") {
        return list || [];
      }
      if (sortBy === "rating") {
        return [...list].sort(
          (a, b) => (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0),
        );
      }
      if (sortBy === "title") {
        return [...list].sort((a, b) => {
          const ta = a.customTitle || a.title || a.name || "";
          const tb = b.customTitle || b.title || b.name || "";
          return ta.localeCompare(tb, "mn");
        });
      }
      return list;
    },
    [sortBy],
  );

  // Pick Hero Banner slides strictly from added catalog items
  const heroSlides = useMemo(() => {
    if (showHentaiGate) return [];
    if (adminItems.length === 0) return [];

    if (isAnimeView) {
      if (adminAnimeItems.length === 0) return [];
      const seen = new Set();
      const slides = [];
      const pushSlide = (item) => {
        if (!item) return;
        const key = `${item.media_type || "movie"}_${item.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        slides.push(item);
      };
      filterSubItems(adminAnimeItems.filter((a) => a.isHero)).forEach(pushSlide);
      filterSubItems(animeFeaturedItems).forEach(pushSlide);
      filterSubItems(adminAnimeItems).forEach(pushSlide);
      return slides.slice(0, 5);
    }

    if (isKinoView) {
      if (activeKinoGenre || adminKinoItems.length === 0) return [];
      const seen = new Set();
      const slides = [];
      const pushSlide = (item) => {
        if (!item) return;
        const key = `${item.media_type || "movie"}_${item.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        slides.push(item);
      };
      filterSubItems(adminKinoItems.filter((a) => a.isHero)).forEach(pushSlide);
      filterSubItems(kinoFeaturedItems).forEach(pushSlide);
      filterSubItems(adminKinoItems).forEach(pushSlide);
      return slides.slice(0, 5);
    }

    if (isAdultMovieView) {
      if (activeAdultGenre || adminAdultItems.length === 0) return [];
      const seen = new Set();
      const slides = [];
      const pushSlide = (item) => {
        if (!item) return;
        const key = `${item.media_type || "movie"}_${item.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        slides.push(item);
      };
      filterSubItems(adminAdultItems.filter((a) => a.isHero)).forEach(pushSlide);
      filterSubItems(adultFeaturedItems).forEach(pushSlide);
      filterSubItems(adminAdultItems).forEach(pushSlide);
      return slides.slice(0, 5);
    }

    if (hentaiOnly) {
      if (isCategoriesView || isCatalogAllView || activeHentaiGenre) return [];
      const seen = new Set();
      const slides = [];
      const pushSlide = (item) => {
        if (!item) return;
        const key = `${item.media_type || "movie"}_${item.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        slides.push(item);
      };
      const pinnedHeroes = filterSubItems(
        adminHentaiItems.filter((a) => a.isHero),
      );
      pinnedHeroes.forEach(pushSlide);
      filterSubItems(hentaiFeaturedItems).forEach(pushSlide);
      filterSubItems(adminHentaiItems).forEach(pushSlide);
      return slides.slice(0, 5);
    }

    const pinnedHero = adminItems.find((a) => a.isHero) || null;
    const catPoolMap = {
      all:
        adminFeaturedItems.length > 0
          ? adminFeaturedItems
          : nonAdultAdminItems,
      kdrama: adminKdramaItems,
      cdrama: adminCdramaItems,
      jdrama: adminJdramaItems,
      movies: adminMovieItems,
      series: adminSeriesItems,
      top10: adminTop10Items,
      hentai: adminHentaiItems,
      adult: adminAdultItems,
    };
    const pool = catPoolMap[activeCategory] || catPoolMap.all;
    const filteredPool = filterSubItems(pool);

    if (activeCategory === "all") {
      if (
        pinnedHero &&
        (!isAdultCatalogItem(pinnedHero) ||
          (pinnedHero.categories || []).includes("featured")) &&
        filterSubItems([pinnedHero]).length > 0
      ) {
        return [pinnedHero];
      }
      return filteredPool.slice(0, 1);
    }

    if (
      pinnedHero &&
      (pinnedHero.categories || []).includes(activeCategory) &&
      filterSubItems([pinnedHero]).length > 0
    ) {
      return [pinnedHero];
    }
    return filteredPool.slice(0, 1);
  }, [
    showHentaiGate,
    isAnimeView,
    isKinoView,
    activeKinoGenre,
    adminKinoItems,
    kinoFeaturedItems,
    isAdultMovieView,
    activeAdultGenre,
    adultFeaturedItems,
    adminAnimeItems,
    animeFeaturedItems,
    hentaiOnly,
    isCategoriesView,
    isCatalogAllView,
    activeHentaiGenre,
    hentaiFeaturedItems,
    adminItems,
    nonAdultAdminItems,
    activeCategory,
    filterSubItems,
    adminFeaturedItems,
    adminKdramaItems,
    adminCdramaItems,
    adminJdramaItems,
    adminMovieItems,
    adminSeriesItems,
    adminTop10Items,
    adminHentaiItems,
    adminAdultItems,
  ]);

  useEffect(() => {
    setHeroSlideIdx(0);
  }, [activeCategory, heroSlides.length]);

  useEffect(() => {
    if (heroSlides.length <= 1 || heroHovered) return;
    const t = setInterval(() => {
      setHeroSlideIdx((idx) => (idx + 1) % heroSlides.length);
    }, 8000);
    return () => clearInterval(t);
  }, [heroSlides.length, heroHovered]);

  const hero = heroSlides[heroSlideIdx % Math.max(1, heroSlides.length)] || null;

  // Quick-watch episode strip items strictly from added catalog items
  const quickStripItems = useMemo(() => {
    if (hentaiOnly || isAdultTab || isAnimeView || isAdultMovieView || isKinoView)
      return [];
    const safeInProgress = visibleInProgress.filter(
      (i) => !isAdultCatalogItem(i) && !isAnimeCatalogItem(i),
    );
    if (safeInProgress.length > 0) {
      return filterSubItems(safeInProgress).slice(0, 4);
    }
    const tvPool = [
      ...adminKdramaItems,
      ...adminSeriesItems,
      ...adminCdramaItems,
      ...adminJdramaItems,
      ...nonAdultAdminItems,
    ].filter((item) => {
      if (isAdultCatalogItem(item)) return false;
      const mt = item.media_type || (item.first_air_date ? "tv" : "movie");
      return mt === "tv";
    });
    const seen = new Set();
    const uniqueTv = tvPool.filter((item) => {
      const key = `tv_${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return filterSubItems(uniqueTv)
      .slice(0, 4)
      .map((item) => ({
        ...item,
        media_type: "tv",
        episode: 1,
      }));
  }, [
    hentaiOnly,
    isAdultTab,
    isAnimeView,
    isAdultMovieView,
    isKinoView,
    visibleInProgress,
    filterSubItems,
    adminKdramaItems,
    adminSeriesItems,
    adminCdramaItems,
    adminJdramaItems,
    nonAdultAdminItems,
  ]);

  const heroTypeLabel = useMemo(() => {
    if (isAnimeView) {
      return hero?.media_type === "tv"
        ? "🎌 Анимэ · Олон ангит"
        : "🎌 Анимэ · Бүрэн хэмжээний";
    }
    if (isKinoView) {
      if (activeKinoGenre) {
        return `${activeKinoGenre.emoji} Кино · ${activeKinoGenre.label}`;
      }
      if (hero) {
        const genres = getItemKinoGenres(hero);
        if (genres.length > 0) {
          return `🎬 Кино · ${genres
            .slice(0, 2)
            .map((g) => g.shortLabel || g.label)
            .join(" · ")}`;
        }
      }
      return hero?.media_type === "tv"
        ? "🎬 Кино · Олон ангит цуврал"
        : "🎬 Кино · Бүрэн хэмжээний";
    }
    if (isAdultMovieView) {
      if (activeAdultGenre) {
        return `${activeAdultGenre.emoji} 18+ Кино · ${activeAdultGenre.label}`;
      }
      if (hero) {
        const genres = getItemAdultMovieGenres(hero);
        if (genres.length > 0) {
          return `🔞 18+ Кино · ${genres
            .slice(0, 2)
            .map((g) => g.shortLabel || g.label)
            .join(" · ")}`;
        }
      }
      return hero?.media_type === "tv"
        ? "🔞 18+ Насанд хүрэгчдийн · Цуврал"
        : "🔞 18+ Насанд хүрэгчдийн · Кино";
    }
    if (hentaiOnly) {
      if (activeHentaiGenre) {
        return `${activeHentaiGenre.emoji} 18+ Хентай · ${activeHentaiGenre.label}`;
      }
      if (hero) {
        const genres = getItemHentaiGenres(hero);
        if (genres.length > 0) {
          return `🔞 18+ Хентай · ${genres
            .slice(0, 2)
            .map((g) => g.label)
            .join(" · ")}`;
        }
      }
      return "🔞 18+ · Хентай";
    }
    if (!hero) return "Эрэлттэй · Кино";
    if (activeCategory === "kdrama") return "Эрэлттэй · Солонгос драма";
    if (activeCategory === "cdrama") return "Эрэлттэй · Хятад драма";
    if (activeCategory === "jdrama") return "Эрэлттэй · Япон драма";
    if (activeCategory === "hentai") return "🔞 18+ · Хентай";
    if (activeCategory === "adult") return "🔞 18+ · Насанд хүрэгчдийн кино";
    return hero.media_type === "tv" ? "Эрэлттэй · Цуврал" : "Эрэлттэй · Кино";
  }, [
    hero,
    activeCategory,
    hentaiOnly,
    isAnimeView,
    isKinoView,
    activeKinoGenre,
    isAdultMovieView,
    activeAdultGenre,
    activeHentaiGenre,
  ]);

  const visibleCount = useMemo(() => {
    if (isAnimeView) {
      return filterSubItems(activeAnimePool).length;
    }
    if (isKinoView) {
      return filterSubItems(activeKinoPool).length;
    }
    if (isAdultMovieView) {
      return filterSubItems(activeAdultPool).length;
    }
    if (hentaiOnly) {
      if (activeHentaiGenre) {
        return filterSubItems(
          hentaiGenreItemsMap.get(activeHentaiGenre.id) || [],
        ).length;
      }
      return filterSubItems(adminHentaiItems).length;
    }
    const categoryLists = {
      all: [
        visibleInProgress.filter((i) => !isAdultCatalogItem(i)),
        adminFeaturedItems,
        adminKdramaItems,
        adminMovieItems,
        adminSeriesItems,
        adminCdramaItems,
        adminJdramaItems,
        adminTop10Items,
        filteredRecommendedItems,
      ],
      kdrama: [adminKdramaItems],
      movies: [adminMovieItems],
      series: [adminSeriesItems],
      cdrama: [adminCdramaItems],
      jdrama: [adminJdramaItems],
      top10: [adminTop10Items],
      hentai: [adminHentaiItems],
      adult: [adminAdultItems],
    };
    const lists = categoryLists[activeCategory] || categoryLists.all;
    return lists.reduce((sum, list) => sum + filterSubItems(list).length, 0);
  }, [
    isAnimeView,
    isKinoView,
    activeKinoPool,
    isAdultMovieView,
    activeAdultPool,
    activeAnimePool,
    hentaiOnly,
    activeHentaiGenre,
    hentaiGenreItemsMap,
    activeCategory,
    filterSubItems,
    visibleInProgress,
    adminFeaturedItems,
    adminKdramaItems,
    adminMovieItems,
    adminSeriesItems,
    adminCdramaItems,
    adminJdramaItems,
    adminTop10Items,
    adminHentaiItems,
    adminAdultItems,
    filteredRecommendedItems,
  ]);

  return (
    <div className="fade-in">
      {/* ── 18+ Age Gate for Hentai Section ── */}
      {!isLoading && showHentaiGate && (
        <div
          className="fade-in"
          style={{
            margin: "32px 28px 40px",
            padding: "42px 24px",
            borderRadius: 16,
            background: "var(--surface)",
            border: "1px solid rgba(229, 9, 20, 0.35)",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div style={{ fontSize: 40 }}>
            {isHentaiBlockedByAgeLimit ? "🔒" : "🔞"}
          </div>
          <div style={{ fontSize: 19, fontWeight: 700, color: "var(--text)" }}>
            {isHentaiBlockedByAgeLimit
              ? "Насны хязгаарлалт идэвхтэй байна"
              : "Насанд хүрэгчдийн хэсэг (18+)"}
          </div>
          <div
            style={{
              fontSize: 13.5,
              color: "var(--text2)",
              maxWidth: 460,
              lineHeight: 1.55,
            }}
          >
            {isHentaiBlockedByAgeLimit
              ? `Таны тохиргоонд ${ageLimitSetting}+ насны хязгаарлалт идэвхтэй байгаа тул насанд хүрэгчдийн (18+) хэсгийг хаасан байна.`
              : `Энэ хэсэг нь 18 ба түүнээс дээш насны үзэгчдэд зориулсан ${activeCategory === "adult" ? "насанд хүрэгчдийн (18+) видео" : "Хентай"} контент агуулна. Үргэлжлүүлэхийн тулд насанд хүрсэн гэдгээ баталгаажуулна уу.`}
          </div>
          <div
            style={{
              display: "flex",
              gap: 10,
              flexWrap: "wrap",
              justifyContent: "center",
              marginTop: 6,
            }}
          >
            {!isHentaiBlockedByAgeLimit && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={confirmHentaiAge}
              >
                Тийм, 18+ нас хүрсэн — Үзэх
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onSelectCategory?.("all")}
            >
              Нүүр хуудас руу буцах
            </button>
          </div>
        </div>
      )}

      {/* ── Offline ── */}
      {offline && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            minHeight: adminItems.length > 0 ? "auto" : "60vh",
            padding: adminItems.length > 0 ? "24px 20px" : undefined,
            gap: 16,
            color: "var(--text2)",
          }}
        >
          <div style={{ fontSize: 48 }}>📡</div>
          <div style={{ fontSize: 20, fontWeight: 600, color: "var(--text)" }}>
            Интернет холболт тасарсан байна
          </div>
          <div style={{ fontSize: 14, color: "var(--text3)" }}>
            Кино жагсаалт болон хайлт хийхэд интернет холболт шаардлагатай.
          </div>
          <button
            className="btn btn-primary"
            style={{ marginTop: 8 }}
            onClick={onRetry}
          >
            Дахин оролдох
          </button>
        </div>
      )}

      {!offline && isLoading && (
        <div style={{ padding: "18px 28px" }}>
          <div className="skeleton-box" style={{ height: 340, marginBottom: 24 }} />
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
              gap: 14,
            }}
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="skeleton-box"
                style={{ aspectRatio: "2 / 3" }}
              />
            ))}
          </div>
        </div>
      )}

      {/* ── Hero Banner (Only Site-Added Titles) ── */}
      {!isLoading && !isCategoriesView && !isCatalogAllView && hero && (() => {
        const heroMt =
          hero.media_type === "tv" || (!hero.media_type && hero.first_air_date)
            ? "tv"
            : "movie";
        const heroCachedMeta = getCachedMediaMetadata(heroMt, hero.id);
        const heroDisplayTitle = pickPreferredMongolianText(
          hero.customTitle,
          heroCachedMeta?.title,
          hero.title,
          hero.name,
        );
        const heroDisplayOverview = pickPreferredMongolianText(
          hero.customOverview,
          heroCachedMeta?.overview,
          hero.overview,
        );
        const heroGenres = isKinoView
          ? getItemKinoGenres(hero).slice(0, 3)
          : isAdultMovieView
            ? getItemAdultMovieGenres(hero).slice(0, 3)
            : hentaiOnly && !isAnimeView
              ? getItemHentaiGenres(hero).slice(0, 3)
              : [];
        const heroSaved = typeof isSaved === "function" ? isSaved(hero) : false;
        const heroSubbed = Boolean(
          subManifest[
            heroMt === "tv" ? `tv_${hero.id}_s1e1` : `movie_${hero.id}`
          ],
        );
        const heroYear = (hero.release_date || hero.first_air_date || "").slice(
          0,
          4,
        );
        return (
          <div
            className="hero"
            onMouseEnter={() => setHeroHovered(true)}
            onMouseLeave={() => setHeroHovered(false)}
          >
            <div
              className="hero-bg"
              style={{
                backgroundImage: `url(${imgUrl(hero.backdrop_path || hero.poster_path, "w1280")})`,
              }}
            />
            <div className="hero-gradient" />
            <div className="hero-content-wrap">
              <div className="hero-content">
                {(!hentaiOnly || isAnimeView || isAdultMovieView || isKinoView) &&
                  heroTypeLabel && (
                  <div className="hero-type">{heroTypeLabel}</div>
                )}
                <h1 className="hero-title">{heroDisplayTitle}</h1>
                <div className="hero-meta">
                  {hero.vote_average > 0 && (
                    <span className="hero-rating">
                      <StarIcon /> {Number(hero.vote_average).toFixed(1)}
                    </span>
                  )}
                  {heroYear && <span>{heroYear}</span>}
                  {heroSubbed && (
                    <span className="hero-sub-pill">MN ХАДМАЛ</span>
                  )}
                  {heroGenres.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className="hero-genre-chip"
                      onClick={() => onSelectCategory?.(g.id)}
                    >
                      {g.shortLabel}
                    </button>
                  ))}
                </div>
                {heroDisplayOverview && (
                  <div className="hero-overview">{heroDisplayOverview}</div>
                )}
                <div className="hero-actions">
                  <button
                    type="button"
                    className="btn btn-primary hero-btn-play"
                    onClick={() => onSelect(hero)}
                  >
                    <PlayIcon /> Шууд үзэх
                  </button>
                  {onToggleSave && (
                    <button
                      type="button"
                      className={`btn btn-secondary hero-btn-save${heroSaved ? " is-saved" : ""}`}
                      onClick={() => onToggleSave(hero)}
                    >
                      <BookmarkIcon filled={heroSaved} />
                      {heroSaved ? "Хадгалсан" : "Хадгалах"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost hero-btn-info"
                    onClick={() => onSelect(hero)}
                  >
                    Дэлгэрэнгүй
                  </button>
                </div>
              </div>

              {heroSlides.length > 1 && (
                <div className="hero-slider-controls" aria-label="Онцлох слайд">
                  <button
                    type="button"
                    className="hero-slide-arrow"
                    onClick={() =>
                      setHeroSlideIdx(
                        (idx) => (idx - 1 + heroSlides.length) % heroSlides.length,
                      )
                    }
                    aria-label="Өмнөх"
                  >
                    <ChevronLeftIcon size={16} />
                  </button>
                  <div className="hero-slide-dots">
                    {heroSlides.map((s, idx) => (
                      <button
                        key={`${s.media_type || "m"}_${s.id}`}
                        type="button"
                        className={`hero-slide-dot${idx === heroSlideIdx ? " active" : ""}`}
                        onClick={() => setHeroSlideIdx(idx)}
                        aria-label={`Слайд ${idx + 1}`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="hero-slide-arrow"
                    onClick={() =>
                      setHeroSlideIdx((idx) => (idx + 1) % heroSlides.length)
                    }
                    aria-label="Дараах"
                  >
                    <ChevronRightIcon size={16} />
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── KATDRAMA Quick-Watch Episode Strip ── */}
      {!isLoading && quickStripItems.length > 0 && (
        <div className="kat-quick-strip">
          {quickStripItems.map((item) => {
            const title = item.customTitle || item.title || item.name;
            const epNum = item.episode || 1;
            const isTv = item.media_type === "tv";
            const pk = item._pk || getProgressKey(item);
            const pct = normalizeProgressPercent(
              (pk ? progress?.[pk] : 0) || item._progress || 0,
            );
            return (
              <div
                key={`quick_${pk || `${item.media_type || "tv"}_${item.id}`}`}
                className="kat-quick-card"
                onClick={() => onSelect(item)}
              >
                <div className="kat-quick-left">
                  <span className="kat-quick-play">▶</span>
                  <span className="kat-quick-title">
                    {title}{" "}
                    <span className="kat-quick-ep">
                      {isTv ? `• ${epNum}-р анги` : "• Кино"}
                      {pct > 0 ? ` · ${pct}%` : ""}
                    </span>
                  </span>
                </div>
                <span className="kat-quick-action">Үзэх ›</span>
                {pct > 0 && (
                  <div className="kat-quick-progress">
                    <div
                      className="kat-quick-progress-fill"
                      style={{ width: `${Math.max(3, Math.min(pct, 100))}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Private Admin-Granted Anime Section ── */}
      {!isLoading && isAnimeView && (
        <section
          className="kat-anime-section"
          aria-label="Анимэ хэсэг"
        >
          <div className="kat-genre-bar-wrap" role="region" aria-label="Анимэ шүүлтүүр">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
                marginBottom: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="kat-cats-page-back"
                  onClick={() => onSelectCategory?.("all")}
                >
                  ← Нүүр
                </button>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h2
                    style={{
                      margin: 0,
                      fontSize: 19,
                      fontWeight: 800,
                      color: "#fff",
                      letterSpacing: "-0.01em",
                    }}
                  >
                    🎌 Анимэ
                  </h2>
                  <span className="kat-badge-anime">🔒 Тусгай эрх</span>
                  <span style={{ fontSize: 12.5, color: "var(--text3)", fontWeight: 600 }}>
                    {filterSubItems(activeAnimePool).length} контент
                  </span>
                </div>
              </div>
              {onOpenAdmin && (
                <button
                  type="button"
                  className="kat-cats-page-back"
                  onClick={() => onOpenAdmin({ initialPreset: "anime_all" })}
                  title="Админ самбараас шинэ анимэ нэмэх"
                >
                  ➕ Анимэ нэмэх
                </button>
              )}
            </div>

            {adminAnimeItems.length > 0 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {[
                    { id: "all", label: "Бүгд", count: adminAnimeItems.length },
                    { id: "tv", label: "Олон ангит", count: animeSeriesItems.length },
                    { id: "movie", label: "Кино", count: animeMovieItems.length },
                  ].map((tab) => {
                    const active = animeTypeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        className={`kat-genre-pill${active ? " active" : ""}`}
                        style={
                          active
                            ? {
                                borderColor: "#818cf8",
                                background: "rgba(99, 102, 241, 0.24)",
                                color: "#fff",
                              }
                            : undefined
                        }
                        onClick={() => setAnimeTypeFilter(tab.id)}
                      >
                        <span>{tab.label}</span>
                        <span className="kat-genre-pill-count">{tab.count}</span>
                      </button>
                    );
                  })}
                  {animeSubbedCount > 0 && (
                    <button
                      type="button"
                      className={`kat-genre-pill${onlyMongolSubs ? " active" : ""}`}
                      style={
                        onlyMongolSubs
                          ? {
                              borderColor: "#3ecf8e",
                              background: "rgba(62, 207, 142, 0.2)",
                              color: "#fff",
                            }
                          : undefined
                      }
                      onClick={() => setOnlyMongolSubs((v) => !v)}
                    >
                      <span>🇲🇳 Монгол хадмалтай</span>
                      <span className="kat-genre-pill-count">{animeSubbedCount}</span>
                    </button>
                  )}
                </div>

                <div className="kat-genre-filters">
                  <div className="kat-sort-group" role="group" aria-label="Эрэмбэлэх">
                    {[
                      { id: "recent", label: "Шинэ" },
                      { id: "rating", label: "Үнэлгээ" },
                      { id: "title", label: "А–Я" },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`kat-sort-btn${sortBy === opt.id ? " active" : ""}`}
                        onClick={() => setSortBy(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {yearBuckets.years.length > 0 && (
                    <select
                      aria-label="Оноор шүүх"
                      className={`kat-year-select kat-pill-select${selectedYear !== "all" ? " active" : ""}`}
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(e.target.value)}
                    >
                      <option value="all">Бүх он</option>
                      {yearBuckets.years.map((y) => (
                        <option key={y} value={y}>
                          {y} он
                        </option>
                      ))}
                      {yearBuckets.decades.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    aria-label="Үнэлгээгээр шүүх"
                    className={`kat-year-select kat-pill-select${selectedMinRating !== "all" ? " active" : ""}`}
                    value={selectedMinRating}
                    onChange={(e) => setSelectedMinRating(e.target.value)}
                  >
                    {RATING_FILTER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {(onlyMongolSubs ||
                    selectedYear !== "all" ||
                    selectedMinRating !== "all" ||
                    animeTypeFilter !== "all" ||
                    sortBy !== "recent") && (
                    <button
                      type="button"
                      className="kat-genre-filter-clear"
                      onClick={() => {
                        setOnlyMongolSubs(false);
                        setSelectedYear("all");
                        setSelectedMinRating("all");
                        setAnimeTypeFilter("all");
                        setSortBy("recent");
                      }}
                    >
                      ✕ Цэвэрлэх
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {animeTypeFilter === "all" &&
            filterSubItems(animeInProgress).length > 0 && (
              <TrendingCarousel
                items={filterSubItems(animeInProgress)}
                title="Үргэлжлүүлэн үзэх"
                onSelect={onSelect}
                ratingsMap={enrichedRatingsMap}
                progressMap={progress}
                continueWatching={true}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
                isSaved={isSaved}
                onToggleSave={onToggleSave}
              />
            )}

          {animeTypeFilter === "all" &&
            sortBy === "recent" &&
            !onlyMongolSubs &&
            selectedYear === "all" &&
            selectedMinRating === "all" &&
            animeFeaturedItems.length > 0 && (
              <TrendingCarousel
                items={animeFeaturedItems}
                title="Онцлох Анимэ"
                onSelect={onSelect}
                ratingsMap={enrichedRatingsMap}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
                isSaved={isSaved}
                onToggleSave={onToggleSave}
              />
            )}

          {filterSubItems(activeAnimePool).length > 0 && (
            <TrendingCarousel
              items={sortDisplayItems(filterSubItems(activeAnimePool))}
              title={
                animeTypeFilter === "tv"
                  ? "Олон ангит Анимэ"
                  : animeTypeFilter === "movie"
                    ? "Бүрэн хэмжээний Анимэ"
                    : "Бүх Анимэ"
              }
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
              watched={watched}
              onMarkWatched={onMarkWatched}
              onMarkUnwatched={onMarkUnwatched}
              isSaved={isSaved}
              onToggleSave={onToggleSave}
              defaultExpanded={true}
            />
          )}
        </section>
      )}

      {/* ── Dedicated Adult Movies (18+ Кино) Section ── */}
      {!isLoading && isAdultMovieView && !showHentaiGate && (
        <section
          className="kat-adult-section"
          aria-label="Насанд хүрэгчдийн кино хэсэг"
        >
          <div
            className="kat-genre-bar-wrap kat-adult-bar-wrap"
            role="region"
            aria-label="18+ Кино ангилал ба шүүлтүүр"
          >
            <div className="kat-adult-header-row">
              <div className="kat-adult-header-left">
                <button
                  type="button"
                  className="kat-cats-page-back"
                  onClick={() =>
                    onSelectCategory?.(
                      activeAdultGenre ? ADULT_MOVIE_CATEGORY_ID : "all",
                    )
                  }
                >
                  {activeAdultGenre ? "← Бүх 18+ Кино" : "← Нүүр"}
                </button>
                <div className="kat-adult-title-group">
                  <h2 className="kat-adult-title">
                    {activeAdultGenre
                      ? `${activeAdultGenre.emoji} ${activeAdultGenre.label}`
                      : "🔞 Насанд хүрэгчдийн кино"}
                  </h2>
                  <span className="kat-badge-adult">18+ VIP</span>
                  <span className="kat-adult-count">
                    {filterSubItems(activeAdultPool).length} контент
                  </span>
                </div>
              </div>
              {onOpenAdmin && (
                <button
                  type="button"
                  className="kat-cats-page-back kat-adult-admin-btn"
                  onClick={() => onOpenAdmin({ initialPreset: "adult_movies" })}
                  title="Админ самбараас шинэ 18+ кино нэмэх"
                >
                  ➕ 18+ Кино нэмэх
                </button>
              )}
            </div>

            {activeAdultGenre?.subtitle && (
              <p className="kat-adult-subtitle">{activeAdultGenre.subtitle}</p>
            )}

            {/* Sub-genre pill rail */}
            <div
              className="kat-genre-bar-rail kat-adult-genre-rail"
              role="tablist"
              aria-label="18+ Кино төрлүүд"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!activeAdultGenre}
                className={`kat-genre-pill${!activeAdultGenre ? " active" : ""}`}
                onClick={() => onSelectCategory?.(ADULT_MOVIE_CATEGORY_ID)}
              >
                <span>Бүгд</span>
                {adminAdultItems.length > 0 && (
                  <span className="kat-genre-pill-count">
                    {adminAdultItems.length}
                  </span>
                )}
              </button>
              {ADULT_MOVIE_GENRES.map((genre) => {
                const count = (adultGenreItemsMap.get(genre.id) || []).length;
                const isActive = activeAdultGenre?.id === genre.id;
                return (
                  <button
                    key={genre.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`kat-genre-pill${isActive ? " active" : ""}`}
                    style={
                      isActive
                        ? {
                            borderColor: genre.accent,
                            background: genre.accentBg,
                            color: "#fff",
                          }
                        : undefined
                    }
                    onClick={() => onSelectCategory?.(genre.id)}
                  >
                    <span>
                      {genre.emoji} {genre.shortLabel || genre.label}
                    </span>
                    {count > 0 && (
                      <span className="kat-genre-pill-count">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {adminAdultItems.length > 0 && (
              <div className="kat-adult-filter-row">
                <div className="kat-adult-type-pills">
                  {[
                    { id: "all", label: "Бүгд", count: activeAdultGenre ? (adultGenreItemsMap.get(activeAdultGenre.id) || []).length : adminAdultItems.length },
                    { id: "movie", label: "Кино", count: adultMovieOnlyItems.length },
                    { id: "tv", label: "Цуврал", count: adultSeriesOnlyItems.length },
                  ].map((tab) => {
                    const active = adultTypeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        className={`kat-genre-pill${active ? " active" : ""}`}
                        onClick={() => setAdultTypeFilter(tab.id)}
                      >
                        <span>{tab.label}</span>
                        {!activeAdultGenre && (
                          <span className="kat-genre-pill-count">{tab.count}</span>
                        )}
                      </button>
                    );
                  })}
                  {adultSubbedCount > 0 && (
                    <button
                      type="button"
                      className={`kat-genre-pill${onlyMongolSubs ? " active" : ""}`}
                      style={
                        onlyMongolSubs
                          ? {
                              borderColor: "#3ecf8e",
                              background: "rgba(62, 207, 142, 0.2)",
                              color: "#fff",
                            }
                          : undefined
                      }
                      onClick={() => setOnlyMongolSubs((v) => !v)}
                    >
                      <span>🇲🇳 Монгол хадмалтай</span>
                      <span className="kat-genre-pill-count">{adultSubbedCount}</span>
                    </button>
                  )}
                </div>

                <div className="kat-genre-filters">
                  <div className="kat-sort-group" role="group" aria-label="Эрэмбэлэх">
                    {[
                      { id: "recent", label: "Шинэ" },
                      { id: "rating", label: "Үнэлгээ" },
                      { id: "title", label: "А–Я" },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`kat-sort-btn${sortBy === opt.id ? " active" : ""}`}
                        onClick={() => setSortBy(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {yearBuckets.years.length > 0 && (
                    <select
                      aria-label="Оноор шүүх"
                      className={`kat-year-select kat-pill-select${selectedYear !== "all" ? " active" : ""}`}
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(e.target.value)}
                    >
                      <option value="all">Бүх он</option>
                      {yearBuckets.years.map((y) => (
                        <option key={y} value={y}>
                          {y} он
                        </option>
                      ))}
                      {yearBuckets.decades.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    aria-label="Үнэлгээгээр шүүх"
                    className={`kat-year-select kat-pill-select${selectedMinRating !== "all" ? " active" : ""}`}
                    value={selectedMinRating}
                    onChange={(e) => setSelectedMinRating(e.target.value)}
                  >
                    {RATING_FILTER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {(onlyMongolSubs ||
                    selectedYear !== "all" ||
                    selectedMinRating !== "all" ||
                    adultTypeFilter !== "all" ||
                    sortBy !== "recent") && (
                    <button
                      type="button"
                      className="kat-genre-filter-clear"
                      onClick={() => {
                        setOnlyMongolSubs(false);
                        setSelectedYear("all");
                        setSelectedMinRating("all");
                        setAdultTypeFilter("all");
                        setSortBy("recent");
                      }}
                    >
                      ✕ Цэвэрлэх
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {activeAdultGenre ||
          adultTypeFilter !== "all" ||
          onlyMongolSubs ||
          selectedYear !== "all" ||
          selectedMinRating !== "all" ||
          sortBy !== "recent" ? (
            filterSubItems(activeAdultPool).length > 0 && (
              <TrendingCarousel
                items={sortDisplayItems(filterSubItems(activeAdultPool))}
                title={
                  activeAdultGenre
                    ? `${activeAdultGenre.emoji} ${activeAdultGenre.label}`
                    : adultTypeFilter === "tv"
                      ? "18+ Цуврал"
                      : adultTypeFilter === "movie"
                        ? "18+ Кино"
                        : "Бүх 18+ Кино"
                }
                onSelect={onSelect}
                ratingsMap={enrichedRatingsMap}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
                isSaved={isSaved}
                onToggleSave={onToggleSave}
                defaultExpanded={true}
                hideHeader={true}
              />
            )
          ) : (
            <>
              {filterSubItems(adultInProgress).length > 0 && (
                <TrendingCarousel
                  items={filterSubItems(adultInProgress)}
                  title="Үргэлжлүүлэн үзэх"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  progressMap={progress}
                  continueWatching={true}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                />
              )}

              {adultFeaturedItems.length > 0 && (
                <TrendingCarousel
                  items={adultFeaturedItems}
                  title="Онцлох 18+ Кино"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                />
              )}

              {adminAdultItems.length > 0 && (
                <TrendingCarousel
                  items={adminAdultItems}
                  title="Бүх 18+ Кино"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                  defaultExpanded={orderedAdultHomeGenres.length === 0}
                />
              )}

              {orderedAdultHomeGenres.map((genre) => (
                <TrendingCarousel
                  key={genre.id}
                  items={adultGenreItemsMap.get(genre.id) || []}
                  title={`${genre.emoji} ${genre.label}`}
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                  onExploreAll={() => onSelectCategory?.(genre.id)}
                />
              ))}
            </>
          )}
        </section>
      )}

      {/* ── Dedicated Admin-Only Movies (🎬 Кино) Section ── */}
      {!isLoading && isKinoView && (
        <section
          className="kat-kino-section"
          aria-label="Бүх төрлийн кино хэсэг (Зөвхөн Админд)"
        >
          <div
            className="kat-genre-bar-wrap kat-kino-bar-wrap"
            role="region"
            aria-label="Кино ангилал ба шүүлтүүр"
          >
            <div className="kat-adult-header-row">
              <div className="kat-adult-header-left">
                <button
                  type="button"
                  className="kat-cats-page-back"
                  onClick={() =>
                    onSelectCategory?.(activeKinoGenre ? KINO_CATEGORY_ID : "all")
                  }
                >
                  {activeKinoGenre ? "← Бүх Кино" : "← Нүүр"}
                </button>
                <div className="kat-adult-title-group">
                  <h2 className="kat-adult-title">
                    {activeKinoGenre
                      ? `${activeKinoGenre.emoji} ${activeKinoGenre.label}`
                      : "🎬 Бүх төрлийн кино"}
                  </h2>
                  <span className="kat-badge-kino">👑 Зөвхөн Админд</span>
                  <span className="kat-adult-count">
                    {filterSubItems(activeKinoPool).length} контент
                  </span>
                </div>
              </div>
              {onOpenAdmin && (
                <button
                  type="button"
                  className="kat-cats-page-back kat-kino-admin-btn"
                  onClick={() => onOpenAdmin({ initialPreset: "kino_movies" })}
                  title="Админ самбараас энгийн кино, цуврал нэмэх"
                >
                  ➕ Кино нэмэх
                </button>
              )}
            </div>

            {activeKinoGenre?.subtitle && (
              <p className="kat-adult-subtitle">{activeKinoGenre.subtitle}</p>
            )}

            {/* Sub-genre pill rail */}
            <div
              className="kat-genre-bar-rail kat-adult-genre-rail"
              role="tablist"
              aria-label="Кино төрлүүд"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!activeKinoGenre}
                className={`kat-genre-pill${!activeKinoGenre ? " active" : ""}`}
                style={
                  !activeKinoGenre
                    ? {
                        borderColor: "#14b8a6",
                        background: "rgba(20, 184, 166, 0.22)",
                        color: "#fff",
                      }
                    : undefined
                }
                onClick={() => onSelectCategory?.(KINO_CATEGORY_ID)}
              >
                <span>Бүгд</span>
                {adminKinoItems.length > 0 && (
                  <span className="kat-genre-pill-count">
                    {adminKinoItems.length}
                  </span>
                )}
              </button>
              {KINO_GENRES.map((genre) => {
                const count = (kinoGenreItemsMap.get(genre.id) || []).length;
                const isActive = activeKinoGenre?.id === genre.id;
                return (
                  <button
                    key={genre.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`kat-genre-pill${isActive ? " active" : ""}`}
                    style={
                      isActive
                        ? {
                            borderColor: genre.accent,
                            background: genre.accentBg,
                            color: "#fff",
                          }
                        : undefined
                    }
                    onClick={() => onSelectCategory?.(genre.id)}
                  >
                    <span>
                      {genre.emoji} {genre.shortLabel || genre.label}
                    </span>
                    {count > 0 && (
                      <span className="kat-genre-pill-count">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {adminKinoItems.length > 0 && (
              <div className="kat-adult-filter-row">
                <div className="kat-adult-type-pills">
                  {[
                    {
                      id: "all",
                      label: "Бүгд",
                      count: activeKinoGenre
                        ? (kinoGenreItemsMap.get(activeKinoGenre.id) || []).length
                        : adminKinoItems.length,
                    },
                    { id: "movie", label: "Кино", count: kinoMovieOnlyItems.length },
                    { id: "tv", label: "Цуврал", count: kinoSeriesOnlyItems.length },
                  ].map((tab) => {
                    const active = kinoTypeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        className={`kat-genre-pill${active ? " active" : ""}`}
                        style={
                          active
                            ? {
                                borderColor: "#14b8a6",
                                background: "rgba(20, 184, 166, 0.22)",
                                color: "#fff",
                              }
                            : undefined
                        }
                        onClick={() => setKinoTypeFilter(tab.id)}
                      >
                        <span>{tab.label}</span>
                        {!activeKinoGenre && (
                          <span className="kat-genre-pill-count">{tab.count}</span>
                        )}
                      </button>
                    );
                  })}
                  {kinoSubbedCount > 0 && (
                    <button
                      type="button"
                      className={`kat-genre-pill${onlyMongolSubs ? " active" : ""}`}
                      style={
                        onlyMongolSubs
                          ? {
                              borderColor: "#3ecf8e",
                              background: "rgba(62, 207, 142, 0.2)",
                              color: "#fff",
                            }
                          : undefined
                      }
                      onClick={() => setOnlyMongolSubs((v) => !v)}
                    >
                      <span>🇲🇳 Монгол хадмалтай</span>
                      <span className="kat-genre-pill-count">{kinoSubbedCount}</span>
                    </button>
                  )}
                </div>

                <div className="kat-genre-filters">
                  <div className="kat-sort-group" role="group" aria-label="Эрэмбэлэх">
                    {[
                      { id: "recent", label: "Шинэ" },
                      { id: "rating", label: "Үнэлгээ" },
                      { id: "title", label: "А–Я" },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`kat-sort-btn${sortBy === opt.id ? " active" : ""}`}
                        onClick={() => setSortBy(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {yearBuckets.years.length > 0 && (
                    <select
                      aria-label="Оноор шүүх"
                      className={`kat-year-select kat-pill-select${selectedYear !== "all" ? " active" : ""}`}
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(e.target.value)}
                    >
                      <option value="all">Бүх он</option>
                      {yearBuckets.years.map((y) => (
                        <option key={y} value={y}>
                          {y} он
                        </option>
                      ))}
                      {yearBuckets.decades.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    aria-label="Үнэлгээгээр шүүх"
                    className={`kat-year-select kat-pill-select${selectedMinRating !== "all" ? " active" : ""}`}
                    value={selectedMinRating}
                    onChange={(e) => setSelectedMinRating(e.target.value)}
                  >
                    {RATING_FILTER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {(onlyMongolSubs ||
                    selectedYear !== "all" ||
                    selectedMinRating !== "all" ||
                    kinoTypeFilter !== "all" ||
                    sortBy !== "recent") && (
                    <button
                      type="button"
                      className="kat-genre-filter-clear"
                      onClick={() => {
                        setOnlyMongolSubs(false);
                        setSelectedYear("all");
                        setSelectedMinRating("all");
                        setKinoTypeFilter("all");
                        setSortBy("recent");
                      }}
                    >
                      ✕ Цэвэрлэх
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {activeKinoGenre ||
          kinoTypeFilter !== "all" ||
          onlyMongolSubs ||
          selectedYear !== "all" ||
          selectedMinRating !== "all" ||
          sortBy !== "recent" ? (
            filterSubItems(activeKinoPool).length > 0 && (
              <TrendingCarousel
                items={sortDisplayItems(filterSubItems(activeKinoPool))}
                title={
                  activeKinoGenre
                    ? `${activeKinoGenre.emoji} ${activeKinoGenre.label}`
                    : kinoTypeFilter === "tv"
                      ? "Олон ангит цуврал"
                      : kinoTypeFilter === "movie"
                        ? "Бүрэн хэмжээний кино"
                        : "Бүх Кино"
                }
                onSelect={onSelect}
                ratingsMap={enrichedRatingsMap}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
                isSaved={isSaved}
                onToggleSave={onToggleSave}
                defaultExpanded={true}
                hideHeader={true}
              />
            )
          ) : (
            <>
              {filterSubItems(kinoInProgress).length > 0 && (
                <TrendingCarousel
                  items={filterSubItems(kinoInProgress)}
                  title="Үргэлжлүүлэн үзэх"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  progressMap={progress}
                  continueWatching={true}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                />
              )}

              {kinoFeaturedItems.length > 0 && (
                <TrendingCarousel
                  items={kinoFeaturedItems}
                  title="Онцлох Кино"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                />
              )}

              {adminKinoItems.length > 0 && (
                <TrendingCarousel
                  items={adminKinoItems}
                  title="Бүх Кино"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                  defaultExpanded={orderedKinoHomeGenres.length === 0}
                />
              )}

              {orderedKinoHomeGenres.map((genre) => (
                <TrendingCarousel
                  key={genre.id}
                  items={kinoGenreItemsMap.get(genre.id) || []}
                  title={`${genre.emoji} ${genre.label}`}
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                  onExploreAll={() => onSelectCategory?.(genre.id)}
                />
              ))}
            </>
          )}
        </section>
      )}

      {/* ── Hentai-Only Mode: Dedicated Categories Page OR Video-First Home ── */}
      {!isLoading &&
        hentaiOnly &&
        !isAnimeView &&
        !isAdultMovieView &&
        !isKinoView &&
        isCategoriesView && (
        <section
          id="kat-all-hentai-categories"
          className="kat-cats-page"
          aria-label="Бүх Хентай ангиллууд"
        >
          <div className="kat-cats-page-header">
            <div className="kat-cats-page-title-row">
              <button
                type="button"
                className="kat-cats-page-back"
                onClick={() => onSelectCategory?.("all")}
              >
                ← Нүүр
              </button>
              <div>
                <h1 className="kat-cats-page-title">Хентай ангиллууд</h1>
                <p className="kat-cats-page-sub">
                  Контенттой {orderedHomeRowGenres.length} / Нийт{" "}
                  {HENTAI_GENRES.length} ангилал
                </p>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {onOpenAdmin && (
                <button
                  type="button"
                  className="kat-cats-page-back"
                  onClick={() => onOpenAdmin({ initialTab: "categories" })}
                  title="Ангиллын Монгол нэр & орчуулга засах"
                >
                  ✏️ Нэр засах
                </button>
              )}
              <input
                type="search"
                className="kat-visual-cat-search"
                placeholder="Ангилал хайх (Цензургүй, Үйлчлэгч, Урвалт...)"
                value={catGridQuery}
                onChange={(e) => setCatGridQuery(e.target.value)}
                aria-label="Ангилал хайх"
              />
            </div>
          </div>

          {onOpenAdmin && hentaiUncategorizedItems.length > 0 && (
            <div className="kat-admin-genre-hint" style={{ margin: "0 0 20px" }}>
              <span>
                👑 <strong>{hentaiUncategorizedItems.length}</strong> хентайд
                ангилал оноогоогүй байна — 1 даралтаар AniList &amp; TMDB-ээс
                автоматаар хуваарилна уу.
              </span>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={quickAutoTagging}
                  style={{ padding: "6px 14px", fontSize: 12 }}
                  onClick={handleQuickAutoTagUncategorized}
                >
                  {quickAutoTagging
                    ? `⏳ Ангилж байна (${quickAutoTagProgress?.current || 0}/${quickAutoTagProgress?.total || 0})…`
                    : `🤖 Бүгдийг автоматаар ангилах (${hentaiUncategorizedItems.length})`}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "6px 12px", fontSize: 12 }}
                  onClick={() => onOpenAdmin()}
                >
                  Админ →
                </button>
              </div>
            </div>
          )}

          {/* Tier 1: Rich Poster Cards ONLY for categories that actually have videos */}
          {populatedVisualGenres.length > 0 && (
            <div className="kat-visual-cat-grid">
              {populatedVisualGenres.map((genre) => {
                const itemsInCat = hentaiGenreItemsMap.get(genre.id) || [];
                const count = itemsInCat.length;
                const leadItem = itemsInCat[0] || null;
                const coverSrc = leadItem
                  ? imgUrl(
                      leadItem.poster_path || leadItem.backdrop_path,
                      "w342",
                    )
                  : null;
                return (
                  <button
                    key={genre.id}
                    type="button"
                    className="kat-visual-cat-card"
                    onClick={() => {
                      onSelectCategory?.(genre.id);
                      const mainEl = document.querySelector(".main");
                      mainEl?.scrollTo?.({ top: 0, behavior: "smooth" });
                    }}
                  >
                    <div
                      className="kat-visual-cat-cover"
                      style={{
                        background: coverSrc
                          ? undefined
                          : `radial-gradient(circle at 30% 25%, ${genre.accentBg}, rgba(14, 14, 20, 0.96) 72%)`,
                      }}
                    >
                      {coverSrc ? (
                        <img
                          src={coverSrc}
                          alt={genre.label}
                          loading="lazy"
                        />
                      ) : (
                        <span
                          className="kat-visual-cat-cover-emoji"
                          aria-hidden="true"
                        >
                          {genre.emoji}
                        </span>
                      )}
                      <div className="kat-visual-cat-cover-scrim" />
                    </div>

                    <div className="kat-visual-cat-body">
                      <div
                        className="kat-visual-cat-avatar"
                        style={{
                          borderColor: genre.accent,
                          background: genre.accentBg,
                          color: "#fff",
                        }}
                      >
                        {coverSrc ? (
                          <img src={coverSrc} alt="" loading="lazy" />
                        ) : (
                          <span>{genre.monogram}</span>
                        )}
                      </div>

                      <div className="kat-visual-cat-en">
                        {genre.shortLabel || genre.label}
                      </div>
                      {genre.label !== genre.shortLabel && (
                        <div className="kat-visual-cat-mn">{genre.label}</div>
                      )}
                      <div className="kat-visual-cat-sub">{genre.subtitle}</div>

                      <div className="kat-visual-cat-footer">
                        <span
                          className="kat-visual-cat-count"
                          style={{ color: genre.accent }}
                        >
                          🎬 {count}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Tier 2: Compact, scannable tag pills for categories without videos yet */}
          {emptyVisualGenres.length > 0 && (
            <div className="kat-empty-cat-section">
              <div className="kat-empty-cat-heading">
                {populatedVisualGenres.length > 0
                  ? `Бусад ангиллууд · Хараахан видео нэмээгүй (${emptyVisualGenres.length})`
                  : `Бэлэн ангиллууд (${emptyVisualGenres.length}) — Хентай нэмэхэд автоматаар постертой карт болж харагдана`}
              </div>
              <div className="kat-empty-cat-cloud">
                {emptyVisualGenres.map((genre) => (
                  <button
                    key={genre.id}
                    type="button"
                    className="kat-empty-cat-pill"
                    onClick={() => {
                      onSelectCategory?.(genre.id);
                      const mainEl = document.querySelector(".main");
                      mainEl?.scrollTo?.({ top: 0, behavior: "smooth" });
                    }}
                    title={genre.subtitle}
                  >
                    <span className="kat-empty-cat-pill-en">
                      {genre.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {populatedVisualGenres.length === 0 &&
            emptyVisualGenres.length === 0 && (
              <div
                style={{
                  padding: "32px 16px",
                  textAlign: "center",
                  color: "var(--text3)",
                  fontSize: 13.5,
                  background: "var(--surface)",
                  borderRadius: 14,
                  border: "1px solid var(--border)",
                }}
              >
                Тохирох ангилал олдсонгүй.
              </div>
            )}
        </section>
      )}

      {!isLoading &&
        hentaiOnly &&
        !isAnimeView &&
        !isAdultMovieView &&
        !isKinoView &&
        !isCategoriesView && (
        <>
          {activeHentaiGenre && (
            <div className="kat-genre-page-header">
              <div className="kat-genre-page-nav">
                <button
                  type="button"
                  className="kat-cats-page-back"
                  onClick={() => onSelectCategory?.("all")}
                >
                  ← Нүүр
                </button>
                <button
                  type="button"
                  className="kat-cats-page-back"
                  onClick={() => onSelectCategory?.("categories")}
                >
                  Бүх ангилал
                </button>
              </div>
              <div className="kat-genre-page-info">
                <h1 className="kat-genre-page-title">
                  <span
                    className="kat-genre-page-badge"
                    style={{
                      borderColor: activeHentaiGenre.accent,
                      background: activeHentaiGenre.accentBg,
                    }}
                  >
                    {activeHentaiGenre.emoji} 18+
                  </span>
                  <span>{activeHentaiGenre.label}</span>
                </h1>
                <p className="kat-genre-page-sub">
                  {activeHentaiGenre.subtitle} ·{" "}
                  <strong>
                    {
                      filterSubItems(
                        hentaiGenreItemsMap.get(activeHentaiGenre.id) || [],
                      ).length
                    }
                  </strong>{" "}
                  контент
                </p>
              </div>
            </div>
          )}

          <div className="kat-genre-bar-wrap" role="region" aria-label="Хентай төрлүүд">
            <div
              className={`kat-genre-rail-shell${genreRailEdges.left ? " has-left" : ""}${genreRailEdges.right ? " has-right" : ""}`}
            >
              {genreRailEdges.left && (
                <button
                  type="button"
                  className="kat-genre-rail-arrow kat-genre-rail-arrow--left"
                  onClick={() => scrollGenreRailBy(-1)}
                  aria-label="Зүүн тийш гүйлгэх"
                  title="Өмнөх ангиллууд"
                >
                  <ChevronLeftIcon size={15} />
                </button>
              )}
              <div
                ref={genreRailRef}
                className="kat-genre-bar-rail"
                role="tablist"
                aria-label="Хентай жанр"
                onScroll={syncGenreRailEdges}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === "all" || isCatalogAllView}
                  className={`kat-genre-pill${activeCategory === "all" || isCatalogAllView ? " active" : ""}`}
                  onClick={() =>
                    onSelectCategory?.(isCatalogAllView ? "catalog" : "all")
                  }
                >
                  <span>Бүгд</span>
                  {adminHentaiItems.length > 0 && (
                    <span className="kat-genre-pill-count">
                      {adminHentaiItems.length}
                    </span>
                  )}
                </button>
                {allowAnime && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className="kat-genre-pill kat-genre-pill--anime"
                    onClick={() => onSelectCategory?.("anime")}
                    title="Анимэ хэсэг (Тусгай эрхтэй)"
                  >
                    <span>🎌 Анимэ</span>
                    {adminAnimeItems.length > 0 && (
                      <span className="kat-genre-pill-count">
                        {adminAnimeItems.length}
                      </span>
                    )}
                  </button>
                )}
                {orderedRailGenres.map((genre) => {
                  const count = (hentaiGenreItemsMap.get(genre.id) || []).length;
                  const isActive = activeCategory === genre.id;
                  return (
                    <button
                      key={genre.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`kat-genre-pill${isActive ? " active" : ""}`}
                      style={
                        isActive
                          ? {
                              borderColor: genre.accent,
                              background: genre.accentBg,
                              color: "#fff",
                            }
                          : undefined
                      }
                      onClick={() => onSelectCategory?.(genre.id)}
                    >
                      <span>{genre.shortLabel || genre.label}</span>
                      {count > 0 && (
                        <span className="kat-genre-pill-count">{count}</span>
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="kat-genre-pill kat-genre-pill--all-jump"
                  onClick={() => onSelectCategory?.("categories")}
                >
                  Бүх ангилал →
                </button>
              </div>
              {genreRailEdges.right && (
                <button
                  type="button"
                  className="kat-genre-rail-arrow kat-genre-rail-arrow--right"
                  onClick={() => scrollGenreRailBy(1)}
                  aria-label="Баруун тийш гүйлгэх"
                  title="Бусад ангиллууд"
                >
                  <ChevronRightIcon size={15} />
                </button>
              )}
            </div>

            {adminHentaiItems.length > 0 && (
              <div className="kat-genre-filters">
                <div className="kat-sort-group" role="group" aria-label="Эрэмбэлэх">
                  {[
                    { id: "recent", label: "Шинэ" },
                    { id: "rating", label: "Үнэлгээ" },
                    { id: "title", label: "А–Я" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`kat-sort-btn${sortBy === opt.id ? " active" : ""}`}
                      onClick={() => setSortBy(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {yearBuckets.years.length > 0 && (
                  <select
                    aria-label="Оноор шүүх"
                    className={`kat-year-select kat-pill-select${selectedYear !== "all" ? " active" : ""}`}
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(e.target.value)}
                  >
                    <option value="all">Бүх он</option>
                    {yearBuckets.years.map((y) => (
                      <option key={y} value={y}>
                        {y} он
                      </option>
                    ))}
                    {yearBuckets.decades.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Үнэлгээгээр шүүх"
                  className={`kat-year-select kat-pill-select${selectedMinRating !== "all" ? " active" : ""}`}
                  value={selectedMinRating}
                  onChange={(e) => setSelectedMinRating(e.target.value)}
                >
                  {RATING_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {(onlyMongolSubs ||
                  selectedYear !== "all" ||
                  selectedMinRating !== "all" ||
                  sortBy !== "recent") && (
                  <button
                    type="button"
                    className="kat-genre-filter-clear"
                    onClick={() => {
                      setOnlyMongolSubs(false);
                      setSelectedYear("all");
                      setSelectedMinRating("all");
                      setSortBy("recent");
                    }}
                  >
                    ✕ Цэвэрлэх
                  </button>
                )}
              </div>
            )}
          </div>

          {isCatalogAllView ? (
            <TrendingCarousel
              items={sortDisplayItems(filterSubItems(adminHentaiItems))}
              title="Бүх Хентай"
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
              watched={watched}
              onMarkWatched={onMarkWatched}
              onMarkUnwatched={onMarkUnwatched}
              isSaved={isSaved}
              onToggleSave={onToggleSave}
              defaultExpanded={true}
              hideHeader={true}
            />
          ) : activeHentaiGenre ? (
            <TrendingCarousel
              items={sortDisplayItems(
                filterSubItems(
                  hentaiGenreItemsMap.get(activeHentaiGenre.id) || [],
                ),
              )}
              title={formatHentaiGenreHeading(activeHentaiGenre)}
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
              watched={watched}
              onMarkWatched={onMarkWatched}
              onMarkUnwatched={onMarkUnwatched}
              isSaved={isSaved}
              onToggleSave={onToggleSave}
              defaultExpanded={true}
              hideHeader={true}
            />
          ) : (
            <>
              {filterSubItems(hentaiInProgress).length > 0 && (
                <TrendingCarousel
                  items={filterSubItems(hentaiInProgress)}
                  title="Үргэлжлүүлэн үзэх"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  progressMap={progress}
                  continueWatching={true}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                />
              )}

              {filterSubItems(hentaiFeaturedItems).length > 0 && (
                <TrendingCarousel
                  items={sortDisplayItems(filterSubItems(hentaiFeaturedItems))}
                  title="Онцлох Хентай"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                />
              )}

              {filterSubItems(adminHentaiItems).length > 0 && (
                <TrendingCarousel
                  items={sortDisplayItems(filterSubItems(adminHentaiItems))}
                  title="Шинэ нэмэгдсэн"
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                  onExploreAll={() => onSelectCategory?.("catalog")}
                />
              )}

              {orderedHomeRowGenres.slice(0, 8).map((genre) => (
                <TrendingCarousel
                  key={genre.id}
                  items={sortDisplayItems(
                    filterSubItems(hentaiGenreItemsMap.get(genre.id) || []),
                  )}
                  title={formatHentaiGenreHeading(genre)}
                  onSelect={onSelect}
                  ratingsMap={enrichedRatingsMap}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  isSaved={isSaved}
                  onToggleSave={onToggleSave}
                  onExploreAll={() => onSelectCategory?.(genre.id)}
                />
              ))}

              {orderedHomeRowGenres.length > 8 && (
                <div className="kat-more-genres-cta-wrap">
                  <button
                    type="button"
                    className="kat-more-genres-cta"
                    onClick={() => onSelectCategory?.("categories")}
                  >
                    Бусад {orderedHomeRowGenres.length - 8} ангиллыг үзэх →
                  </button>
                </div>
              )}

              {onOpenAdmin &&
                hentaiUncategorizedItems.length > 0 &&
                !onlyMongolSubs &&
                selectedYear === "all" &&
                selectedMinRating === "all" && (
                  <div className="kat-admin-genre-hint">
                    <span>
                      👑 Админ санамж: <strong>{hentaiUncategorizedItems.length}</strong>{" "}
                      хентайд төрөл (жанр) оноогоогүй байна — 1 даралтаар
                      автоматаар ангилж нүүр хуудсан дээр төрөл бүрээр нь
                      харуулна уу.
                    </span>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={quickAutoTagging}
                        style={{ padding: "5px 13px", fontSize: 12 }}
                        onClick={handleQuickAutoTagUncategorized}
                      >
                        {quickAutoTagging
                          ? `⏳ Ангилж байна (${quickAutoTagProgress?.current || 0}/${quickAutoTagProgress?.total || 0})…`
                          : `🤖 Одоо автоматаар ангилах (${hentaiUncategorizedItems.length})`}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "5px 12px", fontSize: 12 }}
                        onClick={() => onOpenAdmin()}
                      >
                        Админ самбар →
                      </button>
                    </div>
                  </div>
                )}
            </>
          )}
        </>
      )}

      {/* ── Continue Watching Row (Legacy Multi-Category Mode) ── */}
      {!isLoading &&
        !hentaiOnly &&
        !isAnimeView &&
        !isAdultMovieView &&
        !isKinoView &&
        filterSubItems(
          visibleInProgress.filter(
            (i) => !isAdultCatalogItem(i) && !isAnimeCatalogItem(i),
          ),
        ).length > 0 &&
        activeCategory === "all" && (
          <TrendingCarousel
            items={filterSubItems(
              visibleInProgress.filter(
                (i) => !isAdultCatalogItem(i) && !isAnimeCatalogItem(i),
              ),
            )}
            title="Үргэлжлүүлэн үзэх"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            progressMap={progress}
            continueWatching={true}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            isSaved={isSaved}
            onToggleSave={onToggleSave}
          />
        )}

      {/* ── Admin Featured Row ── */}
      {!isLoading &&
        !hentaiOnly &&
        filterSubItems(adminFeaturedItems).length > 0 &&
        activeCategory === "all" && (
          <TrendingCarousel
            items={filterSubItems(adminFeaturedItems)}
            title="👑 Админы онцолсон кино & драма"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
          />
        )}

      {/* ── Category Rows (Strictly Site-Added Catalog Items) ── */}
      {!isLoading &&
        !hentaiOnly &&
        (activeCategory === "all" || activeCategory === "kdrama") && (
          <TrendingCarousel
            items={filterSubItems(adminKdramaItems)}
            title="Эрэлттэй Солонгос Драма"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={activeCategory === "kdrama"}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        (activeCategory === "all" || activeCategory === "movies") && (
          <TrendingCarousel
            items={filterSubItems(adminMovieItems)}
            title="Эрэлттэй Кинонууд"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={activeCategory === "movies"}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        (activeCategory === "all" || activeCategory === "series") && (
          <TrendingCarousel
            items={filterSubItems(adminSeriesItems)}
            title="Эрэлттэй Цувралууд"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={activeCategory === "series"}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        (activeCategory === "all" || activeCategory === "cdrama") && (
          <TrendingCarousel
            items={filterSubItems(adminCdramaItems)}
            title="Алдартай Хятад Драма"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={activeCategory === "cdrama"}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        (activeCategory === "all" || activeCategory === "jdrama") && (
          <TrendingCarousel
            items={filterSubItems(adminJdramaItems)}
            title="Алдартай Япон Драма & Анимэ"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={activeCategory === "jdrama"}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        (activeCategory === "all" || activeCategory === "top10") && (
          <TrendingCarousel
            items={filterSubItems(adminTop10Items)}
            title="Шилдэг & Өндөр үнэлгээтэй"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={activeCategory === "top10"}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        activeCategory === "hentai" &&
        !showHentaiGate && (
          <TrendingCarousel
            items={filterSubItems(adminHentaiItems)}
            title="🔞 Хентай (18+)"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={true}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        !isAdultMovieView &&
        activeCategory === "adult" &&
        !showHentaiGate && (
          <TrendingCarousel
            items={filterSubItems(adminAdultItems)}
            title="🔞 18+ Порн видео"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            defaultExpanded={true}
          />
        )}

      {!isLoading &&
        !hentaiOnly &&
        activeCategory === "all" &&
        filterSubItems(filteredRecommendedItems).length > 0 && (
          <TrendingCarousel
            items={filterSubItems(filteredRecommendedItems)}
            title="Танд санал болгох"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
          />
        )}

      {!isLoading &&
        !showHentaiGate &&
        !isCategoriesView &&
        visibleCount === 0 &&
        (!offline || adminItems.length > 0) && (
        <div
          className="fade-in"
          style={{
            margin: "20px 28px 36px",
            padding: "36px 20px",
            borderRadius: 14,
            background: "var(--surface)",
            border: "1px solid var(--border)",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 10,
          }}
        >
          {onlyMongolSubs ||
          selectedYear !== "all" ||
          selectedMinRating !== "all" ||
          (isAnimeView && animeTypeFilter !== "all") ||
          (isAdultMovieView && adultTypeFilter !== "all") ||
          (isKinoView && kinoTypeFilter !== "all") ? (
            <>
              <div style={{ fontSize: 30 }}>
                {onlyMongolSubs
                  ? "🇲🇳"
                  : selectedMinRating !== "all"
                    ? "⭐"
                    : isAnimeView && animeTypeFilter !== "all"
                      ? "🎌"
                      : isAdultMovieView && adultTypeFilter !== "all"
                        ? "🔞"
                        : isKinoView && kinoTypeFilter !== "all"
                          ? "🎬"
                          : "📅"}
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                {[
                  isAnimeView && animeTypeFilter === "tv"
                    ? "Олон ангит"
                    : isAnimeView && animeTypeFilter === "movie"
                      ? "Бүрэн хэмжээний"
                      : isAdultMovieView && adultTypeFilter === "tv"
                        ? "18+ Цуврал"
                        : isAdultMovieView && adultTypeFilter === "movie"
                          ? "18+ Кино"
                          : isKinoView && kinoTypeFilter === "tv"
                            ? "Цуврал"
                            : isKinoView && kinoTypeFilter === "movie"
                              ? "Кино"
                              : null,
                  selectedYear !== "all"
                    ? formatYearFilterLabel(selectedYear)
                    : null,
                  selectedMinRating !== "all"
                    ? formatRatingFilterLabel(selectedMinRating)
                    : null,
                  onlyMongolSubs ? "Монгол хадмалтай" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}{" "}
                {isAnimeView
                  ? "анимэ одоогоор олдсонгүй"
                  : isAdultMovieView
                    ? "18+ кино одоогоор олдсонгүй"
                    : isKinoView
                      ? "кино одоогоор олдсонгүй"
                      : hentaiOnly
                        ? "Хентай одоогоор олдсонгүй"
                        : "кино одоогоор олдсонгүй"}
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 420 }}>
                {isAnimeView
                  ? "Та шүүлтүүрийг арилгаж бүх Анимэ контентыг үзнэ үү."
                  : isAdultMovieView
                    ? "Та шүүлтүүрийг арилгаж бүх 18+ Кино жагсаалтыг үзэх эсвэл өөр дэд төрөл сонгоно уу."
                    : isKinoView
                      ? "Та шүүлтүүрийг арилгаж бүх Кино жагсаалтыг үзэх эсвэл өөр төрөл сонгоно уу."
                      : hentaiOnly
                        ? "Та шүүлтүүрийг арилгаж бүх Хентай контентыг үзэх эсвэл өөр төрөл сонгоно уу."
                        : "Та шүүлтүүрийг арилгаж сайтад нэмэгдсэн бүх кино болон цувралыг үзэх эсвэл өөр ангилал сонгоно уу."}
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: 4 }}
                onClick={() => {
                  setOnlyMongolSubs(false);
                  setSelectedYear("all");
                  setSelectedMinRating("all");
                  setAnimeTypeFilter("all");
                  setAdultTypeFilter("all");
                  setKinoTypeFilter("all");
                }}
              >
                Шүүлтүүрийг цэвэрлэх
              </button>
            </>
          ) : isKinoView ? (
            <>
              <div style={{ fontSize: 36 }}>
                {activeKinoGenre ? activeKinoGenre.emoji : "🎬"}
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                {activeKinoGenre
                  ? `«${activeKinoGenre.label}» төрөлд одоогоор нэмэгдсэн кино алга байна`
                  : "Админы Кино хэсэгт одоогоор нэмэгдсэн кино алга байна"}
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                {activeKinoGenre
                  ? `Админ самбараас энгийн кино/цуврал нэмж «${activeKinoGenre.label}» төрөл оноосноор зөвхөн танд (Админд) энд харагдана.`
                  : "Энэ хэсэг нь зөвхөн Админд харагдана — энгийн хэрэглэгчид болон VIP гишүүдэд харагдахгүй. Админ самбараас «🎬 Бүх Кино (Админ)» эсвэл «📺 Бүх Цуврал (Админ)» хэсгээр нэмээрэй."}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                  justifyContent: "center",
                  marginTop: 4,
                }}
              >
                {onOpenAdmin && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{
                      background: "linear-gradient(135deg, #14b8a6, #0f766e)",
                      border: "none",
                    }}
                    onClick={() => onOpenAdmin({ initialPreset: "kino_movies" })}
                  >
                    👑 Админ самбараас Кино нэмэх
                  </button>
                )}
                {activeKinoGenre ? (
                  <button
                    type="button"
                    className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                    onClick={() => onSelectCategory?.(KINO_CATEGORY_ID)}
                  >
                    Бүх Кино руу буцах
                  </button>
                ) : (
                  <button
                    type="button"
                    className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                    onClick={() => onSelectCategory?.("all")}
                  >
                    Нүүр хуудас руу буцах
                  </button>
                )}
              </div>
            </>
          ) : isAdultMovieView ? (
            <>
              <div style={{ fontSize: 36 }}>
                {activeAdultGenre ? activeAdultGenre.emoji : "🔞"}
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                {activeAdultGenre
                  ? `«${activeAdultGenre.label}» төрөлд одоогоор нэмэгдсэн 18+ кино алга байна`
                  : "Насанд хүрэгчдийн (18+) кино хэсэгт одоогоор контент алга байна"}
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                {onOpenAdmin
                  ? activeAdultGenre
                    ? `Админ самбараас 18+ кино нэмж эсвэл байгаа кинонд «${activeAdultGenre.label}» төрөл оноосноор энд харагдана.`
                    : "Админ самбараас «🔞 18+ Кино (TMDB)» эсвэл «➕ Өөрийн видео шууд нэмэх» хэсгээр нэмсний дараа энд тоглох болно."
                  : "Админ удахгүй энэ хэсэгт насанд хүрэгчдийн (18+) кино нэмэх болно."}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                  justifyContent: "center",
                  marginTop: 4,
                }}
              >
                {onOpenAdmin && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenAdmin({ initialPreset: "adult_movies" })}
                  >
                    👑 Админ самбараас 18+ Кино нэмэх
                  </button>
                )}
                {activeAdultGenre ? (
                  <button
                    type="button"
                    className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                    onClick={() => onSelectCategory?.(ADULT_MOVIE_CATEGORY_ID)}
                  >
                    Бүх 18+ Кино руу буцах
                  </button>
                ) : (
                  <button
                    type="button"
                    className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                    onClick={() => onSelectCategory?.("all")}
                  >
                    Нүүр хуудас руу буцах
                  </button>
                )}
              </div>
            </>
          ) : isAnimeView ? (
            <>
              <div style={{ fontSize: 36 }}>🎌</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                Анимэ хэсэгт одоогоор нэмэгдсэн контент алга байна
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                {onOpenAdmin
                  ? "Админ самбараас «🎌 Бүх Анимэ» хэсгээр анимэ нэмснээр зөвхөн эрх олгосон хэрэглэгчдэд энд харагдах болно."
                  : "Админ удахгүй энэ хэсэгт анимэ нэмэх болно."}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                  justifyContent: "center",
                  marginTop: 4,
                }}
              >
                {onOpenAdmin && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenAdmin({ initialPreset: "anime_all" })}
                    style={{
                      background: "linear-gradient(135deg, #6366f1, #4f46e5)",
                      border: "none",
                    }}
                  >
                    👑 Админ самбараас Анимэ нэмэх
                  </button>
                )}
                <button
                  type="button"
                  className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                  onClick={() => onSelectCategory?.("all")}
                >
                  Нүүр хуудас руу буцах
                </button>
              </div>
            </>
          ) : hentaiOnly && activeHentaiGenre ? (
            <>
              <div style={{ fontSize: 34 }}>{activeHentaiGenre.emoji}</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                «{activeHentaiGenre.label}» төрөлд одоогоор нэмэгдсэн Хентай алга байна
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                Админ самбараас Хентай нэмж эсвэл байгаа Хентайд «{activeHentaiGenre.label}»
                төрөл оноосноор энд харагдах болно.
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                  justifyContent: "center",
                  marginTop: 4,
                }}
              >
                {onOpenAdmin && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenAdmin({ initialPreset: "hentai_all" })}
                  >
                    👑 Админ самбараас Хентай нэмэх
                  </button>
                )}
                <button
                  type="button"
                  className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                  onClick={() => onSelectCategory?.("all")}
                >
                  Бүх төрөл рүү буцах
                </button>
              </div>
            </>
          ) : hentaiOnly ? (
            <>
              <div style={{ fontSize: 34 }}>🔞</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                Одоогоор сайтад нэмэгдсэн Хентай алга байна
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                Админ самбараас «🔞 Бүх Хентай» хэсгээр Хентай нэмж төрлүүдийг нь
                сонгосноор нүүр хуудсанд төрөл төрлөөрөө харагдах болно.
              </div>
              {onOpenAdmin && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ marginTop: 4 }}
                  onClick={() => onOpenAdmin({ initialPreset: "hentai_all" })}
                >
                  👑 Админ самбараас Хентай нэмэх
                </button>
              )}
            </>
          ) : activeCategory === "adult" ? (
            <>
              <div style={{ fontSize: 32 }}>🔞</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                18+ Порн видео хэсэгт одоогоор нэмэгдсэн видео алга байна
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                Админ самбараас TMDB-ийн «🔞 Порн / 18+ Кино» эсвэл «➕ Өөрийн видео
                шууд нэмэх» хэсгээр линкээ оруулж нэмсний дараа энд тоглох болно.
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                  justifyContent: "center",
                  marginTop: 4,
                }}
              >
                {onOpenAdmin && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenAdmin({ initialPreset: "adult_movies" })}
                  >
                    👑 Админ самбараас 18+ Видео нэмэх
                  </button>
                )}
                <button
                  type="button"
                  className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                  onClick={() => onSelectCategory?.("all")}
                >
                  Нүүр хуудас руу буцах
                </button>
              </div>
            </>
          ) : activeCategory === "hentai" ? (
            <>
              <div style={{ fontSize: 32 }}>🔞</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                Хентай ангилалд одоогоор нэмэгдсэн контент алга байна
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                Админ самбараас «🔞 Бүх Хентай» хэсгээс нэмээд анги тус бүрийн
                видео линкээ оруулсны дараа энд тоглох болно.
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                  justifyContent: "center",
                  marginTop: 4,
                }}
              >
                {onOpenAdmin && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenAdmin({ initialPreset: "hentai_all" })}
                  >
                    👑 Админ самбараас Хентай нэмэх
                  </button>
                )}
                <button
                  type="button"
                  className={onOpenAdmin ? "btn btn-secondary" : "btn btn-primary"}
                  onClick={() => onSelectCategory?.("all")}
                >
                  Нүүр хуудас руу буцах
                </button>
              </div>
            </>
          ) : activeCategory !== "all" ? (
            <>
              <div style={{ fontSize: 30 }}>🎬</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                Энэ ангилалд одоогоор нэмэгдсэн кино алга байна
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 420 }}>
                Админ энэ ангилалд кино эсвэл драма нэмсний дараа энд харагдах болно.
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: 4 }}
                onClick={() => onSelectCategory?.("all")}
              >
                Нүүр хуудас руу буцах
              </button>
            </>
          ) : (
            <>
              <div style={{ fontSize: 34 }}>🎬</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                Одоогоор сайтад нэмэгдсэн кино алга байна
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 440 }}>
                Зөвхөн админаас сайтад нэмсэн кино болон цувралууд энд харагдана.
              </div>
              {onOpenAdmin && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ marginTop: 4 }}
                  onClick={() => onOpenAdmin()}
                >
                  👑 Админ самбараас кино нэмэх
                </button>
              )}
            </>
          )}
        </div>
      )}

      <section className="kat-social-section" aria-label="Сошиал">
        <div className="kat-social-banner">
          <div className="kat-social-banner-info">
            <span className="kat-social-banner-kicker">
              <SocialIcon size={13} />
              СОШИАЛ
            </span>
            <h2 className="kat-social-banner-title">Бидэнтэй нэгдээрэй</h2>
            <p className="kat-social-banner-sub">
              Шинэ анги, мэдээ мэдээлэл болон урамшууллыг манай Facebook хуудсаас
              цаг алдалгүй аваарай.
            </p>
          </div>
          <div className="kat-social-banner-actions">
            <a
              href={FACEBOOK_PAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="kat-social-fb-btn"
              onClick={(e) => openSocialLink(FACEBOOK_PAGE_URL, e)}
            >
              <FacebookIcon size={17} />
              <span>Facebook</span>
              <ExternalLinkIcon size={13} />
            </a>
            {onOpenSocial && (
              <button
                type="button"
                className="kat-social-more-btn"
                onClick={onOpenSocial}
              >
                Сошиал хэсэг →
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
