import { useState, useEffect, useCallback, useRef } from "react";
import { getSupabase, getSupabaseAuthHeaders } from "./supabase";
import { adminGrantVip, isSecretPlan } from "./auth";

export const SUPPORT_RECEIPTS_BUCKET = "support-receipts";
export const MAX_RECEIPT_RAW_BYTES = 12 * 1024 * 1024; // 12 MB raw before compression
export const MAX_RECEIPT_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB bucket limit

export const SUPPORT_CATEGORIES = [
  {
    id: "payment_receipt",
    icon: "🧾",
    label: "Төлбөрийн баримт илгээх",
    shortLabel: "Баримт",
    desc: "Банкны дансаар шилжүүлсэн баримтаа илгээж VIP / Secret эрхээ нээлгэх",
    requiresReceipt: true,
    isPayment: true,
    defaultPriority: "urgent",
  },
  {
    id: "payment_inquiry",
    icon: "💳",
    label: "Төлбөр төлсөн ч эрх ороогүй",
    shortLabel: "Төлбөр лавлах",
    desc: "QPay эсвэл дансаар төлбөр хийсэн боловч эрх автоматаар нээгдээгүй",
    requiresReceipt: false,
    isPayment: true,
    defaultPriority: "urgent",
  },
  {
    id: "vip_issue",
    icon: "👑",
    label: "VIP / Secret эрхийн асуудал",
    shortLabel: "Эрхийн асуудал",
    desc: "Хугацаа сунгалт, багц солих, промо кодтой холбоотой лавлагаа",
    requiresReceipt: false,
    isPayment: false,
    defaultPriority: "high",
  },
  {
    id: "technical",
    icon: "🎬",
    label: "Кино / Хадмал / Тоглуулагч",
    shortLabel: "Техник",
    desc: "Кино тоглуулахгүй байх, монгол хадмал зөрөх, таталт болон аппын алдаа",
    requiresReceipt: false,
    isPayment: false,
    defaultPriority: "normal",
  },
  {
    id: "other",
    icon: "💬",
    label: "Бусад санал хүсэлт",
    shortLabel: "Бусад",
    desc: "Шинэ кино оруулах хүсэлт, санал шүүмж болон бусад асуулт",
    requiresReceipt: false,
    isPayment: false,
    defaultPriority: "normal",
  },
];

export const SUPPORT_STATUS_META = {
  open: {
    id: "open",
    label: "Илгээгдсэн · Админ хүлээж байна",
    shortLabel: "Илгээгдсэн",
    adminLabel: "Шинэ хүсэлт",
    color: "#f5c518",
    bg: "rgba(245, 197, 24, 0.14)",
    border: "rgba(245, 197, 24, 0.42)",
    icon: "🟡",
    step: 1,
  },
  in_review: {
    id: "in_review",
    label: "Админ шалгаж байна",
    shortLabel: "Шалгаж байна",
    adminLabel: "Шалгаж буй",
    color: "#38bdf8",
    bg: "rgba(56, 189, 248, 0.14)",
    border: "rgba(56, 189, 248, 0.42)",
    icon: "🔵",
    step: 2,
  },
  awaiting_user: {
    id: "awaiting_user",
    label: "Нэмэлт мэдээлэл хүссэн",
    shortLabel: "Хариу хүлээж буй",
    adminLabel: "Хэрэглэгчээс хүлээж буй",
    color: "#fb923c",
    bg: "rgba(251, 146, 60, 0.15)",
    border: "rgba(251, 146, 60, 0.45)",
    icon: "🟠",
    step: 2,
  },
  resolved: {
    id: "resolved",
    label: "Шийдвэрлэгдсэн",
    shortLabel: "Шийдсэн",
    adminLabel: "Шийдсэн",
    color: "#3ecf8e",
    bg: "rgba(62, 207, 142, 0.14)",
    border: "rgba(62, 207, 142, 0.42)",
    icon: "🟢",
    step: 3,
  },
  rejected: {
    id: "rejected",
    label: "Татгалзсан / Баримт зөрүүтэй",
    shortLabel: "Татгалзсан",
    adminLabel: "Татгалзсан",
    color: "#fb7185",
    bg: "rgba(251, 113, 133, 0.14)",
    border: "rgba(251, 113, 133, 0.42)",
    icon: "🔴",
    step: 3,
  },
  closed: {
    id: "closed",
    label: "Хаагдсан",
    shortLabel: "Хаагдсан",
    adminLabel: "Хаагдсан",
    color: "#8a8a96",
    bg: "rgba(138, 138, 150, 0.14)",
    border: "rgba(138, 138, 150, 0.35)",
    icon: "⚪",
    step: 3,
  },
};

export const ADMIN_CANNED_REPLIES = [
  {
    id: "checking",
    label: "⏳ Шалгаж байна",
    nextStatus: "in_review",
    text: "Сайн байна уу! Таны илгээсэн төлбөрийн мэдээллийг дансны хуулгатай тулгаж шалгаж байна. Түр хүлээнэ үү.",
  },
  {
    id: "need_full_receipt",
    label: "📎 Бүтэн баримт хүсэх",
    nextStatus: "awaiting_user",
    text: "Та гүйлгээний огноо, хүлээн авагчийн данс, мөнгөн дүн болон гүйлгээний дугаар бүтэн харагдах банкны баримтын скрийншотыг хавсаргаж илгээнэ үү.",
  },
  {
    id: "not_received_yet",
    label: "🏦 Дансанд ороогүй",
    nextStatus: "awaiting_user",
    text: "Одоогийн байдлаар манай дансанд уг гүйлгээ орж ирээгүй байна. Банк хоорондын гүйлгээ заримдаа 5–15 минут хүлээгддэг тул та шилжүүлсэн дансны дугаар болон төлөвөө дахин нягтлаад баримтаа явуулна уу.",
  },
  {
    id: "amount_mismatch",
    label: "⚠️ Дүн зөрүүтэй",
    nextStatus: "awaiting_user",
    text: "Шилжүүлсэн мөнгөн дүн сонгосон багцын үнэтэй зөрүүтэй байна. Та зөрүү дүнг гүйцээж шилжүүлээд баримтаа энд нэмж илгээх эсвэл тохирох хоногоор тооцуулж эрхээ нээлгэж болно.",
  },
  {
    id: "resolved_thanks",
    label: "✅ Шийдвэрлэлээ",
    nextStatus: "resolved",
    text: "Таны хүсэлтийг амжилттай шийдвэрлэлээ. UZVERSE-ийг сонгон үйлчлүүлсэнд баярлалаа! Сайхан кино үзээрэй 🎬",
  },
];

export const SUPPORT_FAQ_ITEMS = [
  {
    q: "Дансаар шилжүүлэхдээ гүйлгээний утга дээр ID бичихээ мартсан бол яах вэ?",
    a: "Санаа зоволтгүй! Шилжүүлсэн банкны баримтын скрийншотоо «Төлбөрийн баримт илгээх» хэсгээр явуулмагц админ баримтыг тань шалгаад эрхийг шууд нээж өгнө.",
  },
  {
    q: "QPay-ээр төлсөн боловч эрх идэвхжсэнгүй?",
    a: "Манай систем хүсэлт нээх үед таны QPay төлбөрийг автоматаар серверээс дахин шалгадаг. Хэрэв банкны апп дээр төлбөр хасагдсан ч идэвхжихгүй хэвээр байвал гүйлгээний зургаа хавсаргаад илгээнэ үү.",
  },
  {
    q: "Баримт илгээснээс хойш хэр хурдан эрх нээгдэх вэ?",
    a: "Таны баримт илгээгдмэгц админы Telegram болон удирдлагын самбар руу шууд дохио очдог тул ихэвчлэн хэдхэн минутын дотор шалгагдаж эрх автоматаар идэвхжинэ.",
  },
];

const _signedUrlCache = new Map(); // storagePath -> { url, expiresAt }
let _realtimeChannelSeq = 0;

/**
 * Generates a unique Supabase Realtime channel name per subscription instance.
 * Prevents `@supabase/supabase-js` v2 from returning an already-subscribed
 * channel instance when two components subscribe concurrently, during React 18
 * StrictMode double-effects, or while `removeChannel()` is finishing async.
 */
export function createUniqueRealtimeChannelName(prefix = "support") {
  _realtimeChannelSeq += 1;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${_realtimeChannelSeq}-${rand}`;
}

/**
 * Safely subscribes to `postgres_changes` listeners on a fresh unique channel
 * and returns an idempotent unsubscribe cleanup function. Never throws into
 * React effect boundaries.
 */
export function subscribeSupportRealtime(sb, prefix, listeners = []) {
  if (
    !sb ||
    typeof sb.channel !== "function" ||
    !Array.isArray(listeners) ||
    listeners.length === 0
  ) {
    return () => {};
  }

  let channel = null;
  try {
    channel = sb.channel(createUniqueRealtimeChannelName(prefix));
    for (const item of listeners) {
      if (!item?.config || typeof item?.handler !== "function") continue;
      channel = channel.on("postgres_changes", item.config, item.handler);
    }
    channel.subscribe();
  } catch {
    if (channel && typeof sb.removeChannel === "function") {
      Promise.resolve(sb.removeChannel(channel)).catch(() => {});
    }
    return () => {};
  }

  let disposed = false;
  return () => {
    if (disposed || !channel) return;
    disposed = true;
    const ch = channel;
    channel = null;
    try {
      if (typeof sb.removeChannel === "function") {
        Promise.resolve(sb.removeChannel(ch)).catch(() => {});
      } else if (typeof ch.unsubscribe === "function") {
        Promise.resolve(ch.unsubscribe()).catch(() => {});
      }
    } catch {}
  };
}

export function formatTicketCode(ticketNo) {
  if (!ticketNo) return "#UZ-NEW";
  return `#UZ-${ticketNo}`;
}

export function getSupportCategoryMeta(catId) {
  return (
    SUPPORT_CATEGORIES.find((c) => c.id === catId) || SUPPORT_CATEGORIES[0]
  );
}

export function getSupportStatusMeta(status) {
  return SUPPORT_STATUS_META[status] || SUPPORT_STATUS_META.open;
}

export function isSupportMigrationMissingError(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || err.details || err || "");
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    /streambert_support_tickets|streambert_support_messages/i.test(msg)
  );
}

export function emitSupportUpdatedEvent(detail = {}) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:support-updated", { detail }),
    );
  }
}

/**
 * Pure JS fallback SHA-256 for environments without Web Crypto SubtleCrypto
 * (e.g. non-secure HTTP LAN origin or JSDOM test runners).
 */
function fallbackSha256Hex(bytes) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));
  const len = bytes.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const padLen = ((len + 9 + 63) & ~63);
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, bitLenHi, false);
  dv.setUint32(padLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667,
    h1 = 0xbb67ae85,
    h2 = 0x3c6ef372,
    h3 = 0xa54ff53a,
    h4 = 0x510e527f,
    h5 = 0x9b05688c,
    h6 = 0x1f83d9ab,
    h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let i = 0; i < padLen; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
      const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, "0"))
    .join("");
}

export async function computeBufferSha256(arrayBuffer) {
  const bytes =
    arrayBuffer instanceof Uint8Array
      ? arrayBuffer
      : new Uint8Array(arrayBuffer);
  if (
    typeof crypto !== "undefined" &&
    crypto.subtle &&
    typeof crypto.subtle.digest === "function"
  ) {
    try {
      const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {}
  }
  return fallbackSha256Hex(bytes);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return typeof btoa === "function"
    ? btoa(binary)
    : Buffer.from(bytes).toString("base64");
}

function loadImageElement(blobUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Зургийн файлыг уншиж чадсангүй."));
    img.src = blobUrl;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), type, quality);
  });
}

/**
 * Validates, hashes (deterministic SHA-256 on raw bytes), and compresses a
 * receipt image/PDF (stripping EXIF GPS metadata via Canvas re-encode).
 */
export async function prepareReceiptAttachment(file) {
  if (!file) throw new Error("Баримтын файл сонгоно уу.");
  const rawMime = String(file.type || "").toLowerCase().trim();
  const rawName = String(file.name || "receipt.png");
  const isPdf = rawMime === "application/pdf" || /\.pdf$/i.test(rawName);
  const isImage =
    rawMime.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(rawName);

  if (!isPdf && !isImage) {
    throw new Error("Зөвхөн зураг (JPG, PNG, WebP) эсвэл PDF баримт оруулна уу.");
  }
  if (file.size > MAX_RECEIPT_RAW_BYTES) {
    throw new Error("Файлын хэмжээ хэт том байна (Дээд хэмжээ: 12 MB).");
  }

  const rawBuffer = await file.arrayBuffer();
  const sha256 = await computeBufferSha256(rawBuffer);

  if (isPdf) {
    if (file.size > MAX_RECEIPT_UPLOAD_BYTES) {
      throw new Error("PDF баримтын хэмжээ 8 MB-аас бага байх ёстой.");
    }
    return {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      blob: file,
      base64: arrayBufferToBase64(rawBuffer),
      mimeType: "application/pdf",
      ext: "pdf",
      fileName: rawName,
      originalSize: file.size,
      compressedSize: file.size,
      width: null,
      height: null,
      sha256,
      previewUrl: null,
      isPdf: true,
    };
  }

  // Browser canvas compression + EXIF strip
  if (typeof document !== "undefined" && typeof URL !== "undefined" && URL.createObjectURL) {
    const tempUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(tempUrl);
      const maxDim = 1600;
      let width = img.naturalWidth || img.width || 800;
      let height = img.naturalHeight || img.height || 800;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      let outBlob = await canvasToBlob(canvas, "image/webp", 0.84);
      let outMime = "image/webp";
      let ext = "webp";
      if (!outBlob || outBlob.type !== "image/webp") {
        outBlob = await canvasToBlob(canvas, "image/jpeg", 0.86);
        outMime = "image/jpeg";
        ext = "jpg";
      }

      if (outBlob && outBlob.size <= MAX_RECEIPT_UPLOAD_BYTES) {
        const compressedBuf = await outBlob.arrayBuffer();
        const previewUrl = URL.createObjectURL(outBlob);
        return {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          blob: outBlob,
          base64: arrayBufferToBase64(compressedBuf),
          mimeType: outMime,
          ext,
          fileName: rawName.replace(/\.[^.]+$/, "") + `.${ext}`,
          originalSize: file.size,
          compressedSize: outBlob.size,
          width,
          height,
          sha256,
          previewUrl,
          isPdf: false,
        };
      }
    } finally {
      URL.revokeObjectURL(tempUrl);
    }
  }

  // Fallback without Canvas (e.g. unit test environment)
  const fallbackMime =
    rawMime === "image/png" || rawMime === "image/webp" ? rawMime : "image/jpeg";
  const fallbackExt =
    fallbackMime === "image/png"
      ? "png"
      : fallbackMime === "image/webp"
        ? "webp"
        : "jpg";
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    blob: file,
    base64: arrayBufferToBase64(rawBuffer),
    mimeType: fallbackMime,
    ext: fallbackExt,
    fileName: rawName,
    originalSize: file.size,
    compressedSize: file.size,
    width: null,
    height: null,
    sha256,
    previewUrl:
      typeof URL !== "undefined" && URL.createObjectURL
        ? URL.createObjectURL(file)
        : null,
    isPdf: false,
  };
}

export async function uploadReceiptToPrivateStorage({
  userId,
  ticketId,
  preparedFile,
}) {
  const sb = getSupabase();
  if (!sb) throw new Error("Supabase холболт алга байна.");
  const rand = Math.random().toString(36).slice(2, 8);
  const ext = preparedFile.ext || "webp";
  const storagePath = `${userId}/${ticketId}/${Date.now()}_${rand}.${ext}`;

  const { error } = await sb.storage
    .from(SUPPORT_RECEIPTS_BUCKET)
    .upload(storagePath, preparedFile.blob, {
      contentType: preparedFile.mimeType,
      upsert: false,
    });

  if (error) {
    // Graceful inline fallback for compact images if admin hasn't created storage bucket yet
    if (
      !preparedFile.isPdf &&
      preparedFile.base64 &&
      preparedFile.compressedSize <= 450_000
    ) {
      return {
        storage_path: "",
        inline_data_url: `data:${preparedFile.mimeType};base64,${preparedFile.base64}`,
        file_name: preparedFile.fileName,
        mime_type: preparedFile.mimeType,
        size_bytes: preparedFile.compressedSize,
        width: preparedFile.width,
        height: preparedFile.height,
        sha256: preparedFile.sha256,
      };
    }
    throw new Error(`Баримт хуулахад алдаа гарлаа: ${error.message}`);
  }

  return {
    storage_path: storagePath,
    file_name: preparedFile.fileName,
    mime_type: preparedFile.mimeType,
    size_bytes: preparedFile.compressedSize,
    width: preparedFile.width,
    height: preparedFile.height,
    sha256: preparedFile.sha256,
  };
}

export async function getReceiptSignedUrl(attachment) {
  if (!attachment) return null;
  if (attachment.inline_data_url) return attachment.inline_data_url;
  const storagePath = String(attachment.storage_path || "").trim();
  if (!storagePath) return null;

  const cached = _signedUrlCache.get(storagePath);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.storage
      .from(SUPPORT_RECEIPTS_BUCKET)
      .createSignedUrl(storagePath, 3600);
    if (!error && data?.signedUrl) {
      _signedUrlCache.set(storagePath, {
        url: data.signedUrl,
        expiresAt: Date.now() + 50 * 60 * 1000,
      });
      return data.signedUrl;
    }
  } catch {}
  return null;
}

async function callSupportServerApi(pathName, payload) {
  try {
    const authHeaders = await getSupabaseAuthHeaders({
      "Content-Type": "application/json",
    });
    const res = await fetch(pathName, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify(payload || {}),
    });
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("application/json")) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function analyzeReceiptOnServer({
  ticketId,
  preparedFile,
  expectedAmount,
  expectedAccount,
  userUniqueId,
  userEmail,
  clientApiKey = "",
}) {
  if (!preparedFile?.base64) return null;
  return callSupportServerApi("/api/support/analyze-receipt", {
    ticketId,
    imageBase64: preparedFile.base64,
    mimeType: preparedFile.mimeType,
    sha256: preparedFile.sha256,
    expectedAmount,
    expectedAccount,
    userUniqueId,
    userEmail,
    ...(clientApiKey ? { clientApiKey } : {}),
  });
}

export async function notifySupportTelegramOnServer(payload) {
  return callSupportServerApi("/api/support/notify", payload);
}

export function getPlanDurationDays(plan) {
  if (!plan) return 30;
  const val = Math.max(1, Number(plan.duration_value) || 1);
  if (plan.duration_unit === "years") return val * 365;
  if (plan.duration_unit === "months") return val * 30;
  return val;
}

export async function createSupportTicketWithMessage({
  user,
  profile,
  category = "payment_receipt",
  requestedTier = "vip",
  plan = null,
  expectedAmount = null,
  promoCode = "",
  paymentMethod = "bank_transfer",
  relatedPaymentId = null,
  qpayInvoiceId = "",
  subject = "",
  messageBody = "",
  preparedFiles = [],
  expectedBankAccount = "",
}) {
  const sb = getSupabase();
  if (!sb || !user?.id) {
    return { ok: false, error: "Эхлээд бүртгэлээрээ нэвтэрнэ үү." };
  }

  const catMeta = getSupportCategoryMeta(category);
  const cleanBody = String(messageBody || "").trim();
  if (!cleanBody && preparedFiles.length === 0) {
    return {
      ok: false,
      error: "Зурвас бичих эсвэл төлбөрийн баримтын зураг хавсаргана уу.",
    };
  }
  if (catMeta.requiresReceipt && preparedFiles.length === 0) {
    return {
      ok: false,
      error: "Төлбөрийн баримтын скрийншот эсвэл PDF файлаа хавсаргана уу.",
    };
  }

  const tier =
    requestedTier === "secret" || isSecretPlan(plan) ? "secret" : "vip";
  const resolvedAmount =
    expectedAmount != null && Number(expectedAmount) > 0
      ? Math.round(Number(expectedAmount))
      : plan?.price
        ? Math.round(Number(plan.price))
        : null;
  const userName =
    profile?.full_name ||
    profile?.username ||
    user.user_metadata?.full_name ||
    user.email?.split("@")[0] ||
    "Хэрэглэгч";
  const userUniqueId = String(profile?.unique_id || "").trim();
  const autoSubject =
    String(subject || "").trim() ||
    (plan?.title
      ? `${catMeta.shortLabel} · ${plan.title}`
      : catMeta.label);

  const { data: ticket, error: ticketErr } = await sb
    .from("streambert_support_tickets")
    .insert({
      user_id: user.id,
      user_email: user.email || profile?.email || "",
      user_name: userName,
      user_unique_id: userUniqueId,
      category: catMeta.id,
      status: "open",
      priority: catMeta.defaultPriority,
      requested_tier: tier,
      plan_id: plan?.id ? String(plan.id) : null,
      plan_title: plan?.title ? String(plan.title) : "",
      expected_amount: resolvedAmount,
      promo_code: promoCode ? String(promoCode).trim().toUpperCase() : null,
      payment_method: paymentMethod,
      related_payment_id: relatedPaymentId || null,
      qpay_invoice_id: qpayInvoiceId || null,
      subject: autoSubject,
      last_message_preview:
        cleanBody.slice(0, 160) ||
        (preparedFiles.length > 0 ? "📎 Төлбөрийн баримт хавсаргав" : autoSubject),
      has_receipt: preparedFiles.length > 0,
    })
    .select("*")
    .single();

  if (ticketErr) {
    if (isSupportMigrationMissingError(ticketErr)) {
      return {
        ok: false,
        migrationMissing: true,
        error:
          "Тусламжийн өгөгдлийн сангийн хүснэгт үүсээгүй байна. Админ самбараас 005_world_class_support_and_receipts.sql миграцийг ажиллуулна уу.",
      };
    }
    return { ok: false, error: ticketErr.message };
  }

  const uploadedAttachments = [];
  for (const pf of preparedFiles) {
    const att = await uploadReceiptToPrivateStorage({
      userId: user.id,
      ticketId: ticket.id,
      preparedFile: pf,
    });
    uploadedAttachments.push(att);

    if (pf.sha256) {
      await sb
        .from("streambert_receipt_fingerprints")
        .insert({
          sha256: pf.sha256,
          ticket_id: ticket.id,
          user_id: user.id,
          storage_path: att.storage_path || "",
        })
        .then(() => {})
        .catch(() => {});
    }
  }

  const { data: msgRow, error: msgErr } = await sb
    .from("streambert_support_messages")
    .insert({
      ticket_id: ticket.id,
      sender_id: user.id,
      sender_role: "user",
      sender_name: userName,
      body:
        cleanBody ||
        (uploadedAttachments.length > 0
          ? "Төлбөрийн баримт илгээлээ. Шалгаж эрх нээж өгнө үү."
          : ""),
      attachments: uploadedAttachments,
      is_internal_note: false,
    })
    .select("*")
    .single();

  if (msgErr) {
    return { ok: false, error: msgErr.message };
  }

  // Run AI receipt OCR + Telegram alert in background without blocking ticket creation UX
  (async () => {
    let aiSummary = "";
    let duplicateAlert = false;
    if (preparedFiles.length > 0) {
      const ocrRes = await analyzeReceiptOnServer({
        ticketId: ticket.id,
        preparedFile: preparedFiles[0],
        expectedAmount: resolvedAmount,
        expectedAccount: expectedBankAccount,
        userUniqueId,
        userEmail: user.email || "",
      });
      if (ocrRes?.ok && ocrRes.aiVerification?.summaryMn) {
        aiSummary = ocrRes.aiVerification.summaryMn;
      }
      if (ocrRes?.duplicateWarning?.isDuplicate) {
        duplicateAlert = true;
      }
    }

    await notifySupportTelegramOnServer({
      ticketNo: ticket.ticket_no,
      isReply: false,
      hasReceipt: uploadedAttachments.length > 0,
      category: catMeta.id,
      requestedTier: tier,
      userName,
      userEmail: user.email || "",
      userUniqueId,
      planTitle: plan?.title || "",
      expectedAmount: resolvedAmount,
      aiSummary,
      duplicateAlert,
      messagePreview: cleanBody || msgRow?.body || "",
    });
  })().catch(() => {});

  emitSupportUpdatedEvent({ ticketId: ticket.id, action: "created" });
  return { ok: true, ticket, message: msgRow };
}

export async function sendSupportReply({
  ticket,
  senderUser,
  senderProfile,
  senderRole = "user",
  body = "",
  preparedFiles = [],
  isInternalNote = false,
  expectedBankAccount = "",
}) {
  const sb = getSupabase();
  if (!sb || !ticket?.id || !senderUser?.id) {
    return { ok: false, error: "Холболт эсвэл хүсэлтийн мэдээлэл дутуу байна." };
  }

  const cleanBody = String(body || "").trim();
  if (!cleanBody && preparedFiles.length === 0) {
    return { ok: false, error: "Зурвас эсвэл баримтын зураг оруулна уу." };
  }

  const uploadedAttachments = [];
  for (const pf of preparedFiles) {
    const att = await uploadReceiptToPrivateStorage({
      userId: senderRole === "admin" ? ticket.user_id : senderUser.id,
      ticketId: ticket.id,
      preparedFile: pf,
    });
    uploadedAttachments.push(att);

    if (pf.sha256 && senderRole === "user") {
      await sb
        .from("streambert_receipt_fingerprints")
        .insert({
          sha256: pf.sha256,
          ticket_id: ticket.id,
          user_id: senderUser.id,
          storage_path: att.storage_path || "",
        })
        .then(() => {})
        .catch(() => {});
    }
  }

  const senderName =
    senderRole === "admin"
      ? senderProfile?.full_name || "UZVERSE Админ"
      : senderProfile?.full_name ||
        senderProfile?.username ||
        senderUser.email?.split("@")[0] ||
        "Хэрэглэгч";

  const { data: msgRow, error } = await sb
    .from("streambert_support_messages")
    .insert({
      ticket_id: ticket.id,
      sender_id: senderUser.id,
      sender_role: senderRole,
      sender_name: senderName,
      body:
        cleanBody ||
        (uploadedAttachments.length > 0 ? "📎 Нэмэлт баримт хавсаргалаа." : ""),
      attachments: uploadedAttachments,
      is_internal_note: senderRole === "admin" ? Boolean(isInternalNote) : false,
    })
    .select("*")
    .single();

  if (error) {
    return { ok: false, error: error.message };
  }

  if (senderRole === "user") {
    (async () => {
      let aiSummary = "";
      let duplicateAlert = false;
      if (preparedFiles.length > 0) {
        const ocrRes = await analyzeReceiptOnServer({
          ticketId: ticket.id,
          preparedFile: preparedFiles[0],
          expectedAmount: ticket.expected_amount,
          expectedAccount: expectedBankAccount,
          userUniqueId: ticket.user_unique_id,
          userEmail: ticket.user_email,
        });
        if (ocrRes?.ok && ocrRes.aiVerification?.summaryMn) {
          aiSummary = ocrRes.aiVerification.summaryMn;
        }
        if (ocrRes?.duplicateWarning?.isDuplicate) {
          duplicateAlert = true;
        }
      }
      await notifySupportTelegramOnServer({
        ticketNo: ticket.ticket_no,
        isReply: true,
        hasReceipt: uploadedAttachments.length > 0,
        category: ticket.category,
        requestedTier: ticket.requested_tier,
        userName: ticket.user_name,
        userEmail: ticket.user_email,
        userUniqueId: ticket.user_unique_id,
        planTitle: ticket.plan_title,
        expectedAmount: ticket.expected_amount,
        aiSummary,
        duplicateAlert,
        messagePreview: cleanBody || msgRow?.body || "",
      });
    })().catch(() => {});
  }

  emitSupportUpdatedEvent({ ticketId: ticket.id, action: "reply" });
  return { ok: true, message: msgRow };
}

export async function fetchUserSupportTickets(userId) {
  const sb = getSupabase();
  if (!sb || !userId) return { tickets: [], migrationMissing: false };
  const { data, error } = await sb
    .from("streambert_support_tickets")
    .select("*")
    .eq("user_id", userId)
    .order("last_message_at", { ascending: false })
    .limit(40);

  if (error) {
    return {
      tickets: [],
      migrationMissing: isSupportMigrationMissingError(error),
      error: error.message,
    };
  }
  return { tickets: Array.isArray(data) ? data : [], migrationMissing: false };
}

export async function fetchSupportMessages(ticketId) {
  const sb = getSupabase();
  if (!sb || !ticketId) return [];
  const { data, error } = await sb
    .from("streambert_support_messages")
    .select("*")
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: true });
  if (error || !Array.isArray(data)) return [];
  return data;
}

export async function markSupportTicketRead(ticketId, role = "user") {
  const sb = getSupabase();
  if (!sb || !ticketId) return;
  const patch =
    role === "admin" ? { unread_by_admin: 0 } : { unread_by_user: 0 };
  await sb
    .from("streambert_support_tickets")
    .update(patch)
    .eq("id", ticketId)
    .then(() => emitSupportUpdatedEvent({ ticketId, action: "read" }))
    .catch(() => {});
}

export async function adminFetchSupportTickets({
  statusFilter = "active",
  categoryFilter = "all",
  searchQuery = "",
  limit = 80,
} = {}) {
  const sb = getSupabase();
  if (!sb) return { tickets: [], migrationMissing: false };

  let q = sb
    .from("streambert_support_tickets")
    .select("*")
    .order("last_message_at", { ascending: false })
    .limit(limit);

  if (statusFilter === "active") {
    q = q.in("status", ["open", "in_review"]);
  } else if (statusFilter && statusFilter !== "all") {
    q = q.eq("status", statusFilter);
  }

  if (categoryFilter === "payments") {
    q = q.in("category", ["payment_receipt", "payment_inquiry"]);
  } else if (categoryFilter && categoryFilter !== "all") {
    q = q.eq("category", categoryFilter);
  }

  const cleanSearch = String(searchQuery || "").trim();
  if (cleanSearch) {
    const numOnly = cleanSearch.replace(/^#?uz-?/i, "").trim();
    if (/^\d+$/.test(numOnly)) {
      q = q.or(
        `ticket_no.eq.${numOnly},user_unique_id.ilike.%${numOnly}%,user_email.ilike.%${cleanSearch}%`,
      );
    } else {
      const safe = cleanSearch.replace(/[,()]/g, "");
      q = q.or(
        `user_email.ilike.%${safe}%,user_name.ilike.%${safe}%,user_unique_id.ilike.%${safe}%,subject.ilike.%${safe}%`,
      );
    }
  }

  const { data, error } = await q;
  if (error) {
    return {
      tickets: [],
      migrationMissing: isSupportMigrationMissingError(error),
      error: error.message,
    };
  }
  return { tickets: Array.isArray(data) ? data : [], migrationMissing: false };
}

export async function adminUpdateSupportTicketStatus(ticketId, status) {
  const sb = getSupabase();
  if (!sb || !ticketId) return { ok: false, error: "Холболт алга." };
  const patch = {
    status,
    ...(status === "resolved" || status === "rejected"
      ? { resolved_at: new Date().toISOString() }
      : {}),
  };
  const { data, error } = await sb
    .from("streambert_support_tickets")
    .update(patch)
    .eq("id", ticketId)
    .select("*")
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  emitSupportUpdatedEvent({ ticketId, action: "status", status });
  return { ok: true, ticket: data };
}

export async function adminApprovePaymentTicket({
  ticket,
  tier = null,
  durationDays = 30,
  plan = null,
  amount = null,
  isLifetime = false,
  adminNote = "",
  adminUserId = null,
}) {
  const sb = getSupabase();
  if (!sb || !ticket?.id) {
    return { ok: false, error: "Хүсэлт сонгогдоогүй байна." };
  }

  const effectiveTier =
    tier ||
    (plan && isSecretPlan(plan) ? "secret" : null) ||
    ticket.requested_tier ||
    "vip";
  const effectiveDays = isLifetime
    ? 36500
    : plan
      ? getPlanDurationDays(plan)
      : Math.max(1, Number(durationDays) || 30);
  const effectiveAmount =
    amount != null
      ? Math.max(0, Math.round(Number(amount)))
      : plan?.price
        ? Math.round(Number(plan.price))
        : Number(ticket.expected_amount) || 0;
  const effectiveTitle =
    plan?.title ||
    ticket.plan_title ||
    (isLifetime
      ? `♾️ Хугацаагүй ${effectiveTier === "secret" ? "Secret" : "VIP"}`
      : `${effectiveDays} хоног ${effectiveTier === "secret" ? "Secret" : "VIP"}`);

  // 1. Primary path: Atomic PostgreSQL RPC
  try {
    const { data, error } = await sb.rpc("admin_approve_payment_ticket", {
      p_ticket_id: ticket.id,
      p_tier: effectiveTier,
      p_duration_days: effectiveDays,
      p_plan_id: plan?.id ? String(plan.id) : ticket.plan_id || "manual-bank",
      p_plan_title: effectiveTitle,
      p_amount: effectiveAmount,
      p_is_lifetime: Boolean(isLifetime),
      p_admin_note: String(adminNote || "").trim() || null,
    });

    if (!error && data?.ok) {
      emitSupportUpdatedEvent({ ticketId: ticket.id, action: "approved" });
      return { ok: true, ...data };
    }
  } catch {}

  // 2. Resilient fallback if RPC was not deployed yet
  const { data: targetProfile } = await sb
    .from("streambert_profiles")
    .select("*")
    .eq("id", ticket.user_id)
    .maybeSingle();

  const grantRes = await adminGrantVip({
    targetUser: targetProfile || { id: ticket.user_id },
    plan: isLifetime ? null : plan,
    customDays: !isLifetime && !plan ? effectiveDays : null,
    isLifetime: Boolean(isLifetime),
    adminUserId,
    note: `Баримт #UZ-${ticket.ticket_no}`,
    tier: effectiveTier,
  });

  if (!grantRes.ok) {
    return grantRes;
  }

  await sb
    .from("streambert_support_tickets")
    .update({
      status: "resolved",
      granted_vip: true,
      granted_tier: effectiveTier,
      granted_days: effectiveDays,
      granted_expiration: grantRes.newExpiration || null,
      resolved_by: adminUserId,
      resolved_at: new Date().toISOString(),
      unread_by_admin: 0,
    })
    .eq("id", ticket.id);

  await sb.from("streambert_support_messages").insert({
    ticket_id: ticket.id,
    sender_id: adminUserId,
    sender_role: "system",
    sender_name: "UZVERSE Систем",
    body: `🎉 Таны төлбөрийн баримт баталгаажиж «${effectiveTitle}» эрх амжилттай идэвхжлээ!${
      adminNote ? `\n💬 Админы тэмдэглэл: ${adminNote}` : ""
    }`,
    is_internal_note: false,
  });

  emitSupportUpdatedEvent({ ticketId: ticket.id, action: "approved" });
  return {
    ok: true,
    granted: true,
    tier: effectiveTier,
    planTitle: effectiveTitle,
    durationDays: effectiveDays,
    newExpiration: grantRes.newExpiration,
  };
}

export async function adminRescanTicketReceipt({
  ticket,
  attachment,
  expectedAccount = "",
  clientApiKey = "",
}) {
  const sb = getSupabase();
  if (!sb || !ticket?.id || !attachment) {
    return { ok: false, error: "Баримтын файл олдсонгүй." };
  }

  const signedUrl = await getReceiptSignedUrl(attachment);
  if (!signedUrl) {
    return { ok: false, error: "Баримтын холбоос үүсгэж чадсангүй." };
  }

  let base64 = "";
  let mimeType = attachment.mime_type || "image/webp";
  if (signedUrl.startsWith("data:")) {
    const [head, dataPart] = signedUrl.split(",");
    base64 = dataPart || "";
    const m = head.match(/^data:([^;]+)/i);
    if (m?.[1]) mimeType = m[1];
  } else {
    const resp = await fetch(signedUrl);
    if (!resp.ok) {
      return { ok: false, error: "Баримтын зургийг татаж чадсангүй." };
    }
    const buf = await resp.arrayBuffer();
    base64 = arrayBufferToBase64(buf);
  }

  const res = await callSupportServerApi("/api/support/analyze-receipt", {
    ticketId: ticket.id,
    imageBase64: base64,
    mimeType,
    sha256: attachment.sha256 || "",
    expectedAmount: ticket.expected_amount,
    expectedAccount,
    userUniqueId: ticket.user_unique_id,
    userEmail: ticket.user_email,
    ...(clientApiKey ? { clientApiKey } : {}),
  });

  if (!res?.ok) {
    return { ok: false, error: res?.error || "AI шинжилгээ амжилтгүй боллоо." };
  }

  // Also check duplicate receipt via RPC and persist via Admin RLS (works even without server service_role key!)
  let duplicateWarning = res.duplicateWarning || null;
  try {
    const { data: dupData } = await sb.rpc("admin_check_receipt_duplicates", {
      p_ticket_id: ticket.id,
      p_sha256: attachment.sha256 || null,
      p_transaction_ref: res.aiVerification?.detected?.transactionRef || null,
    });
    if (dupData?.isDuplicate) {
      duplicateWarning = {
        isDuplicate: true,
        detectedAt: new Date().toISOString(),
        matches: (dupData.matches || []).map((m) => ({
          ticketId: m.ticket_id,
          ticketNo: m.ticket_no,
          userEmail: m.user_email,
          userUniqueId: m.user_unique_id,
          status: m.status,
          grantedVip: m.granted_vip,
        })),
      };
    }
  } catch {}

  await sb
    .from("streambert_support_tickets")
    .update({
      ai_verification: res.aiVerification,
      ...(duplicateWarning ? { duplicate_warning: duplicateWarning } : {}),
    })
    .eq("id", ticket.id)
    .then(() => {})
    .catch(() => {});

  return {
    ok: true,
    aiVerification: res.aiVerification,
    duplicateWarning,
  };
}

/**
 * Live hook tracking unread support replies for the signed-in user,
 * open queue count for admins, and celebratory instant VIP activation toasts!
 */
export function useSupportNotifications({
  user,
  isAdmin = false,
  onVipActivated = null,
  enabled = true,
} = {}) {
  const [userUnreadCount, setUserUnreadCount] = useState(0);
  const [adminPendingCount, setAdminPendingCount] = useState(0);
  const grantedSeenRef = useRef(new Set());
  const initialLoadedRef = useRef(false);
  const onVipActivatedRef = useRef(onVipActivated);
  onVipActivatedRef.current = onVipActivated;

  const refreshCounts = useCallback(async () => {
    if (!enabled) return;
    const sb = getSupabase();
    if (!sb || !user?.id) {
      setUserUnreadCount(0);
      setAdminPendingCount(0);
      return;
    }

    try {
      const { data: myRows, error: myErr } = await sb
        .from("streambert_support_tickets")
        .select("id, ticket_no, unread_by_user, granted_vip, granted_tier, plan_title")
        .eq("user_id", user.id);

      if (!myErr && Array.isArray(myRows)) {
        let unreadSum = 0;
        for (const r of myRows) {
          unreadSum += Number(r.unread_by_user) || 0;
          if (r.granted_vip) {
            if (
              initialLoadedRef.current &&
              !grantedSeenRef.current.has(r.id)
            ) {
              grantedSeenRef.current.add(r.id);
              onVipActivatedRef.current?.(r);
            } else {
              grantedSeenRef.current.add(r.id);
            }
          }
        }
        initialLoadedRef.current = true;
        setUserUnreadCount(unreadSum);
      }

      if (isAdmin) {
        const { count, error: admErr } = await sb
          .from("streambert_support_tickets")
          .select("id", { count: "exact", head: true })
          .in("status", ["open", "in_review"]);
        if (!admErr) {
          setAdminPendingCount(count || 0);
        }
      } else {
        setAdminPendingCount(0);
      }
    } catch {}
  }, [user?.id, isAdmin, enabled]);

  const refreshCountsRef = useRef(refreshCounts);
  refreshCountsRef.current = refreshCounts;

  useEffect(() => {
    if (!enabled) return;
    grantedSeenRef.current = new Set();
    initialLoadedRef.current = false;
    refreshCounts();
  }, [refreshCounts, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const sb = getSupabase();
    if (!sb || !user?.id) return;

    const onLocalEvent = () => refreshCountsRef.current?.();
    window.addEventListener("streambert:support-updated", onLocalEvent);

    const channelPrefix = isAdmin
      ? `support-global-admin-${user.id}`
      : `support-user-${user.id}`;

    const cleanupRealtime = subscribeSupportRealtime(sb, channelPrefix, [
      {
        config: isAdmin
          ? {
              event: "*",
              schema: "public",
              table: "streambert_support_tickets",
            }
          : {
              event: "*",
              schema: "public",
              table: "streambert_support_tickets",
              filter: `user_id=eq.${user.id}`,
            },
        handler: () => {
          refreshCountsRef.current?.();
        },
      },
    ]);

    return () => {
      window.removeEventListener("streambert:support-updated", onLocalEvent);
      cleanupRealtime();
    };
  }, [user?.id, isAdmin, enabled]);

  return {
    userUnreadCount,
    adminPendingCount,
    refreshSupportCounts: refreshCounts,
  };
}
