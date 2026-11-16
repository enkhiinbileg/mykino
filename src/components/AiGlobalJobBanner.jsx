import { useState, useEffect } from "react";
import {
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  stopAiSubtitleJob,
  dismissAiSubtitleJobBanner,
  formatElapsedDuration,
} from "../utils/aiSubtitleTranslator";
import { useAuth } from "../utils/auth";
import { useElapsedMs } from "../utils/useElapsedMs";
import {
  AiElapsedTimerBadge,
  AiPipelineStepper,
  AiJobActivityLog,
  estimateRemainingMs,
  getAiJobPercent,
} from "./AiJobProgressDetails";

export default function AiGlobalJobBanner({ onNavigateJob } = {}) {
  const { isAdmin } = useAuth();
  const [job, setJob] = useState(() => getAiSubtitleJobState());
  const elapsedMs = useElapsedMs(job.running, job.startedAt, job.finishedAt);

  useEffect(() => {
    return subscribeAiSubtitleJob(setJob);
  }, []);

  if (!isAdmin) return null;
  if (!job.running && !job.summary && !job.errorMsg && !(job.queueCount > 0)) {
    return null;
  }

  const isMetaJob =
    job.jobKind && job.jobKind !== "subtitles";
  const p = job.progress;
  const pct = getAiJobPercent(job);
  const etaMs = job.running && p ? estimateRemainingMs(p) : null;
  const canNavigate = Boolean(job.tmdbId && onNavigateJob);
  const queuedJobs = Array.isArray(job.queuedJobs) ? job.queuedJobs : [];

  return (
    <div
      className="ai-global-job-banner"
      style={{
        background: "rgba(18, 20, 24, 0.96)",
        backdropFilter: "blur(10px)",
        border: job.errorMsg
          ? "1px solid rgba(255, 107, 107, 0.55)"
          : "1px solid rgba(72, 199, 116, 0.45)",
        borderRadius: 12,
        padding: "11px 13px",
        boxShadow: "0 14px 40px rgba(0,0,0,0.6)",
        fontSize: 12,
      }}
    >
      {/* Top Row: Title + Live Running Clock + Stop/Dismiss */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          marginBottom: 7,
        }}
      >
        <div
          onClick={
            canNavigate
              ? () => onNavigateJob({
                  tmdbId: job.tmdbId,
                  mediaType: job.mediaType,
                  season: job.season,
                  episode: job.episode,
                  title: job.title,
                })
              : undefined
          }
          style={{
            fontWeight: 700,
            color: job.running ? "#48c774" : job.errorMsg ? "#ff6b6b" : "#48c774",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            minWidth: 0,
            flex: 1,
            cursor: canNavigate ? "pointer" : "default",
            textDecoration: canNavigate ? "underline dotted rgba(72,199,116,0.45)" : "none",
          }}
          title={canNavigate ? `${job.title} — дарж анги/кино руу очих` : job.title}
        >
          {isMetaJob ? "✨" : "🤖"} {job.title || "AI Орчуулагч"}
          {job.season != null && job.episode != null
            ? ` (S${job.season}E${job.episode})`
            : ""}
          {job.queueCount > 0 ? ` • Дараалалд: ${job.queueCount}` : ""}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            flexShrink: 0,
          }}
        >
          {job.running && p && (
            <span
              style={{
                background: "rgba(72, 199, 116, 0.2)",
                border: "1px solid rgba(72, 199, 116, 0.5)",
                color: "#48c774",
                borderRadius: 999,
                padding: "2px 7px",
                fontSize: 11,
                fontWeight: 800,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {pct}%
            </span>
          )}
          {job.startedAt && (
            <AiElapsedTimerBadge
              elapsedMs={job.summary?.elapsedMs ?? elapsedMs}
              running={job.running}
              compact
            />
          )}

          {job.running ? (
            <button
              type="button"
              onClick={stopAiSubtitleJob}
              style={{
                background: "rgba(255, 107, 107, 0.14)",
                border: "1px solid rgba(255, 107, 107, 0.45)",
                color: "#ff6b6b",
                borderRadius: 6,
                padding: "2px 8px",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              ⏹ Зогсоох
            </button>
          ) : (
            <button
              type="button"
              onClick={dismissAiSubtitleJobBanner}
              style={{
                background: "none",
                border: "none",
                color: "var(--text3)",
                fontSize: 15,
                cursor: "pointer",
                padding: "0 4px",
                lineHeight: 1,
              }}
              title="Хаах"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {job.running && p && (
        <>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 6,
              color: "#fff",
              fontSize: 11.5,
              fontWeight: 600,
              marginBottom: 5,
            }}
          >
            <span
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {p.currentLabel
                ? `${p.currentLabel} (${p.currentIndex}/${p.total})`
                : `${p.currentIndex}/${p.total}`}
              {etaMs != null ? ` • ~${formatElapsedDuration(etaMs)}` : ""}
            </span>
            <span
              style={{
                color: "#48c774",
                fontVariantNumeric: "tabular-nums",
                flexShrink: 0,
              }}
            >
              ✓ {p.completedCount} • {pct}%
            </span>
          </div>

          <AiPipelineStepper progress={p} compact />

          <div
            style={{
              color: "#e2e8f0",
              fontSize: 11,
              lineHeight: 1.35,
              marginBottom: p.detail ? 2 : 6,
              wordBreak: "break-word",
            }}
          >
            {p.stage}
          </div>
          {p.detail && (
            <div
              style={{
                color: "var(--text3)",
                fontSize: 10.5,
                lineHeight: 1.3,
                marginBottom: p.batchInfo ? 3 : 6,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={p.detail}
            >
              {p.detail}
            </div>
          )}

          {p.batchInfo && (
            <div
              style={{
                color: "#a7f3d0",
                fontSize: 10.5,
                marginBottom: 5,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              Багц: {p.batchInfo.completedChunks}/{p.batchInfo.totalChunks} • Мөр:{" "}
              {p.batchInfo.translatedCues}/{p.batchInfo.totalCues}
            </div>
          )}

          <div
            style={{
              height: 5,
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
            limit={2}
            maxHeight={62}
            compact
          />
        </>
      )}

      {!job.running && job.summary && (
        <div style={{ color: "var(--text2)", fontSize: 11.5 }}>
          {job.summary.jobKind && job.summary.jobKind !== "subtitles" ? (
            <div>
              ✓ Дууслаа: «{job.title}» AI мэдээлэл/боловсруулалт амжилттай дууслаа!
            </div>
          ) : (
            <div>
              ✓ Дууслаа: Шинээр орсон {job.summary.completedCount} • Алгассан{" "}
              {job.summary.skippedCount}
              {job.summary.failedList?.length > 0
                ? ` • Амжилтгүй ${job.summary.failedList.length}`
                : ""}
            </div>
          )}
          {job.summary.failedList?.length > 0 && (
            <div
              style={{
                color: "#ffb86c",
                marginTop: 4,
                fontSize: 11,
                lineHeight: 1.35,
                wordBreak: "break-word",
              }}
            >
              ⚠️{" "}
              {job.summary.failedList[0]?.label
                ? `${job.summary.failedList[0].label}: `
                : ""}
              {job.summary.failedList[0]?.error ||
                "Эх хадмал олдсонгүй эсвэл алдаа гарлаа"}
            </div>
          )}
        </div>
      )}

      {!job.running && job.errorMsg && (
        <div style={{ color: "#ff8080", fontSize: 11.5 }}>{job.errorMsg}</div>
      )}

      {queuedJobs.length > 0 && (
        <div
          style={{
            marginTop: 7,
            paddingTop: 6,
            borderTop: "1px solid rgba(255,255,255,0.08)",
            color: "#ffd599",
            fontSize: 10.5,
            lineHeight: 1.35,
            wordBreak: "break-word",
          }}
        >
          🕒 Дараалалд ({queuedJobs.length}):{" "}
          {queuedJobs
            .slice(0, 3)
            .map((q) => q.title || `#${q.tmdbId}`)
            .join(", ")}
          {queuedJobs.length > 3 ? ` +${queuedJobs.length - 3}` : ""}
        </div>
      )}
    </div>
  );
}
