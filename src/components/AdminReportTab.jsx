import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { imgUrl } from "../utils/api";
import { getAdminCatalog } from "../utils/adminCatalog";
import {
  fetchAdminActivityDataset,
  aggregateAdminActivityReport,
  buildMonthCalendarCells,
  buildAdminReportCsv,
  buildAdminReportShareText,
  formatActivityDateKey,
  LEGACY_ADMIN_ID,
} from "../utils/adminActivityLog";

const MN_WEEKDAYS = ["Ням", "Дав", "Мяг", "Лха", "Пүр", "Баа", "Бям"];
const CAL_WEEKDAYS = ["Дав", "Мяг", "Лха", "Пүр", "Баа", "Бям", "Ням"];

function shiftDateKey(baseDateKey, deltaDays) {
  const [y, m, d] = baseDateKey.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return formatActivityDateKey(dt);
}

function shiftMonthKey(monthKey, deltaMonths) {
  const [y, m] = String(monthKey || "").split("-").map(Number);
  const dt = new Date(y || 2026, (m || 1) - 1 + deltaMonths, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthTitle(monthKey) {
  const [y, m] = String(monthKey || "").split("-").map(Number);
  if (!y || !m) return monthKey;
  return `${y} оны ${m}-р сар`;
}

function formatMongolianDateLabel(dateKey, todayKey, yesterdayKey) {
  const [y, m, d] = String(dateKey || "").split("-").map(Number);
  if (!y || !m || !d) return { formatted: dateKey, badge: "" };
  const dt = new Date(y, m - 1, d);
  const weekday = MN_WEEKDAYS[dt.getDay()] || "";
  const formatted = `${y}.${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")} · ${weekday}`;
  if (dateKey === todayKey) return { formatted, badge: "Өнөөдөр" };
  if (dateKey === yesterdayKey) return { formatted, badge: "Өчигдөр" };
  return { formatted, badge: "" };
}

function formatShortTime(ts) {
  if (!ts) return "";
  try {
    const dt = new Date(ts);
    return `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

function groupEpisodesByTitle(episodeItems = []) {
  const map = new Map();
  for (const ep of episodeItems) {
    const key = ep.tmdbId ? `id_${ep.tmdbId}` : `t_${ep.title || ep.targetKey}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        tmdbId: ep.tmdbId || null,
        mediaType: ep.mediaType || "tv",
        targetKey: ep.tmdbId ? `${ep.mediaType || "tv"}_${ep.tmdbId}` : ep.targetKey,
        title: ep.title || ep.targetKey,
        episodes: [],
      });
    }
    map.get(key).episodes.push(ep);
  }
  return Array.from(map.values());
}

function renderTrendPill(delta, hasComparison) {
  if (!hasComparison) return null;
  if (delta > 0) {
    return (
      <span className="ar-trend ar-trend--up" title="Өмнөх ижил хугацаанаас өссөн">
        ↗ +{delta}
      </span>
    );
  }
  if (delta < 0) {
    return (
      <span className="ar-trend ar-trend--down" title="Өмнөх ижил хугацаанаас буурсан">
        ↘ {delta}
      </span>
    );
  }
  return (
    <span className="ar-trend ar-trend--flat" title="Өмнөх ижил хугацаатай тэнцүү">
      = 0
    </span>
  );
}

function AdminAvatar({ name, avatarUrl, isLegacy, size = 32 }) {
  const initial = (String(name || "A").trim()[0] || "A").toUpperCase();
  if (avatarUrl && !isLegacy) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          objectFit: "cover",
          border: "1px solid rgba(255,255,255,0.16)",
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: isLegacy
          ? "rgba(148, 163, 184, 0.18)"
          : "linear-gradient(135deg, #f43f5e, #e11d48)",
        border: isLegacy
          ? "1px solid rgba(148, 163, 184, 0.35)"
          : "1px solid rgba(244, 63, 94, 0.45)",
        color: isLegacy ? "#cbd5e1" : "#fff",
        fontSize: Math.round(size * 0.4),
        fontWeight: 800,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      {isLegacy ? "📦" : initial}
    </div>
  );
}

export default function AdminReportTab({ catalog = null, onSelect, onToast }) {
  const todayKey = useMemo(() => formatActivityDateKey(Date.now()), []);
  const yesterdayKey = useMemo(() => shiftDateKey(todayKey, -1), [todayKey]);

  const catalogLookup = useMemo(() => {
    const items =
      Array.isArray(catalog) && catalog.length > 0
        ? catalog
        : getAdminCatalog();
    const byKey = new Map();
    const byTmdbId = new Map();
    for (const item of items) {
      if (!item?.id) continue;
      const mt = item.media_type === "movie" ? "movie" : "tv";
      byKey.set(`${mt}_${item.id}`, item);
      if (!byTmdbId.has(Number(item.id))) {
        byTmdbId.set(Number(item.id), item);
      }
    }
    return { byKey, byTmdbId };
  }, [catalog]);

  const resolveMediaVisual = useCallback(
    (entry, size = "w185") => {
      const mt = entry?.mediaType === "movie" ? "movie" : "tv";
      const tmdbId = Number(entry?.tmdbId) || null;
      const key = tmdbId ? `${mt}_${tmdbId}` : String(entry?.targetKey || "");
      const found =
        catalogLookup.byKey.get(key) ||
        (tmdbId ? catalogLookup.byTmdbId.get(tmdbId) : null) ||
        null;
      const rawPoster = found?.poster_path || found?.originalPosterPath || null;
      const posterUrl = rawPoster ? imgUrl(rawPoster, size) : null;
      return { catalogItem: found, posterUrl };
    },
    [catalogLookup],
  );

  const handleOpenMedia = useCallback(
    (e, entry) => {
      e?.stopPropagation?.();
      if (!onSelect) return;
      const { catalogItem } = resolveMediaVisual(entry);
      if (catalogItem) {
        onSelect(catalogItem);
      } else if (entry?.tmdbId) {
        onSelect({
          id: entry.tmdbId,
          media_type: entry.mediaType === "movie" ? "movie" : "tv",
          title: entry.title || "",
          name: entry.title || "",
        });
      }
    },
    [onSelect, resolveMediaVisual],
  );

  const [dataset, setDataset] = useState({
    storageMode: "loading",
    attributedEvents: [],
    legacyEvents: [],
    admins: [],
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [preset, setPreset] = useState("30d"); // "today" | "7d" | "30d" | "month" | "all" | "custom"
  const [startDate, setStartDate] = useState(() => shiftDateKey(todayKey, -29));
  const [endDate, setEndDate] = useState(() => todayKey);
  const [selectedAdminId, setSelectedAdminId] = useState("all");
  const [includeLegacy, setIncludeLegacy] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [dismissNotice, setDismissNotice] = useState(false);

  // View controls
  const [visualMode, setVisualMode] = useState("calendar"); // "calendar" | "chart"
  const [calMonth, setCalMonth] = useState(() => todayKey.slice(0, 7));
  const [detailView, setDetailView] = useState("timeline"); // "timeline" | "table"
  const [tableSort, setTableSort] = useState({ key: "date", dir: "desc" });
  const [expandedRows, setExpandedRows] = useState({});

  const mountedRef = useRef(true);
  const onToastRef = useRef(onToast);

  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadDataset = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const res = await fetchAdminActivityDataset();
      if (!mountedRef.current) return;
      setDataset(res);
    } catch (err) {
      onToastRef.current?.(
        `⚠️ Тайлан ачаалахад алдаа гарлаа: ${err?.message || "Дахин оролдоно уу"}`,
      );
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadDataset();
    const onChanged = () => loadDataset({ silent: true });
    window.addEventListener("streambert:admin-activity-changed", onChanged);
    return () =>
      window.removeEventListener("streambert:admin-activity-changed", onChanged);
  }, [loadDataset]);

  const applyPreset = (nextPreset) => {
    setPreset(nextPreset);
    if (nextPreset === "today") {
      setStartDate(todayKey);
      setEndDate(todayKey);
      setCalMonth(todayKey.slice(0, 7));
    } else if (nextPreset === "7d") {
      setStartDate(shiftDateKey(todayKey, -6));
      setEndDate(todayKey);
      setCalMonth(todayKey.slice(0, 7));
    } else if (nextPreset === "30d") {
      setStartDate(shiftDateKey(todayKey, -29));
      setEndDate(todayKey);
      setCalMonth(todayKey.slice(0, 7));
    } else if (nextPreset === "month") {
      setStartDate(`${todayKey.slice(0, 7)}-01`);
      setEndDate(todayKey);
      setCalMonth(todayKey.slice(0, 7));
    } else if (nextPreset === "all") {
      setStartDate("");
      setEndDate("");
    }
  };

  const focusSingleDate = (dateKey) => {
    if (startDate === dateKey && endDate === dateKey) {
      applyPreset("30d");
      return;
    }
    setPreset("custom");
    setStartDate(dateKey);
    setEndDate(dateKey);
  };

  const report = useMemo(
    () =>
      aggregateAdminActivityReport({
        attributedEvents: dataset.attributedEvents,
        legacyEvents: dataset.legacyEvents,
        admins: dataset.admins,
        startDate,
        endDate,
        selectedAdminId,
        includeLegacy,
        searchQuery,
        todayKey,
      }),
    [
      dataset,
      startDate,
      endDate,
      selectedAdminId,
      includeLegacy,
      searchQuery,
      todayKey,
    ],
  );

  // Full dropdown options across all dates so changing filter never hides options
  const adminFilterOptions = useMemo(() => {
    const allAgg = aggregateAdminActivityReport({
      attributedEvents: dataset.attributedEvents,
      legacyEvents: dataset.legacyEvents,
      admins: dataset.admins,
      startDate: "",
      endDate: "",
      selectedAdminId: "all",
      includeLegacy: true,
      todayKey,
    });
    return allAgg.adminSummaries;
  }, [dataset, todayKey]);

  const calendarCells = useMemo(
    () => buildMonthCalendarCells(calMonth, report.calendarByDate, todayKey),
    [calMonth, report.calendarByDate, todayKey],
  );

  const flatTableRows = useMemo(() => {
    const rows = [];
    for (const day of report.dailyRows) {
      for (const adm of day.admins) {
        rows.push({
          rowKey: `${day.date}::${adm.adminId}`,
          date: day.date,
          ...adm,
          total: adm.hentaiCount + adm.episodeCount,
        });
      }
    }
    const { key, dir } = tableSort;
    const mult = dir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (key === "date") {
        const cmp = a.date.localeCompare(b.date) * mult;
        return cmp !== 0 ? cmp : b.total - a.total;
      }
      if (key === "hentai") return (a.hentaiCount - b.hentaiCount) * mult;
      if (key === "episode") return (a.episodeCount - b.episodeCount) * mult;
      if (key === "admin") return a.adminName.localeCompare(b.adminName) * mult;
      return (a.total - b.total) * mult;
    });
    return rows;
  }, [report.dailyRows, tableSort]);

  const allExpandableKeys = useMemo(() => {
    const keys = [];
    for (const day of report.dailyRows) {
      for (const adm of day.admins) {
        keys.push(`${day.date}::${adm.adminId}`);
      }
    }
    return keys;
  }, [report.dailyRows]);

  const allExpanded =
    allExpandableKeys.length > 0 &&
    allExpandableKeys.every((k) => Boolean(expandedRows[k]));

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedRows({});
    } else {
      const next = {};
      for (const k of allExpandableKeys) next[k] = true;
      setExpandedRows(next);
    }
  };

  const toggleExpandRow = (key) => {
    setExpandedRows((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleSort = (key) => {
    setTableSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: "desc" },
    );
  };

  const handleCopySummary = async () => {
    if (report.dailyRows.length === 0 && report.totals.hentaiCount + report.totals.episodeCount === 0) {
      onToast?.("⚠️ Хуулах тайлангийн өгөгдөл алга байна.");
      return;
    }
    const text = buildAdminReportShareText({ report, startDate, endDate });
    try {
      await navigator.clipboard?.writeText(text);
      onToast?.("✓ Тайлангийн хураангуй хуулагдлаа — чат руу шууд paste хийж болно!");
    } catch {
      onToast?.("⚠️ Clipboard руу хуулахад алдаа гарлаа.");
    }
  };

  const handleExportCsv = () => {
    if (report.dailyRows.length === 0) {
      onToast?.("⚠️ Экспорт хийх өгөгдөл олдсонгүй.");
      return;
    }
    const csv = buildAdminReportCsv(report.dailyRows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const rangeTag =
      startDate || endDate
        ? `${startDate || "start"}_${endDate || "now"}`
        : "all";
    a.download = `uzverse-admin-report-${rangeTag}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onToast?.("✓ Тайланг Excel/CSV файлаар татлаа!");
  };

  const rangeBadgeText = useMemo(() => {
    if (startDate && endDate) {
      if (startDate === endDate) return startDate.replace(/-/g, ".");
      return `${startDate.replace(/-/g, ".")} – ${endDate.replace(/-/g, ".")}`;
    }
    if (startDate) return `${startDate.replace(/-/g, ".")}-с хойш`;
    if (endDate) return `${endDate.replace(/-/g, ".")} хүртэл`;
    return "Бүх хугацаа";
  }, [startDate, endDate]);

  const maxAdminTotal = useMemo(
    () => report.adminSummaries.reduce((m, a) => Math.max(m, a.totalCount), 1),
    [report.adminSummaries],
  );

  const maxChartTotal = useMemo(
    () =>
      report.chartDays.reduce(
        (m, d) => Math.max(m, d.hentaiCount + d.episodeCount),
        1,
      ),
    [report.chartDays],
  );

  const avgEpisodesPerDay =
    report.totals.activeDays > 0
      ? (report.totals.episodeCount / report.totals.activeDays).toFixed(1)
      : "0";

  const selectedAdminLabel = useMemo(() => {
    if (selectedAdminId === "all") return "";
    const found = adminFilterOptions.find((a) => a.adminId === selectedAdminId);
    return found?.adminName || "";
  }, [selectedAdminId, adminFilterOptions]);

  const singleDateSelected = Boolean(startDate && endDate && startDate === endDate);

  const showLegacyFirstRunBanner =
    !loading &&
    !dismissNotice &&
    dataset.attributedEvents.length === 0 &&
    dataset.legacyEvents.length > 0;

  return (
    <div className="ar-root">
      {/* ── HERO HEADER & FILTER COMMAND BAR ── */}
      <div className="ar-hero-card">
        <div className="ar-hero-top">
          <div>
            <div className="ar-title-row">
              <h2 className="ar-title">📊 Админ тайлан</h2>
              <span className="ar-range-pill">
                <span className="ar-live-dot" />
                {rangeBadgeText}
              </span>
            </div>
            <div className="ar-subtitle">
              Админ бүр хэдний өдөр хэдэн хентай болон хэдэн анги нэмснийг календарь, график, чансаа ба хүснэгтээр хянах самбар.
            </div>
          </div>

          <div className="ar-actions">
            <button
              type="button"
              className="ar-action-btn"
              disabled={loading || refreshing}
              onClick={() => loadDataset({ silent: true })}
            >
              <span>🔄</span>
              {refreshing ? "Шинэчилж байна…" : "Шинэчлэх"}
            </button>
            <button
              type="button"
              className="ar-action-btn"
              disabled={loading || report.dailyRows.length === 0}
              onClick={handleCopySummary}
              title="Тайлангийн товч хураангуйг Telegram / Messenger рүү явуулахаар хуулах"
            >
              <span>📋</span>
              Хуулах
            </button>
            <button
              type="button"
              className="ar-action-btn ar-action-btn--primary"
              disabled={loading || report.dailyRows.length === 0}
              onClick={handleExportCsv}
            >
              <span>📥</span>
              Excel / CSV
            </button>
          </div>
        </div>

        {/* Presets + Date Range + Admin Filter */}
        <div className="ar-controls-bar">
          <div className="ar-seg" role="tablist" aria-label="Хугацааны шүүлтүүр">
            {[
              { id: "today", label: "Өнөөдөр" },
              { id: "7d", label: "7 хоног" },
              { id: "30d", label: "30 хоног" },
              { id: "month", label: "Энэ сар" },
              { id: "all", label: "Бүгд" },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={preset === p.id}
                className={`ar-seg-btn${preset === p.id ? " is-active" : ""}`}
                onClick={() => applyPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="ar-filter-inputs">
            <div className="ar-field">
              <label className="ar-field-label">Эхлэх</label>
              <input
                type="date"
                className="ar-input"
                value={startDate}
                onChange={(e) => {
                  setPreset("custom");
                  setStartDate(e.target.value);
                  if (e.target.value) setCalMonth(e.target.value.slice(0, 7));
                }}
              />
            </div>

            <div className="ar-field">
              <label className="ar-field-label">Дуусах</label>
              <input
                type="date"
                className="ar-input"
                value={endDate}
                onChange={(e) => {
                  setPreset("custom");
                  setEndDate(e.target.value);
                }}
              />
            </div>

            <div className="ar-field" style={{ minWidth: 195 }}>
              <label className="ar-field-label">Админ</label>
              <select
                className="ar-select"
                value={selectedAdminId}
                onChange={(e) => setSelectedAdminId(e.target.value)}
              >
                <option value="all">
                  👮 Бүх админ ({adminFilterOptions.filter((a) => !a.isLegacy).length})
                </option>
                {adminFilterOptions.map((a) => (
                  <option key={a.adminId} value={a.adminId}>
                    {a.isLegacy ? "📦 " : "👤 "}
                    {a.adminName} ({a.hentaiCount}Х / {a.episodeCount}А)
                  </option>
                ))}
              </select>
            </div>

            {dataset.legacyEvents.length > 0 && (
              <label
                className={`ar-toggle-chip${includeLegacy ? " is-on" : ""}`}
                title="Энэ систем нэмэгдэхээс өмнө орсон хентай ба ангиудыг хамт харах"
              >
                <input
                  type="checkbox"
                  checked={includeLegacy}
                  onChange={(e) => {
                    setIncludeLegacy(e.target.checked);
                    if (!e.target.checked && selectedAdminId === LEGACY_ADMIN_ID) {
                      setSelectedAdminId("all");
                    }
                  }}
                />
                Өмнөх түүх ({dataset.legacyEvents.length})
              </label>
            )}
          </div>
        </div>
      </div>

      {/* First-run helpful explanation when only legacy items exist so far */}
      {showLegacyFirstRunBanner && (
        <div className="ar-notice">
          <div>
            <strong>ℹ️ Автомат бүртгэл идэвхтэй:</strong> Өмнө нь нэмэгдсэн{" "}
            <strong>{dataset.legacyEvents.filter((e) => e.actionType === "hentai_add").length} хентай</strong> болон{" "}
            <strong>{dataset.legacyEvents.filter((e) => e.actionType === "episode_add").length} анги</strong> доор{" "}
            <em>«Өмнөх бүртгэл»</em> гэж харагдаж байна. Одооноос эхлэн админ бүр шинэ хентай эсвэл анги нэмэх бүрт{" "}
            <strong>өөрийн нэр, огноо, цагаар</strong> автоматаар бүртгэгдэнэ.
          </div>
          <button
            type="button"
            className="ar-notice-close"
            onClick={() => setDismissNotice(true)}
            aria-label="Хаах"
          >
            ✕
          </button>
        </div>
      )}

      {/* ── 4 EXECUTIVE KPI CARDS ── */}
      {loading ? (
        <div className="ar-kpi-grid">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="ar-skeleton" style={{ height: 112 }} />
          ))}
        </div>
      ) : (
        <div className="ar-kpi-grid">
          <div className="ar-kpi-card" style={{ "--kpi-accent": "#fb7185" }}>
            <div className="ar-kpi-head">
              <span className="ar-kpi-label">Нэмсэн Хентай</span>
              <span className="ar-kpi-icon">🔞</span>
            </div>
            <div className="ar-kpi-value-row">
              <span className="ar-kpi-value">
                {report.totals.hentaiCount.toLocaleString()}
              </span>
              {renderTrendPill(
                report.totals.hentaiDelta,
                report.totals.hasComparison,
              )}
            </div>
            <div className="ar-kpi-sub">
              <span>Өнөөдөр: <strong>+{report.totals.todayHentai}</strong></span>
            </div>
          </div>

          <div className="ar-kpi-card" style={{ "--kpi-accent": "#3ecf8e" }}>
            <div className="ar-kpi-head">
              <span className="ar-kpi-label">Нэмсэн Анги</span>
              <span className="ar-kpi-icon">🎬</span>
            </div>
            <div className="ar-kpi-value-row">
              <span className="ar-kpi-value">
                {report.totals.episodeCount.toLocaleString()}
              </span>
              {renderTrendPill(
                report.totals.episodeDelta,
                report.totals.hasComparison,
              )}
            </div>
            <div className="ar-kpi-sub">
              <span>Өнөөдөр: <strong>+{report.totals.todayEpisodes}</strong></span>
              {(report.totals.videoEpisodes > 0 || report.totals.subtitleEpisodes > 0) && (
                <span>
                  · 🎬 {report.totals.videoEpisodes} / 📝 {report.totals.subtitleEpisodes}
                </span>
              )}
            </div>
          </div>

          <div className="ar-kpi-card" style={{ "--kpi-accent": "#f5c518" }}>
            <div className="ar-kpi-head">
              <span className="ar-kpi-label">Өдрийн бүтээмж</span>
              <span className="ar-kpi-icon">⚡</span>
            </div>
            <div className="ar-kpi-value-row">
              <span className="ar-kpi-value">{avgEpisodesPerDay}</span>
              <span style={{ fontSize: 12, color: "var(--text3)", fontWeight: 700 }}>
                анги / өдөр
              </span>
            </div>
            <div className="ar-kpi-sub">
              <span>{report.totals.activeDays} идэвхтэй өдөр</span>
              {report.totals.peakDay && (
                <span>
                  · Дээд: <strong>{report.totals.peakDay.total}</strong> ({report.totals.peakDay.date.slice(5)})
                </span>
              )}
            </div>
          </div>

          <div className="ar-kpi-card" style={{ "--kpi-accent": "#60a5fa" }}>
            <div className="ar-kpi-head">
              <span className="ar-kpi-label">Идэвхтэй админ</span>
              <span className="ar-kpi-icon">👑</span>
            </div>
            <div className="ar-kpi-value-row">
              <span className="ar-kpi-value">{report.totals.activeAdmins}</span>
              <span style={{ fontSize: 12, color: "var(--text3)", fontWeight: 700 }}>
                / {Math.max(dataset.admins.length, report.totals.activeAdmins)} нийт
              </span>
            </div>
            <div className="ar-kpi-sub">
              {report.totals.topAdmin ? (
                <span>
                  🏆 Тэргүүлэгч: <strong>{report.totals.topAdmin.adminName}</strong>
                </span>
              ) : (
                <span>Одоогоор бүртгэл алга</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── ANALYTICS ROW: INTERACTIVE CALENDAR / BAR CHART + ADMIN LEADERBOARD ── */}
      {loading ? (
        <div className="ar-analytics-grid">
          <div className="ar-skeleton" style={{ height: 340 }} />
          <div className="ar-skeleton" style={{ height: 340 }} />
        </div>
      ) : (
        <div className="ar-analytics-grid">
          {/* Left: Calendar Heatmap OR Bar Chart */}
          <div className="ar-panel">
            <div className="ar-panel-head">
              <div>
                <div className="ar-panel-title">
                  {visualMode === "calendar"
                    ? "📅 Сарын календарь (Өдрөөр)"
                    : "📈 Өдрийн идэвхийн график"}
                </div>
                <div className="ar-panel-sub">
                  Аль ч өдөр дээр дарж тухайн өдрийн дэлгэрэнгүйг шүүж харна
                </div>
              </div>

              <div className="ar-seg" role="tablist" aria-label="Харагдацын горим">
                <button
                  type="button"
                  role="tab"
                  aria-selected={visualMode === "calendar"}
                  className={`ar-seg-btn${visualMode === "calendar" ? " is-active" : ""}`}
                  onClick={() => setVisualMode("calendar")}
                >
                  📅 Календарь
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={visualMode === "chart"}
                  className={`ar-seg-btn${visualMode === "chart" ? " is-active" : ""}`}
                  onClick={() => setVisualMode("chart")}
                >
                  📊 График
                </button>
              </div>
            </div>

            {visualMode === "calendar" ? (
              <>
                <div className="ar-cal-nav">
                  <button
                    type="button"
                    className="ar-cal-nav-btn"
                    onClick={() => setCalMonth((m) => shiftMonthKey(m, -1))}
                    aria-label="Өмнөх сар"
                  >
                    ‹
                  </button>
                  <div className="ar-cal-month">{formatMonthTitle(calMonth)}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {calMonth !== todayKey.slice(0, 7) && (
                      <button
                        type="button"
                        className="ar-action-btn"
                        style={{ padding: "4px 9px", fontSize: 11 }}
                        onClick={() => setCalMonth(todayKey.slice(0, 7))}
                      >
                        Энэ сар
                      </button>
                    )}
                    <button
                      type="button"
                      className="ar-cal-nav-btn"
                      onClick={() => setCalMonth((m) => shiftMonthKey(m, 1))}
                      aria-label="Дараах сар"
                    >
                      ›
                    </button>
                  </div>
                </div>

                <div className="ar-cal-weekdays">
                  {CAL_WEEKDAYS.map((wd) => (
                    <div key={wd}>{wd}</div>
                  ))}
                </div>

                <div className="ar-cal-grid">
                  {calendarCells.map((cell) => {
                    if (!cell.inMonth) {
                      return (
                        <div
                          key={cell.key}
                          className="ar-cal-cell ar-cal-cell--pad"
                          aria-hidden="true"
                        />
                      );
                    }
                    const isSelected =
                      singleDateSelected && startDate === cell.date;
                    return (
                      <button
                        key={cell.key}
                        type="button"
                        data-level={cell.level}
                        className={`ar-cal-cell${cell.isToday ? " is-today" : ""}${isSelected ? " is-selected" : ""}`}
                        onClick={() => focusSingleDate(cell.date)}
                        title={`${cell.date}: ${cell.hentaiCount} хентай, ${cell.episodeCount} анги`}
                      >
                        <div className="ar-cal-day-top">
                          <span>{cell.dayNum}</span>
                          {cell.isToday && <span className="ar-cal-today-dot" />}
                        </div>
                        <div className="ar-cal-counts">
                          {cell.hentaiCount > 0 && (
                            <span className="ar-cal-chip ar-cal-chip--h">
                              {cell.hentaiCount}Х
                            </span>
                          )}
                          {cell.episodeCount > 0 && (
                            <span className="ar-cal-chip ar-cal-chip--e">
                              {cell.episodeCount}А
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    paddingTop: 4,
                  }}
                >
                  <div className="ar-legend">
                    <span className="ar-legend-item" style={{ color: "#fda4af" }}>
                      <span className="ar-legend-dot" style={{ background: "#f43f5e" }} />
                      Х = Хентай
                    </span>
                    <span className="ar-legend-item" style={{ color: "#6ee7b7" }}>
                      <span className="ar-legend-dot" style={{ background: "#10b981" }} />
                      А = Анги
                    </span>
                  </div>
                  {singleDateSelected && (
                    <button
                      type="button"
                      className="ar-action-btn"
                      style={{ padding: "4px 9px", fontSize: 11 }}
                      onClick={() => applyPreset("30d")}
                    >
                      ✕ {startDate} шүүлтийг болих
                    </button>
                  )}
                </div>
              </>
            ) : report.chartDays.length === 0 ? (
              <div className="ar-empty">
                <div className="ar-empty-icon">📉</div>
                <div>Сонгосон хугацаанд график зурах өгөгдөл алга.</div>
              </div>
            ) : (
              <>
                <div className="ar-chart-box">
                  <div className="ar-chart-gridlines">
                    <div className="ar-chart-gridline">
                      <span>{maxChartTotal}</span>
                    </div>
                    <div className="ar-chart-gridline">
                      <span>{Math.round(maxChartTotal / 2)}</span>
                    </div>
                    <div className="ar-chart-gridline">
                      <span>0</span>
                    </div>
                  </div>
                  <div className="ar-chart-bars">
                    {report.chartDays.map((d) => {
                      const total = d.hentaiCount + d.episodeCount;
                      const totalPx = Math.max(
                        12,
                        Math.round((total / maxChartTotal) * 114),
                      );
                      const hPx =
                        d.hentaiCount > 0
                          ? Math.max(
                              5,
                              Math.round((d.hentaiCount / total) * totalPx),
                            )
                          : 0;
                      const ePx =
                        d.episodeCount > 0 ? Math.max(5, totalPx - hPx) : 0;
                      const isSel = singleDateSelected && startDate === d.date;
                      return (
                        <button
                          key={d.date}
                          type="button"
                          className={`ar-bar-col${isSel ? " is-selected" : ""}`}
                          onClick={() => focusSingleDate(d.date)}
                          title={`${d.date}: ${d.hentaiCount} хентай, ${d.episodeCount} анги`}
                        >
                          <span className="ar-bar-val">{total}</span>
                          <div className="ar-bar-stack">
                            {ePx > 0 && (
                              <div className="ar-bar-ep" style={{ height: ePx }} />
                            )}
                            {hPx > 0 && (
                              <div className="ar-bar-hentai" style={{ height: hPx }} />
                            )}
                          </div>
                          <span className="ar-bar-date">{d.date.slice(5)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="ar-legend">
                  <span className="ar-legend-item" style={{ color: "#fda4af" }}>
                    <span className="ar-legend-dot" style={{ background: "#f43f5e" }} />
                    Хентай
                  </span>
                  <span className="ar-legend-item" style={{ color: "#6ee7b7" }}>
                    <span className="ar-legend-dot" style={{ background: "#10b981" }} />
                    Анги
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Right: Admin Performance Leaderboard */}
          <div className="ar-panel">
            <div className="ar-panel-head">
              <div>
                <div className="ar-panel-title">🏆 Админуудын чансаа</div>
                <div className="ar-panel-sub">
                  Админ дээр дарж зөвхөн тэр админы тайланг шүүнэ
                </div>
              </div>
              {selectedAdminId !== "all" && (
                <button
                  type="button"
                  className="ar-action-btn"
                  style={{ padding: "4px 9px", fontSize: 11.5 }}
                  onClick={() => setSelectedAdminId("all")}
                >
                  ✕ Бүгд
                </button>
              )}
            </div>

            {report.adminSummaries.length === 0 ? (
              <div className="ar-empty">
                <div className="ar-empty-icon">👮</div>
                <div>Сонгосон шүүлтүүрт админ олдсонгүй.</div>
              </div>
            ) : (
              <div className="ar-leader-list">
                {report.adminSummaries.map((adm, idx) => {
                  const isSelected = selectedAdminId === adm.adminId;
                  const hWidth =
                    adm.totalCount > 0
                      ? Math.round((adm.hentaiCount / maxAdminTotal) * 100)
                      : 0;
                  const eWidth =
                    adm.totalCount > 0
                      ? Math.round((adm.episodeCount / maxAdminTotal) * 100)
                      : 0;
                  const medal = adm.isLegacy
                    ? "📦"
                    : idx === 0 && adm.totalCount > 0
                      ? "🥇"
                      : idx === 1 && adm.totalCount > 0
                        ? "🥈"
                        : idx === 2 && adm.totalCount > 0
                          ? "🥉"
                          : `#${idx + 1}`;
                  return (
                    <div
                      key={adm.adminId}
                      className={`ar-leader-card${isSelected ? " is-selected" : ""}`}
                      onClick={() =>
                        setSelectedAdminId(isSelected ? "all" : adm.adminId)
                      }
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedAdminId(isSelected ? "all" : adm.adminId);
                        }
                      }}
                    >
                      <div className="ar-leader-top">
                        <div className="ar-leader-identity">
                          <span className="ar-rank-badge">{medal}</span>
                          <AdminAvatar
                            name={adm.adminName}
                            avatarUrl={adm.avatarUrl}
                            isLegacy={adm.isLegacy}
                            size={30}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div
                              className="ar-admin-name"
                              style={adm.isLegacy ? { color: "var(--text2)" } : undefined}
                            >
                              {adm.adminName}
                            </div>
                            {adm.adminEmail && (
                              <div className="ar-admin-email">{adm.adminEmail}</div>
                            )}
                          </div>
                        </div>

                        <div className="ar-leader-pills">
                          <span
                            className={`ar-pill ${adm.hentaiCount > 0 ? "ar-pill--hentai" : "ar-pill--muted"}`}
                          >
                            🔞 {adm.hentaiCount}
                          </span>
                          <span
                            className={`ar-pill ${adm.episodeCount > 0 ? "ar-pill--ep" : "ar-pill--muted"}`}
                          >
                            🎬 {adm.episodeCount}
                          </span>
                        </div>
                      </div>

                      <div className="ar-split-track" title={`Хентай: ${adm.hentaiCount} · Анги: ${adm.episodeCount}`}>
                        {hWidth > 0 && (
                          <div
                            className="ar-split-h"
                            style={{ width: `${Math.max(4, hWidth)}%` }}
                          />
                        )}
                        {eWidth > 0 && (
                          <div
                            className="ar-split-e"
                            style={{ width: `${Math.max(4, eWidth)}%` }}
                          />
                        )}
                      </div>

                      <div className="ar-leader-meta">
                        <span>
                          {adm.activeDays} өдөр · Дундаж {adm.avgPerActiveDay}/өдөр
                        </span>
                        <span>
                          {adm.lastDate ? `Сүүлд: ${adm.lastDate}` : "Идэвхгүй"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── DETAILED BREAKDOWN PANEL (TIMELINE CARDS OR SPREADSHEET TABLE) ── */}
      {!loading && (
        <div className="ar-panel">
          <div className="ar-detail-toolbar">
            <div>
              <div className="ar-panel-title">
                📋 Өдөр бүрийн дэлгэрэнгүй тайлан ({report.dailyRows.length} өдөр)
              </div>
              <div className="ar-panel-sub">
                {selectedAdminLabel
                  ? `Шүүсэн админ: ${selectedAdminLabel}`
                  : "Хентай нэр, анги болон админаар хурдан хайж болно"}
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", flex: "1 1 320px", justifyContent: "flex-end" }}>
              <div className="ar-search-wrap">
                <span className="ar-search-icon">🔍</span>
                <input
                  type="text"
                  className="ar-search-input"
                  placeholder="Хентай нэр, S1E1 эсвэл админаар хайх…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="ar-search-clear"
                    onClick={() => setSearchQuery("")}
                    aria-label="Хайлт арилгах"
                  >
                    ✕
                  </button>
                )}
              </div>

              {detailView === "timeline" && allExpandableKeys.length > 0 && (
                <button
                  type="button"
                  className="ar-action-btn"
                  style={{ padding: "7px 11px", fontSize: 12 }}
                  onClick={toggleExpandAll}
                >
                  {allExpanded ? "▲ Бүгдийг хураах" : "▼ Бүгдийг дэлгэх"}
                </button>
              )}

              <div className="ar-seg" role="tablist" aria-label="Дэлгэрэнгүй харагдац">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailView === "timeline"}
                  className={`ar-seg-btn${detailView === "timeline" ? " is-active" : ""}`}
                  onClick={() => setDetailView("timeline")}
                >
                  📅 Өдрөөр
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailView === "table"}
                  className={`ar-seg-btn${detailView === "table" ? " is-active" : ""}`}
                  onClick={() => setDetailView("table")}
                >
                  📊 Хүснэгт
                </button>
              </div>
            </div>
          </div>

          {report.dailyRows.length === 0 ? (
            <div className="ar-empty">
              <div className="ar-empty-icon">📭</div>
              <div style={{ fontWeight: 700, color: "#fff" }}>
                Сонгосон шүүлтүүрт тохирох бүртгэл олдсонгүй
              </div>
              <div style={{ fontSize: 12 }}>
                Хугацааны шүүлтүүрийг «Бүгд» болгож үзэх эсвэл хайлтаа цэвэрлэнэ үү.
              </div>
              {(searchQuery || selectedAdminId !== "all" || preset !== "all") && (
                <button
                  type="button"
                  className="ar-action-btn"
                  style={{ marginTop: 6 }}
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedAdminId("all");
                    applyPreset("all");
                  }}
                >
                  ↺ Шүүлтүүр цэвэрлэх
                </button>
              )}
            </div>
          ) : detailView === "table" ? (
            /* ── SPREADSHEET TABLE VIEW ── */
            <div className="ar-table-wrap">
              <table className="ar-table">
                <thead>
                  <tr>
                    <th>
                      <button
                        type="button"
                        className="ar-sort-btn"
                        onClick={() => toggleSort("date")}
                      >
                        Огноо {tableSort.key === "date" ? (tableSort.dir === "desc" ? "↓" : "↑") : ""}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="ar-sort-btn"
                        onClick={() => toggleSort("admin")}
                      >
                        Админ {tableSort.key === "admin" ? (tableSort.dir === "desc" ? "↓" : "↑") : ""}
                      </button>
                    </th>
                    <th className="is-num">
                      <button
                        type="button"
                        className="ar-sort-btn"
                        onClick={() => toggleSort("hentai")}
                      >
                        Хентай {tableSort.key === "hentai" ? (tableSort.dir === "desc" ? "↓" : "↑") : ""}
                      </button>
                    </th>
                    <th className="is-num">
                      <button
                        type="button"
                        className="ar-sort-btn"
                        onClick={() => toggleSort("episode")}
                      >
                        Анги {tableSort.key === "episode" ? (tableSort.dir === "desc" ? "↓" : "↑") : ""}
                      </button>
                    </th>
                    <th>Видео / Хадмал</th>
                    <th>Нэмсэн контент</th>
                  </tr>
                </thead>
                <tbody>
                  {flatTableRows.map((row) => {
                    const groupedEps = groupEpisodesByTitle(row.episodeItems);
                    return (
                      <tr key={row.rowKey}>
                        <td style={{ whiteSpace: "nowrap", fontWeight: 700 }}>
                          {row.date}
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <AdminAvatar
                              name={row.adminName}
                              avatarUrl={row.avatarUrl}
                              isLegacy={row.isLegacy}
                              size={24}
                            />
                            <span style={{ fontWeight: 700, color: row.isLegacy ? "var(--text2)" : "#fff" }}>
                              {row.adminName}
                            </span>
                          </div>
                        </td>
                        <td className="is-num">
                          <span className={`ar-pill ${row.hentaiCount > 0 ? "ar-pill--hentai" : "ar-pill--muted"}`}>
                            {row.hentaiCount}
                          </span>
                        </td>
                        <td className="is-num">
                          <span className={`ar-pill ${row.episodeCount > 0 ? "ar-pill--ep" : "ar-pill--muted"}`}>
                            {row.episodeCount}
                          </span>
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontSize: 11.5, color: "var(--text2)" }}>
                          {row.episodeCount > 0
                            ? `🎬 ${row.videoEpisodes || 0} · 📝 ${row.subtitleEpisodes || 0}`
                            : "—"}
                        </td>
                        <td style={{ maxWidth: 380 }}>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                            {row.hentaiItems.slice(0, 3).map((h) => {
                              const { posterUrl } = resolveMediaVisual(h, "w185");
                              return (
                                <span
                                  key={h.id}
                                  className="ar-thumb-pill"
                                  style={{ padding: "3px 8px 3px 3px", maxWidth: 185 }}
                                  onClick={(e) => handleOpenMedia(e, h)}
                                >
                                  {posterUrl ? (
                                    <img
                                      src={posterUrl}
                                      alt={h.title || h.targetKey}
                                      className="ar-thumb-img ar-thumb-img--sm"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <span className="ar-thumb-fallback ar-thumb-fallback--sm">
                                      🔞
                                    </span>
                                  )}
                                  <span className="ar-thumb-title" style={{ fontSize: 11 }}>
                                    {h.title || h.targetKey}
                                  </span>
                                </span>
                              );
                            })}
                            {groupedEps.slice(0, 3).map((g) => {
                              const { posterUrl } = resolveMediaVisual(g, "w185");
                              return (
                                <span
                                  key={g.key}
                                  className="ar-thumb-pill ar-thumb-pill--ep"
                                  style={{ padding: "3px 8px 3px 3px", maxWidth: 195 }}
                                  onClick={(e) => handleOpenMedia(e, g)}
                                >
                                  {posterUrl ? (
                                    <img
                                      src={posterUrl}
                                      alt={g.title}
                                      className="ar-thumb-img ar-thumb-img--sm"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <span className="ar-thumb-fallback ar-thumb-fallback--sm">
                                      🎬
                                    </span>
                                  )}
                                  <span className="ar-thumb-title" style={{ fontSize: 11, color: "#6ee7b7" }}>
                                    {g.title} ({g.episodes.length})
                                  </span>
                                </span>
                              );
                            })}
                            {row.hentaiItems.length + groupedEps.length > 6 && (
                              <span className="ar-preview-chip">
                                +{row.hentaiItems.length + groupedEps.length - 6}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>Нийт дүн ({flatTableRows.length} мөр)</td>
                    <td className="is-num" style={{ color: "#fb7185" }}>
                      {report.totals.hentaiCount} хентай
                    </td>
                    <td className="is-num" style={{ color: "#3ecf8e" }}>
                      {report.totals.episodeCount} анги
                    </td>
                    <td style={{ fontSize: 11.5, color: "var(--text2)" }}>
                      🎬 {report.totals.videoEpisodes} · 📝 {report.totals.subtitleEpisodes}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            /* ── TIMELINE DAY CARDS VIEW ── */
            <div className="ar-day-list">
              {report.dailyRows.map((day) => {
                const dateInfo = formatMongolianDateLabel(
                  day.date,
                  todayKey,
                  yesterdayKey,
                );
                return (
                  <div key={day.date} className="ar-day-card">
                    <div className="ar-day-head">
                      <div className="ar-day-date">
                        <span>📆 {dateInfo.formatted}</span>
                        {dateInfo.badge && (
                          <span
                            className={`ar-day-tag ${
                              dateInfo.badge === "Өнөөдөр"
                                ? "ar-day-tag--today"
                                : "ar-day-tag--yesterday"
                            }`}
                          >
                            {dateInfo.badge}
                          </span>
                        )}
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className={`ar-pill ${day.hentaiCount > 0 ? "ar-pill--hentai" : "ar-pill--muted"}`}>
                          🔞 {day.hentaiCount} хентай
                        </span>
                        <span className={`ar-pill ${day.episodeCount > 0 ? "ar-pill--ep" : "ar-pill--muted"}`}>
                          🎬 {day.episodeCount} анги
                        </span>
                      </div>
                    </div>

                    <div>
                      {day.admins.map((adm, idx) => {
                        const rowKey = `${day.date}::${adm.adminId}`;
                        const isOpen = Boolean(expandedRows[rowKey]);
                        const groupedEps = groupEpisodesByTitle(adm.episodeItems);
                        const previewMap = new Map();
                        for (const h of adm.hentaiItems) {
                          const pKey = h.tmdbId ? `id_${h.tmdbId}` : `t_${h.title || h.targetKey}`;
                          previewMap.set(pKey, {
                            key: pKey,
                            kind: "hentai",
                            entry: h,
                            title: h.title || h.targetKey,
                            isNewHentai: true,
                            episodeCount: 0,
                            timeLabel: formatShortTime(h.timestamp),
                          });
                        }
                        for (const g of groupedEps) {
                          const pKey = g.tmdbId ? `id_${g.tmdbId}` : `t_${g.title}`;
                          const prev = previewMap.get(pKey);
                          if (prev) {
                            prev.episodeCount += g.episodes.length;
                          } else {
                            previewMap.set(pKey, {
                              key: pKey,
                              kind: "episode",
                              entry: g,
                              title: g.title,
                              isNewHentai: false,
                              episodeCount: g.episodes.length,
                              timeLabel: "",
                            });
                          }
                        }
                        const previewItems = Array.from(previewMap.values()).map((it) => ({
                          ...it,
                          sub:
                            it.isNewHentai && it.episodeCount > 0
                              ? `🔞 Шинэ · ${it.episodeCount} анги`
                              : it.isNewHentai
                                ? `🔞 Шинэ${it.timeLabel ? ` · ${it.timeLabel}` : ""}`
                                : `🎬 ${it.episodeCount} анги`,
                        }));

                        return (
                          <div
                            key={rowKey}
                            style={{
                              borderTop:
                                idx > 0 ? "1px solid rgba(255,255,255,0.06)" : "none",
                            }}
                          >
                            <div
                              className="ar-day-row-trigger"
                              onClick={() => toggleExpandRow(rowKey)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  toggleExpandRow(rowKey);
                                }
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "flex-start", gap: 10, minWidth: 0, flex: "1 1 280px" }}>
                                <AdminAvatar
                                  name={adm.adminName}
                                  avatarUrl={adm.avatarUrl}
                                  isLegacy={adm.isLegacy}
                                  size={32}
                                />
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                    <span
                                      className="ar-admin-name"
                                      style={adm.isLegacy ? { color: "var(--text2)" } : undefined}
                                    >
                                      {adm.adminName}
                                    </span>
                                    {adm.adminEmail && (
                                      <span className="ar-admin-email">{adm.adminEmail}</span>
                                    )}
                                  </div>
                                  {!isOpen && previewItems.length > 0 && (
                                    <div className="ar-thumb-strip">
                                      {previewItems.slice(0, 4).map((pt) => {
                                        const { posterUrl } = resolveMediaVisual(
                                          pt.entry,
                                          "w185",
                                        );
                                        return (
                                          <div
                                            key={pt.key}
                                            className={`ar-thumb-pill${pt.kind === "episode" ? " ar-thumb-pill--ep" : ""}`}
                                            title={pt.title}
                                          >
                                            {posterUrl ? (
                                              <img
                                                src={posterUrl}
                                                alt={pt.title}
                                                className="ar-thumb-img"
                                                loading="lazy"
                                              />
                                            ) : (
                                              <span className="ar-thumb-fallback">
                                                {pt.kind === "episode" ? "🎬" : "🔞"}
                                              </span>
                                            )}
                                            <div className="ar-thumb-meta">
                                              <span className="ar-thumb-title">
                                                {pt.title}
                                              </span>
                                              <span className="ar-thumb-sub">
                                                {pt.sub}
                                              </span>
                                            </div>
                                          </div>
                                        );
                                      })}
                                      {previewItems.length > 4 && (
                                        <span className="ar-thumb-more">
                                          +{previewItems.length - 4} бусад
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                <span
                                  className={`ar-pill ${adm.hentaiCount > 0 ? "ar-pill--hentai" : "ar-pill--muted"}`}
                                >
                                  🔞 {adm.hentaiCount} хентай
                                </span>
                                <span
                                  className={`ar-pill ${adm.episodeCount > 0 ? "ar-pill--ep" : "ar-pill--muted"}`}
                                >
                                  🎬 {adm.episodeCount} анги
                                </span>
                                <span style={{ fontSize: 11.5, color: "var(--text3)", fontWeight: 600 }}>
                                  {isOpen ? "▲ Хураах" : "▼ Дэлгэрэнгүй"}
                                </span>
                              </div>
                            </div>

                            {isOpen && (
                              <div className="ar-day-drawer">
                                {adm.hentaiItems.length > 0 && (
                                  <div>
                                    <div
                                      style={{
                                        fontSize: 12,
                                        fontWeight: 800,
                                        color: "#fb7185",
                                        marginBottom: 8,
                                      }}
                                    >
                                      🔞 Нэмсэн Хентай ({adm.hentaiItems.length})
                                    </div>
                                    <div className="ar-poster-grid">
                                      {adm.hentaiItems.map((h) => {
                                        const { posterUrl } = resolveMediaVisual(
                                          h,
                                          "w342",
                                        );
                                        const itemTitle = h.title || h.targetKey;
                                        return (
                                          <button
                                            key={h.id}
                                            type="button"
                                            className="ar-poster-card"
                                            onClick={(e) => handleOpenMedia(e, h)}
                                            title={`${itemTitle} (${formatShortTime(h.timestamp)})`}
                                          >
                                            {posterUrl ? (
                                              <img
                                                src={posterUrl}
                                                alt={itemTitle}
                                                loading="lazy"
                                              />
                                            ) : (
                                              <div className="ar-poster-card-fallback">
                                                🔞
                                              </div>
                                            )}
                                            <span className="ar-poster-card-time">
                                              {formatShortTime(h.timestamp)}
                                            </span>
                                            <span className="ar-poster-card-badge">
                                              ШИНЭ
                                            </span>
                                            <div className="ar-poster-card-scrim">
                                              <div className="ar-poster-card-title">
                                                {itemTitle}
                                              </div>
                                            </div>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {groupedEps.length > 0 && (
                                  <div>
                                    <div
                                      style={{
                                        fontSize: 12,
                                        fontWeight: 800,
                                        color: "#3ecf8e",
                                        marginBottom: 8,
                                      }}
                                    >
                                      🎬 Нэмсэн Ангиуд ({adm.episodeItems.length})
                                    </div>
                                    <div className="ar-ep-series-grid">
                                      {groupedEps.map((grp) => {
                                        const { posterUrl } = resolveMediaVisual(
                                          grp,
                                          "w185",
                                        );
                                        return (
                                          <div
                                            key={grp.key}
                                            className="ar-ep-series-card"
                                          >
                                            <button
                                              type="button"
                                              className="ar-ep-series-poster"
                                              onClick={(e) =>
                                                handleOpenMedia(e, grp)
                                              }
                                              title={grp.title}
                                            >
                                              {posterUrl ? (
                                                <img
                                                  src={posterUrl}
                                                  alt={grp.title}
                                                  loading="lazy"
                                                />
                                              ) : (
                                                <div className="ar-ep-series-poster-fallback">
                                                  🎬
                                                </div>
                                              )}
                                            </button>
                                            <div className="ar-ep-series-body">
                                              <div className="ar-ep-series-head">
                                                <button
                                                  type="button"
                                                  className="ar-ep-series-title"
                                                  onClick={(e) =>
                                                    handleOpenMedia(e, grp)
                                                  }
                                                >
                                                  {grp.title}
                                                </button>
                                                <span
                                                  className="ar-pill ar-pill--ep"
                                                  style={{
                                                    padding: "1.5px 7px",
                                                    fontSize: 10.5,
                                                  }}
                                                >
                                                  {grp.episodes.length} анги
                                                </span>
                                              </div>
                                              <div className="ar-ep-pills">
                                                {grp.episodes.map((ep) => {
                                                  const epCode =
                                                    ep.season && ep.episode
                                                      ? `S${ep.season}E${ep.episode}`
                                                      : ep.targetKey;
                                                  const hasVid =
                                                    ep.sources?.includes("video");
                                                  const hasSub =
                                                    ep.sources?.includes(
                                                      "subtitle",
                                                    );
                                                  return (
                                                    <span
                                                      key={ep.id}
                                                      style={{
                                                        fontSize: 11,
                                                        fontWeight: 800,
                                                        padding: "2px 7px",
                                                        borderRadius: 6,
                                                        background:
                                                          "rgba(16, 185, 129, 0.14)",
                                                        border:
                                                          "1px solid rgba(16, 185, 129, 0.32)",
                                                        color: "#6ee7b7",
                                                      }}
                                                      title={`${epCode} · ${[
                                                        hasVid ? "Видео" : "",
                                                        hasSub
                                                          ? "Монгол хадмал"
                                                          : "",
                                                      ]
                                                        .filter(Boolean)
                                                        .join(" + ")} · ${formatShortTime(ep.timestamp)}`}
                                                    >
                                                      {epCode}
                                                      {hasVid ? " 🎬" : ""}
                                                      {hasSub ? " 📝" : ""}
                                                    </span>
                                                  );
                                                })}
                                              </div>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Subtle Footer */}
      <div
        style={{
          fontSize: 11.5,
          color: "var(--text3)",
          padding: "2px 4px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <span>
          ℹ️ Нэг ангид видео (🎬) болон монгол хадмал (📝) хоёуланг нь оруулсан бол давхардуулахгүйгээр 1 ангиар тооцно.
        </span>
        <span>
          Хадгалалт:{" "}
          {dataset.storageMode === "dedicated_table"
            ? "Supabase (streambert_admin_activity_logs)"
            : dataset.storageMode === "subtitles_partition"
              ? "Supabase (Автомат синк)"
              : "Локал"}
        </span>
      </div>
    </div>
  );
}
