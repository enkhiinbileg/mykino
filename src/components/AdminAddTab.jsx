import { useState, useEffect, useMemo, useRef } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import { storage } from "../utils/storage";
import {
  addOrUpdateAdminItem,
  buildAdminCatalogMap,
  formatYearFilterLabel,
  getCatalogItemKey,
  guessDefaultAdminCategories,
  matchesYearFilter,
  parseTmdbLookupInput,
} from "../utils/adminCatalog";
import { enqueueMediaAutoTranslateJob } from "../utils/aiSubtitleTranslator";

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

/** Builds a TMDB Discover endpoint filtered by exact year or decade bucket. */
export function buildDiscoverEndpointWithYear(preset, yearFilter = "all") {
  if (!preset) return "/discover/movie?sort_by=popularity.desc";
  if (!yearFilter || yearFilter === "all") return preset.endpoint;

  const isTv = preset.mediaType === "tv";
  let baseEndpoint = preset.endpoint;
  if (preset.id === "trending_movie") {
    baseEndpoint = "/discover/movie?sort_by=popularity.desc";
  } else if (preset.id === "trending_tv") {
    baseEndpoint = "/discover/tv?sort_by=popularity.desc";
  } else if (preset.id === "top_movie") {
    baseEndpoint = "/discover/movie?sort_by=vote_average.desc&vote_count.gte=200";
  }

  const sep = baseEndpoint.includes("?") ? "&" : "?";
  if (/^\d{4}$/.test(yearFilter)) {
    const param = isTv ? "first_air_date_year" : "primary_release_year";
    return `${baseEndpoint}${sep}${param}=${yearFilter}`;
  }

  const range = DECADE_DATE_RANGES[yearFilter];
  if (!range) return baseEndpoint;
  const field = isTv ? "first_air_date" : "primary_release_date";
  const parts = [];
  if (range.gte) parts.push(`${field}.gte=${range.gte}`);
  if (range.lte) parts.push(`${field}.lte=${range.lte}`);
  return parts.length > 0 ? `${baseEndpoint}${sep}${parts.join("&")}` : baseEndpoint;
}

const DISCOVER_PRESETS = [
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
];

export default function AdminAddTab({
  apiKey,
  catalog = [],
  onOpenModal,
  onToast,
}) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);

  const [discoverPreset, setDiscoverPreset] = useState("trending_movie");
  const [discoverYear, setDiscoverYear] = useState("all");
  const [discoverPage, setDiscoverPage] = useState(1);
  const [discoverItems, setDiscoverItems] = useState([]);
  const [loadingDiscover, setLoadingDiscover] = useState(false);

  const [hideAdded, setHideAdded] = useState(false);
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

  const catalogMap = useMemo(() => buildAdminCatalogMap(catalog), [catalog]);

  // Search TMDB by title, TMDB URL, or TMDB ID
  useEffect(() => {
    const q = query.trim();
    if (!q || !apiKey) {
      setSearchResults([]);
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
              return data?.id ? { ...data, media_type: mt } : null;
            }),
          );
          if (!cancelled) {
            const valid = settled
              .map((r) => (r.status === "fulfilled" ? r.value : null))
              .filter(Boolean);
            setSearchResults(valid);
          }
          return;
        }

        const data = await tmdbFetch(
          `/search/multi?query=${encodeURIComponent(q)}&page=1`,
          apiKey,
        );
        if (!cancelled) {
          const valid = (data.results || []).filter(
            (r) => r.media_type === "movie" || r.media_type === "tv",
          );
          setSearchResults(valid);
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, apiKey]);

  // Load TMDB Discover presets when search query is empty
  useEffect(() => {
    if (query.trim() || !apiKey) return;
    let cancelled = false;
    const preset =
      DISCOVER_PRESETS.find((p) => p.id === discoverPreset) ||
      DISCOVER_PRESETS[0];
    const endpoint = buildDiscoverEndpointWithYear(preset, discoverYear);
    const sep = endpoint.includes("?") ? "&" : "?";

    setLoadingDiscover(true);
    tmdbFetch(`${endpoint}${sep}page=${discoverPage}`, apiKey)
      .then((data) => {
        if (cancelled) return;
        const items = (data?.results || []).map((i) => ({
          ...i,
          media_type: i.media_type || preset.mediaType,
        }));
        setDiscoverItems(items);
      })
      .catch(() => {
        if (!cancelled) setDiscoverItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDiscover(false);
      });

    return () => {
      cancelled = true;
    };
  }, [query, apiKey, discoverPreset, discoverPage, discoverYear]);

  const directLookupActive = useMemo(
    () => Boolean(parseTmdbLookupInput(query.trim())),
    [query],
  );
  const rawDisplayList = query.trim() ? searchResults : discoverItems;
  const displayList = useMemo(() => {
    return rawDisplayList.filter((item) => {
      if (hideAdded && catalogMap.has(getCatalogItemKey(item))) return false;
      if (
        discoverYear !== "all" &&
        !directLookupActive &&
        !matchesYearFilter(item, discoverYear)
      ) {
        return false;
      }
      return true;
    });
  }, [rawDisplayList, hideAdded, catalogMap, discoverYear, directLookupActive]);

  const addSingleItemNow = (
    item,
    {
      translateMeta = true,
      translateSubs = false,
      localizePoster = false,
    } = {},
  ) => {
    const mt = item.media_type === "tv" ? "tv" : "movie";
    const categories = guessDefaultAdminCategories(item, mt);

    addOrUpdateAdminItem(
      {
        ...item,
        media_type: mt,
        originalPosterPath: item.poster_path || null,
        originalBackdropPath: item.backdrop_path || null,
      },
      {
        categories,
        isHero: false,
        posterPath: item.poster_path || "",
        backdropPath: item.backdrop_path || "",
      },
    );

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
      });
      const aiEnabled =
        autoTranslateOnAdd || autoTranslateSubsOnAdd || autoLocalizePosterOnAdd;
      onToast?.(
        aiEnabled
          ? `✓ «${item.title || item.name}» сайтад нэмэгдлээ — AI бүх мэдээллийг Монгол болгож байна!`
          : `✓ «${item.title || item.name}» сайтад амжилттай нэмэгдлээ!`,
      );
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
      });
      added++;
    }

    setBulkAdding(false);
    setBulkProgress(null);
    bulkAbortRef.current = null;
    setSelectedMap(new Map());
    onToast?.(`✓ ${added} кино/цуврал сайтад амжилттай нэмэгдлээ!`);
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
          <select
            className={`kat-year-select${discoverYear !== "all" ? " active" : ""}`}
            value={discoverYear}
            onChange={(e) => {
              setDiscoverYear(e.target.value);
              setDiscoverPage(1);
            }}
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
          placeholder="Киноны нэр, TMDB линк (themoviedb.org/tv/...) эсвэл ID бичнэ үү..."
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
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {DISCOVER_PRESETS.map((p) => {
              const active = discoverPreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setDiscoverPreset(p.id);
                    setDiscoverPage(1);
                  }}
                  style={{
                    padding: "6px 13px",
                    borderRadius: 20,
                    fontSize: 12.5,
                    fontWeight: 600,
                    border: "1px solid var(--border)",
                    cursor: "pointer",
                    background: active ? "var(--red)" : "var(--surface2)",
                    color: active ? "#fff" : "var(--text2)",
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={discoverPage <= 1 || loadingDiscover}
              onClick={() => setDiscoverPage((p) => Math.max(1, p - 1))}
              style={{ padding: "5px 10px", fontSize: 12 }}
            >
              ← Өмнөх
            </button>
            <span style={{ fontSize: 12, color: "var(--text3)" }}>
              Хуудас {discoverPage}
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={loadingDiscover}
              onClick={() => setDiscoverPage((p) => p + 1)}
              style={{ padding: "5px 10px", fontSize: 12 }}
            >
              Дараагийн →
            </button>
          </div>
        </div>
      )}

      {/* Bulk Selection Bar */}
      <div
        style={{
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
              ? "rgba(72, 199, 116, 0.12)"
              : "var(--surface2)",
          border:
            selectedMap.size > 0
              ? "1px solid rgba(72, 199, 116, 0.45)"
              : "1px solid var(--border)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={selectAllVisible}
            disabled={bulkAdding || displayList.length === 0}
            style={{ padding: "4px 10px", fontSize: 12 }}
          >
            ☑ Нэмээгүйг бүгдийг сонгох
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
              : `➕ Сонгосон ${selectedMap.size} киног сайтад нэмэх`}
          </button>
        )}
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
            {query.trim()
              ? `«${query}» хайлтаар${discoverYear !== "all" ? ` (${formatYearFilterLabel(discoverYear)})` : ""} илэрц олдсонгүй.`
              : discoverYear !== "all"
                ? `${formatYearFilterLabel(discoverYear)} шүүлтээр энэ хуудсанд нэмээгүй кино олдсонгүй.`
                : "Энэ хуудсанд нэмээгүй кино үлдсэнгүй."}
          </span>
          {discoverYear !== "all" && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setDiscoverYear("all");
                setDiscoverPage(1);
              }}
              style={{ padding: "4px 10px", fontSize: 12 }}
            >
              Он шүүлт цэвэрлэх
            </button>
          )}
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))",
            gap: 14,
          }}
        >
          {displayList.map((item) => {
            const mt = item.media_type === "tv" ? "tv" : "movie";
            const key = getCatalogItemKey({ ...item, media_type: mt });
            const existingEntry = catalogMap.get(key);
            const isAdded = Boolean(existingEntry);
            const isSelected = selectedMap.has(key);
            const isQuickBusy = quickAddingKey === key;
            const poster = imgUrl(
              existingEntry?.poster_path || item.poster_path,
              "w185",
            );
            const title =
              existingEntry?.customTitle || item.title || item.name;
            const year = (
              item.release_date ||
              item.first_air_date ||
              ""
            ).slice(0, 4);

            return (
              <div
                key={key}
                style={{
                  display: "flex",
                  gap: 12,
                  background: "var(--surface2)",
                  border: isAdded
                    ? "1px solid rgba(72, 199, 116, 0.55)"
                    : isSelected
                      ? "1px solid rgba(99, 202, 183, 0.7)"
                      : "1px solid var(--border)",
                  borderRadius: 10,
                  padding: 10,
                  alignItems: "flex-start",
                  position: "relative",
                }}
              >
                <label
                  style={{
                    position: "absolute",
                    top: 8,
                    right: 8,
                    cursor: "pointer",
                  }}
                  title="Олноор нэмэхэд сонгох"
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    disabled={bulkAdding}
                    onChange={() => toggleSelectItem({ ...item, media_type: mt })}
                    style={{ width: 15, height: 15, accentColor: "#10b981" }}
                  />
                </label>

                {poster ? (
                  <img
                    src={poster}
                    alt={title}
                    style={{
                      width: 58,
                      height: 86,
                      objectFit: "cover",
                      borderRadius: 6,
                      flexShrink: 0,
                    }}
                  />
                ) : (
                  <div
                    style={{
                      width: 58,
                      height: 86,
                      background: "var(--surface3)",
                      borderRadius: 6,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 20,
                      flexShrink: 0,
                    }}
                  >
                    🎬
                  </div>
                )}

                <div style={{ flex: 1, minWidth: 0, paddingRight: 18 }}>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      color: "var(--text)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    title={title}
                  >
                    {title}
                  </div>
                  <div
                    style={{
                      fontSize: 11.5,
                      color: "var(--text3)",
                      marginTop: 3,
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      flexWrap: "wrap",
                    }}
                  >
                    <span>{year || "—"}</span>
                    <span style={{ color: "var(--red)", fontWeight: 600 }}>
                      {mt === "tv" ? "Цуврал" : "Кино"}
                    </span>
                    {item.vote_average > 0 && (
                      <span style={{ color: "#f5c518" }}>
                        ★ {Number(item.vote_average).toFixed(1)}
                      </span>
                    )}
                  </div>

                  {isAdded ? (
                    <div
                      style={{
                        display: "flex",
                        gap: 6,
                        marginTop: 9,
                        alignItems: "center",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: "#6ee7b7",
                          background: "rgba(72,199,116,0.16)",
                          padding: "3px 7px",
                          borderRadius: 5,
                        }}
                      >
                        ✓ Орсон
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => onOpenModal?.({ ...item, media_type: mt })}
                        style={{
                          flex: 1,
                          padding: "5px 8px",
                          fontSize: 11.5,
                          justifyContent: "center",
                        }}
                      >
                        ⚙️ Засах
                      </button>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        gap: 6,
                        marginTop: 9,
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
                          padding: "5px 8px",
                          fontSize: 11.5,
                          fontWeight: 700,
                          justifyContent: "center",
                          background:
                            "linear-gradient(135deg, #10b981, #059669)",
                          border: "none",
                        }}
                        title="Ангиллыг автоматаар тааруулаад модалгүйгээр шууд нэмэх"
                      >
                        {isQuickBusy ? "⏳…" : "⚡ Шууд"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          onOpenModal?.({ ...item, media_type: mt })
                        }
                        style={{
                          padding: "5px 9px",
                          fontSize: 11.5,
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
    </div>
  );
}
