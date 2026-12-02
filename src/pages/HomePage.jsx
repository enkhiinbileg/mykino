import { useState, useEffect, useMemo, useCallback } from "react";
import MediaCard from "../components/MediaCard";
import TrendingCarousel from "../components/TrendingCarousel";
import { PlayIcon, StarIcon } from "../components/Icons";
import { NAV_CATEGORIES } from "../components/Sidebar";
import { imgUrl, tmdbFetch } from "../utils/api";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";
import {
  ADMIN_CATEGORIES,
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
  isHentaiCatalogItem,
} from "../utils/adminCatalog";
import { isSupabaseReady } from "../utils/supabase";
import { getMongolSubsManifest } from "../utils/mongolSubtitles";
import {
  getCachedMediaMetadata,
  pickPreferredMongolianText,
} from "../utils/aiSubtitleTranslator";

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

export default function HomePage({
  loading = false,
  onSelect,
  inProgress = [],
  offline,
  onRetry,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  history = [],
  apiKey,
  activeCategory = "all",
  onSelectCategory,
  onOpenAdmin = null,
}) {
  const [recommendedItems, setRecommendedItems] = useState([]);
  const [adminItems, setAdminItems] = useState(() => getPublicAdminCatalog());
  const [syncingCatalog, setSyncingCatalog] = useState(
    () =>
      getPublicAdminCatalog().length === 0 &&
      !hasCompletedInitialCatalogSync() &&
      isSupabaseReady(),
  );
  const [onlyMongolSubs, setOnlyMongolSubs] = useState(false);
  const [selectedYear, setSelectedYear] = useState("all");
  const [selectedMinRating, setSelectedMinRating] = useState("all");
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

  const [, setMetaTick] = useState(0);

  useEffect(() => {
    const syncAdmin = () => setAdminItems(getPublicAdminCatalog());
    const syncMeta = () => setMetaTick((n) => n + 1);
    window.addEventListener("streambert:admin-catalog-changed", syncAdmin);
    window.addEventListener("streambert:media-meta-changed", syncMeta);
    if (!hasCompletedInitialCatalogSync() && isSupabaseReady()) {
      ensureAdminCatalogSynced().finally(() => {
        setAdminItems(getPublicAdminCatalog());
        setSyncingCatalog(false);
      });
    } else {
      setSyncingCatalog(false);
    }
    return () => {
      window.removeEventListener("streambert:admin-catalog-changed", syncAdmin);
      window.removeEventListener("streambert:media-meta-changed", syncMeta);
    };
  }, []);

  const isLoading = Boolean(loading || syncingCatalog);

  const adminCatalogMap = useMemo(
    () => buildAdminCatalogMap(adminItems),
    [adminItems],
  );

  const visibleInProgress = useMemo(
    () => filterItemsToAdminCatalog(inProgress, adminCatalogMap),
    [inProgress, adminCatalogMap],
  );

  const visibleHistory = useMemo(
    () => filterItemsToAdminCatalog(history, adminCatalogMap),
    [history, adminCatalogMap],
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

  const yearBuckets = useMemo(() => {
    const source =
      activeCategory === "hentai"
        ? adminItems.filter((a) => isHentaiCatalogItem(a))
        : activeCategory === "adult"
          ? adminItems.filter((a) => (a.categories || []).includes("adult"))
          : adminItems.filter((a) => !isAdultCatalogItem(a));
    return getAvailableYearBuckets(source.length > 0 ? source : adminItems);
  }, [adminItems, activeCategory]);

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
    activeCategory === "hentai" || activeCategory === "adult";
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
    return filterItemsToAdminCatalog(recommendedItems, adminCatalogMap).filter(
      (item) => !itemRestricted(item) && !isAdultCatalogItem(item),
    );
  }, [recommendedItems, adminCatalogMap, itemRestricted]);

  // Fetch personalised recommendations from recent history, strictly limited to site-added titles
  useEffect(() => {
    if (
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
    () => adminItems.filter((a) => !isAdultCatalogItem(a)),
    [adminItems],
  );

  const adminFeaturedItems = useMemo(
    () =>
      adminItems.filter((a) => {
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
    () => adminItems.filter((a) => (a.categories || []).includes("kdrama")),
    [adminItems],
  );
  const adminMovieItems = useMemo(
    () => adminItems.filter((a) => (a.categories || []).includes("movies")),
    [adminItems],
  );
  const adminSeriesItems = useMemo(
    () => adminItems.filter((a) => (a.categories || []).includes("series")),
    [adminItems],
  );
  const adminCdramaItems = useMemo(
    () => adminItems.filter((a) => (a.categories || []).includes("cdrama")),
    [adminItems],
  );
  const adminJdramaItems = useMemo(
    () => adminItems.filter((a) => (a.categories || []).includes("jdrama")),
    [adminItems],
  );
  const adminTop10Items = useMemo(
    () => adminItems.filter((a) => (a.categories || []).includes("top10")),
    [adminItems],
  );
  const adminHentaiItems = useMemo(
    () => adminItems.filter((a) => (a.categories || []).includes("hentai")),
    [adminItems],
  );
  const adminAdultItems = useMemo(
    () => adminItems.filter((a) => (a.categories || []).includes("adult")),
    [adminItems],
  );

  // Pick Hero Banner item strictly from added catalog items
  const hero = useMemo(() => {
    if (showHentaiGate) return null;
    if (adminItems.length === 0) return null;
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
        return pinnedHero;
      }
      return filteredPool[0] || null;
    }

    if (
      pinnedHero &&
      (pinnedHero.categories || []).includes(activeCategory) &&
      filterSubItems([pinnedHero]).length > 0
    ) {
      return pinnedHero;
    }
    return filteredPool[0] || null;
  }, [
    showHentaiGate,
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

  // Quick-watch episode strip items strictly from added catalog items
  const quickStripItems = useMemo(() => {
    if (isAdultTab) return [];
    const safeInProgress = visibleInProgress.filter(
      (i) => !isAdultCatalogItem(i),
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
    isAdultTab,
    visibleInProgress,
    filterSubItems,
    adminKdramaItems,
    adminSeriesItems,
    adminCdramaItems,
    adminJdramaItems,
    nonAdultAdminItems,
  ]);

  const heroTypeLabel = useMemo(() => {
    if (!hero) return "Эрэлттэй · Кино";
    if (activeCategory === "kdrama") return "Эрэлттэй · Солонгос драма";
    if (activeCategory === "cdrama") return "Эрэлттэй · Хятад драма";
    if (activeCategory === "jdrama") return "Эрэлттэй · Япон драма";
    if (activeCategory === "hentai") return "🔞 18+ · Хентай";
    if (activeCategory === "adult") return "🔞 18+ · Порн видео";
    return hero.media_type === "tv" ? "Эрэлттэй · Цуврал" : "Эрэлттэй · Кино";
  }, [hero, activeCategory]);

  const visibleCount = useMemo(() => {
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
      <div className="kat-mobile-catbar" role="tablist" aria-label="Ангилал">
        {NAV_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className={`kat-mobile-chip${activeCategory === cat.id ? " active" : ""}`}
            onClick={() => onSelectCategory?.(cat.id)}
          >
            {cat.label}
          </button>
        ))}
        {yearBuckets.years.length > 0 && (
          <select
            aria-label="Оноор шүүх"
            className={`kat-mobile-chip kat-mobile-year-select${selectedYear !== "all" ? " active" : ""}`}
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
          >
            <option value="all">📅 Бүх он</option>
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
          className={`kat-mobile-chip kat-mobile-year-select${selectedMinRating !== "all" ? " active" : ""}`}
          value={selectedMinRating}
          onChange={(e) => setSelectedMinRating(e.target.value)}
        >
          {RATING_FILTER_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`kat-mobile-chip${onlyMongolSubs ? " active" : ""}`}
          onClick={() => setOnlyMongolSubs((v) => !v)}
        >
          🇲🇳 Монгол хадмалтай
        </button>
      </div>

      {/* Desktop year, rating & subtitle filter bar */}
      {!showHentaiGate && (
      <div className="kat-desktop-filterbar">
        <div
          className="kat-year-filter-group"
          style={{ flexWrap: "wrap", rowGap: 8 }}
        >
          {yearBuckets.years.length > 0 && (
            <>
              <span
                style={{
                  fontSize: 12,
                  color: "var(--text3)",
                  fontWeight: 600,
                  marginRight: 2,
                }}
              >
                📅 Он:
              </span>
              <button
                type="button"
                className={`kat-year-pill${selectedYear === "all" ? " active" : ""}`}
                onClick={() => setSelectedYear("all")}
              >
                Бүгд
              </button>
              {yearBuckets.years.slice(0, 5).map((y) => (
                <button
                  key={y}
                  type="button"
                  className={`kat-year-pill${selectedYear === y ? " active" : ""}`}
                  onClick={() =>
                    setSelectedYear((prev) => (prev === y ? "all" : y))
                  }
                >
                  {y}
                </button>
              ))}
              {(yearBuckets.years.length > 5 ||
                yearBuckets.decades.length > 0) && (
                <select
                  aria-label="Он болон арван жилээр шүүх"
                  className={`kat-year-select${
                    selectedYear !== "all" &&
                    !yearBuckets.years.slice(0, 5).includes(selectedYear)
                      ? " active"
                      : ""
                  }`}
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(e.target.value)}
                >
                  <option value="all">Бусад он…</option>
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
            </>
          )}

          <span
            style={{
              fontSize: 12,
              color: "var(--text3)",
              fontWeight: 600,
              marginLeft: yearBuckets.years.length > 0 ? 10 : 0,
              marginRight: 2,
            }}
          >
            ⭐ Үнэлгээ:
          </span>
          {[
            { id: "all", label: "Бүгд" },
            { id: "9", label: "★ 9+" },
            { id: "8", label: "★ 8+" },
            { id: "7", label: "★ 7+" },
            { id: "6", label: "★ 6+" },
            { id: "5", label: "★ 5+" },
          ].map((r) => (
            <button
              key={r.id}
              type="button"
              className={`kat-year-pill${selectedMinRating === r.id ? " active" : ""}`}
              onClick={() =>
                setSelectedMinRating((prev) =>
                  r.id !== "all" && prev === r.id ? "all" : r.id,
                )
              }
            >
              {r.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`btn ${onlyMongolSubs ? "btn-primary" : "btn-ghost"}`}
          style={{ fontSize: 12.5, padding: "6px 13px", borderRadius: 999 }}
          onClick={() => setOnlyMongolSubs((v) => !v)}
        >
          🇲🇳 {onlyMongolSubs ? "Зөвхөн Монгол хадмалтай ✓" : "Монгол хадмалтай шүүх"}
        </button>
      </div>
      )}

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
      {!isLoading && hero && (() => {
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
        return (
          <div className="hero">
            <div
              className="hero-bg"
              style={{
                backgroundImage: `url(${imgUrl(hero.backdrop_path || hero.poster_path, "original")})`,
              }}
            />
            <div className="hero-gradient" />
            <div className="hero-content">
              <div className="hero-type">{heroTypeLabel}</div>
              <div className="hero-title">{heroDisplayTitle}</div>
              <div className="hero-meta">
                {hero.vote_average > 0 && (
                  <span className="hero-rating">
                    <StarIcon /> {Number(hero.vote_average).toFixed(1)}
                  </span>
                )}
                <span>
                  {(hero.release_date || hero.first_air_date || "").slice(0, 4)}
                </span>
              </div>
              <div className="hero-overview">{heroDisplayOverview}</div>
              <div className="hero-actions">
                <button
                  className="btn btn-primary"
                  onClick={() => onSelect(hero)}
                >
                  <PlayIcon /> Шууд үзэх
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => onSelect(hero)}
                >
                  Дэлгэрэнгүй
                </button>
              </div>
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
            return (
              <div
                key={`quick_${item.media_type || "tv"}_${item.id}`}
                className="kat-quick-card"
                onClick={() => onSelect(item)}
              >
                <div className="kat-quick-left">
                  <span className="kat-quick-play">▶</span>
                  <span className="kat-quick-title">
                    {title}{" "}
                    <span className="kat-quick-ep">
                      {isTv ? `• ${epNum}-р анги` : "• Кино"}
                    </span>
                  </span>
                </div>
                <span className="kat-quick-action">Үзэх ›</span>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Continue Watching Row (Site-Added Only) ── */}
      {!isLoading &&
        filterSubItems(
          visibleInProgress.filter((i) => !isAdultCatalogItem(i)),
        ).length > 0 &&
        activeCategory === "all" && (
          <TrendingCarousel
            items={filterSubItems(
              visibleInProgress.filter((i) => !isAdultCatalogItem(i)),
            )}
            title="Үргэлжлүүлэн үзэх"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
          />
        )}

      {/* ── Admin Featured Row ── */}
      {!isLoading &&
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
          selectedMinRating !== "all" ? (
            <>
              <div style={{ fontSize: 30 }}>
                {onlyMongolSubs
                  ? "🇲🇳"
                  : selectedMinRating !== "all"
                    ? "⭐"
                    : "📅"}
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                {[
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
                кино одоогоор олдсонгүй
              </div>
              <div style={{ fontSize: 13, color: "var(--text2)", maxWidth: 420 }}>
                Та шүүлтүүрийг арилгаж сайтад нэмэгдсэн бүх кино болон цувралыг
                үзэх эсвэл өөр ангилал сонгоно уу.
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: 4 }}
                onClick={() => {
                  setOnlyMongolSubs(false);
                  setSelectedYear("all");
                  setSelectedMinRating("all");
                }}
              >
                Шүүлтүүрийг цэвэрлэх
              </button>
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
    </div>
  );
}
