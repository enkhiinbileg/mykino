import { useState, useEffect } from "react";
import {
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  stopAiSubtitleJob,
  dismissAiSubtitleJobBanner,
} from "../utils/aiSubtitleTranslator";

export default function AiGlobalJobBanner() {
  const [job, setJob] = useState(() => getAiSubtitleJobState());

  useEffect(() => {
    return subscribeAiSubtitleJob(setJob);
  }, []);

  if (!job.running && !job.summary && !job.errorMsg) return null;

  const p = job.progress;
  const pct = p?.total
    ? Math.max(5, Math.round((p.currentIndex / Math.max(1, p.total)) * 100))
    : 0;

  return (
    <div
      style={{
        position: "fixed",
        right: 18,
        bottom: 18,
        zIndex: 9500,
        width: 340,
        maxWidth: "calc(100vw - 36px)",
        background: "rgba(18, 20, 24, 0.96)",
        backdropFilter: "blur(10px)",
        border: job.errorMsg
          ? "1px solid rgba(255, 107, 107, 0.55)"
          : "1px solid rgba(72, 199, 116, 0.45)",
        borderRadius: 12,
        padding: "12px 14px",
        boxShadow: "0 14px 40px rgba(0,0,0,0.6)",
        fontSize: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 6,
        }}
      >
        <div
          style={{
            fontWeight: 700,
            color: job.running ? "#48c774" : job.errorMsg ? "#ff6b6b" : "#48c774",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={job.title}
        >
          🤖 {job.title || "AI Хадмал Орчуулагч"}
        </div>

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

      {job.running && p && (
        <>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              color: "#fff",
              fontSize: 11.5,
              marginBottom: 4,
            }}
          >
            <span>
              {p.currentLabel
                ? `${p.currentLabel} (${p.currentIndex}/${p.total})`
                : `${p.currentIndex}/${p.total}`}
            </span>
            <span style={{ color: "#48c774" }}>✓ {p.completedCount}</span>
          </div>
          <div
            style={{
              color: "var(--text2)",
              fontSize: 11,
              marginBottom: 7,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={p.stage}
          >
            {p.stage}
          </div>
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
        </>
      )}

      {!job.running && job.summary && (
        <div style={{ color: "var(--text2)", fontSize: 11.5 }}>
          ✓ Дууслаа: Шинээр орсон {job.summary.completedCount} • Алгассан{" "}
          {job.summary.skippedCount}
          {job.summary.failedList?.length > 0
            ? ` • Амжилтгүй ${job.summary.failedList.length}`
            : ""}
        </div>
      )}

      {!job.running && job.errorMsg && (
        <div style={{ color: "#ff8080", fontSize: 11.5 }}>{job.errorMsg}</div>
      )}
    </div>
  );
}
