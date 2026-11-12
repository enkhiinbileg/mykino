import { useState, useEffect, useMemo, useCallback } from "react";
import MediaCard from "../components/MediaCard";
import TrendingCarousel from "../components/TrendingCarousel";
import { PlayIcon, StarIcon } from "../components/Icons";
import { imgUrl, tmdbFetch } from "../utils/api";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";
import { getAdminCatalog } from "../utils/adminCatalog";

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
  trending,
  trendingTV,
  loading,
  onSelect,
  progress,
  inProgress,
  offline,
  onRetry,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  history,
  apiKey,
  activeCategory = "all",
  onSelectCategory,
}) {
  const [recommendedItems, setRecommendedItems] = useState([]);
  const [topRatedItems, setTopRatedItems] = useState([]);
  const [kdramaTrending, setKdramaTrending] = useState([]);
  const [kdramaPopular, setKdramaPopular] = useState([]);
  const [cdramaItems, setCdramaItems] = useState([]);
  const [jdramaItems, setJdramaItems] = useState([]);
  const [popularMovies, setPopularMovies] = useState([]);
  const [actionMovies, setActionMovies] = useState([]);
  const [adminItems, setAdminItems] = useState(() => getAdminCatalog());

  useEffect(() => {
    const syncAdmin = () => setAdminItems(getAdminCatalog());
    window.addEventListener("streambert:admin-catalog-changed", syncAdmin);
    return () =>
      window.removeEventListener("streambert:admin-catalog-changed", syncAdmin);
  }, []);

  // Fetch multi-page K-Drama, C-Drama, J-Drama, Popular Movies & Action Movies from TMDB Discover API
  useEffect(() => {
    if (!apiKey || offline) return;
    let cancelled = false;

    const fetchTwoPages = async (baseEndpoint, mediaType) => {
      try {
        const sep = baseEndpoint.includes("?") ? "&" : "?";
        const [p1, p2] = await Promise.all([
          tmdbFetch(`${baseEndpoint}${sep}page=1`, apiKey).catch(() => ({
            results: [],
          })),
          tmdbFetch(`${baseEndpoint}${sep}page=2`, apiKey).catch(() => ({
            results: [],
          })),
        ]);
        const combined = [...(p1.results || []), ...(p2.results || [])];
        const seen = new Set();
        return combined
          .filter((item) => {
            if (!item?.id || seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
          })
          .map((i) => ({ ...i, media_type: mediaType }));
      } catch {
        return [];
      }
    };

    Promise.all([
      fetchTwoPages(
        "/discover/tv?with_origin_country=KR&sort_by=popularity.desc",
        "tv",
      ),
      fetchTwoPages(
        "/discover/tv?with_origin_country=KR&sort_by=vote_count.desc",
        "tv",
      ),
      fetchTwoPages(
        "/discover/tv?with_origin_country=CN&sort_by=popularity.desc",
        "tv",
      ),
      fetchTwoPages(
        "/discover/tv?with_origin_country=JP&sort_by=popularity.desc",
        "tv",
      ),
      fetchTwoPages("/movie/popular", "movie"),
      fetchTwoPages(
        "/discover/movie?with_genres=28,12&sort_by=popularity.desc",
        "movie",
      ),
    ]).then(([krTrend, krPop, cnPop, jpPop, popMov, actMov]) => {
      if (cancelled) return;
      setKdramaTrending(krTrend);
      setKdramaPopular(krPop);
      setCdramaItems(cnPop);
      setJdramaItems(jpPop);
      setPopularMovies(popMov);
      setActionMovies(actMov);
    });

    return () => {
      cancelled = true;
    };
  }, [apiKey, offline]);

  // All items for batch ratings fetch
  const allItems = useMemo(
    () => [
      ...inProgress,
      ...trending.map((i) => ({ ...i, media_type: "movie" })),
      ...trendingTV.map((i) => ({ ...i, media_type: "tv" })),
      ...popularMovies,
      ...actionMovies,
      ...kdramaTrending,
      ...kdramaPopular,
      ...cdramaItems,
      ...jdramaItems,
      ...recommendedItems,
      ...topRatedItems,
    ],
    [
      inProgress,
      trending,
      trendingTV,
      popularMovies,
      actionMovies,
      kdramaTrending,
      kdramaPopular,
      cdramaItems,
      jdramaItems,
      recommendedItems,
      topRatedItems,
    ],
  );

  const { ratingsMap, ageLimitSetting } = useRatings(allItems);

  const getRating = useCallback(
    (item) => getRatingForItem(item, ratingsMap),
    [ratingsMap],
  );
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
    return recommendedItems.filter((item) => !itemRestricted(item));
  }, [recommendedItems, itemRestricted]);

  // Fetch personalised recommendations from recent history
  useEffect(() => {
    if (!apiKey || offline || !history || history.length === 0) return;
    const sources = getRecentHistoryItems(history, 5);
    if (sources.length === 0) return;

    const watchedIds = new Set(
      (history || []).map((h) => `${h.media_type || "movie"}_${h.id}`),
    );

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
        const merged = [];
        const maxLen = Math.max(...arrays.map((a) => a.length), 0);
        for (let i = 0; i < maxLen; i++) {
          for (const arr of arrays) {
            if (arr[i]) merged.push(arr[i]);
          }
        }
        const seen = new Set();
        const deduped = merged.filter((item) => {
          const key = `${item.media_type}_${item.id}`;
          if (seen.has(key) || watchedIds.has(key)) return false;
          seen.add(key);
          return true;
        });
        setRecommendedItems(deduped.slice(0, 20));
      })
      .catch(() => {});
  }, [apiKey, offline, history?.length]);

  // Fetch top rated movies + TV
  useEffect(() => {
    if (!apiKey || offline) return;
    Promise.all([
      tmdbFetch("/movie/top_rated?page=1", apiKey),
      tmdbFetch("/tv/top_rated?page=1", apiKey),
    ])
      .then(([moviesData, tvData]) => {
        const movies = (moviesData.results || []).map((i) => ({
          ...i,
          media_type: "movie",
        }));
        const tv = (tvData.results || []).map((i) => ({
          ...i,
          media_type: "tv",
        }));
        const merged = [];
        const max = Math.max(movies.length, tv.length);
        for (let i = 0; i < max; i++) {
          if (movies[i]) merged.push(movies[i]);
          if (tv[i]) merged.push(tv[i]);
        }
        setTopRatedItems(merged);
      })
      .catch(() => {});
  }, [apiKey, offline]);

  // Helper to prepend admin-added items for a given category onto an existing list
  const mergeWithAdmin = useCallback(
    (catId, baseList) => {
      const matchingAdmin = adminItems.filter((a) =>
        (a.categories || []).includes(catId),
      );
      if (matchingAdmin.length === 0) return baseList;
      const seen = new Set(
        matchingAdmin.map((a) => `${a.media_type}_${a.id}`),
      );
      const filteredBase = baseList.filter(
        (b) => !seen.has(`${b.media_type || "movie"}_${b.id}`),
      );
      return [...matchingAdmin, ...filteredBase];
    },
    [adminItems],
  );

  const adminFeaturedItems = useMemo(
    () =>
      adminItems.filter(
        (a) =>
          !a.categories ||
          a.categories.length === 0 ||
          a.categories.includes("featured"),
      ),
    [adminItems],
  );

  const mergedKdramaTrending = useMemo(
    () => mergeWithAdmin("kdrama", kdramaTrending),
    [mergeWithAdmin, kdramaTrending],
  );
  const mergedCdrama = useMemo(
    () => mergeWithAdmin("cdrama", cdramaItems),
    [mergeWithAdmin, cdramaItems],
  );
  const mergedJdrama = useMemo(
    () => mergeWithAdmin("jdrama", jdramaItems),
    [mergeWithAdmin, jdramaItems],
  );
  const mergedTopRated = useMemo(
    () => mergeWithAdmin("top10", topRatedItems),
    [mergeWithAdmin, topRatedItems],
  );

  const trendingMovieItems = useMemo(() => {
    const combined = [...trending, ...popularMovies];
    const seen = new Set();
    const base = combined
      .filter((i) => {
        if (!i?.id || seen.has(i.id)) return false;
        seen.add(i.id);
        return true;
      })
      .map((i) => ({ ...i, media_type: "movie" }));
    return mergeWithAdmin("movies", base);
  }, [trending, popularMovies, mergeWithAdmin]);

  const trendingTVItems = useMemo(
    () =>
      mergeWithAdmin(
        "series",
        trendingTV.map((i) => ({ ...i, media_type: "tv" })),
      ),
    [trendingTV, mergeWithAdmin],
  );

  // Pick Hero Banner item (keep the big Hero Banner on Home and per category!)
  const hero = useMemo(() => {
    const pinnedHero = adminItems.find((a) => a.isHero);
    let chosen = null;
    if (activeCategory === "all" && pinnedHero) chosen = pinnedHero;
    else if (activeCategory === "kdrama" && mergedKdramaTrending[0])
      chosen = mergedKdramaTrending[0];
    else if (activeCategory === "cdrama" && mergedCdrama[0])
      chosen = mergedCdrama[0];
    else if (activeCategory === "jdrama" && mergedJdrama[0])
      chosen = mergedJdrama[0];
    else if (activeCategory === "series" && trendingTVItems[0])
      chosen = trendingTVItems[0];
    else if (activeCategory === "top10" && mergedTopRated[0])
      chosen = mergedTopRated[0];
    else
      chosen = pinnedHero || trending[0] || mergedKdramaTrending[0] || null;

    if (!chosen) return null;
    const mt = chosen.media_type || (chosen.first_air_date ? "tv" : "movie");
    const override = adminItems.find(
      (a) => a.media_type === mt && Number(a.id) === Number(chosen.id),
    );
    return override ? { ...chosen, ...override } : chosen;
  }, [
    adminItems,
    activeCategory,
    trending,
    mergedKdramaTrending,
    mergedCdrama,
    mergedJdrama,
    trendingTVItems,
    mergedTopRated,
  ]);

  // Quick-watch episode strip items (Continue Watching or Top K-Drama episodes)
  const quickStripItems = useMemo(() => {
    if (inProgress && inProgress.length > 0) {
      return inProgress.slice(0, 4);
    }
    const base = kdramaTrending.length > 0 ? kdramaTrending : trendingTVItems;
    return base.slice(0, 4).map((item, idx) => ({
      ...item,
      media_type: "tv",
      episode: idx + 1,
    }));
  }, [inProgress, kdramaTrending, trendingTVItems]);

  const heroTypeLabel = useMemo(() => {
    if (!hero) return "Эрэлттэй · Кино";
    if (activeCategory === "kdrama") return "Эрэлттэй · Солонгос драма";
    if (activeCategory === "cdrama") return "Эрэлттэй · Хятад драма";
    if (activeCategory === "jdrama") return "Эрэлттэй · Япон драма";
    return hero.media_type === "tv" ? "Эрэлттэй · Цуврал" : "Эрэлттэй · Кино";
  }, [hero, activeCategory]);

  return (
    <div className="fade-in">
      {/* ── Offline ── */}
      {offline && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "60vh",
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

      {!offline && loading && (
        <div className="loader">
          <div className="spinner" />
        </div>
      )}

      {/* ── Hero Banner (Always Kept at Top!) ── */}
      {!loading && hero && (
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
            <div className="hero-title">{hero.title || hero.name}</div>
            <div className="hero-meta">
              <span className="hero-rating">
                <StarIcon /> {hero.vote_average?.toFixed(1)}
              </span>
              <span>
                {(hero.release_date || hero.first_air_date || "").slice(0, 4)}
              </span>
            </div>
            <div className="hero-overview">{hero.overview}</div>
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
      )}

      {/* ── KATDRAMA Quick-Watch Episode Strip ── */}
      {!loading && quickStripItems.length > 0 && (
        <div className="kat-quick-strip">
          {quickStripItems.map((item) => {
            const title = item.title || item.name;
            const epNum = item.episode || 1;
            return (
              <div
                key={`quick_${item.id}`}
                className="kat-quick-card"
                onClick={() => onSelect(item)}
              >
                <div className="kat-quick-left">
                  <span className="kat-quick-play">▶</span>
                  <span className="kat-quick-title">
                    {title}{" "}
                    <span className="kat-quick-ep">• {epNum}-р анги</span>
                  </span>
                </div>
                <span className="kat-quick-action">Үзэх ›</span>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Continue Watching Row (if user has inProgress items) ── */}
      {inProgress.length > 0 && activeCategory === "all" && (
        <TrendingCarousel
          items={inProgress}
          title="Үргэлжлүүлэн үзэх"
          onSelect={onSelect}
          ratingsMap={enrichedRatingsMap}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
        />
      )}

      {/* ── Admin Featured Row (if admin added items) ── */}
      {adminFeaturedItems.length > 0 && activeCategory === "all" && (
        <TrendingCarousel
          items={adminFeaturedItems}
          title="👑 Админы онцолсон кино & драма"
          onSelect={onSelect}
          ratingsMap={enrichedRatingsMap}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
        />
      )}

      {/* ── Category-filtered or All Rows (KATDRAMA Style) ── */}
      {(activeCategory === "all" || activeCategory === "kdrama") && (
        <>
          <TrendingCarousel
            items={mergedKdramaTrending}
            title="Эрэлттэй Солонгос Драма"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            fetchMoreEndpoint="/discover/tv?with_origin_country=KR&sort_by=popularity.desc"
            apiKey={apiKey}
            mediaType="tv"
            defaultExpanded={activeCategory === "kdrama"}
          />
          <TrendingCarousel
            items={kdramaPopular}
            title="Алдартай К-Драманууд"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            fetchMoreEndpoint="/discover/tv?with_origin_country=KR&sort_by=vote_count.desc"
            apiKey={apiKey}
            mediaType="tv"
            defaultExpanded={activeCategory === "kdrama"}
          />
        </>
      )}

      {(activeCategory === "all" || activeCategory === "movies") && (
        <>
          <TrendingCarousel
            items={trendingMovieItems}
            title="Эрэлттэй Кинонууд"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            fetchMoreEndpoint="/movie/popular"
            apiKey={apiKey}
            mediaType="movie"
            defaultExpanded={activeCategory === "movies"}
          />
          <TrendingCarousel
            items={actionMovies}
            title="Адал явдалт & Тулаант Кино"
            onSelect={onSelect}
            ratingsMap={enrichedRatingsMap}
            watched={watched}
            onMarkWatched={onMarkWatched}
            onMarkUnwatched={onMarkUnwatched}
            fetchMoreEndpoint="/discover/movie?with_genres=28,12&sort_by=popularity.desc"
            apiKey={apiKey}
            mediaType="movie"
            defaultExpanded={activeCategory === "movies"}
          />
        </>
      )}

      {(activeCategory === "all" || activeCategory === "series") && (
        <TrendingCarousel
          items={trendingTVItems}
          title="Эрэлттэй Цувралууд"
          onSelect={onSelect}
          ratingsMap={enrichedRatingsMap}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
          fetchMoreEndpoint="/tv/popular"
          apiKey={apiKey}
          mediaType="tv"
          defaultExpanded={activeCategory === "series"}
        />
      )}

      {(activeCategory === "all" || activeCategory === "cdrama") && (
        <TrendingCarousel
          items={mergedCdrama}
          title="Алдартай Хятад Драма"
          onSelect={onSelect}
          ratingsMap={enrichedRatingsMap}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
          fetchMoreEndpoint="/discover/tv?with_origin_country=CN&sort_by=popularity.desc"
          apiKey={apiKey}
          mediaType="tv"
          defaultExpanded={activeCategory === "cdrama"}
        />
      )}

      {(activeCategory === "all" || activeCategory === "jdrama") && (
        <TrendingCarousel
          items={mergedJdrama}
          title="Алдартай Япон Драма & Анимэ"
          onSelect={onSelect}
          ratingsMap={enrichedRatingsMap}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
          fetchMoreEndpoint="/discover/tv?with_origin_country=JP&sort_by=popularity.desc"
          apiKey={apiKey}
          mediaType="tv"
          defaultExpanded={activeCategory === "jdrama"}
        />
      )}

      {(activeCategory === "all" || activeCategory === "top10") && (
        <TrendingCarousel
          items={mergedTopRated}
          title="Шилдэг & Өндөр үнэлгээтэй"
          onSelect={onSelect}
          ratingsMap={enrichedRatingsMap}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
          fetchMoreEndpoint="/movie/top_rated"
          apiKey={apiKey}
          mediaType="movie"
          defaultExpanded={activeCategory === "top10"}
        />
      )}

      {activeCategory === "all" && filteredRecommendedItems.length > 0 && (
        <TrendingCarousel
          items={filteredRecommendedItems}
          title="Танд санал болгох"
          onSelect={onSelect}
          ratingsMap={enrichedRatingsMap}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
        />
      )}
    </div>
  );
}
