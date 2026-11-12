import { useState, useEffect } from "react";
import {
  GEMINI_MODELS,
  SOURCE_SUB_LANGS,
  getGeminiSubtitleConfig,
  saveGeminiSubtitleConfig,
  checkServerGeminiStatus,
  fetchTvSeasonsAndEpisodes,
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  startAiSubtitleJob,
  stopAiSubtitleJob,
} from "../utils/aiSubtitleTranslator";
import { getSubKey, hasMongolSubtitle } from "../utils/mongolSubtitles";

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
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [skipExisting, setSkipExisting] = useState(true);
  const [autoTranslateMeta, setAutoTranslateMeta] = useState(true);
  const [scope, setScope] = useState("season"); // "all" | "season" | "single"

  useEffect(() => {
    let active = true;
    checkServerGeminiStatus().then((hasKey) => {
      if (!active) return;
      setServerHasKey(hasKey);
      if (!hasKey && !getGeminiSubtitleConfig().apiKey) {
        setShowKeyConfig(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const [tvMeta, setTvMeta] = useState(null);
  const [loadingTvMeta, setLoadingTvMeta] = useState(false);
  const [localError, setLocalError] = useState(null);
  const [jobState, setJobState] = useState(() => getAiSubtitleJobState());
  const [, setTick] = useState(0);

  const isTv = item?.media_type === "tv";
  const title = item?.title || item?.name || "";

  useEffect(() => {
    return subscribeAiSubtitleJob(setJobState);
  }, []);

  const isThisItemJob = Number(jobState.tmdbId) === Number(item?.id);
  const running = jobState.running;
  const progress = isThisItemJob ? jobState.progress : null;
  const summary = isThisItemJob && !running ? jobState.summary : null;
  const errorMsg = localError || (isThisItemJob ? jobState.errorMsg : null);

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

  const updateCfg = (patch) => {
    const next = saveGeminiSubtitleConfig(patch);
    setCfg(next);
  };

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
    if (!cfg.apiKey && !serverHasKey) {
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
      autoTranslateMeta,
      tvMeta,
      onMetadataTranslated,
      onCompleteToast: onShowToast,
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
          <span>🤖</span> Gemini Tier 1 AI — Автомат Хадмал Татагч & Орчуулагч
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setShowKeyConfig((v) => !v)}
          style={{ padding: "3px 8px", fontSize: 11 }}
        >
          {showKeyConfig
            ? "⚙️ Тохиргоо хураах"
            : cfg.apiKey || serverHasKey
              ? "⚙️ Gemini API Тохиргоо (✓ Холбогдсон)"
              : "🔑 Gemini API Key тохируулах"}
        </button>
      </div>

      {/* Gemini API Key & Model settings */}
      {showKeyConfig && (
        <div
          style={{
            background: "rgba(0,0,0,0.32)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "10px 12px",
            marginBottom: 10,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div>
            <label
              style={{
                display: "block",
                fontSize: 11.5,
                color: "var(--text3)",
                marginBottom: 4,
              }}
            >
              Google Gemini API Key (Tier 1):
            </label>
            <input
              type="password"
              className="apikey-input"
              style={{
                width: "100%",
                marginBottom: 0,
                padding: "7px 10px",
                fontSize: 12.5,
              }}
              placeholder="AIzaSy..."
              value={cfg.apiKey}
              onChange={(e) => updateCfg({ apiKey: e.target.value })}
            />
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 8,
            }}
          >
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "var(--text3)",
                  marginBottom: 3,
                }}
              >
                AI Модел:
              </label>
              <select
                value={cfg.model}
                onChange={(e) => updateCfg({ model: e.target.value })}
                style={{
                  width: "100%",
                  background: "var(--surface2)",
                  color: "var(--text)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  padding: "6px 8px",
                  fontSize: 12,
                }}
              >
                {GEMINI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "var(--text3)",
                  marginBottom: 3,
                }}
              >
                Татах эх хадмалын хэл:
              </label>
              <select
                value={cfg.sourceLang}
                onChange={(e) => updateCfg({ sourceLang: e.target.value })}
                style={{
                  width: "100%",
                  background: "var(--surface2)",
                  color: "var(--text)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  padding: "6px 8px",
                  fontSize: 12,
                }}
              >
                {SOURCE_SUB_LANGS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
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
        {!running ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleStartAiTranslate}
            style={{
              background: "linear-gradient(135deg, #2bb673, #178f56)",
              border: "none",
              color: "#fff",
              fontWeight: 700,
              fontSize: 12.5,
              padding: "8px 14px",
              width: "100%",
              justifyContent: "center",
            }}
          >
            🤖{" "}
            {isTv
              ? `AI-аар ${targets.length} ангийн хадмал татаж Монгол болгоод оруулах`
              : "AI-аар хадмал татаж Монгол болгоод оруулах"}
          </button>
        ) : (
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
        )}
      </div>

      {/* Live Progress Box */}
      {progress && running && (
        <div
          style={{
            marginTop: 10,
            background: "rgba(0,0,0,0.35)",
            border: "1px solid rgba(72, 199, 116, 0.35)",
            borderRadius: 8,
            padding: "10px 12px",
            fontSize: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontWeight: 700,
              color: "#fff",
              marginBottom: 4,
            }}
          >
            <span>
              {progress.currentLabel
                ? `${progress.currentLabel} (${progress.currentIndex}/${progress.total})`
                : `Боловсруулж байна (${progress.currentIndex}/${progress.total})`}
            </span>
            <span style={{ color: "#48c774" }}>
              ✓ Дууссан: {progress.completedCount}
              {progress.skippedCount > 0
                ? ` • Алгассан: ${progress.skippedCount}`
                : ""}
            </span>
          </div>
          <div style={{ color: "var(--text2)", fontSize: 11.5, marginBottom: 6 }}>
            {progress.stage}
          </div>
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
                width: `${Math.max(5, Math.round((progress.currentIndex / Math.max(1, progress.total)) * 100))}%`,
                background: "linear-gradient(90deg, #48c774, #63cab7)",
                transition: "width 0.25s ease",
              }}
            />
          </div>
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
            padding: "7px 10px",
            borderRadius: 6,
          }}
        >
          ⚠️ {errorMsg}
        </div>
      )}

      {/* Completion Summary */}
      {summary && !running && (
        <div
          style={{
            marginTop: 10,
            background: "rgba(72, 199, 116, 0.12)",
            border: "1px solid rgba(72, 199, 116, 0.4)",
            borderRadius: 8,
            padding: "9px 12px",
            fontSize: 12,
            color: "var(--text)",
          }}
        >
          <div style={{ fontWeight: 700, color: "#48c774" }}>
            ✓ AI Орчуулга дууслаа! Шинээр орсон: {summary.completedCount} •
            Алгассан: {summary.skippedCount}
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
        </div>
      )}
    </div>
  );
}
