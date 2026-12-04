import { useState, useRef, useCallback, memo, useEffect } from "react";
import MediaCard from "./MediaCard";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";
import { tmdbFetch } from "../utils/api";
import { getProgressKey } from "../utils/watchProgress";

const TrendingCarousel = memo(function TrendingCarousel({
  items = [],
  title = "Trending",
  onSelect,
  ratingsMap = {},
  watched,
  onMarkWatched,
  onMarkUnwatched,
  isSaved = null,
  onToggleSave = null,
  onExploreAll,
  fetchMoreEndpoint = null,
  apiKey = null,
  mediaType = "tv",
  defaultExpanded = false,
  hideHeader = false,
  progressMap = null,
  continueWatching = false,
}) {
  const rowRef = useRef(null);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [extraItems, setExtraItems] = useState([]);
  const [nextPage, setNextPage] = useState(3);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: true });

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  useEffect(() => {
    setExtraItems([]);
    setNextPage(3);
    setHasMore(true);
  }, [fetchMoreEndpoint]);

  const allDisplayItems = useCallback(() => {
    if (extraItems.length === 0) return items;
    const seen = new Set(items.map((i) => i.id));
    const uniqueExtra = extraItems.filter((i) => {
      if (seen.has(i.id)) return false;
      seen.add(i.id);
      return true;
    });
    return [...items, ...uniqueExtra];
  }, [items, extraItems])();

  const handleLoadMore = async () => {
    if (!fetchMoreEndpoint || !apiKey || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const sep = fetchMoreEndpoint.includes("?") ? "&" : "?";
      const [data1, data2] = await Promise.all([
        tmdbFetch(`${fetchMoreEndpoint}${sep}page=${nextPage}`, apiKey),
        tmdbFetch(`${fetchMoreEndpoint}${sep}page=${nextPage + 1}`, apiKey),
      ]);
      const batch = [
        ...(data1?.results || []),
        ...(data2?.results || []),
      ].map((i) => ({
        ...i,
        media_type: i.media_type || mediaType,
      }));
      if (batch.length === 0) {
        setHasMore(false);
      } else {
        setExtraItems((prev) => [...prev, ...batch]);
        setNextPage((p) => p + 2);
      }
    } catch {
      // ignore error
    } finally {
      setLoadingMore(false);
    }
  };

  const updateScrollEdges = useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setScrollEdges({
      left: el.scrollLeft > 8,
      right: maxScroll > 8 && el.scrollLeft < maxScroll - 8,
    });
  }, []);

  useEffect(() => {
    if (expanded) return;
    const id = requestAnimationFrame(updateScrollEdges);
    window.addEventListener("resize", updateScrollEdges);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("resize", updateScrollEdges);
    };
  }, [expanded, allDisplayItems.length, updateScrollEdges]);

  const scrollByAmount = useCallback((dir) => {
    const el = rowRef.current;
    if (!el) return;
    const step = Math.max(el.clientWidth * 0.78, 320);
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  }, []);

  if (!allDisplayItems || allDisplayItems.length === 0) return null;

  const showExploreBtn = Boolean(onExploreAll || allDisplayItems.length > 6);

  const handleExplore = () => {
    if (onExploreAll) {
      onExploreAll();
    } else {
      setExpanded((prev) => !prev);
    }
  };

  return (
    <section className="kat-section">
      {!hideHeader && (
        <div className="kat-section-header">
          <div className="kat-section-title-wrap">
            <span className="kat-section-bar" />
            <h2 className="kat-section-title">
              {title}
              <span className="kat-section-count">
                {fetchMoreEndpoint && hasMore
                  ? `${allDisplayItems.length}+`
                  : allDisplayItems.length}
              </span>
            </h2>
          </div>
          {showExploreBtn && (
            <button
              type="button"
              className="kat-explore-btn"
              onClick={handleExplore}
            >
              {expanded ? "Хураах ↑" : "Бүгдийг харах →"}
            </button>
          )}
        </div>
      )}

      {expanded ? (
        <div>
          <div className="cards-grid">
            {allDisplayItems.map((item) => {
              const type = item.media_type === "tv" ? "tv" : "movie";
              const rk = `${type}_${item.id}`;
              const rd = ratingsMap[rk] || {};
              const pk = item._pk || getProgressKey(item);
              const cardKey = pk || rk;
              const cardProgress = progressMap
                ? (pk ? progressMap[pk] || 0 : 0) || item._progress || 0
                : item._progress || 0;
              return (
                <MediaCard
                  key={cardKey}
                  item={item}
                  onClick={() => onSelect?.(item)}
                  progress={cardProgress}
                  continueWatching={continueWatching}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  saved={typeof isSaved === "function" ? isSaved(item) : false}
                  onToggleSave={onToggleSave}
                  ageRating={rd.cert}
                  restricted={rd.restricted}
                />
              );
            })}
          </div>
          {fetchMoreEndpoint && apiKey && hasMore && (
            <div
              style={{
                display: "flex",
                justifyContent: "center",
                marginTop: 24,
              }}
            >
              <button
                className="btn btn-secondary"
                onClick={handleLoadMore}
                disabled={loadingMore}
                style={{
                  padding: "11px 28px",
                  fontSize: 14,
                  fontWeight: 600,
                  borderRadius: 8,
                }}
              >
                {loadingMore
                  ? "Ачааллаж байна…"
                  : "Илүү олон кино ачаалах (+40) ↓"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="kat-row-wrapper">
          {scrollEdges.left && (
            <button
              type="button"
              className="kat-row-arrow kat-row-arrow--left"
              onClick={() => scrollByAmount(-1)}
              aria-label="Scroll left"
            >
              <ChevronLeftIcon size={22} />
            </button>
          )}

          <div
            className="kat-row-scroll"
            ref={rowRef}
            onScroll={updateScrollEdges}
          >
            {allDisplayItems.map((item) => {
              const type = item.media_type === "tv" ? "tv" : "movie";
              const rk = `${type}_${item.id}`;
              const rd = ratingsMap[rk] || {};
              const pk = item._pk || getProgressKey(item);
              const cardKey = pk || rk;
              const cardProgress = progressMap
                ? (pk ? progressMap[pk] || 0 : 0) || item._progress || 0
                : item._progress || 0;
              return (
                <div key={cardKey} className="kat-row-item">
                  <MediaCard
                    item={item}
                    onClick={() => onSelect?.(item)}
                    progress={cardProgress}
                    continueWatching={continueWatching}
                    watched={watched}
                    onMarkWatched={onMarkWatched}
                    onMarkUnwatched={onMarkUnwatched}
                    saved={typeof isSaved === "function" ? isSaved(item) : false}
                    onToggleSave={onToggleSave}
                    ageRating={rd.cert}
                    restricted={rd.restricted}
                  />
                </div>
              );
            })}
          </div>

          {scrollEdges.right && (
            <button
              type="button"
              className="kat-row-arrow kat-row-arrow--right"
              onClick={() => scrollByAmount(1)}
              aria-label="Scroll right"
            >
              <ChevronRightIcon size={22} />
            </button>
          )}
        </div>
      )}
    </section>
  );
});

export default TrendingCarousel;
