import { useState, useRef, useMemo } from "react";
import { getSubKey, hasMongolSubtitle } from "../utils/mongolSubtitles";
import {
  downloadSingleEpisodeSrt,
  downloadBatchEpisodesSrt,
  supportsDirectFolderSave,
} from "../utils/srtDownloader";

const SOURCE_LANG_OPTIONS = [
  { id: "en", label: "EN" },
  { id: "ko", label: "KO" },
  { id: "ja", label: "JA" },
  { id: "zh", label: "ZH" },
  { id: "ru", label: "RU" },
];

export default function AdminSrtDownloadPanel({
  item,
  mediaType = "tv",
  title = "",
  tmdbApiKey = "",
  tvMeta = null,
  selectedSeason = 1,
  selectedEpisode = 1,
  onShowToast,
}) {
  const isTv = mediaType === "tv";
  const [sourceMode, setSourceMode] = useState("mn"); // "mn" | "source" | "mn_or_source"
  const [sourceLang, setSourceLang] = useState("en");
  const [batchScope, setBatchScope] = useState("season"); // "season" | "all"
  const [saveDirectToFolder, setSaveDirectToFolder] = useState(false);

  const [busyMode, setBusyMode] = useState(null); // null | "single" | "batch"
  const [progress, setProgress] = useState(null);
  const [statusMsg, setStatusMsg] = useState(null);
  const abortRef = useRef(null);

  const canDirectFolder = supportsDirectFolderSave();
  const displayTitle = title || item?.title || item?.name || "UZVERSE";

  const batchTargets = useMemo(() => {
    if (!isTv || !item?.id) return [];
    const seasons = tvMeta?.seasons || [];
    if (seasons.length > 0) {
      const picked =
        batchScope === "all"
          ? seasons
          : seasons.filter(
              (s) => Number(s.seasonNumber) === Number(selectedSeason),
            );
      const list = [];
      for (const s of picked) {
        for (const ep of s.episodes || []) {
          const epNum = Number(ep.episode ?? ep.episode_number);
          list.push({
            season: s.seasonNumber,
            episode: epNum,
            subKey: ep.subKey || getSubKey("tv", item.id, s.seasonNumber, epNum),
            label: `S${s.seasonNumber}E${epNum}`,
          });
        }
      }
      if (list.length > 0) return list;
    }
    return [
      {
        season: selectedSeason,
        episode: selectedEpisode,
        subKey: getSubKey("tv", item.id, selectedSeason, selectedEpisode),
        label: `S${selectedSeason}E${selectedEpisode}`,
      },
    ];
  }, [isTv, item?.id, tvMeta, batchScope, selectedSeason, selectedEpisode]);

  const mnReadyInBatch = useMemo(
    () => batchTargets.filter((t) => hasMongolSubtitle(t.subKey)).length,
    [batchTargets],
  );

  const totalAllSeasonsEps = useMemo(() => {
    if (!isTv || !tvMeta?.seasons?.length) return batchTargets.length;
    return tvMeta.seasons.reduce((acc, s) => acc + (s.episodes?.length || 0), 0);
  }, [isTv, tvMeta, batchTargets.length]);

  const currentSeasonEpCount = useMemo(() => {
    if (!isTv || !tvMeta?.seasons?.length) return 1;
    const found = tvMeta.seasons.find(
      (s) => Number(s.seasonNumber) === Number(selectedSeason),
    );
    return found?.episodes?.length || 1;
  }, [isTv, tvMeta, selectedSeason]);

  const handleDownloadSingle = async () => {
    if (busyMode || !item?.id) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusyMode("single");
    setProgress(null);
    setStatusMsg(null);
    try {
      const res = await downloadSingleEpisodeSrt({
        tmdbId: item.id,
        tmdbApiKey,
        title: displayTitle,
        mediaType,
        season: selectedSeason,
        episode: selectedEpisode,
        subKey: isTv
          ? getSubKey("tv", item.id, selectedSeason, selectedEpisode)
          : getSubKey("movie", item.id),
        sourceMode,
        sourceLang,
        signal: controller.signal,
      });
      if (res.ok) {
        const msg = `✓ Татагдлаа: ${res.fileName}`;
        setStatusMsg({ ok: true, text: msg });
        onShowToast?.(msg);
      } else {
        const msg = `⚠️ ${res.error || "Хадмал олдсонгүй."}`;
        setStatusMsg({ ok: false, text: msg });
        onShowToast?.(msg);
      }
    } catch (err) {
      if (err?.name === "AbortError") {
        setStatusMsg({ ok: false, text: "Таталтыг зогсоолоо." });
      } else {
        const msg = `⚠️ Татахад алдаа гарлаа: ${err?.message || "алдаа"}`;
        setStatusMsg({ ok: false, text: msg });
        onShowToast?.(msg);
      }
    } finally {
      abortRef.current = null;
      setBusyMode(null);
    }
  };

  const handleDownloadAllInFolder = async () => {
    if (busyMode || !item?.id || batchTargets.length === 0) return;

    let directoryHandle = null;
    let deliveryMode = saveDirectToFolder && canDirectFolder ? "folder" : "zip";

    // Must call showDirectoryPicker synchronously inside click handler before any await fetches
    if (deliveryMode === "folder") {
      try {
        directoryHandle = await window.showDirectoryPicker({
          mode: "readwrite",
        });
      } catch (err) {
        if (err?.name === "AbortError") {
          return;
        }
        // SecurityError / blocked system folder -> transparently fall back to 1-folder .ZIP
        deliveryMode = "zip";
        directoryHandle = null;
      }
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setBusyMode("batch");
    setStatusMsg(null);
    setProgress({
      completed: 0,
      total: batchTargets.length,
      found: 0,
      missing: 0,
      currentLabel: batchTargets[0]?.label || "",
    });

    try {
      const res = await downloadBatchEpisodesSrt({
        tmdbId: item.id,
        tmdbApiKey,
        title: displayTitle,
        mediaType: "tv",
        season: batchScope === "all" ? null : selectedSeason,
        scope: batchScope,
        targets: batchTargets,
        sourceMode,
        sourceLang,
        deliveryMode,
        directoryHandle,
        onProgress: (p) => setProgress(p),
        signal: controller.signal,
      });

      if (res.ok) {
        const destLabel =
          res.deliveryMode === "folder"
            ? `«${res.folderName}» фолдер дотор`
            : `«${res.zipFileName}» (1 фолдер)`;
        const missNote =
          res.missing > 0 ? ` (${res.missing} анги олдсонгүй)` : "";
        const msg = `✓ ${res.downloaded}/${res.total} ангийн .SRT ${destLabel} татагдлаа!${missNote}`;
        setStatusMsg({ ok: true, text: msg });
        onShowToast?.(msg);
      } else {
        const msg = `⚠️ ${res.error || "Хадмал олдсонгүй."}`;
        setStatusMsg({ ok: false, text: msg });
        onShowToast?.(msg);
      }
    } catch (err) {
      if (err?.name === "AbortError") {
        setStatusMsg({ ok: false, text: "⏹ Бөөнөөр татахыг зогсоолоо." });
      } else {
        const msg = `⚠️ Татахад алдаа гарлаа: ${err?.message || "алдаа"}`;
        setStatusMsg({ ok: false, text: msg });
        onShowToast?.(msg);
      }
    } finally {
      abortRef.current = null;
      setBusyMode(null);
    }
  };

  const handleAbort = () => {
    abortRef.current?.abort();
  };

  const pillBtnStyle = (active) => ({
    padding: "4px 9px",
    borderRadius: 6,
    fontSize: 11,
    fontWeight: 700,
    cursor: busyMode ? "default" : "pointer",
    border: active
      ? "1px solid rgba(56, 189, 248, 0.75)"
      : "1px solid var(--border)",
    background: active
      ? "rgba(56, 189, 248, 0.2)"
      : "var(--surface2)",
    color: active ? "#e0f2fe" : "var(--text2)",
  });

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div
      style={{
        marginTop: 10,
        padding: "11px 13px",
        borderRadius: 9,
        background: "rgba(14, 165, 233, 0.08)",
        border: "1px solid rgba(56, 189, 248, 0.32)",
        display: "flex",
        flexDirection: "column",
        gap: 9,
      }}
    >
      {/* Header + Source Mode Selector */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 700,
            color: "#7dd3fc",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          ⬇️ .SRT Хадмал Компьютерт Татах
        </div>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => setSourceMode("mn")}
            style={pillBtnStyle(sourceMode === "mn")}
            title="Сайтад орчуулж хадгалсан Монгол .SRT файлуудыг татах"
          >
            🇲🇳 Монгол
          </button>
          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => setSourceMode("source")}
            style={pillBtnStyle(sourceMode === "source")}
            title="TMDB ID-аар нь гаднын эх .SRT хадмалыг шууд татах"
          >
            🌐 Эх (.SRT)
          </button>
          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => setSourceMode("mn_or_source")}
            style={pillBtnStyle(sourceMode === "mn_or_source")}
            title="Монгол байвал Монголыг, байхгүй бол Эх хадмалыг автоматаар татах"
          >
            ✨ МН + Эх
          </button>
          {sourceMode !== "mn" && (
            <select
              value={sourceLang}
              disabled={Boolean(busyMode)}
              onChange={(e) => setSourceLang(e.target.value)}
              title="Эх хадмалын хэл"
              style={{
                padding: "3px 7px",
                borderRadius: 6,
                fontSize: 11,
                fontWeight: 700,
                background: "var(--surface2)",
                color: "#e0f2fe",
                border: "1px solid rgba(56, 189, 248, 0.45)",
                cursor: "pointer",
              }}
            >
              {SOURCE_LANG_OPTIONS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* 2 Primary Download Options */}
      {isTv ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 8,
          }}
        >
          {/* Option 1: Single Episode */}
          <div
            style={{
              background: "rgba(0,0,0,0.22)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "9px 11px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#fff" }}>
                1️⃣ Нэг ангиар татах
              </div>
              <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 2 }}>
                Одоо сонгосон <strong>S{selectedSeason}E{selectedEpisode}</strong> ангийн <code>.srt</code> файлыг дангаар нь татна.
              </div>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={Boolean(busyMode)}
              onClick={handleDownloadSingle}
              style={{
                width: "100%",
                padding: "7px 10px",
                fontSize: 12,
                fontWeight: 700,
                borderColor: "rgba(56, 189, 248, 0.55)",
                color: "#bae6fd",
              }}
            >
              {busyMode === "single"
                ? `⏳ S${selectedSeason}E${selectedEpisode} татаж байна…`
                : `📄 S${selectedSeason}E${selectedEpisode} .SRT татах`}
            </button>
          </div>

          {/* Option 2: All Episodes in One Folder */}
          <div
            style={{
              background: "rgba(0,0,0,0.22)",
              border: "1px solid rgba(56, 189, 248, 0.35)",
              borderRadius: 8,
              padding: "9px 11px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  flexWrap: "wrap",
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 700, color: "#fff" }}>
                  2️⃣ Бүх ангийг 1 фолдерт татах
                </span>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    disabled={Boolean(busyMode)}
                    onClick={() => setBatchScope("season")}
                    style={{
                      ...pillBtnStyle(batchScope === "season"),
                      padding: "2px 7px",
                      fontSize: 10.5,
                    }}
                  >
                    S{selectedSeason} ({currentSeasonEpCount})
                  </button>
                  {(tvMeta?.seasons?.length || 0) > 1 && (
                    <button
                      type="button"
                      disabled={Boolean(busyMode)}
                      onClick={() => setBatchScope("all")}
                      style={{
                        ...pillBtnStyle(batchScope === "all"),
                        padding: "2px 7px",
                        fontSize: 10.5,
                      }}
                    >
                      Бүх бүлэг ({totalAllSeasonsEps})
                    </button>
                  )}
                </div>
              </div>
              <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 3 }}>
                {sourceMode === "mn"
                  ? `Монгол хадмалтай ${mnReadyInBatch}/${batchTargets.length} ангийг 1 фолдерт багцална.`
                  : `Нийт ${batchTargets.length} ангийн .SRT-ийг 1 фолдер дотор эмх цэгцтэй хадгална.`}
              </div>
              {canDirectFolder && (
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    marginTop: 5,
                    fontSize: 10.5,
                    color: "var(--text2)",
                    cursor: busyMode ? "default" : "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={saveDirectToFolder}
                    disabled={Boolean(busyMode)}
                    onChange={(e) => setSaveDirectToFolder(e.target.checked)}
                  />
                  📂 Компьютерын фолдер сонгож шууд бичих (сонгоогүй бол .ZIP 1 фолдер)
                </label>
              )}
            </div>

            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={Boolean(busyMode)}
                onClick={handleDownloadAllInFolder}
                style={{
                  flex: 1,
                  padding: "7px 10px",
                  fontSize: 12,
                  fontWeight: 700,
                  background: "linear-gradient(135deg, #0284c7, #0369a1)",
                  border: "none",
                }}
              >
                {busyMode === "batch"
                  ? `⏳ Татаж байна (${progress?.completed || 0}/${progress?.total || batchTargets.length})…`
                  : saveDirectToFolder && canDirectFolder
                    ? `📂 Бүх ангийг 1 фолдерт хадгалах (${batchTargets.length})`
                    : `📁 Бүх ангийг 1 фолдерт татах (.ZIP · ${batchTargets.length})`}
              </button>
              {busyMode === "batch" && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={handleAbort}
                  style={{
                    padding: "7px 10px",
                    fontSize: 11.5,
                    color: "#fca5a5",
                    border: "1px solid rgba(248, 113, 113, 0.45)",
                  }}
                >
                  ⏹ Зогсоох
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={Boolean(busyMode)}
            onClick={handleDownloadSingle}
            style={{
              padding: "7px 14px",
              fontSize: 12,
              fontWeight: 700,
              background: "linear-gradient(135deg, #0284c7, #0369a1)",
              border: "none",
            }}
          >
            {busyMode === "single"
              ? "⏳ Киноны .SRT татаж байна…"
              : "📄 Киноны .SRT татах"}
          </button>
          <span style={{ fontSize: 11, color: "var(--text3)" }}>
            {sourceMode === "mn"
              ? "Орчуулсан Монгол .SRT татна."
              : "TMDB ID-аар нь эх .SRT хадмалыг шууд татна."}
          </span>
        </div>
      )}

      {/* Batch Progress Bar */}
      {busyMode === "batch" && progress && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: 11,
              color: "#bae6fd",
            }}
          >
            <span>
              ⏳ {progress.currentLabel ? `${progress.currentLabel} · ` : ""}
              {progress.completed}/{progress.total} ({pct}%)
            </span>
            <span>
              ✓ Олдсон: {progress.found}
              {progress.missing > 0 ? ` • Олдоогүй: ${progress.missing}` : ""}
            </span>
          </div>
          <div
            style={{
              height: 6,
              borderRadius: 999,
              background: "rgba(255,255,255,0.1)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: "100%",
                background: "linear-gradient(90deg, #38bdf8, #34d399)",
                transition: "width 0.2s ease",
              }}
            />
          </div>
        </div>
      )}

      {/* Result Banner */}
      {statusMsg && (
        <div
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            color: statusMsg.ok ? "#6ee7b7" : "#fca5a5",
          }}
        >
          {statusMsg.text}
        </div>
      )}
    </div>
  );
}
