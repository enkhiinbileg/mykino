import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import {
  getAdminCatalog,
  buildAdminCatalogMap,
  normalizeCatalogMediaType,
  getAvailableYearBuckets,
  matchesYearFilter,
  getItemReleaseYear,
  formatYearFilterLabel,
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
) {
  const q = String(query || "").trim().toLowerCase();
  const hasYearFilter = Boolean(yearFilter && yearFilter !== "all");
  if (!q && !hasYearFilter) return [];
  const adminList = Array.isArray(catalog) ? catalog : getAdminCatalog();
  if (adminList.length === 0) return [];

  const adminMap = buildAdminCatalogMap(adminList);

  const localMatches = q
    ? adminList.filter((item) => {
        if (hasYearFilter && !matchesYearFilter(item, yearFilter)) return false;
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
    : adminList.filter((item) => matchesYearFilter(item, yearFilter));

  const seen = new Set();
  const merged = [];

  const pushIfCataloged = (item) => {
    if (!item || item.media_type === "person" || !item.id) return;
    const mt = normalizeCatalogMediaType(item);
    const key = `${mt}_${Number(item.id)}`;
    const catalogEntry = adminMap.get(key);
    if (!catalogEntry || seen.has(key)) return;
    if (hasYearFilter && !matchesYearFilter(catalogEntry, yearFilter)) return;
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
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState(loadHistory);
  const [catalogTick, setCatalogTick] = useState(0);
  const inputRef = useRef();

  const yearBuckets = useMemo(() => {
    void catalogTick;
    return getAvailableYearBuckets(getAdminCatalog());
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
    if (!query.trim() && yearFilter === "all") {
      setResults([]);
      setLoading(false);
      return;
    }
    let mounted = true;
    const immediateLocal = buildHybridSearchResults(query, [], null, yearFilter);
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
            buildHybridSearchResults(query, data.results || [], null, yearFilter),
          );
        }
      } catch {
        if (mounted) {
          setResults(buildHybridSearchResults(query, [], null, yearFilter));
        }
      }
      if (mounted) setLoading(false);
    }, 320);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [query, yearFilter, apiKey, offline, catalogTick]);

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

  const showHistory = !query && yearFilter === "all" && history.length > 0;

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
          <SearchIcon />
          <input
            ref={inputRef}
            className="search-input"
            placeholder="Кино, цуврал, драма, анимэ хайх..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKey}
          />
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
          {query || yearFilter !== "all" ? (
            <button
              className="btn btn-ghost btn-icon"
              onClick={() => {
                setQuery("");
                setYearFilter("all");
              }}
              title="Шүүлтүүр арилгах"
            >
              <CloseIcon />
            </button>
          ) : (
            <button className="btn btn-ghost btn-icon" onClick={onClose}>
              <CloseIcon />
            </button>
          )}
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

          {!loading && (query || yearFilter !== "all") && results.length === 0 && (
            <div className="search-empty">
              {query
                ? `"${query}"${yearFilter !== "all" ? ` (${formatYearFilterLabel(yearFilter)})` : ""} хайлтаар илэрц олдсонгүй`
                : `${formatYearFilterLabel(yearFilter)}-д нэмэгдсэн кино олдсонгүй`}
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
              Кино болон цувралын нэр бичиж хайна уу &nbsp;·&nbsp; <kbd>ESC</kbd> хаах
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
