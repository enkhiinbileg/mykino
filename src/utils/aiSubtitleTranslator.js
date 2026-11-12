import { storage, STORAGE_KEYS, secureStorage, getApiKey } from "./storage";
import { tmdbFetch, fetchImdbId } from "./api";
import {
  getSubKey,
  hasMongolSubtitle,
  uploadMongolSrtText,
} from "./mongolSubtitles";
import { addOrUpdateAdminItem, getAdminItem } from "./adminCatalog";

const GEMINI_CONFIG_KEY = "geminiAiSubtitleConfig";

export const GEMINI_MODELS = [
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash (Tier 1 — Хурдан & Сайн орчуулга ⭐)",
  },
  {
    id: "gemini-4-argon",
    label: "Gemini 4 Argon (Tier 1 — Хамгийн өндөр чанартай уран сайхны орчуулга)",
  },
  {
    id: "gemini-4-carbon",
    label: "Gemini 4 Carbon (Tier 1 — Хурд & Чанарын тэнцвэр)",
  },
  {
    id: "gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro Preview (Tier 1 — Гүнзгий утга зүйн орчуулга)",
  },
  {
    id: "gemini-3.7-flash",
    label: "Gemini 3.7 Flash (Tier 1 — Өндөр хурдтай)",
  },
];

const DEPRECATED_GEMINI_MODELS = new Set([
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
]);

export const SOURCE_SUB_LANGS = [
  { code: "en", label: "Англи (English) — Хамгийн элбэг" },
  { code: "ko", label: "Солонгос (Korean)" },
  { code: "zh", label: "Хятад (Chinese)" },
  { code: "ja", label: "Япон (Japanese)" },
  { code: "ru", label: "Орос (Russian)" },
];

export function getGeminiSubtitleConfig() {
  const saved = storage.get(GEMINI_CONFIG_KEY) || {};
  const envKey =
    (typeof import.meta !== "undefined" &&
      import.meta.env?.VITE_GEMINI_API_KEY) ||
    "";
  const rawModel = saved.model || "gemini-3.8-flash";
  const safeModel = DEPRECATED_GEMINI_MODELS.has(rawModel)
    ? "gemini-3.8-flash"
    : rawModel;
  return {
    apiKey: (saved.apiKey || envKey || "").trim(),
    model: safeModel,
    sourceLang: saved.sourceLang || "en",
    batchSize: Number(saved.batchSize) || 120,
    parallelBatches: Number(saved.parallelBatches) || 3,
  };
}

export function saveGeminiSubtitleConfig(partial) {
  const current = getGeminiSubtitleConfig();
  const next = {
    ...current,
    ...partial,
    apiKey: (partial.apiKey ?? current.apiKey ?? "").trim(),
  };
  storage.set(GEMINI_CONFIG_KEY, next);
  return next;
}

let _serverHasKeyCache = null;
export async function checkServerGeminiStatus(force = false) {
  if (!force && _serverHasKeyCache !== null) return _serverHasKeyCache;
  try {
    const res = await fetch("/api/ai/status");
    if (res.ok) {
      const data = await res.json();
      _serverHasKeyCache = !!data?.hasKey;
      return _serverHasKeyCache;
    }
  } catch {}
  _serverHasKeyCache = false;
  return false;
}

export async function callGeminiGenerateContent({ model, apiKey, body, signal }) {
  // Prefer direct Google endpoint if user entered an API key in client;
  // otherwise route through local server /api/ai/gemini which reads .env.local/.env.
  if (apiKey) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  }

  return fetch("/api/ai/gemini", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, body }),
    signal,
  });
}

/**
 * Parse raw .SRT into structured blocks preserving exact timestamps.
 */
export function parseSrtBlocks(srtText) {
  if (!srtText) return [];
  const normalized = srtText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  // If input is WEBVTT, strip WEBVTT header
  const cleaned = normalized.replace(/^WEBVTT[^\n]*\n+/i, "");
  const rawBlocks = cleaned.split(/\n\s*\n/);
  const blocks = [];

  for (const raw of rawBlocks) {
    const lines = raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;

    const timeLine = lines[timeIdx].replace(
      /(\d{2}:\d{2}:\d{2})\.(\d{3})/g,
      "$1,$2",
    );
    const textLines = lines
      .slice(timeIdx + 1)
      .map((l) =>
        l
          .replace(/\{\\[^}]+\}/g, "")
          .replace(/<[^>]+>/g, "")
          .trim(),
      )
      .filter(Boolean);

    if (textLines.length > 0) {
      blocks.push({
        id: blocks.length + 1,
        timeLine,
        text: textLines.join("\n"),
      });
    }
  }

  return blocks;
}

/**
 * Rebuild a valid .SRT string from translated blocks.
 */
export function buildSrtFromBlocks(blocks) {
  return (
    blocks
      .map((b, idx) => `${idx + 1}\n${b.timeLine}\n${(b.text || "").trim()}`)
      .join("\n\n") + "\n"
  );
}

/**
 * Fetch source .SRT (English or chosen language) for a movie or TV episode.
 * Tries:
 *  1) Local Vite server proxy (/api/subtitles/fetch-source)
 *  2) Electron IPC (if running inside Electron)
 *  3) Direct Wyzie public API from browser
 */
export async function fetchSourceSubtitle({
  tmdbId,
  imdbId = "",
  mediaType,
  season = null,
  episode = null,
  language = "en",
}) {
  let wyzieApiKey = "";
  let subdlApiKey = "";
  const tmdbApiKey = getApiKey();
  let resolvedImdb = imdbId;
  if (!resolvedImdb && tmdbId && tmdbApiKey) {
    try {
      resolvedImdb = await fetchImdbId(mediaType, tmdbId, tmdbApiKey);
    } catch {}
  }
  try {
    wyzieApiKey = (await secureStorage.get(STORAGE_KEYS.WYZIE_API_KEY)) || "";
    subdlApiKey = (await secureStorage.get(STORAGE_KEYS.SUBDL_API_KEY)) || "";
  } catch {}

  // 1. Try Vite server endpoint (avoids CORS in dev/web)
  try {
    const res = await fetch("/api/subtitles/fetch-source", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tmdbId,
        imdbId: resolvedImdb,
        tmdbApiKey,
        mediaType,
        season,
        episode,
        language,
        wyzieApiKey,
        subdlApiKey,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.srtContent && data.srtContent.includes("-->")) {
        return data;
      }
      // If requested language wasn't found and wasn't English, fallback to English
      if (language !== "en") {
        const resEn = await fetch("/api/subtitles/fetch-source", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tmdbId,
            imdbId: resolvedImdb,
            tmdbApiKey,
            mediaType,
            season,
            episode,
            language: "en",
            wyzieApiKey,
            subdlApiKey,
          }),
        });
        if (resEn.ok) {
          const dataEn = await resEn.json();
          if (
            dataEn?.ok &&
            dataEn.srtContent &&
            dataEn.srtContent.includes("-->")
          ) {
            return dataEn;
          }
        }
      }
    }
  } catch {}

  // 2. Try direct OpenSubtitles v3 (Free, no key required)
  if (resolvedImdb) {
    try {
      const stremioUrl =
        mediaType === "tv"
          ? `https://opensubtitles-v3.strem.io/subtitles/series/${encodeURIComponent(resolvedImdb)}:${Number(season)}:${Number(episode)}.json`
          : `https://opensubtitles-v3.strem.io/subtitles/movie/${encodeURIComponent(resolvedImdb)}.json`;
      const osRes = await fetch(stremioUrl);
      if (osRes.ok) {
        const osData = await osRes.json();
        const subs = Array.isArray(osData?.subtitles) ? osData.subtitles : [];
        const langMap = {
          en: ["eng", "en"],
          ko: ["kor", "ko"],
          zh: ["zho", "chi", "zht", "zh"],
          ja: ["jpn", "ja"],
          ru: ["rus", "ru"],
        };
        const wanted = langMap[language] || [language, "eng"];
        const matched = subs.filter((s) =>
          wanted.includes(String(s.lang || "").toLowerCase()),
        );
        const candidates =
          matched.length > 0
            ? matched
            : subs.filter((s) =>
                ["eng", "en"].includes(String(s.lang || "").toLowerCase()),
              );
        for (const cand of candidates.slice(0, 3)) {
          if (!cand?.url) continue;
          const dlRes = await fetch(cand.url);
          if (!dlRes.ok) continue;
          const txt = await dlRes.text();
          if (txt && txt.includes("-->")) {
            return {
              ok: true,
              srtContent: txt,
              fileName: cand.subtitleFileName || `${resolvedImdb}.${language}.srt`,
              source: "OpenSubtitles",
              language: cand.lang || language,
            };
          }
        }
      }
    } catch {}
  }

  // 3. Try direct Wyzie API from browser / Electron if key exists
  const langsToTry = language === "en" ? ["en"] : [language, "en"];
  for (const lang of langsToTry) {
    try {
      const params = new URLSearchParams({
        id: String(tmdbId),
        format: "srt",
        language: lang,
      });
      if (mediaType === "tv" && season != null)
        params.set("season", String(season));
      if (mediaType === "tv" && episode != null)
        params.set("episode", String(episode));
      if (wyzieApiKey) params.set("key", wyzieApiKey);

      const baseUrl = wyzieApiKey
        ? "https://sub.wyzie.io/search"
        : "https://subs.wyzie.ru/search";

      const searchRes = await fetch(`${baseUrl}?${params}`);
      if (!searchRes.ok) continue;
      const list = await searchRes.json();
      if (!Array.isArray(list) || list.length === 0) continue;

      const sorted = [...list]
        .filter((r) => r && r.url)
        .sort(
          (a, b) =>
            Number(!!a.isHearingImpaired) - Number(!!b.isHearingImpaired),
        );

      for (const candidate of sorted.slice(0, 3)) {
        const rawUrl = candidate.url || "";
        const fullUrl = rawUrl.startsWith("http")
          ? rawUrl
          : `https://subs.wyzie.ru${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
        const subRes = await fetch(fullUrl);
        if (!subRes.ok) continue;
        const txt = await subRes.text();
        if (txt && txt.includes("-->")) {
          return {
            ok: true,
            srtContent: txt,
            fileName: candidate.display_name || `${tmdbId}.${lang}.srt`,
            source: "Wyzie",
            language: lang,
          };
        }
      }
    } catch {}
  }

  return {
    ok: false,
    error: "Энэ ангийн эх хадмал (Wyzie / SubDL дээр) олдсонгүй.",
  };
}

/**
 * Translate a single batch of subtitle cues using Gemini Tier 1 API with JSON Schema.
 */
async function translateBatchWithGemini({
  cuesBatch,
  contextBefore = [],
  contextAfter = [],
  apiKey,
  model = "gemini-3.8-flash",
  mediaTitle = "",
  mediaOverview = "",
  signal,
}) {

  const systemInstruction = [
    "Чи бол Монголын мэргэжлийн кино орчуулгын студийн ахлах редактор, дуу оруулагч-орчуулагч.",
    `Кино / Цувралын нэр: "${mediaTitle || "Тодорхойгүй"}"`,
    mediaOverview ? `Товч агуулга (Контекст): "${mediaOverview}"` : "",
    "",
    "ЗОРИЛГО: Өгөгдсөн хадмал мөр бүрийг (`t`) махчилж үгчлэн орчуулахгүйгээр, Монгол хүний өдөр тутмын амьд ярианы хэллэг, киноны дүрийн сэтгэл хөдлөлд яг тааруулан Кирилл монгол бичгээр уран сайхны өндөр түвшинд орчуул.",
    "",
    "ХАТУУ МӨРДӨХ ДҮРЭМ:",
    "1. ИНДЕКС ХАДГАЛАХ: Оролтын `i` дугаар бүрийг яг ижил тоогоор буцаа. Нэг ч мөр алгасаж, нэмж, эсвэл хоёр мөрийг нэгтгэж БОЛОХГҮЙ.",
    "2. МАХЧИЛСАН ОРЧУУЛГААС ЗАЙЛСХИЙХ (Жишээ):",
    '   - Буруу: "Чи намайг тоглож байна уу?" -> Зөв: "Тоглоод байгаа юм уу?" эсвэл "Арай ч дээ?"',
    '   - Буруу: "Би чиний нурууг авсан" (I got your back) -> Зөв: "Би ар талыг чинь даана" / "Санаа зоволтгүй, би байж байна"',
    '   - Буруу: "Энэ юу ч биш" -> Зөв: "Зүгээр дээ, сүртэй юм биш"',
    '   - Буруу: "Чи ямар новш хийгээд байна аа?" -> Зөв: "Чи чинь юугаа хийгээд байгаа юм бэ?"',
    '   - Буруу: "Надад завсарлага өгөөч" (Give me a break) -> Зөв: "Больж үз дээ" / "Ядаргаатай юм бэ"',
    "3. ХҮНДЭТГЭЛИЙН ХЭЛЛЭГ (Та / Чи): Дүрүүдийн нас, албан тушаал, харилцаанаас хамаарч «Та» болон «Чи»-г тууштай зөв хэрэглэ (даргадаа, ахмад хүнд, танихгүй хүнд «Та», найз нөхөд, дотно хүнд «Чи»).",
    "4. НЭР БА ХУГАЦАА: Хүний нэр, хотын нэрийг орчуулахгүйгээр монгол дуудлагаар кирилл галигаар бич. Хадмал нь дэлгэц дээр хурдан уншигдахуйц товч, оновчтой байх ёстой.",
    '5. ГАРАЛТ: Зөвхөн JSON форматаар `[{"i": number, "t": "монгол орчуулга"}]` буцаа.',
  ]
    .filter(Boolean)
    .join("\n");

  const payloadItems = cuesBatch.map((c) => ({ i: c.id, t: c.text }));
  const beforeStr =
    contextBefore.length > 0
      ? `Өмнөх ярианы контекст (ЗӨВХӨН утга ойлгоход ашиглана, үүнийг гаралт руу оруулахгүй):\n${JSON.stringify(contextBefore.map((c) => ({ i: c.id, t: c.text })))}\n\n`
      : "";
  const afterStr =
    contextAfter.length > 0
      ? `\n\nДараагийн ярианы контекст (ЗӨВХӨН утга ойлгоход ашиглана, үүнийг гаралт руу оруулахгүй):\n${JSON.stringify(contextAfter.map((c) => ({ i: c.id, t: c.text })))}`
      : "";

  const userPrompt = `${beforeStr}ОДОО ОРЧУУЛАХ ХЭСЭГ (Нийт ${payloadItems.length} мөр — бүгдийг нь ижил "i" дугаартайгаар Монгол хэл рүү орчуулж JSON массив буцаа):\n${JSON.stringify(payloadItems)}${afterStr}`;

  const body = {
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: "user",
        parts: [{ text: userPrompt }],
      },
    ],
    generationConfig: {
      temperature: 0.25,
      responseMimeType: "application/json",
      responseSchema: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            i: { type: "INTEGER" },
            t: { type: "STRING" },
          },
          required: ["i", "t"],
        },
      },
    },
  };

  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    try {
      const res = await callGeminiGenerateContent({
        model,
        apiKey,
        body,
        signal,
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        if (res.status === 402) {
          throw new Error(
            "Google AI Studio дээрх Gemini кредит дууссан байна (402). https://ai.studio/projects хаягаар орж үлдэгдлээ цэнэглэнэ үү.",
          );
        }
        const errMsg =
          errJson?.error?.message || `Gemini API алдаа (${res.status})`;
        if (res.status === 429 || res.status === 503) {
          // Tier 1 rate-limit or transient overload -> backoff
          await new Promise((r) => setTimeout(r, 1500 * attempt));
          lastErr = new Error(errMsg);
          continue;
        }
        throw new Error(errMsg);
      }

      const data = await res.json();
      const rawText =
        data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
      const parsed = JSON.parse(rawText);
      if (!Array.isArray(parsed)) {
        throw new Error("Gemini буруу JSON бүтэц буцаалаа");
      }

      const mapById = new Map();
      for (const item of parsed) {
        if (item && typeof item.i === "number" && typeof item.t === "string") {
          mapById.set(item.i, item.t.trim());
        }
      }

      return cuesBatch.map((orig, idx) => ({
        ...orig,
        text:
          mapById.get(orig.id) ||
          (parsed[idx]?.t ? String(parsed[idx].t).trim() : orig.text),
      }));
    } catch (err) {
      if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
      lastErr = err;
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }

  throw lastErr || new Error("Gemini орчуулга амжилтгүй боллоо");
}

/**
 * Translate a full .SRT text into Mongolian using Gemini Tier 1 parallel batches.
 */
export async function translateSrtContentWithGemini({
  srtContent,
  apiKey,
  model = "gemini-2.5-flash",
  batchSize = 180,
  parallelBatches = 3,
  mediaTitle = "",
  mediaOverview = "",
  onBatchProgress,
  signal,
}) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length === 0) {
    throw new Error("Хадмал файл дотор цагийн кодтой яриа олдсонгүй.");
  }

  const chunks = [];
  for (let i = 0; i < blocks.length; i += batchSize) {
    chunks.push({
      chunkIndex: chunks.length,
      cues: blocks.slice(i, i + batchSize),
      contextBefore: i > 0 ? blocks.slice(Math.max(0, i - 5), i) : [],
      contextAfter:
        i + batchSize < blocks.length
          ? blocks.slice(i + batchSize, i + batchSize + 5)
          : [],
    });
  }

  const translatedChunks = new Array(chunks.length);
  let completedChunks = 0;

  onBatchProgress?.({
    completedChunks: 0,
    totalChunks: chunks.length,
    totalCues: blocks.length,
  });

  // Process in waves of `parallelBatches` (Gemini Tier 1 easily handles parallel requests)
  for (let w = 0; w < chunks.length; w += parallelBatches) {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    const wave = chunks.slice(w, w + parallelBatches);

    await Promise.all(
      wave.map(async (chunk) => {
        const translated = await translateBatchWithGemini({
          cuesBatch: chunk.cues,
          contextBefore: chunk.contextBefore,
          contextAfter: chunk.contextAfter,
          apiKey,
          model,
          mediaTitle,
          mediaOverview,
          signal,
        });
        translatedChunks[chunk.chunkIndex] = translated;
        completedChunks++;
        onBatchProgress?.({
          completedChunks,
          totalChunks: chunks.length,
          totalCues: blocks.length,
        });
      }),
    );
  }

  const finalBlocks = translatedChunks.flat();
  return buildSrtFromBlocks(finalBlocks);
}

/**
 * Fetch the full season & episode list for a TV show from TMDB.
 */
export async function fetchTvSeasonsAndEpisodes(tmdbId, tmdbApiKey) {
  const tvDetails = await tmdbFetch(`/tv/${tmdbId}`, tmdbApiKey);
  const rawSeasons = (tvDetails?.seasons || []).filter(
    (s) => s.season_number >= 1 && (s.episode_count || 0) > 0,
  );

  const seasons = [];
  for (const s of rawSeasons) {
    try {
      const sData = await tmdbFetch(
        `/tv/${tmdbId}/season/${s.season_number}`,
        tmdbApiKey,
      );
      const episodes = (sData?.episodes || []).map((ep) => {
        const subKey = getSubKey("tv", tmdbId, s.season_number, ep.episode_number);
        return {
          season: s.season_number,
          episode: ep.episode_number,
          name: ep.name || `Анги ${ep.episode_number}`,
          subKey,
          hasMongol: hasMongolSubtitle(subKey),
        };
      });
      seasons.push({
        seasonNumber: s.season_number,
        name: s.name || `Бүлэг ${s.season_number}`,
        episodeCount: episodes.length || s.episode_count || 0,
        episodes,
      });
    } catch {
      // Fallback if season detail fetch fails
      const count = s.episode_count || 0;
      const episodes = Array.from({ length: count }, (_, idx) => {
        const epNum = idx + 1;
        const subKey = getSubKey("tv", tmdbId, s.season_number, epNum);
        return {
          season: s.season_number,
          episode: epNum,
          name: `Анги ${epNum}`,
          subKey,
          hasMongol: hasMongolSubtitle(subKey),
        };
      });
      seasons.push({
        seasonNumber: s.season_number,
        name: s.name || `Бүлэг ${s.season_number}`,
        episodeCount: count,
        episodes,
      });
    }
  }

  return {
    title: tvDetails?.name || tvDetails?.original_name || "",
    overview: tvDetails?.overview || "",
    seasons,
  };
}

/**
 * Main pipeline: Fetch source subtitle -> Translate with Gemini Tier 1 -> Save to Server & Supabase
 * Works for either a single movie or a list of TV episodes.
 */
export async function runAiSubtitlePipeline({
  mediaType,
  tmdbId,
  mediaTitle,
  mediaOverview = "",
  targets, // [{ season, episode, subKey, label }]
  skipExisting = true,
  onProgress,
  signal,
}) {
  const cfg = getGeminiSubtitleConfig();
  const serverHasKey = !cfg.apiKey ? await checkServerGeminiStatus() : true;
  if (!cfg.apiKey && !serverHasKey) {
    throw new Error("Gemini API Key оруулаагүй байна.");
  }

  let completedCount = 0;
  let skippedCount = 0;
  const failedList = [];

  for (let idx = 0; idx < targets.length; idx++) {
    if (signal?.aborted) {
      throw new Error("Хэрэглэгч процессыг зогсоолоо.");
    }

    const target = targets[idx];
    const subKey =
      target.subKey ||
      getSubKey(mediaType, tmdbId, target.season, target.episode);

    if (skipExisting && hasMongolSubtitle(subKey)) {
      skippedCount++;
      onProgress?.({
        currentIndex: idx + 1,
        total: targets.length,
        currentLabel: target.label,
        stage: "Аль хэдийн Монгол хадмал орсон тул алгаслаа ✓",
        completedCount,
        skippedCount,
        failedList,
      });
      continue;
    }

    // Step 1: Fetch source .SRT
    onProgress?.({
      currentIndex: idx + 1,
      total: targets.length,
      currentLabel: target.label,
      stage: `1/3 Эх хадмал (${cfg.sourceLang.toUpperCase()}) хайж татаж байна…`,
      completedCount,
      skippedCount,
      failedList,
    });

    const sourceRes = await fetchSourceSubtitle({
      tmdbId,
      mediaType,
      season: target.season,
      episode: target.episode,
      language: cfg.sourceLang,
    });

    if (!sourceRes.ok || !sourceRes.srtContent) {
      failedList.push({
        label: target.label,
        error: sourceRes.error || "Эх хадмал олдсонгүй",
      });
      onProgress?.({
        currentIndex: idx + 1,
        total: targets.length,
        currentLabel: target.label,
        stage: `⚠️ Эх хадмал олдсонгүй: ${sourceRes.error}`,
        completedCount,
        skippedCount,
        failedList,
      });
      continue;
    }

    // Step 2: Translate with Gemini Tier 1
    try {
      const translatedSrt = await translateSrtContentWithGemini({
        srtContent: sourceRes.srtContent,
        apiKey: cfg.apiKey,
        model: cfg.model,
        batchSize: cfg.batchSize,
        parallelBatches: cfg.parallelBatches,
        mediaTitle: `${mediaTitle} ${target.label || ""}`.trim(),
        mediaOverview,
        signal,
        onBatchProgress: ({ completedChunks, totalChunks, totalCues }) => {
          const pct = Math.round((completedChunks / totalChunks) * 100);
          onProgress?.({
            currentIndex: idx + 1,
            total: targets.length,
            currentLabel: target.label,
            stage: `2/3 Gemini AI орчуулж байна… (${completedChunks}/${totalChunks} багц, ${totalCues} мөр — ${pct}%)`,
            completedCount,
            skippedCount,
            failedList,
          });
        },
      });

      // Step 3: Save to local server + Supabase
      onProgress?.({
        currentIndex: idx + 1,
        total: targets.length,
        currentLabel: target.label,
        stage: `3/3 Монгол .SRT хадмалыг хадгалж байна…`,
        completedCount,
        skippedCount,
        failedList,
      });

      await uploadMongolSrtText({
        key: subKey,
        srtContent: translatedSrt,
        fileName: `${subKey}.mn.srt`,
        title: `${mediaTitle} ${target.label || ""}`.trim(),
      });

      completedCount++;
      onProgress?.({
        currentIndex: idx + 1,
        total: targets.length,
        currentLabel: target.label,
        stage: `✓ Амжилттай орчуулагдаж орлоо!`,
        completedCount,
        skippedCount,
        failedList,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      failedList.push({
        label: target.label,
        error: err.message || "Орчуулгын алдаа",
      });
    }
  }

  return {
    completedCount,
    skippedCount,
    failedList,
    total: targets.length,
  };
}

/**
 * Translate a movie or TV series title and overview into natural Mongolian using Gemini.
 */
export async function translateMediaMetadataWithGemini({
  tmdbId,
  mediaType = "movie",
  title = "",
  overview = "",
  tmdbApiKey = "",
  apiKey = "",
  model = "",
}) {
  const cfg = getGeminiSubtitleConfig();
  const finalKey = (apiKey || cfg.apiKey || "").trim();
  const finalModel = model || cfg.model || "gemini-3.8-flash";
  const serverHasKey = !finalKey ? await checkServerGeminiStatus() : true;
  if (!finalKey && !serverHasKey) {
    throw new Error("Gemini API Key оруулаагүй байна.");
  }

  let sourceTitle = (title || "").trim();
  let sourceOverview = (overview || "").trim();

  // If overview is missing (or already translated to Cyrillic), fetch fresh source metadata from TMDB
  const looksCyrillic = /[А-Яа-яӨөҮүЁё]/.test(sourceOverview);
  if (tmdbId && tmdbApiKey && (!sourceOverview || !sourceTitle || looksCyrillic)) {
    try {
      const kind = mediaType === "tv" ? "tv" : "movie";
      const details = await tmdbFetch(`/${kind}/${tmdbId}`, tmdbApiKey);
      if (details) {
        if (!sourceTitle || /[А-Яа-яӨөҮүЁё]/.test(sourceTitle)) {
          sourceTitle = details.title || details.name || sourceTitle;
        }
        if (details.overview && (!sourceOverview || looksCyrillic)) {
          sourceOverview = details.overview;
        }
      }
    } catch {}
  }

  if (!sourceTitle && !sourceOverview) {
    throw new Error("Орчуулах нэр болон тайлбар олдсонгүй.");
  }

  const systemInstruction = [
    "Чи бол Монголын кино, олон ангит цувралын сайтын мэргэжлийн редактор, орчуулагч.",
    "Даалгавар: Өгөгдсөн кино/цувралын нэр болон товч тайлбарыг Монгол хэл рүү (Кирилл үсгээр) сонирхолтой, байгалийн, утга төгөлдөр орчуул.",
    "Дүрэм:",
    "1. Киноны нэр (`title`): Монгол үзэгчдэд ойлгомжтой, сэтгэл татам орчуулга хий. Хэрэв оноосон нэр эсвэл монголд аль хэдийн танигдсан нэр бол оновчтой монгол нэрийг бич (жишээ нь: 'Squid Game' -> 'Кальмарын тоглоом', 'Queen of Tears' -> 'Нулимсны хатан хаан', 'Avatar' -> 'Аватар').",
    "2. Киноны тайлбар (`overview`): Үгчлэн махчилж орчуулахгүйгээр киноны аннотаци шиг уншууртай, сонирхолтой, зөв монгол найруулгаар бич.",
    "3. Зөвхөн JSON объект буцаа: {\"title\": \"...\", \"overview\": \"...\"}",
  ].join("\n");

  const userPrompt = JSON.stringify({
    mediaType: mediaType === "tv" ? "TV Series" : "Movie",
    title: sourceTitle,
    overview: sourceOverview,
  });

  const res = await callGeminiGenerateContent({
    model: finalModel,
    apiKey: finalKey,
    body: {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING" },
            overview: { type: "STRING" },
          },
          required: ["title", "overview"],
        },
      },
    },
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    if (res.status === 402) {
      throw new Error(
        "Google AI Studio дээрх Gemini кредит дууссан байна (402). https://ai.studio/projects хаягаар орж үлдэгдлээ цэнэглэнэ үү.",
      );
    }
    throw new Error(
      errJson?.error?.message || `Gemini API алдаа (${res.status})`,
    );
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const parsed = JSON.parse(rawText);

  return {
    title: (parsed?.title || sourceTitle).trim(),
    overview: (parsed?.overview || sourceOverview).trim(),
  };
}

const EP_TRANS_PREFIX = "epMeta_";
const _inFlightSeasonTranslations = new Map();

export function getCachedEpisodeTranslations(tmdbId) {
  if (!tmdbId) return {};
  const data = storage.get(EP_TRANS_PREFIX + tmdbId);
  return data && typeof data === "object" ? data : {};
}

export async function fetchEpisodeTranslations(tmdbId) {
  if (!tmdbId) return {};
  const local = getCachedEpisodeTranslations(tmdbId);
  try {
    const res = await fetch(`/subtitles/ep_meta_${tmdbId}.json?t=${Date.now()}`);
    if (res.ok) {
      const text = await res.text();
      if (text && !/^\s*</.test(text)) {
        const remote = JSON.parse(text);
        if (remote && typeof remote === "object") {
          const merged = { ...local, ...remote };
          storage.set(EP_TRANS_PREFIX + tmdbId, merged);
          return merged;
        }
      }
    }
  } catch {}
  return local;
}

export async function saveEpisodeTranslations(tmdbId, newEntries) {
  if (!tmdbId || !newEntries || typeof newEntries !== "object") return {};
  const current = getCachedEpisodeTranslations(tmdbId);
  const merged = { ...current, ...newEntries };
  storage.set(EP_TRANS_PREFIX + tmdbId, merged);
  try {
    await fetch("/api/episodes/translations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tmdbId, translations: merged }),
    });
  } catch {}
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:ep-meta-changed", { detail: { tmdbId } }),
    );
  }
  return merged;
}

/**
 * Automatically translate all episode names & overviews for a TV season into Mongolian using Gemini.
 */
export async function translateSeasonEpisodesWithGemini({
  tmdbId,
  seriesTitle = "",
  seasonNumber = 1,
  episodes = [],
  apiKey = "",
  model = "",
}) {
  if (!tmdbId || !Array.isArray(episodes) || episodes.length === 0) {
    return getCachedEpisodeTranslations(tmdbId);
  }

  const dedupeKey = `${tmdbId}_s${seasonNumber}`;
  if (_inFlightSeasonTranslations.has(dedupeKey)) {
    return _inFlightSeasonTranslations.get(dedupeKey);
  }

  const task = (async () => {
    const existing = await fetchEpisodeTranslations(tmdbId);
    const toTranslate = [];
    const instantUpdates = {};

    for (const ep of episodes) {
      const epKey = `s${seasonNumber}e${ep.episode_number}`;
      if (existing[epKey]?.name && (!ep.overview || existing[epKey]?.overview)) {
        continue;
      }
      const rawName = (ep.name || "").trim();
      const rawOverview = (ep.overview || "").trim();
      const isGenericName = /^episode\s+\d+$/i.test(rawName);
      if (!rawOverview && (isGenericName || !rawName)) {
        instantUpdates[epKey] = {
          name: `${ep.episode_number}-р анги`,
          overview: "",
        };
        continue;
      }
      toTranslate.push({
        e: Number(ep.episode_number),
        n: isGenericName ? `${ep.episode_number}-р анги` : rawName,
        o: rawOverview,
      });
    }

    if (Object.keys(instantUpdates).length > 0 && toTranslate.length === 0) {
      return saveEpisodeTranslations(tmdbId, instantUpdates);
    }
    if (toTranslate.length === 0) {
      return existing;
    }

    const cfg = getGeminiSubtitleConfig();
    const finalKey = (apiKey || cfg.apiKey || "").trim();
    const finalModel = model || cfg.model || "gemini-3.8-flash";
    const serverHasKey = !finalKey ? await checkServerGeminiStatus() : true;

    const systemInstruction = [
      "Чи бол Монголын кино, олон ангит цувралын сайтын мэргэжлийн орчуулагч.",
      `Цувралын нэр: "${seriesTitle || "Тодорхойгүй"}" (Бүлэг ${seasonNumber})`,
      "Даалгавар: Өгөгдсөн анги бүрийн нэр (`n`) болон товч тайлбарыг (`o`) Монгол хэл рүү (Кирилл үсгээр) байгалийн, уншууртай, сонирхолтой орчуул.",
      "Дүрэм:",
      "1. Хэрэв ангийн нэр нь 'Episode 1', 'Episode 2' гэх мэт байвал '1-р анги', '2-р анги' болго. Бодит нэртэй бол оновчтой Монгол нэрээр орчуул.",
      "2. Тайлбарыг (`o`) махчилж биш, монгол үзэгчид сонирхолтой уншихаар зөв найруулгаар орчуул. Хоосон бол хоосон үлдээ.",
      "3. Хүний нэрийг тууштай кирилл галигаар бич.",
      "4. Оролтын `e` (ангийн дугаар) бүрийг яг ижил буцаа. Зөвхөн JSON массив буцаа.",
    ].join("\n");

    const translateFallbackMn = async (text) => {
      const clean = (text || "").trim();
      if (!clean) return "";
      if (/^[0-9]+-р анги$/i.test(clean)) return clean;
      try {
        const r = await fetch(
          `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=en|mn`,
        );
        if (r.ok) {
          const j = await r.json();
          const out = j?.responseData?.translatedText;
          if (out && /[А-Яа-яӨөҮүЁё]/.test(out)) return out.trim();
        }
      } catch {}
      return clean;
    };

    // Batch in chunks of up to 25 episodes per call
    const newEntries = { ...instantUpdates };
    let usedFallback = false;

    if (finalKey || serverHasKey) {
      for (let i = 0; i < toTranslate.length; i += 25) {
        const chunk = toTranslate.slice(i, i + 25);
        try {
          const res = await callGeminiGenerateContent({
            model: finalModel,
            apiKey: finalKey,
            body: {
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: [
                { role: "user", parts: [{ text: JSON.stringify(chunk) }] },
              ],
              generationConfig: {
                temperature: 0.25,
                responseMimeType: "application/json",
                responseSchema: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      e: { type: "INTEGER" },
                      n: { type: "STRING" },
                      o: { type: "STRING" },
                    },
                    required: ["e", "n", "o"],
                  },
                },
              },
            },
          });

          if (!res.ok) {
            usedFallback = true;
            break;
          }
          const data = await res.json();
          const rawText =
            data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
          const parsed = JSON.parse(rawText);
          if (Array.isArray(parsed)) {
            for (const row of parsed) {
              if (row && typeof row.e === "number") {
                const epKey = `s${seasonNumber}e${row.e}`;
                newEntries[epKey] = {
                  name: (row.n || `${row.e}-р анги`).trim(),
                  overview: (row.o || "").trim(),
                };
              }
            }
          }
        } catch {
          usedFallback = true;
          break;
        }
      }
    } else {
      usedFallback = true;
    }

    // Free backup translation for any episode not yet translated (e.g. if Gemini quota/credits depleted)
    if (usedFallback) {
      await Promise.all(
        toTranslate.map(async (item) => {
          const epKey = `s${seasonNumber}e${item.e}`;
          if (newEntries[epKey]?.overview || (newEntries[epKey]?.name && !item.o)) {
            return;
          }
          const [trName, trOverview] = await Promise.all([
            translateFallbackMn(item.n),
            translateFallbackMn(item.o),
          ]);
          newEntries[epKey] = {
            name: trName || `${item.e}-р анги`,
            overview: trOverview || item.o,
          };
        }),
      );
    }

    return saveEpisodeTranslations(tmdbId, newEntries);
  })().finally(() => {
    _inFlightSeasonTranslations.delete(dedupeKey);
  });

  _inFlightSeasonTranslations.set(dedupeKey, task);
  return task;
}

// ── Global Persistent Background Job Manager ─────────────────────────────────
// Keeps AI subtitle translation running even if the Admin modal is closed
// or the user navigates to another page.
let _globalAiJob = {
  running: false,
  tmdbId: null,
  mediaType: null,
  title: "",
  progress: null,
  summary: null,
  errorMsg: null,
  controller: null,
};
const _jobListeners = new Set();

function _emitJobState() {
  const snapshot = { ..._globalAiJob };
  for (const fn of _jobListeners) {
    try {
      fn(snapshot);
    } catch {}
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (_globalAiJob.running) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

export function getAiSubtitleJobState() {
  return { ..._globalAiJob };
}

export function subscribeAiSubtitleJob(listener) {
  _jobListeners.add(listener);
  listener({ ..._globalAiJob });
  return () => _jobListeners.delete(listener);
}

export function stopAiSubtitleJob() {
  _globalAiJob.controller?.abort();
}

export function dismissAiSubtitleJobBanner() {
  if (_globalAiJob.running) return;
  _globalAiJob = {
    ..._globalAiJob,
    summary: null,
    errorMsg: null,
    progress: null,
  };
  _emitJobState();
}

export async function startAiSubtitleJob({
  item,
  tmdbApiKey = "",
  targets = [],
  skipExisting = true,
  autoTranslateMeta = true,
  tvMeta = null,
  onMetadataTranslated,
  onCompleteToast,
}) {
  if (_globalAiJob.running) return;

  const cfg = getGeminiSubtitleConfig();
  const isTv = item?.media_type === "tv";
  const title = item?.title || item?.name || "";
  const overview = item?.overview || "";
  const controller = new AbortController();

  _globalAiJob = {
    running: true,
    tmdbId: item?.id,
    mediaType: isTv ? "tv" : "movie",
    title,
    progress: {
      currentIndex: 1,
      total: targets.length,
      currentLabel: targets[0]?.label || title,
      stage: "Бэлтгэж байна…",
      completedCount: 0,
      skippedCount: 0,
      failedList: [],
    },
    summary: null,
    errorMsg: null,
    controller,
  };
  _emitJobState();

  try {
    if (autoTranslateMeta && item?.id) {
      _globalAiJob = {
        ..._globalAiJob,
        progress: {
          currentIndex: 1,
          total: targets.length,
          currentLabel: title,
          stage: "0/3 Киноны нэр болон тайлбарыг Монгол руу орчуулж байна…",
          completedCount: 0,
          skippedCount: 0,
          failedList: [],
        },
      };
      _emitJobState();

      try {
        const metaRes = await translateMediaMetadataWithGemini({
          tmdbId: item.id,
          mediaType: isTv ? "tv" : "movie",
          title: item.originalTitle || item.title || item.name || "",
          overview,
          tmdbApiKey,
          apiKey: cfg.apiKey,
          model: cfg.model,
        });

        // Always persist to catalog even if the modal was closed
        try {
          onMetadataTranslated?.(metaRes, { autoSave: true });
        } catch {}
        const mt = isTv ? "tv" : "movie";
        const existing = getAdminItem(mt, item.id);
        if (!existing || !existing.customTitle || !existing.customOverview) {
          addOrUpdateAdminItem(existing || { ...item, media_type: mt }, {
            categories: existing?.categories || ["featured"],
            isHero: !!existing?.isHero,
            customTitle: metaRes?.title || existing?.customTitle || "",
            customOverview: metaRes?.overview || existing?.customOverview || "",
            customVideoUrl: existing?.customVideoUrl || "",
            posterPath: existing?.poster_path ?? item.poster_path,
            backdropPath: existing?.backdrop_path ?? item.backdrop_path,
          });
        }

        if (isTv && tvMeta?.seasons?.length > 0) {
          const targetSeasons = new Set(targets.map((t) => Number(t.season)));
          for (const s of tvMeta.seasons) {
            if (targetSeasons.has(Number(s.seasonNumber))) {
              await translateSeasonEpisodesWithGemini({
                tmdbId: item.id,
                seriesTitle: metaRes?.title || title,
                seasonNumber: s.seasonNumber,
                episodes: s.episodes.map((ep) => ({
                  episode_number: ep.episode,
                  name: ep.name,
                  overview: ep.overview || "",
                })),
                apiKey: cfg.apiKey,
                model: cfg.model,
              });
            }
          }
        }
      } catch (metaErr) {
        console.warn("Metadata AI translation failed:", metaErr);
      }
    }

    const res = await runAiSubtitlePipeline({
      mediaType: isTv ? "tv" : "movie",
      tmdbId: item.id,
      mediaTitle: title,
      mediaOverview: overview,
      targets,
      skipExisting,
      signal: controller.signal,
      onProgress: (p) => {
        _globalAiJob = { ..._globalAiJob, progress: { ...p } };
        _emitJobState();
      },
    });

    _globalAiJob = {
      ..._globalAiJob,
      running: false,
      summary: res,
      controller: null,
    };
    _emitJobState();

    if (res.completedCount > 0) {
      onCompleteToast?.(
        `🤖 Нийт ${res.completedCount} ангийн хадмал Монгол хэл рүү орчуулагдаж орлоо!`,
      );
    }
  } catch (err) {
    _globalAiJob = {
      ..._globalAiJob,
      running: false,
      errorMsg: err.message || "Алдаа гарлаа",
      controller: null,
    };
    _emitJobState();
  }
}
