import {
  formatElapsedDuration,
  stopAiSubtitleJob,
  dismissAiSubtitleJobBanner,
} from "../utils/aiSubtitleTranslator";

const STEP_LIST = [
  { step: 0, label: "Нэр/Тайлбар", shortLabel: "Мета" },
  { step: 1, label: "Эх хадмал", shortLabel: "Татах" },
  { step: 2, label: "AI Орчуулга", shortLabel: "Орчуулга" },
  { step: 3, label: "Сайтад оруулах", shortLabel: "Оруулах" },
];

export function estimateRemainingMs(progress, nowMs = Date.now()) {
  if (!progress || !progress.avgItemDurationMs || (progress.total || 0) <= 1) {
    return null;
  }
  const doneOrSkipped =
    (progress.completedCount || 0) + (progress.skippedCount || 0);
  const remainingItems = Math.max(0, (progress.total || 0) - doneOrSkipped);
  if (remainingItems <= 0) return null;

  const avg = Number(progress.avgItemDurationMs) || 0;
  const currentElapsed = progress.itemStartedAt
    ? Math.max(0, nowMs - progress.itemStartedAt)
    : 0;
  const currentSpentOffset = Math.min(avg * 0.85, currentElapsed);
  return Math.max(1000, Math.round(remainingItems * avg - currentSpentOffset));
}

export function AiElapsedTimerBadge({
  elapsedMs = 0,
  running = false,
  prefix = "",
  compact = false,
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: compact ? 4 : 6,
        padding: compact ? "2px 7px" : "3px 9px",
        borderRadius: 999,
        background: running
          ? "rgba(72, 199, 116, 0.16)"
          : "rgba(255, 255, 255, 0.08)",
        border: running
          ? "1px solid rgba(72, 199, 116, 0.45)"
          : "1px solid rgba(255, 255, 255, 0.14)",
        color: running ? "#6ee7b7" : "var(--text2)",
        fontSize: compact ? 10.5 : 11.5,
        fontWeight: 700,
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      {running && (
        <span
          style={{
            width: compact ? 6 : 7,
            height: compact ? 6 : 7,
            borderRadius: "50%",
            background: "#48c774",
            animation: "playing-pulse 1.2s ease-in-out infinite",
            flexShrink: 0,
          }}
        />
      )}
      <span>
        ⏱ {prefix ? `${prefix} ` : ""}
        {formatElapsedDuration(elapsedMs)}
      </span>
    </span>
  );
}

export function AiPipelineStepper({ progress, compact = false }) {
  if (!progress) return null;
  const currentStep = Number(progress.phaseStep ?? 1);
  const steps =
    progress.autoTranslateMeta === false
      ? STEP_LIST.filter((s) => s.step > 0)
      : STEP_LIST;

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))`,
        gap: compact ? 4 : 6,
        marginBottom: compact ? 6 : 8,
      }}
    >
      {steps.map((s) => {
        const isDone =
          progress.phase === "done" ||
          progress.phase === "skipped" ||
          s.step < currentStep;
        const isActive =
          s.step === currentStep &&
          progress.phase !== "done" &&
          progress.phase !== "skipped";
        const isError = isActive && progress.phase === "error";

        return (
          <div
            key={s.step}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              padding: compact ? "3px 4px" : "4px 6px",
              borderRadius: 6,
              fontSize: compact ? 10 : 10.5,
              fontWeight: isActive || isDone ? 700 : 500,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              background: isError
                ? "rgba(255, 107, 107, 0.16)"
                : isActive
                  ? "rgba(72, 199, 116, 0.2)"
                  : isDone
                    ? "rgba(72, 199, 116, 0.1)"
                    : "rgba(255, 255, 255, 0.04)",
              border: isError
                ? "1px solid rgba(255, 107, 107, 0.45)"
                : isActive
                  ? "1px solid rgba(72, 199, 116, 0.55)"
                  : isDone
                    ? "1px solid rgba(72, 199, 116, 0.28)"
                    : "1px solid rgba(255, 255, 255, 0.08)",
              color: isError
                ? "#fca5a5"
                : isActive
                  ? "#fff"
                  : isDone
                    ? "#6ee7b7"
                    : "var(--text3)",
            }}
          >
            <span>{isError ? "!" : isDone ? "✓" : isActive ? "●" : "○"}</span>
            <span
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {compact ? s.shortLabel : s.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const LOG_LEVEL_STYLE = {
  success: { icon: "✓", color: "#6ee7b7" },
  warn: { icon: "⚠", color: "#fbbf24" },
  error: { icon: "✕", color: "#fca5a5" },
  info: { icon: "•", color: "#93c5fd" },
};

export function AiJobActivityLog({
  logs = [],
  maxHeight = 132,
  limit = 40,
  compact = false,
}) {
  if (!Array.isArray(logs) || logs.length === 0) return null;
  const recent = [...logs].slice(-limit).reverse();

  return (
    <div
      style={{
        marginTop: compact ? 6 : 8,
        background: "rgba(0, 0, 0, 0.32)",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        borderRadius: 7,
        padding: compact ? "5px 7px" : "7px 9px",
        maxHeight,
        overflowY: "auto",
        display: "flex",
        flexDirection: "column",
        gap: compact ? 3 : 4,
      }}
    >
      {recent.map((entry) => {
        const meta = LOG_LEVEL_STYLE[entry.level] || LOG_LEVEL_STYLE.info;
        return (
          <div
            key={entry.id}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 6,
              fontSize: compact ? 10 : 11,
              lineHeight: 1.35,
              color: "var(--text2)",
            }}
          >
            <span
              style={{
                color: "var(--text3)",
                fontVariantNumeric: "tabular-nums",
                fontSize: compact ? 9.5 : 10.5,
                flexShrink: 0,
              }}
            >
              {formatElapsedDuration(entry.elapsedMs)}
            </span>
            <span
              style={{
                color: meta.color,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {meta.icon}
            </span>
            {entry.label && (
              <span
                style={{
                  color: "#a7f3d0",
                  background: "rgba(72, 199, 116, 0.12)",
                  borderRadius: 4,
                  padding: "0 4px",
                  fontSize: compact ? 9.5 : 10,
                  fontWeight: 600,
                  flexShrink: 0,
                }}
              >
                {entry.label}
              </span>
            )}
            <span style={{ wordBreak: "break-word", color: "var(--text2)" }}>
              {entry.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Compute normalized completion percentage (0..100) from a global job snapshot.
 */
export function getAiJobPercent(job) {
  const p = job?.progress;
  if (!p) return 0;
  if (typeof p.overallPct === "number") {
    return Math.max(0, Math.min(100, Math.round(p.overallPct)));
  }
  if (p.total) {
    return Math.max(
      2,
      Math.min(100, Math.round((p.currentIndex / Math.max(1, p.total)) * 100)),
    );
  }
  return 0;
}

/**
 * Shared inline live status card used by TVPage and MoviePage so users see
 * exact pipeline step, percentage, chunk/cue counters, ETA, logs, and queue status.
 */
export function AiInlineJobStatusCard({
  job,
  elapsedMs = 0,
  tmdbId,
  mediaType,
  queuedMatches = [],
  style = {},
}) {
  if (!job) return null;
  const sameTitle =
    Boolean(tmdbId) &&
    Number(job.tmdbId) === Number(tmdbId) &&
    (!mediaType || job.mediaType === mediaType);
  const isRunningHere = Boolean(job.running && sameTitle);
  const isQueuedHere = !isRunningHere && Array.isArray(queuedMatches) && queuedMatches.length > 0;
  const hasTerminalHere =
    !job.running && sameTitle && Boolean(job.summary || job.errorMsg);

  if (!isRunningHere && !isQueuedHere && !hasTerminalHere) {
    return null;
  }

  const p = job.progress;
  const pct = getAiJobPercent(job);
  const etaMs = isRunningHere && p ? estimateRemainingMs(p) : null;
  const borderColor = job.errorMsg && hasTerminalHere
    ? "rgba(255, 107, 107, 0.45)"
    : isQueuedHere && !isRunningHere
      ? "rgba(255, 184, 108, 0.45)"
      : "rgba(72, 199, 116, 0.45)";
  const bgColor = job.errorMsg && hasTerminalHere
    ? "rgba(255, 107, 107, 0.09)"
    : isQueuedHere && !isRunningHere
      ? "rgba(255, 184, 108, 0.08)"
      : "rgba(18, 28, 22, 0.85)";

  return (
    <div
      className="ai-inline-job-card"
      style={{
        background: bgColor,
        border: `1px solid ${borderColor}`,
        borderRadius: 10,
        padding: "10px 12px",
        marginTop: 10,
        fontSize: 12.5,
        ...style,
      }}
    >
      {isRunningHere && (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              marginBottom: 6,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                minWidth: 0,
                flex: 1,
              }}
            >
              <span style={{ fontWeight: 700, color: "#48c774" }}>
                🤖 {p?.currentLabel || job.title || "AI Орчуулга"}
                {p?.total > 1 ? ` (${p.currentIndex}/${p.total})` : ""}
              </span>
              <span
                style={{
                  background: "rgba(72, 199, 116, 0.2)",
                  border: "1px solid rgba(72, 199, 116, 0.5)",
                  color: "#48c774",
                  borderRadius: 999,
                  padding: "1px 8px",
                  fontSize: 11.5,
                  fontWeight: 800,
                  fontVariantNumeric: "tabular-nums",
                  flexShrink: 0,
                }}
              >
                {pct}%
              </span>
              {etaMs != null && (
                <span
                  style={{
                    color: "var(--text3)",
                    fontSize: 11,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  • ~{formatElapsedDuration(etaMs)} үлдсэн
                </span>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {job.startedAt && (
                <AiElapsedTimerBadge elapsedMs={elapsedMs} running compact />
              )}
              <button
                type="button"
                onClick={() => stopAiSubtitleJob()}
                style={{
                  background: "rgba(255, 107, 107, 0.14)",
                  border: "1px solid rgba(255, 107, 107, 0.45)",
                  color: "#ff6b6b",
                  borderRadius: 6,
                  padding: "3px 9px",
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                ⏹ Зогсоох
              </button>
            </div>
          </div>

          {p && (
            <>
              <AiPipelineStepper progress={p} compact />
              <div style={{ color: "#f1f5f9", fontSize: 12, fontWeight: 600 }}>
                {p.stage}
              </div>
              {p.detail && (
                <div
                  style={{
                    color: "var(--text3)",
                    fontSize: 11,
                    marginTop: 2,
                    marginBottom: 6,
                  }}
                >
                  {p.detail}
                </div>
              )}
              {p.batchInfo && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 8,
                    fontSize: 11,
                    color: "#a7f3d0",
                    marginBottom: 6,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <span>
                    Багц: {p.batchInfo.completedChunks}/{p.batchInfo.totalChunks}
                  </span>
                  <span>
                    Мөр: {p.batchInfo.translatedCues}/{p.batchInfo.totalCues}
                  </span>
                  {p.batchInfo.model && <span>Модел: {p.batchInfo.model}</span>}
                </div>
              )}
              <div
                style={{
                  height: 6,
                  background: "rgba(255,255,255,0.1)",
                  borderRadius: 4,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${pct}%`,
                    background: "linear-gradient(90deg, #48c774, #63cab7)",
                    transition: "width 0.25s ease",
                  }}
                />
              </div>
              <AiJobActivityLog
                logs={p.logs}
                limit={3}
                maxHeight={76}
                compact
              />
            </>
          )}
        </>
      )}

      {isQueuedHere && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <div style={{ color: "#ffd599", fontWeight: 600 }}>
            🕒 Дараалалд хүлээж байна ({queuedMatches.length}):{" "}
            {queuedMatches
              .map(
                (q) =>
                  q.title ||
                  (q.season != null && q.episode != null
                    ? `S${q.season}E${q.episode}`
                    : "Кино"),
              )
              .slice(0, 3)
              .join(", ")}
            {job.running && job.title
              ? ` — Одоо «${job.title}» (${pct}%) дуусмагц автоматаар эхэлнэ`
              : ""}
          </div>
        </div>
      )}

      {!isRunningHere && hasTerminalHere && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div
            style={{
              color: job.errorMsg ? "#ff8080" : "#86efac",
              fontWeight: 600,
            }}
          >
            {job.errorMsg ? (
              `⚠️ ${job.errorMsg}`
            ) : job.summary?.jobKind === "subtitles" ? (
              <>
                ✓ Хадмал орчуулга дууслаа: Шинээр {job.summary.completedCount} •
                Алгассан {job.summary.skippedCount}
                {job.summary.failedList?.length > 0
                  ? ` • Алдаа ${job.summary.failedList.length}`
                  : ""}
              </>
            ) : (
              "✓ AI шинэчлэлт амжилттай дууслаа!"
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissAiSubtitleJobBanner()}
            style={{
              background: "none",
              border: "none",
              color: "var(--text3)",
              fontSize: 16,
              cursor: "pointer",
              lineHeight: 1,
            }}
            title="Хаах"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
