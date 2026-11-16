import { useState, useEffect } from "react";
import {
  getGeminiSubtitleConfig,
  checkServerGeminiStatus,
  getServerGeminiKeyCount,
  getGeminiKeyPoolStatus,
  subscribeGeminiKeyPool,
  fetchTvSeasonsAndEpisodes,
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  startAiSubtitleJob,
  stopAiSubtitleJob,
  hasAnyGeminiKey,
  formatElapsedDuration,
} from "../utils/aiSubtitleTranslator";
import { getSubKey, hasMongolSubtitle } from "../utils/mongolSubtitles";
import { useElapsedMs } from "../utils/useElapsedMs";
import GeminiKeyManagerPanel from "./GeminiKeyManagerPanel";
import {
  AiElapsedTimerBadge,
  AiPipelineStepper,
  AiJobActivityLog,
  estimateRemainingMs,
} from "./AiJobProgressDetails";

export default function AiSubtitleBatchPanel({
  item,
  tmdbApiKey,
  selectedSeason = 1,
  selectedEpisode = 1,
  onShowToast,
  onMetadataTranslated,
}) {
  const [cfg, setCfg] = useState(() => getGeminiSubtitleConfig());
  const [serverHasKey, setServerHasKey] = useState(false);
  const [serverKeyCount, setServerKeyCount] = useState(0);
  const [keyPoolStatus, setKeyPoolStatus] = useState(() =>
    getGeminiKeyPoolStatus(),
  );
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [skipExisting, setSkipExisting] = useState(true);
  const [autoTranslateMeta, setAutoTranslateMeta] = useState(true);
  const [scope, setScope] = useState("season"); // "all" | "season" | "single"

  useEffect(() => {
    let active = true;
    checkServerGeminiStatus().then((hasKey) => {
      if (!active) return;
      setServerHasKey(hasKey);
      setServerKeyCount(getServerGeminiKeyCount());
      if (!hasKey && !getGeminiSubtitleConfig().apiKey) {
        setShowKeyConfig(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeGeminiKeyPool(setKeyPoolStatus);
    const onCfgChanged = () => {
      setCfg(getGeminiSubtitleConfig());
      setKeyPoolStatus(getGeminiKeyPoolStatus());
    };
    window.addEventListener("streambert:gemini-config-changed", onCfgChanged);
    const timer = setInterval(() => {
      setKeyPoolStatus(getGeminiKeyPoolStatus());
    }, 3000);
    return () => {
      unsub();
      window.removeEventListener(
        "streambert:gemini-config-changed",
        onCfgChanged,
      );
      clearInterval(timer);
    };
  }, []);

  const [tvMeta, setTvMeta] = useState(null);
  const [loadingTvMeta, setLoadingTvMeta] = useState(false);
  const [localError, setLocalError] = useState(null);
  const [jobState, setJobState] = useState(() => getAiSubtitleJobState());
  const [showSummaryLogs, setShowSummaryLogs] = useState(false);
  const [, setTick] = useState(0);

  const isTv = item?.media_type === "tv";
  const title = item?.title || item?.name || "";

  useEffect(() => {
    return subscribeAiSubtitleJob(setJobState);
  }, []);

  const isThisItemJob = Number(jobState.tmdbId) === Number(item?.id);
  const isThisItemQueued =
    !isThisItemJob &&
    Array.isArray(jobState.queuedJobs) &&
    jobState.queuedJobs.some(
      (q) =>
        Number(q.tmdbId) === Number(item?.id) &&
        q.jobKind === "subtitles",
    );
  const running = jobState.running;
  const progress = isThisItemJob ? jobState.progress : null;
  const summary = isThisItemJob && !running ? jobState.summary : null;
  const errorMsg = localError || (isThisItemJob ? jobState.errorMsg : null);
  const elapsedMs = useElapsedMs(
    running,
    jobState.startedAt,
    jobState.finishedAt,
  );
  const itemElapsedMs = useElapsedMs(
    running && isThisItemJob,
    progress?.itemStartedAt,
  );
  const etaMs =
    running && progress ? estimateRemainingMs(progress) : null;
  const completedLogs = summary?.logs || progress?.logs || [];

  // Re-render when Mongol subtitle manifest updates
  useEffect(() => {
    const onSubChanged = () => setTick((t) => t + 1);
    window.addEventListener("streambert:mongol-subs-changed", onSubChanged);
    return () =>
      window.removeEventListener(
        "streambert:mongol-subs-changed",
        onSubChanged,
      );
  }, []);

  // Load TV seasons and episode counts when modal opens for a TV show
  useEffect(() => {
    if (!isTv || !item?.id || !tmdbApiKey) {
      setTvMeta(null);
      return;
    }
    let cancelled = false;
    setLoadingTvMeta(true);
    fetchTvSeasonsAndEpisodes(item.id, tmdbApiKey)
      .then((res) => {
        if (!cancelled) setTvMeta(res);
      })
      .catch(() => {
        if (!cancelled) setTvMeta(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingTvMeta(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isTv, item?.id, tmdbApiKey]);

  // Compute target episodes based on scope
  const getTargetList = () => {
    if (!isTv) {
      return [
        {
          season: null,
          episode: null,
          subKey: getSubKey("movie", item.id),
          label: "",
        },
      ];
    }

    if (scope === "single") {
      return [
        {
          season: selectedSeason,
          episode: selectedEpisode,
          subKey: getSubKey("tv", item.id, selectedSeason, selectedEpisode),
          label: `S${selectedSeason}E${selectedEpisode}`,
        },
      ];
    }

    if (tvMeta?.seasons?.length > 0) {
      const seasonsToUse =
        scope === "all"
          ? tvMeta.seasons
          : tvMeta.seasons.filter(
              (s) => Number(s.seasonNumber) === Number(selectedSeason),
            );

      const list = [];
      for (const s of seasonsToUse) {
        for (const ep of s.episodes) {
          list.push({
            season: ep.season,
            episode: ep.episode,
            subKey: ep.subKey,
            label: `S${ep.season}E${ep.episode}`,
          });
        }
      }
      if (list.length > 0) return list;
    }

    // Fallback if TMDB seasons haven't loaded yet
    return [
      {
        season: selectedSeason,
        episode: selectedEpisode,
        subKey: getSubKey("tv", item.id, selectedSeason, selectedEpisode),
        label: `S${selectedSeason}E${selectedEpisode}`,
      },
    ];
  };

  const targets = getTargetList();
  const translatedInTargets = targets.filter((t) =>
    hasMongolSubtitle(t.subKey),
  ).length;

  const handleStartAiTranslate = async () => {
    setLocalError(null);
    if (!hasAnyGeminiKey() && !cfg.apiKey && !serverHasKey) {
      const hasSrv = await checkServerGeminiStatus(true);
      setServerHasKey(hasSrv);
      if (!hasSrv) {
        setShowKeyConfig(true);
        setLocalError("Эхлээд Gemini API Key-ээ оруулна уу.");
        return;
      }
    }

    startAiSubtitleJob({
      item,
      tmdbApiKey,
      targets,
      skipExisting,
      force: !skipExisting,
      autoTranslateMeta,
      tvMeta,
      queueIfBusy: true,
      onMetadataTranslated,
      onCompleteToast: onShowToast,
    })
      .then((res) => {
        if (res?.queued) {
          onShowToast?.(`🕒 «${title}» хадмал дараалалд нэмэгдлээ`);
        }
      })
      .catch((err) => {
        if (!/зогсоо/i.test(String(err?.message || ""))) {
          setLocalError(err?.message || "Орчуулга амжилтгүй боллоо.");
        }
      });
  };

  const handleStop = () => {
    stopAiSubtitleJob();
  };

  return (
    <div
      style={{
        marginTop: 12,
        paddingTop: 12,
        borderTop: "1px dashed rgba(72, 199, 116, 0.35)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 700,
            color: "#63cab7",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <span>🤖</span> Gemini Multi-Key AI — Автомат Хадмал & Тайлбар Орчуулагч
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setShowKeyConfig((v) => !v)}
          style={{ padding: "3px 8px", fontSize: 11 }}
        >
          {showKeyConfig
            ? "⚙️ Тохиргоо хураах"
            : keyPoolStatus.total > 0
              ? `🔑 ${keyPoolStatus.readyCount}/${keyPoolStatus.total} түлхүүр бэлэн`
              : serverHasKey
                ? `⚙️ Сервер API (${serverKeyCount || 1} түлхүүр ✓)`
                : "🔑 Gemini API Key тохируулах"}
        </button>
      </div>

      {/* Gemini API Key Pool & Model settings */}
      {showKeyConfig && (
        <div style={{ marginBottom: 10 }}>
          <GeminiKeyManagerPanel compact onShowToast={onShowToast} />
        </div>
      )}

      {/* TV Series Scope Selector */}
      {isTv && (
        <div style={{ marginBottom: 10 }}>
          <div
            style={{
              display: "flex",
              gap: 6,
              flexWrap: "wrap",
              marginBottom: 6,
            }}
          >
            {[
              {
                id: "season",
                label: `Энэ бүлгийн бүх анги (Бүлэг ${selectedSeason})`,
              },
              {
                id: "all",
                label: `Бүх бүлгийн бүх анги (${tvMeta?.seasons?.reduce((acc, s) => acc + s.episodeCount, 0) || "…"} анги)`,
              },
              {
                id: "single",
                label: `Зөвхөн S${selectedSeason}E${selectedEpisode}`,
              },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={running}
                onClick={() => setScope(opt.id)}
                style={{
                  padding: "5px 10px",
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: running ? "default" : "pointer",
                  border:
                    scope === opt.id
                      ? "1px solid #48c774"
                      : "1px solid var(--border)",
                  background:
                    scope === opt.id
                      ? "rgba(72, 199, 116, 0.2)"
                      : "var(--surface2)",
                  color: scope === opt.id ? "#fff" : "var(--text2)",
                }}
              >
                {scope === opt.id ? "✓ " : ""}
                {opt.label}
              </button>
            ))}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              fontSize: 11.5,
              color: "var(--text3)",
            }}
          >
            <span>
              {loadingTvMeta
                ? "TMDB-ээс ангиудын мэдээлэл ачааллаж байна…"
                : `Сонгосон: ${targets.length} анги • 🇲🇳 Орсон байгаа: ${translatedInTargets}/${targets.length}`}
            </span>

            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                cursor: "pointer",
                color: "var(--text2)",
              }}
            >
              <input
                type="checkbox"
                checked={skipExisting}
                disabled={running}
                onChange={(e) => setSkipExisting(e.target.checked)}
                style={{ accentColor: "#48c774" }}
              />
              Орсон ангийг алгасах
            </label>
          </div>
        </div>
      )}

      {/* Auto-translate metadata option */}
      <div style={{ marginBottom: 8 }}>
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            cursor: running ? "default" : "pointer",
            fontSize: 11.5,
            color: "var(--text2)",
          }}
        >
          <input
            type="checkbox"
            checked={autoTranslateMeta}
            disabled={running}
            onChange={(e) => setAutoTranslateMeta(e.target.checked)}
            style={{ accentColor: "#48c774" }}
          />
          <span>✨ Киноны нэр & тайлбарыг хамт Монгол болгох</span>
        </label>
      </div>

      {/* Action Button & Live Progress */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {running && isThisItemJob ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleStop}
            style={{
              borderColor: "#ff6b6b",
              color: "#ff6b6b",
              fontSize: 12,
              padding: "7px 14px",
              width: "100%",
              justifyContent: "center",
            }}
          >
            ⏹ Орчуулгыг зогсоох
          </button>
        ) : isThisItemQueued ? (
          <button
            type="button"
            className="btn btn-secondary"
            disabled
            style={{
              borderColor: "rgba(255, 184, 108, 0.45)",
              color: "#ffd599",
              fontSize: 12,
              padding: "7px 14px",
              width: "100%",
              justifyContent: "center",
            }}
          >
            🕒 Дараалалд хүлээж байна (өөр ажил дуусмагц эхэлнэ)
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleStartAiTranslate}
            style={{
              background: running
                ? "linear-gradient(135deg, #2b8a57, #176b42)"
                : "linear-gradient(135deg, #2bb673, #178f56)",
              border: "none",
              color: "#fff",
              fontWeight: 700,
              fontSize: 12.5,
              padding: "8px 14px",
              width: "100%",
              justifyContent: "center",
            }}
          >
            {running ? "🕒 Дараалалд нэмэх: " : "🤖 "}
            {isTv
              ? `AI-аар ${targets.length} ангийн хадмал татаж Монгол болгоод оруулах`
              : "AI-аар хадмал татаж Монгол болгоод оруулах"}
          </button>
        )}
      </div>

      {/* Another item running in background */}
      {running && !isThisItemJob && (
        <div
          style={{
            marginTop: 10,
            background: "rgba(0,0,0,0.35)",
            border: "1px solid rgba(99, 202, 183, 0.35)",
            borderRadius: 8,
            padding: "9px 11px",
            fontSize: 11.5,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              marginBottom: 4,
            }}
          >
            <span style={{ fontWeight: 700, color: "#6ee7b7" }}>
              ⏳ Өөр кино орчуулж байна: {jobState.title}
            </span>
            <AiElapsedTimerBadge elapsedMs={elapsedMs} running compact />
          </div>
          {jobState.progress?.stage && (
            <div style={{ color: "var(--text2)", fontSize: 11 }}>
              {jobState.progress.stage}
            </div>
          )}
        </div>
      )}

      {/* Live Progress Box */}
      {progress && running && (
        <div
          style={{
            marginTop: 10,
            background: "rgba(0,0,0,0.4)",
            border: "1px solid rgba(72, 199, 116, 0.42)",
            borderRadius: 10,
            padding: "10px 12px",
            fontSize: 12,
          }}
        >
          {/* Top Running Timer & Speed Header */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              paddingBottom: 8,
              marginBottom: 8,
              borderBottom: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11.5,
                fontWeight: 700,
                color: "#6ee7b7",
              }}
            >
              <span>Ажиллагаа & Upload</span>
              <span
                style={{
                  color: "#fff",
                  background: "rgba(72, 199, 116, 0.2)",
                  borderRadius: 5,
                  padding: "1px 6px",
                  fontSize: 11,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {progress.overallPct ??
                  Math.max(
                    3,
                    Math.round(
                      (progress.currentIndex / Math.max(1, progress.total)) *
                        100,
                    ),
                  )}
                %
              </span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              {progress.total > 1 && itemElapsedMs > 0 && (
                <span
                  style={{
                    fontSize: 10.5,
                    color: "var(--text2)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  Энэ анги: {formatElapsedDuration(itemElapsedMs)}
                </span>
              )}
              {etaMs != null && (
                <span
                  style={{
                    fontSize: 10.5,
                    color: "#93c5fd",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  • Үлдсэн ~{formatElapsedDuration(etaMs)}
                </span>
              )}
              <AiElapsedTimerBadge elapsedMs={elapsedMs} running />
            </div>
          </div>

          {/* Target Title & Counts Row */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
              fontWeight: 700,
              color: "#fff",
              marginBottom: 7,
            }}
          >
            <span>
              {progress.currentLabel
                ? `${progress.currentLabel} (${progress.currentIndex}/${progress.total})`
                : `Боловсруулж байна (${progress.currentIndex}/${progress.total})`}
            </span>
            <span style={{ color: "#48c774", fontSize: 11.5 }}>
              ✓ Дууссан: {progress.completedCount}
              {progress.skippedCount > 0
                ? ` • Алгассан: ${progress.skippedCount}`
                : ""}
              {progress.failedList?.length > 0
                ? ` • ⚠ ${progress.failedList.length}`
                : ""}
            </span>
          </div>

          {/* 4-Step Visual Pipeline */}
          <AiPipelineStepper progress={progress} />

          {/* Current Stage & Technical Sub-detail */}
          <div
            style={{
              color: "#f1f5f9",
              fontSize: 11.5,
              fontWeight: 600,
              marginBottom: progress.detail ? 3 : 6,
              lineHeight: 1.35,
            }}
          >
            {progress.stage}
          </div>
          {progress.detail && (
            <div
              style={{
                color: "var(--text3)",
                fontSize: 11,
                marginBottom: 7,
                lineHeight: 1.35,
              }}
            >
              {progress.detail}
            </div>
          )}

          {/* Live Technical Badges */}
          {(progress.sourceInfo || progress.batchInfo) && (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 5,
                marginBottom: 7,
              }}
            >
              {progress.sourceInfo && (
                <span
                  style={{
                    fontSize: 10.5,
                    color: "#a7f3d0",
                    background: "rgba(16, 185, 129, 0.12)",
                    border: "1px solid rgba(16, 185, 129, 0.25)",
                    borderRadius: 5,
                    padding: "2px 6px",
                  }}
                >
                  📥 {progress.sourceInfo.source} ({progress.sourceInfo.language}) •{" "}
                  {progress.sourceInfo.totalCues} мөр ({progress.sourceInfo.sizeKb} KB)
                </span>
              )}
              {progress.batchInfo && (
                <span
                  style={{
                    fontSize: 10.5,
                    color: "#bfdbfe",
                    background: "rgba(59, 130, 246, 0.12)",
                    border: "1px solid rgba(59, 130, 246, 0.25)",
                    borderRadius: 5,
                    padding: "2px 6px",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  ⚡ {progress.batchInfo.completedChunks}/
                  {progress.batchInfo.totalChunks} багц •{" "}
                  {progress.batchInfo.translatedCues}/
                  {progress.batchInfo.totalCues} мөр
                </span>
              )}
            </div>
          )}

          {/* Overall Progress Bar */}
          <div
            style={{
              height: 6,
              background: "var(--surface3)",
              borderRadius: 4,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${progress.overallPct ?? Math.max(5, Math.round((progress.currentIndex / Math.max(1, progress.total)) * 100))}%`,
                background: "linear-gradient(90deg, #48c774, #63cab7)",
                transition: "width 0.25s ease",
              }}
            />
          </div>

          {/* Secondary Current Episode / Batch Progress Bar */}
          {progress.phase === "translate" &&
            progress.batchInfo?.totalChunks > 1 && (
              <div style={{ marginTop: 5 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 10,
                    color: "var(--text3)",
                    marginBottom: 2,
                  }}
                >
                  <span>Одоогийн файлын орчуулга</span>
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>
                    {Math.round(
                      (progress.batchInfo.completedChunks /
                        Math.max(1, progress.batchInfo.totalChunks)) *
                        100,
                    )}
                    %
                  </span>
                </div>
                <div
                  style={{
                    height: 3,
                    background: "rgba(255,255,255,0.08)",
                    borderRadius: 3,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: `${Math.max(4, Math.round((progress.batchInfo.completedChunks / Math.max(1, progress.batchInfo.totalChunks)) * 100))}%`,
                      background: "#60a5fa",
                      transition: "width 0.25s ease",
                    }}
                  />
                </div>
              </div>
            )}

          {/* Live Step-by-Step Activity Feed */}
          <AiJobActivityLog logs={progress.logs} maxHeight={140} />
        </div>
      )}

      {/* Error Message */}
      {errorMsg && (
        <div
          style={{
            marginTop: 8,
            color: "#ff6b6b",
            fontSize: 12,
            background: "rgba(255, 107, 107, 0.1)",
            border: "1px solid rgba(255, 107, 107, 0.3)",
            padding: "8px 10px",
            borderRadius: 7,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <span>⚠️ {errorMsg}</span>
            {isThisItemJob && jobState.startedAt && (
              <AiElapsedTimerBadge elapsedMs={elapsedMs} running={false} compact />
            )}
          </div>
          {isThisItemJob && completedLogs.length > 0 && !running && (
            <AiJobActivityLog logs={completedLogs} maxHeight={110} />
          )}
        </div>
      )}

      {/* Completion Summary */}
      {summary && !running && (
        <div
          style={{
            marginTop: 10,
            background:
              summary.completedCount === 0 && summary.failedList?.length > 0
                ? "rgba(255, 184, 108, 0.12)"
                : "rgba(72, 199, 116, 0.12)",
            border:
              summary.completedCount === 0 && summary.failedList?.length > 0
                ? "1px solid rgba(255, 184, 108, 0.4)"
                : "1px solid rgba(72, 199, 116, 0.4)",
            borderRadius: 8,
            padding: "9px 12px",
            fontSize: 12,
            color: "var(--text)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span
              style={{
                fontWeight: 700,
                color:
                  summary.completedCount === 0 && summary.failedList?.length > 0
                    ? "#ffb86c"
                    : "#48c774",
              }}
            >
              {summary.completedCount === 0 && summary.failedList?.length > 0
                ? "⚠"
                : "✓"}{" "}
              AI Орчуулга дууслаа! Шинээр орсон: {summary.completedCount} •
              Алгассан: {summary.skippedCount}
            </span>
            <AiElapsedTimerBadge
              elapsedMs={summary.elapsedMs ?? elapsedMs}
              running={false}
              prefix="Нийт"
              compact
            />
          </div>
          {summary.failedList?.length > 0 && (
            <div style={{ marginTop: 5, color: "#ffb86c", fontSize: 11.5 }}>
              Эх хадмал олдоогүй эсвэл алдаа гарсан ({summary.failedList.length}):{" "}
              {summary.failedList
                .slice(0, 5)
                .map((f) => `${f.label || "Кино"} (${f.error})`)
                .join(", ")}
            </div>
          )}
          {completedLogs.length > 0 && (
            <div style={{ marginTop: 6 }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowSummaryLogs((v) => !v)}
                style={{ padding: "2px 8px", fontSize: 11 }}
              >
                {showSummaryLogs
                  ? "▲ Үйл явцын түүх хураах"
                  : `▼ Үйл явцын дэлгэрэнгүй лог (${completedLogs.length})`}
              </button>
              {showSummaryLogs && (
                <AiJobActivityLog logs={completedLogs} maxHeight={140} />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
