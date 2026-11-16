import { storage } from "./storage";
import { imgUrl, tmdbFetch } from "./api";
import { getSupabaseAuthHeaders } from "./supabase";
import {
  getGeminiSubtitleConfig,
  checkServerGeminiStatus,
  callGeminiGenerateContent,
  getCachedMediaMetadata,
  resolveKnownMongolianTitle,
} from "./aiSubtitleTranslator";

const AI_POSTER_CONFIG_KEY = "geminiAiPosterConfig";

export const GEMINI_IMAGE_MODELS = [
  {
    id: "gemini-3.1-flash-image-preview",
    label: "Gemini 3.1 Flash Image (Эх зургийг хадгалж гарчиг солих ⭐)",
  },
  {
    id: "gemini-3-pro-image-preview",
    label: "Gemini 3 Pro Image (Өндөр нарийвчлал & Дизайн 🎨)",
  },
  {
    id: "gemini-2.5-flash-image",
    label: "Gemini 2.5 Flash Image (Нөөц хувилбар)",
  },
];

const MODEL_FALLBACK_ALIASES = {
  "gemini-3.8-flash": [
    "gemini-3.1-flash-image-preview",
    "gemini-3-pro-image-preview",
    "gemini-2.5-flash-image",
  ],
  "gemini-2.0-flash-exp-image-generation": [
    "gemini-3.1-flash-image-preview",
    "gemini-3-pro-image-preview",
    "gemini-2.5-flash-image",
  ],
  "gemini-3.1-flash-image": [
    "gemini-3.1-flash-image-preview",
    "gemini-3-pro-image-preview",
    "gemini-2.5-flash-image",
  ],
  "gemini-3.1-flash-image-preview": [
    "gemini-3-pro-image-preview",
    "gemini-2.5-flash-image",
  ],
  "gemini-3-pro-image": [
    "gemini-3-pro-image-preview",
    "gemini-3.1-flash-image-preview",
  ],
  "gemini-3-pro-image-preview": [
    "gemini-3.1-flash-image-preview",
    "gemini-2.5-flash-image",
  ],
  "gemini-2.5-flash-image": [
    "gemini-2.5-flash-image-preview",
    "gemini-3.1-flash-image-preview",
  ],
};

export const DEFAULT_POSTER_PROMPT =
  "Please change ONLY the movie title text on this exact vertical poster to Mongolian Cyrillic ({title}). Strictly preserve the exact same image, characters, faces, clothing, pose, background, lighting, colors, composition, and original typography/font style, metallic/glow effects, and title placement. Do NOT generate a different character or scene, and do NOT alter any artwork outside the title text.";

export function getAiPosterConfig() {
  const saved = storage.get(AI_POSTER_CONFIG_KEY) || {};
  const rawModel = saved.imageModel || "gemini-3.1-flash-image-preview";
  const normalizedModel =
    rawModel === "gemini-2.0-flash-exp-image-generation" ||
    rawModel === "gemini-3.8-flash" ||
    rawModel === "gemini-3.1-flash-image"
      ? "gemini-3.1-flash-image-preview"
      : rawModel;
  return {
    imageModel: normalizedModel,
    promptTemplate: (saved.promptTemplate || DEFAULT_POSTER_PROMPT).trim(),
    translateTitleIfEmpty: saved.translateTitleIfEmpty !== false,
    autoSave: saved.autoSave !== false,
    preferOriginalSource: saved.preferOriginalSource !== false,
  };
}

export function saveAiPosterConfig(partial) {
  const current = getAiPosterConfig();
  const next = {
    ...current,
    ...partial,
    promptTemplate:
      partial.promptTemplate !== undefined
        ? String(partial.promptTemplate || "").trim() || DEFAULT_POSTER_PROMPT
        : current.promptTemplate,
  };
  storage.set(AI_POSTER_CONFIG_KEY, next);
  return next;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Зураг уншихад алдаа гарлаа"));
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      if (idx === -1) {
        reject(new Error("Буруу зургийн өгөгдөл"));
        return;
      }
      const header = result.slice(0, idx);
      const mimeMatch = header.match(/data:([^;]+);base64/i);
      resolve({
        mimeType: mimeMatch?.[1] || blob.type || "image/jpeg",
        data: result.slice(idx + 1),
      });
    };
    reader.readAsDataURL(blob);
  });
}

async function fetchSingleUrlAsInlineData(resolved, signal) {
  if (/^https?:\/\//i.test(resolved)) {
    try {
      const headers = await getSupabaseAuthHeaders({
        "Content-Type": "application/json",
      });
      const proxyRes = await fetch("/api/ai/fetch-image", {
        method: "POST",
        headers,
        body: JSON.stringify({ url: resolved }),
        signal,
      });
      if (proxyRes.ok) {
        const json = await proxyRes.json();
        if (json?.ok && json.base64) {
          return {
            mimeType: json.mimeType || "image/jpeg",
            data: json.base64,
          };
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  const res = await fetch(resolved, { signal });
  if (!res.ok) {
    throw new Error(`Постер зураг татахад алдаа гарлаа (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  return blobToBase64(blob);
}

/**
 * Resolve a TMDB path, relative /posters/ path, data URL, or external URL into high-res { mimeType, data }.
 */
export async function fetchPosterAsInlineData(posterPath, signal) {
  if (!posterPath) {
    throw new Error("Постер зураг олдсонгүй.");
  }

  const rawStr = String(posterPath).trim();
  if (rawStr.startsWith("data:")) {
    const idx = rawStr.indexOf(",");
    const header = rawStr.slice(0, idx);
    const mimeMatch = header.match(/data:([^;]+);base64/i);
    if (idx === -1 || !mimeMatch) {
      throw new Error("Data URL зургийн формат буруу байна.");
    }
    return {
      mimeType: mimeMatch[1] || "image/webp",
      data: rawStr.slice(idx + 1),
    };
  }

  // Prefer high-resolution "original" TMDB poster first, fallback to "w780"
  const origUrl = imgUrl(posterPath, "original");
  const w780Url = imgUrl(posterPath, "w780");
  if (!origUrl && !w780Url) {
    throw new Error("Постер зураг олдсонгүй.");
  }

  try {
    return await fetchSingleUrlAsInlineData(origUrl || w780Url, signal);
  } catch (err) {
    if (signal?.aborted) throw err;
    if (w780Url && w780Url !== origUrl) {
      return fetchSingleUrlAsInlineData(w780Url, signal);
    }
    throw err;
  }
}

/**
 * Compress an AI-generated image data URL at high resolution (1080px, 0.95 quality)
 * so the poster remains sharp and crisp on both cards and detail pages.
 */
export async function compressPosterDataUrl(
  dataUrl,
  maxWidth = 1080,
  quality = 0.95,
) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("AI зургийг уншиж чадсангүй."));
    img.onload = () => {
      const scale = img.width > maxWidth ? maxWidth / img.width : 1;
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);

      let out = canvas.toDataURL("image/webp", quality);
      if (!out.startsWith("data:image/webp")) {
        out = canvas.toDataURL("image/jpeg", quality);
      }
      resolve(out);
    };
    img.src = dataUrl;
  });
}

/**
 * Translate a movie/series title to accurate Mongolian Cyrillic using known titles,
 * cached metadata, or Gemini with full overview context.
 */
export async function translateTitleToMongolian({
  title,
  overview = "",
  tmdbId = null,
  mediaType = "movie",
  apiKey = "",
  signal,
}) {
  const known = resolveKnownMongolianTitle(title, tmdbId);
  if (known) return known;

  if (tmdbId) {
    const cached = getCachedMediaMetadata(mediaType, tmdbId);
    if (
      cached?.title &&
      /[А-Яа-яӨөҮүЁё]/.test(cached.title) &&
      !(Number(tmdbId) === 135157 && cached.title === "Сүнсний хувирал")
    ) {
      return cached.title.trim();
    }
  }

  const cleanTitle = (title || "").trim();
  if (!cleanTitle) return "";
  if (/[А-Яа-яӨөҮүЁё]/.test(cleanTitle)) {
    if (Number(tmdbId) === 135157 && cleanTitle === "Сүнсний хувирал") {
      return "Сүнсний алхими";
    }
    return cleanTitle;
  }

  const cfg = getGeminiSubtitleConfig();
  const finalKey = (apiKey || cfg.apiKey || "").trim();

  try {
    const contextLine = overview
      ? `\nPlot summary for context: ${overview}`
      : "";
    const res = await callGeminiGenerateContent({
      model: cfg.model || "gemini-3.8-flash",
      apiKey: finalKey,
      signal,
      skipCooldownWait: true,
      body: {
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Translate this ${mediaType === "tv" ? "TV series" : "movie"} title into its official or most natural, accurate Mongolian Cyrillic title suitable for a movie poster (for example: "Alchemy of Souls" -> "Сүнсний алхими", "The Remarried Empress" -> "Дахин гэрлэсэн хатан хаан", "Squid Game" -> "Кальмарын тоглоом", "Queen of Tears" -> "Нулимсны хатан хаан"). Return ONLY the Mongolian Cyrillic title string with no quotes or explanation.\nTitle: ${cleanTitle}${contextLine}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.15,
        },
      },
    });
    if (res.ok) {
      const json = await res.json();
      const out = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const cleaned = out.replace(/^["'«»„“]+|["'«»„“]+$/g, "").trim();
      if (cleaned) return cleaned;
    }
  } catch {}

  return "";
}

export function buildPosterEditPrompt(promptTemplate, targetTitle) {
  const base = (promptTemplate || DEFAULT_POSTER_PROMPT).trim();
  const cleanTarget = (targetTitle || "").trim();

  if (base.includes("{title}")) {
    if (cleanTarget) {
      return base.replace(/\{title\}/g, `"${cleanTarget}"`);
    }
    return base
      .replace(/\(\s*\{title\}\s*\)/g, "(Mongolian Cyrillic)")
      .replace(/\{title\}/g, "Mongolian Cyrillic");
  }

  if (cleanTarget) {
    return `${base}\nTarget Mongolian Cyrillic movie title: "${cleanTarget}". Keep the exact same poster artwork, characters, faces, lighting, and original typography style.`;
  }
  return base;
}

function extractImagePartFromResponse(data) {
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
  let textNote = "";
  for (const cand of candidates) {
    const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
    for (const part of parts) {
      const inline = part?.inlineData || part?.inline_data;
      if (inline?.data) {
        return {
          mimeType: inline.mimeType || inline.mime_type || "image/png",
          data: inline.data,
          textNote,
        };
      }
      if (part?.text) {
        textNote += (textNote ? " " : "") + part.text;
      }
    }
  }
  return { mimeType: null, data: null, textNote };
}

/**
 * Send the exact vertical movie poster to Gemini Image Editing (gemini-3.1-flash-image-preview / gemini-3-pro-image-preview)
 * and return a high-resolution WebP/JPEG data URL with only the title localized into Mongolian.
 */
export async function localizePosterWithGemini({
  posterPath,
  originalTitle = "",
  mongolianTitle = "",
  overview = "",
  mediaType = "movie",
  tmdbId = null,
  tmdbApiKey = "",
  promptOverride = "",
  imageModel = "",
  apiKey = "",
  translateTitleIfEmpty = true,
  signal,
}) {
  const subCfg = getGeminiSubtitleConfig();
  const posterCfg = getAiPosterConfig();
  const finalKey = (apiKey || subCfg.apiKey || "").trim();
  const serverHasKey = !finalKey ? await checkServerGeminiStatus() : true;

  if (!finalKey && !serverHasKey) {
    throw new Error(
      "Gemini API Key тохируулаагүй байна. Түлхүүрээ оруулаад дахин оролдоно уу.",
    );
  }

  let effectivePosterPath = posterPath;
  let effectiveOriginalTitle = originalTitle;
  let effectiveOverview = overview;

  // If posterPath is already an edited data URL (or Supabase storage URL) and we have tmdbId + tmdbApiKey,
  // recover the authentic original main poster_path from TMDB `/${mt}/${tmdbId}` so we always edit the real original poster!
  if (
    tmdbId &&
    tmdbApiKey &&
    (!effectivePosterPath ||
      String(effectivePosterPath).startsWith("data:") ||
      String(effectivePosterPath).includes("supabase.co"))
  ) {
    try {
      const mt = mediaType === "tv" ? "tv" : "movie";
      const details = await tmdbFetch(`/${mt}/${tmdbId}`, tmdbApiKey);
      if (details?.poster_path) {
        effectivePosterPath = details.poster_path;
      }
      if (!effectiveOriginalTitle) {
        effectiveOriginalTitle =
          details?.title || details?.name || effectiveOriginalTitle;
      }
      if (!effectiveOverview && details?.overview) {
        effectiveOverview = details.overview;
      }
    } catch {}
  }

  if (!effectivePosterPath) {
    throw new Error("Босоо постер зураг олдсонгүй.");
  }

  // 1. Resolve accurate Mongolian title
  let resolvedTitle = (mongolianTitle || "").trim();
  if (Number(tmdbId) === 135157 && resolvedTitle === "Сүнсний хувирал") {
    resolvedTitle = "Сүнсний алхими";
  }
  const knownTitle = resolveKnownMongolianTitle(
    effectiveOriginalTitle || resolvedTitle,
    tmdbId,
  );
  if (!resolvedTitle && knownTitle) {
    resolvedTitle = knownTitle;
  }
  if (!resolvedTitle && translateTitleIfEmpty && effectiveOriginalTitle) {
    resolvedTitle = await translateTitleToMongolian({
      title: effectiveOriginalTitle,
      overview: effectiveOverview,
      tmdbId,
      mediaType,
      apiKey: finalKey,
      signal,
    });
  }

  // 2. Fetch high-resolution original vertical poster image as base64 inlineData
  const inlineImage = await fetchPosterAsInlineData(
    effectivePosterPath,
    signal,
  );

  // 3. Build prompt
  const activePrompt = buildPosterEditPrompt(
    promptOverride || posterCfg.promptTemplate,
    resolvedTitle,
  );

  // 4. Build deduplicated image model queue starting directly with real image editing models
  const requestedModel =
    imageModel || posterCfg.imageModel || "gemini-3.1-flash-image-preview";
  const rawQueue =
    requestedModel === "gemini-3.8-flash" ||
    requestedModel === "gemini-2.0-flash-exp-image-generation" ||
    requestedModel === "gemini-3.1-flash-image"
      ? [
          "gemini-3.1-flash-image-preview",
          "gemini-3-pro-image-preview",
          "gemini-2.5-flash-image",
        ]
      : [
          requestedModel,
          ...(MODEL_FALLBACK_ALIASES[requestedModel] || [
            "gemini-3.1-flash-image-preview",
            "gemini-3-pro-image-preview",
          ]),
        ];
  const modelQueue = [...new Set(rawQueue)];

  let lastError = null;

  for (const candidateModel of modelQueue) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const buildBody = (withImageConfig = true) => ({
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: inlineImage.mimeType,
                data: inlineImage.data,
              },
            },
            { text: activePrompt },
          ],
        },
      ],
      generationConfig: withImageConfig
        ? {
            responseModalities: ["TEXT", "IMAGE"],
            imageConfig: {
              aspectRatio: "2:3",
            },
          }
        : {
            responseModalities: ["TEXT", "IMAGE"],
          },
    });

    let res = await callGeminiGenerateContent({
      model: candidateModel,
      apiKey: finalKey,
      signal,
      skipCooldownWait: true,
      body: buildBody(true),
    });

    // If a model rejects imageConfig (400), retry without imageConfig
    if (res.status === 400) {
      const errPreview = await res.clone().text().catch(() => "");
      if (/imageConfig|aspectRatio|image_config/i.test(errPreview)) {
        res = await callGeminiGenerateContent({
          model: candidateModel,
          apiKey: finalKey,
          signal,
          skipCooldownWait: true,
          body: buildBody(false),
        });
      }
    }

    if (res.status === 404 || res.status === 400) {
      const errJson = await res.json().catch(() => ({}));
      lastError = new Error(
        errJson?.error?.message || `Модель ажилласангүй: ${candidateModel}`,
      );
      continue;
    }

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      if (res.status === 402) {
        throw new Error(
          "Google AI Studio дээрх Gemini кредит дууссан байна (402). Өөр API түлхүүр оруулна уу.",
        );
      }
      lastError = new Error(
        errJson?.error?.message || `Gemini Image API алдаа (${res.status})`,
      );
      continue;
    }

    const data = await res.json();
    const extracted = extractImagePartFromResponse(data);
    if (!extracted.data) {
      const blockReason = data?.promptFeedback?.blockReason;
      lastError = new Error(
        extracted.textNote
          ? `AI зураг буцаасангүй: ${extracted.textNote}`
          : blockReason
            ? `AI аюулгүй байдлын шүүлтээр хаагдлаа (${blockReason})`
            : "AI шинэчилсэн зураг буцаасангүй. Дахин оролдоно уу.",
      );
      continue;
    }

    const rawDataUrl = `data:${extracted.mimeType};base64,${extracted.data}`;
    const compressedDataUrl = await compressPosterDataUrl(
      rawDataUrl,
      1080,
      0.95,
    );

    return {
      dataUrl: compressedDataUrl,
      rawDataUrl,
      resolvedTitle,
      modelUsed: candidateModel,
      textNote: extracted.textNote,
      promptUsed: activePrompt,
    };
  }

  throw lastError || new Error("Gemini зургийн модель ажиллуулж чадсангүй.");
}
