import { getSupabaseAuthHeaders } from "./supabase";
import { storage } from "./storage";

export const R2_WORKER_URL_STORAGE_KEY = "r2WorkerUrl";
export const DEFAULT_R2_WORKER_URL =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_R2_WORKER_URL) ||
  "https://mykino-r2-media.erka050719.workers.dev";
export const DEFAULT_R2_PUBLIC_URL = "https://cdn.uzverse.site";

export const SINGLE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024; // 20 MB
export const MULTIPART_CHUNK_BYTES = 10 * 1024 * 1024; // 10 MB per part
const MULTIPART_CONCURRENCY = 3;

export function getR2WorkerBaseUrl() {
  const custom = String(storage.get(R2_WORKER_URL_STORAGE_KEY) || "").trim();
  return (custom || DEFAULT_R2_WORKER_URL).replace(/\/+$/, "");
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function inferVideoContentType(file) {
  if (file?.type) return file.type;
  const name = String(file?.name || "").toLowerCase();
  if (name.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (name.endsWith(".webm")) return "video/webm";
  if (name.endsWith(".mov")) return "video/quicktime";
  if (name.endsWith(".mkv")) return "video/x-matroska";
  return "video/mp4";
}

export function buildR2VideoObjectKey({
  mediaType = "movie",
  tmdbId = null,
  season = null,
  episode = null,
  filename = "video.mp4",
  timestamp = Date.now(),
} = {}) {
  const rawName = String(filename || "video.mp4");
  const dotIdx = rawName.lastIndexOf(".");
  const rawExt = dotIdx > 0 ? rawName.slice(dotIdx + 1).toLowerCase() : "mp4";
  const ext = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : "mp4";
  const rawStem = dotIdx > 0 ? rawName.slice(0, dotIdx) : rawName;
  const safeStem =
    rawStem
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "video";

  const ts = Number(timestamp) || Date.now();
  const mt = mediaType === "tv" ? "tv" : "movie";
  const idNum = Number(tmdbId);

  if (mt === "tv" && Number.isFinite(idNum) && idNum > 0) {
    const s = Math.max(0, Number(season) || 1);
    const e = Math.max(1, Number(episode) || 1);
    return `tv/${idNum}/s${s}e${e}_${ts}_${safeStem}.${ext}`;
  }
  if (Number.isFinite(idNum) && idNum > 0) {
    return `${mt}/${idNum}/${ts}_${safeStem}.${ext}`;
  }
  return `uploads/${ts}_${safeStem}.${ext}`;
}

function xhrPutBlob(url, blob, headers, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Хуулалт цуцлагдлаа", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    for (const [k, v] of Object.entries(headers || {})) {
      if (v != null) xhr.setRequestHeader(k, v);
    }

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {}
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress?.(ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      let data = null;
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && data?.ok !== false) {
        resolve(data || { ok: true });
      } else {
        reject(
          new Error(
            data?.error || `R2 хуулалтын алдаа (HTTP ${xhr.status})`,
          ),
        );
      }
    };

    xhr.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("R2 сервертэй холбогдох үед сүлжээний алдаа гарлаа."));
    };

    xhr.onabort = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new DOMException("Хуулалт цуцлагдлаа", "AbortError"));
    };

    xhr.send(blob);
  });
}

/**
 * Upload a local video file directly to Cloudflare R2 via the authenticated
 * `mykino-r2-media` Worker. Automatically uses chunked multipart upload for
 * files > 20 MB with real-time progress reporting and abort cleanup.
 */
export async function uploadVideoFileToR2(
  file,
  {
    mediaType = "movie",
    tmdbId = null,
    season = null,
    episode = null,
    onProgress = null,
    signal = null,
  } = {},
) {
  if (!file || typeof file.size !== "number") {
    throw new Error("Видео файл сонгоно уу.");
  }

  const baseUrl = getR2WorkerBaseUrl();
  const authHeaders = await getSupabaseAuthHeaders();
  if (!authHeaders.Authorization) {
    throw new Error("Админ бүртгэлээрээ нэвтэрсэн байх шаардлагатай.");
  }

  const contentType = inferVideoContentType(file);
  const key = buildR2VideoObjectKey({
    mediaType,
    tmdbId,
    season,
    episode,
    filename: file.name,
  });

  const emitProgress = (loadedBytes) => {
    const total = Math.max(1, file.size);
    const loaded = Math.min(total, Math.max(0, loadedBytes));
    onProgress?.({
      loaded,
      total,
      percent: Math.min(100, Math.round((loaded / total) * 100)),
    });
  };

  emitProgress(0);

  // Small files (<= 20 MB): single PUT
  if (file.size <= SINGLE_UPLOAD_MAX_BYTES) {
    const singleUrl = `${baseUrl}/upload/single?key=${encodeURIComponent(key)}`;
    const result = await xhrPutBlob(
      singleUrl,
      file,
      {
        ...authHeaders,
        "Content-Type": contentType,
        "X-Content-Type": contentType,
      },
      {
        onProgress: (loaded) => emitProgress(loaded),
        signal,
      },
    );
    emitProgress(file.size);
    return {
      key: result.key || key,
      publicUrl: result.publicUrl,
      size: result.size || file.size,
    };
  }

  // Large files (> 20 MB): chunked R2 Multipart Upload
  const startRes = await fetch(`${baseUrl}/upload/start`, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ key, contentType }),
    signal,
  });
  const startData = await startRes.json().catch(() => ({}));
  if (!startRes.ok || !startData?.ok || !startData?.uploadId) {
    throw new Error(
      startData?.error || `R2 multipart эхлүүлж чадсангүй (HTTP ${startRes.status})`,
    );
  }

  const uploadId = startData.uploadId;
  const resolvedKey = startData.key || key;
  const totalParts = Math.ceil(file.size / MULTIPART_CHUNK_BYTES);
  const partProgress = new Array(totalParts).fill(0);
  const uploadedParts = [];

  const updateTotalProgress = () => {
    let sum = 0;
    for (let i = 0; i < partProgress.length; i++) sum += partProgress[i];
    emitProgress(sum);
  };

  let nextPartIndex = 0;
  let fatalError = null;

  const uploadOnePartWithRetry = async (partIdx) => {
    const partNumber = partIdx + 1;
    const start = partIdx * MULTIPART_CHUNK_BYTES;
    const end = Math.min(file.size, start + MULTIPART_CHUNK_BYTES);
    const chunk = file.slice(start, end);
    const partUrl =
      `${baseUrl}/upload/part?key=${encodeURIComponent(resolvedKey)}` +
      `&uploadId=${encodeURIComponent(uploadId)}` +
      `&partNumber=${partNumber}`;

    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) {
        throw new DOMException("Хуулалт цуцлагдлаа", "AbortError");
      }
      try {
        const res = await xhrPutBlob(
          partUrl,
          chunk,
          {
            ...authHeaders,
            "Content-Type": "application/octet-stream",
          },
          {
            onProgress: (loaded) => {
              partProgress[partIdx] = Math.min(chunk.size, loaded);
              updateTotalProgress();
            },
            signal,
          },
        );
        partProgress[partIdx] = chunk.size;
        updateTotalProgress();
        return { partNumber, etag: res.etag };
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        lastErr = err;
        partProgress[partIdx] = 0;
        updateTotalProgress();
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
    }
    throw lastErr || new Error(`${partNumber}-р хэсгийг хуулахад алдаа гарлаа.`);
  };

  try {
    const workers = Array.from(
      { length: Math.min(MULTIPART_CONCURRENCY, totalParts) },
      async () => {
        while (!fatalError) {
          if (signal?.aborted) {
            throw new DOMException("Хуулалт цуцлагдлаа", "AbortError");
          }
          const idx = nextPartIndex++;
          if (idx >= totalParts) break;
          const partResult = await uploadOnePartWithRetry(idx);
          uploadedParts.push(partResult);
        }
      },
    );

    await Promise.all(workers);

    uploadedParts.sort((a, b) => a.partNumber - b.partNumber);
    const completeRes = await fetch(`${baseUrl}/upload/complete`, {
      method: "POST",
      headers: {
        ...authHeaders,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        key: resolvedKey,
        uploadId,
        parts: uploadedParts,
      }),
      signal,
    });
    const completeData = await completeRes.json().catch(() => ({}));
    if (!completeRes.ok || !completeData?.ok || !completeData?.publicUrl) {
      throw new Error(
        completeData?.error ||
          `R2 хуулалт дуусгахад алдаа гарлаа (HTTP ${completeRes.status})`,
      );
    }

    emitProgress(file.size);
    return {
      key: completeData.key || resolvedKey,
      publicUrl: completeData.publicUrl,
      size: completeData.size || file.size,
    };
  } catch (err) {
    fatalError = err;
    fetch(`${baseUrl}/upload/abort`, {
      method: "POST",
      headers: {
        ...authHeaders,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ key: resolvedKey, uploadId }),
    }).catch(() => {});
    throw err;
  }
}
