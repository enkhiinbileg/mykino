import { useState, useEffect, useMemo, useRef } from "react";
import { imgUrl } from "../utils/api";
import {
  getCachedEpisodeTranslations,
  fetchEpisodeTranslations,
  getCachedRichMediaMeta,
  saveEpisodeTranslations,
  saveRichMediaMeta,
  startAiMetadataJob,
  hasAnyGeminiKey,
  hasCyrillicText,
  isTranslatedCyrillicValue,
} from "../utils/aiSubtitleTranslator";
import { getSubKey, hasMongolSubtitle } from "../utils/mongolSubtitles";

export default function AdminEpisodesEditorTab({
  tmdbId,
  seriesTitle = "",
  tmdbApiKey = "",
  seasonEntries = [],
  seasonNames = {},
  initialSeason = 1,
  focusedEpisode = null,
  onJumpToSubtitle,
  onShowToast,
}) {
  const [activeSeason, setActiveSeason] = useState(
    () => Number(initialSeason) || 1,
  );
  const [epTranslations, setEpTranslations] = useState(() =>
    getCachedEpisodeTranslations(tmdbId),
  );
  const [drafts, setDrafts] = useState({}); // { "s1e1": { name, overview } }
  const [seasonNameInput, setSeasonNameInput] = useState("");
  const [filterMode, setFilterMode] = useState("all"); // "all" | "missing_meta" | "missing_sub"
  const [search, setSearch] = useState("");
  const [savingAll, setSavingAll] = useState(false);
  const [savingKey, setSavingKey] = useState(null);
  const [aiBusyKey, setAiBusyKey] = useState(null); // "season" | "season_force" | "all" | "s1e1"
  const [subTick, setSubTick] = useState(0);

  useEffect(() => {
    const syncEpMeta = (e) => {
      if (!e?.detail?.tmdbId || Number(e.detail.tmdbId) === Number(tmdbId)) {
        setEpTranslations(getCachedEpisodeTranslations(tmdbId));
        setSubTick((t) => t + 1);
      }
    };
    window.addEventListener("streambert-ai-data-updated", syncEpMeta);
    window.addEventListener("streambert:ep-meta-changed", syncEpMeta);
    return () => {
      window.removeEventListener("streambert-ai-data-updated", syncEpMeta);
      window.removeEventListener("streambert:ep-meta-changed", syncEpMeta);
    };
  }, [tmdbId]);

  const focusedRef = useRef(null);

  useEffect(() => {
    setActiveSeason(Number(initialSeason) || 1);
  }, [initialSeason]);

  useEffect(() => {
    let active = true;
    setEpTranslations(getCachedEpisodeTranslations(tmdbId));
    fetchEpisodeTranslations(tmdbId)
      .then((map) => {
        if (active && map) setEpTranslations(map);
      })
      .catch(() => {});

    const onUpdated = (e) => {
      if (!e?.detail?.tmdbId || Number(e.detail.tmdbId) === Number(tmdbId)) {
        setEpTranslations(
          e?.detail?.translations || getCachedEpisodeTranslations(tmdbId),
        );
      }
    };
    const onSubChanged = () => setSubTick((t) => t + 1);
    window.addEventListener("streambert:ep-meta-changed", onUpdated);
    window.addEventListener("streambert:mongol-subs-changed", onSubChanged);
    return () => {
      active = false;
      window.removeEventListener("streambert:ep-meta-changed", onUpdated);
      window.removeEventListener("streambert:mongol-subs-changed", onSubChanged);
    };
  }, [tmdbId]);

  const richMeta = useMemo(
    () => getCachedRichMediaMeta("tv", tmdbId, epTranslations),
    [tmdbId, epTranslations],
  );

  // Ensure activeSeason exists in seasonEntries if available
  useEffect(() => {
    if (seasonEntries.length === 0) return;
    if (!seasonEntries.some((s) => Number(s.seasonNumber) === Number(activeSeason))) {
      setActiveSeason(seasonEntries[0].seasonNumber);
    }
  }, [seasonEntries, activeSeason]);

  useEffect(() => {
    const savedSeasonName = richMeta?.seasons?.[String(activeSeason)] || "";
    setSeasonNameInput(savedSeasonName);
  }, [activeSeason, richMeta?.seasons]);

  useEffect(() => {
    if (focusedEpisode && focusedRef.current) {
      focusedRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusedEpisode, activeSeason, seasonEntries.length]);

  const currentSeasonObj = useMemo(
    () =>
      seasonEntries.find(
        (s) => Number(s.seasonNumber) === Number(activeSeason),
      ) || seasonEntries[0] || null,
    [seasonEntries, activeSeason],
  );

  const rawEpisodes = currentSeasonObj?.episodes || [];
  const effectiveSeasonNum = currentSeasonObj?.seasonNumber ?? activeSeason;

  const getEffectiveDraft = (ep) => {
    const epNum = Number(ep.episode_number ?? ep.episode);
    const key = `s${effectiveSeasonNum}e${epNum}`;
    if (drafts[key]) return drafts[key];
    const tr = epTranslations[key] || {};
    return {
      name: tr.name ?? "",
      overview: tr.overview ?? "",
    };
  };

  const dirtyKeys = useMemo(() => {
    return Object.keys(drafts);
  }, [drafts]);

  const filteredEpisodes = useMemo(() => {
    void subTick;
    const q = search.trim().toLowerCase();
    return rawEpisodes.filter((ep) => {
      const epNum = Number(ep.episode_number ?? ep.episode);
      const key = `s${effectiveSeasonNum}e${epNum}`;
      const tr = epTranslations[key] || {};
      const draft = drafts[key];
      const shownName = draft ? draft.name : tr.name || ep.name || "";
      const shownOverview = draft
        ? draft.overview
        : tr.overview || ep.overview || "";
      const hasSub = hasMongolSubtitle(getSubKey("tv", tmdbId, effectiveSeasonNum, epNum));

      if (filterMode === "missing_sub" && hasSub) return false;
      if (filterMode === "missing_meta") {
        const hasMnName = isTranslatedCyrillicValue(tr.name);
        const needsOv =
          Boolean((ep.overview || "").trim()) && !hasCyrillicText(tr.overview);
        if (hasMnName && !needsOv) return false;
      }
      if (q) {
        const hay = `${epNum} ${shownName} ${shownOverview} ${ep.name || ""} ${ep.overview || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    rawEpisodes,
    effectiveSeasonNum,
    epTranslations,
    drafts,
    filterMode,
    search,
    tmdbId,
    subTick,
  ]);

  const updateDraft = (ep, patch) => {
    const epNum = Number(ep.episode_number ?? ep.episode);
    const key = `s${effectiveSeasonNum}e${epNum}`;
    setDrafts((prev) => {
      const current = prev[key] || {
        name: epTranslations[key]?.name ?? "",
        overview: epTranslations[key]?.overview ?? "",
      };
      return {
        ...prev,
        [key]: { ...current, ...patch },
      };
    });
  };

  const handleSaveSingleEpisode = async (ep) => {
    const epNum = Number(ep.episode_number ?? ep.episode);
    const key = `s${effectiveSeasonNum}e${epNum}`;
    const draft = getEffectiveDraft(ep);
    setSavingKey(key);
    try {
      const updated = await saveEpisodeTranslations(
        tmdbId,
        {
          [key]: {
            name: String(draft.name || "").trim(),
            overview: String(draft.overview || "").trim(),
            manual: true,
          },
        },
        { overwrite: true, forceOverwrite: true },
      );
      setEpTranslations(updated);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      onShowToast?.(`✓ S${effectiveSeasonNum}E${epNum} хадгалагдлаа!`);
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveAllDirty = async () => {
    if (dirtyKeys.length === 0) return;
    setSavingAll(true);
    try {
      const payload = {};
      for (const k of dirtyKeys) {
        const d = drafts[k];
        if (!d) continue;
        payload[k] = {
          name: String(d.name || "").trim(),
          overview: String(d.overview || "").trim(),
          manual: true,
        };
      }
      const updated = await saveEpisodeTranslations(tmdbId, payload, {
        overwrite: true,
        forceOverwrite: true,
      });
      setEpTranslations(updated);
      setDrafts({});
      onShowToast?.(
        `✓ ${Object.keys(payload).length} ангийн нэр & тайлбар хадгалагдлаа!`,
      );
    } finally {
      setSavingAll(false);
    }
  };

  const handleSaveSeasonName = async () => {
    const clean = seasonNameInput.trim();
    const updated = await saveRichMediaMeta(
      "tv",
      tmdbId,
      {
        seasons: {
          [String(effectiveSeasonNum)]: clean,
        },
      },
      { forceOverwrite: true },
    );
    if (updated) {
      setEpTranslations(getCachedEpisodeTranslations(tmdbId));
    }
    onShowToast?.(
      clean
        ? `✓ ${effectiveSeasonNum}-р бүлгийн нэр «${clean}» болж хадгалагдлаа`
        : `✓ ${effectiveSeasonNum}-р бүлгийн нэрийг анхны утга руу буцаалаа`,
    );
  };

  const handleAiTranslateSingleEpisode = async (ep) => {
    if (aiBusyKey) return;
    if (!hasAnyGeminiKey()) {
      onShowToast?.("⚠️ Эхлээд «🔑 AI Түлхүүр» хэсэгт Gemini API түлхүүр оруулна уу.");
      return;
    }
    const epNum = Number(ep.episode_number ?? ep.episode);
    const key = `s${effectiveSeasonNum}e${epNum}`;
    setAiBusyKey(key);
    try {
      const updated = await startAiMetadataJob({
        mode: "single_episode_meta",
        tmdbId,
        mediaType: "tv",
        title: seriesTitle,
        seasonNumber: effectiveSeasonNum,
        episode: {
          episode_number: epNum,
          name: ep.name || "",
          overview: ep.overview || "",
        },
        force: true,
        onCompleteToast: onShowToast,
      });
      if (updated && !updated.queued) {
        setEpTranslations(getCachedEpisodeTranslations(tmdbId));
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    } catch (err) {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        onShowToast?.(`⚠️ S${effectiveSeasonNum}E${epNum}: ${err?.message || "Алдаа"}`);
      }
    } finally {
      setAiBusyKey(null);
    }
  };

  const handleAiTranslateSeason = async (forceAll = false) => {
    if (aiBusyKey || rawEpisodes.length === 0) return;
    if (!hasAnyGeminiKey()) {
      onShowToast?.("⚠️ Эхлээд «🔑 AI Түлхүүр» хэсэгт Gemini API түлхүүр оруулна уу.");
      return;
    }
    setAiBusyKey(forceAll ? "season_force" : "season");
    try {
      const updated = await startAiMetadataJob({
        mode: "season_episodes",
        tmdbId,
        mediaType: "tv",
        title: seriesTitle,
        seasonNumber: effectiveSeasonNum,
        seasonEpisodes: rawEpisodes.map((ep) => ({
          episode_number: ep.episode_number ?? ep.episode,
          name: ep.name || "",
          overview: ep.overview || "",
        })),
        force: forceAll,
        onCompleteToast: onShowToast,
      });
      if (updated && !updated.queued) {
        setEpTranslations(getCachedEpisodeTranslations(tmdbId));
        setDrafts({});
      }
    } catch (err) {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        onShowToast?.(`⚠️ ${err?.message || "Орчуулгын алдаа"}`);
      }
    } finally {
      setAiBusyKey(null);
    }
  };

  const handleAiTranslateAllSeasons = async () => {
    if (aiBusyKey) return;
    if (!hasAnyGeminiKey()) {
      onShowToast?.("⚠️ Эхлээд «🔑 AI Түлхүүр» хэсэгт Gemini API түлхүүр оруулна уу.");
      return;
    }
    setAiBusyKey("all");
    try {
      const res = await startAiMetadataJob({
        mode: "all_seasons",
        tmdbId,
        mediaType: "tv",
        title: seriesTitle,
        tmdbApiKey,
        force: false,
        onCompleteToast: onShowToast,
      });
      if (res && !res.queued) {
        setEpTranslations(getCachedEpisodeTranslations(tmdbId));
        setDrafts({});
      }
    } catch (err) {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        onShowToast?.(`⚠️ ${err?.message || "Орчуулгын алдаа"}`);
      }
    } finally {
      setAiBusyKey(null);
    }
  };

  void subTick;

  if (seasonEntries.length === 0) {
    return (
      <div
        style={{
          padding: "28px 18px",
          textAlign: "center",
          borderRadius: 10,
          border: "1px dashed var(--border)",
          color: "var(--text3)",
          fontSize: 13,
        }}
      >
        TMDB-ээс бүлэг болон ангиудын мэдээлэл олдсонгүй.
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Season Selector Pills */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {seasonEntries.map((s) => {
          const active = Number(effectiveSeasonNum) === Number(s.seasonNumber);
          const eps = s.episodes || [];
          const subCount = eps.filter((ep) =>
            hasMongolSubtitle(
              getSubKey("tv", tmdbId, s.seasonNumber, ep.episode_number ?? ep.episode),
            ),
          ).length;
          const trCount = eps.filter((ep) => {
            const epNum = ep.episode_number ?? ep.episode;
            const tr = epTranslations[`s${s.seasonNumber}e${epNum}`];
            return isTranslatedCyrillicValue(tr?.name);
          }).length;
          const sLabel =
            richMeta?.seasons?.[String(s.seasonNumber)] ||
            (s.seasonNumber === 0
              ? "Тусгай ангиуд"
              : `${s.seasonNumber}-р бүлэг`);
          return (
            <button
              key={s.seasonNumber}
              type="button"
              onClick={() => setActiveSeason(s.seasonNumber)}
              style={{
                padding: "6px 12px",
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                border: active
                  ? "1px solid var(--red)"
                  : "1px solid var(--border)",
                background: active ? "rgba(229,9,20,0.18)" : "var(--surface2)",
                color: active ? "#fff" : "var(--text2)",
              }}
            >
              {sLabel} • 📝 {trCount}/{eps.length} • 🇲🇳 {subCount}/{eps.length}
            </button>
          );
        })}
      </div>

      {/* Season Name Editor + Batch AI Bar */}
      <div
        style={{
          background: "var(--surface2)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: "12px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text2)" }}>
            Бүлгийн Монгол нэр:
          </span>
          <input
            className="apikey-input"
            style={{
              flex: "1 1 200px",
              marginBottom: 0,
              padding: "6px 10px",
              fontSize: 12.5,
            }}
            placeholder={
              seasonNames?.[String(effectiveSeasonNum)] ||
              (effectiveSeasonNum === 0
                ? "Тусгай ангиуд"
                : `${effectiveSeasonNum}-р бүлэг`)
            }
            value={seasonNameInput}
            onChange={(e) => setSeasonNameInput(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleSaveSeasonName}
            style={{ padding: "6px 12px", fontSize: 12 }}
          >
            💾 Бүлгийн нэр хадгалах
          </button>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={Boolean(aiBusyKey)}
            onClick={() => handleAiTranslateSeason(false)}
            style={{
              padding: "6px 12px",
              fontSize: 12,
              background: "linear-gradient(135deg, #2bb673, #178f56)",
              border: "none",
            }}
          >
            {aiBusyKey === "season"
              ? "⏳ Орчуулж байна…"
              : `🤖 ${effectiveSeasonNum}-р бүлгийн дутуу ангийг орчуулах`}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={Boolean(aiBusyKey)}
            onClick={() => handleAiTranslateSeason(true)}
            style={{ padding: "6px 12px", fontSize: 12 }}
          >
            {aiBusyKey === "season_force"
              ? "⏳ Дахин орчуулж байна…"
              : "🔄 Бүлгийг бүтнээр дахин орчуулах"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={Boolean(aiBusyKey)}
            onClick={handleAiTranslateAllSeasons}
            style={{
              padding: "6px 12px",
              fontSize: 12,
              borderColor: "rgba(99,202,183,0.45)",
              color: "#63cab7",
            }}
          >
            {aiBusyKey === "all"
              ? "⏳ Бүх бүлгийг орчуулж байна…"
              : "🌐 Бүх бүлгийн ангийг орчуулах"}
          </button>
        </div>
      </div>

      {/* Filter & Bulk Save Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="apikey-input"
            style={{ width: 200, marginBottom: 0, padding: "6px 10px", fontSize: 12 }}
            placeholder="🔍 Анги хайх..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {[
            { id: "all", label: `Бүгд (${rawEpisodes.length})` },
            { id: "missing_meta", label: "📝 Нэр/Тайлбар дутуу" },
            { id: "missing_sub", label: "🇲🇳 Хадмалгүй" },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterMode(f.id)}
              style={{
                padding: "5px 10px",
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
                border:
                  filterMode === f.id
                    ? "1px solid #63cab7"
                    : "1px solid var(--border)",
                background:
                  filterMode === f.id
                    ? "rgba(99,202,183,0.16)"
                    : "var(--surface2)",
                color: filterMode === f.id ? "#6ee7b7" : "var(--text2)",
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {dirtyKeys.length > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={savingAll}
            onClick={handleSaveAllDirty}
            style={{
              padding: "6px 14px",
              fontSize: 12,
              fontWeight: 700,
              background: "linear-gradient(135deg, #10b981, #059669)",
              border: "none",
            }}
          >
            {savingAll
              ? "⏳ Хадгалж байна…"
              : `💾 Зассан ${dirtyKeys.length} ангийг хадгалах`}
          </button>
        )}
      </div>

      {/* Episodes List */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {filteredEpisodes.map((ep) => {
          const epNum = Number(ep.episode_number ?? ep.episode);
          const key = `s${effectiveSeasonNum}e${epNum}`;
          const draft = getEffectiveDraft(ep);
          const isDirty = Boolean(drafts[key]);
          const isFocused =
            focusedEpisode != null && Number(focusedEpisode) === epNum;
          const hasSub = hasMongolSubtitle(
            getSubKey("tv", tmdbId, effectiveSeasonNum, epNum),
          );
          const isBusyThis = aiBusyKey === key;
          const isSavingThis = savingKey === key;

          return (
            <div
              key={key}
              ref={isFocused ? focusedRef : null}
              style={{
                background: "var(--surface2)",
                border: isFocused
                  ? "1.5px solid #63cab7"
                  : isDirty
                    ? "1px solid rgba(245, 197, 24, 0.55)"
                    : "1px solid var(--border)",
                borderRadius: 10,
                padding: "11px 13px",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              {/* Episode Header */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  {ep.still_path && (
                    <img
                      src={imgUrl(ep.still_path, "w185")}
                      alt=""
                      style={{
                        width: 68,
                        height: 38,
                        objectFit: "cover",
                        borderRadius: 5,
                        flexShrink: 0,
                      }}
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: "#fff",
                        }}
                      >
                        S{effectiveSeasonNum}E{epNum}
                      </span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          padding: "1px 7px",
                          borderRadius: 999,
                          background: hasSub
                            ? "rgba(72,199,116,0.16)"
                            : "rgba(255,159,67,0.14)",
                          color: hasSub ? "#6ee7b7" : "#ffb36b",
                        }}
                      >
                        {hasSub ? "🇲🇳 Хадмалтай" : "Хадмалгүй"}
                      </span>
                      {epTranslations[key]?.manual && (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            padding: "1px 6px",
                            borderRadius: 999,
                            background: "rgba(96,165,250,0.16)",
                            color: "#93c5fd",
                          }}
                        >
                          ✏️ Гар засвар
                        </span>
                      )}
                      {isDirty && (
                        <span style={{ fontSize: 10.5, color: "#fde047", fontWeight: 700 }}>
                          ● Хадгалаагүй
                        </span>
                      )}
                    </div>
                    {ep.name && (
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--text3)",
                          marginTop: 2,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={ep.name}
                      >
                        Эх нэр: {ep.name}
                      </div>
                    )}
                  </div>
                </div>

                {/* Per-Episode Quick Actions */}
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={Boolean(aiBusyKey)}
                    onClick={() => handleAiTranslateSingleEpisode(ep)}
                    style={{ padding: "4px 9px", fontSize: 11.5 }}
                    title="Зөвхөн энэ ангийн нэр ба тайлбарыг AI-аар орчуулах"
                  >
                    {isBusyThis ? "⏳ AI…" : "🤖 AI Орчуулах"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => onJumpToSubtitle?.(effectiveSeasonNum, epNum)}
                    style={{
                      padding: "4px 9px",
                      fontSize: 11.5,
                      borderColor: hasSub
                        ? "rgba(72,199,116,0.45)"
                        : "rgba(96,165,250,0.45)",
                      color: hasSub ? "#6ee7b7" : "#93c5fd",
                    }}
                    title="Энэ ангийн .SRT хадмалыг засах эсвэл AI-аар орчуулах"
                  >
                    🇲🇳 Хадмал засах
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isSavingThis}
                    onClick={() => handleSaveSingleEpisode(ep)}
                    style={{
                      padding: "4px 10px",
                      fontSize: 11.5,
                      background: isDirty
                        ? "linear-gradient(135deg, #10b981, #059669)"
                        : undefined,
                      border: isDirty ? "none" : undefined,
                    }}
                  >
                    {isSavingThis ? "⏳" : "💾 Хадгалах"}
                  </button>
                </div>
              </div>

              {/* Editable Title & Overview */}
              <input
                className="apikey-input"
                style={{
                  width: "100%",
                  marginBottom: 0,
                  padding: "6px 10px",
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
                placeholder={ep.name || `${epNum}-р анги`}
                value={draft.name}
                onChange={(e) => updateDraft(ep, { name: e.target.value })}
              />
              <textarea
                className="apikey-input"
                rows={2}
                style={{
                  width: "100%",
                  marginBottom: 0,
                  padding: "6px 10px",
                  fontSize: 12,
                  resize: "vertical",
                  fontFamily: "var(--font-body)",
                }}
                placeholder={ep.overview || "Энэ ангийн Монгол тайлбар..."}
                value={draft.overview}
                onChange={(e) => updateDraft(ep, { overview: e.target.value })}
              />
              {ep.overview && (
                <div style={{ fontSize: 11, color: "var(--text3)", lineHeight: 1.35 }}>
                  Эх тайлбар: {ep.overview}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
