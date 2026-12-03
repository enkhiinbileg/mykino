import {
  getSubKey,
  loadMongolSubtitleText,
  loadSourceSubtitleText,
} from "./mongolSubtitles";
import { fetchSourceSubtitle } from "./aiSubtitleTranslator";
import { fetchImdbId } from "./api";

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32Bytes(u8) {
  let crc = 0xffffffff;
  for (let i = 0; i < u8.length; i++) {
    crc = CRC32_TABLE[(crc ^ u8[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function sanitizeFileNameSegment(raw, fallback = "subtitle") {
  const cleaned = String(raw ?? "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

function pad2(n) {
  return String(Math.max(0, Number(n) || 0)).padStart(2, "0");
}

export function buildEpisodeSrtFilename({
  title = "",
  mediaType = "tv",
  season = 1,
  episode = 1,
  langTag = "mn",
} = {}) {
  const safeTitle = sanitizeFileNameSegment(title, mediaType === "tv" ? "series" : "movie");
  const safeLang = sanitizeFileNameSegment(langTag, "mn").toLowerCase();
  if (mediaType === "tv") {
    return `${safeTitle} - S${pad2(season)}E${pad2(episode)}.${safeLang}.srt`;
  }
  return `${safeTitle}.${safeLang}.srt`;
}

export function buildSrtFolderName({
  title = "",
  mediaType = "tv",
  season = null,
  scope = "season",
  langTag = "mn",
} = {}) {
  const safeTitle = sanitizeFileNameSegment(title, "UZVERSE");
  const tag = String(langTag || "mn").toUpperCase();
  if (mediaType !== "tv") {
    return sanitizeFileNameSegment(`${safeTitle} (${tag} SRT)`, "SRT");
  }
  if (scope === "all" || season === null || season === undefined) {
    return sanitizeFileNameSegment(`${safeTitle} - All (${tag} SRT)`, "SRT");
  }
  return sanitizeFileNameSegment(`${safeTitle} - S${pad2(season)} (${tag} SRT)`, "SRT");
}

function getDosTimeDate(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Build an uncompressed (Store, method 0) PKZIP archive as a Uint8Array.
 * Sets UTF-8 flag (0x0800) so Mongolian Cyrillic folder & file names extract
 * cleanly on Windows, macOS, Linux, Android, and iOS.
 */
export function buildZipUint8Array(files = [], { rootFolder = "" } = {}) {
  const encoder = new TextEncoder();
  const safeRoot = rootFolder ? sanitizeFileNameSegment(rootFolder, "subtitles") : "";
  const { dosTime, dosDate } = getDosTimeDate();
  const usedNames = new Set();

  const prepared = [];
  for (const item of files) {
    if (!item || !item.name) continue;
    const baseName = sanitizeFileNameSegment(item.name, "subtitle.srt");
    let uniqueName = baseName;
    let suffix = 2;
    while (usedNames.has(uniqueName.toLowerCase())) {
      const dotIdx = baseName.lastIndexOf(".");
      uniqueName =
        dotIdx > 0
          ? `${baseName.slice(0, dotIdx)}_${suffix}${baseName.slice(dotIdx)}`
          : `${baseName}_${suffix}`;
      suffix++;
    }
    usedNames.add(uniqueName.toLowerCase());

    const fullPath = safeRoot ? `${safeRoot}/${uniqueName}` : uniqueName;
    const nameBytes = encoder.encode(fullPath);
    const dataBytes =
      item.content instanceof Uint8Array
        ? item.content
        : encoder.encode(String(item.content ?? ""));
    const crc = crc32Bytes(dataBytes);
    prepared.push({ nameBytes, dataBytes, crc });
  }

  let localTotal = 0;
  let centralTotal = 0;
  for (const f of prepared) {
    localTotal += 30 + f.nameBytes.length + f.dataBytes.length;
    centralTotal += 46 + f.nameBytes.length;
  }

  const totalSize = localTotal + centralTotal + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  const offsets = [];

  let cursor = 0;
  // Local file headers + file data
  for (const f of prepared) {
    offsets.push(cursor);
    view.setUint32(cursor, 0x04034b50, true); // Local file header signature
    view.setUint16(cursor + 4, 20, true); // Version needed (2.0)
    view.setUint16(cursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 8, 0, true); // Compression method 0 (Store)
    view.setUint16(cursor + 10, dosTime, true);
    view.setUint16(cursor + 12, dosDate, true);
    view.setUint32(cursor + 14, f.crc, true);
    view.setUint32(cursor + 18, f.dataBytes.length, true); // Compressed size
    view.setUint32(cursor + 22, f.dataBytes.length, true); // Uncompressed size
    view.setUint16(cursor + 26, f.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true); // Extra field length
    out.set(f.nameBytes, cursor + 30);
    out.set(f.dataBytes, cursor + 30 + f.nameBytes.length);
    cursor += 30 + f.nameBytes.length + f.dataBytes.length;
  }

  const centralOffset = cursor;
  // Central directory headers
  for (let i = 0; i < prepared.length; i++) {
    const f = prepared[i];
    view.setUint32(cursor, 0x02014b50, true); // Central dir signature
    view.setUint16(cursor + 4, 20, true); // Version made by
    view.setUint16(cursor + 6, 20, true); // Version needed
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 10, 0, true); // Compression method 0 (Store)
    view.setUint16(cursor + 12, dosTime, true);
    view.setUint16(cursor + 14, dosDate, true);
    view.setUint32(cursor + 16, f.crc, true);
    view.setUint32(cursor + 20, f.dataBytes.length, true);
    view.setUint32(cursor + 24, f.dataBytes.length, true);
    view.setUint16(cursor + 28, f.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // Extra len
    view.setUint16(cursor + 32, 0, true); // Comment len
    view.setUint16(cursor + 34, 0, true); // Disk number
    view.setUint16(cursor + 36, 0, true); // Internal attrs
    view.setUint32(cursor + 38, 0, true); // External attrs
    view.setUint32(cursor + 42, offsets[i], true); // Relative offset of local header
    out.set(f.nameBytes, cursor + 46);
    cursor += 46 + f.nameBytes.length;
  }

  // End of central directory record (EOCD)
  view.setUint32(cursor, 0x06054b50, true);
  view.setUint16(cursor + 4, 0, true); // Disk number
  view.setUint16(cursor + 6, 0, true); // Start disk
  view.setUint16(cursor + 8, prepared.length, true); // Entries on disk
  view.setUint16(cursor + 10, prepared.length, true); // Total entries
  view.setUint32(cursor + 12, centralTotal, true); // Central dir size
  view.setUint32(cursor + 16, centralOffset, true); // Central dir offset
  view.setUint16(cursor + 20, 0, true); // Comment length

  return out;
}

export function buildZipBlob(files = [], { rootFolder = "" } = {}) {
  const u8 = buildZipUint8Array(files, { rootFolder });
  return new Blob([u8], { type: "application/zip" });
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, 1500);
}

export function supportsDirectFolderSave() {
  return (
    typeof window !== "undefined" &&
    typeof window.showDirectoryPicker === "function"
  );
}

export async function resolveEpisodeSrtContent({
  tmdbId,
  imdbId = "",
  mediaType = "tv",
  season = null,
  episode = null,
  subKey = "",
  sourceMode = "mn", // "mn" | "source" | "mn_or_source"
  sourceLang = "en",
  signal,
} = {}) {
  const key =
    subKey ||
    (mediaType === "tv"
      ? getSubKey("tv", tmdbId, season, episode)
      : getSubKey("movie", tmdbId));

  if (sourceMode === "mn" || sourceMode === "mn_or_source") {
    const mnText = await loadMongolSubtitleText(key);
    if (mnText && mnText.includes("-->")) {
      return { content: mnText, langTag: "mn", origin: "mongol" };
    }
    if (sourceMode === "mn") {
      return null;
    }
  }

  if (signal?.aborted) {
    throw new DOMException("Цуцлагдлаа", "AbortError");
  }

  // Check cached original source SRT first when English/default is requested
  if (sourceLang === "en") {
    const cachedSrc = await loadSourceSubtitleText(key);
    if (cachedSrc && cachedSrc.includes("-->")) {
      return { content: cachedSrc, langTag: "en", origin: "cached_source" };
    }
  }

  // Live fetch source SRT by TMDB / IMDb ID
  try {
    const fetched = await fetchSourceSubtitle({
      tmdbId,
      imdbId,
      mediaType,
      season: mediaType === "tv" ? season : null,
      episode: mediaType === "tv" ? episode : null,
      language: sourceLang || "en",
      signal,
    });
    if (fetched?.srtContent && fetched.srtContent.includes("-->")) {
      const langTag = String(fetched.language || sourceLang || "en")
        .slice(0, 5)
        .toLowerCase();
      return { content: fetched.srtContent, langTag, origin: "remote_source" };
    }
  } catch (err) {
    if (signal?.aborted || err?.name === "AbortError") throw err;
  }

  // Last fallback: cached source if another language failed
  if (sourceLang !== "en") {
    const cachedSrc = await loadSourceSubtitleText(key);
    if (cachedSrc && cachedSrc.includes("-->")) {
      return { content: cachedSrc, langTag: "src", origin: "cached_source" };
    }
  }

  return null;
}

export async function downloadSingleEpisodeSrt({
  tmdbId,
  imdbId = "",
  tmdbApiKey = "",
  title = "",
  mediaType = "tv",
  season = 1,
  episode = 1,
  subKey = "",
  sourceMode = "mn",
  sourceLang = "en",
  signal,
} = {}) {
  let resolvedImdb = imdbId;
  if (!resolvedImdb && sourceMode !== "mn" && tmdbId && tmdbApiKey) {
    try {
      resolvedImdb = (await fetchImdbId(mediaType, tmdbId, tmdbApiKey)) || "";
    } catch {}
  }

  const found = await resolveEpisodeSrtContent({
    tmdbId,
    imdbId: resolvedImdb,
    mediaType,
    season,
    episode,
    subKey,
    sourceMode,
    sourceLang,
    signal,
  });

  if (!found?.content) {
    return {
      ok: false,
      error:
        sourceMode === "mn"
          ? "Энэ ангийн Монгол .SRT хадмал хараахан байхгүй байна."
          : "Энэ ангийн .SRT хадмал олдсонгүй.",
    };
  }

  const fileName = buildEpisodeSrtFilename({
    title,
    mediaType,
    season,
    episode,
    langTag: found.langTag,
  });
  const blob = new Blob([found.content], { type: "text/plain;charset=utf-8" });
  triggerBlobDownload(blob, fileName);
  return { ok: true, fileName, langTag: found.langTag, origin: found.origin };
}

export async function downloadBatchEpisodesSrt({
  tmdbId,
  imdbId = "",
  tmdbApiKey = "",
  title = "",
  mediaType = "tv",
  season = null,
  scope = "season",
  targets = [],
  sourceMode = "mn",
  sourceLang = "en",
  deliveryMode = "zip", // "zip" | "folder"
  directoryHandle = null,
  concurrency = 3,
  onProgress,
  signal,
} = {}) {
  const list = Array.isArray(targets) ? targets : [];
  const total = list.length;
  if (total === 0) {
    return { ok: false, total: 0, downloaded: 0, missing: 0, error: "Татах анги олдсонгүй." };
  }

  let resolvedImdb = imdbId;
  if (!resolvedImdb && sourceMode !== "mn" && tmdbId && tmdbApiKey) {
    try {
      resolvedImdb = (await fetchImdbId(mediaType, tmdbId, tmdbApiKey)) || "";
    } catch {}
  }

  const langLabel =
    sourceMode === "mn"
      ? "mn"
      : sourceMode === "source"
        ? sourceLang || "en"
        : "srt";
  const folderName = buildSrtFolderName({
    title,
    mediaType,
    season,
    scope,
    langTag: langLabel,
  });

  let targetSubDir = null;
  let actualDelivery = deliveryMode;
  if (deliveryMode === "folder" && directoryHandle) {
    try {
      targetSubDir = await directoryHandle.getDirectoryHandle(folderName, {
        create: true,
      });
    } catch {
      actualDelivery = "zip";
      targetSubDir = null;
    }
  } else {
    actualDelivery = "zip";
  }

  const results = new Array(total).fill(null);
  const missingLabels = [];
  let completed = 0;
  let foundCount = 0;
  let nextIdx = 0;

  const workerCount = Math.min(Math.max(1, Number(concurrency) || 3), total);

  const runWorker = async () => {
    while (nextIdx < total) {
      if (signal?.aborted) {
        throw new DOMException("Таталтыг зогсоолоо", "AbortError");
      }
      const idx = nextIdx++;
      const target = list[idx];
      const epLabel =
        target.label ||
        (mediaType === "tv" ? `S${target.season}E${target.episode}` : "Кино");

      onProgress?.({
        completed,
        total,
        found: foundCount,
        missing: missingLabels.length,
        currentLabel: epLabel,
      });

      const resolved = await resolveEpisodeSrtContent({
        tmdbId,
        imdbId: resolvedImdb,
        mediaType,
        season: target.season,
        episode: target.episode,
        subKey: target.subKey,
        sourceMode,
        sourceLang,
        signal,
      });

      if (resolved?.content) {
        const fileName = buildEpisodeSrtFilename({
          title,
          mediaType,
          season: target.season,
          episode: target.episode,
          langTag: resolved.langTag,
        });
        results[idx] = { name: fileName, content: resolved.content };
        foundCount++;

        if (actualDelivery === "folder" && targetSubDir) {
          try {
            const fh = await targetSubDir.getFileHandle(fileName, { create: true });
            const writable = await fh.createWritable();
            await writable.write(resolved.content);
            await writable.close();
          } catch {
            // If writing a file fails, switch to zip fallback at the end
            actualDelivery = "zip";
          }
        }
      } else {
        missingLabels.push(epLabel);
      }

      completed++;
      onProgress?.({
        completed,
        total,
        found: foundCount,
        missing: missingLabels.length,
        currentLabel: epLabel,
      });
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  const validFiles = results.filter(Boolean);
  if (validFiles.length === 0) {
    return {
      ok: false,
      total,
      downloaded: 0,
      missing: total,
      missingLabels,
      folderName,
      deliveryMode: actualDelivery,
      error:
        sourceMode === "mn"
          ? "Сонгосон ангиудад орчуулсан Монгол .SRT хадмал алга байна."
          : "Сонгосон ангиудад .SRT хадмал олдсонгүй.",
    };
  }

  let zipFileName = null;
  if (actualDelivery === "zip") {
    zipFileName = `${folderName}.zip`;
    const zipBlob = buildZipBlob(validFiles, { rootFolder: folderName });
    triggerBlobDownload(zipBlob, zipFileName);
  }

  return {
    ok: true,
    total,
    downloaded: validFiles.length,
    missing: missingLabels.length,
    missingLabels,
    folderName,
    zipFileName,
    deliveryMode: actualDelivery,
  };
}
