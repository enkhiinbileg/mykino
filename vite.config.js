import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { createRequire } from "module";
import {
  resolveVidnestAnimeHls,
  proxyVidnestM3u8,
} from "./api/_shared/vidnestHls.js";

const requireCjs = createRequire(import.meta.url);
const {
  handleQpayStatus,
  handleQpayCreate,
  handleQpayCheck,
  handleQpayCallback,
  handleQpayReconcileAll,
  handleQpayTelegramTest,
} = requireCjs("./api/_shared/qpay.js");
const {
  handleSubtitleVtt,
  convertSrtToWebVtt,
} = requireCjs("./api/subtitles/vtt.js");
const {
  handleSupportNotify,
  handleSupportAnalyzeReceipt,
} = requireCjs("./api/_shared/support.js");

function srtToVtt(srtText) {
  return convertSrtToWebVtt(srtText, { bottomLine: 84 });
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

function mongolSubtitleServerPlugin(env = {}) {
  const subDir = path.resolve(process.cwd(), "public", "subtitles");
  const manifestPath = path.join(subDir, "manifest.json");
  const supabaseUrl = (
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const supabaseServiceRoleKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  ).trim();

  const mirrorEpisodeMetaToSupabase = async (safeId, translations) => {
    if (!supabaseUrl || !supabaseServiceRoleKey || !safeId) return false;
    const subKey = `__config_ep_meta_${safeId}`;
    try {
      const r = await serverFetchWithTimeout(
        `${supabaseUrl}/rest/v1/streambert_subtitles?on_conflict=sub_key`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseServiceRoleKey,
            Authorization: `Bearer ${supabaseServiceRoleKey}`,
            Prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify({
            sub_key: subKey,
            file_name: `${subKey}.json`,
            title: `Episode Meta ${safeId}`,
            srt_content: JSON.stringify(translations),
            srt_url: "",
            updated_at: Date.now(),
          }),
        },
        6000,
      );
      return r.ok;
    } catch {
      return false;
    }
  };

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
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            if (urlObj.searchParams.get("list") === "1") {
              ensureDir();
              const items = {};
              for (const fname of fs.readdirSync(subDir)) {
                const m = fname.match(/^ep_meta_(\d+)\.json$/);
                if (!m) continue;
                try {
                  const parsed = JSON.parse(
                    fs.readFileSync(path.join(subDir, fname), "utf8") || "{}",
                  );
                  if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
                    items[m[1]] = parsed;
                  }
                } catch {}
              }
              res.end(JSON.stringify({ ok: true, items }));
              return;
            }
            const safeId = String(urlObj.searchParams.get("tmdbId") || "").replace(
              /[^0-9]/g,
              "",
            );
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
          req.on("end", async () => {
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
              let persisted = "local";
              if (payload.syncSupabase !== false) {
                const sbOk = await mirrorEpisodeMetaToSupabase(safeId, merged);
                if (sbOk) persisted = "streambert_subtitles";
              }
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: true, persisted, translations: merged }));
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

function qpayServerPlugin(env) {
  const mergedEnv = { ...process.env, ...env };

  const attachMiddlewares = (server) => {
    server.middlewares.use(async (req, res, next) => {
      if (req.url && req.url.split("?")[0] === "/api/subtitles/vtt") {
        const adaptedRes = {
          setHeader: (k, v) => res.setHeader(k, v),
          status(code) {
            res.statusCode = code;
            return adaptedRes;
          },
          end(body) {
            res.end(body);
          },
        };
        return handleSubtitleVtt(
          { method: req.method, url: req.url, headers: req.headers },
          adaptedRes,
          mergedEnv,
        );
      }

      if (
        !req.url ||
        (!req.url.startsWith("/api/qpay/") && !req.url.startsWith("/api/support/"))
      ) {
        return next();
      }

      const urlPath = req.url.split("?")[0];
      const readBody = () =>
        new Promise((resolve) => {
          if (req.method === "GET" || req.method === "HEAD") {
            resolve({});
            return;
          }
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

      const adaptedRes = {
        status(code) {
          res.statusCode = code;
          return adaptedRes;
        },
        json(obj) {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(obj));
        },
        send(text) {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(String(text ?? ""));
        },
      };

      const body = await readBody();
      const adaptedReq = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      };

      if (urlPath === "/api/qpay/status") {
        return handleQpayStatus(adaptedReq, adaptedRes, mergedEnv);
      }
      if (urlPath === "/api/qpay/create") {
        return handleQpayCreate(adaptedReq, adaptedRes, mergedEnv);
      }
      if (urlPath === "/api/qpay/check") {
        return handleQpayCheck(adaptedReq, adaptedRes, mergedEnv);
      }
      if (urlPath === "/api/qpay/callback") {
        return handleQpayCallback(adaptedReq, adaptedRes, mergedEnv);
      }
      if (urlPath === "/api/qpay/reconcile") {
        return handleQpayReconcileAll(adaptedReq, adaptedRes, mergedEnv);
      }
      if (urlPath === "/api/qpay/telegram-test") {
        return handleQpayTelegramTest(adaptedReq, adaptedRes, mergedEnv);
      }
      if (urlPath === "/api/support/notify") {
        return handleSupportNotify(adaptedReq, adaptedRes, mergedEnv);
      }
      if (urlPath === "/api/support/analyze-receipt") {
        return handleSupportAnalyzeReceipt(adaptedReq, adaptedRes, mergedEnv);
      }

      return adaptedRes.status(404).json({ ok: false, error: "Not found" });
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
      mongolSubtitleServerPlugin(env),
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
          manualChunks(id) {
            if (
              id.includes("node_modules/react/") ||
              id.includes("node_modules/react-dom/") ||
              id.includes("node_modules/scheduler/")
            ) {
              return "react";
            }
            if (id.includes("node_modules/@supabase/")) return "supabase";
            if (id.includes("node_modules/hls.js/")) return "hls";
            if (id.includes("/src/pages/SettingsPage")) return "settings";
            if (id.includes("/src/pages/MoviePage")) return "movie";
            if (id.includes("/src/pages/TVPage")) return "tv";
            if (id.includes("/src/pages/DownloadsPage")) return "downloads";
            return undefined;
          },
        },
      },
    },
  };
});
