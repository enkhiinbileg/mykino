import { getSupabaseAuthHeaders } from "./supabase";
import { storage } from "./storage";
import { getR2WorkerBaseUrl, DEFAULT_R2_PUBLIC_URL } from "./r2MediaUpload";

// Official Cloudflare R2 Standard Storage pricing (verified from developers.cloudflare.com/r2/pricing)
export const R2_PRICING = {
  // Cloudflare bills storage in decimal GB (1 GB = 1,000,000,000 bytes)
  BYTES_PER_DECIMAL_GB: 1_000_000_000,
  BYTES_PER_BINARY_GIB: 1024 ** 3,
  FREE_STORAGE_GB: 10,
  STORAGE_USD_PER_GB_MONTH: 0.015,
  FREE_CLASS_A_OPS: 1_000_000,
  CLASS_A_USD_PER_MILLION: 4.5,
  FREE_CLASS_B_OPS: 10_000_000,
  CLASS_B_USD_PER_MILLION: 0.36,
  EGRESS_USD_PER_GB: 0,
  // Reference comparison rate (AWS S3 standard internet egress) to show R2 savings
  S3_EGRESS_USD_PER_GB: 0.09,
};

export const USD_TO_MNT_STORAGE_KEY = "cfStatsUsdToMntRate";
export const DEFAULT_USD_TO_MNT = 3500;

export function loadSavedUsdToMntRate() {
  const saved = Number(storage.get(USD_TO_MNT_STORAGE_KEY));
  return Number.isFinite(saved) && saved >= 1000 && saved <= 20000
    ? Math.round(saved)
    : DEFAULT_USD_TO_MNT;
}

export function saveUsdToMntRate(rate) {
  const n = Math.round(Number(rate) || 0);
  const clamped = Math.max(1000, Math.min(20000, n || DEFAULT_USD_TO_MNT));
  storage.set(USD_TO_MNT_STORAGE_KEY, clamped);
  return clamped;
}

export function formatDecimalGB(bytes, digits = 2) {
  const gb = Math.max(0, Number(bytes) || 0) / R2_PRICING.BYTES_PER_DECIMAL_GB;
  if (gb >= 1000) return `${(gb / 1000).toFixed(2)} TB`;
  if (gb >= 1) return `${gb.toFixed(digits)} GB`;
  const mb = Math.max(0, Number(bytes) || 0) / 1_000_000;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(Math.max(0, Number(bytes) || 0) / 1000)} KB`;
}

export function formatMntAmount(mnt) {
  const rounded = Math.round(Math.max(0, Number(mnt) || 0));
  return `₮${rounded.toLocaleString("en-US")}`;
}

export function formatUsdAmount(usd) {
  const val = Math.max(0, Number(usd) || 0);
  if (val === 0) return "$0.00";
  if (val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(2)}`;
}

/**
 * Calculate official Cloudflare R2 monthly & yearly cost in USD and MNT (₮).
 * Follows Cloudflare's billing policy: usage over free tier rounds up to the next
 * billing unit (1 GB-month for storage, 1,000,000 ops for Class A / Class B).
 */
export function calculateR2MonthlyCost({
  totalBytes = 0,
  extraGB = 0,
  classAOps = 0,
  classBOps = 0,
  egressGB = 0,
  usdToMnt = DEFAULT_USD_TO_MNT,
} = {}) {
  const safeBytes = Math.max(0, Number(totalBytes) || 0);
  const safeExtraGB = Math.max(0, Number(extraGB) || 0);
  const safeClassA = Math.max(0, Math.floor(Number(classAOps) || 0));
  const safeClassB = Math.max(0, Math.floor(Number(classBOps) || 0));
  const safeEgressGB = Math.max(0, Number(egressGB) || 0);
  const rate =
    Number.isFinite(Number(usdToMnt)) && Number(usdToMnt) > 0
      ? Number(usdToMnt)
      : DEFAULT_USD_TO_MNT;

  const baseStorageGB = safeBytes / R2_PRICING.BYTES_PER_DECIMAL_GB;
  const storageGB = baseStorageGB + safeExtraGB;
  const storageGiB =
    (safeBytes + safeExtraGB * R2_PRICING.BYTES_PER_DECIMAL_GB) /
    R2_PRICING.BYTES_PER_BINARY_GIB;

  const freeRemainingGB = Math.max(0, R2_PRICING.FREE_STORAGE_GB - storageGB);
  const freeTierPct = Math.min(100, (storageGB / R2_PRICING.FREE_STORAGE_GB) * 100);

  const billableStorageGBExact = Math.max(
    0,
    storageGB - R2_PRICING.FREE_STORAGE_GB,
  );
  // Cloudflare rounds billable GB-month up to the next whole GB-month
  const billableStorageGBBilled =
    billableStorageGBExact > 0 ? Math.ceil(billableStorageGBExact) : 0;

  const storageCostUsd =
    billableStorageGBBilled * R2_PRICING.STORAGE_USD_PER_GB_MONTH;
  const storageCostExactUsd =
    billableStorageGBExact * R2_PRICING.STORAGE_USD_PER_GB_MONTH;

  const billableClassAOps = Math.max(0, safeClassA - R2_PRICING.FREE_CLASS_A_OPS);
  const billableClassAMillions =
    billableClassAOps > 0 ? Math.ceil(billableClassAOps / 1_000_000) : 0;
  const classACostUsd =
    billableClassAMillions * R2_PRICING.CLASS_A_USD_PER_MILLION;

  const billableClassBOps = Math.max(0, safeClassB - R2_PRICING.FREE_CLASS_B_OPS);
  const billableClassBMillions =
    billableClassBOps > 0 ? Math.ceil(billableClassBOps / 1_000_000) : 0;
  const classBCostUsd =
    billableClassBMillions * R2_PRICING.CLASS_B_USD_PER_MILLION;

  const egressCostUsd = safeEgressGB * R2_PRICING.EGRESS_USD_PER_GB;
  const s3EgressSavedUsd = safeEgressGB * R2_PRICING.S3_EGRESS_USD_PER_GB;
  const s3EgressSavedMnt = Math.round(s3EgressSavedUsd * rate);

  const totalMonthlyUsd = storageCostUsd + classACostUsd + classBCostUsd + egressCostUsd;
  const totalMonthlyMnt = Math.round(totalMonthlyUsd * rate);
  const totalYearlyUsd = totalMonthlyUsd * 12;
  const totalYearlyMnt = Math.round(totalYearlyUsd * rate);

  return {
    rate,
    baseStorageGB: Number(baseStorageGB.toFixed(3)),
    storageGB: Number(storageGB.toFixed(3)),
    storageGiB: Number(storageGiB.toFixed(3)),
    freeRemainingGB: Number(freeRemainingGB.toFixed(3)),
    freeTierPct: Number(freeTierPct.toFixed(1)),
    withinFreeTier: totalMonthlyUsd === 0,
    billableStorageGBExact: Number(billableStorageGBExact.toFixed(3)),
    billableStorageGBBilled,
    storageCostUsd: Number(storageCostUsd.toFixed(4)),
    storageCostExactUsd: Number(storageCostExactUsd.toFixed(4)),
    storageCostMnt: Math.round(storageCostUsd * rate),
    classAOps: safeClassA,
    billableClassAOps,
    billableClassAMillions,
    classACostUsd: Number(classACostUsd.toFixed(4)),
    classACostMnt: Math.round(classACostUsd * rate),
    classBOps: safeClassB,
    billableClassBOps,
    billableClassBMillions,
    classBCostUsd: Number(classBCostUsd.toFixed(4)),
    classBCostMnt: Math.round(classBCostUsd * rate),
    egressGB: Number(safeEgressGB.toFixed(2)),
    egressCostUsd: 0,
    egressCostMnt: 0,
    s3EgressSavedUsd: Number(s3EgressSavedUsd.toFixed(2)),
    s3EgressSavedMnt,
    totalMonthlyUsd: Number(totalMonthlyUsd.toFixed(4)),
    totalMonthlyMnt,
    totalYearlyUsd: Number(totalYearlyUsd.toFixed(2)),
    totalYearlyMnt,
  };
}

/**
 * Aggregate a raw array of R2 objects into the same structured summary returned
 * by Worker `GET /stats` (used for legacy `/files` fallback & tests).
 */
export function aggregateR2ObjectsToStats(
  objects = [],
  {
    bucket = "mykino-videos",
    publicBaseUrl = DEFAULT_R2_PUBLIC_URL,
    truncated = false,
    fetchedAt = new Date().toISOString(),
    source = "worker_stats",
  } = {},
) {
  const seen = new Set();
  let totalBytes = 0;
  let totalObjects = 0;
  const categories = {
    tv: { count: 0, bytes: 0 },
    movie: { count: 0, bytes: 0 },
    uploads: { count: 0, bytes: 0 },
    other: { count: 0, bytes: 0 },
  };
  const monthlyMap = new Map();
  const titleMap = new Map();
  const allFiles = [];

  for (const o of Array.isArray(objects) ? objects : []) {
    if (!o?.key || seen.has(o.key)) continue;
    seen.add(o.key);
    const size = Math.max(0, Number(o.size) || 0);
    const key = String(o.key);
    const uploadedIso =
      o.uploaded instanceof Date
        ? o.uploaded.toISOString()
        : String(o.uploaded || "");

    totalObjects += 1;
    totalBytes += size;

    const segs = key.split("/");
    const top = segs[0] || "";
    if (top === "tv") {
      categories.tv.count += 1;
      categories.tv.bytes += size;
    } else if (top === "movie") {
      categories.movie.count += 1;
      categories.movie.bytes += size;
    } else if (top === "uploads") {
      categories.uploads.count += 1;
      categories.uploads.bytes += size;
    } else {
      categories.other.count += 1;
      categories.other.bytes += size;
    }

    if ((top === "tv" || top === "movie") && /^\d+$/.test(segs[1] || "")) {
      const titleKey = `${top}_${segs[1]}`;
      const prev = titleMap.get(titleKey) || {
        key: titleKey,
        mediaType: top,
        tmdbId: Number(segs[1]),
        fileCount: 0,
        totalBytes: 0,
        latestUploaded: "",
      };
      prev.fileCount += 1;
      prev.totalBytes += size;
      if (uploadedIso && uploadedIso > prev.latestUploaded) {
        prev.latestUploaded = uploadedIso;
      }
      titleMap.set(titleKey, prev);
    }

    if (uploadedIso.length >= 7) {
      const monthKey = uploadedIso.slice(0, 7);
      const mPrev = monthlyMap.get(monthKey) || {
        month: monthKey,
        count: 0,
        bytes: 0,
      };
      mPrev.count += 1;
      mPrev.bytes += size;
      monthlyMap.set(monthKey, mPrev);
    }

    allFiles.push({
      key,
      size,
      uploaded: uploadedIso,
      publicUrl:
        o.publicUrl ||
        `${String(publicBaseUrl || DEFAULT_R2_PUBLIC_URL).replace(/\/+$/, "")}/${key}`,
    });
  }

  return {
    ok: true,
    bucket,
    publicBaseUrl,
    fetchedAt,
    source,
    totalBytes,
    totalObjects,
    truncated: Boolean(truncated),
    categories,
    monthlyUploads: Array.from(monthlyMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month),
    ),
    byTitle: Array.from(titleMap.values())
      .sort((a, b) => b.totalBytes - a.totalBytes)
      .slice(0, 50),
    largestFiles: [...allFiles].sort((a, b) => b.size - a.size).slice(0, 40),
    recentFiles: [...allFiles]
      .sort((a, b) => String(b.uploaded).localeCompare(String(a.uploaded)))
      .slice(0, 30),
  };
}

/**
 * Fetch real-time Cloudflare R2 bucket statistics from the authenticated
 * `mykino-r2-media` Worker (`GET /stats`), falling back cleanly to `GET /files`
 * if an older Worker version is deployed.
 */
export async function fetchCloudflareR2Stats({ signal = null } = {}) {
  const baseUrl = getR2WorkerBaseUrl();
  const authHeaders = await getSupabaseAuthHeaders();
  if (!authHeaders.Authorization) {
    throw new Error("Админ бүртгэлээрээ нэвтэрсэн байх шаардлагатай.");
  }

  const statsRes = await fetch(`${baseUrl}/stats`, {
    method: "GET",
    headers: authHeaders,
    ...(signal ? { signal } : {}),
  });

  if (statsRes.ok) {
    const data = await statsRes.json().catch(() => null);
    if (data?.ok) {
      return {
        ...data,
        source: "worker_stats",
      };
    }
  }

  if (statsRes.status === 401 || statsRes.status === 403) {
    const errData = await statsRes.json().catch(() => ({}));
    throw new Error(
      errData?.error || "Зөвхөн админ эрхтэй хэрэглэгч статистик харах боломжтой.",
    );
  }

  // Fallback for older Worker deployments without /stats: list via /files by prefix
  if (statsRes.status === 404) {
    const collected = [];
    let anyTruncated = false;
    const firstRes = await fetch(`${baseUrl}/files?limit=200`, {
      method: "GET",
      headers: authHeaders,
      ...(signal ? { signal } : {}),
    });
    const firstData = await firstRes.json().catch(() => ({}));
    if (!firstRes.ok || !firstData?.ok) {
      throw new Error(
        firstData?.error || `Cloudflare R2 статистик уншиж чадсангүй (HTTP ${firstRes.status})`,
      );
    }
    collected.push(...(firstData.objects || []));
    if (firstData.truncated) {
      // Query top-level prefixes separately to maximize coverage
      for (const prefix of ["tv/", "movie/", "uploads/"]) {
        try {
          const pRes = await fetch(
            `${baseUrl}/files?prefix=${encodeURIComponent(prefix)}&limit=200`,
            {
              method: "GET",
              headers: authHeaders,
              ...(signal ? { signal } : {}),
            },
          );
          const pData = await pRes.json().catch(() => ({}));
          if (pRes.ok && pData?.ok) {
            collected.push(...(pData.objects || []));
            if (pData.truncated) anyTruncated = true;
          }
        } catch {}
      }
    }
    return aggregateR2ObjectsToStats(collected, {
      bucket: "mykino-videos",
      publicBaseUrl: DEFAULT_R2_PUBLIC_URL,
      truncated: anyTruncated,
      source: "worker_files_fallback",
    });
  }

  const errData = await statsRes.json().catch(() => ({}));
  throw new Error(
    errData?.error || `Cloudflare R2 серверийн алдаа (HTTP ${statsRes.status})`,
  );
}

/**
 * Delete a single video file from Cloudflare R2 via the authenticated Worker.
 */
export async function deleteCloudflareR2File(key) {
  const cleanKey = String(key || "").trim();
  if (!cleanKey) throw new Error("Файлын зам буруу байна.");
  const baseUrl = getR2WorkerBaseUrl();
  const authHeaders = await getSupabaseAuthHeaders();
  if (!authHeaders.Authorization) {
    throw new Error("Админ бүртгэлээрээ нэвтэрсэн байх шаардлагатай.");
  }
  const res = await fetch(
    `${baseUrl}/files?key=${encodeURIComponent(cleanKey)}`,
    {
      method: "DELETE",
      headers: authHeaders,
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `Файл устгахад алдаа гарлаа (HTTP ${res.status})`);
  }
  return data;
}
