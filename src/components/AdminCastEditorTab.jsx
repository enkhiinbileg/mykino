import { useState, useEffect, useMemo } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import {
  getCachedEpisodeTranslations,
  fetchEpisodeTranslations,
  getCachedRichMediaMeta,
  saveRichMediaMeta,
  startAiMetadataJob,
  translateCrewJobToMongolian,
  hasAnyGeminiKey,
} from "../utils/aiSubtitleTranslator";

function dedupeById(people = []) {
  const seen = new Set();
  return people.filter((p) => {
    if (!p?.id || seen.has(String(p.id))) return false;
    seen.add(String(p.id));
    return true;
  });
}

function normalizeCastList(rawCast = []) {
  return dedupeById(rawCast)
    .slice(0, 20)
    .map((p) => {
      const charStr = Array.isArray(p.roles)
        ? p.roles
            .map((r) => r?.character)
            .filter(Boolean)
            .slice(0, 2)
            .join(", ")
        : String(p.character || "").trim();
      return {
        id: String(p.id),
        name: String(p.name || "").trim(),
        character: charStr,
        profile_path: p.profile_path || null,
      };
    });
}

function normalizeCrewList(rawCrew = [], rawCreators = []) {
  const relevantJobs = new Set([
    "Director",
    "Screenplay",
    "Writer",
    "Story",
    "Novel",
    "Creator",
  ]);
  const byId = new Map();
  for (const c of rawCreators || []) {
    if (!c?.id || !c?.name) continue;
    byId.set(String(c.id), {
      id: String(c.id),
      name: String(c.name).trim(),
      job: "Creator",
      profile_path: c.profile_path || null,
    });
  }
  for (const p of rawCrew || []) {
    if (!p?.id || !p?.name) continue;
    const pid = String(p.id);
    const jobList = Array.isArray(p.jobs)
      ? p.jobs.map((j) => j?.job).filter(Boolean)
      : p.job
        ? [p.job]
        : [];
    const matched = jobList.find((j) => relevantJobs.has(j));
    if (!matched) continue;
    if (!byId.has(pid)) {
      byId.set(pid, {
        id: pid,
        name: String(p.name).trim(),
        job: matched,
        profile_path: p.profile_path || null,
      });
    }
  }
  return [...byId.values()].slice(0, 14);
}

export default function AdminCastEditorTab({
  tmdbId,
  mediaType = "movie",
  tmdbApiKey = "",
  credits = null,
  creators = [],
  onShowToast,
}) {
  const mt = mediaType === "tv" ? "tv" : "movie";
  const [rawCredits, setRawCredits] = useState(() => ({
    cast: credits?.cast || [],
    crew: credits?.crew || [],
  }));
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [epTranslations, setEpTranslations] = useState(() =>
    getCachedEpisodeTranslations(tmdbId),
  );
  const [castDraft, setCastDraft] = useState({});
  const [crewDraft, setCrewDraft] = useState({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiRunning, setAiRunning] = useState(false);

  useEffect(() => {
    if (credits?.cast?.length || credits?.crew?.length) {
      setRawCredits({ cast: credits.cast || [], crew: credits.crew || [] });
      return;
    }
    if (!tmdbId || !tmdbApiKey) return;
    let cancelled = false;
    setLoadingCredits(true);
    const path =
      mt === "tv" ? `/tv/${tmdbId}/aggregate_credits` : `/movie/${tmdbId}/credits`;
    tmdbFetch(path, tmdbApiKey)
      .then((res) => {
        if (!cancelled && res) {
          setRawCredits({ cast: res.cast || [], crew: res.crew || [] });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingCredits(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tmdbId, mt, tmdbApiKey, credits]);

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
    window.addEventListener("streambert:ep-meta-changed", onUpdated);
    return () => {
      active = false;
      window.removeEventListener("streambert:ep-meta-changed", onUpdated);
    };
  }, [tmdbId]);

  const richMeta = useMemo(
    () => getCachedRichMediaMeta(mt, tmdbId, epTranslations),
    [mt, tmdbId, epTranslations],
  );

  useEffect(() => {
    setCastDraft(richMeta?.cast || {});
    setCrewDraft(richMeta?.crew || {});
    setDirty(false);
  }, [richMeta?.cast, richMeta?.crew]);

  const castList = useMemo(
    () => normalizeCastList(rawCredits.cast),
    [rawCredits.cast],
  );
  const crewList = useMemo(
    () => normalizeCrewList(rawCredits.crew, creators),
    [rawCredits.crew, creators],
  );

  const handleCastChange = (pid, orig, field, value) => {
    setCastDraft((prev) => {
      const cur = prev[pid] || {
        name: orig.name || "",
        character: orig.character || "",
      };
      return {
        ...prev,
        [pid]: { ...cur, [field]: value },
      };
    });
    setDirty(true);
  };

  const handleCrewChange = (pid, orig, field, value) => {
    setCrewDraft((prev) => {
      const cur = prev[pid] || {
        name: orig.name || "",
        job: translateCrewJobToMongolian(orig.job || ""),
      };
      return {
        ...prev,
        [pid]: { ...cur, [field]: value },
      };
    });
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveRichMediaMeta(
        mt,
        tmdbId,
        { cast: castDraft, crew: crewDraft },
        { forceOverwrite: true },
      );
      setDirty(false);
      onShowToast?.("✓ Жүжигчид болон уран бүтээлчдийн орчуулга хадгалагдлаа!");
    } finally {
      setSaving(false);
    }
  };

  const handleAiTranslate = async (force = false) => {
    if (aiRunning) return;
    if (!hasAnyGeminiKey()) {
      onShowToast?.("⚠️ Эхлээд «🔑 AI Түлхүүр» хэсэгт Gemini API түлхүүр оруулна уу.");
      return;
    }
    setAiRunning(true);
    try {
      const updated = await startAiMetadataJob({
        mode: "cast_crew",
        tmdbId,
        mediaType: mt,
        cast: rawCredits.cast,
        crew: rawCredits.crew,
        creators,
        tmdbApiKey,
        force,
        onCompleteToast: onShowToast,
      });
      if (updated && !updated.queued) {
        setCastDraft(updated.cast || {});
        setCrewDraft(updated.crew || {});
        setDirty(false);
      }
    } catch (err) {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        onShowToast?.(`⚠️ Жүжигчид орчуулах алдаа: ${err?.message || "алдаа"}`);
      }
    } finally {
      setAiRunning(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Action Header */}
      <div
        style={{
          background: "var(--surface2)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: "11px 14px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={aiRunning}
            onClick={() => handleAiTranslate(false)}
            style={{
              padding: "6px 12px",
              fontSize: 12,
              background: "linear-gradient(135deg, #2bb673, #178f56)",
              border: "none",
            }}
          >
            {aiRunning ? "⏳ Орчуулж байна…" : "🤖 Дутууг AI-аар орчуулах"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={aiRunning}
            onClick={() => handleAiTranslate(true)}
            style={{ padding: "6px 12px", fontSize: 12 }}
          >
            🔄 Бүгдийг дахин AI орчуулах
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={saving}
          onClick={handleSave}
          style={{
            padding: "6px 14px",
            fontSize: 12,
            background: dirty
              ? "linear-gradient(135deg, #10b981, #059669)"
              : undefined,
            border: dirty ? "none" : undefined,
          }}
        >
          {saving
            ? "⏳ Хадгалж байна…"
            : dirty
              ? "💾 Өөрчлөлтийг хадгалах *"
              : "💾 Хадгалах"}
        </button>
      </div>

      {loadingCredits ? (
        <div style={{ padding: 20, textAlign: "center", color: "var(--text3)", fontSize: 13 }}>
          Жүжигчдийн мэдээллийг ачааллаж байна…
        </div>
      ) : (
        <>
          {/* Crew Section */}
          {crewList.length > 0 && (
            <div>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "var(--text2)",
                  marginBottom: 8,
                }}
              >
                🎬 Найруулагч, Зохиолч & Бүтээгчид ({crewList.length})
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
                  gap: 8,
                }}
              >
                {crewList.map((person) => {
                  const saved = crewDraft[person.id] || {};
                  const defJob = translateCrewJobToMongolian(person.job);
                  return (
                    <div
                      key={person.id}
                      style={{
                        background: "var(--surface2)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        padding: 9,
                        display: "flex",
                        gap: 10,
                        alignItems: "center",
                      }}
                    >
                      {person.profile_path ? (
                        <img
                          src={imgUrl(person.profile_path, "w185")}
                          alt=""
                          style={{
                            width: 42,
                            height: 42,
                            borderRadius: "50%",
                            objectFit: "cover",
                            flexShrink: 0,
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 42,
                            height: 42,
                            borderRadius: "50%",
                            background: "var(--surface3)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 14,
                            fontWeight: 700,
                            flexShrink: 0,
                          }}
                        >
                          {person.name?.[0] || "?"}
                        </div>
                      )}
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ fontSize: 10.5, color: "var(--text3)" }}>
                          {person.name} • {person.job}
                        </div>
                        <input
                          className="apikey-input"
                          style={{ marginBottom: 0, padding: "4px 8px", fontSize: 12 }}
                          placeholder={person.name}
                          value={saved.name ?? ""}
                          onChange={(e) =>
                            handleCrewChange(person.id, person, "name", e.target.value)
                          }
                        />
                        <input
                          className="apikey-input"
                          style={{ marginBottom: 0, padding: "4px 8px", fontSize: 11.5 }}
                          placeholder={defJob}
                          value={saved.job ?? defJob}
                          onChange={(e) =>
                            handleCrewChange(person.id, person, "job", e.target.value)
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Cast Section */}
          <div>
            <div
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                color: "var(--text2)",
                marginBottom: 8,
              }}
            >
              🎭 Гол ба Туслах Жүжигчид ({castList.length})
            </div>
            {castList.length === 0 ? (
              <div
                style={{
                  padding: 18,
                  textAlign: "center",
                  color: "var(--text3)",
                  fontSize: 12.5,
                  border: "1px dashed var(--border)",
                  borderRadius: 8,
                }}
              >
                Жүжигчдийн мэдээлэл олдсонгүй.
              </div>
            ) : (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
                  gap: 8,
                }}
              >
                {castList.map((person) => {
                  const saved = castDraft[person.id] || {};
                  return (
                    <div
                      key={person.id}
                      style={{
                        background: "var(--surface2)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        padding: 9,
                        display: "flex",
                        gap: 10,
                        alignItems: "center",
                      }}
                    >
                      {person.profile_path ? (
                        <img
                          src={imgUrl(person.profile_path, "w185")}
                          alt=""
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: "50%",
                            objectFit: "cover",
                            flexShrink: 0,
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: "50%",
                            background: "var(--surface3)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 14,
                            fontWeight: 700,
                            flexShrink: 0,
                          }}
                        >
                          {person.name?.[0] || "?"}
                        </div>
                      )}
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                        <div
                          style={{
                            fontSize: 10.5,
                            color: "var(--text3)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={`${person.name}${person.character ? ` (${person.character})` : ""}`}
                        >
                          {person.name}
                          {person.character ? ` — ${person.character}` : ""}
                        </div>
                        <input
                          className="apikey-input"
                          style={{ marginBottom: 0, padding: "4px 8px", fontSize: 12 }}
                          placeholder={`Монгол нэр (${person.name})`}
                          value={saved.name ?? ""}
                          onChange={(e) =>
                            handleCastChange(person.id, person, "name", e.target.value)
                          }
                        />
                        <input
                          className="apikey-input"
                          style={{ marginBottom: 0, padding: "4px 8px", fontSize: 11.5 }}
                          placeholder={
                            person.character
                              ? `Дүр (${person.character})`
                              : "Дүрийн нэр..."
                          }
                          value={saved.character ?? ""}
                          onChange={(e) =>
                            handleCastChange(
                              person.id,
                              person,
                              "character",
                              e.target.value,
                            )
                          }
                        />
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
