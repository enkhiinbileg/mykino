import { storage } from "./storage";
import { imgUrl } from "./api";
import {
  getGeminiSubtitleConfig,
  checkServerGeminiStatus,
  callGeminiGenerateContent,
} from "./aiSubtitleTranslator";

const AI_POSTER_CONFIG_KEY = "geminiAiPosterConfig";

export const GEMINI_IMAGE_MODELS = [
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash (Анхдагч — Зураг илгээх ⭐)",
  },
  {
    id: "gemini-3.1-flash-image",
    label: "Gemini 3.1 Flash Image (Зураг засах модель)",
  },
  {
    id: "gemini-3-pro-image",
    label: "Gemini 3 Pro Image (Өндөр нарийвчлал & Дизайн)",
  },
  {
    id: "gemini-2.5-flash-image",
    label: "Gemini 2.5 Flash Image (Нөөц хувилбар)",
  },
];

const MODEL_FALLBACK_ALIASES = {
  "gemini-3.8-flash": ["gemini-3.1-flash-image", "gemini-3.1-flash-image-preview", "gemini-3-pro-image"],
  "gemini-3.1-flash-image": ["gemini-3.1-flash-image-preview", "gemini-3-pro-image-preview"],
  "gemini-3-pro-image": ["gemini-3-pro-image-preview", "gemini-3.1-flash-image"],
  "gemini-2.5-flash-image": ["gemini-2.5-flash-image-preview", "gemini-3.1-flash-image"],
};

export const DEFAULT_POSTER_PROMPT =
  "Please change the title to Mongolian ({title}) and keep all text style, typography, font design, colors, gradients, glow, shadows, layout, background, and characters identical to the original vertical movie poster. Only localize the title text into clean, properly spelled Mongolian Cyrillic without altering any faces, artwork, or composition.";

export function getAiPosterConfig() {
  const saved = storage.get(AI_POSTER_CONFIG_KEY) || {};
  return {
    imageModel: saved.imageModel || "gemini-3.8-flash",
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

/**
 * Resolve a TMDB path, relative /posters/ path, data URL, or external URL into { mimeType, data }.
 */
export async function fetchPosterAsInlineData(posterPath, signal) {
  const resolved = imgUrl(posterPath, "w780");
  if (!resolved) {
    throw new Error("Постер зураг олдсонгүй.");
  }

  if (resolved.startsWith("data:")) {
    const idx = resolved.indexOf(",");
    const header = resolved.slice(0, idx);
    const mimeMatch = header.match(/data:([^;]+);base64/i);
    if (idx === -1 || !mimeMatch) {
      throw new Error("Data URL зургийн формат буруу байна.");
    }
    return {
      mimeType: mimeMatch[1] || "image/webp",
      data: resolved.slice(idx + 1),
    };
  }

  // Try local server image proxy first for external HTTP(S) URLs to avoid browser CORS errors
  if (/^https?:\/\//i.test(resolved)) {
    try {
      const proxyRes = await fetch("/api/ai/fetch-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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

  // Fallback to direct fetch (works for /posters/..., Electron, or CORS-enabled hosts)
  const res = await fetch(resolved, { signal });
  if (!res.ok) {
    throw new Error(`Постер зураг татахад алдаа гарлаа (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  return blobToBase64(blob);
}

/**
 * Compress an AI-generated image data URL for fast catalog rendering & Supabase storage.
 */
export async function compressPosterDataUrl(
  dataUrl,
  maxWidth = 540,
  quality = 0.86,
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
 * Quickly translate a movie/series title to Mongolian Cyrillic so the image model spells it accurately.
 */
export async function translateTitleToMongolian({
  title,
  mediaType = "movie",
  apiKey = "",
  signal,
}) {
  const cleanTitle = (title || "").trim();
  if (!cleanTitle) return "";
  if (/[А-Яа-яӨөҮүЁё]/.test(cleanTitle)) return cleanTitle;

  const cfg = getGeminiSubtitleConfig();
  const finalKey = (apiKey || cfg.apiKey || "").trim();
  const textModel = cfg.model || "gemini-3.8-flash";

  try {
    const res = await callGeminiGenerateContent({
      model: textModel,
      apiKey: finalKey,
      signal,
      body: {
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Translate this ${mediaType === "tv" ? "TV series" : "movie"} title into natural, concise Mongolian Cyrillic suitable for a movie poster title. Return ONLY the Mongolian title string with no quotes or explanation.\nTitle: ${cleanTitle}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
        },
      },
    });
    if (!res.ok) return "";
    const json = await res.json();
    const out = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    return out.replace(/^["'«»„“]+|["'«»„“]+$/g, "").trim();
  } catch {
    return "";
  }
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
    return `${base}\nTarget Mongolian Cyrillic movie title: "${cleanTarget}". Keep all original text styling, fonts, colors, effects, and artwork intact.`;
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

async function analyzePosterWithGemini38({
  inlineImage,
  originalTitle = "",
  mongolianTitle = "",
  mediaType = "movie",
  apiKey = "",
  signal,
}) {
  try {
    const res = await callGeminiGenerateContent({
      model: "gemini-3.8-flash",
      apiKey,
      signal,
      body: {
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
              {
                text: `Inspect this ${mediaType === "tv" ? "TV series" : "movie"} poster carefully.
Known title: "${originalTitle}".
${mongolianTitle ? `Desired Mongolian Cyrillic title: "${mongolianTitle}".` : "Provide the best natural Mongolian Cyrillic title for this poster."}
Return ONLY JSON: {"mongolianTitle":"...","styleDescription":"brief exact description of the title font style, color, texture, glow/shadow, and position on the poster"}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(raw);
    return {
      mongolianTitle: (parsed?.mongolianTitle || "").trim(),
      styleDescription: (parsed?.styleDescription || "").trim(),
    };
  } catch {
    return null;
  }
}

/**
 * Send a vertical movie poster to Gemini (default: gemini-3.8-flash) with the localization prompt
 * and return a compressed WebP/JPEG data URL ready to replace poster_path.
 */
export async function localizePosterWithGemini({
  posterPath,
  originalTitle = "",
  mongolianTitle = "",
  mediaType = "movie",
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

  if (!posterPath) {
    throw new Error("Босоо постер зураг олдсонгүй.");
  }

  // 1. Resolve Mongolian title (either provided or auto-translated via Gemini 3.8)
  let resolvedTitle = (mongolianTitle || "").trim();
  if (!resolvedTitle && translateTitleIfEmpty && originalTitle) {
    resolvedTitle = await translateTitleToMongolian({
      title: originalTitle,
      mediaType,
      apiKey: finalKey,
      signal,
    });
  }

  // 2. Fetch vertical poster image as base64 inlineData
  const inlineImage = await fetchPosterAsInlineData(posterPath, signal);

  // 3. Build prompt
  let activePrompt = buildPosterEditPrompt(
    promptOverride || posterCfg.promptTemplate,
    resolvedTitle,
  );

  // 4. Send to Gemini 3.8 first (or selected model), with automatic style-preserving image-model fallback
  // if a text-only model rejects image output modality.
  const primaryModel = imageModel || posterCfg.imageModel || "gemini-3.8-flash";
  const modelQueue = [
    primaryModel,
    ...(MODEL_FALLBACK_ALIASES[primaryModel] || []),
  ];

  let lastError = null;
  let analyzedWith38 = false;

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
          body: buildBody(false),
        });
      }
    }

    // If gemini-3.8-flash rejects IMAGE responseModality (400), use it to analyze poster style
    // and forward the exact style-preserving prompt to the next image-output model in the queue.
    if (res.status === 400 && !candidateModel.includes("image")) {
      const errJson = await res.json().catch(() => ({}));
      lastError = new Error(
        errJson?.error?.message || `Модель зураг буцаах горим дэмжихгүй: ${candidateModel}`,
      );
      if (!analyzedWith38) {
        analyzedWith38 = true;
        const analysis = await analyzePosterWithGemini38({
          inlineImage,
          originalTitle,
          mongolianTitle: resolvedTitle,
          mediaType,
          apiKey: finalKey,
          signal,
        });
        if (analysis?.mongolianTitle && !resolvedTitle) {
          resolvedTitle = analysis.mongolianTitle;
          activePrompt = buildPosterEditPrompt(
            promptOverride || posterCfg.promptTemplate,
            resolvedTitle,
          );
        }
        if (analysis?.styleDescription) {
          activePrompt = `${activePrompt}\nPreserve exact title styling: ${analysis.styleDescription}`;
        }
      }
      continue;
    }

    if (res.status === 404) {
      const errJson = await res.json().catch(() => ({}));
      lastError = new Error(
        errJson?.error?.message || `Модель олдсонгүй: ${candidateModel}`,
      );
      continue;
    }

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      if (res.status === 402) {
        throw new Error(
          "Google AI Studio дээрх Gemini кредит дууссан байна (402). https://ai.studio/projects хаягаар орж үлдэгдлээ цэнэглэнэ үү.",
        );
      }
      throw new Error(
        errJson?.error?.message || `Gemini Image API алдаа (${res.status})`,
      );
    }

    const data = await res.json();
    const extracted = extractImagePartFromResponse(data);
    if (!extracted.data) {
      // If a non-image model (like gemini-3.8-flash) returned text instead of an image,
      // analyze with Gemini 3.8 and continue to the image-output fallback model.
      if (!candidateModel.includes("image") && modelQueue.length > 1) {
        lastError = new Error(
          extracted.textNote || `${candidateModel} зураг буцаасангүй.`,
        );
        if (!analyzedWith38) {
          analyzedWith38 = true;
          const analysis = await analyzePosterWithGemini38({
            inlineImage,
            originalTitle,
            mongolianTitle: resolvedTitle,
            mediaType,
            apiKey: finalKey,
            signal,
          });
          if (analysis?.mongolianTitle && !resolvedTitle) {
            resolvedTitle = analysis.mongolianTitle;
            activePrompt = buildPosterEditPrompt(
              promptOverride || posterCfg.promptTemplate,
              resolvedTitle,
            );
          }
          if (analysis?.styleDescription) {
            activePrompt = `${activePrompt}\nPreserve exact title styling: ${analysis.styleDescription}`;
          }
        }
        continue;
      }

      const blockReason = data?.promptFeedback?.blockReason;
      throw new Error(
        extracted.textNote
          ? `AI зураг буцаасангүй: ${extracted.textNote}`
          : blockReason
            ? `AI аюулгүй байдлын шүүлтээр хаагдлаа (${blockReason})`
            : "AI шинэчилсэн зураг буцаасангүй. Дахин оролдоно уу.",
      );
    }

    const rawDataUrl = `data:${extracted.mimeType};base64,${extracted.data}`;
    const compressedDataUrl = await compressPosterDataUrl(rawDataUrl, 540, 0.86);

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
