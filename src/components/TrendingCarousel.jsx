import { useState, useRef, useCallback, memo, useEffect } from "react";
import MediaCard from "./MediaCard";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";
import { tmdbFetch } from "../utils/api";

const TrendingCarousel = memo(function TrendingCarousel({
  items = [],
  title = "Trending",
  onSelect,
  ratingsMap = {},
  watched,
  onMarkWatched,
  onMarkUnwatched,
  onExploreAll,
  fetchMoreEndpoint = null,
  apiKey = null,
  mediaType = "tv",
  defaultExpanded = false,
}) {
  const rowRef = useRef(null);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [extraItems, setExtraItems] = useState([]);
  const [nextPage, setNextPage] = useState(3);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);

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

  const scrollByAmount = useCallback((dir) => {
    const el = rowRef.current;
    if (!el) return;
    const step = Math.max(el.clientWidth * 0.78, 320);
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  }, []);

  if (!allDisplayItems || allDisplayItems.length === 0) return null;

  const handleExplore = () => {
    if (onExploreAll) {
      onExploreAll();
    } else {
      setExpanded((prev) => !prev);
    }
  };

  return (
    <section className="kat-section">
      <div className="kat-section-header">
        <div className="kat-section-title-wrap">
          <span className="kat-section-bar" />
          <h2 className="kat-section-title">
            {title}{" "}
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: "var(--text3)",
                marginLeft: 6,
              }}
            >
              ({fetchMoreEndpoint && hasMore
                ? `${allDisplayItems.length}+`
                : allDisplayItems.length})
            </span>
          </h2>
        </div>
        <button className="kat-explore-btn" onClick={handleExplore}>
          {expanded ? "Хураах ↑" : "Бүгдийг харах →"}
        </button>
      </div>

      {expanded ? (
        <div>
          <div className="cards-grid">
            {allDisplayItems.map((item) => {
              const type = item.media_type === "tv" ? "tv" : "movie";
              const rk = `${type}_${item.id}`;
              const rd = ratingsMap[rk] || {};
              return (
                <MediaCard
                  key={`${type}_${item.id}`}
                  item={item}
                  onClick={() => onSelect?.(item)}
                  progress={0}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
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
          <button
            className="kat-row-arrow kat-row-arrow--left"
            onClick={() => scrollByAmount(-1)}
            aria-label="Scroll left"
          >
            <ChevronLeftIcon size={22} />
          </button>

          <div className="kat-row-scroll" ref={rowRef}>
            {allDisplayItems.map((item) => {
              const type = item.media_type === "tv" ? "tv" : "movie";
              const rk = `${type}_${item.id}`;
              const rd = ratingsMap[rk] || {};
              return (
                <div key={`${type}_${item.id}`} className="kat-row-item">
                  <MediaCard
                    item={item}
                    onClick={() => onSelect?.(item)}
                    progress={0}
                    watched={watched}
                    onMarkWatched={onMarkWatched}
                    onMarkUnwatched={onMarkUnwatched}
                    ageRating={rd.cert}
                    restricted={rd.restricted}
                  />
                </div>
              );
            })}
          </div>

          <button
            className="kat-row-arrow kat-row-arrow--right"
            onClick={() => scrollByAmount(1)}
            aria-label="Scroll right"
          >
            <ChevronRightIcon size={22} />
          </button>
        </div>
      )}
    </section>
  );
});

export default TrendingCarousel;
