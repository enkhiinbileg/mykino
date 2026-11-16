import { getSupabase } from "./supabase";

const DB_NAME = "streambert_media_cache";
const DB_VERSION = 1;
const STORE_SUBTITLES = "subtitles";
const STORE_POSTERS = "posters";

const memoryFallback = {
  [STORE_SUBTITLES]: new Map(),
  [STORE_POSTERS]: new Map(),
};

let dbPromise = null;

function openMediaDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve(val);
    };
    const guard = setTimeout(() => finish(null), 4000);
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SUBTITLES)) {
          db.createObjectStore(STORE_SUBTITLES);
        }
        if (!db.objectStoreNames.contains(STORE_POSTERS)) {
          db.createObjectStore(STORE_POSTERS);
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });

  return dbPromise;
}

export async function idbGet(storeName, key) {
  if (!key) return null;
  const db = await openMediaDb();
  if (!db) {
    return memoryFallback[storeName]?.get(key) ?? null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () =>
        resolve(req.result ?? memoryFallback[storeName]?.get(key) ?? null);
      req.onerror = () => resolve(memoryFallback[storeName]?.get(key) ?? null);
    } catch {
      resolve(memoryFallback[storeName]?.get(key) ?? null);
    }
  });
}

export async function idbSet(storeName, key, value) {
  if (!key) return false;
  memoryFallback[storeName]?.set(key, value);
  const db = await openMediaDb();
  if (!db) return true;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDelete(storeName, key) {
  if (!key) return false;
  memoryFallback[storeName]?.delete(key);
  const db = await openMediaDb();
  if (!db) return true;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export const MEDIA_STORES = {
  SUBTITLES: STORE_SUBTITLES,
  POSTERS: STORE_POSTERS,
};

/**
 * Upload subtitle SRT text to the Supabase `subtitles` Storage bucket when available.
 * Returns public HTTPS URL or null if storage bucket is unavailable / unauthorized.
 */
export async function uploadSubtitleToSupabaseStorage(key, srtContent) {
  const sb = getSupabase();
  if (!sb || !key || !srtContent) return null;
  try {
    const safePath = `${String(key).replace(/[^a-zA-Z0-9._-]/g, "_")}.srt`;
    const blob = new Blob([srtContent], { type: "text/plain;charset=utf-8" });
    const { error } = await sb.storage
      .from("subtitles")
      .upload(safePath, blob, {
        upsert: true,
        contentType: "text/plain;charset=utf-8",
        cacheControl: "3600",
      });
    if (error) return null;
    const { data } = sb.storage.from("subtitles").getPublicUrl(safePath);
    return data?.publicUrl || null;
  } catch {
    return null;
  }
}

/**
 * Convert an inline base64 data URL image to a Blob and upload to Supabase `posters` bucket.
 * Returns public HTTPS URL or null cleanly without throwing.
 */
export async function uploadPosterDataUrlToSupabaseStorage(
  itemKey,
  dataUrl,
  kind = "poster",
) {
  const sb = getSupabase();
  if (!sb || !itemKey || !dataUrl || !String(dataUrl).startsWith("data:")) {
    return null;
  }
  try {
    const match = String(dataUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return null;
    const mimeType = match[1];
    const base64 = match[2];
    const ext = mimeType.includes("webp")
      ? "webp"
      : mimeType.includes("png")
        ? "png"
        : "jpg";
    const binStr = atob(base64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType });
    const safePath = `${String(itemKey).replace(/[^a-zA-Z0-9._-]/g, "_")}_${kind}.${ext}`;
    const { error } = await sb.storage
      .from("posters")
      .upload(safePath, blob, {
        upsert: true,
        contentType: mimeType,
        cacheControl: "86400",
      });
    if (error) return null;
    const { data } = sb.storage.from("posters").getPublicUrl(safePath);
    return data?.publicUrl || null;
  } catch {
    return null;
  }
}
