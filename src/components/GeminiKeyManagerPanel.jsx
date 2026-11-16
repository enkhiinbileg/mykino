import { useState, useEffect } from "react";
import {
  GEMINI_MODELS,
  SPEED_PROFILES,
  SOURCE_SUB_LANGS,
  getGeminiSubtitleConfig,
  saveGeminiSubtitleConfig,
  addGeminiApiKeys,
  removeGeminiApiKey,
  getGeminiKeyPoolStatus,
  subscribeGeminiKeyPool,
  resetGeminiKeyPoolStates,
  testSingleGeminiApiKey,
  testAllGeminiApiKeys,
  checkServerGeminiStatus,
  getServerGeminiKeyCount,
  hydrateGeminiConfigFromBackups,
} from "../utils/aiSubtitleTranslator";

export default function GeminiKeyManagerPanel({
  compact = false,
  onClose = null,
  onShowToast = null,
}) {
  const [cfg, setCfg] = useState(() => getGeminiSubtitleConfig());
  const [pool, setPool] = useState(() => getGeminiKeyPoolStatus());
  const [newKeyInput, setNewKeyInput] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkText, setBulkText] = useState(() => getGeminiSubtitleConfig().apiKey);
  const [revealedKeys, setRevealedKeys] = useState({});
  const [testingAll, setTestingAll] = useState(false);
  const [statusNote, setStatusNote] = useState(null);
  const [serverHasKey, setServerHasKey] = useState(false);
  const [serverKeyCount, setServerKeyCount] = useState(0);

  useEffect(() => {
    let active = true;
    hydrateGeminiConfigFromBackups().then((restored) => {
      if (!active) return;
      setCfg(restored);
      setBulkText(restored.apiKey);
      setPool(getGeminiKeyPoolStatus(restored.apiKeys));
    });
    checkServerGeminiStatus(true).then((has) => {
      if (!active) return;
      setServerHasKey(has);
      setServerKeyCount(getServerGeminiKeyCount());
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeGeminiKeyPool(setPool);
    const onConfigChanged = () => {
      const latest = getGeminiSubtitleConfig();
      setCfg(latest);
      setBulkText(latest.apiKey);
      setPool(getGeminiKeyPoolStatus(latest.apiKeys));
    };
    window.addEventListener("streambert:gemini-config-changed", onConfigChanged);
    const timer = setInterval(() => {
      setPool(getGeminiKeyPoolStatus());
    }, 2000);
    return () => {
      unsub();
      window.removeEventListener(
        "streambert:gemini-config-changed",
        onConfigChanged,
      );
      clearInterval(timer);
    };
  }, []);

  const notify = (msg, isError = false) => {
    setStatusNote({ text: msg, isError });
    onShowToast?.(msg);
  };

  const updateCfg = (patch) => {
    const next = saveGeminiSubtitleConfig(patch);
    setCfg(next);
    setBulkText(next.apiKey);
  };

  const handleAddKeys = (e) => {
    e?.preventDefault?.();
    const raw = newKeyInput.trim();
    if (!raw) {
      notify("⚠️ Нэмэх API түлхүүрээ оруулна уу.", true);
      return;
    }
    const { addedCount, totalCount, config } = addGeminiApiKeys(raw);
    setCfg(config);
    setBulkText(config.apiKey);
    setNewKeyInput("");
    if (addedCount > 0) {
      notify(
        `✓ ${addedCount} шинэ API түлхүүр нэмэгдэж хадгалагдлаа! (Нийт: ${totalCount} түлхүүр — бүх кино дээр ажиллана)`,
      );
    } else {
      notify(
        `ℹ️ Энэ түлхүүр аль хэдийн жагсаалтад орсон байна. (Нийт: ${totalCount})`,
      );
    }
  };

  const handleSaveBulk = () => {
    const next = saveGeminiSubtitleConfig({ apiKey: bulkText });
    setCfg(next);
    setBulkMode(false);
    notify(
      `✓ Нийт ${next.apiKeys.length} API түлхүүр найдвартай хадгалагдлаа!`,
    );
  };

  const handleRemoveKey = (key) => {
    const next = removeGeminiApiKey(key);
    setCfg(next);
    setBulkText(next.apiKey);
    notify(`Түлхүүр хасагдлаа. Үлдсэн: ${next.apiKeys.length}`);
  };

  const handleTestSingle = async (key, index) => {
    const res = await testSingleGeminiApiKey(key, cfg.model);
    if (res.ok) {
      notify(`✓ Түлхүүр #${index} хэвийн ажиллаж байна (${res.latencyMs}ms)!`);
    } else {
      notify(`⚠️ Түлхүүр #${index} алдаа: ${res.message}`, true);
    }
  };

  const handleTestAll = async () => {
    if (pool.total === 0 || testingAll) return;
    setTestingAll(true);
    setStatusNote({
      text: `⏳ Нийт ${pool.total} түлхүүрийг Google сервертэй холбож шалгаж байна…`,
      isError: false,
    });
    try {
      const summary = await testAllGeminiApiKeys(cfg.model);
      notify(
        `⚡ Шалгалт дууслаа: 🟢 Ажиллаж буй: ${summary.okCount}/${summary.total}` +
          (summary.failCount > 0 ? ` • 🔴 Алдаатай: ${summary.failCount}` : ""),
        summary.okCount === 0,
      );
    } finally {
      setTestingAll(false);
    }
  };

  return (
    <div
      style={{
        background: compact ? "rgba(0,0,0,0.36)" : "var(--surface)",
        border: "1px solid rgba(99, 202, 183, 0.45)",
        borderRadius: compact ? 10 : 14,
        padding: compact ? "12px 14px" : "18px 22px",
        display: "flex",
        flexDirection: "column",
        gap: 12,
        boxShadow: compact ? "none" : "0 12px 32px rgba(0,0,0,0.35)",
      }}
    >
      {/* Top Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div>
          <div
            style={{
              fontSize: compact ? 13 : 15,
              fontWeight: 800,
              color: "#63cab7",
              display: "flex",
              alignItems: "center",
              gap: 7,
            }}
          >
            <span>🔑</span> Google Gemini Олон Түлхүүрийн Сан (Бүх кинонд дундаа ашиглагдана)
          </div>
          <div style={{ fontSize: 11.5, color: "var(--text3)", marginTop: 2 }}>
            Энд нэг удаа оруулсан түлхүүрүүд Browser, IndexedDB болон Серверт давхар хадгалагдаж бүх кино, цуврал дээр автоматаар ээлжлэн ажиллана.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {pool.total > 0 && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={testingAll}
                onClick={handleTestAll}
                style={{
                  padding: "4px 10px",
                  fontSize: 11,
                  borderColor: "rgba(72, 199, 116, 0.5)",
                  color: "#48c774",
                }}
              >
                {testingAll ? "⏳ Шалгаж байна…" : "⚡ Бүх түлхүүр шалгах"}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  resetGeminiKeyPoolStates();
                  notify("✓ Бүх түлхүүрийн төлөв шинэчлэгдлээ!");
                }}
                style={{ padding: "4px 9px", fontSize: 11, color: "#63cab7" }}
              >
                🔄 Төлөв сэргээх
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setBulkMode((v) => !v)}
            style={{ padding: "4px 9px", fontSize: 11 }}
          >
            {bulkMode ? "📋 Жагсаалтаар харах" : "📝 Бөөнөөр засах"}
          </button>
          {onClose && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onClose}
              style={{ padding: "4px 9px", fontSize: 11 }}
            >
              ✕ Хаах
            </button>
          )}
        </div>
      </div>

      {/* Add New Key Row */}
      {!bulkMode ? (
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "stretch",
          }}
        >
          <input
            type="text"
            className="apikey-input"
            style={{
              flex: 1,
              minWidth: 220,
              marginBottom: 0,
              padding: "8px 12px",
              fontSize: 12.5,
              fontFamily: "monospace",
            }}
            placeholder="Шинэ API Key хуулж тавих (AIzaSy... — таслалаар олныг зэрэг нэмж болно)"
            value={newKeyInput}
            onChange={(e) => setNewKeyInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddKeys(e);
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleAddKeys}
            style={{
              background: "linear-gradient(135deg, #2bb673, #178f56)",
              border: "none",
              color: "#fff",
              fontWeight: 700,
              fontSize: 12,
              padding: "8px 16px",
              whiteSpace: "nowrap",
            }}
          >
            ➕ Түлхүүр нэмэх & Хадгалах
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <textarea
            className="apikey-input"
            style={{
              width: "100%",
              marginBottom: 0,
              minHeight: 84,
              padding: "8px 10px",
              fontSize: 12,
              fontFamily: "monospace",
              resize: "vertical",
            }}
            placeholder={"AIzaSy... # 1-р түлхүүр\nAIzaSy... # 2-р түлхүүр"}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setBulkText(cfg.apiKey);
                setBulkMode(false);
              }}
              style={{ padding: "5px 12px", fontSize: 11.5 }}
            >
              Болих
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSaveBulk}
              style={{
                background: "#2bb673",
                border: "none",
                color: "#fff",
                fontWeight: 700,
                padding: "5px 14px",
                fontSize: 11.5,
              }}
            >
              💾 Бүгдийг хадгалах
            </button>
          </div>
        </div>
      )}

      {/* Status Toast / Feedback */}
      {statusNote && (
        <div
          style={{
            fontSize: 11.5,
            padding: "6px 10px",
            borderRadius: 6,
            background: statusNote.isError
              ? "rgba(255, 107, 107, 0.12)"
              : "rgba(72, 199, 116, 0.12)",
            border: statusNote.isError
              ? "1px solid rgba(255, 107, 107, 0.35)"
              : "1px solid rgba(72, 199, 116, 0.35)",
            color: statusNote.isError ? "#ff6b6b" : "#48c774",
          }}
        >
          {statusNote.text}
        </div>
      )}

      {/* Saved Keys List */}
      {!bulkMode && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            maxHeight: 210,
            overflowY: "auto",
          }}
        >
          {pool.items.length === 0 ? (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 8,
                background: "rgba(255,255,255,0.03)",
                border: "1px dashed var(--border)",
                fontSize: 12,
                color: "var(--text3)",
                textAlign: "center",
              }}
            >
              {serverHasKey ? (
                <span style={{ color: "#48c774" }}>
                  ✓ Сервер дээр {serverKeyCount || 1} API түлхүүр бэлэн байна. Нэмэлт үнэгүй түлхүүр дээрх талбараар нэмж болно.
                </span>
              ) : (
                "Одоогоор хадгалсан API түлхүүр алга байна. Дээрх талбарт AIzaSy... түлхүүрээ оруулаад «➕ Түлхүүр нэмэх & Хадгалах» дарна уу."
              )}
            </div>
          ) : (
            pool.items.map((item) => {
              const isRevealed = !!revealedKeys[item.key];
              const badgeColor =
                item.status === "ready"
                  ? "#48c774"
                  : item.status === "cooldown"
                    ? "#ffb86c"
                    : "#ff6b6b";
              const badgeLabel = item.testing
                ? "⏳ Шалгаж байна…"
                : item.status === "ready"
                  ? item.verified
                    ? `✓ Ажиллаж байна (${item.latencyMs || 0}ms)`
                    : "🟢 Бэлэн"
                  : item.status === "cooldown"
                    ? `⏳ Хөргөлтөд (${item.remainingSec}с)`
                    : "🔴 Лимит дууссан / Алдаатай";

              return (
                <div
                  key={item.key}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                    padding: "6px 10px",
                    borderRadius: 7,
                    background: "rgba(0,0,0,0.28)",
                    border: "1px solid var(--border)",
                    fontSize: 11.5,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        fontWeight: 700,
                        color: "#63cab7",
                        background: "rgba(99, 202, 183, 0.12)",
                        padding: "2px 6px",
                        borderRadius: 4,
                        fontSize: 11,
                      }}
                    >
                      #{item.index}
                    </span>
                    <code
                      style={{
                        fontFamily: "monospace",
                        color: "var(--text)",
                        fontSize: 12,
                        wordBreak: "break-all",
                      }}
                    >
                      {isRevealed ? item.key : item.masked}
                    </code>
                    <span
                      style={{
                        color: badgeColor,
                        fontWeight: 600,
                        fontSize: 11,
                      }}
                      title={item.lastError || ""}
                    >
                      {badgeLabel}
                    </span>
                    {item.successCount > 0 && (
                      <span style={{ color: "var(--text3)", fontSize: 10.5 }}>
                        • {item.successCount} хүсэлт
                      </span>
                    )}
                    {item.lastError && item.status !== "ready" && (
                      <span
                        style={{
                          color: "#ff8787",
                          fontSize: 10.5,
                          maxWidth: 260,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={item.lastError}
                      >
                        ({item.lastError})
                      </span>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() =>
                        setRevealedKeys((prev) => ({
                          ...prev,
                          [item.key]: !prev[item.key],
                        }))
                      }
                      style={{ padding: "2px 6px", fontSize: 11 }}
                      title={isRevealed ? "Нуух" : "Бүтнээр нь харах"}
                    >
                      {isRevealed ? "🙈" : "👁"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={item.testing}
                      onClick={() => handleTestSingle(item.key, item.index)}
                      style={{ padding: "2px 8px", fontSize: 10.5 }}
                    >
                      ⚡ Шалгах
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => handleRemoveKey(item.key)}
                      style={{
                        padding: "2px 7px",
                        fontSize: 11,
                        color: "#ff6b6b",
                      }}
                      title="Энэ түлхүүрийг устгах"
                    >
                      🗑
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Model, Source Language & Cooldown Controls */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 8,
          paddingTop: 4,
          borderTop: "1px dashed var(--border)",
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
            AI Орчуулгын Модел:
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
              fontSize: 11.5,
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
            Хурд &amp; Квотын горим:
          </label>
          <select
            value={cfg.speedProfile || "auto"}
            onChange={(e) => updateCfg({ speedProfile: e.target.value })}
            style={{
              width: "100%",
              background: "var(--surface2)",
              color: "var(--text)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "6px 8px",
              fontSize: 11.5,
            }}
          >
            {SPEED_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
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
              fontSize: 11.5,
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

      {/* Smart Toggles */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 5,
          fontSize: 11,
          color: "var(--text2)",
        }}
      >
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={cfg.hybridRouting !== false}
            onChange={(e) => updateCfg({ hybridRouting: e.target.checked })}
            style={{ accentColor: "#48c774" }}
          />
          <span>
            🧠 Ухаалаг Hybrid (Нэр, тайлбарт 3.8 Flash; Хэмнэлттэй үед хадмалд
            Flash-Lite + low thinking)
          </span>
        </label>

        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={cfg.autoModelFallback !== false}
            onChange={(e) =>
              updateCfg({ autoModelFallback: e.target.checked })
            }
            style={{ accentColor: "#48c774" }}
          />
          <span>
            Нөөц үнэгүй модел руу автоматаар шилжих (3.8 → 3.6 → 3.5-lite)
          </span>
        </label>
      </div>

      {/* Footer Summary */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          fontSize: 11,
          color: "var(--text3)",
        }}
      >
        <span>
          🔑 Нийт түлхүүр:{" "}
          <strong style={{ color: "var(--text)" }}>{pool.total}</strong> •{" "}
          <span style={{ color: "#48c774" }}>🟢 Бэлэн: {pool.readyCount}</span>
          {pool.cooldownCount > 0 && (
            <span style={{ color: "#ffb86c", marginLeft: 6 }}>
              ⏳ Хөргөлтөд: {pool.cooldownCount}
            </span>
          )}
          {pool.exhaustedCount > 0 && (
            <span style={{ color: "#ff6b6b", marginLeft: 6 }}>
              🔴 Дууссан: {pool.exhaustedCount}
            </span>
          )}
        </span>
        <span style={{ color: "var(--text3)" }}>
          Багц: {cfg.batchSize} мөр • Зэрэгцээ: {cfg.parallelBatches}x
        </span>
      </div>
    </div>
  );
}
