import { useState, useEffect, useMemo, useCallback } from "react";
import { imgUrl } from "../utils/api";
import { formatBytes } from "../utils/r2MediaUpload";
import {
  R2_PRICING,
  DEFAULT_USD_TO_MNT,
  loadSavedUsdToMntRate,
  saveUsdToMntRate,
  formatDecimalGB,
  formatMntAmount,
  formatUsdAmount,
  calculateR2MonthlyCost,
  fetchCloudflareR2Stats,
  deleteCloudflareR2File,
} from "../utils/cloudflareStats";

function formatShortDate(iso) {
  if (!iso) return "—";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 10);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    return `${y}.${m}.${d} ${hh}:${mm}`;
  } catch {
    return String(iso).slice(0, 10);
  }
}

function formatMonthLabel(monthKey) {
  const [y, m] = String(monthKey || "").split("-");
  if (!y || !m) return monthKey || "";
  return `${y}.${m}`;
}

function extractFileLabel(key = "") {
  const parts = String(key || "").split("/");
  return parts[parts.length - 1] || key;
}

export default function AdminCloudflareStatsTab({
  catalog = [],
  onSelect = null,
  onToast = null,
}) {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [usdRate, setUsdRate] = useState(() => loadSavedUsdToMntRate());
  const [rateDraft, setRateDraft] = useState(() => String(loadSavedUsdToMntRate()));

  // Interactive growth & monthly traffic simulator controls
  const [simExtraGB, setSimExtraGB] = useState(0);
  const [simMonthlyViews, setSimMonthlyViews] = useState(5000);
  const [simMonthlyUploads, setSimMonthlyUploads] = useState(100);

  // Explorer tabs: "titles" | "largest" | "recent"
  const [listView, setListView] = useState("titles");
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmDeleteKey, setConfirmDeleteKey] = useState(null);
  const [deletingKey, setDeletingKey] = useState(null);

  const loadStats = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const data = await fetchCloudflareR2Stats();
      setStats(data);
    } catch (err) {
      setError(err?.message || "Cloudflare R2 статистик ачааллаж чадсангүй.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const catalogMap = useMemo(() => {
    const map = new Map();
    for (const item of Array.isArray(catalog) ? catalog : []) {
      if (!item?.id) continue;
      const mt = item.media_type === "tv" ? "tv" : "movie";
      map.set(`${mt}_${item.id}`, item);
    }
    return map;
  }, [catalog]);

  // Current real cost (pure storage from live R2 bucket)
  const currentCost = useMemo(
    () =>
      calculateR2MonthlyCost({
        totalBytes: stats?.totalBytes || 0,
        usdToMnt: usdRate,
      }),
    [stats?.totalBytes, usdRate],
  );

  // Simulated future cost (current storage + extra GB + estimated views/uploads)
  // Typical video playback issues ~15-25 HTTP range GETs (Class B ops) and streams ~0.25 GB average
  const avgFileGB = useMemo(() => {
    if (!stats?.totalObjects || !stats?.totalBytes) return 0.25;
    return Math.max(
      0.05,
      Math.min(4, stats.totalBytes / stats.totalObjects / R2_PRICING.BYTES_PER_DECIMAL_GB),
    );
  }, [stats?.totalBytes, stats?.totalObjects]);

  const estimatedClassBOps = Math.round(simMonthlyViews * 20);
  const estimatedClassAOps = Math.round(simMonthlyUploads * 30);
  const estimatedEgressGB = Number((simMonthlyViews * avgFileGB).toFixed(1));

  const projectedCost = useMemo(
    () =>
      calculateR2MonthlyCost({
        totalBytes: stats?.totalBytes || 0,
        extraGB: simExtraGB,
        classAOps: estimatedClassAOps,
        classBOps: estimatedClassBOps,
        egressGB: estimatedEgressGB,
        usdToMnt: usdRate,
      }),
    [
      stats?.totalBytes,
      simExtraGB,
      estimatedClassAOps,
      estimatedClassBOps,
      estimatedEgressGB,
      usdRate,
    ],
  );

  const handleApplyRate = (rawValue) => {
    setRateDraft(rawValue);
    const parsed = Number(String(rawValue || "").replace(/[^\d.]/g, ""));
    if (Number.isFinite(parsed) && parsed >= 1000 && parsed <= 20000) {
      const saved = saveUsdToMntRate(parsed);
      setUsdRate(saved);
    }
  };

  const handleDeleteFile = async (key) => {
    if (!key || deletingKey) return;
    setDeletingKey(key);
    try {
      await deleteCloudflareR2File(key);
      setConfirmDeleteKey(null);
      onToast?.(`🗑 Cloudflare R2-оос устгалаа: ${extractFileLabel(key)}`);
      await loadStats({ silent: true });
    } catch (err) {
      onToast?.(`⚠️ ${err?.message || "Файл устгахад алдаа гарлаа"}`);
    } finally {
      setDeletingKey(null);
    }
  };

  const categoryRows = useMemo(() => {
    const c = stats?.categories || {};
    const total = Math.max(1, stats?.totalBytes || 1);
    return [
      {
        id: "tv",
        label: "Цуврал / Хентай (tv/)",
        count: c.tv?.count || 0,
        bytes: c.tv?.bytes || 0,
        color: "#e50914",
        pct: ((c.tv?.bytes || 0) / total) * 100,
      },
      {
        id: "movie",
        label: "Бүрэн хэмжээний кино (movie/)",
        count: c.movie?.count || 0,
        bytes: c.movie?.bytes || 0,
        color: "#38bdf8",
        pct: ((c.movie?.bytes || 0) / total) * 100,
      },
      {
        id: "uploads",
        label: "Шууд хуулсан (uploads/)",
        count: c.uploads?.count || 0,
        bytes: c.uploads?.bytes || 0,
        color: "#a78bfa",
        pct: ((c.uploads?.bytes || 0) / total) * 100,
      },
      {
        id: "other",
        label: "Бусад файлууд",
        count: c.other?.count || 0,
        bytes: c.other?.bytes || 0,
        color: "#fbbf24",
        pct: ((c.other?.bytes || 0) / total) * 100,
      },
    ].filter((r) => r.count > 0 || r.id === "tv" || r.id === "movie");
  }, [stats]);

  const enrichedTitles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (stats?.byTitle || [])
      .map((entry) => {
        const match = catalogMap.get(entry.key) || null;
        const displayTitle =
          match?.customTitle ||
          match?.title ||
          match?.name ||
          `${entry.mediaType === "tv" ? "Цуврал" : "Кино"} #${entry.tmdbId}`;
        const monthlyUsd =
          (entry.totalBytes / R2_PRICING.BYTES_PER_DECIMAL_GB) *
          R2_PRICING.STORAGE_USD_PER_GB_MONTH;
        return {
          ...entry,
          catalogItem: match,
          displayTitle,
          posterPath: match?.poster_path || match?.backdrop_path || null,
          monthlyUsd,
          monthlyMnt: Math.round(monthlyUsd * usdRate),
        };
      })
      .filter((t) => {
        if (!q) return true;
        return (
          t.displayTitle.toLowerCase().includes(q) ||
          String(t.tmdbId).includes(q) ||
          t.key.toLowerCase().includes(q)
        );
      });
  }, [stats?.byTitle, catalogMap, searchQuery, usdRate]);

  const filteredFiles = useMemo(() => {
    const source =
      listView === "recent"
        ? stats?.recentFiles || []
        : stats?.largestFiles || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return source;
    return source.filter((f) => String(f.key || "").toLowerCase().includes(q));
  }, [listView, stats?.largestFiles, stats?.recentFiles, searchQuery]);

  const monthlyMaxBytes = useMemo(() => {
    const arr = stats?.monthlyUploads || [];
    return arr.reduce((m, r) => Math.max(m, Number(r.bytes) || 0), 1);
  }, [stats?.monthlyUploads]);

  const freeTierBarColor =
    currentCost.storageGB <= R2_PRICING.FREE_STORAGE_GB * 0.8
      ? "#10b981"
      : currentCost.storageGB <= R2_PRICING.FREE_STORAGE_GB
        ? "#f59e0b"
        : "#f97316";

  return (
    <div className="cf-stats-wrap">
      {/* Header Bar */}
      <div className="cf-stats-header">
        <div>
          <div className="cf-stats-title-row">
            <h2 className="cf-stats-title">☁️ Cloudflare R2 Статистик &amp; Зардал</h2>
            <span className="cf-stats-bucket-pill">
              {stats?.bucket || "mykino-videos"} · cdn.uzverse.site
            </span>
          </div>
          <p className="cf-stats-sub">
            Бодит ашиглаж буй GB зай, Cloudflare R2-ийн албан ёсны сарын тооцоо
            (10 GB үнэгүй + $0.015/GB, Egress үнэгүй) болон өсөлтийн тооцоолуур.
            {stats?.fetchedAt && (
              <span className="cf-stats-updated">
                {" "}
                · Шинэчилсэн: {formatShortDate(stats.fetchedAt)}
              </span>
            )}
          </p>
        </div>

        <div className="cf-stats-header-controls">
          <label className="cf-stats-rate-box" title="Ам.долларын ханш (₮)">
            <span>1$ =</span>
            <input
              type="number"
              min={1000}
              max={20000}
              step={10}
              value={rateDraft}
              onChange={(e) => handleApplyRate(e.target.value)}
              onBlur={() => setRateDraft(String(usdRate))}
              aria-label="Долларын ханш"
            />
            <span>₮</span>
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={loading}
            onClick={() => loadStats()}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {loading ? "⏳ Уншиж байна…" : "🔄 Шинэчлэх"}
          </button>
        </div>
      </div>

      {error && (
        <div className="cf-stats-alert cf-stats-alert--error">
          <div>
            <strong>⚠️ Cloudflare R2-той холбогдоход алдаа гарлаа:</strong> {error}
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => loadStats()}
            style={{ padding: "5px 12px", fontSize: 12 }}
          >
            Дахин оролдох
          </button>
        </div>
      )}

      {stats?.truncated && (
        <div className="cf-stats-alert cf-stats-alert--warn">
          ⚠️ Файлын тоо хязгаарт хүрсэн тул зарим объектууд дутуу тоологдсон байж магадгүй.
        </div>
      )}

      {loading && !stats ? (
        <div className="cf-stats-loading">
          ⏳ Cloudflare R2 сангаас бүх видеоны хэмжээ, тоо ширхгийг уншиж байна…
        </div>
      ) : (
        <>
          {/* 4 Main KPI Cards */}
          <div className="cf-kpi-grid">
            <div className="cf-kpi-card cf-kpi-card--storage">
              <div className="cf-kpi-label">📦 Нийт ашиглаж буй зай</div>
              <div className="cf-kpi-value">
                {currentCost.storageGB.toFixed(2)}{" "}
                <span className="cf-kpi-unit">GB</span>
              </div>
              <div className="cf-kpi-meta">
                {currentCost.storageGiB.toFixed(2)} GiB ·{" "}
                <strong>{(stats?.totalObjects || 0).toLocaleString("en-US")}</strong> файл
              </div>
              <div className="cf-quota-bar-wrap">
                <div className="cf-quota-bar-track">
                  <div
                    className="cf-quota-bar-fill"
                    style={{
                      width: `${Math.min(100, currentCost.freeTierPct)}%`,
                      background: freeTierBarColor,
                    }}
                  />
                </div>
                <div className="cf-quota-bar-text">
                  {currentCost.freeRemainingGB > 0 ? (
                    <>
                      Үнэгүй 10 GB-ээс{" "}
                      <strong style={{ color: "#6ee7b7" }}>
                        {currentCost.freeRemainingGB.toFixed(2)} GB үлдсэн
                      </strong>
                    </>
                  ) : (
                    <>
                      10 GB үнэгүй квот дүүрсэн · Төлбөртэй:{" "}
                      <strong>{currentCost.billableStorageGBBilled} GB</strong>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="cf-kpi-card cf-kpi-card--cost">
              <div className="cf-kpi-label">💰 Одоогийн сарын зардал</div>
              <div className="cf-kpi-value cf-kpi-value--gold">
                {formatMntAmount(currentCost.totalMonthlyMnt)}
                <span className="cf-kpi-unit"> / сар</span>
              </div>
              <div className="cf-kpi-meta">
                <strong>{formatUsdAmount(currentCost.totalMonthlyUsd)} USD</strong> · Жилд{" "}
                ~{formatMntAmount(currentCost.totalYearlyMnt)} ({formatUsdAmount(currentCost.totalYearlyUsd)})
              </div>
              <div className="cf-kpi-pill-row">
                {currentCost.withinFreeTier ? (
                  <span className="cf-badge cf-badge--free">✓ Үнэгүй квот дотор (₮0)</span>
                ) : (
                  <span className="cf-badge cf-badge--billed">
                    {currentCost.billableStorageGBBilled} GB × $0.015 (дээш бүхэл)
                  </span>
                )}
              </div>
            </div>

            <div className="cf-kpi-card cf-kpi-card--egress">
              <div className="cf-kpi-label">🚀 Үзэлтийн дата (Egress)</div>
              <div className="cf-kpi-value cf-kpi-value--green">₮0</div>
              <div className="cf-kpi-meta">
                Cloudflare R2 дээр үзэгчид хэдэн ч TB видео үзсэн{" "}
                <strong>трафик үнэгүй</strong>!
              </div>
              <div className="cf-kpi-pill-row">
                <span className="cf-badge cf-badge--free">
                  0.00$/GB · Хязгааргүй трафик
                </span>
              </div>
            </div>

            <div className="cf-kpi-card cf-kpi-card--avg">
              <div className="cf-kpi-label">🎬 Дундаж видео хэмжээ</div>
              <div className="cf-kpi-value">
                {stats?.totalObjects > 0
                  ? formatDecimalGB(stats.totalBytes / stats.totalObjects, 2)
                  : "0 MB"}
              </div>
              <div className="cf-kpi-meta">
                1 видео нэмэхэд сард дунджаар{" "}
                <strong>
                  ~₮
                  {Math.max(
                    1,
                    Math.round(avgFileGB * R2_PRICING.STORAGE_USD_PER_GB_MONTH * usdRate),
                  )}
                </strong>{" "}
                нэмэгдэнэ
              </div>
              <div className="cf-kpi-pill-row">
                <span className="cf-badge cf-badge--neutral">
                  100 GB ≈ {formatMntAmount(Math.round(100 * 0.015 * usdRate))}/сар
                </span>
              </div>
            </div>
          </div>

          {/* Pricing Breakdown + Future Growth Simulator */}
          <div className="cf-two-col">
            {/* Official Cloudflare R2 Billing Table */}
            <div className="cf-panel">
              <div className="cf-panel-head">
                <h3>📋 Cloudflare R2 Албан ёсны тарифын тооцоо</h3>
                <span className="cf-panel-tag">Standard Storage</span>
              </div>
              <div className="cf-table-wrap">
                <table className="cf-pricing-table">
                  <thead>
                    <tr>
                      <th>Үзүүлэлт</th>
                      <th>Үнэгүй квот</th>
                      <th>Үнэ</th>
                      <th>Тооцоо</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>
                        <strong>Хадгалалт (GB)</strong>
                        <div className="cf-td-sub">
                          Одоо: {currentCost.storageGB.toFixed(2)} GB (төлбөртэй:{" "}
                          {currentCost.billableStorageGBBilled} GB)
                        </div>
                      </td>
                      <td>10 GB/сар</td>
                      <td>$0.015 / GB</td>
                      <td className="cf-td-cost">
                        <strong>{formatMntAmount(currentCost.storageCostMnt)}</strong>
                        <div className="cf-td-sub">
                          {formatUsdAmount(currentCost.storageCostUsd)}
                        </div>
                      </td>
                    </tr>
                    <tr>
                      <td>
                        <strong>Class A (Хуулах / Жагсаах)</strong>
                        <div className="cf-td-sub">PUT, Multipart Upload, List</div>
                      </td>
                      <td>1,000,000 / сар</td>
                      <td>$4.50 / сая</td>
                      <td className="cf-td-cost">
                        <strong>{formatMntAmount(currentCost.classACostMnt)}</strong>
                        <div className="cf-td-sub">$0.00 (квот дотор)</div>
                      </td>
                    </tr>
                    <tr>
                      <td>
                        <strong>Class B (Үзэх / Унших)</strong>
                        <div className="cf-td-sub">GET, HEAD видео тоглуулах</div>
                      </td>
                      <td>10,000,000 / сар</td>
                      <td>$0.36 / сая</td>
                      <td className="cf-td-cost">
                        <strong>{formatMntAmount(currentCost.classBCostMnt)}</strong>
                        <div className="cf-td-sub">$0.00 (квот дотор)</div>
                      </td>
                    </tr>
                    <tr>
                      <td>
                        <strong>Egress (Үзэлтийн дата)</strong>
                        <div className="cf-td-sub">Интернет рүү гарах трафик</div>
                      </td>
                      <td>Хязгааргүй</td>
                      <td style={{ color: "#6ee7b7", fontWeight: 700 }}>$0.00</td>
                      <td className="cf-td-cost">
                        <strong style={{ color: "#6ee7b7" }}>₮0</strong>
                        <div className="cf-td-sub">Үнэгүй</div>
                      </td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>
                        <strong>Нийт одоогийн сарын зардал</strong>
                      </td>
                      <td className="cf-td-cost">
                        <strong style={{ color: "#fde047", fontSize: 15 }}>
                          {formatMntAmount(currentCost.totalMonthlyMnt)}
                        </strong>
                        <div className="cf-td-sub">
                          {formatUsdAmount(currentCost.totalMonthlyUsd)} / сар
                        </div>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="cf-panel-note">
                ℹ️ Cloudflare нь үнэгүй 10 GB-аас давсан хадгалалтыг дээш бүхэл GB-р
                (жишээ нь 27.51 GB → 28 GB) тооцож нэхэмжилдэг.
              </div>
            </div>

            {/* Interactive Growth & Views Simulator */}
            <div className="cf-panel">
              <div className="cf-panel-head">
                <h3>🧮 Өсөлтийн зардлын тооцоолуур</h3>
                <span className="cf-panel-tag cf-panel-tag--blue">Симулятор</span>
              </div>

              <div className="cf-sim-sliders">
                <label className="cf-sim-field">
                  <div className="cf-sim-row">
                    <span>Нэмж хуулах видео зай (+GB)</span>
                    <strong>
                      +{simExtraGB.toLocaleString("en-US")} GB (Нийт{" "}
                      {projectedCost.storageGB.toFixed(1)} GB)
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2000}
                    step={10}
                    value={simExtraGB}
                    onChange={(e) => setSimExtraGB(Number(e.target.value))}
                  />
                  <div className="cf-sim-presets">
                    {[0, 50, 200, 500, 1000, 2000].map((v) => (
                      <button
                        key={v}
                        type="button"
                        className={`cf-sim-chip${simExtraGB === v ? " active" : ""}`}
                        onClick={() => setSimExtraGB(v)}
                      >
                        {v === 0 ? "Одоогийн" : v >= 1000 ? `+${v / 1000} TB` : `+${v} GB`}
                      </button>
                    ))}
                  </div>
                </label>

                <label className="cf-sim-field">
                  <div className="cf-sim-row">
                    <span>Сарын видео үзэлтийн тоо</span>
                    <strong>
                      {simMonthlyViews.toLocaleString("en-US")} үзэлт (~
                      {(estimatedClassBOps / 1_000_000).toFixed(2)} сая Class B)
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1000000}
                    step={5000}
                    value={simMonthlyViews}
                    onChange={(e) => setSimMonthlyViews(Number(e.target.value))}
                  />
                  <div className="cf-sim-presets">
                    {[5000, 50000, 200000, 500000, 1000000].map((v) => (
                      <button
                        key={v}
                        type="button"
                        className={`cf-sim-chip${simMonthlyViews === v ? " active" : ""}`}
                        onClick={() => setSimMonthlyViews(v)}
                      >
                        {v >= 1_000_000 ? "1 сая" : `${v / 1000}K`}
                      </button>
                    ))}
                  </div>
                </label>

                <label className="cf-sim-field">
                  <div className="cf-sim-row">
                    <span>Сард шинээр хуулах видеоны тоо</span>
                    <strong>
                      {simMonthlyUploads.toLocaleString("en-US")} видео (~
                      {estimatedClassAOps.toLocaleString("en-US")} Class A)
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2000}
                    step={25}
                    value={simMonthlyUploads}
                    onChange={(e) => setSimMonthlyUploads(Number(e.target.value))}
                  />
                </label>
              </div>

              <div className="cf-sim-result">
                <div className="cf-sim-result-main">
                  <span className="cf-sim-result-label">Төсөөлсөн сарын нийт зардал</span>
                  <div className="cf-sim-result-value">
                    {formatMntAmount(projectedCost.totalMonthlyMnt)}
                    <span> ({formatUsdAmount(projectedCost.totalMonthlyUsd)} / сар)</span>
                  </div>
                </div>
                <div className="cf-sim-breakdown">
                  <span>
                    Хадгалалт: <b>{formatMntAmount(projectedCost.storageCostMnt)}</b>
                  </span>
                  <span>
                    Үзэлт (Class B): <b>{formatMntAmount(projectedCost.classBCostMnt)}</b>
                  </span>
                  <span>
                    Хуулалт (Class A): <b>{formatMntAmount(projectedCost.classACostMnt)}</b>
                  </span>
                  <span>
                    Жилд: <b>{formatMntAmount(projectedCost.totalYearlyMnt)}</b>
                  </span>
                </div>
                {projectedCost.s3EgressSavedMnt > 0 && (
                  <div className="cf-sim-savings">
                    💡 Энэ хэмжээний үзэлтэд (~
                    {estimatedEgressGB >= 1000
                      ? `${(estimatedEgressGB / 1000).toFixed(1)} TB`
                      : `${estimatedEgressGB} GB`}{" "}
                    трафик) AWS S3 ашигласан бол трафикт дангаараа{" "}
                    <strong>
                      {formatMntAmount(projectedCost.s3EgressSavedMnt)} (
                      {formatUsdAmount(projectedCost.s3EgressSavedUsd)})
                    </strong>{" "}
                    төлөх байсныг Cloudflare R2 хэмнэж байна!
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Category Breakdown + Monthly Growth */}
          <div className="cf-two-col">
            <div className="cf-panel">
              <div className="cf-panel-head">
                <h3>📂 Хавтсаар эзэлж буй зай</h3>
                <span className="cf-panel-tag">
                  {(stats?.totalObjects || 0).toLocaleString("en-US")} объект
                </span>
              </div>
              <div className="cf-cat-bars">
                {categoryRows.map((row) => (
                  <div key={row.id} className="cf-cat-row">
                    <div className="cf-cat-row-top">
                      <span>{row.label}</span>
                      <span>
                        <strong>{formatDecimalGB(row.bytes)}</strong> · {row.count} файл (
                        {row.pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="cf-bar-track">
                      <div
                        className="cf-bar-fill"
                        style={{
                          width: `${Math.max(row.bytes > 0 ? 2 : 0, row.pct)}%`,
                          background: row.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="cf-panel">
              <div className="cf-panel-head">
                <h3>📈 Сар бүр нэмэгдсэн хэмжээ</h3>
                <span className="cf-panel-tag">
                  {(stats?.monthlyUploads || []).length} сар
                </span>
              </div>
              {(stats?.monthlyUploads || []).length === 0 ? (
                <div className="cf-empty-box">Сарын өгөгдөл одоогоор алга байна.</div>
              ) : (
                <div className="cf-cat-bars">
                  {(stats?.monthlyUploads || []).slice(-8).map((m) => {
                    const pct = (m.bytes / monthlyMaxBytes) * 100;
                    return (
                      <div key={m.month} className="cf-cat-row">
                        <div className="cf-cat-row-top">
                          <span>{formatMonthLabel(m.month)}</span>
                          <span>
                            <strong>{formatDecimalGB(m.bytes)}</strong> · {m.count} файл
                          </span>
                        </div>
                        <div className="cf-bar-track">
                          <div
                            className="cf-bar-fill"
                            style={{
                              width: `${Math.max(3, pct)}%`,
                              background: "linear-gradient(90deg, #f97316, #fbbf24)",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Explorer: Top Titles by GB / Largest Files / Recent Uploads */}
          <div className="cf-panel">
            <div className="cf-explorer-head">
              <div className="cf-explorer-tabs">
                {[
                  {
                    id: "titles",
                    label: `🏆 Хамгийн их зайтай кино/цуврал (${enrichedTitles.length})`,
                  },
                  {
                    id: "largest",
                    label: `📁 Хамгийн том файлууд (${(stats?.largestFiles || []).length})`,
                  },
                  {
                    id: "recent",
                    label: `🕒 Сүүлд орсон (${(stats?.recentFiles || []).length})`,
                  },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`cf-explorer-tab${listView === t.id ? " active" : ""}`}
                    onClick={() => setListView(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="apikey-input cf-explorer-search"
                placeholder="🔍 Киноны нэр эсвэл файлын замаар хайх…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            {listView === "titles" ? (
              enrichedTitles.length === 0 ? (
                <div className="cf-empty-box">Тохирох кино эсвэл цуврал олдсонгүй.</div>
              ) : (
                <div className="cf-title-list">
                  {enrichedTitles.map((item, idx) => (
                    <div key={item.key} className="cf-title-row">
                      <span className="cf-rank-num">#{idx + 1}</span>
                      {item.posterPath ? (
                        <img
                          src={imgUrl(item.posterPath, "w92")}
                          alt={item.displayTitle}
                          className="cf-title-thumb"
                          loading="lazy"
                        />
                      ) : (
                        <div className="cf-title-thumb cf-title-thumb--empty">🎬</div>
                      )}
                      <div className="cf-title-info">
                        <div className="cf-title-name">
                          {item.catalogItem && onSelect ? (
                            <button
                              type="button"
                              className="cf-title-link"
                              onClick={() => onSelect(item.catalogItem)}
                            >
                              {item.displayTitle}
                            </button>
                          ) : (
                            <span>{item.displayTitle}</span>
                          )}
                          <span className="cf-type-badge">
                            {item.mediaType === "tv" ? "Цуврал" : "Кино"}
                          </span>
                        </div>
                        <div className="cf-title-meta">
                          {item.fileCount} файл · ID: {item.tmdbId} · Сүүлд:{" "}
                          {formatShortDate(item.latestUploaded)}
                        </div>
                      </div>
                      <div className="cf-title-metrics">
                        <div className="cf-title-size">
                          {formatDecimalGB(item.totalBytes, 2)}
                        </div>
                        <div className="cf-title-cost">
                          ~{formatMntAmount(item.monthlyMnt)}/сар
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : filteredFiles.length === 0 ? (
              <div className="cf-empty-box">Тохирох файл олдсонгүй.</div>
            ) : (
              <div className="cf-file-list">
                {filteredFiles.map((file) => {
                  const fileMonthlyUsd =
                    (file.size / R2_PRICING.BYTES_PER_DECIMAL_GB) *
                    R2_PRICING.STORAGE_USD_PER_GB_MONTH;
                  const isConfirming = confirmDeleteKey === file.key;
                  const isDeleting = deletingKey === file.key;
                  return (
                    <div key={file.key} className="cf-file-row">
                      <div className="cf-file-main">
                        <div className="cf-file-key" title={file.key}>
                          {file.key}
                        </div>
                        <div className="cf-file-meta">
                          <span>{formatShortDate(file.uploaded)}</span>
                          <span>·</span>
                          <span>{formatBytes(file.size)}</span>
                          <span>·</span>
                          <span>
                            ~{formatMntAmount(Math.round(fileMonthlyUsd * usdRate))}/сар
                          </span>
                        </div>
                      </div>
                      <div className="cf-file-actions">
                        <strong className="cf-file-gb">
                          {formatDecimalGB(file.size, 2)}
                        </strong>
                        {file.publicUrl && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ padding: "4px 8px", fontSize: 11.5 }}
                            onClick={() => {
                              navigator.clipboard?.writeText?.(file.publicUrl).catch(() => {});
                              onToast?.("🔗 CDN линк хуулагдлаа!");
                            }}
                            title="CDN холбоос хуулах"
                          >
                            🔗
                          </button>
                        )}
                        {isConfirming ? (
                          <div style={{ display: "inline-flex", gap: 4 }}>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDeleteFile(file.key)}
                              style={{
                                background: "var(--red)",
                                color: "#fff",
                                border: "none",
                                borderRadius: 6,
                                padding: "4px 8px",
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              {isDeleting ? "…" : "Устгах"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ padding: "4px 7px", fontSize: 11 }}
                              onClick={() => setConfirmDeleteKey(null)}
                            >
                              Болих
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ padding: "4px 8px", fontSize: 11.5, color: "#ff6b6b" }}
                            onClick={() => setConfirmDeleteKey(file.key)}
                            title="Энэ файлыг Cloudflare R2-оос бүрмөсөн устгах"
                          >
                            🗑
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
