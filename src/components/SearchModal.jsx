import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import {
  getPublicAdminCatalog,
  buildAdminCatalogMap,
  normalizeCatalogMediaType,
  getAvailableYearBuckets,
  matchesYearFilter,
  matchesRatingFilter,
  getItemReleaseYear,
  formatYearFilterLabel,
  formatRatingFilterLabel,
  RATING_FILTER_OPTIONS,
} from "../utils/adminCatalog";
import { hasMongolSubtitle } from "../utils/mongolSubtitles";
import {
  getCachedMediaMetadata,
  pickPreferredMongolianText,
} from "../utils/aiSubtitleTranslator";
import { SearchIcon, CloseIcon } from "./Icons";
import { storage } from "../utils/storage";

const HISTORY_KEY = "searchHistory";
const MAX_HISTORY = 12;

export function buildHybridSearchResults(
  query,
  tmdbResults = [],
  catalog = null,
  yearFilter = "all",
  ratingFilter = "all",
) {
  const q = String(query || "").trim().toLowerCase();
  const hasYearFilter = Boolean(yearFilter && yearFilter !== "all");
  const hasRatingFilter = Boolean(ratingFilter && ratingFilter !== "all");
  if (!q && !hasYearFilter && !hasRatingFilter) return [];
  const adminList = getPublicAdminCatalog(Array.isArray(catalog) ? catalog : null);
  if (adminList.length === 0) return [];

  const adminMap = buildAdminCatalogMap(adminList);

  const localMatches = q
    ? adminList.filter((item) => {
        if (hasYearFilter && !matchesYearFilter(item, yearFilter)) return false;
        if (hasRatingFilter && !matchesRatingFilter(item, ratingFilter)) {
          return false;
        }
        const yearStr = getItemReleaseYear(item);
        const cached = getCachedMediaMetadata(
          normalizeCatalogMediaType(item),
          item.id,
        );
        const fields = [
          item.customTitle,
          cached?.title,
          item.title,
          item.name,
          item.originalTitle,
          yearStr,
        ]
          .filter(Boolean)
          .map((s) => String(s).toLowerCase());
        return fields.some((f) => f.includes(q));
      })
    : adminList.filter(
        (item) =>
          (!hasYearFilter || matchesYearFilter(item, yearFilter)) &&
          (!hasRatingFilter || matchesRatingFilter(item, ratingFilter)),
      );

  const seen = new Set();
  const merged = [];

  const pushIfCataloged = (item) => {
    if (!item || item.media_type === "person" || !item.id) return;
    const mt = normalizeCatalogMediaType(item);
    const key = `${mt}_${Number(item.id)}`;
    const catalogEntry = adminMap.get(key);
    if (!catalogEntry || seen.has(key)) return;
    if (hasYearFilter && !matchesYearFilter(catalogEntry, yearFilter)) return;
    if (hasRatingFilter && !matchesRatingFilter(catalogEntry, ratingFilter)) {
      return;
    }
    seen.add(key);
    merged.push({ ...catalogEntry, media_type: mt });
  };

  for (const item of localMatches) {
    pushIfCataloged(item);
    if (merged.length >= 16) return merged;
  }

  if (Array.isArray(tmdbResults)) {
    for (const item of tmdbResults) {
      pushIfCataloged(item);
      if (merged.length >= 16) break;
    }
  }

  return merged;
}

function loadHistory() {
  return storage.get(HISTORY_KEY) || [];
}

function saveHistory(history) {
  storage.set(HISTORY_KEY, history);
}

export default function SearchModal({ apiKey, onSelect, onClose, offline }) {
  const [query, setQuery] = useState("");
  const [yearFilter, setYearFilter] = useState("all");
  const [ratingFilter, setRatingFilter] = useState("all");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState(loadHistory);
  const [catalogTick, setCatalogTick] = useState(0);
  const inputRef = useRef();

  const yearBuckets = useMemo(() => {
    void catalogTick;
    return getAvailableYearBuckets(getPublicAdminCatalog());
  }, [catalogTick]);

  useEffect(() => {
    const sync = () => setCatalogTick((t) => t + 1);
    window.addEventListener("streambert:admin-catalog-changed", sync);
    return () =>
      window.removeEventListener("streambert:admin-catalog-changed", sync);
  }, []);

  useEffect(() => {
    const tid = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(tid);
  }, []);

  useEffect(() => {
    if (!query.trim() && yearFilter === "all" && ratingFilter === "all") {
      setResults([]);
      setLoading(false);
      return;
    }
    let mounted = true;
    const immediateLocal = buildHybridSearchResults(
      query,
      [],
      null,
      yearFilter,
      ratingFilter,
    );
    setResults(immediateLocal);

    if (!query.trim() || offline || !apiKey) {
      setLoading(false);
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(immediateLocal.length === 0);
      try {
        const data = await tmdbFetch(
          `/search/multi?query=${encodeURIComponent(query)}&page=1`,
          apiKey,
        );
        if (mounted) {
          setResults(
            buildHybridSearchResults(
              query,
              data.results || [],
              null,
              yearFilter,
              ratingFilter,
            ),
          );
        }
      } catch {
        if (mounted) {
          setResults(
            buildHybridSearchResults(query, [], null, yearFilter, ratingFilter),
          );
        }
      }
      if (mounted) setLoading(false);
    }, 320);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [query, yearFilter, ratingFilter, apiKey, offline, catalogTick]);

  const addToHistory = useCallback((term) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setHistory((prev) => {
      const next = [trimmed, ...prev.filter((h) => h !== trimmed)].slice(
        0,
        MAX_HISTORY,
      );
      saveHistory(next);
      return next;
    });
  }, []);

  const removeFromHistory = useCallback((e, term) => {
    e.stopPropagation();
    setHistory((prev) => {
      const next = prev.filter((h) => h !== term);
      saveHistory(next);
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    saveHistory([]);
  }, []);

  const handleSelect = (r) => {
    const trimmed = query.trim();
    if (trimmed) {
      const next = [trimmed, ...history.filter((h) => h !== trimmed)].slice(
        0,
        MAX_HISTORY,
      );
      saveHistory(next);
      setHistory(next);
    }
    onSelect(r);
    onClose();
  };

  const handleHistoryClick = useCallback((term) => {
    setQuery(term);
    inputRef.current?.focus();
  }, []);

  const handleKey = (e) => {
    if (e.key === "Escape") onClose();
    if (e.key === "Enter" && query.trim()) addToHistory(query);
  };

  const showHistory =
    !query && yearFilter === "all" && ratingFilter === "all" && history.length > 0;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Кино болон цуврал хайх"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="search-box">
        <div className="search-input-wrap">
          <div className="search-input-row">
            <SearchIcon />
            <input
              ref={inputRef}
              className="search-input"
              placeholder="Кино, цуврал, драма, анимэ хайх..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKey}
            />
            {query || yearFilter !== "all" || ratingFilter !== "all" ? (
              <button
                className="btn btn-ghost btn-icon"
                onClick={() => {
                  setQuery("");
                  setYearFilter("all");
                  setRatingFilter("all");
                }}
                title="Шүүлтүүр арилгах"
                aria-label="Шүүлтүүр арилгах"
              >
                <CloseIcon />
              </button>
            ) : (
              <button
                className="btn btn-ghost btn-icon"
                onClick={onClose}
                aria-label="Хаах"
              >
                <CloseIcon />
              </button>
            )}
          </div>
          <div className="search-filter-row">
            {yearBuckets.years.length > 0 && (
              <select
                aria-label="Оноор шүүх"
                className={`kat-year-select${yearFilter !== "all" ? " active" : ""}`}
                style={{ flexShrink: 0 }}
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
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
              className={`kat-year-select${ratingFilter !== "all" ? " active" : ""}`}
              style={{ flexShrink: 0 }}
              value={ratingFilter}
              onChange={(e) => setRatingFilter(e.target.value)}
            >
              {RATING_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="search-results">
          {offline && (
            <div
              style={{
                padding: "12px 20px",
                background: "rgba(255,165,0,0.1)",
                borderBottom: "1px solid var(--border)",
                fontSize: 13,
                color: "#ff9800",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              🌐 Офлайн горим — зөвхөн хадгалагдсан каталогоос хайж байна.
            </div>
          )}

          {!offline && loading && (
            <div className="loader">
              <div className="spinner" />
            </div>
          )}

          {!loading &&
            (query || yearFilter !== "all" || ratingFilter !== "all") &&
            results.length === 0 && (
              <div className="search-empty">
                {query
                  ? `"${query}"${
                      yearFilter !== "all" || ratingFilter !== "all"
                        ? ` (${[
                            yearFilter !== "all"
                              ? formatYearFilterLabel(yearFilter)
                              : null,
                            ratingFilter !== "all"
                              ? formatRatingFilterLabel(ratingFilter)
                              : null,
                          ]
                            .filter(Boolean)
                            .join(", ")})`
                        : ""
                    } хайлтаар илэрц олдсонгүй`
                  : `${[
                      yearFilter !== "all"
                        ? formatYearFilterLabel(yearFilter)
                        : null,
                      ratingFilter !== "all"
                        ? formatRatingFilterLabel(ratingFilter)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")} кино олдсонгүй`}
              </div>
            )}

          {!loading &&
            results.map((r) => (
              <div
                key={`${r.media_type}_${r.id}`}
                className="search-result"
                onClick={() => handleSelect(r)}
              >
                <img
                  src={
                    r.poster_path
                      ? imgUrl(r.poster_path, "w92")
                      : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='58'%3E%3Crect fill='%23222' width='40' height='58'/%3E%3C/svg%3E"
                  }
                  alt=""
                />
                <div className="search-result-info">
                  <div className="search-result-title">
                    {pickPreferredMongolianText(
                      r.customTitle,
                      getCachedMediaMetadata(
                        r.media_type === "tv" ? "tv" : "movie",
                        r.id,
                      )?.title,
                      r.title,
                      r.name,
                    )}
                    {(r.media_type === "movie" && hasMongolSubtitle(`movie_${r.id}`)) && (
                      <span
                        style={{
                          marginLeft: 6,
                          fontSize: 10.5,
                          color: "#3ecf8e",
                          fontWeight: 700,
                        }}
                      >
                        MN
                      </span>
                    )}
                  </div>
                  <div className="search-result-meta">
                    {(r.release_date || r.first_air_date || "").slice(0, 4)}
                    {r.vote_average ? ` · ★ ${r.vote_average.toFixed(1)}` : ""}
                  </div>
                </div>
                <span
                  className={`search-result-type ${r.media_type === "tv" ? "type-tv" : "type-movie"}`}
                >
                  {r.media_type === "tv" ? "Цуврал" : "Кино"}
                </span>
              </div>
            ))}

          {showHistory && (
            <div className="search-history">
              <div className="search-history-header">
                <span className="search-history-label">Сүүлд хайсан</span>
                <button className="search-history-clear" onClick={clearHistory}>
                  Бүгдийг устгах
                </button>
              </div>
              {history.map((term) => (
                <div
                  key={term}
                  className="search-history-item"
                  onClick={() => handleHistoryClick(term)}
                >
                  <span className="search-history-icon">
                    <SearchIcon />
                  </span>
                  <span className="search-history-term">{term}</span>
                  <button
                    className="search-history-remove"
                    onClick={(e) => removeFromHistory(e, term)}
                    title="Устгах"
                  >
                    <CloseIcon />
                  </button>
                </div>
              ))}
            </div>
          )}

          {!query && yearFilter === "all" && history.length === 0 && (
            <div className="search-hint">
              Кино болон цувралын нэр бичиж хайна уу
              <span className="search-hint-kbd">
                {" "}· <kbd>ESC</kbd> хаах
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
