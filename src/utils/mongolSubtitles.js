import { storage } from "./storage";
import { getSupabase, getSupabaseAuthHeaders } from "./supabase";
import { logAdminActivity, parseEpisodeSubKey } from "./adminActivityLog";
import {
  idbGet,
  idbSet,
  idbDelete,
  MEDIA_STORES,
  uploadSubtitleToSupabaseStorage,
} from "./mediaStorage";

const MANIFEST_STORAGE_KEY = "mongolSubsManifest";
const SUB_IDB_TIMESTAMPS_KEY = "mongolSubsIdbTimestamps";
const INLINE_SRT_PREFIX = "mongolSrt_";

let memoryManifest = storage.get(MANIFEST_STORAGE_KEY) || {};

const CYRILLIC_RE = /[\u0400-\u04FF]/;
const TWO_LATIN_WORDS_RE =
  /(?:[a-zA-Z]{1,}\s+[a-zA-Z]{2,}|[a-zA-Z]{2,}\s+[a-zA-Z]{1,})/;
const FOUR_LATIN_RE = /[a-zA-Z]{4,}/;
const CJK_HANGUL_RE = /[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]{2,}/;

export function isUntranslatedCueText(text, origText = "", sourceLang = "en") {
  const clean = String(text || "").trim();
  if (!clean) return false;

  const hasCyrillic = CYRILLIC_RE.test(clean);
  if (hasCyrillic) {
    // Only flag Cyrillic text as untranslated if source is Cyrillic (e.g. Russian) and echoed verbatim
    const origClean = String(origText || "").trim();
    if (
      String(sourceLang || "").toLowerCase().startsWith("ru") &&
      origClean &&
      clean.toLowerCase() === origClean.toLowerCase() &&
      /[\u0400-\u04FF]{4,}/.test(clean)
    ) {
      return true;
    }
    return false;
  }

  if (CJK_HANGUL_RE.test(clean)) return true;
  if (TWO_LATIN_WORDS_RE.test(clean) || FOUR_LATIN_RE.test(clean)) return true;

  const origClean = String(origText || "").trim();
  if (
    origClean &&
    clean.toLowerCase() === origClean.toLowerCase() &&
    /[a-zA-Z]{3,}/.test(clean)
  ) {
    return true;
  }
  return false;
}

export function analyzeSrtMongolianCoverage(srtOrBlocks) {
  let blocks = [];
  if (Array.isArray(srtOrBlocks)) {
    blocks = srtOrBlocks;
  } else if (typeof srtOrBlocks === "string" && srtOrBlocks.trim()) {
    blocks = parseSrtToCues(srtOrBlocks);
  }
  const totalCues = blocks.length;
  if (totalCues === 0) {
    return {
      totalCues: 0,
      cyrillicCues: 0,
      untranslatedCues: 0,
      untranslatedCueIds: [],
      firstUntranslatedCue: null,
      isIncomplete: false,
    };
  }

  let cyrillicCues = 0;
  const untranslatedCueIds = [];
  for (let idx = 0; idx < totalCues; idx++) {
    const b = blocks[idx];
    const txt = String(b?.text || "").trim();
    const cueNum = b?.id != null ? Number(b.id) : idx + 1;
    if (CYRILLIC_RE.test(txt)) {
      cyrillicCues++;
    } else if (isUntranslatedCueText(txt)) {
      untranslatedCueIds.push(cueNum);
    }
  }

  const untranslatedCues = untranslatedCueIds.length;
  const isIncomplete =
    untranslatedCues >= 5 ||
    (untranslatedCues >= 2 && untranslatedCues / totalCues >= 0.1);

  return {
    totalCues,
    cyrillicCues,
    untranslatedCues,
    untranslatedCueIds,
    firstUntranslatedCue: untranslatedCueIds[0] ?? null,
    isIncomplete,
  };
}

function getIdbSubtitleTimestamps() {
  const map = storage.get(SUB_IDB_TIMESTAMPS_KEY);
  return map && typeof map === "object" ? map : {};
}

function setIdbSubtitleTimestamp(key, updatedAt) {
  if (!key) return;
  const next = { ...getIdbSubtitleTimestamps() };
  if (updatedAt == null) {
    delete next[key];
  } else {
    next[key] = Number(updatedAt) || Date.now();
  }
  storage.set(SUB_IDB_TIMESTAMPS_KEY, next);
}

function mergeManifestByUpdatedAt(baseManifest = {}, incomingManifest = {}) {
  const merged = { ...(baseManifest || {}) };
  for (const [k, inc] of Object.entries(incomingManifest || {})) {
    if (!inc || typeof inc !== "object") continue;
    const prev = merged[k];
    const prevTs = Number(prev?.updatedAt) || 0;
    const incTs = Number(inc?.updatedAt) || 0;
    if (!prev || incTs >= prevTs) {
      merged[k] = inc;
    }
  }
  return merged;
}

async function readLocalSubtitleText(key) {
  const fromIdb = await idbGet(MEDIA_STORES.SUBTITLES, key);
  if (fromIdb && String(fromIdb).includes("-->")) return String(fromIdb);
  try {
    const legacy = localStorage.getItem(INLINE_SRT_PREFIX + key);
    if (legacy && legacy.includes("-->")) {
      await idbSet(MEDIA_STORES.SUBTITLES, key, legacy);
      localStorage.removeItem(INLINE_SRT_PREFIX + key);
      return legacy;
    }
  } catch {}
  return null;
}

async function fetchStaticSrtText(key, entry) {
  const url = entry?.srtUrl || `/subtitles/${key}.srt`;
  try {
    const res = await fetch(`${url}?t=${entry?.updatedAt || Date.now()}`);
    if (res.ok) {
      const txt = await res.text();
      if (
        txt &&
        txt.includes("-->") &&
        !/^\s*<!doctype/i.test(txt) &&
        !/^\s*<html/i.test(txt)
      ) {
        return txt;
      }
    }
  } catch {}
  return null;
}

export async function pushLocalSubtitlesToSupabase() {
  const sb = getSupabase();
  if (!sb) return { ok: false, count: 0 };

  const keys = Object.keys(memoryManifest);
  if (keys.length === 0) return { ok: true, count: 0 };

  let pushed = 0;
  for (const key of keys) {
    const meta = memoryManifest[key];
    if (!meta) continue;
    const idbTs = Number(getIdbSubtitleTimestamps()[key]) || 0;
    const manifestTs = Number(meta.updatedAt) || 0;
    let srtContent = await readLocalSubtitleText(key);
    const idbIncomplete = srtContent
      ? analyzeSrtMongolianCoverage(srtContent).isIncomplete
      : false;
    if (
      !srtContent ||
      !srtContent.includes("-->") ||
      idbIncomplete ||
      (manifestTs > 0 && idbTs < manifestTs)
    ) {
      const staticTxt = await fetchStaticSrtText(key, meta);
      if (
        staticTxt &&
        (!srtContent ||
          !analyzeSrtMongolianCoverage(staticTxt).isIncomplete ||
          manifestTs > idbTs)
      ) {
        srtContent = staticTxt;
        await idbSet(MEDIA_STORES.SUBTITLES, key, staticTxt);
        setIdbSubtitleTimestamp(key, manifestTs || Date.now());
      }
    }
    if (srtContent && srtContent.includes("-->")) {
      const { error } = await sb.from("streambert_subtitles").upsert(
        {
          sub_key: key,
          file_name: meta.fileName || `${key}.srt`,
          title: meta.title || "",
          srt_content: srtContent,
          srt_url: meta.srtUrl || `/subtitles/${key}.srt`,
          updated_at: Number(meta.updatedAt) || Date.now(),
        },
        { onConflict: "sub_key" },
      );
      if (!error) pushed++;
    }
  }
  return { ok: true, count: pushed };
}

let _syncManifestInFlight = null;
let _lastManifestSyncAt = 0;

function getManifestSignature(manifest) {
  if (!manifest || typeof manifest !== "object") return "";
  return Object.keys(manifest)
    .sort()
    .map((k) => {
      const m = manifest[k];
      return `${k}:${Number(m?.updatedAt) || 0}:${m?.srtUrl || ""}`;
    })
    .join("|");
}

export async function syncMongolSubsManifest({ forceNotify = false } = {}) {
  if (_syncManifestInFlight) return _syncManifestInFlight;

  _syncManifestInFlight = (async () => {
    const prevSignature = getManifestSignature(memoryManifest);

    // 1. Sync from local Vite server if available
    let serverManifest = {};
    try {
      const r = await fetch("/api/subtitles/manifest");
      if (r.ok) {
        const parsed = await r.json();
        if (parsed && typeof parsed === "object") {
          serverManifest = parsed;
          memoryManifest = mergeManifestByUpdatedAt(
            memoryManifest,
            serverManifest,
          );
        }
      }
    } catch {}

    // 2. Sync from Supabase streambert_subtitles table
    const sb = getSupabase();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("streambert_subtitles")
          .select("sub_key, file_name, title, srt_url, updated_at")
          .not("sub_key", "like", "__config_%");

        if (!error && Array.isArray(data)) {
          if (data.length === 0 && Object.keys(memoryManifest).length > 0) {
            await pushLocalSubtitlesToSupabase();
          } else {
            const remoteManifest = {};
            for (const row of data) {
              if (!row.sub_key || String(row.sub_key).startsWith("__config_")) {
                continue;
              }
              remoteManifest[row.sub_key] = {
                key: row.sub_key,
                fileName: row.file_name || `${row.sub_key}.srt`,
                title: row.title || "",
                updatedAt: Number(row.updated_at) || Date.now(),
                srtUrl: row.srt_url || `/subtitles/${row.sub_key}.srt`,
              };
            }
            memoryManifest = mergeManifestByUpdatedAt(
              memoryManifest,
              remoteManifest,
            );
            // Re-apply serverManifest entries that are strictly newer than remoteManifest
            memoryManifest = mergeManifestByUpdatedAt(
              memoryManifest,
              serverManifest,
            );
          }
        }
      } catch {}
    }

    _lastManifestSyncAt = Date.now();
    const nextSignature = getManifestSignature(memoryManifest);
    const changed = nextSignature !== prevSignature;
    if (changed) {
      storage.set(MANIFEST_STORAGE_KEY, memoryManifest);
    }
    if (typeof window !== "undefined" && (changed || forceNotify)) {
      window.dispatchEvent(
        new CustomEvent("streambert:mongol-subs-changed", {
          detail: { source: "sync", changed },
        }),
      );
    }
    return memoryManifest;
  })();

  try {
    return await _syncManifestInFlight;
  } finally {
    _syncManifestInFlight = null;
  }
}

// Sync manifest on startup & when Supabase config changes
if (typeof window !== "undefined") {
  syncMongolSubsManifest();
  window.addEventListener("streambert:supabase-config-changed", () => {
    syncMongolSubsManifest();
  });
}

export function getSubKey(mediaType, id, season = null, episode = null) {
  if (mediaType === "tv" && season != null && episode != null) {
    return `tv_${id}_s${Number(season)}e${Number(episode)}`;
  }
  return `movie_${id}`;
}

export function resolveSubKeyArg(keyOrTarget) {
  if (typeof keyOrTarget === "string") return keyOrTarget;
  if (keyOrTarget && typeof keyOrTarget === "object") {
    const mediaType =
      keyOrTarget.mediaType || (keyOrTarget.season != null ? "tv" : "movie");
    const id = keyOrTarget.tmdbId ?? keyOrTarget.id;
    if (id == null) return "";
    return getSubKey(mediaType, id, keyOrTarget.season, keyOrTarget.episode);
  }
  return "";
}

export function getMongolSubsManifest() {
  return memoryManifest;
}

export function getMongolSubtitleEntry(key) {
  const resolved = resolveSubKeyArg(key);
  return resolved ? memoryManifest[resolved] || null : null;
}

export function hasMongolSubtitle(key) {
  const resolved = resolveSubKeyArg(key);
  return resolved ? !!memoryManifest[resolved] : false;
}

export function hasEpisodeSubtitleInManifest(
  manifest,
  tmdbId,
  seasonNumber,
  episodeNumber,
) {
  if (
    !manifest ||
    tmdbId == null ||
    seasonNumber == null ||
    episodeNumber == null
  ) {
    return false;
  }
  const key = getSubKey("tv", tmdbId, seasonNumber, episodeNumber);
  return Boolean(manifest[key]);
}

export function countSeasonSubtitles(
  manifest,
  tmdbId,
  seasonNumber,
  episodes = null,
) {
  if (!manifest || tmdbId == null || seasonNumber == null) return 0;
  if (Array.isArray(episodes)) {
    let count = 0;
    for (const ep of episodes) {
      if (
        ep?.episode_number != null &&
        hasEpisodeSubtitleInManifest(
          manifest,
          tmdbId,
          seasonNumber,
          ep.episode_number,
        )
      ) {
        count++;
      }
    }
    return count;
  }
  const prefix = `tv_${tmdbId}_s${Number(seasonNumber)}e`;
  let count = 0;
  for (const key of Object.keys(manifest)) {
    if (key.startsWith(prefix) && /^\d+$/.test(key.slice(prefix.length))) {
      count++;
    }
  }
  return count;
}

export function getEpisodeSubtitleStats(
  episodes,
  { tmdbId, seasonNumber, manifest } = {},
) {
  const list = Array.isArray(episodes) ? episodes : [];
  const withSub = countSeasonSubtitles(manifest, tmdbId, seasonNumber, list);
  return {
    total: list.length,
    withSub,
    noSub: Math.max(0, list.length - withSub),
  };
}

export function filterEpisodesBySubtitleStatus(
  episodes,
  { tmdbId, seasonNumber, manifest, filter = "all", isAdmin = true } = {},
) {
  const list = Array.isArray(episodes) ? episodes : [];
  if (!isAdmin || filter === "all") return list;
  if (filter === "with_sub") {
    return list.filter((ep) =>
      hasEpisodeSubtitleInManifest(
        manifest,
        tmdbId,
        seasonNumber,
        ep?.episode_number,
      ),
    );
  }
  if (filter === "no_sub") {
    return list.filter(
      (ep) =>
        !hasEpisodeSubtitleInManifest(
          manifest,
          tmdbId,
          seasonNumber,
          ep?.episode_number,
        ),
    );
  }
  return list;
}

// Read file with UTF-16 LE/BE, UTF-8, or windows-1251 detection (common for edited Mongolian Cyrillic SRTs)
export async function readSrtFileText(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  const normalizeDecoded = (txt) =>
    String(txt || "")
      .replace(/^\uFEFF/, "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");

  // Detect UTF-16 BOM (FF FE = LE, FE FF = BE) — common when editing in Windows Notepad
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return normalizeDecoded(new TextDecoder("utf-16le").decode(buffer));
    } catch {}
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return normalizeDecoded(new TextDecoder("utf-16be").decode(buffer));
    } catch {}
  }

  // Heuristic for BOM-less UTF-16 (lots of alternating NUL bytes)
  if (bytes.length >= 8) {
    const sampleLen = Math.min(bytes.length, 256);
    let evenNuls = 0;
    let oddNuls = 0;
    for (let i = 0; i < sampleLen; i++) {
      if (bytes[i] === 0) {
        if (i % 2 === 0) evenNuls++;
        else oddNuls++;
      }
    }
    if (oddNuls > sampleLen * 0.2 && evenNuls < oddNuls * 0.3) {
      try {
        return normalizeDecoded(new TextDecoder("utf-16le").decode(buffer));
      } catch {}
    }
    if (evenNuls > sampleLen * 0.2 && oddNuls < evenNuls * 0.3) {
      try {
        return normalizeDecoded(new TextDecoder("utf-16be").decode(buffer));
      } catch {}
    }
  }

  const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
  const utf8Text = utf8Decoder.decode(buffer);
  if (utf8Text.includes("\uFFFD")) {
    try {
      const win1251Decoder = new TextDecoder("windows-1251");
      return normalizeDecoded(win1251Decoder.decode(buffer));
    } catch {
      return normalizeDecoded(utf8Text);
    }
  }
  return normalizeDecoded(utf8Text);
}

async function _racePromiseTimeout(promise, ms = 10_000, fallback = null) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function uploadMongolSrtText({
  key,
  srtContent,
  fileName = "",
  title = "",
  onStatus,
}) {
  const rawNormalized = String(srtContent || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const cleanContent = isAssSubtitleText(rawNormalized)
    ? convertAssToSrt(rawNormalized)
    : rawNormalized;
  if (!cleanContent.trim() || !cleanContent.includes("-->")) {
    throw new Error(
      "Хүчинтэй .SRT/.VTT/.ASS цагийн мөр (-->) олдсонгүй — файлын форматаа шалгана уу.",
    );
  }

  const finalFileName = fileName || `${key}.mn.srt`;
  const startedAt = Date.now();
  const hadExistingSub = hasMongolSubtitle(key);
  const sizeBytes = new TextEncoder().encode(cleanContent).length;

  onStatus?.({
    step: "idb",
    message: "Локал санах ой (IndexedDB)-д хадгалж байна…",
    sizeBytes,
  });

  // Persist SRT payload in IndexedDB (avoids exhausting 5MB localStorage quota)
  await _racePromiseTimeout(
    idbSet(MEDIA_STORES.SUBTITLES, key, cleanContent),
    5_000,
    false,
  );
  setIdbSubtitleTimestamp(key, startedAt);
  try {
    localStorage.removeItem(INLINE_SRT_PREFIX + key);
  } catch {}

  onStatus?.({
    step: "server",
    message: "Вэб сервер (/api/subtitles/upload) руу илгээж байна…",
    sizeBytes,
  });

  let serverEntry = null;
  let serverPersistedSupabase = false;
  let serverError = null;
  try {
    const upController = new AbortController();
    const upTimer = setTimeout(() => upController.abort(), 12_000);
    try {
      const headers = await getSupabaseAuthHeaders({
        "Content-Type": "application/json",
      });
      const res = await fetch("/api/subtitles/upload", {
        method: "POST",
        headers,
        signal: upController.signal,
        body: JSON.stringify({
          key,
          fileName: finalFileName,
          title,
          srtContent: cleanContent,
          updatedAt: startedAt,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data.entry) {
        serverEntry = data.entry;
        serverPersistedSupabase = data.persisted === "supabase";
      } else if (data?.error) {
        serverError =
          typeof data.error === "string"
            ? data.error
            : data.error?.message || `HTTP ${res.status}`;
      }
    } finally {
      clearTimeout(upTimer);
    }
  } catch {
    // fallback to direct Supabase client upsert
  }

  const serverOk = Boolean(serverEntry);
  onStatus?.({
    step: "supabase_storage",
    message: "Supabase Storage руу .SRT файл байршуулж байна…",
    sizeBytes,
    serverOk,
  });

  // Try uploading to Supabase Storage bucket first; fallback URL if bucket unavailable
  const storageUrl = await _racePromiseTimeout(
    uploadSubtitleToSupabaseStorage(key, cleanContent),
    10_000,
    null,
  );
  const storageOk = Boolean(storageUrl);
  const resolvedSrtUrl =
    storageUrl || serverEntry?.srtUrl || `/subtitles/${key}.srt`;

  // Use one monotonic timestamp across Supabase DB, manifest, and IndexedDB
  // so Supabase is NEVER stamped older than serverEntry.updatedAt
  const finalUpdatedAt = Math.max(
    startedAt,
    Number(serverEntry?.updatedAt) || 0,
    Date.now(),
  );

  // Upsert into Supabase streambert_subtitles table
  const sb = getSupabase();
  let dbOk = serverPersistedSupabase;
  let dbError = null;
  if (sb && (!serverPersistedSupabase || storageUrl)) {
    onStatus?.({
      step: "supabase_db",
      message: "Өгөгдлийн сан (streambert_subtitles)-д бүртгэж байна…",
      sizeBytes,
      serverOk,
      storageOk,
    });
    try {
      const dbRes = await _racePromiseTimeout(
        sb.from("streambert_subtitles").upsert(
          {
            sub_key: key,
            file_name: finalFileName,
            title: title || "",
            srt_content: cleanContent,
            srt_url: resolvedSrtUrl,
            updated_at: finalUpdatedAt,
          },
          { onConflict: "sub_key" },
        ),
        10_000,
        { error: new Error("Supabase DB timeout") },
      );
      if (!dbRes?.error) {
        dbOk = true;
        dbError = null;
      } else {
        dbError = dbRes.error.message || String(dbRes.error);
      }
    } catch (err) {
      dbError = err?.message || String(err);
    }
  }
  if (!dbOk && !dbError && serverError) {
    dbError = serverError;
  }

  onStatus?.({
    step: "done",
    message: dbOk
      ? "Монгол хадмал амжилттай хадгалагдлаа"
      : "Локал хадгалагдсан ч Supabase руу синк хийгдсэнгүй",
    sizeBytes,
    serverOk,
    storageOk,
    dbOk,
    dbError,
  });

  const entry = {
    ...(serverEntry || {}),
    key,
    fileName: finalFileName,
    title,
    updatedAt: finalUpdatedAt,
    srtUrl: resolvedSrtUrl,
    vttUrl: `/api/subtitles/vtt?key=${encodeURIComponent(key)}&v=${finalUpdatedAt}`,
    dbOk,
    dbError,
    serverOk,
    storageOk,
  };

  memoryManifest = { ...memoryManifest, [key]: entry };
  setIdbSubtitleTimestamp(key, finalUpdatedAt);
  storage.set(MANIFEST_STORAGE_KEY, memoryManifest);

  if (!hadExistingSub) {
    const parsedEp = parseEpisodeSubKey(key);
    if (parsedEp) {
      const cleanTitle = String(title || "")
        .replace(/\s+S\d+E\d+\s*$/i, "")
        .trim();
      logAdminActivity({
        actionType: "episode_add",
        targetKey: parsedEp.targetKey,
        tmdbId: parsedEp.tmdbId,
        mediaType: parsedEp.mediaType,
        title: cleanTitle,
        season: parsedEp.season,
        episode: parsedEp.episode,
        source: "subtitle",
        timestamp: finalUpdatedAt,
      }).catch(() => {});
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:mongol-subs-changed", {
        detail: { key, updatedAt: finalUpdatedAt, dbOk },
      }),
    );
  }
  return entry;
}

export async function uploadMongolSrtFile({ key, file, title = "", onStatus }) {
  const srtContent = await readSrtFileText(file);
  const fileName = file.name || `${key}.srt`;
  return uploadMongolSrtText({ key, srtContent, fileName, title, onStatus });
}

export async function deleteMongolSubtitle(key) {
  await idbDelete(MEDIA_STORES.SUBTITLES, key);
  setIdbSubtitleTimestamp(key, null);
  try {
    localStorage.removeItem(INLINE_SRT_PREFIX + key);
  } catch {}

  try {
    await fetch("/api/subtitles/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    });
  } catch {}

  const sb = getSupabase();
  if (sb) {
    try {
      await sb.from("streambert_subtitles").delete().eq("sub_key", key);
    } catch {}
  }

  const next = { ...memoryManifest };
  delete next[key];
  memoryManifest = next;
  storage.set(MANIFEST_STORAGE_KEY, memoryManifest);
  window.dispatchEvent(new CustomEvent("streambert:mongol-subs-changed"));
}

export async function loadMongolSubtitleText(key, { forceRemote = false } = {}) {
  const cachedLocal = await readLocalSubtitleText(key);
  const manifestEntry = memoryManifest[key];
  const manifestUpdatedAt = Number(manifestEntry?.updatedAt) || 0;
  const idbUpdatedAt = Number(getIdbSubtitleTimestamps()[key]) || 0;
  const cachedIncomplete = cachedLocal
    ? analyzeSrtMongolianCoverage(cachedLocal).isIncomplete
    : false;

  if (
    !forceRemote &&
    cachedLocal &&
    !cachedIncomplete &&
    (manifestUpdatedAt === 0 || idbUpdatedAt >= manifestUpdatedAt)
  ) {
    return cachedLocal;
  }

  // Fetch directly from Supabase if configured (bounded timeout so paused/slow DB never blocks static SRT)
  const sb = getSupabase();
  if (sb) {
    try {
      const { data, error } = await _racePromiseTimeout(
        sb
          .from("streambert_subtitles")
          .select("srt_content, file_name, title, srt_url, updated_at")
          .eq("sub_key", key)
          .maybeSingle(),
        4_000,
        { data: null, error: new Error("Supabase timeout") },
      );

      if (!error && data?.srt_content && data.srt_content.includes("-->")) {
        const remoteUpdatedAt = Number(data.updated_at) || 0;
        // If local IndexedDB copy is strictly newer than Supabase (e.g. just edited locally), keep local
        if (cachedLocal && !cachedIncomplete && idbUpdatedAt > remoteUpdatedAt + 1000) {
          return cachedLocal;
        }
        const remoteIncomplete = analyzeSrtMongolianCoverage(
          data.srt_content,
        ).isIncomplete;

        if (manifestUpdatedAt > remoteUpdatedAt + 1000 || remoteIncomplete) {
          const staticTxt = await fetchStaticSrtText(key, manifestEntry);
          if (
            staticTxt &&
            (!analyzeSrtMongolianCoverage(staticTxt).isIncomplete ||
              manifestUpdatedAt > remoteUpdatedAt + 1000)
          ) {
            await idbSet(MEDIA_STORES.SUBTITLES, key, staticTxt);
            setIdbSubtitleTimestamp(key, manifestUpdatedAt || Date.now());
            return staticTxt;
          }
        }

        await idbSet(MEDIA_STORES.SUBTITLES, key, data.srt_content);
        setIdbSubtitleTimestamp(key, remoteUpdatedAt || Date.now());
        if (
          !memoryManifest[key] ||
          remoteUpdatedAt >= Number(memoryManifest[key]?.updatedAt || 0)
        ) {
          memoryManifest = {
            ...memoryManifest,
            [key]: {
              key,
              fileName: data.file_name || `${key}.srt`,
              title: data.title || "",
              updatedAt: remoteUpdatedAt || Date.now(),
              srtUrl: data.srt_url || `/subtitles/${key}.srt`,
            },
          };
          storage.set(MANIFEST_STORAGE_KEY, memoryManifest);
        }
        return data.srt_content;
      }
    } catch {}
  }

  if (cachedLocal && !cachedIncomplete) {
    return cachedLocal;
  }

  if (!memoryManifest[key] && Date.now() - _lastManifestSyncAt > 15_000) {
    await syncMongolSubsManifest();
  }

  const entry = memoryManifest[key];
  const staticTxt = await fetchStaticSrtText(key, entry);
  if (staticTxt) {
    await idbSet(MEDIA_STORES.SUBTITLES, key, staticTxt);
    setIdbSubtitleTimestamp(key, Number(entry?.updatedAt) || Date.now());
    return staticTxt;
  }

  return cachedLocal || null;
}

export async function loadSourceSubtitleText(key) {
  if (!key) return null;
  try {
    const raw = await idbGet(MEDIA_STORES.SUBTITLES, `${key}_src`);
    if (raw && String(raw).includes("-->")) return String(raw);
  } catch {}
  return null;
}

export function parseSrtTimestamp(ts) {
  if (typeof ts === "number") return Number.isFinite(ts) ? Math.max(0, ts) : 0;
  // Matches 00:01:23,456 or 00:01:23.456 or 01:23.456
  const clean = String(ts || "").trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 3) {
    const h = parseFloat(parts[0]) || 0;
    const m = parseFloat(parts[1]) || 0;
    const s = parseFloat(parts[2]) || 0;
    return Math.max(0, h * 3600 + m * 60 + s);
  }
  if (parts.length === 2) {
    const m = parseFloat(parts[0]) || 0;
    const s = parseFloat(parts[1]) || 0;
    return Math.max(0, m * 60 + s);
  }
  return 0;
}

export function formatSrtTimestamp(totalSeconds) {
  const totalMs = Math.max(0, Math.round((Number(totalSeconds) || 0) * 1000));
  const ms = totalMs % 1000;
  const secAll = Math.floor(totalMs / 1000);
  const s = secAll % 60;
  const minAll = Math.floor(secAll / 60);
  const m = minAll % 60;
  const h = Math.floor(minAll / 60);
  const pad2 = (n) => String(n).padStart(2, "0");
  const pad3 = (n) => String(n).padStart(3, "0");
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`;
}

const SRT_TIMESTAMP_LINE_RE =
  /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?(?:\s|$)/;
const SRT_PURE_INDEX_LINE_RE = /^\s*\d+\s*$/;
const PLACEHOLDER_SUBTITLE_RE =
  /^(?:\[(?:\.{2,}|…+|эх хадмал тодорхойгүй|unclear|inaudible|missing|\?+)\]|\?+)$/i;

/**
 * Split normalized SRT/VTT text into individual cue blocks by timestamp lines,
 * preserving every cue even when blank lines between consecutive cues are missing.
 */
export function splitRawSrtBlocks(normalizedText = "") {
  const text = String(normalizedText || "");
  if (!text.trim()) return [];
  const lines = text.split("\n");
  const tsIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (SRT_TIMESTAMP_LINE_RE.test(lines[i])) {
      tsIndices.push(i);
    }
  }
  if (tsIndices.length === 0) return [];

  const blockStarts = tsIndices.map((tsIdx, k) => {
    if (tsIdx === 0) return 0;
    const prevLine = lines[tsIdx - 1];
    if (!SRT_PURE_INDEX_LINE_RE.test(prevLine)) return tsIdx;
    if (k === 0) return tsIdx - 1;
    const prevTsIdx = tsIndices[k - 1];
    // Only treat lines[tsIdx - 1] as cue index if cue k-1 still has at least one body line before it
    if (tsIdx - 1 > prevTsIdx + 1) return tsIdx - 1;
    return tsIdx;
  });

  const blocks = [];
  for (let k = 0; k < tsIndices.length; k++) {
    const startIdx = blockStarts[k];
    const endIdx = k + 1 < tsIndices.length ? blockStarts[k + 1] : lines.length;
    const slice = lines.slice(startIdx, endIdx);
    while (slice.length > 0 && !slice[slice.length - 1].trim()) {
      slice.pop();
    }
    if (slice.length > 0) {
      blocks.push(slice.join("\n"));
    }
  }
  return blocks;
}

export function isPlaceholderSubtitleText(rawText = "") {
  const plain = String(rawText || "")
    .replace(/\{\\[^}]+\}/g, "")
    .replace(SUBTITLE_HTML_TAG_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return false;
  return PLACEHOLDER_SUBTITLE_RE.test(plain);
}

function estimateNaturalSpeechDuration(rawText = "") {
  const plain = String(rawText || "")
    .replace(/\{\\[^}]+\}/g, "")
    .replace(SUBTITLE_HTML_TAG_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain || PLACEHOLDER_SUBTITLE_RE.test(plain)) return 2.5;
  return Math.min(7.0, Math.max(2.8, Math.round((plain.length / 9.5 + 1.6) * 10) / 10));
}

function isCueProtectedFromLeadInTrim(rawText = "") {
  const plain = String(rawText || "")
    .replace(/\{\\[^}]+\}/g, "")
    .replace(SUBTITLE_HTML_TAG_RE, "")
    .trim();
  if (!plain) return true;
  if (/[♪♫]/.test(plain)) return true;
  const lines = plain
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length >= 2 && lines.filter((l) => DIALOGUE_LINE_START_RE.test(l)).length >= 2) {
    return true;
  }
  return false;
}

/**
 * Detect ASR/Whisper non-VAD stretched lead-in cues where `start` swallowed a long
 * silent intro/pause (e.g. `00:00:00,630 --> 00:00:25,250`) while `end` aligns with
 * when the spoken line actually finishes. Leaves normal human-timed subtitles untouched.
 */
export function detectStretchedAsrLeadIns(items = []) {
  const list = Array.isArray(items) ? items : [];
  const recommendations = new Map();
  if (list.length < 2) {
    return { isAsrChainedFile: false, zeroGapRatio: 0, recommendations };
  }

  const normalized = list.map((item) => {
    const start =
      item?.startStr !== undefined
        ? parseSrtTimestamp(item.startStr)
        : Number(item?.startSec ?? item?.start ?? 0);
    const end =
      item?.endStr !== undefined
        ? parseSrtTimestamp(item.endStr)
        : Number(item?.endSec ?? item?.end ?? 0);
    const text = String(item?.text || "");
    const plain = text
      .replace(/\{\\[^}]+\}/g, "")
      .replace(SUBTITLE_HTML_TAG_RE, "")
      .replace(/\s+/g, " ")
      .trim();
    const dur = Math.max(0, end - start);
    const cps = dur > 0 ? plain.length / dur : 999;
    const naturalDur = estimateNaturalSpeechDuration(text);
    const protectedCue = isCueProtectedFromLeadInTrim(text);
    return { start, end, dur, cps, naturalDur, protectedCue, plain };
  });

  let zeroGapCount = 0;
  let stretchedCandidateCount = 0;
  for (let i = 0; i < normalized.length; i++) {
    const cur = normalized[i];
    if (i > 0 && Math.abs(cur.start - normalized[i - 1].end) <= 0.05) {
      zeroGapCount++;
    }
    if (
      !cur.protectedCue &&
      cur.dur >= 8.0 &&
      cur.cps < 4.8 &&
      cur.dur > cur.naturalDur * 1.6
    ) {
      stretchedCandidateCount++;
    }
  }

  const zeroGapRatio = zeroGapCount / Math.max(1, normalized.length - 1);
  const isAsrChainedFile =
    normalized.length >= 10 && zeroGapRatio >= 0.65 && stretchedCandidateCount >= 3;

  for (let i = 0; i < normalized.length; i++) {
    const cur = normalized[i];
    if (cur.protectedCue) continue;

    const isExtremeOpeningLeadIn =
      i === 0 &&
      cur.start <= 1.5 &&
      cur.dur >= 12.0 &&
      cur.cps < 5.0 &&
      cur.dur > cur.naturalDur * 2.0;

    const gapBefore = i > 0 ? cur.start - normalized[i - 1].end : 0;
    const isChainedStretchedLeadIn =
      isAsrChainedFile &&
      cur.dur >= 8.0 &&
      cur.cps < 4.8 &&
      cur.dur > cur.naturalDur * 1.6 &&
      (i === 0 || gapBefore <= 0.15 || cur.dur >= 11.0);

    if (isExtremeOpeningLeadIn || isChainedStretchedLeadIn) {
      const suggestedStart = Math.min(
        cur.end - 1.2,
        Math.max(cur.start, Math.round((cur.end - cur.naturalDur) * 1000) / 1000),
      );
      const savedSec = Math.round((suggestedStart - cur.start) * 10) / 10;
      if (savedSec >= 2.0) {
        recommendations.set(i, {
          origStart: cur.start,
          suggestedStart,
          savedSec,
          dur: Math.round(cur.dur * 10) / 10,
        });
      }
    }
  }

  return { isAsrChainedFile, zeroGapRatio, recommendations };
}

/**
 * Find abnormally large silent gaps between consecutive subtitle cues where
 * dialogue may have been skipped by ASR/transcription.
 */
export function findSubtitleGaps(items = [], { minGapSec = 25 } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (list.length < 2) return [];
  const parsed = list
    .map((item, idx) => {
      const start =
        item?.startStr !== undefined
          ? parseSrtTimestamp(item.startStr)
          : Number(item?.startSec ?? item?.start ?? 0);
      const end =
        item?.endStr !== undefined
          ? parseSrtTimestamp(item.endStr)
          : Number(item?.endSec ?? item?.end ?? 0);
      return { idx, start, end };
    })
    .sort((a, b) => a.start - b.start);

  const gaps = [];
  let maxEndSoFar = parsed[0].end;
  let maxEndIdx = parsed[0].idx;
  for (let i = 1; i < parsed.length; i++) {
    const cur = parsed[i];
    const gapSec = cur.start - maxEndSoFar;
    if (gapSec >= minGapSec) {
      gaps.push({
        afterIndex: maxEndIdx,
        beforeIndex: cur.idx,
        startSec: maxEndSoFar,
        endSec: cur.start,
        gapSec: Math.round(gapSec * 10) / 10,
        startStr: formatSrtTimestamp(maxEndSoFar),
        endStr: formatSrtTimestamp(cur.start),
      });
    }
    if (cur.end > maxEndSoFar) {
      maxEndSoFar = cur.end;
      maxEndIdx = cur.idx;
    }
  }
  return gaps;
}

export function parseSrtBlocksDetailed(srtText) {
  if (!srtText) return [];
  const sourceText = isAssSubtitleText(srtText)
    ? convertAssToSrt(srtText)
    : srtText;
  const normalized = String(sourceText)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/^WEBVTT[^\n]*\n+/i, "");

  const rawBlocks = splitRawSrtBlocks(normalized);
  const blocks = [];

  for (const raw of rawBlocks) {
    const lines = raw
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;

    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;

    const [startRaw, endRaw] = lines[timeIdx].split("-->");
    if (!startRaw || !endRaw) continue;

    const startSec = parseSrtTimestamp(startRaw.trim());
    const endSec = Math.max(
      startSec,
      parseSrtTimestamp(endRaw.trim().split(/\s+/)[0]),
    );
    const startStr = formatSrtTimestamp(startSec);
    const endStr = formatSrtTimestamp(endSec);
    const text = lines
      .slice(timeIdx + 1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");

    if (text) {
      blocks.push({
        id: blocks.length + 1,
        startSec,
        endSec,
        startStr,
        endStr,
        timeLine: `${startStr} --> ${endStr}`,
        text,
      });
    }
  }

  return blocks;
}

export function buildSrtFromEditableBlocks(blocks = []) {
  const valid = (Array.isArray(blocks) ? blocks : []).filter(
    (b) => b && String(b.text || "").trim().length > 0,
  );
  if (valid.length === 0) return "";
  return (
    valid
      .map((b, idx) => {
        const startStr = b.startStr
          ? formatSrtTimestamp(parseSrtTimestamp(b.startStr))
          : formatSrtTimestamp(b.startSec ?? 0);
        const rawEnd = b.endStr
          ? parseSrtTimestamp(b.endStr)
          : Number(b.endSec ?? 0);
        const startSec = parseSrtTimestamp(startStr);
        const endStr = formatSrtTimestamp(Math.max(startSec, rawEnd));
        return `${idx + 1}\n${startStr} --> ${endStr}\n${String(b.text).trim()}`;
      })
      .join("\n\n") + "\n"
  );
}

export function shiftSrtBlocksTimestamps(blocks = [], offsetSeconds = 0) {
  const delta = Number(offsetSeconds) || 0;
  if (!Array.isArray(blocks)) return [];
  return blocks.map((b) => {
    const origStart =
      b.startStr !== undefined ? parseSrtTimestamp(b.startStr) : Number(b.startSec || 0);
    const origEnd =
      b.endStr !== undefined ? parseSrtTimestamp(b.endStr) : Number(b.endSec || 0);
    const duration = Math.max(0.05, origEnd - origStart);
    const nextStart = Math.max(0, origStart + delta);
    const nextEnd = Math.max(nextStart + duration, origEnd + delta);
    const startStr = formatSrtTimestamp(nextStart);
    const endStr = formatSrtTimestamp(nextEnd);
    return {
      ...b,
      startSec: nextStart,
      endSec: nextEnd,
      startStr,
      endStr,
      timeLine: `${startStr} --> ${endStr}`,
    };
  });
}

export function replaceTextInSrtBlocks(
  blocks = [],
  search = "",
  replacement = "",
  { caseSensitive = false } = {},
) {
  const needle = String(search || "");
  if (!needle || !Array.isArray(blocks)) {
    return { blocks: Array.isArray(blocks) ? blocks : [], replacedCount: 0, affectedCues: 0 };
  }
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(escaped, caseSensitive ? "g" : "gi");
  let replacedCount = 0;
  let affectedCues = 0;

  const nextBlocks = blocks.map((b) => {
    const origText = String(b?.text || "");
    const matches = origText.match(regex);
    if (!matches || matches.length === 0) return b;
    replacedCount += matches.length;
    affectedCues += 1;
    return {
      ...b,
      text: origText.replace(regex, replacement),
    };
  });

  return { blocks: nextBlocks, replacedCount, affectedCues };
}

function parseTimestamp(ts) {
  return parseSrtTimestamp(ts);
}

const DIALOGUE_LINE_START_RE = /^[-–—](?![-–—])\s*\S/;
const DIALOGUE_SLASH_SPLIT_RE =
  /(\s+\/\s*|([.!?…»"')\]])\/\s*)(?=[-–—](?![-–—])\s*[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[])/g;
const DIALOGUE_INLINE_DASHED_SPLIT_RE =
  /([.!?…»"')\]\u2014]|--)\s+([-–—](?![-–—])\s*(?=[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[]))/g;
const DIALOGUE_INLINE_PLAIN_SPLIT_RE =
  /([.!?…»"')\]\u2014]|--)\s+([-–](?![-–—])\s*(?=[А-ЯЁӨҮA-Z«"'(\[]))/g;
const DIALOGUE_DASH_PAD_RE = /^([-–—])(?=[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[])/;
const SENTENCE_END_PUNCT_RE = /[.!?…»"')\]\u2014]$/;
const UPPER_START_RE = /^[«"'(\[]?[А-ЯЁӨҮA-Z]/;
const SPEAKER_LABEL_RE =
  /^[А-ЯЁӨҮA-Z][а-яёөүa-zА-ЯЁӨҮA-Z-]{1,18}:\s+\S/;
const NAMEPLATE_LINE_RE =
  /^[А-ЯЁӨҮA-Z][а-яёөүa-z-]+(?:\s+[А-ЯЁӨҮA-Z][а-яёөүa-z-]+){1,2}$/;
const TIMECARD_LINE_RE =
  /^[А-ЯЁӨҮ0-9][а-яёөүА-ЯЁӨҮ0-9-]*(?:\s+[а-яёөүА-ЯЁӨҮ0-9-]+){0,3}\s+(?:өмнө|дараа|хойно)[.…!]*$/i;
const EPISODE_HEADER_RE = /^(?:№\s*\d+[.)\s]|Бүлэг\s+\d+|Анги\s+\d+)/i;
const LOWER_START_RE = /^[«"'(\[]?[а-яёөүa-z]/;
const SUBTITLE_HTML_TAG_RE =
  /<\/?(?:i|b|u|s|font|span|div|br|ruby|rt|rp|v|c)(?:\b[^>]*)?>/gi;
const MICRO_OVERLAP_THRESHOLD_SEC = 0.08;
const MIN_PRE_OVERLAP_VISIBLE_SEC = 0.4;

/**
 * Normalize two-speaker dialogue inside a single SRT/VTT cue so each speaker
 * starts on a separate line (e.g. "- А? - Б." or "- А. / - Б?" -> "- А?\n- Б."),
 * while keeping single-speaker multi-line sentences and titles intact.
 */
export function normalizeDialogueText(rawText) {
  if (!rawText) return "";
  const inputLines = String(rawText)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const outLines = [];
  for (const rawLine of inputLines) {
    const slashParts = rawLine
      .replace(DIALOGUE_SLASH_SPLIT_RE, (_m, _full, punct) =>
        punct ? `${punct}\n` : "\n",
      )
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    for (const part of slashParts) {
      const startsWithDash = DIALOGUE_LINE_START_RE.test(part);
      const splitPart = startsWithDash
        ? part.replace(DIALOGUE_INLINE_DASHED_SPLIT_RE, "$1\n$2")
        : part.replace(DIALOGUE_INLINE_PLAIN_SPLIT_RE, "$1\n$2");

      for (const s of splitPart.split("\n")) {
        const trimmed = s.trim();
        if (trimmed) outLines.push(trimmed);
      }
    }
  }

  const hasSpeakerTurnBreak = outLines.some(
    (l, idx) => idx > 0 && DIALOGUE_LINE_START_RE.test(l),
  );
  if (hasSpeakerTurnBreak) {
    return outLines
      .map((l) => l.replace(DIALOGUE_DASH_PAD_RE, "$1 "))
      .join("\n");
  }
  return outLines.join("\n");
}

function isSeparateTurnLine(prevLine, nextLine) {
  if (!prevLine || !nextLine) return false;
  if (DIALOGUE_LINE_START_RE.test(nextLine)) return true;
  if (SPEAKER_LABEL_RE.test(nextLine)) return true;
  if (SENTENCE_END_PUNCT_RE.test(prevLine) && UPPER_START_RE.test(nextLine)) {
    return true;
  }
  if (
    (NAMEPLATE_LINE_RE.test(prevLine) || TIMECARD_LINE_RE.test(prevLine)) &&
    UPPER_START_RE.test(nextLine)
  ) {
    return true;
  }
  return false;
}

/**
 * Split a subtitle cue into separate stacked turns when 2+ speakers, narrator +
 * character lines, or on-screen nameplates/timecards appear in the same cue.
 * Single-speaker wrapped continuations stay merged inside one pill.
 */
export function splitCueToSpeakerTurns(rawText) {
  const normalized = normalizeDialogueText(rawText);
  if (!normalized) return [];
  const lines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) return lines.length ? [lines[0]] : [];

  const turns = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    if (isSeparateTurnLine(lines[i - 1], lines[i])) {
      turns.push(lines[i]);
    } else {
      turns[turns.length - 1] += `\n${lines[i]}`;
    }
  }
  return turns;
}

/**
 * Return all subtitle cues active at `effectiveTime` (chronologically ordered
 * by start time so an earlier speaker stays on top while a simultaneous speaker
 * appears below). Deduplicates only identical ASS shadow-layer duplicates
 * (same text AND identical start/end within 50ms) so two speakers saying the
 * same word at overlapping times are never dropped.
 */
export function getActiveSubtitleCues(
  cues = [],
  effectiveTime = 0,
  { maxSimultaneous = 4 } = {},
) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const t = Number(effectiveTime) || 0;
  const matched = [];

  // Fast O(log N) binary-search path when cues are sorted by start time (true for all parsed SRT/VTT/ASS)
  const canUseBinary =
    cues.length >= 24 &&
    cues._sortedByStart !== false &&
    (cues._sortedByStart === true ||
      (cues[0]?.start <= cues[cues.length - 1]?.start &&
        cues[0]?.start <= cues[cues.length >> 1]?.start));

  if (canUseBinary) {
    // Upper bound: first index where cue.start > t
    let lo = 0;
    let hi = cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((cues[mid]?.start ?? Infinity) <= t) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    // Scan backwards from lo - 1 while cue could still overlap t (bounded by maxCueDuration)
    const maxSpan = Number(cues._maxCueDuration) || 45;
    for (let i = lo - 1; i >= 0; i--) {
      const c = cues[i];
      if (!c) continue;
      if (t - c.start > maxSpan && c.end <= t) break;
      const isActive =
        c.end > c.start
          ? t >= c.start && t < c.end
          : t >= c.start && t <= c.end;
      if (isActive) {
        matched.push({ cue: c, order: i });
      }
    }
  } else {
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (!c) continue;
      const isActive =
        c.end > c.start
          ? t >= c.start && t < c.end
          : t >= c.start && t <= c.end;
      if (isActive) {
        matched.push({ cue: c, order: i });
      }
    }
  }

  if (matched.length <= 1) {
    return matched.map((m) => m.cue);
  }

  matched.sort((a, b) => a.cue.start - b.cue.start || a.order - b.order);

  const deduped = [];
  for (const m of matched) {
    const key = String(m.cue.text || "").trim();
    if (!key) continue;
    const isShadowDuplicate = deduped.some(
      (prev) =>
        String(prev.text || "").trim() === key &&
        Math.abs(prev.start - m.cue.start) < 0.05 &&
        Math.abs(prev.end - m.cue.end) < 0.05,
    );
    if (isShadowDuplicate) continue;
    deduped.push(m.cue);
  }

  if (deduped.length > maxSimultaneous) {
    return deduped.slice(-maxSimultaneous);
  }
  return deduped;
}

/**
 * Build stacked visual pill entries from one or more active cues, splitting
 * multi-speaker dialogue lines into separate top-to-bottom pills and pairing
 * optional dual-language source cues cleanly.
 */
export function buildSubtitleDisplayItems(
  activeCues = [],
  activeSourceCues = [],
) {
  if (!Array.isArray(activeCues) || activeCues.length === 0) return [];

  const items = [];
  const seenIds = new Map();

  for (const cue of activeCues) {
    if (!cue?.text) continue;
    const turns = splitCueToSpeakerTurns(cue.text);
    const startKey = Number(cue.start || 0).toFixed(3);
    const endKey = Number(cue.end || 0).toFixed(3);

    turns.forEach((turnText, turnIdx) => {
      const cleanTurn = String(turnText || "").trim();
      if (!cleanTurn) return;

      const baseId = `${startKey}_${endKey}_${turnIdx}`;
      const dupCount = seenIds.get(baseId) || 0;
      seenIds.set(baseId, dupCount + 1);
      const id = dupCount > 0 ? `${baseId}_${dupCount}` : baseId;
      const itemObj = {
        id,
        text: cleanTurn,
        secondaryText: "",
      };
      if (cue.richText && turns.length === 1) {
        itemObj.richText = cue.richText;
      }
      if (cue.alignTop) {
        itemObj.alignTop = true;
      }
      items.push(itemObj);
    });
  }

  if (
    items.length > 0 &&
    Array.isArray(activeSourceCues) &&
    activeSourceCues.length > 0
  ) {
    const srcTurns = [];
    for (const srcCue of activeSourceCues) {
      if (!srcCue?.text) continue;
      for (const t of splitCueToSpeakerTurns(srcCue.text)) {
        const clean = String(t || "").trim();
        if (clean) srcTurns.push(clean);
      }
    }

    if (srcTurns.length === items.length) {
      for (let i = 0; i < items.length; i++) {
        items[i].secondaryText = srcTurns[i];
      }
    } else if (srcTurns.length > 0) {
      items[items.length - 1].secondaryText = srcTurns.join("\n");
    }
  }

  return items;
}

function isTopCaptionText(text) {
  const clean = String(text || "").trim();
  if (!clean || clean.includes("\n")) return false;
  if (NAMEPLATE_LINE_RE.test(clean)) return true;
  if (TIMECARD_LINE_RE.test(clean)) return true;
  if (EPISODE_HEADER_RE.test(clean)) return true;
  const upperCount = (clean.match(/[А-ЯЁӨҮA-Z]/g) || []).length;
  const lowerCount = (clean.match(/[а-яёөүa-z]/g) || []).length;
  if (upperCount >= 4 && lowerCount === 0) return true;
  return false;
}

function pickPrimaryBottomCueIndex(activeCues = []) {
  if (activeCues.length <= 1) return 0;

  const nonCaptionIdxs = [];
  for (let i = 0; i < activeCues.length; i++) {
    if (!isTopCaptionText(activeCues[i]?.text)) nonCaptionIdxs.push(i);
  }
  const candidates =
    nonCaptionIdxs.length > 0
      ? nonCaptionIdxs
      : activeCues.map((_, idx) => idx);

  let bestIdx = candidates[0];
  for (let k = 1; k < candidates.length; k++) {
    const idx = candidates[k];
    const best = activeCues[bestIdx];
    const cur = activeCues[idx];
    const bestLen = String(best.text || "").replace(/\s+/g, " ").trim().length;
    const curLen = String(cur.text || "").replace(/\s+/g, " ").trim().length;
    const bestDur = Math.max(
      0.1,
      Number(best.end || 0) - Number(best.start || 0),
    );
    const curDur = Math.max(0.1, Number(cur.end || 0) - Number(cur.start || 0));
    const overlapTail = Number(best.end || 0) - Number(cur.start || 0);

    const curMuchMoreSubstantial =
      (curLen >= bestLen * 1.6 && curDur >= bestDur * 0.8) ||
      (curDur >= bestDur * 1.45 && curLen >= bestLen * 1.1);
    const bestIsFadingTail =
      overlapTail <= 0.6 &&
      Number(cur.end || 0) > Number(best.end || 0) + 0.5 &&
      curLen >= bestLen * 0.8;

    if (curMuchMoreSubstantial || bestIsFadingTail) {
      bestIdx = idx;
    }
  }
  return bestIdx;
}

/**
 * Split active subtitle cues into `{ topItems, bottomItems }` so the MAIN
 * speaker ALWAYS stays at the bottom of the screen while background /
 * secondary simultaneous speakers and on-screen captions appear at the TOP:
 *
 * - 1 speaker (1 turn total): bottom only (`topItems: []`, `bottomItems: [item]`).
 * - 1 cue with 2+ turns:
 *   - If turn 0 is an on-screen nameplate/timecard/header or a lowercase
 *     continuation while turn 1 is a new uppercase utterance: turn 0 at TOP, turn 1+ at BOTTOM.
 *   - Otherwise (main speaker first, 2nd/background speaker second):
 *     main speaker (turn 0) at BOTTOM, secondary speaker (turn 1+) at TOP.
 * - 2+ simultaneous overlapping cues:
 *   - Primary/main dialogue cue (non-caption, longer/continuing floor holder) at BOTTOM,
 *     background/secondary/caption cue(s) at TOP.
 */
export function splitSubtitleSlots(activeCues = [], activeSourceCues = []) {
  if (!Array.isArray(activeCues) || activeCues.length === 0) {
    return { topItems: [], bottomItems: [] };
  }

  if (activeCues.length === 1) {
    const items = buildSubtitleDisplayItems(activeCues, activeSourceCues);
    if (items.length <= 1) {
      if (activeCues[0]?.alignTop && items.length === 1) {
        return { topItems: items, bottomItems: [] };
      }
      return { topItems: [], bottomItems: items };
    }
    const firstText = String(items[0]?.text || "").trim();
    const secondText = String(items[1]?.text || "").trim();
    const firstBelongsTop =
      (isTopCaptionText(firstText) && !isTopCaptionText(secondText)) ||
      (LOWER_START_RE.test(firstText) && UPPER_START_RE.test(secondText));

    const splitAt = Math.ceil(items.length / 2);
    if (firstBelongsTop) {
      return {
        topItems: items.slice(0, splitAt),
        bottomItems: items.slice(splitAt),
      };
    }
    return {
      bottomItems: items.slice(0, splitAt),
      topItems: items.slice(splitAt),
    };
  }

  // Respect explicit ASS {\an8}/top-aligned cues first
  const explicitTop = activeCues.filter((c) => c?.alignTop);
  const nonExplicitTop = activeCues.filter((c) => !c?.alignTop);
  if (explicitTop.length > 0 && nonExplicitTop.length > 0) {
    const bottomIdx = pickPrimaryBottomCueIndex(nonExplicitTop);
    const bottomCues = [nonExplicitTop[bottomIdx]];
    const topCues = [
      ...explicitTop,
      ...nonExplicitTop.filter((_, idx) => idx !== bottomIdx),
    ];
    const bottomItems = buildSubtitleDisplayItems(bottomCues, []);
    const topItems = buildSubtitleDisplayItems(topCues, []);
    return { topItems, bottomItems };
  }

  const bottomIdx = pickPrimaryBottomCueIndex(activeCues);
  const bottomCues = [activeCues[bottomIdx]];
  const topCues = activeCues.filter((_, idx) => idx !== bottomIdx);

  const bottomItems = buildSubtitleDisplayItems(bottomCues, []);
  const topItems = buildSubtitleDisplayItems(topCues, []);

  if (Array.isArray(activeSourceCues) && activeSourceCues.length > 0) {
    const srcTurns = [];
    for (const srcCue of activeSourceCues) {
      if (!srcCue?.text) continue;
      for (const t of splitCueToSpeakerTurns(srcCue.text)) {
        const clean = String(t || "").trim();
        if (clean) srcTurns.push(clean);
      }
    }
    const orderedItems = [...bottomItems, ...topItems];
    if (srcTurns.length === orderedItems.length) {
      for (let i = 0; i < orderedItems.length; i++) {
        orderedItems[i].secondaryText = srcTurns[i];
      }
    } else if (srcTurns.length > 0 && bottomItems.length > 0) {
      bottomItems[bottomItems.length - 1].secondaryText = srcTurns.join("\n");
    }
  }

  return { topItems, bottomItems };
}

const ASS_TOP_ALIGN_RE = /\{\\[^}]*\\?an[789]\b[^}]*\}/i;
const VTT_TOP_LINE_RE = /\bline:\s*(\d{1,2})%/i;
const RICH_INLINE_TAG_RE = /<\/?(?:i|b|u|font)(?:\b[^>]*)?>|\{\\(?:i1|b1|u1)\}/i;

export function parseSrtToCues(srtText) {
  if (!srtText) return [];
  const rawNorm = String(srtText)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const normalized = isAssSubtitleText(rawNorm)
    ? convertAssToSrt(rawNorm)
    : rawNorm;

  const blocks = splitRawSrtBlocks(normalized);
  const cues = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const [startRaw, endRaw] = timeLine.split("-->");
    if (!startRaw || !endRaw) continue;

    const start = parseTimestamp(startRaw.trim());
    let end = parseTimestamp(endRaw.trim().split(/\s+/)[0]);
    if (end < start && start - end <= 2) {
      end = start + 1.5;
    }

    const rawBodyLines = lines.slice(timeLineIdx + 1);
    const rawBodyJoined = rawBodyLines.join("\n");
    const vttLineMatch = timeLine.match(VTT_TOP_LINE_RE);
    const alignTop =
      ASS_TOP_ALIGN_RE.test(rawBodyJoined) ||
      (vttLineMatch ? Number(vttLineMatch[1]) <= 25 : false);
    const hasRich = RICH_INLINE_TAG_RE.test(rawBodyJoined);

    const textLines = rawBodyLines
      .map((l) =>
        l
          .replace(/\{\\[^}]+\}/g, "")
          .replace(SUBTITLE_HTML_TAG_RE, "")
          .trim(),
      )
      .filter(Boolean);

    if (textLines.length > 0 && end >= start) {
      const normalizedText = normalizeDialogueText(textLines.join("\n"));
      if (normalizedText) {
        const cueObj = {
          start,
          end,
          text: normalizedText,
        };
        if (alignTop) {
          cueObj.alignTop = true;
        }
        if (hasRich) {
          cueObj.richText = sanitizeRichSubtitleHtml(rawBodyJoined);
        }
        cues.push(cueObj);
      }
    }
  }

  // Protect viewers from ASR/Whisper non-VAD stretched lead-in cues (e.g. cue #1 spanning 00:00.63..00:25.25 across an intro logo)
  const { recommendations: stretchedLeadIns } = detectStretchedAsrLeadIns(cues);
  if (stretchedLeadIns.size > 0) {
    for (const [idx, rec] of stretchedLeadIns.entries()) {
      if (cues[idx]) {
        cues[idx].start = rec.suggestedStart;
      }
    }
  }

  // Trim only tiny back-to-back boundary rounding overlaps (<= 80ms) after the
  // preceding cue has already been visible for >= 400ms, so genuine simultaneous
  // multi-speaker overlaps and short overlapping interjections are never cut off.
  let isSorted = true;
  let maxDuration = 0;
  for (let i = 0; i < cues.length; i++) {
    const dur = Math.max(0, cues[i].end - cues[i].start);
    if (dur > maxDuration) maxDuration = dur;
    if (i < cues.length - 1) {
      if (cues[i].start > cues[i + 1].start) isSorted = false;
      const overlap = cues[i].end - cues[i + 1].start;
      const preOverlapVisible = cues[i + 1].start - cues[i].start;
      if (
        preOverlapVisible >= MIN_PRE_OVERLAP_VISIBLE_SEC &&
        overlap > 0 &&
        overlap <= MICRO_OVERLAP_THRESHOLD_SEC
      ) {
        cues[i].end = Math.max(cues[i].start, cues[i + 1].start);
      }
    }
  }

  // Attach non-enumerable index hints so binary search in getActiveSubtitleCues is exact & O(log N)
  Object.defineProperty(cues, "_sortedByStart", { value: isSorted, enumerable: false });
  Object.defineProperty(cues, "_maxCueDuration", {
    value: Math.max(10, Math.ceil(maxDuration) + 1),
    enumerable: false,
  });

  return cues;
}

export async function loadMongolSubtitleCues(key) {
  const txt = await loadMongolSubtitleText(key);
  if (!txt) return [];
  return parseSrtToCues(txt);
}

export async function downloadMongolSrt(key, fallbackName = null) {
  const txt = await loadMongolSubtitleText(key);
  if (!txt) return;
  const entry = memoryManifest[key];
  const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fallbackName || entry?.fileName || `${key}.mn.srt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Parse a user-entered playback timestamp like "09:53", "1:02:15", or "593"
 * into non-negative seconds, or return null if invalid.
 */
export function parseClockInput(rawInput) {
  const trimmed = String(rawInput ?? "").trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }
  const parts = trimmed.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  if (parts.some((p) => !/^\d+(?:\.\d+)?$/.test(p.trim()))) return null;
  const nums = parts.map((p) => Number(p.trim()));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (nums.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

function pickFinitePlayerNumber(candidates, { min = 0 } = {}) {
  for (const val of candidates) {
    let num = null;
    if (typeof val === "number") {
      num = val;
    } else if (typeof val === "string" && /^\d+(?:\.\d+)?$/.test(val.trim())) {
      num = Number(val.trim());
    }
    if (num !== null && Number.isFinite(num) && num >= min) {
      return num;
    }
  }
  return null;
}

/**
 * Normalize postMessage payloads from embedded iframe video players
 * (VidRift, Vidnest/Vidfast PLAYER_EVENT, JWPlayer, Plyr, etc.).
 */
export function parseIframePlayerMessage(rawData) {
  let data = rawData;
  if (!data) return null;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;

  const rawType = String(data.type || "").toLowerCase();
  const rawEvent = String(data?.data?.event || data.event || "").toLowerCase();
  const evtName =
    rawType === "player_event" || rawType === "media_event" || !rawType
      ? rawEvent || rawType
      : rawType;

  const duration = pickFinitePlayerNumber(
    [
      data.duration,
      data?.data?.duration,
      data?.detail?.duration,
      data?.info?.duration,
      data?.data?.progress?.duration,
    ],
    { min: Number.MIN_VALUE },
  );

  const currentTime = pickFinitePlayerNumber(
    [
      data.currentTime,
      data.time,
      data.position,
      data.elapsed,
      data?.data?.currentTime,
      data?.data?.time,
      data?.data?.position,
      data?.detail?.currentTime,
      data?.detail?.time,
      data?.info?.currentTime,
      evtName === "time" || evtName === "ontime" ? data.value : undefined,
    ],
    { min: 0 },
  );

  const rawState = String(
    data.state || data?.data?.state || "",
  ).toLowerCase();

  let paused = null;
  if (typeof data.paused === "boolean") {
    paused = data.paused;
  } else if (typeof data?.data?.paused === "boolean") {
    paused = data.data.paused;
  } else if (
    evtName === "vidrift:unpaused" ||
    evtName === "vidrift:progress" ||
    evtName.includes("unpause") ||
    evtName.includes("playing") ||
    evtName === "play" ||
    rawState === "playing"
  ) {
    paused = false;
  } else if (
    evtName.includes("timeupdate") ||
    evtName === "time" ||
    evtName === "ontime"
  ) {
    if (currentTime !== null && currentTime > 0) {
      paused = false;
    }
  } else if (
    evtName === "vidrift:paused" ||
    evtName === "pause" ||
    evtName === "paused" ||
    evtName === "ended" ||
    evtName === "complete" ||
    rawState === "paused"
  ) {
    paused = true;
  }

  return {
    evtName,
    rawType,
    rawData: data,
    duration,
    currentTime,
    paused,
  };
}

const NATIVE_LANG_KEYWORDS = {
  ko: ["korean", "한국어", "kor", "ko"],
  ja: ["japanese", "日本語", "jpn", "ja", "sub", "subbed"],
  zh: ["chinese", "mandarin", "cantonese", "中文", "zho", "chi", "zh", "cn"],
  cn: ["chinese", "mandarin", "cantonese", "中文", "zho", "chi", "zh", "cn"],
  en: ["english", "eng", "en"],
  tr: ["turkish", "türkçe", "turkce", "tur", "tr"],
  th: ["thai", "ไทย", "tha", "th"],
  es: ["spanish", "español", "espanol", "spa", "es"],
  fr: ["french", "français", "francais", "fra", "fr"],
  de: ["german", "deutsch", "deu", "ger", "de"],
  ru: ["russian", "русский", "rus", "ru"],
  hi: ["hindi", "हिन्दी", "hin", "hi"],
  it: ["italian", "italiano", "ita", "it"],
  pt: ["portuguese", "português", "portugues", "por", "pt"],
  vi: ["vietnamese", "tiếng việt", "vie", "vi"],
  id: ["indonesian", "bahasa", "ind", "id"],
  pl: ["polish", "polski", "pol", "pl"],
};

function labelMatchesKeyword(label, keyword) {
  const cleanLabel = String(label || "").toLowerCase();
  const cleanKey = String(keyword || "").toLowerCase().trim();
  if (!cleanLabel || !cleanKey) return false;
  const escaped = cleanKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i");
  return re.test(cleanLabel);
}

function getLanguageKeywords(originalLang) {
  const code = String(originalLang || "").toLowerCase().trim().split("-")[0];
  if (!code) return [];
  const list = [...(NATIVE_LANG_KEYWORDS[code] || [code])];
  try {
    if (typeof Intl !== "undefined" && Intl.DisplayNames) {
      const displayName = new Intl.DisplayNames(["en"], {
        type: "language",
        fallback: "none",
      }).of(code);
      if (displayName) {
        const lower = displayName.toLowerCase();
        if (!list.includes(lower)) list.push(lower);
      }
    }
  } catch {}
  return list;
}

/**
 * Inspects a `vidrift:state` payload and returns a `vidrift:set` command if
 * VidRift has auto-selected an English/foreign dub server, source, or audio
 * track instead of the title's original/native language.
 */
export function resolveVidriftNativeAudioCommand(
  stateData,
  {
    originalLang = "",
    dubMode = "sub",
    serverCorrected = false,
    sourceCorrected = false,
    audioCorrected = false,
  } = {},
) {
  if (!stateData || typeof stateData !== "object" || dubMode === "dub") {
    return null;
  }

  const langKeywords = getLanguageKeywords(originalLang);
  const matchesNative = (label) => {
    if (!label) return false;
    if (labelMatchesKeyword(label, "original")) return true;
    return langKeywords.some((kw) => labelMatchesKeyword(label, kw));
  };

  // 1. If VidRift landed on the "animedub" (English Dub) server, switch to Orion or Anime (Sub)
  const currentServer = String(stateData.server || "").toLowerCase();
  if (!serverCorrected && currentServer === "animedub") {
    const servers = Array.isArray(stateData.servers) ? stateData.servers : [];
    const usable = servers.filter(
      (s) =>
        s &&
        String(s.value || "").toLowerCase() !== "animedub" &&
        String(s.state || "").toLowerCase() !== "failed",
    );
    const preferredServer =
      usable.find((s) => String(s.value || "").toLowerCase() === "orion") ||
      usable.find((s) => String(s.value || "").toLowerCase() === "anime") ||
      usable[0];
    if (preferredServer?.value) {
      return {
        kind: "server",
        command: { type: "vidrift:set", server: String(preferredServer.value) },
      };
    }
  }

  // 2. If VidRift's active provider has multiple sources (e.g. Orion · Original vs Orion · English),
  // select the Original / native source instead of a remembered foreign dub.
  const sources = Array.isArray(stateData.sources) ? stateData.sources : [];
  if (!sourceCorrected && sources.length > 1 && stateData.source !== undefined) {
    const currentSrcStr = String(stateData.source);
    const activeSource = sources.find((s) => String(s?.value) === currentSrcStr);
    const activeIsNative = activeSource && matchesNative(activeSource.label);
    if (!activeIsNative) {
      const nativeSource =
        sources.find((s) => labelMatchesKeyword(s?.label, "original")) ||
        sources.find((s) => matchesNative(s?.label));
      if (nativeSource && String(nativeSource.value) !== currentSrcStr) {
        return {
          kind: "source",
          command: { type: "vidrift:set", source: String(nativeSource.value) },
        };
      }
    }
  }

  // 3. If the stream exposes multiple audio tracks (e.g. Korean/Japanese/Original vs English/Hindi),
  // select the native/original audio track.
  const audios = Array.isArray(stateData.audios) ? stateData.audios : [];
  if (!audioCorrected && audios.length > 1 && stateData.audio !== undefined) {
    const currentAudioStr = String(stateData.audio);
    const activeAudio = audios.find((a) => String(a?.value) === currentAudioStr);
    const activeIsNative = activeAudio && matchesNative(activeAudio.label);
    if (!activeIsNative) {
      const inStreamNative =
        audios.find(
          (a) =>
            !String(a?.label || "").includes("·") &&
            (labelMatchesKeyword(a?.label, "original") || matchesNative(a?.label)),
        ) ||
        audios.find((a) => labelMatchesKeyword(a?.label, "original")) ||
        audios.find((a) => matchesNative(a?.label));
      if (inStreamNative && String(inStreamNative.value) !== currentAudioStr) {
        return {
          kind: "audio",
          command: { type: "vidrift:set", audio: String(inStreamNative.value) },
        };
      }
    }
  }

  return null;
}

const SUBTITLE_OFF_TOKENS = new Set([
  "off",
  "none",
  "disabled",
  "disable",
  "false",
  "-1",
  "",
]);

function isSubtitleOffValue(rawValue, offValue = "off") {
  if (rawValue === null || rawValue === undefined || rawValue === false) {
    return true;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (SUBTITLE_OFF_TOKENS.has(normalized)) return true;
  if (offValue && normalized === String(offValue).trim().toLowerCase()) {
    return true;
  }
  return false;
}

/**
 * Inspects a `vidrift:state` payload to determine whether VidRift's built-in
 * subtitle track is currently active and returns the exact `vidrift:set`
 * command needed to disable it (or confirms that it is already off).
 */
export function evaluateVidriftSubtitleState(stateData) {
  if (!stateData || typeof stateData !== "object") {
    return { confirmedOff: false, command: null };
  }

  const subtitlesList = Array.isArray(stateData.subtitles)
    ? stateData.subtitles
    : [];

  const offOption = subtitlesList.find((item) => {
    if (!item || typeof item !== "object") return false;
    const val = String(item.value ?? item.id ?? "").trim().toLowerCase();
    const label = String(item.label ?? item.name ?? "").trim().toLowerCase();
    return (
      val === "off" ||
      val === "-1" ||
      val === "none" ||
      /^(off|none|disabled|унтраах)$/i.test(label)
    );
  });
  const offValue =
    offOption && (offOption.value !== undefined || offOption.id !== undefined)
      ? String(offOption.value ?? offOption.id)
      : "off";

  const hasSubtitleProp = Object.prototype.hasOwnProperty.call(
    stateData,
    "subtitle",
  );
  if (hasSubtitleProp) {
    const raw = stateData.subtitle;
    const extracted =
      raw && typeof raw === "object"
        ? (raw.value ?? raw.id ?? raw.lang ?? raw.code ?? raw.label)
        : raw;
    if (!isSubtitleOffValue(extracted, offValue)) {
      return {
        confirmedOff: false,
        command: { type: "vidrift:set", subtitle: offValue },
      };
    }
  }

  // Fallback: detect active/selected entry inside `subtitles` array even when top-level `subtitle` is absent
  const activeEntry = subtitlesList.find(
    (item) =>
      item &&
      typeof item === "object" &&
      (item.active === true || item.selected === true),
  );
  if (activeEntry) {
    const activeVal = activeEntry.value ?? activeEntry.id ?? activeEntry.label;
    if (!isSubtitleOffValue(activeVal, offValue)) {
      return {
        confirmedOff: false,
        command: { type: "vidrift:set", subtitle: offValue },
      };
    }
    return { confirmedOff: true, command: null };
  }

  if (hasSubtitleProp) {
    return { confirmedOff: true, command: null };
  }

  return { confirmedOff: false, command: null };
}

// ═══════════════════════════════════════════════════════════════════════════
// WORLD-CLASS SUBTITLE ENGINE: ASS/SSA, RICH MARKUP, NETFLIX QC & PREFERENCES
// ═══════════════════════════════════════════════════════════════════════════

export function isAssSubtitleText(rawText = "") {
  const s = String(rawText || "");
  return (
    /\[Events\]/i.test(s) &&
    /^Dialogue:\s*/im.test(s) &&
    !s.includes("-->")
  );
}

function parseAssTimestamp(raw = "") {
  const m = String(raw || "")
    .trim()
    .match(/^(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})$/);
  if (!m) return 0;
  const h = Number(m[1]) || 0;
  const min = Number(m[2]) || 0;
  const sec = Number(m[3]) || 0;
  const fracStr = m[4];
  const frac =
    fracStr.length === 2
      ? Number(fracStr) / 100
      : fracStr.length === 1
        ? Number(fracStr) / 10
        : Number(fracStr) / 1000;
  return Math.max(0, h * 3600 + min * 60 + sec + frac);
}

/**
 * Convert SubStation Alpha (.ass / .ssa) files cleanly into SRT while preserving
 * top-alignment ({\an8}) and italics/bold ({\i1}/{\b1}) tags.
 */
export function convertAssToSrt(assText = "") {
  if (!assText) return "";
  const lines = String(assText)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n");

  let inEvents = false;
  let formatCols = ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"];
  const cues = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^\[Events\]/i.test(line)) {
      inEvents = true;
      continue;
    }
    if (/^\[[^\]]+\]$/.test(line)) {
      inEvents = false;
      continue;
    }
    if (!inEvents) continue;

    if (/^Format:/i.test(line)) {
      formatCols = line
        .slice(7)
        .split(",")
        .map((c) => c.trim().toLowerCase());
      continue;
    }

    if (!/^Dialogue:/i.test(line)) continue;
    const body = line.slice(9).trim();
    const textColIdx = Math.max(
      formatCols.indexOf("text"),
      formatCols.length - 1,
    );
    const parts = [];
    let cursor = 0;
    for (let i = 0; i < textColIdx; i++) {
      const comma = body.indexOf(",", cursor);
      if (comma === -1) break;
      parts.push(body.slice(cursor, comma).trim());
      cursor = comma + 1;
    }
    parts.push(body.slice(cursor));

    const startIdx = Math.max(0, formatCols.indexOf("start"));
    const endIdx = Math.max(1, formatCols.indexOf("end"));
    const startSec = parseAssTimestamp(parts[startIdx] || parts[1]);
    const endSec = parseAssTimestamp(parts[endIdx] || parts[2]);
    let rawDialogue = String(parts[parts.length - 1] || "");

    // Skip ASS vector drawing commands ({\p1}...{\p0})
    if (/\{\\[^}]*\\?p[1-9]\b[^}]*\}/i.test(rawDialogue)) continue;

    const hasTopTag = /\{\\[^}]*\\?an[789]\b[^}]*\}/i.test(rawDialogue);
    rawDialogue = rawDialogue
      .replace(/\\N|\\n/g, "\n")
      .replace(/\\h/g, " ")
      .replace(/\{\\i1\}/gi, "<i>")
      .replace(/\{\\i0\}/gi, "</i>")
      .replace(/\{\\b1\}/gi, "<b>")
      .replace(/\{\\b0\}/gi, "</b>")
      .replace(/\{\\u1\}/gi, "<u>")
      .replace(/\{\\u0\}/gi, "</u>")
      .replace(/\{\\[^}]+\}/g, "")
      .trim();

    if (!rawDialogue || endSec < startSec) continue;
    if (hasTopTag) {
      rawDialogue = `{\\an8}${rawDialogue}`;
    }
    cues.push({ startSec, endSec, text: rawDialogue });
  }

  cues.sort((a, b) => a.startSec - b.startSec);
  if (cues.length === 0) return "";
  return (
    cues
      .map(
        (c, i) =>
          `${i + 1}\n${formatSrtTimestamp(c.startSec)} --> ${formatSrtTimestamp(c.endSec)}\n${c.text}`,
      )
      .join("\n\n") + "\n"
  );
}

const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const NAMED_SAFE_COLORS = {
  white: "#ffffff",
  yellow: "#ffd54f",
  gold: "#ffd54f",
  cyan: "#7dd3fc",
  aqua: "#7dd3fc",
  pink: "#fda4af",
  red: "#fb7185",
  green: "#86efac",
  lime: "#86efac",
  orange: "#fdba74",
};

function normalizeSafeSubtitleColor(raw = "") {
  const clean = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (SAFE_HEX_COLOR_RE.test(clean)) return clean;
  return NAMED_SAFE_COLORS[clean.toLowerCase()] || null;
}

export function sanitizeRichSubtitleHtml(raw = "") {
  return String(raw || "")
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/\{\\i1\}/gi, "<i>")
    .replace(/\{\\i0\}/gi, "</i>")
    .replace(/\{\\b1\}/gi, "<b>")
    .replace(/\{\\b0\}/gi, "</b>")
    .replace(/\{\\u1\}/gi, "<u>")
    .replace(/\{\\u0\}/gi, "</u>")
    .replace(/\{\\[^}]+\}/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .trim();
}

/**
 * Safely tokenize subtitle text containing <i>, <b>, <u>, <font color="...">
 * into structured React-renderable spans (zero dangerouslySetInnerHTML).
 */
export function parseRichSubtitleSegments(raw = "") {
  const input = sanitizeRichSubtitleHtml(raw);
  if (!input) return [];

  const tokenRe = /(<\/?(?:i|b|u|font)(?:\s+[^>]*)?>)/gi;
  const parts = input.split(tokenRe);
  const segments = [];
  let italic = 0;
  let bold = 0;
  let underline = 0;
  const colorStack = [];

  for (const part of parts) {
    if (!part) continue;
    const tagMatch = part.match(/^<(\/?)(i|b|u|font)(?:\s+([^>]*))?>$/i);
    if (tagMatch) {
      const closing = tagMatch[1] === "/";
      const tag = tagMatch[2].toLowerCase();
      const attrs = tagMatch[3] || "";
      if (tag === "i") italic = closing ? Math.max(0, italic - 1) : italic + 1;
      else if (tag === "b") bold = closing ? Math.max(0, bold - 1) : bold + 1;
      else if (tag === "u") underline = closing ? Math.max(0, underline - 1) : underline + 1;
      else if (tag === "font") {
        if (closing) {
          colorStack.pop();
        } else {
          const colorMatch = attrs.match(/color\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i);
          const safeColor = colorMatch ? normalizeSafeSubtitleColor(colorMatch[1]) : null;
          colorStack.push(safeColor);
        }
      }
      continue;
    }

    const cleanedText = part.replace(SUBTITLE_HTML_TAG_RE, "");
    if (!cleanedText) continue;
    segments.push({
      text: cleanedText,
      italic: italic > 0,
      bold: bold > 0,
      underline: underline > 0,
      color: colorStack.length > 0 ? colorStack[colorStack.length - 1] : null,
    });
  }

  return segments;
}

/**
 * Analyze a single SRT block against Netflix CPL (<=42 chars/line), CPS (<=20 chars/sec),
 * stretched ASR lead-in, and placeholder/missing-text readability rules.
 */
export function analyzeSubtitleBlockQuality(block, { stretchedInfo = null } = {}) {
  const text = String(block?.text || "").trim();
  const plain = text.replace(/\{\\[^}]+\}/g, "").replace(SUBTITLE_HTML_TAG_RE, "");
  const lines = plain.split("\n").map((l) => l.trim()).filter(Boolean);
  const start =
    block?.startStr !== undefined
      ? parseSrtTimestamp(block.startStr)
      : Number(block?.startSec || 0);
  const end =
    block?.endStr !== undefined
      ? parseSrtTimestamp(block.endStr)
      : Number(block?.endSec || 0);
  const duration = Math.max(0.05, end - start);
  const charCount = plain.replace(/\s+/g, " ").trim().length;
  const maxLineLen = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const cps = Number((charCount / duration).toFixed(1));
  const issues = [];
  if (maxLineLen > 42) issues.push("long_line");
  if (lines.length > 2) issues.push("too_many_lines");
  if (cps > 22) issues.push("fast_cps");
  if (duration < 0.8 && charCount > 4) issues.push("too_short");
  if (isPlaceholderSubtitleText(plain)) issues.push("placeholder");
  if (
    stretchedInfo ||
    (!isCueProtectedFromLeadInTrim(text) && duration >= 12 && cps < 4.5)
  ) {
    issues.push("stretched_start");
  }

  return {
    duration: Number(duration.toFixed(2)),
    charCount,
    lineCount: lines.length,
    maxLineLen,
    cps,
    issues,
    stretchedInfo: stretchedInfo || null,
  };
}

function balanceSingleSubtitleLine(line, maxChars = 42) {
  const clean = String(line || "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .trim();
  if (clean.length <= maxChars) return clean;
  const words = clean.split(" ");
  if (words.length <= 2) return clean;

  // Pick a balanced pyramid split close to midpoint so neither line has an orphan word
  const mid = clean.length / 2;
  let bestIdx = -1;
  let bestScore = Infinity;
  let running = 0;

  for (let i = 0; i < words.length - 1; i++) {
    running += (i > 0 ? 1 : 0) + words[i].length;
    const leftLen = running;
    const rightLen = clean.length - running - 1;
    // Slightly favor bottom-heavy pyramid (leftLen <= rightLen) and penalize single-word orphans
    const orphanPenalty = i === words.length - 2 && words[words.length - 1].length <= 4 ? 14 : 0;
    const overflowPenalty =
      (leftLen > maxChars ? (leftLen - maxChars) * 3 : 0) +
      (rightLen > maxChars ? (rightLen - maxChars) * 3 : 0);
    const balanceDiff = Math.abs(leftLen - mid) + (leftLen > rightLen ? 1.5 : 0);
    const score = balanceDiff + orphanPenalty + overflowPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return clean;
  return `${words.slice(0, bestIdx + 1).join(" ")}\n${words.slice(bestIdx + 1).join(" ")}`;
}

/**
 * Auto-polish SRT blocks to Netflix-grade readability:
 * - Balanced 2-line wrapping (<= 42 CPL) for non-dialogue single lines
 * - Clean stray whitespace & punctuation spacing
 * - Extend ultra-short blink cues (<0.85s) up to 1.0s without colliding with next cue
 * - Close micro-overlaps (<= 80ms)
 */
export function polishSrtBlocksNetflixQc(
  blocks = [],
  { maxCharsPerLine = 42, minDurationSec = 0.9 } = {},
) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { blocks: [], fixedTextCount: 0, fixedTimingCount: 0, fixedLeadInCount: 0 };
  }

  let fixedTextCount = 0;
  let fixedTimingCount = 0;
  let fixedLeadInCount = 0;

  const cloned = blocks.map((b) => {
    const startSec =
      b.startStr !== undefined ? parseSrtTimestamp(b.startStr) : Number(b.startSec || 0);
    const endSec =
      b.endStr !== undefined ? parseSrtTimestamp(b.endStr) : Number(b.endSec || 0);
    return { ...b, startSec, endSec };
  });

  // Detect and trim ASR/Whisper stretched lead-in start timestamps before line polish
  const { recommendations: stretchedLeadIns } = detectStretchedAsrLeadIns(cloned);

  for (let i = 0; i < cloned.length; i++) {
    const cur = cloned[i];
    const origText = String(cur.text || "").trim();
    const rawLines = origText.split("\n").map((l) => l.trim()).filter(Boolean);
    const hasDialogueDash = rawLines.some((l) => DIALOGUE_LINE_START_RE.test(l));
    const hasTags = /<[^>]+>|\{\\[^}]+\}/.test(origText);

    let nextText = origText;
    if (!hasDialogueDash && !hasTags) {
      const joined = rawLines.join(" ").replace(/\s+/g, " ").replace(/\s+([,.!?;:])/g, "$1").trim();
      if (joined.length > maxCharsPerLine) {
        nextText = balanceSingleSubtitleLine(joined, maxCharsPerLine);
      } else if (rawLines.length > 2) {
        nextText = balanceSingleSubtitleLine(joined, maxCharsPerLine);
      } else {
        nextText = rawLines
          .map((l) => l.replace(/\s+/g, " ").replace(/\s+([,.!?;:])/g, "$1").trim())
          .join("\n");
      }
    }
    if (nextText !== origText) {
      cur.text = nextText;
      fixedTextCount += 1;
    }

    // Timing QC: trim stretched ASR lead-ins, extend ultra-short blinks & fix micro-overlaps
    const nextBlock = cloned[i + 1];
    const origStart = cur.startSec;
    const origEnd = cur.endSec;
    const stretchedRec = stretchedLeadIns.get(i);
    if (stretchedRec && stretchedRec.suggestedStart > cur.startSec) {
      cur.startSec = stretchedRec.suggestedStart;
      fixedLeadInCount += 1;
    }
    const dur = cur.endSec - cur.startSec;
    if (dur < minDurationSec && cur.text.length >= 4) {
      const targetEnd = cur.startSec + minDurationSec;
      const capEnd = nextBlock ? Math.max(cur.endSec, nextBlock.startSec - 0.05) : targetEnd;
      if (capEnd > cur.endSec + 0.03) {
        cur.endSec = Math.min(targetEnd, capEnd);
      }
    }
    if (nextBlock) {
      const overlap = cur.endSec - nextBlock.startSec;
      if (overlap > 0 && overlap <= MICRO_OVERLAP_THRESHOLD_SEC && nextBlock.startSec - cur.startSec >= 0.4) {
        cur.endSec = nextBlock.startSec;
      }
    }
    if (
      Math.abs(cur.endSec - origEnd) > 0.005 ||
      Math.abs(cur.startSec - origStart) > 0.005
    ) {
      fixedTimingCount += 1;
    }

    cur.startStr = formatSrtTimestamp(cur.startSec);
    cur.endStr = formatSrtTimestamp(cur.endSec);
    cur.timeLine = `${cur.startStr} --> ${cur.endStr}`;
  }

  return { blocks: cloned, fixedTextCount, fixedTimingCount, fixedLeadInCount };
}

/**
 * Find the best cue to replay when the user clicks "Replay Last Line" (or presses R).
 */
export function findReplayCueIndex(cues = [], effectiveTime = 0) {
  if (!Array.isArray(cues) || cues.length === 0) return -1;
  const t = Number(effectiveTime) || 0;
  let candidate = -1;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (!c) continue;
    if (c.start <= t + 0.15) {
      candidate = i;
    } else {
      break;
    }
  }
  // If we're barely 0.6s into the current cue, jump back one cue so pressing Replay twice steps back
  if (candidate > 0 && t - cues[candidate].start < 0.6 && t - cues[candidate - 1].end < 8) {
    return candidate - 1;
  }
  return candidate;
}

// ── Subtitle Visual Preferences & Per-Episode Sync Offset Storage ───────────

export const SUBTITLE_PREFS_STORAGE_KEY = "subtitleCinemaPrefs_v2";
const SUBTITLE_OFFSET_MAP_KEY = "subtitleEpisodeOffsets_v1";

export const SUBTITLE_FONT_FAMILIES = [
  { id: "sans", label: "Орчин үе", css: "var(--font-body), 'Inter', 'Noto Sans', system-ui, sans-serif" },
  { id: "rounded", label: "Бөөрөнхий", css: "'Nunito', 'SF Pro Rounded', ui-rounded, 'Noto Sans', system-ui, sans-serif" },
  { id: "display", label: "Кино", css: "'Oswald', 'Inter', 'Noto Sans', sans-serif" },
  { id: "serif", label: "Сонгодог", css: "Georgia, 'Noto Serif', 'Times New Roman', serif" },
];

export const SUBTITLE_COLOR_SWATCHES = [
  { id: "#ffffff", label: "Цагаан" },
  { id: "#ffd54f", label: "Кино шар" },
  { id: "#7dd3fc", label: "Цэнхэр" },
  { id: "#fda4af", label: "Ягаан" },
  { id: "#86efac", label: "Ногоон" },
];

export const SUBTITLE_STYLE_PRESETS = [
  {
    id: "netflix",
    label: "🎬 Netflix",
    prefs: {
      fontSize: "md",
      color: "#ffffff",
      fontFamily: "display",
      edgeStyle: "outline",
      bgOpacity: 0,
      bottomOffset: 0,
    },
  },
  {
    id: "anime_yellow",
    label: "⚡ Анимэ Шар",
    prefs: {
      fontSize: "md",
      color: "#ffd54f",
      fontFamily: "sans",
      edgeStyle: "outline",
      bgOpacity: 0,
      bottomOffset: 0,
    },
  },
  {
    id: "apple_tv",
    label: "🍎 Apple TV+",
    prefs: {
      fontSize: "md",
      color: "#ffffff",
      fontFamily: "rounded",
      edgeStyle: "shadow",
      bgOpacity: 55,
      bottomOffset: 0,
    },
  },
  {
    id: "glass",
    label: "🧊 Шилэн",
    prefs: {
      fontSize: "md",
      color: "#ffffff",
      fontFamily: "sans",
      edgeStyle: "shadow",
      bgOpacity: 72,
      bottomOffset: 0,
    },
  },
  {
    id: "cinema_box",
    label: "⬛ Тод хар",
    prefs: {
      fontSize: "lg",
      color: "#ffffff",
      fontFamily: "sans",
      edgeStyle: "shadow",
      bgOpacity: 92,
      bottomOffset: 0,
    },
  },
];

export const DEFAULT_SUBTITLE_PREFS = {
  fontSize: "md", // "sm" | "md" | "lg" | "xl"
  color: "#ffffff",
  fontFamily: "display",
  edgeStyle: "outline", // "shadow" | "outline" | "none"
  bgOpacity: 0, // 0..100
  bottomOffset: 0, // 0..22 (%)
};

export function loadSubtitlePrefs() {
  const saved = storage.get(SUBTITLE_PREFS_STORAGE_KEY);
  if (saved && typeof saved === "object") {
    return {
      fontSize: ["sm", "md", "lg", "xl"].includes(saved.fontSize)
        ? saved.fontSize
        : DEFAULT_SUBTITLE_PREFS.fontSize,
      color: normalizeSafeSubtitleColor(saved.color) || DEFAULT_SUBTITLE_PREFS.color,
      fontFamily: SUBTITLE_FONT_FAMILIES.some((f) => f.id === saved.fontFamily)
        ? saved.fontFamily
        : DEFAULT_SUBTITLE_PREFS.fontFamily,
      edgeStyle: ["shadow", "outline", "none"].includes(saved.edgeStyle)
        ? saved.edgeStyle
        : DEFAULT_SUBTITLE_PREFS.edgeStyle,
      bgOpacity: Math.max(0, Math.min(100, Number(saved.bgOpacity ?? DEFAULT_SUBTITLE_PREFS.bgOpacity))),
      bottomOffset: Math.max(0, Math.min(22, Number(saved.bottomOffset ?? DEFAULT_SUBTITLE_PREFS.bottomOffset))),
    };
  }
  // Gracefully preserve legacy fontSize while adopting Cinema (display) + Netflix defaults
  const legacySize = storage.get("subFontSize");
  return {
    ...DEFAULT_SUBTITLE_PREFS,
    fontSize: ["sm", "md", "lg", "xl"].includes(legacySize)
      ? legacySize
      : DEFAULT_SUBTITLE_PREFS.fontSize,
  };
}

export function saveSubtitlePrefs(prefs) {
  const clean = {
    ...DEFAULT_SUBTITLE_PREFS,
    ...(prefs || {}),
    bgOpacity: Math.max(0, Math.min(100, Number(prefs?.bgOpacity ?? DEFAULT_SUBTITLE_PREFS.bgOpacity))),
    bottomOffset: Math.max(0, Math.min(22, Number(prefs?.bottomOffset ?? DEFAULT_SUBTITLE_PREFS.bottomOffset))),
  };
  storage.set(SUBTITLE_PREFS_STORAGE_KEY, clean);
  // Keep legacy keys in sync
  storage.set("subFontSize", clean.fontSize === "xl" ? "lg" : clean.fontSize);
  storage.set(
    "subBgStyle",
    clean.bgOpacity <= 5 ? "transparent" : clean.bgOpacity >= 90 ? "solid" : "dark",
  );
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(
        new CustomEvent("streambert:subtitle-prefs-changed", { detail: clean }),
      );
    } catch {}
  }
  return clean;
}

const MAX_SYNC_OFFSET_SEC = 600;

export function clampSyncOffsetSec(offsetSec) {
  const val = Number(offsetSec);
  if (!Number.isFinite(val)) return 0;
  return Math.max(
    -MAX_SYNC_OFFSET_SEC,
    Math.min(MAX_SYNC_OFFSET_SEC, Math.round(val * 10) / 10),
  );
}

/**
 * Computes the overlay offsetSec needed so that a subtitle cue starting at
 * `cueStartSec` appears right now at `videoCurrentTimeSec`.
 * Since `effectiveTime = currentTime + offsetSec`, we need `offsetSec = cueStartSec - videoCurrentTimeSec`.
 */
export function computeSyncOffsetForCue(cueStartSec, videoCurrentTimeSec) {
  const cueT = Number(cueStartSec);
  const vidT = Number(videoCurrentTimeSec);
  if (!Number.isFinite(cueT) || !Number.isFinite(vidT)) return 0;
  return clampSyncOffsetSec(cueT - vidT);
}

/**
 * Permanently bakes a live overlay `offsetSec` into raw SRT text so that
 * playback with `offsetSec = 0` shows cues at the exact same video moments.
 * Because `effectiveTime = videoTime + offsetSec`, each SRT timestamp shifts by `-offsetSec`.
 */
export function bakeSubtitleOffsetToSrt(srtText, offsetSec) {
  const cleanOffset = clampSyncOffsetSec(offsetSec);
  if (!srtText || cleanOffset === 0) return String(srtText || "");
  const blocks = parseSrtBlocksDetailed(srtText);
  if (blocks.length === 0) return String(srtText || "");
  const shifted = shiftSrtBlocksTimestamps(blocks, -cleanOffset);
  return buildSrtFromEditableBlocks(shifted);
}

export function loadEpisodeSyncOffset(subKey) {
  if (!subKey) return 0;
  const map = storage.get(SUBTITLE_OFFSET_MAP_KEY);
  const val = Number(map?.[subKey]);
  return Number.isFinite(val) ? clampSyncOffsetSec(val) : 0;
}

export function saveEpisodeSyncOffset(subKey, offsetSec) {
  if (!subKey) return;
  const map = { ...(storage.get(SUBTITLE_OFFSET_MAP_KEY) || {}) };
  const clean = clampSyncOffsetSec(offsetSec);
  if (clean === 0) {
    delete map[subKey];
  } else {
    map[subKey] = clean;
  }
  // Cap stored keys to prevent unbounded growth
  const keys = Object.keys(map);
  if (keys.length > 200) {
    for (const k of keys.slice(0, keys.length - 200)) delete map[k];
  }
  storage.set(SUBTITLE_OFFSET_MAP_KEY, map);
}

export function getSubtitleFontCss(fontId = "sans") {
  return (
    SUBTITLE_FONT_FAMILIES.find((f) => f.id === fontId)?.css ||
    SUBTITLE_FONT_FAMILIES[0].css
  );
}

export function getSubtitleEdgeShadowCss(edgeStyle = "shadow") {
  if (edgeStyle === "outline") {
    return "0 1px 2px #000, 0 -1px 2px #000, 1px 0 2px #000, -1px 0 2px #000, 1px 1px 2px #000, -1px -1px 2px #000, 1px -1px 2px #000, -1px 1px 2px #000, 0 3px 8px rgba(0, 0, 0, 0.85)";
  }
  if (edgeStyle === "none") {
    return "none";
  }
  return "0 1px 3px rgba(0, 0, 0, 0.96), 0 2px 8px rgba(0, 0, 0, 0.84), 0 0 14px rgba(0, 0, 0, 0.5)";
}

export const DEFAULT_NATIVE_VTT_BOTTOM_LINE = 84;

/**
 * Compute WebVTT `line:<pct>%` for native iOS/Safari fullscreen bottom cues so
 * captions sit comfortably above the bottom edge/home indicator instead of 100%.
 */
export function computeNativeVttBottomLine(bottomOffset = 0) {
  const offset = Math.max(0, Math.min(22, Number(bottomOffset) || 0));
  return Math.max(64, Math.min(86, Math.round(DEFAULT_NATIVE_VTT_BOTTOM_LINE - offset * 0.75)));
}

/**
 * Generate dynamic `video::cue` + WebKit caption backdrop CSS so iOS/Safari native
 * fullscreen captions match the configured default/custom style (including removing
 * WebKit's default dark translucent rounded box when bgOpacity is 0).
 */
export function buildNativeCueStyleCss(prefs = DEFAULT_SUBTITLE_PREFS) {
  const color = normalizeSafeSubtitleColor(prefs?.color) || DEFAULT_SUBTITLE_PREFS.color;
  const opacity =
    Math.max(0, Math.min(100, Number(prefs?.bgOpacity ?? DEFAULT_SUBTITLE_PREFS.bgOpacity))) / 100;
  const isTransparent = opacity <= 0.02;
  const fontCss = getSubtitleFontCss(prefs?.fontFamily || DEFAULT_SUBTITLE_PREFS.fontFamily);
  const edgeStyle = ["shadow", "outline", "none"].includes(prefs?.edgeStyle)
    ? prefs.edgeStyle
    : DEFAULT_SUBTITLE_PREFS.edgeStyle;
  const shadow = getSubtitleEdgeShadowCss(edgeStyle);
  const sizePct =
    prefs?.fontSize === "sm"
      ? "88%"
      : prefs?.fontSize === "lg"
        ? "116%"
        : prefs?.fontSize === "xl"
          ? "134%"
          : "100%";
  const strokeDecl =
    edgeStyle === "outline"
      ? " paint-order: stroke fill; -webkit-text-stroke: 0.14em rgba(0, 0, 0, 0.95);"
      : " -webkit-text-stroke: 0px transparent;";
  const bgRgba = `rgba(6, 6, 10, ${opacity.toFixed(2)})`;
  const cueBgCss = isTransparent
    ? `background: transparent !important; background-color: ${bgRgba} !important;`
    : `background: transparent !important; background-color: transparent !important;`;
  const backdropCss = isTransparent
    ? `background: transparent !important; background-color: ${bgRgba} !important; border-radius: 0 !important; padding: 0 !important; box-shadow: none !important;`
    : `background-color: ${bgRgba} !important; border-radius: 7px !important; padding: 0.14em 0.45em !important; border: 1px solid rgba(255, 255, 255, ${(opacity * 0.16).toFixed(2)}) !important;`;

  return [
    `video::cue { color: ${color} !important; ${cueBgCss} font-family: ${fontCss} !important; font-weight: 600 !important; font-size: ${sizePct} !important; line-height: 1.35 !important; text-shadow: ${shadow} !important;${strokeDecl} }`,
    `video::-webkit-media-text-track-display-backdrop { ${backdropCss} }`,
    `video::-webkit-media-text-track-display { background: transparent !important; background-color: transparent !important; }`,
    `video::-webkit-media-text-track-container { background: transparent !important; overflow: visible !important; }`,
  ].join("\n");
}
