import { useState, useEffect, useRef } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import {
  GEMINI_IMAGE_MODELS,
  DEFAULT_POSTER_PROMPT,
  getAiPosterConfig,
  saveAiPosterConfig,
  localizePosterWithGemini,
} from "../utils/aiPosterLocalizer";
import {
  getGeminiSubtitleConfig,
  saveGeminiSubtitleConfig,
  checkServerGeminiStatus,
} from "../utils/aiSubtitleTranslator";

async function compressImageFileToDataUrl(file, maxWidth, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Зураг уншиж чадсангүй"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Буруу зургийн формат"));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);

        let dataUrl = canvas.toDataURL("image/webp", quality);
        if (!dataUrl.startsWith("data:image/webp")) {
          dataUrl = canvas.toDataURL("image/jpeg", quality);
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function AdminImageEditor({
  tmdbId,
  mediaType,
  tmdbApiKey,
  originalTitle = "",
  mongolianTitle = "",
  posterPath,
  backdropPath,
  originalPosterPath,
  originalBackdropPath,
  onChangePoster,
  onChangeBackdrop,
  onTranslatedTitle,
  onAiPosterApplied,
}) {
  const [tmdbImagesOpen, setTmdbImagesOpen] = useState(false);
  const [loadingImages, setLoadingImages] = useState(false);
  const [tmdbImages, setTmdbImages] = useState({ posters: [], backdrops: [] });
  const [imageTab, setImageTab] = useState("posters");
  const [uploadingField, setUploadingField] = useState(null);

  // AI Poster Localization state
  const [aiConfig, setAiConfig] = useState(() => getAiPosterConfig());
  const [geminiCfg, setGeminiCfg] = useState(() => getGeminiSubtitleConfig());
  const [serverHasKey, setServerHasKey] = useState(false);
  const [aiOptionsOpen, setAiOptionsOpen] = useState(false);
  const [aiTitleInput, setAiTitleInput] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiStatusMsg, setAiStatusMsg] = useState(null);
  const [aiErrorMsg, setAiErrorMsg] = useState(null);
  const aiAbortRef = useRef(null);

  useEffect(() => {
    let active = true;
    checkServerGeminiStatus().then((hasKey) => {
      if (active) setServerHasKey(hasKey);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setAiStatusMsg(null);
    setAiErrorMsg(null);
    setAiTitleInput("");
  }, [tmdbId]);

  const updateAiConfig = (patch) => {
    const next = saveAiPosterConfig(patch);
    setAiConfig(next);
  };

  const handleAiLocalizePoster = async () => {
    if (aiGenerating) {
      aiAbortRef.current?.abort();
      setAiGenerating(false);
      setAiStatusMsg(null);
      return;
    }

    const sourcePoster = aiConfig.preferOriginalSource
      ? originalPosterPath || posterPath
      : posterPath || originalPosterPath;

    if (!sourcePoster) {
      setAiErrorMsg("Постер зураг олдсонгүй.");
      return;
    }

    const latestGemini = getGeminiSubtitleConfig();
    setGeminiCfg(latestGemini);
    if (!latestGemini.apiKey && !serverHasKey) {
      setAiOptionsOpen(true);
      setAiErrorMsg("Gemini API Key оруулаагүй байна. Доор түлхүүрээ оруулна уу.");
      return;
    }

    setAiGenerating(true);
    setAiErrorMsg(null);
    setAiStatusMsg("🤖 Босоо постерийг AI руу илгээж байна…");

    const controller = new AbortController();
    aiAbortRef.current = controller;

    try {
      const targetTitle = (aiTitleInput || mongolianTitle || "").trim();
      const result = await localizePosterWithGemini({
        posterPath: sourcePoster,
        originalTitle,
        mongolianTitle: targetTitle,
        mediaType: mediaType === "tv" ? "tv" : "movie",
        tmdbId,
        tmdbApiKey,
        promptOverride: aiConfig.promptTemplate,
        imageModel: aiConfig.imageModel,
        apiKey: latestGemini.apiKey,
        translateTitleIfEmpty: aiConfig.translateTitleIfEmpty,
        signal: controller.signal,
      });

      onChangePoster(result.dataUrl);
      if (result.resolvedTitle && !mongolianTitle && onTranslatedTitle) {
        onTranslatedTitle(result.resolvedTitle);
      }
      if (aiConfig.autoSave && onAiPosterApplied) {
        onAiPosterApplied(result);
      }

      setAiStatusMsg(
        `✨ Амжилттай солигдлоо${result.resolvedTitle ? ` («${result.resolvedTitle}»)` : ""}!`,
      );
    } catch (err) {
      if (err?.name !== "AbortError") {
        setAiErrorMsg(err?.message || "AI постер үүсгэхэд алдаа гарлаа.");
        setAiStatusMsg(null);
      }
    } finally {
      setAiGenerating(false);
      aiAbortRef.current = null;
    }
  };

  const handleFileUpload = async (e, target) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingField(target);
    try {
      const maxWidth = target === "poster" ? 1080 : 1920;
      const dataUrl = await compressImageFileToDataUrl(file, maxWidth, 0.94);
      if (target === "poster") onChangePoster(dataUrl);
      else onChangeBackdrop(dataUrl);
    } catch (err) {
      alert(err.message || "Зураг хөрвүүлэхэд алдаа гарлаа");
    } finally {
      setUploadingField(null);
    }
  };

  const handleLoadTmdbImages = async () => {
    if (tmdbImagesOpen) {
      setTmdbImagesOpen(false);
      return;
    }
    setTmdbImagesOpen(true);
    if (
      !tmdbId ||
      !tmdbApiKey ||
      tmdbImages.posters.length > 0 ||
      tmdbImages.backdrops.length > 0
    ) {
      return;
    }
    setLoadingImages(true);
    try {
      const kind = mediaType === "tv" ? "tv" : "movie";
      const data = await tmdbFetch(
        `/${kind}/${tmdbId}/images?include_image_language=en,ko,zh,ja,null`,
        tmdbApiKey,
      );
      setTmdbImages({
        posters: (data?.posters || []).slice(0, 18),
        backdrops: (data?.backdrops || []).slice(0, 14),
      });
    } catch {
      setTmdbImages({ posters: [], backdrops: [] });
    } finally {
      setLoadingImages(false);
    }
  };

  const posterPreview = imgUrl(posterPath, "w342");
  const backdropPreview = imgUrl(backdropPath, "w780");

  return (
    <div
      style={{
        marginBottom: 18,
        background: "var(--surface2)",
        border: "1px solid var(--border)",
        borderRadius: 10,
        padding: "13px 15px",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
          marginBottom: 12,
        }}
      >
        <div
          style={{
            fontSize: 13,
            fontWeight: 700,
            color: "var(--text)",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <span>🖼️</span> Киноны зураг солих (Постер & Арын баннер)
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={handleLoadTmdbImages}
          style={{ padding: "4px 10px", fontSize: 11.5, color: "#63cab7" }}
        >
          {tmdbImagesOpen
            ? "▲ TMDB зургууд хаах"
            : "🎨 TMDB сангаас өөр зураг сонгох"}
        </button>
      </div>

      {/* Poster & Backdrop Grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 12,
        }}
      >
        {/* Poster editor */}
        <div
          style={{
            background: "rgba(0,0,0,0.22)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: 10,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              color: "var(--text2)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>Постер (Босоо)</span>
            {originalPosterPath && posterPath !== originalPosterPath && (
              <button
                type="button"
                onClick={() => onChangePoster(originalPosterPath)}
                style={{
                  background: "none",
                  border: "none",
                  color: "#ffb86c",
                  fontSize: 11,
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                ↺ Анхны зураг
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {posterPreview ? (
              <img
                src={posterPreview}
                alt="Poster"
                style={{
                  width: 50,
                  height: 74,
                  objectFit: "cover",
                  borderRadius: 6,
                  flexShrink: 0,
                  border: "1px solid var(--border)",
                }}
              />
            ) : (
              <div
                style={{
                  width: 50,
                  height: 74,
                  borderRadius: 6,
                  background: "var(--surface3)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 18,
                  flexShrink: 0,
                }}
              >
                🎬
              </div>
            )}

            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              <label
                className="btn btn-secondary"
                style={{
                  padding: "5px 8px",
                  fontSize: 11,
                  justifyContent: "center",
                  cursor: "pointer",
                  textAlign: "center",
                }}
              >
                {uploadingField === "poster" ? "Уншиж байна…" : "📁 Зураг оруулах"}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => handleFileUpload(e, "poster")}
                />
              </label>
              <input
                className="apikey-input"
                style={{
                  width: "100%",
                  marginBottom: 0,
                  padding: "5px 8px",
                  fontSize: 11,
                }}
                placeholder="Эсвэл зургийн линк https://..."
                value={
                  posterPath && !posterPath.startsWith("data:")
                    ? posterPath
                    : ""
                }
                onChange={(e) => onChangePoster(e.target.value)}
              />
            </div>
          </div>

          {/* 1-Click AI Poster Title Localization */}
          <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleAiLocalizePoster}
              disabled={!posterPath && !originalPosterPath}
              style={{
                flex: 1,
                padding: "6px 10px",
                fontSize: 11.5,
                fontWeight: 700,
                justifyContent: "center",
                background: aiGenerating
                  ? "#d97706"
                  : "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
                border: "none",
                color: "#fff",
              }}
              title="Босоо постерийн гарчгийг текст стайлыг нь хадгалж Монгол болгох"
            >
              {aiGenerating
                ? "⏳ AI зурж байна… (Зогсоох)"
                : "✨ AI-аар Постер Монгол болгох"}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setAiOptionsOpen((v) => !v)}
              style={{
                padding: "6px 9px",
                fontSize: 11.5,
                border: "1px solid var(--border)",
                color: aiOptionsOpen ? "#a78bfa" : "var(--text2)",
              }}
              title="AI Prompt болон модель тохиргоо"
            >
              ⚙️
            </button>
          </div>

          {aiStatusMsg && (
            <div
              style={{
                fontSize: 11,
                color: "#48c774",
                background: "rgba(72, 199, 116, 0.1)",
                border: "1px solid rgba(72, 199, 116, 0.3)",
                borderRadius: 6,
                padding: "5px 8px",
              }}
            >
              {aiStatusMsg}
            </div>
          )}

          {aiErrorMsg && (
            <div
              style={{
                fontSize: 11,
                color: "#ff6b6b",
                background: "rgba(255, 77, 79, 0.1)",
                border: "1px solid rgba(255, 77, 79, 0.3)",
                borderRadius: 6,
                padding: "5px 8px",
              }}
            >
              ⚠️ {aiErrorMsg}
            </div>
          )}
        </div>

        {/* Backdrop editor */}
        <div
          style={{
            background: "rgba(0,0,0,0.22)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: 10,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              color: "var(--text2)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>Арын баннер (Хэвтээ)</span>
            {originalBackdropPath && backdropPath !== originalBackdropPath && (
              <button
                type="button"
                onClick={() => onChangeBackdrop(originalBackdropPath)}
                style={{
                  background: "none",
                  border: "none",
                  color: "#ffb86c",
                  fontSize: 11,
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                ↺ Анхны зураг
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {backdropPreview ? (
              <img
                src={backdropPreview}
                alt="Backdrop"
                style={{
                  width: 82,
                  height: 52,
                  objectFit: "cover",
                  borderRadius: 6,
                  flexShrink: 0,
                  border: "1px solid var(--border)",
                }}
              />
            ) : (
              <div
                style={{
                  width: 82,
                  height: 52,
                  borderRadius: 6,
                  background: "var(--surface3)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 18,
                  flexShrink: 0,
                }}
              >
                🖼️
              </div>
            )}

            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              <label
                className="btn btn-secondary"
                style={{
                  padding: "5px 8px",
                  fontSize: 11,
                  justifyContent: "center",
                  cursor: "pointer",
                  textAlign: "center",
                }}
              >
                {uploadingField === "backdrop" ? "Уншиж байна…" : "📁 Баннер оруулах"}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => handleFileUpload(e, "backdrop")}
                />
              </label>
              <input
                className="apikey-input"
                style={{
                  width: "100%",
                  marginBottom: 0,
                  padding: "5px 8px",
                  fontSize: 11,
                }}
                placeholder="Эсвэл баннер линк https://..."
                value={
                  backdropPath && !backdropPath.startsWith("data:")
                    ? backdropPath
                    : ""
                }
                onChange={(e) => onChangeBackdrop(e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* AI Poster Settings & Prompt Drawer */}
      {aiOptionsOpen && (
        <div
          style={{
            marginTop: 12,
            padding: "11px 12px",
            background: "rgba(99, 102, 241, 0.08)",
            border: "1px solid rgba(139, 92, 246, 0.35)",
            borderRadius: 8,
            display: "flex",
            flexDirection: "column",
            gap: 9,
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
            <div style={{ fontSize: 12, fontWeight: 700, color: "#c4b5fd" }}>
              ✨ AI Постер тохиргоо & Prompt
            </div>
            <button
              type="button"
              onClick={() => updateAiConfig({ promptTemplate: DEFAULT_POSTER_PROMPT })}
              style={{
                background: "none",
                border: "none",
                color: "#a78bfa",
                fontSize: 11,
                cursor: "pointer",
                padding: 0,
              }}
            >
              ↺ Анхны Prompt
            </button>
          </div>

          {!serverHasKey && (
            <div>
              <div style={{ fontSize: 11, color: "var(--text2)", marginBottom: 4 }}>
                Gemini API Түлхүүрүүд (Мөр бүрт 1 эсвэл таслалаар зааглаж оруулна)
              </div>
              <textarea
                className="apikey-input"
                style={{
                  width: "100%",
                  marginBottom: 0,
                  minHeight: 50,
                  padding: "6px 9px",
                  fontSize: 11.5,
                  fontFamily: "monospace",
                  resize: "vertical",
                }}
                placeholder={"AIzaSy... # Key 1\nAIzaSy... # Key 2"}
                value={geminiCfg.apiKey}
                onChange={(e) => {
                  const next = saveGeminiSubtitleConfig({ apiKey: e.target.value });
                  setGeminiCfg(next);
                }}
              />
            </div>
          )}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 8,
            }}
          >
            <div>
              <div style={{ fontSize: 11, color: "var(--text2)", marginBottom: 4 }}>
                AI Зургийн Модель
              </div>
              <select
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0, padding: "6px 8px", fontSize: 11.5 }}
                value={aiConfig.imageModel}
                onChange={(e) => updateAiConfig({ imageModel: e.target.value })}
              >
                {GEMINI_IMAGE_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 11, color: "var(--text2)", marginBottom: 4 }}>
                Постер дээр бичих Монгол гарчиг
              </div>
              <input
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0, padding: "6px 9px", fontSize: 11.5 }}
                placeholder={
                  mongolianTitle ||
                  "Хоосон орхивол AI нэрийг автоматаар орчуулна"
                }
                value={aiTitleInput}
                onChange={(e) => setAiTitleInput(e.target.value)}
              />
            </div>
          </div>

          <div>
            <div style={{ fontSize: 11, color: "var(--text2)", marginBottom: 4 }}>
              AI Prompt (&#123;title&#125; хэсэгт Монгол нэр автоматаар орно)
            </div>
            <textarea
              className="apikey-input"
              style={{
                width: "100%",
                marginBottom: 0,
                minHeight: 62,
                padding: "6px 9px",
                fontSize: 11.5,
                resize: "vertical",
                fontFamily: "var(--font-body)",
              }}
              value={aiConfig.promptTemplate}
              onChange={(e) => updateAiConfig({ promptTemplate: e.target.value })}
            />
          </div>

          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 11.5, color: "var(--text2)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={aiConfig.preferOriginalSource}
                onChange={(e) =>
                  updateAiConfig({ preferOriginalSource: e.target.checked })
                }
              />
              Анхны TMDB зургаас эхлүүлэх
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={aiConfig.autoSave}
                onChange={(e) => updateAiConfig({ autoSave: e.target.checked })}
              />
              Бэлэн болмогц автоматаар хадгалах
            </label>
          </div>
        </div>
      )}

      {/* TMDB Alternative Images Picker */}
      {tmdbImagesOpen && (
        <div
          style={{
            marginTop: 12,
            paddingTop: 10,
            borderTop: "1px dashed var(--border)",
          }}
        >
          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            <button
              type="button"
              onClick={() => setImageTab("posters")}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
                border:
                  imageTab === "posters"
                    ? "1px solid var(--red)"
                    : "1px solid var(--border)",
                background:
                  imageTab === "posters"
                    ? "rgba(229, 9, 20, 0.18)"
                    : "var(--surface)",
                color: imageTab === "posters" ? "#fff" : "var(--text2)",
              }}
            >
              Постерууд ({tmdbImages.posters.length})
            </button>
            <button
              type="button"
              onClick={() => setImageTab("backdrops")}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
                border:
                  imageTab === "backdrops"
                    ? "1px solid var(--red)"
                    : "1px solid var(--border)",
                background:
                  imageTab === "backdrops"
                    ? "rgba(229, 9, 20, 0.18)"
                    : "var(--surface)",
                color: imageTab === "backdrops" ? "#fff" : "var(--text2)",
              }}
            >
              Арын баннерууд ({tmdbImages.backdrops.length})
            </button>
          </div>

          {loadingImages ? (
            <div style={{ fontSize: 12, color: "var(--text3)", padding: 8 }}>
              TMDB-ээс зургууд татаж байна…
            </div>
          ) : imageTab === "posters" ? (
            <div
              style={{
                display: "flex",
                gap: 8,
                overflowX: "auto",
                paddingBottom: 6,
              }}
            >
              {tmdbImages.posters.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text3)" }}>
                  Өөр постер олдсонгүй.
                </div>
              ) : (
                tmdbImages.posters.map((img) => {
                  const selected = posterPath === img.file_path;
                  return (
                    <img
                      key={img.file_path}
                      src={imgUrl(img.file_path, "w185")}
                      alt=""
                      onClick={() => onChangePoster(img.file_path)}
                      style={{
                        width: 64,
                        height: 96,
                        objectFit: "cover",
                        borderRadius: 6,
                        cursor: "pointer",
                        flexShrink: 0,
                        border: selected
                          ? "2px solid #48c774"
                          : "1px solid var(--border)",
                        opacity: selected ? 1 : 0.85,
                      }}
                    />
                  );
                })
              )}
            </div>
          ) : (
            <div
              style={{
                display: "flex",
                gap: 8,
                overflowX: "auto",
                paddingBottom: 6,
              }}
            >
              {tmdbImages.backdrops.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text3)" }}>
                  Өөр арын зураг олдсонгүй.
                </div>
              ) : (
                tmdbImages.backdrops.map((img) => {
                  const selected = backdropPath === img.file_path;
                  return (
                    <img
                      key={img.file_path}
                      src={imgUrl(img.file_path, "w300")}
                      alt=""
                      onClick={() => onChangeBackdrop(img.file_path)}
                      style={{
                        width: 136,
                        height: 76,
                        objectFit: "cover",
                        borderRadius: 6,
                        cursor: "pointer",
                        flexShrink: 0,
                        border: selected
                          ? "2px solid #48c774"
                          : "1px solid var(--border)",
                        opacity: selected ? 1 : 0.85,
                      }}
                    />
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
