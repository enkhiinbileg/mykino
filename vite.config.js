import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createClient } from "@supabase/supabase-js";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { evaluateQpayPaymentStatus } from "./src/utils/qpayHelpers.js";
import {
  resolveVidnestAnimeHls,
  proxyVidnestM3u8,
} from "./api/_shared/vidnestHls.js";

function srtToVtt(srtText) {
  const normalized = (srtText || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const vttBody = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    "$1.$2",
  );
  return `WEBVTT\n\n${vttBody}\n`;
}

function extractFirstSrtFromZipBuffer(buf) {
  let offset = 0;
  const maxBytes = 10 * 1024 * 1024;
  while (offset < buf.length - 30) {
    if (
      buf[offset] === 0x50 &&
      buf[offset + 1] === 0x4b &&
      buf[offset + 2] === 0x03 &&
      buf[offset + 3] === 0x04
    ) {
      const compression = buf.readUInt16LE(offset + 8);
      const compressedSize = buf.readUInt32LE(offset + 18);
      const fileNameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const rawFileName = buf
        .slice(offset + 30, offset + 30 + fileNameLen)
        .toString("utf8");
      const dataOffset = offset + 30 + fileNameLen + extraLen;
      const fileName = path.basename(rawFileName);
      const ext = fileName.toLowerCase().split(".").pop();

      if (ext === "srt" || ext === "vtt") {
        const compressedData = buf.slice(
          dataOffset,
          dataOffset + compressedSize,
        );
        try {
          if (compression === 0 && compressedData.length <= maxBytes) {
            return {
              text: compressedData.toString("utf8"),
              fileName,
            };
          } else if (compression === 8) {
            const out = zlib.inflateRawSync(compressedData, {
              maxOutputLength: maxBytes,
            });
            return {
              text: out.toString("utf8"),
              fileName,
            };
          }
        } catch {}
      }
      offset = dataOffset + compressedSize;
    } else {
      offset++;
    }
  }
  return null;
}

const STREMIO_LANG_MAP = {
  en: ["eng", "en"],
  ko: ["kor", "ko"],
  zh: ["zho", "chi", "zht", "zh"],
  ja: ["jpn", "ja"],
  ru: ["rus", "ru"],
};

const RESILIENT_SERVER_FALLBACK_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.7-flash",
];

async function serverFetchWithTimeout(url, options = {}, timeoutMs = 12_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSourceSubtitleOnServer({
  tmdbId,
  imdbId = "",
  tmdbApiKey = "3fd2be6f0c70a2a598f084ddfb75487c",
  mediaType,
  season,
  episode,
  language = "en",
  wyzieApiKey = "",
  subdlApiKey = "",
}) {
  const errors = [];

  // 1. Try Wyzie (only if API key is provided, since Wyzie now requires a key)
  if (wyzieApiKey) {
    try {
      const params = new URLSearchParams({
        id: String(tmdbId),
        format: "srt",
        key: wyzieApiKey,
      });
      if (language) params.set("language", language);
      if (mediaType === "tv" && season != null)
        params.set("season", String(season));
      if (mediaType === "tv" && episode != null)
        params.set("episode", String(episode));

      const searchRes = await serverFetchWithTimeout(
        `https://sub.wyzie.io/search?${params}`,
        { headers: { "User-Agent": "Streambert/2.7" } },
        12_000,
      );
      if (!searchRes.ok) {
        errors.push(`Wyzie HTTP ${searchRes.status}`);
      } else {
        const list = await searchRes.json();
        const sorted = (Array.isArray(list) ? list : [])
          .filter((r) => r && r.url)
          .sort(
            (a, b) =>
              Number(!!a.isHearingImpaired) - Number(!!b.isHearingImpaired),
          );

        for (const candidate of sorted.slice(0, 4)) {
          const rawUrl = candidate.url || "";
          const fullUrl = rawUrl.startsWith("http")
            ? rawUrl
            : `https://sub.wyzie.io${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
          try {
            const subRes = await serverFetchWithTimeout(
              fullUrl,
              { headers: { "User-Agent": "Streambert/2.7" } },
              12_000,
            );
            if (!subRes.ok) continue;
            const text = await subRes.text();
            if (text && text.includes("-->") && !/^\s*<!doctype/i.test(text)) {
              return {
                ok: true,
                srtContent: text,
                fileName:
                  candidate.display_name ||
                  candidate.fileName ||
                  `${tmdbId}.${language}.srt`,
                source: "Wyzie",
                language: candidate.language || language,
              };
            }
          } catch {}
        }
      }
    } catch (e) {
      errors.push(`Wyzie: ${e.message}`);
    }
  }

  // 2. Try OpenSubtitles v3 (Free, no API key required — uses IMDb ID)
  try {
    let resolvedImdb = imdbId;
    if (!resolvedImdb && tmdbId) {
      const kind = mediaType === "tv" ? "tv" : "movie";
      const extUrl = `https://api.themoviedb.org/3/${kind}/${tmdbId}/external_ids?api_key=${encodeURIComponent(tmdbApiKey || "3fd2be6f0c70a2a598f084ddfb75487c")}`;
      const extRes = await serverFetchWithTimeout(extUrl, {}, 12_000);
      if (extRes.ok) {
        const extData = await extRes.json();
        if (extData?.imdb_id) resolvedImdb = extData.imdb_id;
      }
    }

    if (resolvedImdb) {
      const stremioUrl =
        mediaType === "tv"
          ? `https://opensubtitles-v3.strem.io/subtitles/series/${encodeURIComponent(resolvedImdb)}:${Number(season)}:${Number(episode)}.json`
          : `https://opensubtitles-v3.strem.io/subtitles/movie/${encodeURIComponent(resolvedImdb)}.json`;

      const osRes = await serverFetchWithTimeout(
        stremioUrl,
        { headers: { "User-Agent": "Streambert/2.7" } },
        12_000,
      );
      if (osRes.ok) {
        const osJson = await osRes.json();
        const subs = Array.isArray(osJson?.subtitles) ? osJson.subtitles : [];
        const wantedCodes = STREMIO_LANG_MAP[language] || [language, "eng"];
        const matching = subs.filter((s) =>
          wantedCodes.includes(String(s.lang || "").toLowerCase()),
        );
        const candidates =
          matching.length > 0
            ? matching
            : subs.filter((s) =>
                ["eng", "en"].includes(String(s.lang || "").toLowerCase()),
              );

        for (const cand of candidates.slice(0, 4)) {
          if (!cand?.url) continue;
          try {
            const dlRes = await serverFetchWithTimeout(
              cand.url,
              { headers: { "User-Agent": "Streambert/2.7" } },
              12_000,
            );
            if (!dlRes.ok) continue;
            const txt = await dlRes.text();
            if (txt && txt.includes("-->") && !/^\s*<!doctype/i.test(txt)) {
              return {
                ok: true,
                srtContent: txt,
                fileName: cand.subtitleFileName || `${resolvedImdb}.${language}.srt`,
                source: "OpenSubtitles",
                language: cand.lang || language,
              };
            }
          } catch {}
        }
        if (candidates.length === 0) {
          errors.push("OpenSubtitles: хадмал олдсонгүй");
        }
      } else {
        errors.push(`OpenSubtitles HTTP ${osRes.status}`);
      }
    }
  } catch (e) {
    errors.push(`OpenSubtitles: ${e.message}`);
  }

  // 3. Fallback to SubDL if API key is provided
  if (subdlApiKey) {
    try {
      const params = new URLSearchParams({
        api_key: subdlApiKey,
        tmdb_id: String(tmdbId),
        type: mediaType === "tv" ? "tv" : "movie",
        subs_per_page: "15",
      });
      if (mediaType === "tv" && season != null)
        params.set("season_number", String(season));
      if (mediaType === "tv" && episode != null)
        params.set("episode_number", String(episode));
      if (language)
        params.set("languages", language.split("-")[0].toUpperCase());

      const res = await serverFetchWithTimeout(
        `https://api.subdl.com/api/v1/subtitles?${params}`,
        { headers: { "User-Agent": "Streambert/2.7" } },
        12_000,
      );
      if (res.ok) {
        const data = await res.json();
        const subs = (data.subtitles || []).filter((s) => s.url);
        for (const sub of subs.slice(0, 3)) {
          try {
            const zipRes = await serverFetchWithTimeout(
              `https://dl.subdl.com${sub.url}`,
              { headers: { "User-Agent": "Streambert/2.7" } },
              12_000,
            );
            if (!zipRes.ok) continue;
            const buf = Buffer.from(await zipRes.arrayBuffer());
            const extracted = extractFirstSrtFromZipBuffer(buf);
            if (extracted && extracted.text.includes("-->")) {
              return {
                ok: true,
                srtContent: extracted.text,
                fileName: extracted.fileName,
                source: "SubDL",
                language,
              };
            }
          } catch {}
        }
      }
    } catch (e) {
      errors.push(`SubDL: ${e.message}`);
    }
  }

  return {
    ok: false,
    error: errors.join(" | ") || "Эх хадмал олдсонгүй",
  };
}

function parseServerGeminiKeys(raw) {
  if (!raw) return [];
  const seen = new Set();
  const keys = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const cleanLine = line.replace(/#.*$/, "").trim();
    if (!cleanLine) continue;
    for (const part of cleanLine.split(/[,;\s]+/)) {
      const k = part.trim().replace(/^["']|["']$/g, "");
      if (k.length >= 10 && !seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  return keys;
}

const SERVER_KEYS_CACHE_FILE = path.resolve(
  process.cwd(),
  "node_modules",
  ".cache",
  "streambert_gemini_keys.json",
);

function readServerGeminiApiKeys() {
  const collected = [];
  try {
    if (fs.existsSync(SERVER_KEYS_CACHE_FILE)) {
      const data = JSON.parse(fs.readFileSync(SERVER_KEYS_CACHE_FILE, "utf8") || "{}");
      if (Array.isArray(data.keys)) {
        collected.push(data.keys.join("\n"));
      }
    }
  } catch {}
  for (const envVar of [
    process.env.GEMINI_API_KEYS,
    process.env.GEMINI_API_KEY,
    process.env.VITE_GEMINI_API_KEYS,
    process.env.VITE_GEMINI_API_KEY,
  ]) {
    if (envVar) collected.push(envVar);
  }
  for (const envFile of [".env.local", ".env"]) {
    try {
      const p = path.resolve(process.cwd(), envFile);
      if (!fs.existsSync(p)) continue;
      const content = fs.readFileSync(p, "utf8");
      const matches = content.matchAll(
        /^\s*(?:GEMINI_API_KEYS|GEMINI_API_KEY|VITE_GEMINI_API_KEYS|VITE_GEMINI_API_KEY)\s*=\s*(.+)\s*$/gm,
      );
      for (const m of matches) {
        if (m && m[1]) {
          collected.push(m[1].trim().replace(/^["']|["']$/g, ""));
        }
      }
    } catch {}
  }
  return parseServerGeminiKeys(collected.join("\n"));
}

let _srvKeyCursor = 0;
const _srvKeyCooldowns = new Map(); // key -> cooldownUntil timestamp

function pickNextServerKeys(keys) {
  if (!keys || keys.length === 0) return [];
  const now = Date.now();
  const n = keys.length;
  const ordered = [];
  const cooling = [];
  for (let i = 0; i < n; i++) {
    const k = keys[(_srvKeyCursor + i) % n];
    const until = _srvKeyCooldowns.get(k) || 0;
    if (until <= now) {
      ordered.push(k);
    } else {
      cooling.push({ k, until });
    }
  }
  _srvKeyCursor = (_srvKeyCursor + 1) % n;
  cooling.sort((a, b) => a.until - b.until);
  return [...ordered, ...cooling.map((c) => c.k)];
}

function mongolSubtitleServerPlugin() {
  const subDir = path.resolve(process.cwd(), "public", "subtitles");
  const manifestPath = path.join(subDir, "manifest.json");

  const ensureDir = () => {
    if (!fs.existsSync(subDir)) {
      fs.mkdirSync(subDir, { recursive: true });
    }
    if (!fs.existsSync(manifestPath)) {
      fs.writeFileSync(manifestPath, JSON.stringify({}, null, 2), "utf8");
    }
  };

  const readManifest = () => {
    ensureDir();
    try {
      return JSON.parse(fs.readFileSync(manifestPath, "utf8") || "{}");
    } catch {
      return {};
    }
  };

  const writeManifest = (data) => {
    ensureDir();
    fs.writeFileSync(manifestPath, JSON.stringify(data, null, 2), "utf8");
  };

  return {
    name: "mongol-subtitle-server",
    configureServer(server) {
      ensureDir();

      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.startsWith("/subtitles/")) {
          res.setHeader("Access-Control-Allow-Origin", "*");
          res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
          if (req.url.endsWith(".vtt")) {
            res.setHeader("Content-Type", "text/vtt; charset=utf-8");
          } else if (req.url.endsWith(".srt")) {
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
          }
        }

        if (req.url === "/api/ai/status" && req.method === "GET") {
          const keys = readServerGeminiApiKeys();
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(
            JSON.stringify({
              ok: true,
              hasKey: keys.length > 0,
              keyCount: keys.length,
              keys,
            }),
          );
          return;
        }

        if (req.url === "/api/ai/keys" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          req.on("end", () => {
            try {
              const payload = JSON.parse(body || "{}");
              const rawInput = Array.isArray(payload.apiKeys)
                ? payload.apiKeys.join(",")
                : String(payload.apiKey ?? "");
              const keys = parseServerGeminiKeys(rawInput);
              const joined = keys.join(",");
              process.env.GEMINI_API_KEYS = joined;
              const cacheDir = path.dirname(SERVER_KEYS_CACHE_FILE);
              if (!fs.existsSync(cacheDir)) {
                fs.mkdirSync(cacheDir, { recursive: true });
              }
              fs.writeFileSync(
                SERVER_KEYS_CACHE_FILE,
                JSON.stringify({ keys, updatedAt: Date.now() }, null, 2),
                "utf8",
              );
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(
                JSON.stringify({
                  ok: true,
                  keyCount: keys.length,
                  keys,
                }),
              );
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }

        if (req.url === "/api/ai/gemini" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          req.on("end", async () => {
            try {
              const payload = JSON.parse(body || "{}");
              const clientKeys = parseServerGeminiKeys(payload.apiKey || "");
              const allKeys =
                clientKeys.length > 0 ? clientKeys : readServerGeminiApiKeys();
              const LEGACY_MODEL_UPGRADES = {
                "gemini-2.5-flash": "gemini-3.8-flash",
                "gemini-2.5-flash-lite": "gemini-3.8-flash",
                "gemini-2.5-pro": "gemini-3.8-flash",
                "gemini-2.0-flash": "gemini-3.8-flash",
              };
              const requestedModel = String(payload.model || "gemini-3.8-flash").trim();
              const model = LEGACY_MODEL_UPGRADES[requestedModel] || requestedModel;
              if (allKeys.length === 0) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(
                  JSON.stringify({
                    error: { message: "Gemini API Key тохируулаагүй байна." },
                  }),
                );
                return;
              }

              const candidateKeys = pickNextServerKeys(allKeys);
              const modelsToTry = [
                model,
                ...RESILIENT_SERVER_FALLBACK_MODELS.filter((m) => m !== model),
              ];
              let lastStatus = 500;
              let lastText = "{}";

              for (const k of candidateKeys) {
                let keyErrorStatus = 0;
                for (const candidateModel of modelsToTry) {
                  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(k)}`;
                  try {
                    const gRes = await serverFetchWithTimeout(
                      endpoint,
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload.body || {}),
                      },
                      45_000,
                    );
                    const text = await gRes.text();
                    lastStatus = gRes.status;
                    lastText = text;

                    if (gRes.ok) {
                      _srvKeyCooldowns.delete(k);
                      res.statusCode = gRes.status;
                      res.setHeader("Content-Type", "application/json; charset=utf-8");
                      res.end(text);
                      return;
                    }

                    if (gRes.status === 503 || gRes.status === 404) {
                      continue;
                    }
                    keyErrorStatus = gRes.status;
                    break;
                  } catch (fetchErr) {
                    const isTimeout = fetchErr?.name === "AbortError";
                    lastStatus = isTimeout ? 504 : 502;
                    lastText = JSON.stringify({
                      error: {
                        message: isTimeout
                          ? `${candidateModel} timeout (45s)`
                          : fetchErr?.message || "Gemini network error",
                      },
                    });
                    continue;
                  }
                }

                if (
                  keyErrorStatus === 429 ||
                  keyErrorStatus === 401 ||
                  keyErrorStatus === 402 ||
                  keyErrorStatus === 403
                ) {
                  _srvKeyCooldowns.set(k, Date.now() + 60_000);
                  continue;
                }
                if (lastStatus === 503 || lastStatus === 504 || lastStatus === 502) {
                  continue;
                }
                break;
              }

              res.statusCode = lastStatus;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(lastText);
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ error: { message: err.message } }));
            }
          });
          return;
        }

        if (req.url === "/api/ai/fetch-image" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          req.on("end", async () => {
            try {
              const payload = JSON.parse(body || "{}");
              const rawUrl = String(payload.url || "").trim();
              let parsed;
              try {
                parsed = new URL(rawUrl);
              } catch {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(JSON.stringify({ ok: false, error: "Invalid image URL" }));
                return;
              }
              if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(JSON.stringify({ ok: false, error: "Unsupported protocol" }));
                return;
              }
              const host = parsed.hostname.toLowerCase();
              if (
                host === "localhost" ||
                host === "127.0.0.1" ||
                host === "::1" ||
                host.startsWith("10.") ||
                host.startsWith("192.168.") ||
                host.startsWith("169.254.") ||
                /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
              ) {
                res.statusCode = 403;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(JSON.stringify({ ok: false, error: "Forbidden host" }));
                return;
              }
              const imgRes = await fetch(parsed.toString(), {
                headers: { "User-Agent": "Streambert/2.7" },
              });
              if (!imgRes.ok) {
                res.statusCode = imgRes.status;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(
                  JSON.stringify({
                    ok: false,
                    error: `Зураг татахад алдаа гарлаа (HTTP ${imgRes.status})`,
                  }),
                );
                return;
              }
              const contentType =
                (imgRes.headers.get("content-type") || "image/jpeg")
                  .split(";")[0]
                  .trim() || "image/jpeg";
              if (!contentType.startsWith("image/")) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(
                  JSON.stringify({
                    ok: false,
                    error: "Зөвхөн зургийн файл татах боломжтой",
                  }),
                );
                return;
              }
              const buf = Buffer.from(await imgRes.arrayBuffer());
              if (buf.length > 15 * 1024 * 1024) {
                res.statusCode = 413;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(
                  JSON.stringify({ ok: false, error: "Зургийн хэмжээ хэт том байна" }),
                );
                return;
              }
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(
                JSON.stringify({
                  ok: true,
                  mimeType: contentType,
                  base64: buf.toString("base64"),
                }),
              );
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }

        if (req.url === "/api/subtitles/manifest" && req.method === "GET") {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(readManifest()));
          return;
        }

        if (
          req.url?.startsWith("/api/episodes/translations") &&
          req.method === "GET"
        ) {
          try {
            const urlObj = new URL(req.url, "http://localhost");
            const safeId = String(urlObj.searchParams.get("tmdbId") || "").replace(
              /[^0-9]/g,
              "",
            );
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            if (!safeId) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: "Invalid tmdbId" }));
              return;
            }
            const metaPath = path.join(subDir, `ep_meta_${safeId}.json`);
            let translations = {};
            if (fs.existsSync(metaPath)) {
              try {
                translations = JSON.parse(
                  fs.readFileSync(metaPath, "utf8") || "{}",
                );
              } catch {}
            }
            res.end(JSON.stringify({ ok: true, translations }));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ ok: false, error: err.message }));
          }
          return;
        }

        if (req.url === "/api/episodes/translations" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          req.on("end", () => {
            try {
              const payload = JSON.parse(body || "{}");
              const safeId = String(payload.tmdbId || "").replace(/[^0-9]/g, "");
              if (!safeId || !payload.translations || typeof payload.translations !== "object") {
                res.statusCode = 400;
                res.end(JSON.stringify({ ok: false, error: "Invalid payload" }));
                return;
              }
              ensureDir();
              const metaPath = path.join(subDir, `ep_meta_${safeId}.json`);
              let existing = {};
              if (fs.existsSync(metaPath)) {
                try {
                  existing = JSON.parse(fs.readFileSync(metaPath, "utf8") || "{}");
                } catch {}
              }
              const merged = { ...existing };
              for (const [k, v] of Object.entries(payload.translations)) {
                if (k.startsWith("__meta_") && v && typeof v === "object") {
                  const prevM = existing[k] || {};
                  merged[k] = {
                    ...prevM,
                    ...v,
                    genres: { ...(prevM.genres || {}), ...(v.genres || {}) },
                    seasons: { ...(prevM.seasons || {}), ...(v.seasons || {}) },
                    cast: { ...(prevM.cast || {}), ...(v.cast || {}) },
                    crew: { ...(prevM.crew || {}), ...(v.crew || {}) },
                  };
                } else {
                  merged[k] = v;
                }
              }
              fs.writeFileSync(metaPath, JSON.stringify(merged, null, 2), "utf8");
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: true, translations: merged }));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }

        if (req.url === "/api/subtitles/fetch-source" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          req.on("end", async () => {
            try {
              const payload = JSON.parse(body || "{}");
              const result = await fetchSourceSubtitleOnServer(payload);
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify(result));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }

        if (req.url === "/api/subtitles/upload" && req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          req.on("end", () => {
            try {
              const payload = JSON.parse(body || "{}");
              const safeKey = String(payload.key || "").replace(
                /[^a-zA-Z0-9_-]/g,
                "",
              );
              if (!safeKey || !payload.srtContent) {
                res.statusCode = 400;
                res.end(JSON.stringify({ ok: false, error: "Invalid key or content" }));
                return;
              }
              ensureDir();
              const srtPath = path.join(subDir, `${safeKey}.srt`);
              const vttPath = path.join(subDir, `${safeKey}.vtt`);
              fs.writeFileSync(srtPath, payload.srtContent, "utf8");
              fs.writeFileSync(vttPath, srtToVtt(payload.srtContent), "utf8");

              const manifest = readManifest();
              manifest[safeKey] = {
                key: safeKey,
                fileName: payload.fileName || `${safeKey}.srt`,
                title: payload.title || "",
                updatedAt: Date.now(),
                srtUrl: `/subtitles/${safeKey}.srt`,
                vttUrl: `/subtitles/${safeKey}.vtt`,
              };
              writeManifest(manifest);

              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: true, entry: manifest[safeKey] }));
            } catch (err) {
              res.statusCode = 500;
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }

        if (
          req.url &&
          req.url.startsWith("/api/subtitles/delete") &&
          req.method === "POST"
        ) {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
          });
          req.on("end", () => {
            try {
              const payload = JSON.parse(body || "{}");
              const safeKey = String(payload.key || "").replace(
                /[^a-zA-Z0-9_-]/g,
                "",
              );
              const manifest = readManifest();
              delete manifest[safeKey];
              writeManifest(manifest);
              const srtPath = path.join(subDir, `${safeKey}.srt`);
              const vttPath = path.join(subDir, `${safeKey}.vtt`);
              if (fs.existsSync(srtPath)) fs.unlinkSync(srtPath);
              if (fs.existsSync(vttPath)) fs.unlinkSync(vttPath);
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: true }));
            } catch (err) {
              res.statusCode = 500;
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }

        if (
          req.url &&
          req.url.startsWith("/api/vidnest/anime") &&
          req.method === "GET"
        ) {
          (async () => {
            try {
              const urlObj = new URL(req.url, "http://localhost");
              const result = await resolveVidnestAnimeHls({
                anilistId: urlObj.searchParams.get("anilistId"),
                episode: urlObj.searchParams.get("episode"),
                dubMode: urlObj.searchParams.get("dubMode") || "sub",
              });
              res.statusCode = result.ok ? 200 : 404;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify(result));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          })();
          return;
        }

        if (
          req.url &&
          req.url.startsWith("/api/vidnest/m3u8") &&
          req.method === "GET"
        ) {
          (async () => {
            try {
              const urlObj = new URL(req.url, "http://localhost");
              const result = await proxyVidnestM3u8({
                targetUrl: urlObj.searchParams.get("url"),
                referer: urlObj.searchParams.get("referer") || "https://megaplay.buzz/",
              });
              if (!result.ok) {
                res.statusCode = result.status || 502;
                res.end(result.error || "Proxy error");
                return;
              }
              res.statusCode = 200;
              res.setHeader("Access-Control-Allow-Origin", "*");
              res.setHeader(
                "Content-Type",
                "application/vnd.apple.mpegurl; charset=utf-8",
              );
              res.end(result.content);
            } catch (err) {
              res.statusCode = 502;
              res.end(err.message || "Proxy error");
            }
          })();
          return;
        }

        next();
      });
    },
  };
}

const FALLBACK_VIP_PLANS = {
  "kat-plan-1m": {
    id: "kat-plan-1m",
    title: "1 Сар VIP",
    price: 6000,
    duration_value: 1,
    duration_unit: "months",
    is_nsfw: false,
  },
  "kat-plan-3m": {
    id: "kat-plan-3m",
    title: "3 Сар VIP",
    price: 15000,
    duration_value: 3,
    duration_unit: "months",
    is_nsfw: false,
  },
  "kat-plan-1y": {
    id: "kat-plan-1y",
    title: "1 Жил VIP",
    price: 50000,
    duration_value: 1,
    duration_unit: "years",
    is_nsfw: false,
  },
  "kat-secret-1m": {
    id: "kat-secret-1m",
    title: "1 Сар Secret",
    price: 9000,
    duration_value: 1,
    duration_unit: "months",
    is_nsfw: true,
  },
  "kat-secret-3m": {
    id: "kat-secret-3m",
    title: "3 Сар Secret",
    price: 22000,
    duration_value: 3,
    duration_unit: "months",
    is_nsfw: true,
  },
  "kat-secret-1y": {
    id: "kat-secret-1y",
    title: "1 Жил Secret",
    price: 70000,
    duration_value: 1,
    duration_unit: "years",
    is_nsfw: true,
  },
};

function isSecretPlanMeta(plan, planId = "") {
  if (plan?.is_nsfw) return true;
  const hay = `${plan?.id || ""} ${planId || ""} ${plan?.title || ""}`.toLowerCase();
  return hay.includes("secret") || hay.includes("nsfw") || hay.includes("18+");
}

function qpayServerPlugin(env) {
  let cachedToken = null;
  let tokenExpiry = 0;

  const qpayBaseUrl = (
    env.QPAY_BASE_URL || "https://merchant.qpay.mn/v2"
  ).replace(/\/+$/, "");
  const qpayClientId = (env.QPAY_CLIENT_ID || env.QPAY_USERNAME || "").trim();
  const qpaySecret = (env.QPAY_CLIENT_SECRET || env.QPAY_PASSWORD || "").trim();
  const qpayInvoiceCode = (env.QPAY_INVOICE_CODE || "").trim();
  const supabaseUrl = (
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    "https://lbyvrpbvgfpffjrioppf.supabase.co"
  ).trim();
  const supabaseAnonKey = (
    env.VITE_SUPABASE_ANON_KEY ||
    "sb_publishable_2y9oHEzEJ1STAblWsUz_zg_VKMFI1K4"
  ).trim();
  const supabaseServiceKey = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  const isConfigured = Boolean(
    qpayClientId && qpaySecret && qpayInvoiceCode && supabaseServiceKey,
  );

  const getToken = async () => {
    const now = Date.now();
    if (cachedToken && tokenExpiry > now + 30_000) return cachedToken;
    const basic = Buffer.from(`${qpayClientId}:${qpaySecret}`).toString(
      "base64",
    );
    const res = await fetch(`${qpayBaseUrl}/auth/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/json",
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.access_token) {
      throw new Error(
        data?.message || data?.error || `QPay auth failed (${res.status})`,
      );
    }
    cachedToken = data.access_token;
    const expSec = Number(data.expires_in) || 3600;
    tokenExpiry =
      expSec > 1_000_000_000 ? expSec * 1000 : now + expSec * 1000;
    return cachedToken;
  };

  const getDurationDays = (plan) => {
    const val = Number(plan?.duration_value) || 1;
    if (plan?.duration_unit === "years") return val * 365;
    if (plan?.duration_unit === "months") return val * 30;
    return val;
  };

  const isDataPaid = (data, expectedAmount) =>
    evaluateQpayPaymentStatus(data, expectedAmount).isPaid;

  const attachMiddlewares = (server) => {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url || !req.url.startsWith("/api/qpay/")) {
        return next();
      }

      const sendJson = (obj, status = 200) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(obj));
      };

      const readBody = () =>
        new Promise((resolve) => {
          let body = "";
          req.on("data", (c) => {
            body += c;
          });
          req.on("end", () => {
            try {
              resolve(JSON.parse(body || "{}"));
            } catch {
              resolve({});
            }
          });
        });

      const urlPath = req.url.split("?")[0];

      if (urlPath === "/api/qpay/status") {
        return sendJson({ ok: true, configured: isConfigured, mode: "local" });
      }

      if (!isConfigured) {
        return sendJson(
          {
            ok: false,
            notConfigured: true,
            error: "QPay түлхүүрүүд тохируулагдаагүй байна.",
          },
          400,
        );
      }

      const authHeader = req.headers.authorization || "";
      if (!authHeader.startsWith("Bearer ")) {
        return sendJson({ ok: false, error: "Нэвтрэх шаардлагатай." }, 401);
      }

      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const {
        data: { user },
        error: authErr,
      } = await userClient.auth.getUser();
      if (authErr || !user) {
        return sendJson(
          { ok: false, error: "Хэрэглэгчийн эрх баталгаажсангүй." },
          401,
        );
      }

      const adminDb = createClient(supabaseUrl, supabaseServiceKey);

      const resolvePlan = async (planId) => {
        const { data } = await adminDb
          .from("streambert_pricing_plans")
          .select("*")
          .eq("id", planId)
          .maybeSingle();
        if (data) return data;
        if (FALLBACK_VIP_PLANS[planId]) return FALLBACK_VIP_PLANS[planId];
        return null;
      };

      if (urlPath === "/api/qpay/create" && req.method === "POST") {
        try {
          const body = await readBody();
          const planId = String(body.planId || "");
          const plan = await resolvePlan(planId);
          if (!plan) {
            return sendJson({ ok: false, error: "VIP багц олдсонгүй." }, 404);
          }

          const { data: profile } = await adminDb
            .from("streambert_profiles")
            .select("id, unique_id, email")
            .eq("id", user.id)
            .maybeSingle();

          const senderInvoiceNo = `KAT-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 8)
            .toUpperCase()}`;
          const amount = Number(plan.price);
          const callbackUrl = `${supabaseUrl}/functions/v1/qpay?action=callback&invoice_no=${encodeURIComponent(
            senderInvoiceNo,
          )}`;

          const token = await getToken();
          const qpayRes = await fetch(`${qpayBaseUrl}/invoice`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              invoice_code: qpayInvoiceCode,
              sender_invoice_no: senderInvoiceNo,
              invoice_receiver_code: "terminal",
              invoice_description: `MyKino ${plan.title} (${profile?.unique_id || user.email || user.id})`,
              amount,
              callback_url: callbackUrl,
            }),
          });

          const qpayData = await qpayRes.json().catch(() => ({}));
          if (!qpayRes.ok || !qpayData?.invoice_id) {
            return sendJson(
              {
                ok: false,
                error:
                  qpayData?.message ||
                  qpayData?.error ||
                  `QPay нэхэмжлэх үүсгэхэд алдаа гарлаа (${qpayRes.status})`,
              },
              400,
            );
          }

          const { data: paymentRow, error: insErr } = await adminDb
            .from("payments")
            .insert({
              user_id: user.id,
              plan_id: String(plan.id),
              amount,
              qpay_invoice_id: String(qpayData.invoice_id),
              status: "pending",
              transaction_id: senderInvoiceNo,
              access_type: "katdrama_vip",
            })
            .select("*")
            .single();

          if (insErr) {
            return sendJson({ ok: false, error: insErr.message }, 500);
          }

          return sendJson({
            ok: true,
            paymentId: paymentRow.id,
            qpayInvoiceId: qpayData.invoice_id,
            senderInvoiceNo,
            qrText: qpayData.qr_text || "",
            qrImage: qpayData.qr_image || "",
            shortUrl: qpayData.qPay_shortUrl || qpayData.qpay_short_url || "",
            urls: Array.isArray(qpayData.urls) ? qpayData.urls : [],
            amount,
            planTitle: plan.title,
            durationDays: getDurationDays(plan),
          });
        } catch (err) {
          return sendJson(
            { ok: false, error: err?.message || "QPay алдаа гарлаа." },
            500,
          );
        }
      }

      if (urlPath === "/api/qpay/check" && req.method === "POST") {
        try {
          const body = await readBody();
          const paymentId = String(body.paymentId || "");
          const qpayInvoiceId = String(body.qpayInvoiceId || "");

          let q = adminDb
            .from("payments")
            .select("*")
            .eq("user_id", user.id)
            .eq("access_type", "katdrama_vip");
          if (paymentId) q = q.eq("id", paymentId);
          else if (qpayInvoiceId) q = q.eq("qpay_invoice_id", qpayInvoiceId);
          else return sendJson({ ok: false, error: "ID дутуу байна." }, 400);

          const { data: payment } = await q.maybeSingle();
          if (!payment) {
            return sendJson({ ok: false, error: "Нэхэмжлэх олдсонгүй." }, 404);
          }

          if (payment.status === "completed") {
            const completedPlan = await resolvePlan(String(payment.plan_id || ""));
            const completedIsSecret = isSecretPlanMeta(
              completedPlan,
              String(payment.plan_id || ""),
            );
            const { data: prof } = await adminDb
              .from("streambert_profiles")
              .select("vip_expiration, secret_vip_expiration")
              .eq("id", user.id)
              .maybeSingle();
            return sendJson({
              ok: true,
              paid: true,
              alreadyCompleted: true,
              isSecret: completedIsSecret,
              newExpiration: completedIsSecret
                ? prof?.secret_vip_expiration || null
                : prof?.vip_expiration || null,
            });
          }

          const token = await getToken();
          const checkRes = await fetch(`${qpayBaseUrl}/payment/check`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              object_type: "INVOICE",
              object_id: payment.qpay_invoice_id,
              offset: { page_number: 1, page_size: 100 },
            }),
          });
          const checkData = await checkRes.json().catch(() => ({}));
          if (!checkRes.ok) {
            return sendJson(
              { ok: false, error: checkData?.message || "QPay шалгах алдаа" },
              400,
            );
          }

          if (!isDataPaid(checkData, Number(payment.amount))) {
            return sendJson({
              ok: true,
              paid: false,
              paidAmount: Number(checkData?.paid_amount || 0),
            });
          }

          const { data: claimed } = await adminDb
            .from("payments")
            .update({
              status: "completed",
              updated_at: new Date().toISOString(),
            })
            .eq("id", payment.id)
            .eq("status", "pending")
            .select("id")
            .maybeSingle();

          if (!claimed) {
            return sendJson({ ok: true, paid: true, alreadyCompleted: true });
          }

          const plan = await resolvePlan(String(payment.plan_id || ""));
          const isSecret = isSecretPlanMeta(plan, String(payment.plan_id || ""));
          const durationDays = plan ? getDurationDays(plan) : 30;
          const planTitle =
            plan?.title || `${durationDays} хоног ${isSecret ? "Secret" : "VIP"}`;

          const { data: prof } = await adminDb
            .from("streambert_profiles")
            .select("id, is_vip, vip_expiration, is_secret_vip, secret_vip_expiration")
            .eq("id", user.id)
            .maybeSingle();

          const currentExp = isSecret
            ? prof?.secret_vip_expiration
            : prof?.vip_expiration;
          const currentlyActive = isSecret
            ? Boolean(prof?.is_secret_vip)
            : Boolean(prof?.is_vip);
          const baseDate =
            currentlyActive &&
            currentExp &&
            new Date(currentExp).getTime() > Date.now()
              ? new Date(currentExp)
              : new Date();
          const newExp = new Date(
            baseDate.getTime() + durationDays * 24 * 60 * 60 * 1000,
          ).toISOString();

          const profilePatch = isSecret
            ? {
                is_secret_vip: true,
                secret_vip_expiration: newExp,
                updated_at: new Date().toISOString(),
              }
            : {
                is_vip: true,
                vip_expiration: newExp,
                updated_at: new Date().toISOString(),
              };

          await adminDb
            .from("streambert_profiles")
            .update(profilePatch)
            .eq("id", user.id);

          await adminDb.from("streambert_vip_grants").insert({
            user_id: user.id,
            granted_by: user.id,
            package_type: `${planTitle} (QPay)`,
            price: Number(payment.amount) || 0,
            duration_days: durationDays,
          });

          return sendJson({
            ok: true,
            paid: true,
            isSecret,
            newExpiration: newExp,
            planTitle,
          });
        } catch (err) {
          return sendJson(
            { ok: false, error: err?.message || "QPay шалгах алдаа." },
            500,
          );
        }
      }

      return sendJson({ ok: false, error: "Not found" }, 404);
    });
  };

  return {
    name: "qpay-local-server",
    configureServer: attachMiddlewares,
    configurePreviewServer: attachMiddlewares,
  };
}

export default defineConfig(({ mode }) => {
  const isDist = process.env.ELECTRON_DIST === "1";
  const isElectronBuild = isDist || process.env.ELECTRON_BUILD === "1";
  const env = loadEnv(mode, process.cwd(), "");
  const webRootHtmlPlugin = {
    name: "web-root-html-paths",
    transformIndexHtml(html) {
      if (isElectronBuild) return html;
      return html
        .replace(/href="\.\/logo\.svg"/g, 'href="/logo.svg"')
        .replace(/href="\.\/manifest\.webmanifest"/g, 'href="/manifest.webmanifest"');
    },
  };
  return {
    plugins: [
      react(),
      mongolSubtitleServerPlugin(),
      qpayServerPlugin(env),
      webRootHtmlPlugin,
    ],
    server: {
      watch: {
        ignored: ["**/public/subtitles/**", "**/.env.local"],
      },
    },
    base: isElectronBuild ? "./" : "/",
    build: {
      minify: "terser",
      terserOptions: {
        compress: {
          drop_console: isDist,
          drop_debugger: isDist,
        },
      },
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom"],
            supabase: ["@supabase/supabase-js"],
            hls: ["hls.js"],
            settings: ["./src/pages/SettingsPage"],
            movie: ["./src/pages/MoviePage"],
            tv: ["./src/pages/TVPage"],
            downloads: ["./src/pages/DownloadsPage"],
          },
        },
      },
    },
  };
});
