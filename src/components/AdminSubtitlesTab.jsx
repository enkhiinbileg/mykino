import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  getMongolSubsManifest,
  syncMongolSubsManifest,
  getSubKey,
} from "../utils/mongolSubtitles";
import { parseEpisodeSubKey } from "../utils/adminActivityLog";
import { imgUrl } from "../utils/api";
import AdminSrtEditorPanel from "./AdminSrtEditorPanel";
import { AdminSrtUploadButton } from "./MongolSubtitleOverlay";

function formatShortDate(ts) {
  const num = Number(ts) || 0;
  if (!num) return "—";
  try {
    return new Date(num).toLocaleDateString("mn-MN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function AdminSubtitlesTab({
  catalog = [],
  onSelect,
  onToast,
}) {
  const [manifest, setManifest] = useState(() => getMongolSubsManifest());
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all"); // "all" | "movie" | "tv"
  const [selectedSubKey, setSelectedSubKey] = useState(null);
  const [mobileView, setMobileView] = useState("list"); // "list" | "detail"

  // Create / jump to any catalog title's subtitle (even if no .SRT uploaded yet)
  const [showNewPicker, setShowNewPicker] = useState(false);
  const [newCatalogKey, setNewCatalogKey] = useState("");
  const [newSeason, setNewSeason] = useState(1);
  const [newEpisode, setNewEpisode] = useState(1);

  const rootRef = useRef(null);

  const handleSync = useCallback(
    async ({ silent = false } = {}) => {
      setSyncing(true);
      try {
        const fresh = await syncMongolSubsManifest({ forceNotify: false });
        setManifest({ ...(fresh || getMongolSubsManifest()) });
        if (!silent) {
          onToast?.("✓ Хадмалын жагсаалт Supabase-ээс шинэчлэгдлээ!");
        }
      } finally {
        setSyncing(false);
      }
    },
    [onToast],
  );

  useEffect(() => {
    handleSync({ silent: true });
    const onSubChanged = () => {
      setManifest({ ...getMongolSubsManifest() });
    };
    window.addEventListener("streambert:mongol-subs-changed", onSubChanged);
    return () =>
      window.removeEventListener(
        "streambert:mongol-subs-changed",
        onSubChanged,
      );
  }, [handleSync]);

  // Index catalog by "movie_<id>" and "tv_<id>" for fast title/poster matching
  const catalogMap = useMemo(() => {
    const map = new Map();
    for (const item of catalog || []) {
      if (!item?.id) continue;
      const mt =
        item.media_type === "tv" || (!item.title && item.name) ? "tv" : "movie";
      map.set(`${mt}_${item.id}`, item);
    }
    return map;
  }, [catalog]);

  // Build normalized, sorted list of all subtitle entries
  const subtitleRows = useMemo(() => {
    const out = [];
    for (const [key, entry] of Object.entries(manifest || {})) {
      if (!key || key.startsWith("__config_") || !entry) continue;
      const parsed = parseEpisodeSubKey(key);
      const mediaType = parsed?.mediaType || (key.startsWith("tv_") ? "tv" : "movie");
      const tmdbId = parsed?.tmdbId || null;
      const season = parsed?.season ?? null;
      const episode = parsed?.episode ?? null;
      const catalogItem = tmdbId ? catalogMap.get(`${mediaType}_${tmdbId}`) || null : null;

      const episodeLabel =
        mediaType === "tv" && season != null && episode != null
          ? `S${season}E${episode}`
          : "Кино";
      const displayTitle =
        catalogItem?.title ||
        catalogItem?.name ||
        String(entry.title || "")
          .replace(/\s+S\d+E\d+\s*$/i, "")
          .trim() ||
        key;
      const posterSrc = catalogItem?.poster_path
        ? imgUrl(catalogItem.poster_path, "w92")
        : "";

      out.push({
        subKey: key,
        mediaType,
        tmdbId,
        season,
        episode,
        episodeLabel,
        displayTitle,
        fileName: entry.fileName || `${key}.srt`,
        updatedAt: Number(entry.updatedAt) || 0,
        posterSrc,
        catalogItem,
      });
    }
    out.sort((a, b) => b.updatedAt - a.updatedAt);
    return out;
  }, [manifest, catalogMap]);

  const counts = useMemo(() => {
    let movie = 0;
    let tv = 0;
    for (const r of subtitleRows) {
      if (r.mediaType === "tv") tv += 1;
      else movie += 1;
    }
    return { all: subtitleRows.length, movie, tv };
  }, [subtitleRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subtitleRows.filter((r) => {
      if (typeFilter !== "all" && r.mediaType !== typeFilter) return false;
      if (!q) return true;
      return (
        r.displayTitle.toLowerCase().includes(q) ||
        r.subKey.toLowerCase().includes(q) ||
        r.episodeLabel.toLowerCase().includes(q) ||
        r.fileName.toLowerCase().includes(q)
      );
    });
  }, [subtitleRows, typeFilter, search]);

  // Auto-select first entry on desktop when none is selected yet
  useEffect(() => {
    if (!selectedSubKey && subtitleRows.length > 0) {
      setSelectedSubKey(subtitleRows[0].subKey);
    }
  }, [selectedSubKey, subtitleRows]);

  const selectedMeta = useMemo(() => {
    if (!selectedSubKey) return null;
    const found = subtitleRows.find((r) => r.subKey === selectedSubKey);
    if (found) return found;
    const parsed = parseEpisodeSubKey(selectedSubKey);
    const mediaType =
      parsed?.mediaType || (selectedSubKey.startsWith("tv_") ? "tv" : "movie");
    const catalogItem = parsed?.tmdbId
      ? catalogMap.get(`${mediaType}_${parsed.tmdbId}`) || null
      : null;
    return {
      subKey: selectedSubKey,
      mediaType,
      tmdbId: parsed?.tmdbId || null,
      season: parsed?.season ?? null,
      episode: parsed?.episode ?? null,
      episodeLabel:
        mediaType === "tv" && parsed?.season != null && parsed?.episode != null
          ? `S${parsed.season}E${parsed.episode}`
          : "Кино",
      displayTitle: catalogItem?.title || catalogItem?.name || selectedSubKey,
      fileName: `${selectedSubKey}.mn.srt`,
      updatedAt: 0,
      posterSrc: catalogItem?.poster_path
        ? imgUrl(catalogItem.poster_path, "w92")
        : "",
      catalogItem,
    };
  }, [selectedSubKey, subtitleRows, catalogMap]);

  const openSubKey = (key, { openMobile = true } = {}) => {
    setSelectedSubKey(key);
    if (openMobile) {
      setMobileView("detail");
      try {
        rootRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
      } catch {}
    }
  };

  const selectedCatalogOption = useMemo(() => {
    if (!newCatalogKey) return null;
    return catalogMap.get(newCatalogKey) || null;
  }, [newCatalogKey, catalogMap]);

  const selectedNewIsTv = useMemo(() => {
    if (!selectedCatalogOption) return false;
    return (
      selectedCatalogOption.media_type === "tv" ||
      (!selectedCatalogOption.title && Boolean(selectedCatalogOption.name))
    );
  }, [selectedCatalogOption]);

  const handleOpenNewSubtitle = () => {
    if (!selectedCatalogOption) {
      onToast?.("⚠️ Жагсаалтаас кино эсвэл цуврал сонгоно уу.");
      return;
    }
    const mt = selectedNewIsTv ? "tv" : "movie";
    const key =
      mt === "tv"
        ? getSubKey("tv", selectedCatalogOption.id, Math.max(1, Number(newSeason) || 1), Math.max(1, Number(newEpisode) || 1))
        : getSubKey("movie", selectedCatalogOption.id);
    setShowNewPicker(false);
    openSubKey(key, { openMobile: true });
  };

  return (
    <div ref={rootRef} className="asub-shell">
      {/* Top Bar */}
      <div className="asub-topbar">
        <div className="asub-topbar-head">
          <div>
            <div className="asub-title">📝 Хадмал Засварлах & Хадгалах Төв</div>
            <div className="asub-sub">
              Бүх кино, цуврал, анимэний монгол .SRT хадмалыг мөрөөр эсвэл түүхийгээр засаж шууд Supabase-д хадгална
            </div>
          </div>
          <div className="asub-topbar-actions">
            <button
              type="button"
              className="btn btn-primary asub-new-btn"
              onClick={() => setShowNewPicker((v) => !v)}
            >
              ➕ Шинэ хадмал
            </button>
            <button
              type="button"
              className="btn btn-secondary asub-sync-btn"
              disabled={syncing}
              onClick={() => handleSync({ silent: false })}
              title="Supabase-ээс хадмалын жагсаалт шинэчлэх"
            >
              <span className={syncing ? "asup-spin" : ""}>🔄</span>
              <span>Шинэчлэх</span>
            </button>
          </div>
        </div>

        {/* Optional Quick New Subtitle Picker */}
        {showNewPicker && (
          <div className="asub-new-picker">
            <select
              className="kat-auth-input asub-new-select"
              value={newCatalogKey}
              onChange={(e) => setNewCatalogKey(e.target.value)}
            >
              <option value="">— Каталогоос кино / цуврал сонгох —</option>
              {(catalog || []).map((item) => {
                const mt =
                  item.media_type === "tv" || (!item.title && item.name)
                    ? "tv"
                    : "movie";
                const k = `${mt}_${item.id}`;
                return (
                  <option key={k} value={k}>
                    {mt === "tv" ? "📺" : "🎬"} {item.title || item.name} (#{item.id})
                  </option>
                );
              })}
            </select>

            {selectedNewIsTv && (
              <div className="asub-new-se-pair">
                <label className="asub-new-se-field">
                  <span>Бүлэг</span>
                  <input
                    type="number"
                    min={1}
                    className="kat-auth-input"
                    value={newSeason}
                    onChange={(e) => setNewSeason(e.target.value)}
                  />
                </label>
                <label className="asub-new-se-field">
                  <span>Анги</span>
                  <input
                    type="number"
                    min={1}
                    className="kat-auth-input"
                    value={newEpisode}
                    onChange={(e) => setNewEpisode(e.target.value)}
                  />
                </label>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              onClick={handleOpenNewSubtitle}
              style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 800 }}
            >
              ✏️ Засварлагч нээх
            </button>
          </div>
        )}

        {/* Search & Type Filter Row */}
        <div className="asub-filter-row">
          <div className="asub-type-pills">
            {[
              { id: "all", label: `Бүгд (${counts.all})` },
              { id: "movie", label: `🎬 Кино (${counts.movie})` },
              { id: "tv", label: `📺 Цуврал / Анимэ (${counts.tv})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`asub-type-pill${typeFilter === f.id ? " active" : ""}`}
                onClick={() => setTypeFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="asub-search-wrap">
            <span className="asub-search-ico" aria-hidden="true">
              🔍
            </span>
            <input
              type="search"
              className="kat-auth-input asub-search-input"
              placeholder="Нэр, S1E2, эсвэл subKey хайх…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="asup-search-clear"
                onClick={() => setSearch("")}
                aria-label="Хайлт цэвэрлэх"
              >
                ✕
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Sticky Back Bar (shown <= 960px when editing) */}
      {selectedMeta && (
        <div
          className={`asub-mobile-detail-bar${mobileView === "detail" ? " is-open" : ""}`}
        >
          <button
            type="button"
            className="asup-mobile-back-btn"
            onClick={() => setMobileView("list")}
          >
            <span>←</span>
            <span>Жагсаалт</span>
          </button>
          <div className="asub-mobile-detail-meta">
            <div className="asub-mobile-detail-title">
              {selectedMeta.displayTitle}
            </div>
            <div className="asub-mobile-detail-sub">
              {selectedMeta.episodeLabel} · {selectedMeta.subKey}
            </div>
          </div>
        </div>
      )}

      {/* Responsive 2-Pane Workspace (Master-Detail on Mobile <= 960px) */}
      <div className="asub-workspace" data-mobile-view={mobileView}>
        {/* Pane 1: Subtitle Files List */}
        <aside className="asub-list-pane">
          <div className="asup-pane-header">
            <div className="asup-pane-header-title">
              <span>Бүртгэлтэй хадмалууд</span>
              <span className="asup-queue-count-pill">
                {filteredRows.length}
              </span>
            </div>
          </div>

          <div className="asub-list-scroll">
            {filteredRows.length === 0 ? (
              <div className="asup-empty-state">
                <div className="asup-empty-ico">📝</div>
                <div>
                  {subtitleRows.length === 0
                    ? "Одоогоор хадмал бүртгэгдээгүй байна. Дээрээс «➕ Шинэ хадмал» дарж үүсгэнэ үү."
                    : "Хайлтад тохирох хадмал олдсонгүй."}
                </div>
              </div>
            ) : (
              filteredRows.map((row) => {
                const active = row.subKey === selectedSubKey;
                return (
                  <button
                    key={row.subKey}
                    type="button"
                    className={`asub-row-card${active ? " active" : ""}`}
                    onClick={() => openSubKey(row.subKey, { openMobile: true })}
                  >
                    {row.posterSrc ? (
                      <img
                        src={row.posterSrc}
                        alt={row.displayTitle}
                        className="asub-row-poster"
                        loading="lazy"
                      />
                    ) : (
                      <div className="asub-row-poster asub-row-poster--placeholder">
                        {row.mediaType === "tv" ? "📺" : "🎬"}
                      </div>
                    )}

                    <div className="asub-row-info">
                      <div className="asub-row-title">{row.displayTitle}</div>
                      <div className="asub-row-meta">
                        <span
                          className={`asub-ep-pill${row.mediaType === "tv" ? " is-tv" : ""}`}
                        >
                          {row.episodeLabel}
                        </span>
                        <span className="asub-key-txt">{row.subKey}</span>
                      </div>
                      <div className="asub-row-date">
                        Шинэчилсэн: {formatShortDate(row.updatedAt)}
                      </div>
                    </div>

                    <span className="asub-row-arrow" aria-hidden="true">
                      ✏️
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Pane 2: Full SRT Cue & Raw Editor */}
        <section className="asub-editor-pane">
          {!selectedMeta ? (
            <div className="asup-empty-state asup-empty-state--full">
              <div className="asup-empty-ico">✏️</div>
              <div style={{ fontWeight: 700, color: "#fff" }}>
                Засах хадмалаа сонгоно уу
              </div>
              <div>
                Зүүн талын жагсаалтаас кино эсвэл ангийг сонгоод шууд мөрөөр нь засаж
                хадгална уу.
              </div>
            </div>
          ) : (
            <>
              <div className="asub-editor-head">
                <div className="asub-editor-identity">
                  {selectedMeta.posterSrc && (
                    <img
                      src={selectedMeta.posterSrc}
                      alt={selectedMeta.displayTitle}
                      className="asub-editor-poster"
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div className="asub-editor-title">
                      {selectedMeta.displayTitle}
                    </div>
                    <div className="asub-editor-sub">
                      <span
                        className={`asub-ep-pill${selectedMeta.mediaType === "tv" ? " is-tv" : ""}`}
                      >
                        {selectedMeta.episodeLabel}
                      </span>
                      <code style={{ fontSize: 11.5, color: "var(--text3)" }}>
                        {selectedMeta.subKey}
                      </code>
                    </div>
                  </div>
                </div>

                <div className="asub-editor-head-actions">
                  <AdminSrtUploadButton
                    subKey={selectedMeta.subKey}
                    title={`${selectedMeta.displayTitle} ${selectedMeta.episodeLabel}`.trim()}
                    compact
                    onToast={onToast}
                  />
                  {selectedMeta.catalogItem && onSelect && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "6px 11px", fontSize: 12 }}
                      onClick={() => onSelect(selectedMeta.catalogItem)}
                    >
                      ▶ Үзэх
                    </button>
                  )}
                </div>
              </div>

              <div className="asub-editor-body">
                <AdminSrtEditorPanel
                  key={selectedMeta.subKey}
                  subKey={selectedMeta.subKey}
                  mediaTitle={selectedMeta.displayTitle}
                  episodeLabel={selectedMeta.episodeLabel}
                  embedded
                  onShowToast={onToast}
                />
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
