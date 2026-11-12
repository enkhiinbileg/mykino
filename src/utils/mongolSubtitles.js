import { storage } from "./storage";
import { getSupabase } from "./supabase";

const MANIFEST_STORAGE_KEY = "mongolSubsManifest";
const INLINE_SRT_PREFIX = "mongolSrt_";

let memoryManifest = storage.get(MANIFEST_STORAGE_KEY) || {};

export async function pushLocalSubtitlesToSupabase() {
  const sb = getSupabase();
  if (!sb) return { ok: false, count: 0 };

  const keys = Object.keys(memoryManifest);
  if (keys.length === 0) return { ok: true, count: 0 };

  let pushed = 0;
  for (const key of keys) {
    const meta = memoryManifest[key];
    if (!meta) continue;
    let srtContent = null;
    try {
      srtContent = localStorage.getItem(INLINE_SRT_PREFIX + key);
    } catch {}
    if (!srtContent || !srtContent.includes("-->")) {
      const url = meta.srtUrl || `/subtitles/${key}.srt`;
      try {
        const res = await fetch(`${url}?t=${meta.updatedAt || Date.now()}`);
        if (res.ok) {
          const txt = await res.text();
          if (
            txt &&
            txt.includes("-->") &&
            !/^\s*<!doctype/i.test(txt) &&
            !/^\s*<html/i.test(txt)
          ) {
            srtContent = txt;
          }
        }
      } catch {}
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

export async function syncMongolSubsManifest() {
  // 1. Sync from local Vite server if available
  try {
    const r = await fetch("/api/subtitles/manifest");
    if (r.ok) {
      const serverManifest = await r.json();
      if (serverManifest && typeof serverManifest === "object") {
        memoryManifest = { ...memoryManifest, ...serverManifest };
      }
    }
  } catch {}

  // 2. Sync from Supabase streambert_subtitles table
  const sb = getSupabase();
  if (sb) {
    try {
      const { data, error } = await sb
        .from("streambert_subtitles")
        .select("sub_key, file_name, title, srt_url, updated_at");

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
          memoryManifest = { ...memoryManifest, ...remoteManifest };
        }
      }
    } catch {}
  }

  storage.set(MANIFEST_STORAGE_KEY, memoryManifest);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("streambert:mongol-subs-changed"));
  }
  return memoryManifest;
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

export function getMongolSubsManifest() {
  return memoryManifest;
}

export function getMongolSubtitleEntry(key) {
  return memoryManifest[key] || null;
}

export function hasMongolSubtitle(key) {
  return !!memoryManifest[key];
}

// Read file with UTF-8 first; if replacement characters appear, fallback to windows-1251 (common for Mongolian Cyrillic SRTs)
export async function readSrtFileText(file) {
  const buffer = await file.arrayBuffer();
  const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
  const utf8Text = utf8Decoder.decode(buffer);
  if (utf8Text.includes("\uFFFD")) {
    try {
      const win1251Decoder = new TextDecoder("windows-1251");
      return win1251Decoder.decode(buffer);
    } catch {
      return utf8Text;
    }
  }
  return utf8Text;
}

export async function uploadMongolSrtText({
  key,
  srtContent,
  fileName = "",
  title = "",
}) {
  const finalFileName = fileName || `${key}.mn.srt`;
  const updatedAt = Date.now();

  // Save in localStorage as immediate fallback
  try {
    localStorage.setItem(INLINE_SRT_PREFIX + key, srtContent);
  } catch {
    // ignore quota errors
  }

  let serverEntry = null;
  try {
    const res = await fetch("/api/subtitles/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key,
        fileName: finalFileName,
        title,
        srtContent,
      }),
    });
    const data = await res.json();
    if (data?.ok && data.entry) {
      serverEntry = data.entry;
    }
  } catch {
    // fallback to local/Supabase entry
  }

  // Upsert into Supabase streambert_subtitles table
  const sb = getSupabase();
  if (sb) {
    try {
      await sb.from("streambert_subtitles").upsert(
        {
          sub_key: key,
          file_name: finalFileName,
          title: title || "",
          srt_content: srtContent,
          srt_url: serverEntry?.srtUrl || `/subtitles/${key}.srt`,
          updated_at: updatedAt,
        },
        { onConflict: "sub_key" },
      );
    } catch {}
  }

  const entry = serverEntry || {
    key,
    fileName: finalFileName,
    title,
    updatedAt,
    srtUrl: `/subtitles/${key}.srt`,
    vttUrl: `/subtitles/${key}.vtt`,
  };

  memoryManifest = { ...memoryManifest, [key]: entry };
  storage.set(MANIFEST_STORAGE_KEY, memoryManifest);
  window.dispatchEvent(new CustomEvent("streambert:mongol-subs-changed"));
  return entry;
}

export async function uploadMongolSrtFile({ key, file, title = "" }) {
  const srtContent = await readSrtFileText(file);
  const fileName = file.name || `${key}.srt`;
  return uploadMongolSrtText({ key, srtContent, fileName, title });
}

export async function deleteMongolSubtitle(key) {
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

export async function loadMongolSubtitleText(key) {
  try {
    const inline = localStorage.getItem(INLINE_SRT_PREFIX + key);
    if (inline && inline.includes("-->")) return inline;
  } catch {}

  // Fetch directly from Supabase if configured
  const sb = getSupabase();
  if (sb) {
    try {
      const { data, error } = await sb
        .from("streambert_subtitles")
        .select("srt_content, file_name, title, updated_at")
        .eq("sub_key", key)
        .maybeSingle();

      if (!error && data?.srt_content && data.srt_content.includes("-->")) {
        try {
          localStorage.setItem(INLINE_SRT_PREFIX + key, data.srt_content);
        } catch {}
        if (!memoryManifest[key]) {
          memoryManifest = {
            ...memoryManifest,
            [key]: {
              key,
              fileName: data.file_name || `${key}.srt`,
              title: data.title || "",
              updatedAt: Number(data.updated_at) || Date.now(),
              srtUrl: `/subtitles/${key}.srt`,
            },
          };
          storage.set(MANIFEST_STORAGE_KEY, memoryManifest);
        }
        return data.srt_content;
      }
    } catch {}
  }

  if (!memoryManifest[key]) {
    await syncMongolSubsManifest();
  }

  const entry = memoryManifest[key];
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

function parseTimestamp(ts) {
  // Matches 00:01:23,456 or 00:01:23.456 or 01:23.456
  const clean = ts.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 3) {
    const h = parseFloat(parts[0]) || 0;
    const m = parseFloat(parts[1]) || 0;
    const s = parseFloat(parts[2]) || 0;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = parseFloat(parts[0]) || 0;
    const s = parseFloat(parts[1]) || 0;
    return m * 60 + s;
  }
  return 0;
}

export function parseSrtToCues(srtText) {
  if (!srtText) return [];
  const normalized = srtText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const blocks = normalized.split(/\n\s*\n/);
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
    const end = parseTimestamp(endRaw.trim().split(/\s+/)[0]);
    const textLines = lines
      .slice(timeLineIdx + 1)
      .map((l) => l.replace(/<[^>]+>/g, ""))
      .filter(Boolean);

    if (textLines.length > 0 && end >= start) {
      cues.push({
        start,
        end,
        text: textLines.join("\n"),
      });
    }
  }

  // Prevent sequential cues from overlapping each other
  for (let i = 0; i < cues.length - 1; i++) {
    if (cues[i + 1].start > cues[i].start && cues[i].end >= cues[i + 1].start) {
      cues[i].end = Math.max(cues[i].start, cues[i + 1].start - 0.02);
    }
  }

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
