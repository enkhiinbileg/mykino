import { storage, STORAGE_KEYS, secureStorage, getApiKey } from "./storage";
import {
  tmdbFetch,
  fetchImdbId,
  fetchEpisodeGroup,
  fetchAnilistData,
  buildAnilistSeasons,
  isAnimeContent,
} from "./api";
import { EPISODE_GROUP_IDS } from "./episodeMappings";
import { getSupabase, getSupabaseAuthHeaders } from "./supabase";
import { idbGet, idbSet, MEDIA_STORES } from "./mediaStorage";
import {
  getSubKey,
  hasMongolSubtitle,
  uploadMongolSrtText,
  isUntranslatedCueText,
  analyzeSrtMongolianCoverage,
  normalizeDialogueText,
  splitCueToSpeakerTurns,
  splitRawSrtBlocks,
} from "./mongolSubtitles";
import { addOrUpdateAdminItem, getAdminItem } from "./adminCatalog";
import { logAdminActivitiesBatch } from "./adminActivityLog";

const GEMINI_CONFIG_KEY = "geminiAiSubtitleConfig";
const GEMINI_IDB_BACKUP_KEY = "__gemini_config_backup_v2__";
const DEFAULT_KEY_COOLDOWN_MS = 60_000;
const _isTestRuntime =
  (typeof import.meta !== "undefined" && import.meta?.env?.MODE === "test") ||
  (typeof process !== "undefined" && Boolean(process?.env?.VITEST));

export const GEMINI_MODELS = [
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash (Шилдэг чанар + Хурд ⭐)",
  },
  {
    id: "gemini-3-flash-preview",
    label: "Gemini 3 Flash Preview (Хурдан & Тогтвортой ⚡)",
  },
  {
    id: "gemini-3.6-flash",
    label: "Gemini 3.6 Flash (Хурдан + Free Tier квот өндөр 🆓)",
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite (Хамгийн хямд & их квоттой 🚀)",
  },
  {
    id: "gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash-Lite (Хөнгөн нөөц модел)",
  },
  {
    id: "gemini-3.7-flash",
    label: "Gemini 3.7 Flash (Хурдан)",
  },
  {
    id: "gemini-4-carbon",
    label: "Gemini 4 Carbon (Paid — Хурд & Чанарын тэнцвэр)",
  },
  {
    id: "gemini-4-argon",
    label: "Gemini 4 Argon (Paid — Хамгийн өндөр уран сайхны)",
  },
  {
    id: "gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro Preview (Гүнзгий утга зүйн орчуулга)",
  },
];

export const SPEED_PROFILES = [
  {
    id: "auto",
    label: "✨ Автомат (Тэнцвэртэй — 120 мөр/багц)",
  },
  {
    id: "fast",
    label: "⚡ Хурдан горим (Tier 1 Pay-as-you-go — 6x+ зэрэгцээ)",
  },
  {
    id: "economy",
    label: "🆓 Хэмнэлттэй (Free Tier 20 RPD — Том багц + Flash-Lite)",
  },
];

const DEPRECATED_GEMINI_MODELS = new Set([
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
]);

export const FREE_MODEL_FALLBACK_ORDER = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.7-flash",
];

// Prioritized runtime failover order: excludes models that consistently hang past timeout (e.g. 3.6-flash).
const RESILIENT_TEXT_MODEL_FALLBACKS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.7-flash",
  "gemini-3.8-flash",
];

const ACTUAL_GEMINI_MODEL_MAP = {
  "gemini-2.5-flash": "gemini-3.8-flash",
  "gemini-2.5-flash-lite": "gemini-3.8-flash",
  "gemini-2.5-pro": "gemini-3.8-flash",
  "gemini-2.0-flash": "gemini-3.8-flash",
  "gemini-3.1-flash-image": "gemini-3.1-flash-image-preview",
  "gemini-3-pro-image": "gemini-3-pro-image-preview",
};

export function resolveActualGeminiModel(model) {
  const clean = String(model || "gemini-3.8-flash").trim();
  return ACTUAL_GEMINI_MODEL_MAP[clean] || clean;
}

/**
 * Format elapsed milliseconds as MM:SS or H:MM:SS for live job timers.
 */
export function formatElapsedDuration(ms = 0) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, "0");
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * Compute smooth overall percentage (0..100) across targets and current item sub-progress.
 */
export function computeJobProgressPercent({
  targetIndex = 0,
  totalTargets = 1,
  itemPct = 0,
  metaWeight = 0,
  metaPct = 100,
  isMetaPhase = false,
} = {}) {
  const safeMetaWeight = Math.max(0, Math.min(20, Number(metaWeight) || 0));
  if (isMetaPhase) {
    const mFrac = Math.max(0, Math.min(100, Number(metaPct) || 0)) / 100;
    return Math.max(1, Math.min(safeMetaWeight || 8, Math.round(mFrac * (safeMetaWeight || 8))));
  }
  const safeTotal = Math.max(1, Number(totalTargets) || 1);
  const safeIdx = Math.max(0, Math.min(safeTotal, Number(targetIndex) || 0));
  const safeItem = Math.max(0, Math.min(100, Number(itemPct) || 0)) / 100;
  const itemSpan = 100 - safeMetaWeight;
  const raw = safeMetaWeight + ((safeIdx + safeItem) / safeTotal) * itemSpan;
  return Math.max(2, Math.min(100, Math.round(raw)));
}

export const SOURCE_SUB_LANGS = [
  { code: "en", label: "Англи (English) — Хамгийн элбэг" },
  { code: "ko", label: "Солонгос (Korean)" },
  { code: "zh", label: "Хятад (Chinese)" },
  { code: "ja", label: "Япон (Japanese)" },
  { code: "ru", label: "Орос (Russian)" },
];

/**
 * Parse a multi-line or comma/semicolon-separated string (or array) of Gemini API keys
 * into a deduplicated array of clean key strings. Supports inline `# comments`.
 */
export function parseGeminiApiKeys(rawInput) {
  if (!rawInput) return [];
  const rawList = Array.isArray(rawInput) ? rawInput : [String(rawInput)];
  const seen = new Set();
  const keys = [];

  for (const item of rawList) {
    const lines = String(item || "").split(/\r?\n/);
    for (const line of lines) {
      const withoutComment = line
        .replace(/#.*$/, "")
        .trim()
        .replace(/^(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=\s*/i, "")
        .trim()
        .replace(/^["']|["']$/g, "");
      if (!withoutComment) continue;
      const parts = withoutComment.split(/[,;\s]+/);
      for (const part of parts) {
        const clean = part.trim().replace(/^["']|["']$/g, "");
        if (clean.length >= 10 && !seen.has(clean)) {
          seen.add(clean);
          keys.push(clean);
        }
      }
    }
  }
  return keys;
}

export function maskApiKey(key = "") {
  const clean = String(key || "").trim();
  if (clean.length <= 10) return clean ? "***" : "";
  return `${clean.slice(0, 6)}…${clean.slice(-4)}`;
}

export function getGeminiSubtitleConfig() {
  const saved = storage.get(GEMINI_CONFIG_KEY) || {};
  const envKeys =
    (typeof import.meta !== "undefined" &&
      (import.meta.env?.VITE_GEMINI_API_KEYS ||
        import.meta.env?.VITE_GEMINI_API_KEY)) ||
    "";
  const rawModel = saved.model || "gemini-3.8-flash";
  const safeModel = DEPRECATED_GEMINI_MODELS.has(rawModel)
    ? "gemini-3.8-flash"
    : rawModel;
  const rawKeyText = (saved.apiKey ?? envKeys ?? "").trim();
  const apiKeys = parseGeminiApiKeys(rawKeyText);
  const cooldownSeconds = Math.max(
    15,
    Math.min(300, Number(saved.cooldownSeconds) || 60),
  );
  const speedProfile = ["auto", "fast", "economy"].includes(saved.speedProfile)
    ? saved.speedProfile
    : "auto";
  const hybridRouting = saved.hybridRouting !== false;
  const execDefaults = resolveBatchExecutionConfig(
    { speedProfile },
    apiKeys.length,
  );
  return {
    apiKey: rawKeyText,
    apiKeys,
    model: safeModel,
    sourceLang: saved.sourceLang || "en",
    speedProfile,
    hybridRouting,
    batchSize: execDefaults.batchSize,
    parallelBatches: execDefaults.parallelBatches,
    cooldownSeconds,
    autoModelFallback: saved.autoModelFallback !== false,
  };
}

/**
 * Resolve optimal batch size & parallel concurrency based on speed profile and key count.
 */
export function resolveBatchExecutionConfig(cfg = {}, keyCount = 1) {
  const profile = cfg?.speedProfile || "auto";
  const keys = Math.max(Number(keyCount) || 0, 1);
  if (profile === "fast") {
    return {
      batchSize: 200,
      parallelBatches: Math.max(6, Math.min(keys * 3, 10)),
    };
  }
  if (profile === "economy") {
    return {
      batchSize: 260,
      parallelBatches: keys > 1 ? Math.min(keys, 3) : 1,
    };
  }
  return {
    batchSize: 120,
    parallelBatches: keys > 1 ? Math.min(keys, 6) : 3,
  };
}

/**
 * Route metadata/title translation vs high-volume .SRT batch translation across models.
 * Metadata stays on gemini-3.8-flash for natural Mongolian phrasing; economy subtitles can route to Flash-Lite.
 */
export function resolveTaskGeminiModel(
  taskType = "subtitle",
  requestedModel = "",
  cfg = {},
) {
  const base = resolveActualGeminiModel(
    requestedModel || cfg?.model || "gemini-3.8-flash",
  );
  if (cfg?.hybridRouting === false) return base;

  const isPremium =
    base === "gemini-4-argon" ||
    base === "gemini-4-carbon" ||
    base === "gemini-3.1-pro-preview";
  if (taskType === "metadata") {
    return isPremium ? base : "gemini-3.8-flash";
  }
  if (taskType === "subtitle" && cfg?.speedProfile === "economy" && !isPremium) {
    return "gemini-3.5-flash-lite";
  }
  return base;
}

/**
 * Attach valid thinkingConfig for Gemini 3.x/4.x text requests (dramatically cutting latency & output token cost)
 * and strip incompatible thinking fields on image or older 2.x models.
 */
const DEFAULT_GEMINI_SAFETY_SETTINGS = [
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
];

export function applyGeminiThinkingConfig(
  rawBody = {},
  modelName = "",
  defaultLevel = "low",
) {
  const cleanModel = String(modelName || "").toLowerCase();
  const isImageRequest =
    cleanModel.includes("image") ||
    (Array.isArray(rawBody?.generationConfig?.responseModalities) &&
      rawBody.generationConfig.responseModalities.includes("IMAGE"));

  const baseGenCfg = { ...(rawBody?.generationConfig || {}) };
  const withSafety =
    !isImageRequest && !Array.isArray(rawBody?.safetySettings)
      ? { ...rawBody, safetySettings: DEFAULT_GEMINI_SAFETY_SETTINGS }
      : { ...rawBody };

  if (isImageRequest || !/^gemini-[34]/i.test(cleanModel)) {
    delete baseGenCfg.thinkingConfig;
    return { ...withSafety, generationConfig: baseGenCfg };
  }

  const requestedLevel =
    baseGenCfg.thinkingConfig?.thinkingLevel || defaultLevel || "low";
  // gemini-3.6 / 3.7 / 3.8 only support low | medium | high (minimal triggers 400 validation error)
  const safeLevel =
    requestedLevel === "minimal" &&
    (cleanModel.includes("3.8") ||
      cleanModel.includes("3.7") ||
      cleanModel.includes("3.6"))
      ? "low"
      : requestedLevel;

  return {
    ...withSafety,
    generationConfig: {
      ...baseGenCfg,
      thinkingConfig: { thinkingLevel: safeLevel },
    },
  };
}

export function saveGeminiSubtitleConfig(partial, { syncServer = true } = {}) {
  const current = getGeminiSubtitleConfig();
  const nextRawKey =
    partial.apiKeys !== undefined
      ? parseGeminiApiKeys(partial.apiKeys).join("\n")
      : (partial.apiKey ?? current.apiKey ?? "").trim();
  const apiKeys = parseGeminiApiKeys(nextRawKey);
  const normalizedRawKey = apiKeys.join("\n");
  const nextSpeedProfile = partial.speedProfile ?? current.speedProfile ?? "auto";
  const execDefaults = resolveBatchExecutionConfig(
    { speedProfile: nextSpeedProfile },
    apiKeys.length,
  );
  const next = {
    ...current,
    ...partial,
    speedProfile: nextSpeedProfile,
    batchSize: partial.batchSize ?? execDefaults.batchSize,
    parallelBatches: partial.parallelBatches ?? execDefaults.parallelBatches,
    apiKey: normalizedRawKey,
    apiKeys,
  };
  storage.set(GEMINI_CONFIG_KEY, next);
  try {
    idbSet(MEDIA_STORES.SUBTITLES, GEMINI_IDB_BACKUP_KEY, next).catch(() => {});
  } catch {}
  if (syncServer && typeof window !== "undefined") {
    getSupabaseAuthHeaders({ "Content-Type": "application/json" })
      .then((headers) =>
        fetch("/api/ai/keys", {
          method: "POST",
          headers,
          body: JSON.stringify({ apiKeys }),
        }),
      )
      .then((res) => {
        if (res.ok) {
          _serverHasKeyCache = apiKeys.length > 0;
          _serverKeyCountCache = apiKeys.length;
        }
      })
      .catch(() => {});
  }
  _syncKeyPoolWithConfig(next.apiKeys);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:gemini-config-changed", { detail: next }),
    );
  }
  return next;
}

/**
 * Add one or more new Gemini API keys to the existing pool without losing existing keys.
 */
export function addGeminiApiKeys(newKeysInput) {
  const incoming = parseGeminiApiKeys(newKeysInput);
  const current = getGeminiSubtitleConfig();
  const existingSet = new Set(current.apiKeys);
  let addedCount = 0;
  const merged = [...current.apiKeys];
  for (const k of incoming) {
    if (!existingSet.has(k)) {
      existingSet.add(k);
      merged.push(k);
      addedCount++;
    }
  }
  const updated = saveGeminiSubtitleConfig({ apiKeys: merged });
  return {
    addedCount,
    totalCount: updated.apiKeys.length,
    config: updated,
  };
}

/**
 * Remove a single Gemini API key from the pool.
 */
export function removeGeminiApiKey(keyToRemove) {
  const cleanTarget = String(keyToRemove || "").trim();
  const current = getGeminiSubtitleConfig();
  const filtered = current.apiKeys.filter((k) => k !== cleanTarget);
  _keyPoolStates.delete(cleanTarget);
  return saveGeminiSubtitleConfig({ apiKeys: filtered });
}

let _hydratedPromise = null;
let _hydratedWithAuth = false;
/**
 * Automatically restore Gemini API keys from IndexedDB or Server (.env.local / Vercel)
 * if localStorage was cleared or opened on a new domain/port/window.
 * Re-checks cleanly after Supabase sign-in if the initial pre-login probe got 401.
 */
export async function hydrateGeminiConfigFromBackups({ force = false } = {}) {
  if (
    !force &&
    _hydratedPromise &&
    (_hydratedWithAuth || getGeminiSubtitleConfig().apiKeys.length > 0)
  ) {
    return _hydratedPromise;
  }
  const run = (async () => {
    const current = getGeminiSubtitleConfig();
    let mergedKeys = [...current.apiKeys];
    let serverKeys = [];
    let statusSucceeded = false;

    // 1. Check IndexedDB backup
    try {
      const idbBackup = await idbGet(
        MEDIA_STORES.SUBTITLES,
        GEMINI_IDB_BACKUP_KEY,
      );
      if (idbBackup?.apiKey || idbBackup?.apiKeys) {
        const fromIdb = parseGeminiApiKeys(
          idbBackup.apiKeys || idbBackup.apiKey,
        );
        for (const k of fromIdb) {
          if (!mergedKeys.includes(k)) mergedKeys.push(k);
        }
      }
    } catch {}

    // 2. Check Server keys (requires Admin Bearer JWT on live Vercel; bounded 4s timeout)
    if (force || mergedKeys.length === 0) {
      const controller =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller
        ? setTimeout(() => controller.abort(), 4_000)
        : null;
      try {
        const headers = await getSupabaseAuthHeaders();
        const res = await fetch("/api/ai/status", {
          headers,
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (res.ok) {
          const data = await res.json();
          statusSucceeded = true;
          const prevHas = _serverHasKeyCache;
          const prevCount = _serverKeyCountCache;
          _serverHasKeyCache = !!data?.hasKey;
          _serverKeyCountCache =
            Number(data?.keyCount) || (_serverHasKeyCache ? 1 : 0);
          if (Array.isArray(data?.keys) && data.keys.length > 0) {
            serverKeys = parseGeminiApiKeys(data.keys);
            for (const k of serverKeys) {
              if (!mergedKeys.includes(k)) mergedKeys.push(k);
            }
          }
          if (
            typeof window !== "undefined" &&
            (prevHas !== _serverHasKeyCache || prevCount !== _serverKeyCountCache)
          ) {
            window.dispatchEvent(
              new CustomEvent("streambert:gemini-config-changed", {
                detail: getGeminiSubtitleConfig(),
              }),
            );
          }
        }
      } catch {} finally {
        if (timer) clearTimeout(timer);
      }
    }

    if (statusSucceeded) {
      _hydratedWithAuth = true;
    }

    const serverSet = new Set(serverKeys);
    const serverNeedsSync = mergedKeys.some((k) => !serverSet.has(k));

    if (mergedKeys.length > current.apiKeys.length) {
      saveGeminiSubtitleConfig(
        { apiKeys: mergedKeys },
        { syncServer: serverNeedsSync },
      );
    } else if (serverNeedsSync && mergedKeys.length > 0) {
      getSupabaseAuthHeaders({ "Content-Type": "application/json" })
        .then((headers) =>
          fetch("/api/ai/keys", {
            method: "POST",
            headers,
            body: JSON.stringify({ apiKeys: mergedKeys }),
          }),
        )
        .catch(() => {});
    }
    return getGeminiSubtitleConfig();
  })();
  _hydratedPromise = run;
  return run;
}

if (!_isTestRuntime && typeof window !== "undefined") {
  setTimeout(() => {
    hydrateGeminiConfigFromBackups().catch(() => {});
    try {
      const sb = getSupabase();
      sb?.auth?.onAuthStateChange?.((event, session) => {
        if (
          session?.access_token &&
          (event === "INITIAL_SESSION" ||
            event === "SIGNED_IN" ||
            event === "TOKEN_REFRESHED")
        ) {
          hydrateGeminiConfigFromBackups({ force: true }).catch(() => {});
        }
      });
    } catch {}
  }, 150);
}

// ── Multi-Key Pool & Rate-Limit Rotation Manager ─────────────────────────────
const _keyPoolStates = new Map(); // key -> { status, cooldownUntil, lastError, successCount, rateLimitCount, verified, latencyMs, testing }
const _keyPoolListeners = new Set();
let _roundRobinCursor = 0;

function _ensureKeyState(key) {
  if (!_keyPoolStates.has(key)) {
    _keyPoolStates.set(key, {
      status: "ready", // "ready" | "cooldown" | "exhausted"
      cooldownUntil: 0,
      lastError: "",
      successCount: 0,
      rateLimitCount: 0,
      verified: false,
      latencyMs: null,
      testing: false,
    });
  }
  const st = _keyPoolStates.get(key);
  if (st.status === "cooldown" && st.cooldownUntil <= Date.now()) {
    st.status = "ready";
    st.cooldownUntil = 0;
  }
  return st;
}

function _emitKeyPoolStatus() {
  const snapshot = getGeminiKeyPoolStatus();
  for (const fn of _keyPoolListeners) {
    try {
      fn(snapshot);
    } catch {}
  }
}

function _syncKeyPoolWithConfig(keys = []) {
  for (const k of keys) {
    _ensureKeyState(k);
  }
  _emitKeyPoolStatus();
}

export function getGeminiKeyPoolStatus(explicitKeys = null) {
  const keys = Array.isArray(explicitKeys)
    ? explicitKeys
    : getGeminiSubtitleConfig().apiKeys;
  const now = Date.now();
  const items = keys.map((k, idx) => {
    const st = _ensureKeyState(k);
    const remainingSec =
      st.status === "cooldown" && st.cooldownUntil > now
        ? Math.ceil((st.cooldownUntil - now) / 1000)
        : 0;
    return {
      index: idx + 1,
      key: k,
      masked: maskApiKey(k),
      status: st.status,
      cooldownUntil: st.cooldownUntil,
      remainingSec,
      lastError: st.lastError,
      successCount: st.successCount,
      rateLimitCount: st.rateLimitCount,
      verified: !!st.verified,
      latencyMs: st.latencyMs,
      testing: !!st.testing,
    };
  });

  return {
    total: items.length,
    readyCount: items.filter((i) => i.status === "ready").length,
    cooldownCount: items.filter((i) => i.status === "cooldown").length,
    exhaustedCount: items.filter((i) => i.status === "exhausted").length,
    verifiedCount: items.filter((i) => i.verified).length,
    items,
  };
}

export function subscribeGeminiKeyPool(listener) {
  _keyPoolListeners.add(listener);
  listener(getGeminiKeyPoolStatus());
  return () => _keyPoolListeners.delete(listener);
}

const MODEL_DEGRADED_COOLDOWN_MS = 180_000;
const MODEL_VERIFIED_TTL_MS = 300_000;
const _modelHealthMap = new Map(); // model -> { degradedUntil, verifiedUntil, failCount, lastError }

function _markModelHealthy(modelName) {
  const resolved = resolveActualGeminiModel(modelName);
  if (!resolved) return;
  _modelHealthMap.set(resolved, {
    degradedUntil: 0,
    verifiedUntil: Date.now() + MODEL_VERIFIED_TTL_MS,
    failCount: 0,
    lastError: "",
  });
}

function _markModelDegraded(modelName, status = 0, errMsg = "") {
  const resolved = resolveActualGeminiModel(modelName);
  if (!resolved) return;
  const prev = _modelHealthMap.get(resolved) || {
    degradedUntil: 0,
    verifiedUntil: 0,
    failCount: 0,
    lastError: "",
  };
  const failCount = (prev.failCount || 0) + 1;
  // Previously verified healthy models get a brief 10s cooldown on a single 503 spike;
  // unverified/flaky models (e.g. 3.8/3.7) or 504 timeouts cool down for 3 minutes immediately.
  const wasHealthy = prev.verifiedUntil > 0;
  const cooldownMs =
    status === 404
      ? 600_000
      : status === 503 && wasHealthy && failCount === 1
        ? 10_000
        : MODEL_DEGRADED_COOLDOWN_MS;
  _modelHealthMap.set(resolved, {
    degradedUntil: Date.now() + cooldownMs,
    verifiedUntil: wasHealthy && failCount === 1 ? prev.verifiedUntil : 0,
    failCount,
    lastError: String(errMsg || `HTTP ${status}`),
  });
}

function _isModelInCooldown(modelName) {
  const resolved = resolveActualGeminiModel(modelName);
  if (!resolved) return false;
  const st = _modelHealthMap.get(resolved);
  return Boolean(st && st.degradedUntil > Date.now());
}

function _isModelRecentlyVerified(modelName) {
  const resolved = resolveActualGeminiModel(modelName);
  if (!resolved) return false;
  const st = _modelHealthMap.get(resolved);
  return Boolean(st && st.verifiedUntil > Date.now() && !(st.degradedUntil > Date.now()));
}

export function resetGeminiModelHealthStates() {
  _modelHealthMap.clear();
}

export function resetGeminiKeyPoolStates() {
  for (const st of _keyPoolStates.values()) {
    st.status = "ready";
    st.cooldownUntil = 0;
    st.lastError = "";
  }
  _modelHealthMap.clear();
  _emitKeyPoolStatus();
}

function _isDailyOrPermanentQuotaError(status, errMsg = "") {
  if (status === 401 || status === 402 || status === 403) return true;
  if (status === 400 && /api[_\s-]?key[_\s-]?invalid|key not valid/i.test(errMsg)) {
    return true;
  }
  if (
    /per[_\s-]?day|perday|daily|quota.*day|billing|credit|depleted|suspended/i.test(
      errMsg,
    )
  ) {
    return true;
  }
  return false;
}

function _parseRetryCooldownMs(errJson, fallbackMs = DEFAULT_KEY_COOLDOWN_MS) {
  try {
    const details = errJson?.error?.details;
    if (Array.isArray(details)) {
      for (const d of details) {
        const delayStr = d?.retryDelay || d?.metadata?.retryDelay;
        if (typeof delayStr === "string") {
          const m = delayStr.match(/(\d+(?:\.\d+)?)\s*s/i);
          if (m) {
            const ms = Math.ceil(Number(m[1]) * 1000) + 1000;
            return Math.max(15_000, Math.min(120_000, ms));
          }
        }
      }
    }
    const msg = String(errJson?.error?.message || "");
    const m = msg.match(/retry in\s+(\d+(?:\.\d+)?)\s*s/i);
    if (m) {
      const ms = Math.ceil(Number(m[1]) * 1000) + 1000;
      return Math.max(15_000, Math.min(120_000, ms));
    }
  } catch {}
  return fallbackMs;
}

export function markGeminiKeyResult(
  key,
  { ok, status, errJson, errMsg, cooldownMs, latencyMs },
) {
  if (!key) return;
  const st = _ensureKeyState(key);
  st.testing = false;
  if (ok) {
    st.status = "ready";
    st.cooldownUntil = 0;
    st.lastError = "";
    st.verified = true;
    if (typeof latencyMs === "number") st.latencyMs = latencyMs;
    st.successCount += 1;
    _emitKeyPoolStatus();
    return;
  }

  const message =
    errMsg || errJson?.error?.message || `HTTP ${status || "error"}`;
  st.lastError = message;

  if (_isDailyOrPermanentQuotaError(status, message)) {
    st.status = "exhausted";
    st.cooldownUntil = 0;
    _emitKeyPoolStatus();
    return;
  }

  if (status === 429 || status === 503) {
    const cfg = getGeminiSubtitleConfig();
    const defaultMs = cooldownMs || (cfg.cooldownSeconds || 60) * 1000;
    const waitMs = _parseRetryCooldownMs(errJson, defaultMs);
    st.status = "cooldown";
    st.cooldownUntil = Date.now() + waitMs;
    st.rateLimitCount += 1;
    _emitKeyPoolStatus();
  }
}

/**
 * Live-test a single Gemini API key against Google's endpoint.
 */
export async function testSingleGeminiApiKey(key, model = "") {
  const cleanKey = String(key || "").trim();
  if (!cleanKey) return { ok: false, message: "Түлхүүр хоосон байна" };
  const cfg = getGeminiSubtitleConfig();
  const targetModel = resolveActualGeminiModel(
    model || cfg.model || "gemini-3.8-flash",
  );
  const st = _ensureKeyState(cleanKey);
  st.testing = true;
  _emitKeyPoolStatus();

  const startedAt = Date.now();
  const modelsToTry = [
    targetModel,
    ..._buildCandidateFallbackModels(targetModel),
  ];

  let lastFailure = { status: 0, message: "Сүлжээний алдаа" };

  for (let idx = 0; idx < modelsToTry.length; idx++) {
    const m = modelsToTry[idx];
    const hasMoreModels = idx < modelsToTry.length - 1;
    const timeoutHandle = _createTimeoutFetchSignal(null, 12_000);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: timeoutHandle.signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "OK" }] }],
          generationConfig: { maxOutputTokens: 4, temperature: 0 },
        }),
      });
      timeoutHandle.cleanup();
      const latencyMs = Date.now() - startedAt;
      if (res.ok) {
        _markModelHealthy(m);
        markGeminiKeyResult(cleanKey, {
          ok: true,
          status: res.status,
          latencyMs,
        });
        return {
          ok: true,
          status: res.status,
          latencyMs,
          modelUsed: m,
          message: `✓ Хэвийн ажиллаж байна (${latencyMs}ms)`,
        };
      }

      const errJson = await res.json().catch(() => ({}));
      const errMsg = errJson?.error?.message || `HTTP ${res.status}`;
      lastFailure = { status: res.status, errJson, message: errMsg };
      if (
        (res.status === 503 || _isGeminiModelUnavailable(res.status, errMsg)) &&
        hasMoreModels
      ) {
        _markModelDegraded(m, res.status, errMsg);
        continue;
      }
      markGeminiKeyResult(cleanKey, {
        ok: false,
        status: res.status,
        errJson,
        errMsg,
      });
      return {
        ok: false,
        status: res.status,
        message: errMsg,
      };
    } catch (err) {
      timeoutHandle.cleanup();
      const msg = timeoutHandle.didTimeout()
        ? `${m} хариу өгөлгүй удлаа (12s timeout)`
        : err?.message || "Сүлжээний алдаа";
      lastFailure = { status: timeoutHandle.didTimeout() ? 504 : 0, message: msg };
      if (hasMoreModels) {
        _markModelDegraded(m, lastFailure.status, msg);
        continue;
      }
      st.testing = false;
      st.lastError = msg;
      _emitKeyPoolStatus();
      return {
        ok: false,
        status: lastFailure.status,
        message: st.lastError,
      };
    }
  }
  st.testing = false;
  st.lastError = lastFailure.message;
  _emitKeyPoolStatus();
  return {
    ok: false,
    status: lastFailure.status || 404,
    message: lastFailure.message || "Модел олдсонгүй",
  };
}

/**
 * Test all configured Gemini API keys in parallel and return a summary.
 */
export async function testAllGeminiApiKeys(model = "") {
  const keys = getGeminiSubtitleConfig().apiKeys;
  if (keys.length === 0) {
    return { total: 0, okCount: 0, failCount: 0, results: [] };
  }
  const results = await Promise.all(
    keys.map((k) => testSingleGeminiApiKey(k, model)),
  );
  const okCount = results.filter((r) => r.ok).length;
  return {
    total: keys.length,
    okCount,
    failCount: keys.length - okCount,
    results,
  };
}

/**
 * Pick the next available API key using Round-Robin.
 * Returns { key, index, waitMs } or null if all keys are permanently exhausted.
 */
export function acquireNextGeminiKey(explicitKeys = null) {
  const keys = Array.isArray(explicitKeys)
    ? explicitKeys
    : getGeminiSubtitleConfig().apiKeys;
  if (!keys || keys.length === 0) return null;

  const n = keys.length;
  // 1. Look for an immediately ready key in round-robin order
  for (let offset = 0; offset < n; offset++) {
    const idx = (_roundRobinCursor + offset) % n;
    const candidate = keys[idx];
    const st = _ensureKeyState(candidate);
    if (st.status === "ready") {
      _roundRobinCursor = (idx + 1) % n;
      return { key: candidate, index: idx + 1, total: n, waitMs: 0 };
    }
  }

  // 2. If none ready, find the cooldown key that wakes up soonest
  let earliestIdx = -1;
  let earliestUntil = Infinity;
  for (let idx = 0; idx < n; idx++) {
    const st = _ensureKeyState(keys[idx]);
    if (st.status === "cooldown" && st.cooldownUntil < earliestUntil) {
      earliestUntil = st.cooldownUntil;
      earliestIdx = idx;
    }
  }

  if (earliestIdx !== -1) {
    _roundRobinCursor = (earliestIdx + 1) % n;
    const waitMs = Math.max(200, earliestUntil - Date.now());
    return {
      key: keys[earliestIdx],
      index: earliestIdx + 1,
      total: n,
      waitMs,
    };
  }

  // 3. All keys are marked exhausted
  return null;
}

let _bgTimerWorker = null;
let _bgTimerWorkerFailed = false;
let _bgTimerNextId = 1;
const _bgTimerCallbacks = new Map();

function _getBgTimerWorker() {
  if (_bgTimerWorkerFailed) return null;
  if (_bgTimerWorker) return _bgTimerWorker;
  if (
    typeof window === "undefined" ||
    typeof Worker === "undefined" ||
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    _bgTimerWorkerFailed = true;
    return null;
  }
  try {
    const workerSrc =
      "const timers=new Map();self.onmessage=function(e){const d=e.data||{};if(d.type==='wait'){const id=d.id;const tid=setTimeout(()=>{timers.delete(id);self.postMessage({id});},Math.max(0,Number(d.ms)||0));timers.set(id,tid);}else if(d.type==='cancel'){const tid=timers.get(d.id);if(tid!==undefined){clearTimeout(tid);timers.delete(d.id);}}};";
    const blob = new Blob([workerSrc], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    worker.onmessage = (ev) => {
      const id = ev?.data?.id;
      const cb = _bgTimerCallbacks.get(id);
      if (cb) {
        _bgTimerCallbacks.delete(id);
        cb();
      }
    };
    worker.onerror = () => {
      _bgTimerWorkerFailed = true;
      try {
        worker.terminate();
      } catch {}
      _bgTimerWorker = null;
      try {
        URL.revokeObjectURL(url);
      } catch {}
    };
    _bgTimerWorker = worker;
    return worker;
  } catch {
    _bgTimerWorkerFailed = true;
    return null;
  }
}

/**
 * Schedule a timeout backed by an inline Web Worker (when available) + main-thread timer
 * so Chromium background-tab throttling does not stall active translation jobs.
 */
function _scheduleBgTimeout(cb, ms) {
  const delay = Math.max(0, Number(ms) || 0);
  let settled = false;
  let workerId = null;
  let mainTimer = null;

  const trigger = () => {
    if (settled) return;
    settled = true;
    if (mainTimer !== null) clearTimeout(mainTimer);
    if (workerId !== null && _bgTimerWorker) {
      _bgTimerCallbacks.delete(workerId);
      try {
        _bgTimerWorker.postMessage({ type: "cancel", id: workerId });
      } catch {}
    }
    cb();
  };

  mainTimer = setTimeout(trigger, delay);
  const worker = _getBgTimerWorker();
  if (worker) {
    workerId = _bgTimerNextId++;
    _bgTimerCallbacks.set(workerId, trigger);
    try {
      worker.postMessage({ type: "wait", id: workerId, ms: delay });
    } catch {
      _bgTimerCallbacks.delete(workerId);
      workerId = null;
    }
  }

  return () => {
    if (settled) return;
    settled = true;
    if (mainTimer !== null) clearTimeout(mainTimer);
    if (workerId !== null && _bgTimerWorker) {
      _bgTimerCallbacks.delete(workerId);
      try {
        _bgTimerWorker.postMessage({ type: "cancel", id: workerId });
      } catch {}
    }
  };
}

function _sleepWithSignal(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Орчуулгыг зогсоолоо"));
      return;
    }
    const cancelTimer = _scheduleBgTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      cancelTimer();
      reject(new Error("Орчуулгыг зогсоолоо"));
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

/**
 * Combine an optional caller AbortSignal with a per-request timeout.
 * Caller aborts propagate synchronously to the returned signal.
 */
function _createTimeoutFetchSignal(parentSignal, timeoutMs = 45_000) {
  const controller = new AbortController();
  let timedOut = false;

  if (parentSignal?.aborted) {
    controller.abort(
      parentSignal.reason || new DOMException("Aborted", "AbortError"),
    );
    return {
      signal: controller.signal,
      didTimeout: () => false,
      cancelTimer: () => {},
      cleanup: () => {},
    };
  }

  let cancelTimerFn = () => {};
  const onParentAbort = () => {
    cancelTimerFn();
    controller.abort(
      parentSignal?.reason || new DOMException("Aborted", "AbortError"),
    );
  };
  parentSignal?.addEventListener?.("abort", onParentAbort, { once: true });

  if (timeoutMs > 0) {
    cancelTimerFn = _scheduleBgTimeout(() => {
      timedOut = true;
      controller.abort(
        new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError"),
      );
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut && !parentSignal?.aborted,
    cancelTimer: () => cancelTimerFn(),
    cleanup: () => {
      cancelTimerFn();
      parentSignal?.removeEventListener?.("abort", onParentAbort);
    },
  };
}

function _raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new Error("Орчуулгыг зогсоолоо"));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Error("Орчуулгыг зогсоолоо"));
    signal.addEventListener?.("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (val) => {
        signal.removeEventListener?.("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener?.("abort", onAbort);
        reject(err);
      },
    );
  });
}

let _serverHasKeyCache = null;
let _serverKeyCountCache = 0;
export async function checkServerGeminiStatus(force = false) {
  if (!force && _serverHasKeyCache !== null) return _serverHasKeyCache;
  try {
    const headers = await getSupabaseAuthHeaders();
    const res = await fetch("/api/ai/status", { headers });
    if (res.ok) {
      const data = await res.json();
      const prevHas = _serverHasKeyCache;
      const prevCount = _serverKeyCountCache;
      _serverHasKeyCache = !!data?.hasKey;
      _serverKeyCountCache = Number(data?.keyCount) || (_serverHasKeyCache ? 1 : 0);
      _hydratedWithAuth = true;
      if (Array.isArray(data?.keys) && data.keys.length > 0) {
        const current = getGeminiSubtitleConfig();
        if (current.apiKeys.length === 0) {
          saveGeminiSubtitleConfig(
            { apiKeys: data.keys },
            { syncServer: false },
          );
        }
      }
      if (
        typeof window !== "undefined" &&
        (prevHas !== _serverHasKeyCache || prevCount !== _serverKeyCountCache)
      ) {
        window.dispatchEvent(
          new CustomEvent("streambert:gemini-config-changed", {
            detail: getGeminiSubtitleConfig(),
          }),
        );
      }
      return _serverHasKeyCache;
    }
    // Do NOT poison cache on 401/403 (e.g. before Supabase Auth session finishes restoring)
    return false;
  } catch {}
  return false;
}

export function getServerGeminiKeyCount() {
  return _serverKeyCountCache;
}

export function hasAnyGeminiKey() {
  const cfg = getGeminiSubtitleConfig();
  return cfg.apiKeys.length > 0 || Boolean(_serverHasKeyCache);
}

/**
 * Call Gemini generateContent with automatic Multi-Key Pool rotation,
 * instant 429/402/503 failover across keys, and optional model fallback.
 */
function _isGeminiModelUnavailable(status, errMsg = "") {
  return (
    status === 404 ||
    /no longer available|not found|not supported for generateContent/i.test(
      String(errMsg || ""),
    )
  );
}

function _buildCandidateFallbackModels(primaryModel, errMsg = "") {
  const suggestedMatch = String(errMsg || "").match(
    /(?:use|try)\s+models\/([a-zA-Z0-9._-]+)/i,
  );
  const suggestedResolved = suggestedMatch?.[1]
    ? resolveActualGeminiModel(suggestedMatch[1])
    : "";
  const candidates = [
    suggestedResolved,
    ...RESILIENT_TEXT_MODEL_FALLBACKS,
    ...FREE_MODEL_FALLBACK_ORDER.filter((m) => m !== "gemini-3.6-flash"),
  ];
  const resolvedPrimary = resolveActualGeminiModel(primaryModel);
  const seen = new Set([resolvedPrimary]);
  const out = [];
  for (const m of candidates) {
    const resolved = resolveActualGeminiModel(m);
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
  }
  // Prioritize recently verified models, then healthy uncooled models, then cooled ones
  const rankModel = (m) => {
    if (_isModelInCooldown(m)) return 2;
    if (suggestedResolved && m === suggestedResolved) return -1;
    if (_isModelRecentlyVerified(m)) return 0;
    return 1;
  };
  return out.sort((a, b) => rankModel(a) - rankModel(b));
}

function _inferGeminiTimeoutMs(rawBody, modelName = "", explicitTimeoutMs = 0) {
  if (Number(explicitTimeoutMs) > 0) return Number(explicitTimeoutMs);
  const isImage =
    String(modelName || "").includes("image") ||
    (Array.isArray(rawBody?.generationConfig?.responseModalities) &&
      rawBody.generationConfig.responseModalities.includes("IMAGE"));
  const maxTokens = Number(rawBody?.generationConfig?.maxOutputTokens) || 0;
  let promptLen = 0;
  if (Array.isArray(rawBody?.contents)) {
    for (const c of rawBody.contents) {
      if (Array.isArray(c?.parts)) {
        for (const pt of c.parts) {
          promptLen += String(pt?.text || "").length;
        }
      }
    }
  }
  if (isImage || maxTokens >= 4096 || promptLen > 9000) return 55_000;
  if (promptLen > 1800) return 32_000;
  return 16_000;
}

async function _postGeminiWithThinkingFallback({
  endpoint,
  rawBody,
  modelName,
  thinkingLevel,
  signal,
  timeoutMs = 0,
}) {
  const preparedBody = applyGeminiThinkingConfig(
    rawBody,
    modelName,
    thinkingLevel,
  );
  const effectiveTimeoutMs = _inferGeminiTimeoutMs(
    rawBody,
    modelName,
    timeoutMs,
  );

  const runFetch = async (payload) => {
    const timeoutHandle = _createTimeoutFetchSignal(signal, effectiveTimeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: timeoutHandle.signal,
      });
      timeoutHandle.cancelTimer();
      return res;
    } catch (err) {
      timeoutHandle.cleanup();
      if (signal?.aborted) {
        throw new Error("Орчуулгыг зогсоолоо");
      }
      const isTimeout = timeoutHandle.didTimeout();
      const wrapped = new Error(
        isTimeout
          ? `${modelName} хариу өгөлгүй хэт удлаа (${Math.round(effectiveTimeoutMs / 1000)}s)`
          : err?.message || "Gemini сүлжээний алдаа",
      );
      wrapped.isGeminiRetryableError = true;
      wrapped.httpStatus = isTimeout ? 504 : 0;
      throw wrapped;
    }
  };

  let res = await runFetch(preparedBody);

  if (res.status === 400 && preparedBody?.generationConfig?.thinkingConfig) {
    const errTxt = await res.clone().text().catch(() => "");
    if (/thinking/i.test(errTxt)) {
      const strippedGen = { ...(preparedBody.generationConfig || {}) };
      delete strippedGen.thinkingConfig;
      res = await runFetch({ ...preparedBody, generationConfig: strippedGen });
    }
  }
  return res;
}

export async function callGeminiGenerateContent({
  model,
  apiKey,
  body,
  thinkingLevel = "low",
  signal,
  onKeySwitch,
  skipCooldownWait = false,
  skipKeyPenalty = false,
  timeoutMs = 0,
}) {
  const cfg = getGeminiSubtitleConfig();
  const keys = parseGeminiApiKeys(
    apiKey !== undefined && apiKey !== "" ? apiKey : cfg.apiKey,
  );
  const targetModel = resolveActualGeminiModel(
    model || cfg.model || "gemini-3.8-flash",
  );
  const isImageCall =
    skipKeyPenalty ||
    targetModel.includes("image") ||
    (Array.isArray(body?.generationConfig?.responseModalities) &&
      body.generationConfig.responseModalities.includes("IMAGE"));
  const effectiveTimeoutMs = _inferGeminiTimeoutMs(body, targetModel, timeoutMs);

  const tryCallModel = async (candidateModel, keyObj, timeoutOverrideMs = 0) => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(keyObj.key)}`;
    try {
      const res = await _postGeminiWithThinkingFallback({
        endpoint,
        rawBody: body,
        modelName: candidateModel,
        thinkingLevel,
        signal,
        timeoutMs: timeoutOverrideMs || effectiveTimeoutMs,
      });
      if (res.ok) {
        _markModelHealthy(candidateModel);
        markGeminiKeyResult(keyObj.key, { ok: true, status: res.status });
        onKeySwitch?.({
          type: "model-used",
          model: candidateModel,
          keyIndex: keyObj.index,
          totalKeys: keyObj.total,
        });
        return { ok: true, res };
      }
      const errJson = await res.clone().json().catch(() => ({}));
      const errMsg = errJson?.error?.message || `HTTP ${res.status}`;
      return {
        ok: false,
        res,
        status: res.status,
        errJson,
        errMsg,
      };
    } catch (err) {
      if (signal?.aborted || /зогсоолоо/i.test(String(err?.message || ""))) {
        throw new Error("Орчуулгыг зогсоолоо");
      }
      return {
        ok: false,
        res: null,
        status: Number(err?.httpStatus) || 0,
        errJson: {},
        errMsg: err?.message || "Сүлжээний алдаа",
        networkErr: err,
      };
    }
  };

  if (keys.length > 0) {
    // Bounded rotation: fail fast instead of chaining 12+ dead-model attempts
    const maxKeyAttempts = isImageCall
      ? Math.max(keys.length, 1)
      : Math.min(Math.max(keys.length, 3), 6);
    let lastResponse = null;
    let lastNetworkError = null;
    let modelOutageKeyRetries = 0;

    for (let attempt = 1; attempt <= maxKeyAttempts; attempt++) {
      if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");

      const acquired = acquireNextGeminiKey(keys);
      if (!acquired) {
        // All client keys exhausted -> if server has keys, fall through to server proxy
        break;
      }

      if (acquired.waitMs > 0) {
        if (skipCooldownWait || isImageCall) {
          const st = _ensureKeyState(acquired.key);
          st.status = "ready";
          st.cooldownUntil = 0;
        } else {
          const waitSec = Math.ceil(acquired.waitMs / 1000);
          onKeySwitch?.({
            type: "cooldown-wait",
            keyIndex: acquired.index,
            totalKeys: acquired.total,
            waitSec,
            message: `⏳ Бүх түлхүүр минутын лимитэд тулсан тул ${waitSec} сек хөргөж байна (Түлхүүр #${acquired.index}/${acquired.total})…`,
          });
          await _sleepWithSignal(acquired.waitMs, signal);
          const st = _ensureKeyState(acquired.key);
          st.status = "ready";
          st.cooldownUntil = 0;
          _emitKeyPoolStatus();
        }
      }

      // Skip pre-cooled failing models or jump directly to an already-verified fast model
      let activePrimaryModel = targetModel;
      if (!isImageCall && cfg.autoModelFallback) {
        if (_isModelInCooldown(targetModel)) {
          const healthyAlt = _buildCandidateFallbackModels(targetModel).find(
            (m) => !_isModelInCooldown(m),
          );
          if (healthyAlt) {
            activePrimaryModel = healthyAlt;
          }
        } else if (!_isModelRecentlyVerified(targetModel)) {
          const verifiedAlt = _buildCandidateFallbackModels(targetModel).find(
            (m) => _isModelRecentlyVerified(m),
          );
          if (verifiedAlt) {
            activePrimaryModel = verifiedAlt;
          }
        }
      }
      const wasPrimaryVerified = _isModelRecentlyVerified(activePrimaryModel);

      const primaryAttempt = await tryCallModel(activePrimaryModel, acquired);
      if (primaryAttempt.ok) {
        return primaryAttempt.res;
      }

      if (primaryAttempt.res) lastResponse = primaryAttempt.res;
      if (primaryAttempt.networkErr) lastNetworkError = primaryAttempt.networkErr;

      let effectiveStatus = primaryAttempt.status;
      let effectiveErrJson = primaryAttempt.errJson;
      let effectiveErrMsg = primaryAttempt.errMsg;
      const modelUnavailable = _isGeminiModelUnavailable(
        effectiveStatus,
        effectiveErrMsg,
      );

      // If a verified healthy model hits a single 429/503 spike on one key in a multi-key pool,
      // rotate to the next key on the SAME fast model first before degrading or trying slower models.
      const preferKeyRotationOnVerifiedModel =
        wasPrimaryVerified &&
        keys.length > 1 &&
        attempt === 1 &&
        (effectiveStatus === 429 || effectiveStatus === 503);

      if (
        !preferKeyRotationOnVerifiedModel &&
        (modelUnavailable ||
          effectiveStatus === 503 ||
          effectiveStatus === 504 ||
          effectiveStatus === 0)
      ) {
        _markModelDegraded(activePrimaryModel, effectiveStatus, effectiveErrMsg);
      }

      const isHardKeyFailure = _isDailyOrPermanentQuotaError(
        effectiveStatus,
        effectiveErrMsg,
      );

      // Try at most 3 alternate uncooled models on the same key when 429/503/504/timeout/404 occurs
      let usedUncooledFallback = preferKeyRotationOnVerifiedModel;
      if (
        !preferKeyRotationOnVerifiedModel &&
        !isHardKeyFailure &&
        !isImageCall &&
        (modelUnavailable ||
          effectiveStatus === 504 ||
          effectiveStatus === 0 ||
          ((effectiveStatus === 429 || effectiveStatus === 503) &&
            cfg.autoModelFallback))
      ) {
        const allFallbacks = _buildCandidateFallbackModels(
          activePrimaryModel,
          effectiveErrMsg,
        );
        const uncooledFallbacks = allFallbacks.filter(
          (m) => !_isModelInCooldown(m),
        );
        const fallbackModels = (
          uncooledFallbacks.length > 0 ? uncooledFallbacks : allFallbacks.slice(0, 1)
        ).slice(0, 3);
        usedUncooledFallback = uncooledFallbacks.length > 0;

        for (const fallbackModel of fallbackModels) {
          if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
          onKeySwitch?.({
            type: "model-fallback",
            fromModel: activePrimaryModel,
            toModel: fallbackModel,
            keyIndex: acquired.index,
            totalKeys: acquired.total,
            status: effectiveStatus,
            message: `⚡ ${activePrimaryModel} (${effectiveStatus || "timeout"}) → ${fallbackModel} модел руу шилжиж байна…`,
          });

          const probeTimeoutMs =
            !_isModelRecentlyVerified(fallbackModel)
              ? Math.min(effectiveTimeoutMs, 18_000)
              : effectiveTimeoutMs;
          const fbAttempt = await tryCallModel(fallbackModel, acquired, probeTimeoutMs);
          if (fbAttempt.ok) {
            return fbAttempt.res;
          }
          if (fbAttempt.res) lastResponse = fbAttempt.res;
          if (fbAttempt.networkErr) lastNetworkError = fbAttempt.networkErr;

          const fbUnavailable = _isGeminiModelUnavailable(
            fbAttempt.status,
            fbAttempt.errMsg,
          );
          if (
            fbUnavailable ||
            fbAttempt.status === 503 ||
            fbAttempt.status === 504 ||
            fbAttempt.status === 0
          ) {
            _markModelDegraded(fallbackModel, fbAttempt.status, fbAttempt.errMsg);
          }

          if (!fbUnavailable) {
            effectiveStatus = fbAttempt.status;
            effectiveErrJson = fbAttempt.errJson;
            effectiveErrMsg = fbAttempt.errMsg;
          }

          if (_isDailyOrPermanentQuotaError(fbAttempt.status, fbAttempt.errMsg)) {
            break;
          }
        }
      }

      const isKeyCooldownWorthy =
        effectiveStatus === 429 ||
        effectiveStatus === 401 ||
        effectiveStatus === 402 ||
        effectiveStatus === 403 ||
        (effectiveStatus === 400 &&
          /api[_\s-]?key[_\s-]?invalid|key not valid/i.test(effectiveErrMsg));

      if (isKeyCooldownWorthy && !isImageCall) {
        markGeminiKeyResult(acquired.key, {
          ok: false,
          status: effectiveStatus,
          errJson: effectiveErrJson,
          errMsg: effectiveErrMsg,
        });
      }

      const isTransientModelError =
        !isKeyCooldownWorthy &&
        (effectiveStatus === 503 || effectiveStatus === 504 || effectiveStatus === 0);

      if (isTransientModelError) {
        modelOutageKeyRetries++;
        // If all fallback models are degraded, try at most 1 alternate key instead of hammering all keys
        if (!usedUncooledFallback && modelOutageKeyRetries > 1) {
          if (lastResponse) return lastResponse;
          throw lastNetworkError || new Error(effectiveErrMsg || "Gemini сүлжээний алдаа");
        }
      }

      const isRetryableAcrossKeys =
        isKeyCooldownWorthy ||
        effectiveStatus === 503 ||
        effectiveStatus === 504 ||
        effectiveStatus === 0;

      if (isRetryableAcrossKeys) {
        if (keys.length > 1 && attempt < maxKeyAttempts) {
          onKeySwitch?.({
            type: "switch",
            fromKeyIndex: acquired.index,
            totalKeys: acquired.total,
            status: effectiveStatus,
            message: `🔄 Түлхүүр #${acquired.index} (${effectiveStatus || "timeout"}) — дараагийн түлхүүр лүү шилжиж байна…`,
          });
          continue;
        }

        if (
          keys.length === 1 &&
          attempt < maxKeyAttempts &&
          !skipCooldownWait &&
          !isImageCall &&
          (effectiveStatus === 429 ||
            effectiveStatus === 503 ||
            effectiveStatus === 504 ||
            effectiveStatus === 0)
        ) {
          const waitSec = Math.round((2000 * attempt) / 1000);
          onKeySwitch?.({
            type: "single-key-wait",
            keyIndex: acquired.index,
            totalKeys: acquired.total,
            status: effectiveStatus,
            waitSec,
            message: `⏳ Түлхүүр #${acquired.index} (${effectiveStatus || "timeout"}) — ${waitSec}с хүлээгээд дахин оролдож байна…`,
          });
          await _sleepWithSignal(2000 * attempt, signal);
          const st = _ensureKeyState(acquired.key);
          st.status = "ready";
          st.cooldownUntil = 0;
          continue;
        }
      }

      if (lastResponse) return lastResponse;
      throw lastNetworkError || new Error(effectiveErrMsg || "Gemini сүлжээний алдаа");
    }

    // If all client keys were exhausted, check if server proxy has keys before returning error
    const srvHasKey = await checkServerGeminiStatus(true);
    if (!srvHasKey) {
      if (lastResponse) return lastResponse;
      throw lastNetworkError || new Error("Gemini сүлжээний холболт амжилтгүй боллоо");
    }
  }

  onKeySwitch?.({
    type: "server-proxy",
    model: targetModel,
    message: "🌐 Серверийн Gemini проксигоор илгээж байна…",
  });
  const headers = await getSupabaseAuthHeaders({
    "Content-Type": "application/json",
  });
  const proxyBody = applyGeminiThinkingConfig(body, targetModel, thinkingLevel);
  // Server proxy (/api/ai/gemini) may try multiple fallback models & keys within its 50s budget,
  // so give the client fetch at least 55s instead of aborting early at 16s.
  const proxyTimeoutMs = Math.max(effectiveTimeoutMs, 55_000);
  const proxyTimeout = _createTimeoutFetchSignal(signal, proxyTimeoutMs);
  try {
    const res = await fetch("/api/ai/gemini", {
      method: "POST",
      headers,
      body: JSON.stringify({ model: targetModel, body: proxyBody }),
      signal: proxyTimeout.signal,
    });
    proxyTimeout.cancelTimer();
    return res;
  } catch (err) {
    proxyTimeout.cleanup();
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    if (proxyTimeout.didTimeout()) {
      throw new Error("Серверийн Gemini прокси хариу өгөлгүй хэт удлаа (timeout)");
    }
    throw err;
  }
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
  const rawBlocks = splitRawSrtBlocks(cleaned);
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
          .replace(
            /<\/?(?:i|b|u|s|font|span|div|br|ruby|rt|rp|v|c)(?:\b[^>]*)?>/gi,
            "",
          )
          .trim(),
      )
      .filter(Boolean);

    if (textLines.length > 0) {
      const normalizedText = normalizeDialogueText(textLines.join("\n"));
      if (normalizedText) {
        blocks.push({
          id: blocks.length + 1,
          timeLine,
          text: normalizedText,
        });
      }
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
      .map(
        (b, idx) =>
          `${idx + 1}\n${b.timeLine}\n${normalizeDialogueText(b.text || "")}`,
      )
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
async function _fetchWithSignalTimeout(url, init = {}, parentSignal, timeoutMs = 12_000) {
  const th = _createTimeoutFetchSignal(parentSignal, timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: th.signal });
    th.cancelTimer();
    return res;
  } catch (err) {
    th.cleanup();
    if (parentSignal?.aborted) {
      throw new Error("Орчуулгыг зогсоолоо");
    }
    throw err;
  }
}

export async function fetchSourceSubtitle({
  tmdbId,
  imdbId = "",
  mediaType,
  season = null,
  episode = null,
  language = "en",
  signal,
  onStatus,
}) {
  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
  let wyzieApiKey = "";
  let subdlApiKey = "";
  const tmdbApiKey = getApiKey();
  let resolvedImdb = imdbId;
  if (!resolvedImdb && tmdbId && tmdbApiKey) {
    onStatus?.({
      step: "imdb",
      message: "TMDB-ээс IMDb ID тодруулж байна…",
    });
    try {
      resolvedImdb = await _raceWithAbort(
        fetchImdbId(mediaType, tmdbId, tmdbApiKey),
        signal,
      );
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
  try {
    wyzieApiKey = (await secureStorage.get(STORAGE_KEYS.WYZIE_API_KEY)) || "";
    subdlApiKey = (await secureStorage.get(STORAGE_KEYS.SUBDL_API_KEY)) || "";
  } catch {}

  // 1. Try server endpoint (avoids CORS in dev/web; requires admin JWT)
  try {
    onStatus?.({
      step: "server",
      message: `Серверээр (${language.toUpperCase()}) эх хадмал хайж байна (Wyzie / SubDL)…`,
    });
    const subHeaders = await getSupabaseAuthHeaders({
      "Content-Type": "application/json",
    });
    const postFetchSource = (lang) =>
      _fetchWithSignalTimeout(
        "/api/subtitles/fetch-source",
        {
          method: "POST",
          headers: subHeaders,
          body: JSON.stringify({
            tmdbId,
            imdbId: resolvedImdb,
            tmdbApiKey,
            mediaType,
            season,
            episode,
            language: lang,
            wyzieApiKey,
            subdlApiKey,
          }),
        },
        signal,
        25_000,
      );
    const res = await postFetchSource(language);
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.srtContent && data.srtContent.includes("-->")) {
        return data;
      }
      // If requested language wasn't found and wasn't English, fallback to English
      if (language !== "en") {
        onStatus?.({
          step: "server_en",
          message: "Англи (EN) эх хадмал серверээс давхар хайж байна…",
        });
        const resEn = await postFetchSource("en");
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
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // 2. Try direct OpenSubtitles v3 (Free, no key required)
  if (resolvedImdb) {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    try {
      onStatus?.({
        step: "opensubtitles",
        message: `OpenSubtitles v3 сангаас (${resolvedImdb}) хайж байна…`,
      });
      const stremioUrl =
        mediaType === "tv"
          ? `https://opensubtitles-v3.strem.io/subtitles/series/${encodeURIComponent(resolvedImdb)}:${Number(season)}:${Number(episode)}.json`
          : `https://opensubtitles-v3.strem.io/subtitles/movie/${encodeURIComponent(resolvedImdb)}.json`;
      const osRes = await _fetchWithSignalTimeout(stremioUrl, {}, signal, 12_000);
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
          if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
          if (!cand?.url) continue;
          onStatus?.({
            step: "opensubtitles_dl",
            message: `OpenSubtitles-аас файл татаж шалгаж байна (${cand.lang || language})…`,
          });
          const dlRes = await _fetchWithSignalTimeout(cand.url, {}, signal, 12_000);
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
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  // 3. Try direct Wyzie API from browser / Electron if key exists
  const langsToTry = language === "en" ? ["en"] : [language, "en"];
  for (const lang of langsToTry) {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    try {
      onStatus?.({
        step: "wyzie",
        message: `Wyzie сангаас (${lang.toUpperCase()}) шууд хайж байна…`,
      });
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

      const searchRes = await _fetchWithSignalTimeout(
        `${baseUrl}?${params}`,
        {},
        signal,
        12_000,
      );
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
        if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
        const rawUrl = candidate.url || "";
        const fullUrl = rawUrl.startsWith("http")
          ? rawUrl
          : `https://subs.wyzie.ru${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
        onStatus?.({
          step: "wyzie_dl",
          message: `Wyzie-аас хадмал татаж шалгаж байна (${lang.toUpperCase()})…`,
        });
        const subRes = await _fetchWithSignalTimeout(fullUrl, {}, signal, 12_000);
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
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  return {
    ok: false,
    error: "Энэ ангийн эх хадмал (Wyzie / SubDL дээр) олдсонгүй.",
  };
}

/**
 * Parse a JSON array returned by Gemini subtitle batch translation, stripping markdown fences if needed.
 */
function _parseSubtitleBatchJson(rawText) {
  const clean = String(rawText || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!clean) {
    throw new Error("Gemini хоосон хариу буцаалаа");
  }
  const parsed = JSON.parse(clean);
  if (!Array.isArray(parsed)) {
    throw new Error("Gemini буруу JSON бүтэц буцаалаа");
  }
  return parsed;
}

/**
 * Translate a single batch of subtitle cues using Gemini Tier 1 API with JSON Schema.
 * Automatically detects MAX_TOKENS truncation, empty responses, dropped cues, and
 * untranslated English tails, recursively splitting/retrying missing cues so no
 * partially translated English tail is silently kept.
 */
async function translateBatchWithGemini({
  cuesBatch,
  contextBefore = [],
  contextAfter = [],
  apiKey,
  model = "gemini-3.8-flash",
  mediaTitle = "",
  mediaOverview = "",
  glossary = "",
  sourceLang = "en",
  chunkNumber = 1,
  splitDepth = 0,
  onKeySwitch,
  onBatchEvent,
  signal,
}) {
  if (!Array.isArray(cuesBatch) || cuesBatch.length === 0) return [];

  const systemInstruction = [
    "Чи бол Монголын шилдэг кино орчуулгын студийн ерөнхий редактор, мэргэжлийн дуу оруулагч-орчуулагч.",
    `Кино / Цувралын нэр: "${mediaTitle || "Тодорхойгүй"}"`,
    mediaOverview ? `Үйл явдлын товч агуулга: "${mediaOverview}"` : "",
    glossary ? `ДҮР БОЛОН НЭР ТОМЬЁОНЫ ТОЛЬ (яг мөрдөх):\n${glossary}` : "",
    "",
    "ЗОРИЛГО: Хадмал мөр бүрийг (`t`) үгчлэн махчилж орчуулахгүйгээр, Монгол хэлний өгүүлбэрийн зүй тогтол, амьд ярианы хэмнэл, дүрийн сэтгэл хөдлөл, жанрын онцлогт (түүхэн/ордны, орчин үеийн, уран зөгнөлт г.м) бүрэн нийцүүлэн уран сайхны өндөр түвшинд Кирилл монгол бичгээр орчуул.",
    "",
    "ХАТУУ МӨРДӨХ ДҮРЭМ:",
    "1. ИНДЕКС ХАДГАЛАХ: Оролтын `i` дугаар бүрийг яг ижил тоогоор буцаа. Нэг ч мөр алгасаж, нэмж, эсвэл нэгтгэж БОЛОХГҮЙ.",
    "2. 100% КИРИЛЛ МОНГОЛ: Мөр бүрийг ЗААВАЛ Монгол Кирилл үсгээр орчуул. Англи эсвэл эх хэлээр үлдээж БОЛОХГҮЙ.",
    "3. АМЬД ЯРИАНЫ НАЙРУУЛГА БА СУЛ ҮГ: Англи өгүүлбэрийн дарааллыг хуулахгүйгээр монгол хүний чихэнд наалдацтай, үйл үг нь өгүүлбэрийнхээ төгсгөлд орсон, «даа/дээ/шүү дээ/биз дээ/чинь/л даа» зэрэг амьд ярианы аялгатай, дэлгэц дээр хурдан уншигдах товч оновчтой хэллэг ашигла:",
    '   - Буруу: "Чи намайг тоглож байна уу?" -> Зөв: "Тоглоод байгаа юм уу?" / "Арай ч дээ?"',
    '   - Буруу: "Би чиний нурууг авсан" -> Зөв: "Би ар талыг чинь даана" / "Санаа зоволтгүй, би байж байна"',
    '   - Буруу: "Энэ юу ч биш" -> Зөв: "Зүгээр дээ, сүртэй юм биш"',
    '   - Буруу: "Надад завсарлага өгөөч" -> Зөв: "Больж үз дээ" / "Ядаргаатай юм бэ"',
    "4. ХҮНДЭТГЭЛ БА ЦОЛ ХЭРГЭМ: Дүрүүдийн харилцаа, зиндаанаас хамаарч «Та» болон «Чи»-г тууштай зөв ялга (Эзэн хаан, Хатан хаан, Ханхүү, Гүнж, Ордон, Эрхэм дээдэс, Таны ивээл гэх мэт язгууртны үг хэллэгийг түүхэн/ордны кинонд оновчтой хэрэглэ).",
    "5. ОНООСОН НЭР: Хүний болон газрын нэрийг орчуулахгүйгээр монгол дуудлагаар кирилл галигаар жигд бич.",
    '6. ХОЁР ХҮНИЙ ХАРИЛЦАН ЯРИА БА ДАВХАР ЯРИА: Нэг мөр (`t`) дотор хоёр хүний харилцан яриа, хүүрнэгч + дүрийн зэрэг яриа, эсвэл дэлгэцийн нэр/тайлбар + яриа хамт байвал ХОЁУЛАНГИЙНХ нь яриаг нэг ч хэсгийг нь хасаж/устгалгүй бүрэн орчуулаад ЗААВАЛ `\\n` тэмдэгтээр дээр доор нь тусад нь салга (2 хүний харилцан яриа бол тус бүрийн эхэнд `- ` тавь: `"- Эхний хүний яриа\\n- Хоёр дахь хүний яриа"`). Нэг мөрөнд `- ... - ...`, `/ -` гэж нийлүүлэх, эсвэл давхар ярьсан аль нэг хүний яриаг алгасахыг ХАТУУ ХОРИГЛОНО.',
    '7. ГАРАЛТ: Зөвхөн JSON форматаар `[{"i": number, "t": "монгол орчуулга"}]` буцаа.',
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

  const splitInHalfAndTranslate = async () => {
    const mid = Math.ceil(cuesBatch.length / 2);
    const leftCues = cuesBatch.slice(0, mid);
    const rightCues = cuesBatch.slice(mid);
    const leftResult = await translateBatchWithGemini({
      cuesBatch: leftCues,
      contextBefore,
      contextAfter: rightCues.slice(0, 5),
      apiKey,
      model,
      mediaTitle,
      mediaOverview,
      glossary,
      sourceLang,
      chunkNumber,
      splitDepth: splitDepth + 1,
      onKeySwitch,
      onBatchEvent,
      signal,
    });
    const rightResult = await translateBatchWithGemini({
      cuesBatch: rightCues,
      contextBefore: leftResult.slice(-5),
      contextAfter,
      apiKey,
      model,
      mediaTitle,
      mediaOverview,
      glossary,
      sourceLang,
      chunkNumber,
      splitDepth: splitDepth + 1,
      onKeySwitch,
      onBatchEvent,
      signal,
    });
    return [...leftResult, ...rightResult];
  };

  let lastErr = null;
  const maxAttempts = splitDepth > 0 ? 1 : 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    if (attempt > 1) {
      onBatchEvent?.({
        type: "retry",
        chunkNumber,
        attempt,
        maxAttempts,
        error: lastErr?.message || "",
      });
    }
    try {
      const res = await callGeminiGenerateContent({
        model,
        apiKey,
        body,
        thinkingLevel: "minimal",
        signal,
        onKeySwitch,
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        if (res.status === 402) {
          throw new Error(
            "Оруулсан бүх Gemini API түлхүүрийн кредит/квот дууссан байна (402). Нэмэлт үнэгүй API түлхүүр оруулна уу.",
          );
        }
        const errMsg =
          errJson?.error?.message || `Gemini API алдаа (${res.status})`;
        if (res.status === 429 || res.status === 503) {
          lastErr = new Error(errMsg);
          await _sleepWithSignal(1500 * attempt, signal);
          continue;
        }
        throw new Error(errMsg);
      }

      const data = await res.json();
      const candidate = data?.candidates?.[0];
      const finishReason = String(candidate?.finishReason || "").toUpperCase();
      const rawText =
        candidate?.content?.parts?.map((p) => p?.text || "").join("") || "";
      const isMaxTokens = finishReason === "MAX_TOKENS";

      if (!rawText.trim()) {
        if (isMaxTokens && cuesBatch.length > 1 && splitDepth < 3) {
          return splitInHalfAndTranslate();
        }
        throw new Error(
          finishReason
            ? `Gemini хадмал буцаасангүй (${finishReason})`
            : "Gemini хоосон хариу буцаалаа",
        );
      }

      let parsed;
      try {
        parsed = _parseSubtitleBatchJson(rawText);
      } catch (parseErr) {
        // Truncated JSON from MAX_TOKENS -> immediately split in half instead of failing retries
        if (cuesBatch.length > 1 && splitDepth < 3) {
          return splitInHalfAndTranslate();
        }
        throw parseErr;
      }

      // If Gemini hit MAX_TOKENS, its final cue is likely truncated mid-sentence -> drop & re-translate it
      const usableParsed =
        isMaxTokens && cuesBatch.length > 1 && parsed.length > 0
          ? parsed.slice(0, -1)
          : parsed;

      const mapById = new Map();
      for (const item of usableParsed) {
        if (item && typeof item.i === "number" && typeof item.t === "string") {
          mapById.set(item.i, item.t.trim());
        }
      }

      const exactLenAlignment =
        !isMaxTokens && usableParsed.length === cuesBatch.length;
      const acceptedById = new Map();

      const fallbackById = new Map();
      const hasExplicitMultiSpeakerSource = (txt) => {
        const ls = normalizeDialogueText(txt)
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        return (
          ls.length >= 2 &&
          ls.some((l, i) => i > 0 && /^[-–—](?![-–—])\s*\S/.test(l))
        );
      };

      cuesBatch.forEach((orig, idx) => {
        const rawCandidate =
          mapById.get(orig.id) ??
          (exactLenAlignment && usableParsed[idx]?.t
            ? String(usableParsed[idx].t).trim()
            : "");
        if (!rawCandidate) return;
        if (isUntranslatedCueText(rawCandidate, orig.text, sourceLang)) return;
        const normalizedCandidate = normalizeDialogueText(rawCandidate);
        if (
          splitDepth < 2 &&
          hasExplicitMultiSpeakerSource(orig.text) &&
          splitCueToSpeakerTurns(normalizedCandidate).length < 2 &&
          normalizedCandidate.length < orig.text.length * 0.65
        ) {
          fallbackById.set(orig.id, normalizedCandidate);
          return;
        }
        acceptedById.set(orig.id, normalizedCandidate);
      });

      const missingCues = cuesBatch.filter(
        (orig) => !acceptedById.has(orig.id),
      );

      if (missingCues.length === 0) {
        return cuesBatch.map((orig) => ({
          ...orig,
          text: acceptedById.get(orig.id),
        }));
      }

      if (cuesBatch.length > 1 && splitDepth < 3) {
        if (
          acceptedById.size === 0 ||
          missingCues.length > cuesBatch.length / 2
        ) {
          return splitInHalfAndTranslate();
        }

        // Only translate the missing / untranslated subset in smaller sub-chunks
        const subChunkSize = Math.min(60, Math.max(10, Math.ceil(missingCues.length / 2)));
        for (let m = 0; m < missingCues.length; m += subChunkSize) {
          const slice = missingCues.slice(m, m + subChunkSize);
          const firstMissingIdx = cuesBatch.findIndex(
            (c) => c.id === slice[0].id,
          );
          const recovered = await translateBatchWithGemini({
            cuesBatch: slice,
            contextBefore:
              firstMissingIdx > 0
                ? cuesBatch
                    .slice(Math.max(0, firstMissingIdx - 5), firstMissingIdx)
                    .map((c) => ({
                      ...c,
                      text: acceptedById.get(c.id) || c.text,
                    }))
                : contextBefore,
            contextAfter,
            apiKey,
            model,
            mediaTitle,
            mediaOverview,
            glossary,
            sourceLang,
            chunkNumber,
            splitDepth: splitDepth + 1,
            onKeySwitch,
            onBatchEvent,
            signal,
          });
          const sliceOrigById = new Map(slice.map((c) => [c.id, c.text]));
          for (const rec of recovered) {
            if (
              rec?.text &&
              !isUntranslatedCueText(
                rec.text,
                sliceOrigById.get(rec.id) || "",
                sourceLang,
              )
            ) {
              acceptedById.set(rec.id, rec.text);
            }
          }
        }
      }

      for (const [id, fallbackText] of fallbackById.entries()) {
        if (!acceptedById.has(id) && fallbackText) {
          acceptedById.set(id, fallbackText);
        }
      }

      const stillMissing = cuesBatch.filter(
        (orig) => !acceptedById.has(orig.id),
      );
      if (
        stillMissing.length >= 3 ||
        (cuesBatch.length > 0 && stillMissing.length / cuesBatch.length > 0.25)
      ) {
        throw new Error(
          `Хадмалын ${stillMissing.length}/${cuesBatch.length} мөр орчуулагдсангүй`,
        );
      }

      return cuesBatch.map((orig) => ({
        ...orig,
        text: acceptedById.get(orig.id) ?? orig.text,
      }));
    } catch (err) {
      if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
      lastErr = err;
      const errTxt = String(err?.message || "");
      const isTimeoutLike =
        Number(err?.httpStatus) === 504 || /хугацаа хэтэрлээ|timeout/i.test(errTxt);
      if (
        cuesBatch.length > 1 &&
        splitDepth < 3 &&
        /402|квот|кредит/i.test(errTxt) === false &&
        (attempt === maxAttempts || (isTimeoutLike && cuesBatch.length > 40))
      ) {
        return splitInHalfAndTranslate();
      }
      if (attempt < maxAttempts) {
        await _sleepWithSignal(1000 * attempt, signal);
      }
    }
  }

  throw lastErr || new Error("Gemini орчуулга амжилтгүй боллоо");
}

/**
 * Translate a full .SRT text into Mongolian using Gemini Multi-Key Pool parallel batches.
 */
export async function translateSrtContentWithGemini({
  srtContent,
  apiKey,
  model = "gemini-3.8-flash",
  batchSize = 150,
  parallelBatches = 3,
  mediaTitle = "",
  mediaOverview = "",
  glossary = "",
  onBatchProgress,
  onKeySwitch,
  signal,
}) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length === 0) {
    throw new Error("Хадмал файл дотор цагийн кодтой яриа олдсонгүй.");
  }

  const cfg = getGeminiSubtitleConfig();
  const keys = parseGeminiApiKeys(apiKey || cfg.apiKey);
  // Scale parallel batches across the Multi-Key Pool (up to 10 concurrent requests across keys)
  const effectiveParallel =
    cfg.speedProfile === "fast"
      ? Math.max(1, Math.min(Math.max(parallelBatches, keys.length * 2), 12))
      : keys.length > 1 && cfg.speedProfile !== "economy"
        ? Math.min(Math.max(parallelBatches, keys.length * 2), 10)
        : keys.length > 1
          ? Math.min(Math.max(parallelBatches, keys.length), 6)
          : Math.max(1, Math.min(parallelBatches, 3));

  // Adaptive single-wave chunking: split 600+ cue episodes into ~60-85 cue chunks across parallel keys
  // so all chunks finish in one fast wave (~7-10s) with higher per-line attention & zero truncation.
  const effectiveBatchSize =
    blocks.length > 80 && effectiveParallel > 1 && cfg.speedProfile !== "economy"
      ? Math.min(
          batchSize,
          Math.max(50, Math.ceil(blocks.length / effectiveParallel)),
        )
      : batchSize;

  const chunks = [];
  for (let i = 0; i < blocks.length; i += effectiveBatchSize) {
    chunks.push({
      chunkIndex: chunks.length,
      cues: blocks.slice(i, i + effectiveBatchSize),
      contextBefore: i > 0 ? blocks.slice(Math.max(0, i - 5), i) : [],
      contextAfter:
        i + effectiveBatchSize < blocks.length
          ? blocks.slice(i + effectiveBatchSize, i + effectiveBatchSize + 5)
          : [],
    });
  }

  const translatedChunks = new Array(chunks.length);
  let completedChunks = 0;
  let translatedCues = 0;
  let activeModel = resolveActualGeminiModel(model);
  if (cfg.autoModelFallback) {
    if (_isModelInCooldown(activeModel)) {
      const healthyAlt = _buildCandidateFallbackModels(activeModel).find(
        (m) => !_isModelInCooldown(m),
      );
      if (healthyAlt) activeModel = healthyAlt;
    } else if (!_isModelRecentlyVerified(activeModel)) {
      const verifiedAlt = _buildCandidateFallbackModels(activeModel).find(
        (m) => _isModelRecentlyVerified(m),
      );
      if (verifiedAlt) activeModel = verifiedAlt;
    }
  }
  let activeWaveRange = [1, Math.min(effectiveParallel, chunks.length)];
  let inFlightChunks = 0;

  const forwardKeySwitch = (info) => {
    if (info?.type === "model-used" && info.model) {
      activeModel = info.model;
    }
    onKeySwitch?.(info);
  };

  onBatchProgress?.({
    completedChunks: 0,
    totalChunks: chunks.length,
    totalCues: blocks.length,
    translatedCues: 0,
    activeRange: activeWaveRange,
    inFlightChunks: 0,
    parallelBatches: effectiveParallel,
    batchSize,
    model: activeModel,
    eventType: "init",
  });

  const runSingleChunk = async (chunk) => {
    const chunkStartedAt = Date.now();
    const translated = await translateBatchWithGemini({
      cuesBatch: chunk.cues,
      contextBefore: chunk.contextBefore,
      contextAfter: chunk.contextAfter,
      apiKey,
      model: activeModel,
      mediaTitle,
      mediaOverview,
      glossary,
      sourceLang: cfg.sourceLang,
      chunkNumber: chunk.chunkIndex + 1,
      onKeySwitch: forwardKeySwitch,
      onBatchEvent: (ev) => {
        if (ev?.type === "retry") {
          onBatchProgress?.({
            completedChunks,
            totalChunks: chunks.length,
            totalCues: blocks.length,
            translatedCues,
            activeRange: activeWaveRange,
            inFlightChunks,
            parallelBatches: effectiveParallel,
            batchSize,
            model: activeModel,
            chunkIndex: ev.chunkNumber,
            retryAttempt: ev.attempt,
            retryMax: ev.maxAttempts,
            retryError: ev.error,
            eventType: "retry",
          });
        }
      },
      signal,
    });
    translatedChunks[chunk.chunkIndex] = translated;
    completedChunks++;
    translatedCues += chunk.cues.length;
    inFlightChunks = Math.max(0, inFlightChunks - 1);
    onBatchProgress?.({
      completedChunks,
      totalChunks: chunks.length,
      totalCues: blocks.length,
      translatedCues,
      activeRange: activeWaveRange,
      inFlightChunks,
      parallelBatches: effectiveParallel,
      batchSize,
      model: activeModel,
      chunkIndex: chunk.chunkIndex + 1,
      chunkCues: chunk.cues.length,
      chunkDurationMs: Date.now() - chunkStartedAt,
      eventType: "chunk-done",
    });
  };

  // Process all chunks in parallel waves across the Key Pool (no solo chunk-0 bottleneck)
  for (let w = 0; w < chunks.length; w += effectiveParallel) {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    const wave = chunks.slice(w, w + effectiveParallel);
    activeWaveRange = [w + 1, Math.min(w + wave.length, chunks.length)];
    inFlightChunks = wave.length;

    onBatchProgress?.({
      completedChunks,
      totalChunks: chunks.length,
      totalCues: blocks.length,
      translatedCues,
      activeRange: activeWaveRange,
      inFlightChunks,
      parallelBatches: effectiveParallel,
      batchSize: effectiveBatchSize,
      model: activeModel,
      eventType: "wave-start",
    });

    const staggerMs = _isModelRecentlyVerified(activeModel) ? 60 : 180;
    await Promise.all(
      wave.map(async (chunk, waveIdx) => {
        if (waveIdx > 0) {
          await _sleepWithSignal(waveIdx * staggerMs, signal);
        }
        await runSingleChunk(chunk);
      }),
    );
  }

  const finalBlocks = translatedChunks.flat();

  // Final completeness verification & targeted repair pass for any remaining untranslated lines
  const initialCoverage = analyzeSrtMongolianCoverage(finalBlocks);
  if (initialCoverage.untranslatedCueIds.length > 0) {
    const missingSet = new Set(initialCoverage.untranslatedCueIds);
    const blocksToRepair = finalBlocks.filter((b) => missingSet.has(b.id));
    for (let r = 0; r < blocksToRepair.length; r += 40) {
      const repairSlice = blocksToRepair.slice(r, r + 40);
      const firstIdx = finalBlocks.findIndex((b) => b.id === repairSlice[0].id);
      try {
        const repaired = await translateBatchWithGemini({
          cuesBatch: repairSlice,
          contextBefore:
            firstIdx > 0 ? finalBlocks.slice(Math.max(0, firstIdx - 5), firstIdx) : [],
          contextAfter: [],
          apiKey,
          model: activeModel,
          mediaTitle,
          mediaOverview,
          glossary,
          sourceLang: cfg.sourceLang,
          chunkNumber: chunks.length + 1,
          splitDepth: 1,
          onKeySwitch: forwardKeySwitch,
          signal,
        });
        const repById = new Map(repaired.map((b) => [b.id, b.text]));
        for (let k = 0; k < finalBlocks.length; k++) {
          const nextText = repById.get(finalBlocks[k].id);
          if (
            nextText &&
            !isUntranslatedCueText(nextText, finalBlocks[k].text, cfg.sourceLang)
          ) {
            finalBlocks[k] = { ...finalBlocks[k], text: nextText };
          }
        }
      } catch (repairErr) {
        if (signal?.aborted || initialCoverage.isIncomplete) {
          throw repairErr;
        }
      }
    }
    const afterCoverage = analyzeSrtMongolianCoverage(finalBlocks);
    if (afterCoverage.isIncomplete) {
      throw new Error(
        `Хадмалын орчуулга дутуу гарлаа (${afterCoverage.untranslatedCues}/${afterCoverage.totalCues} мөр орчуулагдсангүй — #${afterCoverage.firstUntranslatedCue} мөрөөс эхлэн). Дахин оролдоно уу.`,
      );
    }
  }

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
          overview: ep.overview || "",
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
  metaWeight = 0,
  onProgress,
  onLog,
  onTargetDone,
  signal,
}) {
  const cfg = getGeminiSubtitleConfig();
  const serverHasKey = !cfg.apiKey ? await checkServerGeminiStatus(true) : true;
  if (!cfg.apiKey && !serverHasKey) {
    throw new Error("Gemini API Key оруулаагүй байна.");
  }

  let completedCount = 0;
  let skippedCount = 0;
  const failedList = [];
  const completedDurationsMs = [];
  let seriesGlossary = storage.get(`ep_glossary_${tmdbId}`) || "";

  const emitProgress = (idx, target, payload) => {
    const itemPct = payload.itemPct ?? 0;
    const overallPct = computeJobProgressPercent({
      targetIndex: idx,
      totalTargets: targets.length,
      itemPct,
      metaWeight,
    });
    const avgItemDurationMs =
      completedDurationsMs.length > 0
        ? Math.round(
            completedDurationsMs.reduce((a, b) => a + b, 0) /
              completedDurationsMs.length,
          )
        : null;
    const resolvedSeason =
      target?.season != null && Number.isFinite(Number(target.season))
        ? Number(target.season)
        : null;
    const resolvedEpisode =
      target?.episode != null && Number.isFinite(Number(target.episode))
        ? Number(target.episode)
        : null;
    const resolvedSubKey =
      target?.subKey || getSubKey(mediaType, tmdbId, resolvedSeason, resolvedEpisode);
    onProgress?.({
      currentIndex: idx + 1,
      total: targets.length,
      currentLabel: target.label,
      season: resolvedSeason,
      episode: resolvedEpisode,
      currentSubKey: resolvedSubKey,
      completedCount,
      skippedCount,
      failedList,
      overallPct,
      itemPct,
      avgItemDurationMs,
      ...payload,
    });
  };

  for (let idx = 0; idx < targets.length; idx++) {
    if (signal?.aborted) {
      throw new Error("Хэрэглэгч процессыг зогсоолоо.");
    }

    const target = targets[idx];
    const targetLabel = target.label || mediaTitle || "Кино";
    const subKey =
      target.subKey ||
      getSubKey(mediaType, tmdbId, target.season, target.episode);
    const itemStartedAt = Date.now();

    if (skipExisting && hasMongolSubtitle(subKey)) {
      skippedCount++;
      onLog?.({
        level: "info",
        label: targetLabel,
        text: "Монгол хадмал аль хэдийн байгаа тул алгаслаа",
      });
      emitProgress(idx, target, {
        phase: "skipped",
        phaseStep: 3,
        phaseLabel: "Алгассан",
        itemStartedAt,
        itemPct: 100,
        stage: "Аль хэдийн Монгол хадмал орсон тул алгаслаа ✓",
        detail: `Түлхүүр: ${subKey}`,
        sourceInfo: null,
        batchInfo: null,
        uploadInfo: null,
      });
      try {
        onTargetDone?.({ subKey, target, idx, status: "skipped" });
      } catch {}
      continue;
    }

    // Step 1: Fetch source .SRT
    onLog?.({
      level: "info",
      label: targetLabel,
      text: `Эх хадмал (${cfg.sourceLang.toUpperCase()}) хайж эхэллээ…`,
    });
    emitProgress(idx, target, {
      phase: "fetch",
      phaseStep: 1,
      phaseLabel: "Эх хадмал татах",
      itemStartedAt,
      itemPct: 6,
      stage: `1/3 Эх хадмал (${cfg.sourceLang.toUpperCase()}) хайж татаж байна…`,
      detail: "Сервер, OpenSubtitles, Wyzie сангуудыг шалгаж байна",
      sourceInfo: null,
      batchInfo: null,
      uploadInfo: null,
    });

    const subtitleModel = resolveTaskGeminiModel("subtitle", cfg.model, cfg);
    // Pre-verify fastest Gemini model in parallel while downloading source .SRT
    const modelWarmupPromise =
      !_isTestRuntime &&
      !_isModelRecentlyVerified(subtitleModel) &&
      !_buildCandidateFallbackModels(subtitleModel).some((m) =>
        _isModelRecentlyVerified(m),
      )
        ? callGeminiGenerateContent({
            model: subtitleModel,
            apiKey: cfg.apiKey,
            thinkingLevel: "minimal",
            timeoutMs: 4500,
            skipCooldownWait: true,
            signal,
            body: {
              contents: [{ role: "user", parts: [{ text: "OK" }] }],
              generationConfig: { maxOutputTokens: 2, temperature: 0 },
            },
          }).catch(() => null)
        : Promise.resolve(null);

    const sourceRes = await fetchSourceSubtitle({
      tmdbId,
      mediaType,
      season: target.season,
      episode: target.episode,
      language: cfg.sourceLang,
      signal,
      onStatus: (st) => {
        if (!st?.message) return;
        emitProgress(idx, target, {
          phase: "fetch",
          phaseStep: 1,
          phaseLabel: "Эх хадмал татах",
          itemStartedAt,
          itemPct: 9,
          stage: `1/3 ${st.message}`,
          detail: `Хайлтын эх сурвалж: ${st.step}`,
          sourceInfo: null,
          batchInfo: null,
          uploadInfo: null,
        });
      },
    });
    await modelWarmupPromise;

    if (!sourceRes.ok || !sourceRes.srtContent) {
      const errTxt = sourceRes.error || "Эх хадмал олдсонгүй";
      failedList.push({
        label: target.label,
        error: errTxt,
      });
      onLog?.({
        level: "warn",
        label: targetLabel,
        text: `Эх хадмал олдсонгүй: ${errTxt}`,
      });
      emitProgress(idx, target, {
        phase: "error",
        phaseStep: 1,
        phaseLabel: "Эх хадмал олдсонгүй",
        itemStartedAt,
        itemPct: 100,
        stage: `⚠️ Эх хадмал олдсонгүй: ${errTxt}`,
        detail: "Дараагийн анги руу шилжиж байна",
        sourceInfo: null,
        batchInfo: null,
        uploadInfo: null,
      });
      try {
        onTargetDone?.({ subKey, target, idx, status: "skipped" });
      } catch {}
      continue;
    }

    const parsedSourceBlocks = parseSrtBlocks(sourceRes.srtContent);
    const sourceCuesCount = parsedSourceBlocks.length;
    const sourceSizeKb = Number(
      (
        new TextEncoder().encode(sourceRes.srtContent || "").length / 1024
      ).toFixed(1),
    );
    const sourceInfo = {
      source: sourceRes.source || "Server",
      language: String(sourceRes.language || cfg.sourceLang).toUpperCase(),
      fileName: sourceRes.fileName || "",
      totalCues: sourceCuesCount,
      sizeKb: sourceSizeKb,
    };
    onLog?.({
      level: "success",
      label: targetLabel,
      text: `${sourceInfo.source} (${sourceInfo.language})-аас эх хадмал татлаа — ${sourceCuesCount} мөр (${sourceSizeKb} KB)`,
    });

    // Step 2: Cache original source SRT for Dual Subtitles & build glossary without blocking Wave 1
    void idbSet(MEDIA_STORES.SUBTITLES, `${subKey}_src`, sourceRes.srtContent);
    const execCfg = resolveBatchExecutionConfig(cfg, cfg.apiKeys?.length || 1);

    if (!seriesGlossary && mediaType === "tv") {
      try {
        const rich = getCachedRichMediaMeta("tv", tmdbId);
        if (rich?.cast && typeof rich.cast === "object") {
          const castLines = Object.values(rich.cast)
            .filter((c) => c && (c.character || c.name))
            .slice(0, 12)
            .map((c) => [c.character, c.name].filter(Boolean).join(" — "));
          if (castLines.length > 0) {
            seriesGlossary = castLines.join("\n");
          }
        }
      } catch {}
    }

    // Generate persistent AI glossary in the background for subsequent episodes without delaying current episode
    if (
      !_isTestRuntime &&
      !seriesGlossary &&
      mediaType === "tv" &&
      (cfg.speedProfile !== "economy" || (cfg.apiKeys?.length || 0) > 1)
    ) {
      const glossaryModel = resolveTaskGeminiModel("metadata", cfg.model, cfg);
      const sampleLines = parsedSourceBlocks
        .slice(0, 40)
        .map((c) => c.text)
        .join(" | ");
      void callGeminiGenerateContent({
        model: glossaryModel,
        apiKey: cfg.apiKey,
        thinkingLevel: "minimal",
        signal,
        body: {
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `"${mediaTitle}" цувралын доорх хэсгээс гол дүрүүдийн нэр, цол, байгууллагын нэрийг Монгол галигаар 8-12 мөр товч толь (Name -> Монгол бичиглэл) хэлбэрээр гарга:\n${sampleLines}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.1 },
        },
      })
        .then(async (gRes) => {
          if (!gRes?.ok) return;
          const gJson = await gRes.json();
          const gTxt =
            gJson?.candidates?.[0]?.content?.parts
              ?.map((p) => p.text || "")
              .join("")
              .trim() || "";
          if (gTxt) {
            seriesGlossary = gTxt.slice(0, 900);
            storage.set(`ep_glossary_${tmdbId}`, seriesGlossary);
          }
        })
        .catch(() => {});
    }

    // Translate with Gemini Multi-Key Pool
    let lastLoggedWave = "";
    let lastBatchInfo = null;
    try {
      const translatedSrt = await translateSrtContentWithGemini({
        srtContent: sourceRes.srtContent,
        apiKey: cfg.apiKey,
        model: subtitleModel,
        batchSize: execCfg.batchSize,
        parallelBatches: execCfg.parallelBatches,
        mediaTitle: `${mediaTitle} ${target.label || ""}`.trim(),
        mediaOverview,
        glossary: seriesGlossary,
        signal,
        onKeySwitch: (info) => {
          if (info?.type === "switch" || info?.type === "cooldown-wait" || info?.type === "model-fallback") {
            onLog?.({
              level: "warn",
              label: targetLabel,
              text: info.message,
            });
          }
          if (info?.message) {
            emitProgress(idx, target, {
              phase: "translate",
              phaseStep: 2,
              phaseLabel: "AI орчуулга",
              itemStartedAt,
              itemPct: lastBatchInfo
                ? 20 +
                  Math.round(
                    (lastBatchInfo.completedChunks /
                      Math.max(1, lastBatchInfo.totalChunks)) *
                      68,
                  )
                : 20,
              stage: info.message,
              detail: lastBatchInfo
                ? `Модел: ${lastBatchInfo.model} • ${lastBatchInfo.completedChunks}/${lastBatchInfo.totalChunks} багц`
                : `Модел: ${subtitleModel}`,
              sourceInfo,
              batchInfo: lastBatchInfo,
              uploadInfo: null,
            });
          }
        },
        onBatchProgress: (bp) => {
          const {
            completedChunks,
            totalChunks,
            totalCues,
            translatedCues = 0,
            activeRange,
            inFlightChunks = 0,
            parallelBatches: effParallel = execCfg.parallelBatches,
            batchSize: usedBatchSize = execCfg.batchSize,
            model: activeModel = subtitleModel,
            chunkIndex,
            chunkCues,
            chunkDurationMs,
            retryAttempt,
            retryMax,
            eventType,
          } = bp;

          const pct = Math.round(
            (completedChunks / Math.max(1, totalChunks)) * 100,
          );
          const pool = getGeminiKeyPoolStatus();
          const keyBadge =
            pool.total > 1
              ? ` • 🔑 ${pool.readyCount}/${pool.total} түлхүүр`
              : "";
          const batchInfo = {
            completedChunks,
            totalChunks,
            totalCues,
            translatedCues,
            activeRange,
            inFlightChunks,
            batchSize: usedBatchSize,
            parallelBatches: effParallel,
            model: activeModel,
            activeKeysCount: pool.readyCount,
          };
          lastBatchInfo = batchInfo;

          const rangeText =
            Array.isArray(activeRange) && activeRange.length === 2
              ? activeRange[0] === activeRange[1]
                ? `${activeRange[0]}-р багц`
                : `${activeRange[0]}–${activeRange[1]}-р багц`
              : "";

          if (eventType === "init") {
            onLog?.({
              level: "info",
              label: targetLabel,
              text: `Gemini AI (${activeModel}) — ${totalCues} мөрийг ${totalChunks} багцаар (${effParallel}x зэрэгцээ) орчуулж эхэллээ`,
            });
          } else if (eventType === "wave-start" && rangeText) {
            const waveKey = `${activeRange[0]}-${activeRange[1]}`;
            if (waveKey !== lastLoggedWave) {
              lastLoggedWave = waveKey;
              onLog?.({
                level: "info",
                label: targetLabel,
                text: `${rangeText} илгээгдлээ (${inFlightChunks} зэрэгцээ хүсэлт)…`,
              });
            }
          } else if (eventType === "retry") {
            onLog?.({
              level: "warn",
              label: targetLabel,
              text: `${chunkIndex}-р багцыг дахин оролдож байна (${retryAttempt}/${retryMax})`,
            });
          } else if (eventType === "chunk-done") {
            const secStr = chunkDurationMs
              ? ` (${(chunkDurationMs / 1000).toFixed(1)}с)`
              : "";
            onLog?.({
              level: "success",
              label: targetLabel,
              text: `Багц ${chunkIndex}/${totalChunks} (${chunkCues} мөр) орчуулагдлаа${secStr}`,
            });
          }

          const itemPct = 20 + Math.round((pct / 100) * 68);
          const stageMsg =
            eventType === "retry"
              ? `2/3 ${chunkIndex}-р багц дахин оролдож байна (${retryAttempt}/${retryMax})…`
              : `2/3 Gemini AI орчуулж байна… (${completedChunks}/${totalChunks} багц • ${translatedCues}/${totalCues} мөр — ${pct}%)`;
          const detailMsg = [
            `Модел: ${activeModel}`,
            inFlightChunks > 0 && rangeText
              ? `Идэвхтэй: ${rangeText} (${inFlightChunks} зэрэгцээ)`
              : null,
            keyBadge ? keyBadge.replace(/^ • /, "") : null,
          ]
            .filter(Boolean)
            .join(" • ");

          emitProgress(idx, target, {
            phase: "translate",
            phaseStep: 2,
            phaseLabel: "AI орчуулга",
            itemStartedAt,
            itemPct,
            stage: stageMsg,
            detail: detailMsg,
            sourceInfo,
            batchInfo,
            uploadInfo: null,
          });
        },
      });

      // Step 3: Save to local server + Supabase
      const translatedSizeKb = Number(
        (
          new TextEncoder().encode(translatedSrt || "").length / 1024
        ).toFixed(1),
      );
      onLog?.({
        level: "info",
        label: targetLabel,
        text: `Орчуулсан .SRT (${translatedSizeKb} KB) сервер болон Supabase руу байршуулж байна…`,
      });
      emitProgress(idx, target, {
        phase: "upload",
        phaseStep: 3,
        phaseLabel: "Сайтад оруулах",
        itemStartedAt,
        itemPct: 90,
        stage: `3/3 Монгол .SRT (${translatedSizeKb} KB) хадгалж байна…`,
        detail: "Локал санах ой, вэб сервер болон Supabase руу илгээж байна",
        sourceInfo,
        batchInfo: lastBatchInfo,
        uploadInfo: { step: "idb", sizeKb: translatedSizeKb },
      });

      let finalUploadStatus = { step: "done", sizeKb: translatedSizeKb };
      await uploadMongolSrtText({
        key: subKey,
        srtContent: translatedSrt,
        fileName: `${subKey}.mn.srt`,
        title: `${mediaTitle} ${target.label || ""}`.trim(),
        onStatus: (up) => {
          const stepPctMap = {
            idb: 91,
            server: 93,
            supabase_storage: 96,
            supabase_db: 98,
            done: 99,
          };
          finalUploadStatus = {
            ...up,
            sizeKb: translatedSizeKb,
          };
          emitProgress(idx, target, {
            phase: "upload",
            phaseStep: 3,
            phaseLabel: "Сайтад оруулах",
            itemStartedAt,
            itemPct: stepPctMap[up.step] ?? 94,
            stage: `3/3 ${up.message || "Монгол .SRT хадгалж байна…"}`,
            detail: `Файлын хэмжээ: ${translatedSizeKb} KB • Түлхүүр: ${subKey}`,
            sourceInfo,
            batchInfo: lastBatchInfo,
            uploadInfo: finalUploadStatus,
          });
        },
      });

      completedCount++;
      const itemDurationMs = Date.now() - itemStartedAt;
      completedDurationsMs.push(itemDurationMs);
      const targetsSaved = [
        "IndexedDB",
        finalUploadStatus.serverOk ? "Сервер" : null,
        finalUploadStatus.storageOk ? "Supabase Storage" : null,
        finalUploadStatus.dbOk ? "Supabase DB" : null,
      ]
        .filter(Boolean)
        .join(" + ");
      onLog?.({
        level: "success",
        label: targetLabel,
        text: `Амжилттай орчуулагдаж орлоо (${formatElapsedDuration(itemDurationMs)}, ${translatedSizeKb} KB${targetsSaved ? `, ${targetsSaved}` : ""})`,
      });
      emitProgress(idx, target, {
        phase: "done",
        phaseStep: 3,
        phaseLabel: "Дууссан",
        itemStartedAt,
        itemPct: 100,
        stage: `✓ Амжилттай орчуулагдаж орлоо! (${formatElapsedDuration(itemDurationMs)})`,
        detail: `${targetsSaved || "Хадгалагдлаа"} • ${translatedSizeKb} KB`,
        sourceInfo,
        batchInfo: lastBatchInfo,
        uploadInfo: finalUploadStatus,
      });
      try {
        onTargetDone?.({ subKey, target, idx, status: "done" });
      } catch {}
    } catch (err) {
      if (signal?.aborted) throw err;
      const errMsg = err.message || "Орчуулгын алдаа";
      failedList.push({
        label: target.label,
        error: errMsg,
      });
      onLog?.({
        level: "error",
        label: targetLabel,
        text: `Алдаа гарлаа: ${errMsg}`,
      });
      emitProgress(idx, target, {
        phase: "error",
        phaseStep: 2,
        phaseLabel: "Алдаа",
        itemStartedAt,
        itemPct: 100,
        stage: `⚠️ Алдаа: ${errMsg}`,
        detail: idx + 1 < targets.length ? "Дараагийн анги руу шилжиж байна" : "",
        sourceInfo,
        batchInfo: lastBatchInfo,
        uploadInfo: null,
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

export const KNOWN_MONGOLIAN_TITLES = {
  "alchemy of souls": "Сүнсний алхими",
  "alchemy of souls: light and shadow": "Сүнсний алхими: Гэрэл ба Сүүдэр",
  "the remarried empress": "Дахин гэрлэсэн хатан хаан",
  "jujutsu kaisen": "Жүжүцү Кайсэн: Хараалын тулаан",
  "solo leveling": "Ганцаарчилсан түвшин ахилт",
  "demon slayer": "Чөтгөрийн ангууч",
  "demon slayer: kimetsu no yaiba": "Чөтгөрийн ангууч",
  "attack on titan": "Үлэмж биетний дайралт",
  "chainsaw man": "Хөрөөт хүн",
  "one piece": "Уан Пийс",
  "squid game": "Кальмарын тоглоом",
  "queen of tears": "Нулимсны хатан хаан",
  "crash landing on you": "Чам дээр буусан хайр",
  "all of us are dead": "Бид бүгд үхсэн",
  "the glory": "Алдар суу",
  "lovely runner": "Намайг үүрээд гүйгээрэй",
  "when life gives you tangerines": "Амьдрал чамд мандарин өгвөл",
  "my dearest nemesis": "Миний хамгийн хайртай дайсан",
  "guardian: the lonely and great god": "Гоблин",
  "goblin": "Гоблин",
};

export const MONGOLIAN_GENRE_MAP = {
  action: "Тулаант",
  adventure: "Адал явдалт",
  animation: "Анимэйшн",
  comedy: "Инээдмийн",
  crime: "Гэмт хэрэг",
  documentary: "Баримтат",
  drama: "Драма",
  family: "Гэр бүлийн",
  fantasy: "Уран зөгнөлт",
  history: "Түүхэн",
  horror: "Аймшгийн",
  music: "Хөгжимт",
  mystery: "Нууцлаг",
  romance: "Хайр дурлалын",
  "science fiction": "Шинжлэх ухааны уран зөгнөлт",
  "sci-fi": "Шинжлэх ухааны уран зөгнөлт",
  "tv movie": "ТВ кино",
  thriller: "Триллер",
  war: "Дайны",
  western: "Вестерн",
  "action & adventure": "Тулаант & Адал явдалт",
  kids: "Хүүхдийн",
  news: "Мэдээ",
  reality: "Реалити",
  "sci-fi & fantasy": "Уран зөгнөлт & Фэнтези",
  soap: "Савангийн дуурь",
  talk: "Ярилцлагын нэвтрүүлэг",
  "war & politics": "Дайн & Улс төр",
  "slice of life": "Амьдралын хэв маяг",
  supernatural: "Ер бусын",
  psychological: "Сэтгэл зүйн",
  sports: "Спорт",
  mecha: "Меха / Робот",
  "mahou shoujo": "Шидэт охид",
  ecchi: "Эччи",
  hentai: "Насанд хүрэгчдийн",
};

export const MONGOLIAN_TV_STATUS_MAP = {
  "returning series": "Үргэлжилж буй",
  ended: "Дууссан",
  canceled: "Цуцлагдсан",
  cancelled: "Цуцлагдсан",
  "in production": "Бүтээгдэж буй",
  planned: "Төлөвлөгдсөн",
  pilot: "Туршилтын анги",
  released: "Нээлтээ хийсэн",
  "post production": "Төгсгөлийн шатанд",
  rumored: "Төлөвлөж буй",
  finished: "Дууссан",
  releasing: "Гарч буй",
  not_yet_released: "Хараахан гараагүй",
  hiatus: "Түр завсарласан",
};

export const MONGOLIAN_LANGUAGE_MAP = {
  en: "Англи",
  ko: "Солонгос",
  ja: "Япон",
  zh: "Хятад",
  cn: "Хятад",
  mn: "Монгол",
  ru: "Орос",
  fr: "Франц",
  de: "Герман",
  es: "Испани",
  it: "Итали",
  th: "Тайланд",
  hi: "Хинди",
  tr: "Турк",
  vi: "Вьетнам",
  id: "Индонез",
  tl: "Филиппин",
  pt: "Португал",
  ar: "Араб",
  fa: "Перс",
  pl: "Польш",
  sv: "Швед",
  da: "Дани",
  no: "Норвеги",
  fi: "Финланд",
  nl: "Голланд",
  uk: "Украин",
  ta: "Тамил",
  te: "Тэлүгү",
  ml: "Малаялам",
  bn: "Бенгал",
  he: "Еврей",
  el: "Грек",
  cs: "Чех",
  hu: "Унгар",
  ro: "Румын",
  kk: "Казах",
};

export const MONGOLIAN_CREW_JOB_MAP = {
  director: "Найруулагч",
  "co-director": "Хамтран найруулагч",
  screenplay: "Кино зохиолч",
  writer: "Зохиолч",
  story: "Өгүүллэгийн зохиолч",
  novel: "Эх зохиол (Роман)",
  "comic book": "Комик зохиол",
  characters: "Дүрийн эх зохиолч",
  creator: "Бүтээгч",
  producer: "Продюсер",
  "executive producer": "Гүйцэтгэх продюсер",
  "original music composer": "Хөгжмийн зохиолч",
  music: "Хөгжмийн зохиолч",
  "director of photography": "Зураглаач",
  editor: "Эвлүүлэгч",
  "series composition": "Цувралын бүтэц",
};

export function translateGenreToMongolian(genreName = "", extraGenreMap = null) {
  const clean = String(genreName || "").trim();
  if (!clean) return "";
  if (hasCyrillicText(clean)) return clean;
  const key = clean.toLowerCase();
  if (extraGenreMap && typeof extraGenreMap === "object") {
    const extraVal = extraGenreMap[key] || extraGenreMap[clean];
    if (extraVal && String(extraVal).trim()) return String(extraVal).trim();
  }
  return MONGOLIAN_GENRE_MAP[key] || clean;
}

export function translateGenresListToMongolian(genres = [], extraGenreMap = null) {
  if (!Array.isArray(genres)) return [];
  return genres.map((g) => {
    if (typeof g === "string") return translateGenreToMongolian(g, extraGenreMap);
    if (!g || typeof g !== "object") return g;
    return {
      ...g,
      name: translateGenreToMongolian(g.name || "", extraGenreMap),
    };
  });
}

export function translateTvStatusToMongolian(status = "", customStatus = "") {
  if (customStatus && hasCyrillicText(customStatus)) return String(customStatus).trim();
  const clean = String(status || "").trim();
  if (!clean) return "";
  if (hasCyrillicText(clean)) return clean;
  return MONGOLIAN_TV_STATUS_MAP[clean.toLowerCase()] || clean;
}

export function translateLanguageCodeToMongolian(langCode = "") {
  const clean = String(langCode || "").trim();
  if (!clean) return "";
  if (hasCyrillicText(clean)) return clean;
  return MONGOLIAN_LANGUAGE_MAP[clean.toLowerCase()] || clean.toUpperCase();
}

export function translateCrewJobToMongolian(job = "") {
  const clean = String(job || "").trim();
  if (!clean) return "";
  if (hasCyrillicText(clean)) return clean;
  return MONGOLIAN_CREW_JOB_MAP[clean.toLowerCase()] || clean;
}

export function hasCyrillicText(str) {
  return /[А-Яа-яӨөҮүЁё]/.test(String(str || ""));
}

export function isTranslatedCyrillicValue(str) {
  const clean = String(str || "").trim();
  if (!clean) return false;
  return hasCyrillicText(clean) || /^\d[\d\s:.\-!?]*$/.test(clean);
}

export function pickPreferredMongolianText(...candidates) {
  for (const c of candidates) {
    const clean = typeof c === "string" ? c.trim() : "";
    if (clean && hasCyrillicText(clean)) return clean;
  }
  for (const c of candidates) {
    const clean = typeof c === "string" ? c.trim() : "";
    if (clean) return clean;
  }
  return "";
}

export function resolveKnownMongolianTitle(rawTitle = "", tmdbId = null) {
  if (Number(tmdbId) === 135157) return "Сүнсний алхими";
  if (Number(tmdbId) === 279246) return "Дахин гэрлэсэн хатан хаан";
  if (Number(tmdbId) === 95479) return "Жүжүцү Кайсэн: Хараалын тулаан";
  const key = String(rawTitle || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return KNOWN_MONGOLIAN_TITLES[key] || "";
}

/**
 * Translate a movie or TV series title, overview, tagline, collection name, and unknown genres
 * into natural Mongolian using Gemini, and extract a character/place glossary.
 */
export async function translateMediaMetadataWithGemini({
  tmdbId,
  mediaType = "movie",
  title = "",
  nativeTitle = "",
  overview = "",
  tagline = "",
  collectionName = "",
  genres = [],
  tmdbApiKey = "",
  apiKey = "",
  model = "",
  force = false,
  signal,
  onStatus,
}) {
  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
  const cfg = getGeminiSubtitleConfig();
  const finalKey = (apiKey || cfg.apiKey || "").trim();
  const finalModel = resolveTaskGeminiModel("metadata", model, cfg);
  const serverHasKey = !finalKey ? await checkServerGeminiStatus(true) : true;
  if (!finalKey && !serverHasKey) {
    throw new Error("Gemini API Key оруулаагүй байна.");
  }

  const kind = mediaType === "tv" ? "tv" : "movie";
  const existingAdmin = tmdbId ? getAdminItem(kind, tmdbId) : null;
  const existingCached = tmdbId ? getCachedMediaMetadata(kind, tmdbId) : null;
  const existingRich = tmdbId ? getCachedRichMediaMeta(kind, tmdbId) : null;

  let sourceTitle = (title || "").trim();
  let sourceNativeTitle = (nativeTitle || "").trim();
  let sourceOverview = (overview || "").trim();
  let sourceTagline = (tagline || "").trim();
  let sourceCollection = (collectionName || "").trim();
  let sourceGenres = Array.isArray(genres) ? genres : [];
  let fetchedDetails = null;

  // Preserve valid existing Mongolian Cyrillic title if already curated (except known bad "Сүнсний хувирал" on 135157)
  const adminCyTitle = hasCyrillicText(existingAdmin?.customTitle)
    ? existingAdmin.customTitle.trim()
    : "";
  const cachedCyTitle = hasCyrillicText(existingCached?.title)
    ? existingCached.title.trim()
    : "";
  const sourceCyTitle = hasCyrillicText(sourceTitle) ? sourceTitle : "";
  const existingMnTitle = adminCyTitle || cachedCyTitle || sourceCyTitle;
  const validLockedMnTitle =
    existingMnTitle &&
    !(Number(tmdbId) === 135157 && existingMnTitle === "Сүнсний хувирал")
      ? existingMnTitle
      : "";

  // Fetch complete source metadata from TMDB whenever key details are missing or already Cyrillic
  const looksCyrillic = hasCyrillicText(sourceOverview);
  const needsTmdbFetch =
    tmdbId &&
    tmdbApiKey &&
    (!sourceOverview ||
      !sourceTitle ||
      looksCyrillic ||
      !sourceTagline ||
      (kind === "movie" && !sourceCollection) ||
      sourceGenres.length === 0);
  if (needsTmdbFetch) {
    onStatus?.("TMDB-ээс киноны бүх эх мэдээллийг татаж шалгаж байна…");
    try {
      const details = await tmdbFetch(`/${kind}/${tmdbId}`, tmdbApiKey);
      if (details) {
        fetchedDetails = details;
        if (!sourceTitle || hasCyrillicText(sourceTitle)) {
          sourceTitle = details.title || details.name || sourceTitle;
        }
        if (!sourceNativeTitle) {
          sourceNativeTitle =
            details.original_title || details.original_name || "";
        }
        if (details.overview && (!sourceOverview || looksCyrillic)) {
          sourceOverview = details.overview;
        }
        if (!sourceTagline && details.tagline) {
          sourceTagline = String(details.tagline).trim();
        }
        if (
          kind === "movie" &&
          !sourceCollection &&
          details.belongs_to_collection?.name
        ) {
          sourceCollection = String(details.belongs_to_collection.name).trim();
        }
        if (sourceGenres.length === 0 && Array.isArray(details.genres)) {
          sourceGenres = details.genres.map((g) => g?.name).filter(Boolean);
        }
      }
    } catch {}
  }

  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");

  if (!sourceTitle && !sourceOverview) {
    throw new Error("Орчуулах нэр болон тайлбар олдсонгүй.");
  }

  const knownTitle =
    resolveKnownMongolianTitle(sourceTitle, tmdbId) ||
    resolveKnownMongolianTitle(sourceNativeTitle, tmdbId);

  const normalizedGenreNames = sourceGenres
    .map((g) => (typeof g === "string" ? g : g?.name || ""))
    .map((s) => s.trim())
    .filter(Boolean);
  const unknownGenres = normalizedGenreNames.filter(
    (g) => !hasCyrillicText(g) && !MONGOLIAN_GENRE_MAP[g.toLowerCase()],
  );

  const systemInstruction = [
    "Чи бол Монголын кино, олон ангит цуврал, анимэ сайтын мэргэжлийн редактор, орчуулагч.",
    "Даалгавар: Өгөгдсөн кино/цуврал/анимэ-ийн нэр (`title`), товч тайлбар (`overview`), уриа үг (`tagline`), цуглуулгын нэр (`collectionName`) болон орчуулагдаагүй жанруудыг (`extraGenres`) Монгол хэл рүү (Кирилл үсгээр) үнэн зөв, байгалийн, утга төгөлдөр орчуул.",
    "Дүрэм:",
    "1. Кино/цуврал/анимэ-ийн нэр (`title`): ЗААВАЛ Монгол Кирилл үсгээр бичнэ — Англи/Латин/Ханз/Хангыль үсгээр хэзээ ч үлдээж БОЛОХГҮЙ! Монгол үзэгчдэд танигдсан албан ёсны болон оновчтой нэршлийг ашигла (жишээ нь: 'Alchemy of Souls' -> 'Сүнсний алхими', 'The Remarried Empress' -> 'Дахин гэрлэсэн хатан хаан', 'Jujutsu Kaisen' -> 'Жүжүцү Кайсэн: Хараалын тулаан', 'Squid Game' -> 'Кальмарын тоглоом', 'Queen of Tears' -> 'Нулимсны хатан хаан').",
    "2. Киноны тайлбар (`overview`): Эх тайлбарын утгыг гуйвуулахгүй, зохиож нэмэхгүйгээр, киноны аннотаци шиг уншууртай, зөв монгол найруулгаар Кирилл үсгээр орчуул. Хэрэв оролт хоосон бол `\"\"` буцаа.",
    "3. `tagline` ба `collectionName`: Хэрэв оролтод өгөгдсөн бол Монгол Кирилл рүү орчуул (жишээ нь: 'John Wick Collection' -> 'Жон Уик цуврал'). Хоосон бол `\"\"` буцаа.",
    "4. `extraGenres`: Хэрэв оролтод `unknownGenres` өгөгдсөн бол тус бүрийг `[{\"k\": \"Source\", \"v\": \"Монгол нэр\"}]` хэлбэрээр орчуул.",
    "5. Нэр томьёоны толь (`glossary`): Тайлбар дотор дурдагдсан гол дүрүүдийн нэр, газар орны нэрийг хадмал орчуулгад тууштай ашиглахаар 'English Name -> Монгол кирилл галиг' мөрүүд болгон бич.",
    "6. Зөвхөн JSON объект буцаа.",
  ].join("\n");

  const userPrompt = JSON.stringify({
    mediaType: kind === "tv" ? "TV Series / Anime" : "Movie",
    title: sourceTitle,
    nativeTitle:
      sourceNativeTitle && sourceNativeTitle !== sourceTitle
        ? sourceNativeTitle
        : undefined,
    preferredMongolianTitle: knownTitle || validLockedMnTitle || undefined,
    overview: sourceOverview,
    tagline: sourceTagline || undefined,
    collectionName: sourceCollection || undefined,
    unknownGenres: unknownGenres.length > 0 ? unknownGenres : undefined,
  });

  onStatus?.(`Gemini AI (${finalModel}) нэр, тайлбар & бүх үндсэн мэдээллийг орчуулж байна…`);
  const res = await callGeminiGenerateContent({
    model: finalModel,
    apiKey: finalKey,
    signal,
    body: {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING" },
            overview: { type: "STRING" },
            tagline: { type: "STRING" },
            collectionName: { type: "STRING" },
            glossary: { type: "STRING" },
            extraGenres: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  k: { type: "STRING" },
                  v: { type: "STRING" },
                },
                required: ["k", "v"],
              },
            },
          },
          required: ["title", "overview"],
        },
      },
    },
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    const errMessage =
      res.status === 402
        ? "Оруулсан бүх Gemini API түлхүүрийн кредит/квот дууссан байна (402). Нэмэлт үнэгүй API түлхүүр оруулна уу."
        : errJson?.error?.message || `Gemini API алдаа (${res.status})`;

    if (knownTitle) {
      const partialTitle = (validLockedMnTitle || knownTitle).trim();
      const partialOverview = (
        hasCyrillicText(existingCached?.overview)
          ? existingCached.overview
          : hasCyrillicText(existingAdmin?.customOverview)
            ? existingAdmin.customOverview
            : ""
      ).trim();
      const partialRes = {
        title: partialTitle,
        overview: partialOverview,
        tagline: existingRich?.tagline || "",
        collectionName: existingRich?.collectionName || "",
        glossary: "",
        partialError: errMessage,
      };
      if (tmdbId) {
        saveCachedMediaMetadata(kind, tmdbId, partialRes);
        if (existingAdmin && !isTranslatedCyrillicValue(existingAdmin.customTitle)) {
          addOrUpdateAdminItem(existingAdmin, {
            categories: existingAdmin.categories || ["featured"],
            isHero: Boolean(existingAdmin.isHero),
            customTitle: partialTitle,
            customOverview: existingAdmin.customOverview || "",
            customVideoUrl: existingAdmin.customVideoUrl || "",
            posterPath: existingAdmin.poster_path,
            backdropPath: existingAdmin.backdrop_path,
          });
        }
      }
      return partialRes;
    }

    throw new Error(errMessage);
  }

  const data = await res.json();
  const rawPartText = String(
    data?.candidates?.[0]?.content?.parts?.[0]?.text || "",
  ).trim();
  if (!rawPartText) {
    const blockReason =
      data?.promptFeedback?.blockReason ||
      data?.candidates?.[0]?.finishReason ||
      "";
    throw new Error(
      blockReason
        ? `Gemini хариу буцаасангүй (${blockReason})`
        : "Gemini хоосон хариу буцаалаа",
    );
  }
  const rawText = rawPartText
    .replace(/^```json?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  const parsed = JSON.parse(rawText || "{}");

  const glossary = (parsed?.glossary || "").trim();
  if (tmdbId && glossary) {
    try {
      const existingGlossary = storage.get(`ep_glossary_${tmdbId}`) || "";
      if (!existingGlossary) {
        storage.set(`ep_glossary_${tmdbId}`, glossary.slice(0, 900));
      }
    } catch {}
  }

  const parsedCyTitle = hasCyrillicText(parsed?.title)
    ? parsed.title.trim()
    : "";
  const finalTitle = (
    knownTitle ||
    validLockedMnTitle ||
    parsedCyTitle ||
    parsed?.title ||
    sourceTitle
  ).trim();
  const finalOverview = sourceOverview
    ? (parsed?.overview || sourceOverview).trim()
    : "";
  const finalTagline = sourceTagline
    ? (
        hasCyrillicText(parsed?.tagline)
          ? parsed.tagline
          : existingRich?.tagline || ""
      ).trim()
    : "";
  const finalCollection = sourceCollection
    ? (
        hasCyrillicText(parsed?.collectionName)
          ? parsed.collectionName
          : existingRich?.collectionName || ""
      ).trim()
    : "";

  const extraGenreMap = {};
  if (Array.isArray(parsed?.extraGenres)) {
    for (const row of parsed.extraGenres) {
      const k = String(row?.k || "").trim().toLowerCase();
      const v = String(row?.v || "").trim();
      if (k && hasCyrillicText(v)) extraGenreMap[k] = v;
    }
  }
  const translatedStatus = fetchedDetails?.status
    ? translateTvStatusToMongolian(fetchedDetails.status)
    : existingRich?.status || "";

  const result = {
    title: finalTitle,
    overview: finalOverview,
    tagline: finalTagline,
    collectionName: finalCollection,
    status: translatedStatus,
    genres: extraGenreMap,
    glossary,
    details: fetchedDetails,
  };

  if (tmdbId) {
    saveCachedMediaMetadata(kind, tmdbId, result);
    await saveRichMediaMeta(kind, tmdbId, {
      title: finalTitle,
      overview: finalOverview,
      tagline: finalTagline,
      collectionName: finalCollection,
      status: translatedStatus,
      genres: extraGenreMap,
    });
    // Also update the Admin Catalog item if this movie/series is already in the site catalog
    const latestAdmin = getAdminItem(kind, tmdbId);
    if (latestAdmin) {
      const nextAdminTitle =
        isTranslatedCyrillicValue(latestAdmin.customTitle) && !force
          ? latestAdmin.customTitle
          : isTranslatedCyrillicValue(finalTitle)
            ? finalTitle
            : latestAdmin.customTitle || finalTitle;
      const nextAdminOverview =
        hasCyrillicText(latestAdmin.customOverview) && !force
          ? latestAdmin.customOverview
          : hasCyrillicText(finalOverview)
            ? finalOverview
            : latestAdmin.customOverview || finalOverview;

      const enrichedBase = fetchedDetails
        ? {
            ...latestAdmin,
            poster_path: latestAdmin.poster_path || fetchedDetails.poster_path || null,
            backdrop_path:
              latestAdmin.backdrop_path || fetchedDetails.backdrop_path || null,
            originalPosterPath:
              latestAdmin.originalPosterPath || fetchedDetails.poster_path || null,
            originalBackdropPath:
              latestAdmin.originalBackdropPath ||
              fetchedDetails.backdrop_path ||
              null,
            origin_country:
              Array.isArray(latestAdmin.origin_country) &&
              latestAdmin.origin_country.length > 0
                ? latestAdmin.origin_country
                : fetchedDetails.origin_country || [],
            release_date:
              latestAdmin.release_date ||
              fetchedDetails.release_date ||
              fetchedDetails.first_air_date ||
              "",
            first_air_date:
              latestAdmin.first_air_date ||
              fetchedDetails.first_air_date ||
              fetchedDetails.release_date ||
              "",
            vote_average:
              latestAdmin.vote_average || fetchedDetails.vote_average || 0,
          }
        : latestAdmin;

      if (
        nextAdminTitle !== latestAdmin.customTitle ||
        nextAdminOverview !== latestAdmin.customOverview ||
        fetchedDetails
      ) {
        addOrUpdateAdminItem(enrichedBase, {
          categories: latestAdmin.categories || ["featured"],
          isHero: Boolean(latestAdmin.isHero),
          customTitle: nextAdminTitle,
          customOverview: nextAdminOverview,
          customVideoUrl: latestAdmin.customVideoUrl || "",
          posterPath: latestAdmin.poster_path,
          backdropPath: latestAdmin.backdrop_path,
        });
      }
    }
  }

  return result;
}

const MEDIA_META_PREFIX = "mediaMeta_mn_";
const _inFlightMediaMeta = new Map();

export function getCachedMediaMetadata(mediaType = "movie", tmdbId) {
  if (!tmdbId) return null;
  const kind = mediaType === "tv" ? "tv" : "movie";
  const adminItem = getAdminItem(kind, tmdbId);
  const local = storage.get(`${MEDIA_META_PREFIX}${kind}_${tmdbId}`);
  const known = resolveKnownMongolianTitle(
    adminItem?.originalTitle || adminItem?.title || adminItem?.name || "",
    tmdbId,
  );
  const isManualLocal = Boolean(local?.manual);
  const adminTitle = hasCyrillicText(adminItem?.customTitle)
    ? adminItem.customTitle.trim()
    : isManualLocal && adminItem?.customTitle !== undefined
      ? String(adminItem.customTitle || "").trim()
      : "";
  const localTitle = isManualLocal
    ? String(local?.title ?? "").trim()
    : hasCyrillicText(local?.title)
      ? local.title.trim()
      : "";
  let title = isManualLocal
    ? local?.title !== undefined
      ? localTitle
      : adminTitle || known || ""
    : adminTitle || localTitle || known || "";
  if (Number(tmdbId) === 135157 && title === "Сүнсний хувирал") {
    title = "Сүнсний алхими";
  }
  const adminOverview = hasCyrillicText(adminItem?.customOverview)
    ? adminItem.customOverview.trim()
    : isManualLocal && adminItem?.customOverview !== undefined
      ? String(adminItem.customOverview || "").trim()
      : "";
  const localOverview = isManualLocal
    ? String(local?.overview ?? "").trim()
    : hasCyrillicText(local?.overview)
      ? local.overview.trim()
      : "";
  const overview = isManualLocal
    ? local?.overview !== undefined
      ? localOverview
      : adminOverview || ""
    : adminOverview || localOverview || "";
  if (!isManualLocal && !title && !overview) return null;
  return isManualLocal ? { title, overview, manual: true } : { title, overview };
}

export function saveCachedMediaMetadata(
  mediaType = "movie",
  tmdbId,
  meta = {},
  { forceOverwrite = false } = {},
) {
  if (!tmdbId || !meta) return null;
  const kind = mediaType === "tv" ? "tv" : "movie";
  const prev = storage.get(`${MEDIA_META_PREFIX}${kind}_${tmdbId}`) || {};
  const nextTitle = (meta.title ?? "").trim();
  const nextOverview = (meta.overview ?? "").trim();
  const isManual = forceOverwrite ? true : Boolean(meta.manual ?? prev?.manual);
  const payload = {
    title: forceOverwrite
      ? meta.title !== undefined
        ? nextTitle
        : prev?.title || ""
      : isTranslatedCyrillicValue(nextTitle)
        ? nextTitle
        : isTranslatedCyrillicValue(prev?.title)
          ? prev.title.trim()
          : nextTitle,
    overview: forceOverwrite
      ? meta.overview !== undefined
        ? nextOverview
        : prev?.overview || ""
      : hasCyrillicText(nextOverview)
        ? nextOverview
        : hasCyrillicText(prev?.overview)
          ? prev.overview.trim()
          : nextOverview,
    ...(isManual ? { manual: true } : {}),
    updatedAt: Date.now(),
  };
  storage.set(`${MEDIA_META_PREFIX}${kind}_${tmdbId}`, payload);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:media-meta-changed", {
        detail: { mediaType: kind, tmdbId: Number(tmdbId), ...payload },
      }),
    );
  }
  return payload;
}

/**
 * Automatically translate and cache a movie or TV series title & overview into Mongolian
 * if not already translated in Cyrillic. Works on every movie/series across the app.
 */
export async function ensureMediaMetadataTranslated({
  tmdbId,
  mediaType = "movie",
  title = "",
  overview = "",
  tmdbApiKey = "",
  force = false,
  signal,
}) {
  if (!tmdbId) return null;
  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
  const kind = mediaType === "tv" ? "tv" : "movie";
  const cached = getCachedMediaMetadata(kind, tmdbId);
  if (
    !force &&
    isTranslatedCyrillicValue(cached?.title) &&
    hasCyrillicText(cached?.overview)
  ) {
    return cached;
  }

  const dedupeKey = `${kind}_${tmdbId}`;
  if (!force && _inFlightMediaMeta.has(dedupeKey)) {
    return _inFlightMediaMeta.get(dedupeKey);
  }

  const task = (async () => {
    try {
      await hydrateGeminiConfigFromBackups();
      if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
      const cfg = getGeminiSubtitleConfig();
      const hasSrv = !cfg.apiKey ? await checkServerGeminiStatus() : true;
      if (!cfg.apiKey && !hasSrv) return cached;

      const res = await translateMediaMetadataWithGemini({
        tmdbId,
        mediaType: kind,
        title,
        overview,
        tmdbApiKey,
        force,
        signal,
      });
      return res;
    } catch (err) {
      if (force || signal?.aborted) throw err;
      return cached;
    }
  })().finally(() => {
    _inFlightMediaMeta.delete(dedupeKey);
  });

  _inFlightMediaMeta.set(dedupeKey, task);
  return task;
}

const EP_TRANS_PREFIX = "epMeta_";
const EP_TRANSLATION_CHUNK_SIZE = 8;
const _inFlightSeasonTranslations = new Map();
const _episodeTransMemoryCache = new Map();

export function getRichMetaKey(mediaType = "movie") {
  return mediaType === "tv" ? "__meta_tv" : "__meta_movie";
}

function _mergeStringField(
  prevVal,
  nextVal,
  overwrite = false,
  allowNumeric = false,
  forceOverwrite = false,
) {
  const p = String(prevVal || "").trim();
  if (forceOverwrite && nextVal !== undefined) {
    return String(nextVal || "").trim();
  }
  const n = String(nextVal || "").trim();
  const check = allowNumeric ? isTranslatedCyrillicValue : hasCyrillicText;
  if (overwrite && check(n)) return n;
  if (check(p) && !check(n)) return p;
  return n || p;
}

function _mergeRichMetaEntry(
  prev = {},
  val = {},
  { overwrite = false, forceOverwrite = false } = {},
) {
  const mergedGenres = { ...(prev.genres || {}) };
  if (val.genres && typeof val.genres === "object") {
    for (const [k, v] of Object.entries(val.genres)) {
      if (forceOverwrite) {
        const cleanV = String(v || "").trim();
        if (cleanV) mergedGenres[k] = cleanV;
        else delete mergedGenres[k];
      } else if (v && (overwrite || !mergedGenres[k] || hasCyrillicText(v))) {
        mergedGenres[k] = String(v).trim();
      }
    }
  }
  const mergedSeasons = { ...(prev.seasons || {}) };
  if (val.seasons && typeof val.seasons === "object") {
    for (const [k, v] of Object.entries(val.seasons)) {
      if (forceOverwrite) {
        const cleanV = String(v || "").trim();
        if (cleanV) mergedSeasons[k] = cleanV;
        else delete mergedSeasons[k];
      } else if (v && (overwrite || !mergedSeasons[k] || hasCyrillicText(v))) {
        mergedSeasons[k] = String(v).trim();
      }
    }
  }
  const mergedCast = { ...(prev.cast || {}) };
  if (val.cast && typeof val.cast === "object") {
    for (const [pid, person] of Object.entries(val.cast)) {
      if (!person || typeof person !== "object") continue;
      const prevP = mergedCast[pid] || {};
      mergedCast[pid] = {
        name: _mergeStringField(prevP.name, person.name, overwrite, true, forceOverwrite),
        character: _mergeStringField(
          prevP.character,
          person.character,
          overwrite,
          true,
          forceOverwrite,
        ),
      };
    }
  }
  const mergedCrew = { ...(prev.crew || {}) };
  if (val.crew && typeof val.crew === "object") {
    for (const [pid, person] of Object.entries(val.crew)) {
      if (!person || typeof person !== "object") continue;
      const prevP = mergedCrew[pid] || {};
      mergedCrew[pid] = {
        name: _mergeStringField(prevP.name, person.name, overwrite, true, forceOverwrite),
        job: _mergeStringField(prevP.job, person.job, overwrite, true, forceOverwrite),
      };
    }
  }
  return {
    title: _mergeStringField(prev.title, val.title, overwrite, true, forceOverwrite),
    overview: _mergeStringField(
      prev.overview,
      val.overview,
      overwrite,
      false,
      forceOverwrite,
    ),
    tagline: _mergeStringField(
      prev.tagline,
      val.tagline,
      overwrite,
      false,
      forceOverwrite,
    ),
    collectionName: _mergeStringField(
      prev.collectionName,
      val.collectionName,
      overwrite,
      true,
      forceOverwrite,
    ),
    status: _mergeStringField(prev.status, val.status, overwrite, false, forceOverwrite),
    genres: mergedGenres,
    seasons: mergedSeasons,
    cast: mergedCast,
    crew: mergedCrew,
    updatedAt: Number(val.updatedAt) || Number(prev.updatedAt) || Date.now(),
  };
}

/** Extracts a clean URL from either a direct URL string or a pasted <iframe src="..."> snippet. */
export function normalizeVideoUrlInput(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/<iframe\b/i.test(s)) {
    const m = s.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (m?.[1]) return m[1].trim();
  }
  return s;
}

/** Returns canonical per-episode metadata key ("s1e1"). */
export function getEpisodeMetaKey(season, episode) {
  const s = Number(season);
  const e = Number(episode);
  if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= 0) return "";
  return `s${s}e${e}`;
}

/** Returns the saved per-episode custom video URL (if any) for a given season and episode. */
export function getEpisodeCustomVideoUrl(epTranslations, season, episode) {
  if (!epTranslations || typeof epTranslations !== "object") return "";
  const key = getEpisodeMetaKey(season, episode);
  if (!key) return "";
  return normalizeVideoUrlInput(epTranslations[key]?.videoUrl || "");
}

/** Returns true when a specific TV episode has been explicitly hidden from public viewers. */
export function isEpisodeHidden(epTranslations, season, episode) {
  if (!epTranslations || typeof epTranslations !== "object") return false;
  const key = getEpisodeMetaKey(season, episode);
  if (!key) return false;
  return epTranslations[key]?.hidden === true;
}

/** Filters a season's episode list to only publicly visible episodes unless includeHidden is true. */
export function filterVisibleEpisodes(
  episodes,
  epTranslations,
  season,
  { includeHidden = false } = {},
) {
  const list = Array.isArray(episodes) ? episodes : [];
  if (includeHidden) return list;
  return list.filter((ep) => {
    const epNum = Number(ep?.episode_number ?? ep?.episode);
    return !isEpisodeHidden(epTranslations, season, epNum);
  });
}

/**
 * Parses bulk-pasted episode video links into a map of `{ s1e1: "https://...", ... }`.
 * Supports:
 *  - Explicit season/episode: "S1E2 https://...", "1x02: https://..."
 *  - Episode number prefix: "1: https://...", "Ep 2 - https://...", "Анги 3 https://..."
 *  - Plain sequential lines (1 URL or <iframe src="..."> per line -> mapped to episodes in order).
 */
export function parseBulkEpisodeVideoLinks(
  rawText = "",
  episodes = [],
  defaultSeason = 1,
) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return {};

  const epNums = Array.isArray(episodes)
    ? episodes
        .map((ep) => Number(ep?.episode_number ?? ep?.episode ?? ep))
        .filter((n) => Number.isFinite(n) && n > 0)
    : [];

  const result = {};
  let seqIdx = 0;

  for (const line of lines) {
    let url = "";
    let prefix = line;

    if (/<iframe\b/i.test(line)) {
      url = normalizeVideoUrlInput(line);
      prefix = line.slice(0, line.search(/<iframe\b/i)).trim();
    } else {
      const urlMatch = line.match(/https?:\/\/\S+/i);
      if (!urlMatch) continue;
      url = urlMatch[0].replace(/[),;]+$/, "").trim();
      prefix = line.slice(0, urlMatch.index).trim();
    }
    if (!url) continue;

    const seMatch = prefix.match(/s(\d{1,2})\s*e(\d{1,4})/i);
    if (seMatch) {
      result[`s${Number(seMatch[1])}e${Number(seMatch[2])}`] = url;
      continue;
    }

    const xMatch = prefix.match(/(\d{1,2})\s*x\s*(\d{1,4})/i);
    if (xMatch) {
      result[`s${Number(xMatch[1])}e${Number(xMatch[2])}`] = url;
      continue;
    }

    const epOnlyMatch = prefix.match(
      /^(?:ep(?:isode)?|e|анги)?\s*#?\s*(\d{1,4})\s*[:.\-–—|)]*$/i,
    );
    if (epOnlyMatch) {
      const epNum = Number(epOnlyMatch[1]);
      if (epNum > 0) {
        result[`s${Number(defaultSeason) || 1}e${epNum}`] = url;
        continue;
      }
    }

    const targetEp = epNums[seqIdx] ?? seqIdx + 1;
    seqIdx++;
    result[`s${Number(defaultSeason) || 1}e${targetEp}`] = url;
  }

  return result;
}

/** Merges episode translation maps without overwriting valid Cyrillic text with empty or Latin text unless forceOverwrite is set. */
export function mergeEpisodeTranslationMaps(
  base = {},
  incoming = {},
  { overwrite = false, forceOverwrite = false } = {},
) {
  const out = { ...(base && typeof base === "object" ? base : {}) };
  if (!incoming || typeof incoming !== "object") return out;

  for (const [epKey, val] of Object.entries(incoming)) {
    if (!val || typeof val !== "object") continue;
    if (epKey.startsWith("__meta_")) {
      out[epKey] = _mergeRichMetaEntry(out[epKey] || {}, val, {
        overwrite,
        forceOverwrite,
      });
      continue;
    }
    const prev = out[epKey] || {};
    const prevName = String(prev.name || "").trim();
    const prevOverview = String(prev.overview || "").trim();
    const prevVideoUrl = normalizeVideoUrlInput(prev.videoUrl || "");
    const nextName = String(val.name ?? "").trim();
    const nextOverview = String(val.overview ?? "").trim();
    const hasIncomingVideoUrl = val.videoUrl !== undefined;
    const nextVideoUrl = hasIncomingVideoUrl
      ? normalizeVideoUrlInput(val.videoUrl || "")
      : "";

    const hasIncomingHidden = typeof val.hidden === "boolean";
    const resolvedHidden = hasIncomingHidden
      ? val.hidden
      : typeof prev.hidden === "boolean"
        ? prev.hidden
        : undefined;

    if (forceOverwrite) {
      const entry = {
        name: val.name !== undefined ? nextName : prevName,
        overview: val.overview !== undefined ? nextOverview : prevOverview,
      };
      const resolvedVideoUrl = hasIncomingVideoUrl ? nextVideoUrl : prevVideoUrl;
      if (resolvedVideoUrl) {
        entry.videoUrl = resolvedVideoUrl;
      }
      if (val.manual !== undefined ? val.manual : prev.manual) {
        entry.manual = Boolean(val.manual !== undefined ? val.manual : prev.manual);
      }
      if (typeof resolvedHidden === "boolean") {
        entry.hidden = resolvedHidden;
      }
      out[epKey] = entry;
      continue;
    }

    const mergedName =
      overwrite && isTranslatedCyrillicValue(nextName)
        ? nextName
        : isTranslatedCyrillicValue(prevName) && !isTranslatedCyrillicValue(nextName)
          ? prevName
          : nextName || prevName;
    const mergedOverview =
      overwrite && hasCyrillicText(nextOverview)
        ? nextOverview
        : hasCyrillicText(prevOverview) && !hasCyrillicText(nextOverview)
          ? prevOverview
          : nextOverview || prevOverview;
    const mergedVideoUrl =
      (hasIncomingVideoUrl && nextVideoUrl ? nextVideoUrl : "") || prevVideoUrl;

    const entry = {
      name: mergedName,
      overview: mergedOverview,
    };
    if (mergedVideoUrl) {
      entry.videoUrl = mergedVideoUrl;
    }
    if (val.manual || prev.manual) {
      entry.manual = Boolean(val.manual || prev.manual);
    }
    if (typeof resolvedHidden === "boolean") {
      entry.hidden = resolvedHidden;
    }
    out[epKey] = entry;
  }
  return out;
}

/** Parses Gemini episode translation JSON, tolerating markdown fences, wrapper objects, and string numbers. */
export function parseEpisodeTranslationsPayload(rawText = "") {
  const cleaned = String(rawText || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  if (!cleaned) return [];

  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return [];
      }
    } else {
      return [];
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.episodes)
      ? parsed.episodes
      : Array.isArray(parsed?.items)
        ? parsed.items
        : Array.isArray(parsed?.translations)
          ? parsed.translations
          : [];

  return list
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const eNum = Number(row.e ?? row.episode ?? row.episode_number);
      if (!Number.isFinite(eNum) || eNum <= 0) return null;
      return {
        e: eNum,
        n: String(row.n ?? row.name ?? row.title ?? "").trim(),
        o: String(row.o ?? row.overview ?? row.description ?? "").trim(),
      };
    })
    .filter(Boolean);
}

function _extractGeminiResponseText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((p) => !p?.thought && typeof p?.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();
}

function _isGenericEpisodeTitle(rawName = "") {
  const clean = String(rawName || "").trim();
  return (
    /^episode\s+\d+$/i.test(clean) ||
    /^\d+-р анги$/i.test(clean) ||
    /^анги\s+\d+$/i.test(clean)
  );
}

export const SUPABASE_EPISODE_META_KEY_PREFIX = "__config_ep_meta_";

export function getEpisodeMetaSupabaseKey(tmdbId) {
  const safeId = String(tmdbId ?? "").replace(/[^0-9]/g, "");
  return safeId ? `${SUPABASE_EPISODE_META_KEY_PREFIX}${safeId}` : "";
}

function _isLocalDevOrigin() {
  if (typeof window === "undefined") return false;
  const host = String(window.location?.hostname || "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function getCachedEpisodeTranslations(tmdbId) {
  if (!tmdbId) return {};
  const fromStorage = storage.get(EP_TRANS_PREFIX + tmdbId);
  const fromMem = _episodeTransMemoryCache.get(String(tmdbId));
  return mergeEpisodeTranslationMaps(
    fromStorage && typeof fromStorage === "object" ? fromStorage : {},
    fromMem && typeof fromMem === "object" ? fromMem : {},
  );
}

export async function fetchEpisodeTranslations(tmdbId) {
  if (!tmdbId) return {};
  const local = getCachedEpisodeTranslations(tmdbId);
  const mergeAndCache = (remote) => {
    if (!remote || typeof remote !== "object" || Array.isArray(remote)) return local;
    const merged = mergeEpisodeTranslationMaps(local, remote, { overwrite: true });
    _episodeTransMemoryCache.set(String(tmdbId), merged);
    storage.set(EP_TRANS_PREFIX + tmdbId, merged);
    return merged;
  };

  let subQueryErrored = false;
  try {
    const sb = getSupabase();
    const subKey = getEpisodeMetaSupabaseKey(tmdbId);
    if (sb && subKey) {
      // 1. Primary: read from streambert_subtitles (__config_ep_meta_<tmdbId>)
      // (exists on all deployments and excluded from subtitle manifests via __config_% prefix)
      const { data, error } = await sb
        .from("streambert_subtitles")
        .select("srt_content")
        .eq("sub_key", subKey)
        .maybeSingle();
      if (error) {
        subQueryErrored = true;
      } else if (typeof data?.srt_content === "string" && data.srt_content.trim()) {
        try {
          const parsed = JSON.parse(data.srt_content);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length > 0) {
            return mergeAndCache(parsed);
          }
        } catch {}
      }
    }
  } catch {
    subQueryErrored = true;
  }

  // 2. Server endpoint (local Vite reads public/subtitles/ep_meta_<id>.json; Vercel reads Supabase)
  try {
    const res = await fetch(
      `/api/episodes/translations?tmdbId=${encodeURIComponent(tmdbId)}`,
    );
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.translations && Object.keys(data.translations).length > 0) {
        return mergeAndCache(data.translations);
      }
    }
  } catch {}

  // 3. Static committed JSON fallback
  try {
    const res = await fetch(`/subtitles/ep_meta_${tmdbId}.json?t=${Date.now()}`);
    if (res.ok) {
      const text = await res.text();
      if (text && !/^\s*</.test(text)) {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
          return mergeAndCache(parsed);
        }
      }
    }
  } catch {}

  // 4. Secondary fallback only if streambert_subtitles query errored
  if (subQueryErrored) {
    try {
      const sb = getSupabase();
      if (sb) {
        const { data, error } = await sb
          .from("streambert_episode_meta")
          .select("translations")
          .eq("tmdb_id", Number(tmdbId))
          .maybeSingle();
        if (!error && data?.translations && typeof data.translations === "object") {
          return mergeAndCache(data.translations);
        }
      }
    } catch {}
  }

  return local;
}

export function getCachedRichMediaMeta(
  mediaType = "movie",
  tmdbId,
  epMap = null,
) {
  if (!tmdbId) return null;
  const metaKey = getRichMetaKey(mediaType);
  const map =
    epMap && typeof epMap === "object"
      ? epMap
      : getCachedEpisodeTranslations(tmdbId);
  const entry = map?.[metaKey];
  return entry && typeof entry === "object" ? entry : null;
}

export async function saveRichMediaMeta(
  mediaType = "movie",
  tmdbId,
  patch = {},
  { forceOverwrite = false } = {},
) {
  if (!tmdbId || !patch || typeof patch !== "object") return null;
  const metaKey = getRichMetaKey(mediaType);
  const updated = await saveEpisodeTranslations(
    tmdbId,
    { [metaKey]: { ...patch, updatedAt: Date.now() } },
    { overwrite: true, forceOverwrite },
  );
  return updated?.[metaKey] || null;
}

export async function saveEpisodeTranslations(
  tmdbId,
  newEntries,
  { overwrite = false, forceOverwrite = false } = {},
) {
  if (!tmdbId || !newEntries || typeof newEntries !== "object") return {};
  if (!_episodeTransMemoryCache.has(String(tmdbId))) {
    try {
      await fetchEpisodeTranslations(tmdbId);
    } catch {}
  }
  const current = getCachedEpisodeTranslations(tmdbId);
  const merged = mergeEpisodeTranslationMaps(current, newEntries, {
    overwrite,
    forceOverwrite,
  });
  _episodeTransMemoryCache.set(String(tmdbId), merged);
  storage.set(EP_TRANS_PREFIX + tmdbId, merged);

  // Track newly added episode videos for admin activity reporting
  const newlyAddedEpisodeLogs = [];
  const catalogEntry = getAdminItem("tv", tmdbId);
  const resolvedSeriesTitle =
    String(
      merged?.__meta_tv?.title ||
        current?.__meta_tv?.title ||
        catalogEntry?.customTitle ||
        catalogEntry?.title ||
        catalogEntry?.name ||
        "",
    ).trim();
  for (const [epKey, val] of Object.entries(newEntries)) {
    const epMatch = String(epKey || "").match(/^s(\d+)e(\d+)$/i);
    if (!epMatch || !val || typeof val !== "object") continue;
    const prevUrl = String(current?.[epKey]?.videoUrl || "").trim();
    const nextUrl = String(val.videoUrl || "").trim();
    if (!prevUrl && nextUrl) {
      const season = Number(epMatch[1]);
      const episode = Number(epMatch[2]);
      newlyAddedEpisodeLogs.push({
        actionType: "episode_add",
        targetKey: `tv_${tmdbId}_s${season}e${episode}`,
        tmdbId: Number(tmdbId) || null,
        mediaType: "tv",
        title: resolvedSeriesTitle,
        season,
        episode,
        source: "video",
      });
    }
  }
  if (newlyAddedEpisodeLogs.length > 0) {
    logAdminActivitiesBatch(newlyAddedEpisodeLogs).catch(() => {});
  }

  const subKey = getEpisodeMetaSupabaseKey(tmdbId);
  let sbSynced = false;
  try {
    const sb = getSupabase();
    if (sb && subKey) {
      // 1. Primary: persist directly in Supabase streambert_subtitles (__config_ep_meta_<tmdbId>)
      const { error } = await sb.from("streambert_subtitles").upsert(
        {
          sub_key: subKey,
          file_name: `${subKey}.json`,
          title: `Episode Meta ${tmdbId}`,
          srt_content: JSON.stringify(merged),
          srt_url: "",
          updated_at: Date.now(),
        },
        { onConflict: "sub_key" },
      );
      if (!error) {
        sbSynced = true;
      }
    }
  } catch {}

  // 2. Server endpoint: always on localhost (writes public/subtitles/ep_meta_<id>.json + optional service-role mirror)
  //    and as service-role fallback on live if direct Supabase client upsert failed.
  const shouldPostServer = !sbSynced || _isLocalDevOrigin();
  if (shouldPostServer && typeof fetch === "function") {
    try {
      const headers = await getSupabaseAuthHeaders({
        "Content-Type": "application/json",
      });
      const res = await fetch("/api/episodes/translations", {
        method: "POST",
        headers,
        body: JSON.stringify({
          tmdbId,
          translations: merged,
          syncSupabase: !sbSynced,
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.persisted === "streambert_subtitles" || data?.persisted === "streambert_episode_meta") {
          sbSynced = true;
        }
      }
    } catch {}
  }

  // 3. Secondary legacy fallback only if both primary and API route failed
  if (!sbSynced) {
    try {
      const sb = getSupabase();
      if (sb) {
        await sb.from("streambert_episode_meta").upsert(
          {
            tmdb_id: Number(tmdbId),
            translations: merged,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "tmdb_id" },
        );
      }
    } catch {}
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:ep-meta-changed", {
        detail: { tmdbId, translations: merged },
      }),
    );
  }
  return merged;
}

/** Push all local episode metadata/translations (disk ep_meta_*.json + localStorage) to Supabase. */
export async function pushLocalEpisodeTranslationsToSupabase() {
  const collected = new Map();

  // 1. Collect from local Vite dev server (public/subtitles/ep_meta_*.json) if available
  if (typeof fetch === "function") {
    try {
      const res = await fetch("/api/episodes/translations?list=1");
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.ok && data.items && typeof data.items === "object") {
          for (const [id, map] of Object.entries(data.items)) {
            const safeId = String(id || "").replace(/[^0-9]/g, "");
            if (safeId && map && typeof map === "object" && Object.keys(map).length > 0) {
              collected.set(safeId, map);
            }
          }
        }
      }
    } catch {}
  }

  // 2. Collect from browser localStorage (streambert_epMeta_<tmdbId>)
  if (typeof localStorage !== "undefined") {
    const fullPrefix = `streambert_${EP_TRANS_PREFIX}`;
    try {
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith(fullPrefix)) continue;
        const safeId = k.slice(fullPrefix.length).replace(/[^0-9]/g, "");
        if (!safeId) continue;
        const cached = storage.get(EP_TRANS_PREFIX + safeId);
        if (!cached || typeof cached !== "object" || Object.keys(cached).length === 0) continue;
        const prev = collected.get(safeId);
        collected.set(
          safeId,
          prev ? mergeEpisodeTranslationMaps(prev, cached) : cached,
        );
      }
    } catch {}
  }

  if (collected.size === 0) return { ok: true, count: 0 };

  const sb = getSupabase();
  let pushed = 0;
  for (const [safeId, translations] of collected.entries()) {
    const subKey = getEpisodeMetaSupabaseKey(safeId);
    if (!subKey) continue;
    let ok = false;
    if (sb) {
      try {
        const { error } = await sb.from("streambert_subtitles").upsert(
          {
            sub_key: subKey,
            file_name: `${subKey}.json`,
            title: `Episode Meta ${safeId}`,
            srt_content: JSON.stringify(translations),
            srt_url: "",
            updated_at: Date.now(),
          },
          { onConflict: "sub_key" },
        );
        if (!error) ok = true;
      } catch {}
    }
    if (!ok && typeof fetch === "function") {
      try {
        const headers = await getSupabaseAuthHeaders({
          "Content-Type": "application/json",
        });
        const res = await fetch("/api/episodes/translations", {
          method: "POST",
          headers,
          body: JSON.stringify({ tmdbId: safeId, translations, syncSupabase: true }),
        });
        if (res.ok) ok = true;
      } catch {}
    }
    if (ok) pushed++;
  }

  return { ok: true, count: pushed };
}

/** Toggle a single episode's public visibility on the site (persists locally + Supabase). */
export async function setEpisodeVisibility(tmdbId, season, episode, visible) {
  const key = getEpisodeMetaKey(season, episode);
  if (!tmdbId || !key) return getCachedEpisodeTranslations(tmdbId);
  return saveEpisodeTranslations(
    tmdbId,
    { [key]: { hidden: !visible } },
    { overwrite: true, forceOverwrite: true },
  );
}

/**
 * Bulk-update visibility for multiple episodes in a single atomic save.
 * Accepts `{ season, episode, visible }[]` (or `{ seasonNumber, episode_number, visible }[]`).
 */
export async function setEpisodesVisibilityBatch(tmdbId, entries = []) {
  if (!tmdbId || !Array.isArray(entries) || entries.length === 0) {
    return getCachedEpisodeTranslations(tmdbId);
  }
  const payload = {};
  for (const item of entries) {
    const s = item?.season ?? item?.seasonNumber;
    const e = item?.episode ?? item?.episode_number;
    const key = getEpisodeMetaKey(s, e);
    if (!key) continue;
    payload[key] = { hidden: !item.visible };
  }
  if (Object.keys(payload).length === 0) {
    return getCachedEpisodeTranslations(tmdbId);
  }
  return saveEpisodeTranslations(tmdbId, payload, {
    overwrite: true,
    forceOverwrite: true,
  });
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
  force = false,
  throwOnError = false,
  signal,
  onProgress,
}) {
  if (!tmdbId || !Array.isArray(episodes) || episodes.length === 0) {
    return getCachedEpisodeTranslations(tmdbId);
  }

  const dedupeKey = `${tmdbId}_s${seasonNumber}`;
  if (!force && _inFlightSeasonTranslations.has(dedupeKey)) {
    return _inFlightSeasonTranslations.get(dedupeKey);
  }
  if (force && _inFlightSeasonTranslations.has(dedupeKey)) {
    try {
      await _inFlightSeasonTranslations.get(dedupeKey);
    } catch {}
  }

  const task = (async () => {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    if (!apiKey) {
      await hydrateGeminiConfigFromBackups();
    }

    const existing = await fetchEpisodeTranslations(tmdbId);
    const toTranslate = [];
    const instantUpdates = {};

    for (const ep of episodes) {
      const epNum = Number(ep.episode_number ?? ep.episode);
      if (!Number.isFinite(epNum) || epNum <= 0) continue;
      const epKey = `s${seasonNumber}e${epNum}`;
      const rawName = (ep.name || "").trim();
      const rawOverview = (ep.overview || "").trim();
      const isGenericName = _isGenericEpisodeTitle(rawName);

      const prev = existing[epKey] || {};
      const prevName = String(prev.name || "").trim();
      const prevOverview = String(prev.overview || "").trim();
      const hasValidName =
        isTranslatedCyrillicValue(prevName) &&
        !(rawName && !isGenericName && prevName === `${epNum}-р анги`);
      const hasValidOverview = !rawOverview || hasCyrillicText(prevOverview);

      if (!force && (prev.manual || (hasValidName && hasValidOverview))) {
        continue;
      }

      if (!rawOverview && (isGenericName || !rawName)) {
        if (prevName !== `${epNum}-р анги`) {
          instantUpdates[epKey] = {
            name: `${epNum}-р анги`,
            overview: "",
          };
        }
        continue;
      }

      toTranslate.push({
        e: epNum,
        n: isGenericName ? `${epNum}-р анги` : rawName,
        o: rawOverview,
        _genericName: isGenericName,
      });
    }

    if (Object.keys(instantUpdates).length > 0 && toTranslate.length === 0) {
      return saveEpisodeTranslations(tmdbId, instantUpdates, { overwrite: true });
    }
    if (toTranslate.length === 0) {
      return existing;
    }

    const cfg = getGeminiSubtitleConfig();
    const finalKey = (apiKey || cfg.apiKey || "").trim();
    const finalModel = resolveTaskGeminiModel("metadata", model, cfg);
    const serverHasKey = !finalKey ? await checkServerGeminiStatus(true) : true;

    if (!finalKey && !serverHasKey) {
      if (throwOnError) {
        throw new Error("Gemini API Key оруулаагүй байна.");
      }
      return existing;
    }

    const systemInstruction = [
      "Чи бол Монголын кино, олон ангит цувралын сайтын мэргэжлийн орчуулагч.",
      `Цувралын нэр: "${seriesTitle || "Тодорхойгүй"}" (Бүлэг ${seasonNumber})`,
      "Даалгавар: Өгөгдсөн анги бүрийн нэр (`n`) болон товч тайлбарыг (`o`) Монгол хэл рүү (Кирилл үсгээр) байгалийн, уншууртай, сонирхолтой орчуул.",
      "Дүрэм:",
      "1. Анги бүрийн нэр (`n`) болон тайлбарыг (`o`) ЗААВАЛ Монгол Кирилл үсгээр бич — Англи/Латин хэвээр хэзээ ч үлдээж БОЛОХГҮЙ.",
      "2. Хэрэв ангийн нэр нь 'Episode 1' эсвэл '1-р анги' гэх мэт ерөнхий нэртэй бол '1-р анги', '2-р анги' хэвээр үлдээ. Бодит нэртэй бол оновчтой Монгол нэрээр орчуул.",
      "3. Тайлбарыг (`o`) махчилж биш, монгол үзэгчид сонирхолтой уншихаар зөв найруулгаар орчуул. Хоосон бол хоосон үлдээ.",
      "4. Хүний нэрийг тууштай кирилл галигаар бич.",
      "5. Оролтын `e` (ангийн дугаар) бүрийг яг ижил буцаа. Зөвхөн JSON массив буцаа.",
    ].join("\n");

    let translatedCount = 0;
    let lastErrorMsg = "";
    let fatalErrorMsg = "";

    if (Object.keys(instantUpdates).length > 0) {
      await saveEpisodeTranslations(tmdbId, instantUpdates, { overwrite: true });
    }

    onProgress?.({
      seasonNumber,
      totalToTranslate: toTranslate.length,
      translatedCount: 0,
      model: finalModel,
      statusText: `Бүлэг ${seasonNumber}: ${toTranslate.length} ангийн нэр, тайлбар орчуулж эхэллээ…`,
    });

    const requestAndParseChunk = async (chunk) => {
      if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
      if (fatalErrorMsg || chunk.length === 0) return {};

      const payloadItems = chunk.map(({ e, n, o }) => ({ e, n, o }));
      const sourceByEp = new Map(chunk.map((item) => [item.e, item]));

      let res;
      try {
        res = await callGeminiGenerateContent({
          model: finalModel,
          apiKey: finalKey,
          thinkingLevel: "low",
          signal,
          body: {
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [
              { role: "user", parts: [{ text: JSON.stringify(payloadItems) }] },
            ],
            generationConfig: {
              temperature: 0.2,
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
      } catch (netErr) {
        if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
        lastErrorMsg = netErr?.message || "Gemini API холболтын алдаа";
        if (chunk.length > 1) {
          const mid = Math.ceil(chunk.length / 2);
          const left = await requestAndParseChunk(chunk.slice(0, mid));
          const right = await requestAndParseChunk(chunk.slice(mid));
          return { ...left, ...right };
        }
        return {};
      }

      if (!res.ok) {
        const errJson = await res.clone().json().catch(() => ({}));
        const msg =
          res.status === 402
            ? "Gemini API түлхүүрийн квот/кредит дууссан байна (402)."
            : errJson?.error?.message || `Gemini API алдаа (${res.status})`;
        lastErrorMsg = msg;

        if (res.status === 401 || res.status === 402 || res.status === 403) {
          fatalErrorMsg = msg;
          return {};
        }

        if (chunk.length > 1) {
          if (res.status === 429 || res.status === 503) {
            await _sleepWithSignal(700, signal);
          }
          const mid = Math.ceil(chunk.length / 2);
          const left = await requestAndParseChunk(chunk.slice(0, mid));
          const right = await requestAndParseChunk(chunk.slice(mid));
          return { ...left, ...right };
        }
        return {};
      }

      const data = await res.json().catch(() => null);
      const rawText = _extractGeminiResponseText(data);
      const parsedRows = parseEpisodeTranslationsPayload(rawText);

      const acceptedEntries = {};
      const acceptedEps = new Set();

      for (const row of parsedRows) {
        const src = sourceByEp.get(row.e);
        if (!src) continue;

        const nameOk =
          !src.n || src._genericName || isTranslatedCyrillicValue(row.n);
        const overviewOk = !src.o || hasCyrillicText(row.o);

        if (!nameOk && !overviewOk) continue;

        const epKey = `s${seasonNumber}e${row.e}`;
        const prev = existing[epKey] || {};
        const finalName = nameOk
          ? src._genericName
            ? isTranslatedCyrillicValue(row.n)
              ? row.n
              : `${row.e}-р анги`
            : row.n || `${row.e}-р анги`
          : isTranslatedCyrillicValue(prev.name)
            ? prev.name
            : "";
        const finalOverview = overviewOk
          ? row.o
          : hasCyrillicText(prev.overview)
            ? prev.overview
            : "";

        if (finalName || finalOverview) {
          acceptedEntries[epKey] = {
            name: finalName,
            overview: finalOverview,
          };
          if (nameOk && overviewOk) {
            acceptedEps.add(row.e);
          }
        }
      }

      if (Object.keys(acceptedEntries).length > 0) {
        translatedCount += Object.keys(acceptedEntries).length;
        await saveEpisodeTranslations(tmdbId, acceptedEntries, {
          overwrite: true,
        });
        onProgress?.({
          seasonNumber,
          totalToTranslate: toTranslate.length,
          translatedCount: Math.min(translatedCount, toTranslate.length),
          model: finalModel,
          statusText: `Бүлэг ${seasonNumber}: ${Math.min(translatedCount, toTranslate.length)}/${toTranslate.length} ангийн тайлбар орчуулагдлаа`,
        });
      }

      const missingChunk = chunk.filter((c) => !acceptedEps.has(c.e));
      if (missingChunk.length > 0 && chunk.length > 1) {
        if (parsedRows.length === 0) {
          lastErrorMsg = "Ангийн орчуулгын JSON хариу дутуу эсвэл буруу ирлээ";
        }
        const splitTarget =
          missingChunk.length === chunk.length
            ? [
                missingChunk.slice(0, Math.ceil(missingChunk.length / 2)),
                missingChunk.slice(Math.ceil(missingChunk.length / 2)),
              ]
            : [missingChunk];

        for (const subChunk of splitTarget) {
          if (subChunk.length > 0 && !fatalErrorMsg) {
            await requestAndParseChunk(subChunk);
          }
        }
      } else if (missingChunk.length > 0 && chunk.length === 1 && !lastErrorMsg) {
        lastErrorMsg = "Ангийн нэр/тайлбар Кирилл рүү бүрэн орчуулагдсангүй";
      }

      return acceptedEntries;
    };

    for (let i = 0; i < toTranslate.length; i += EP_TRANSLATION_CHUNK_SIZE) {
      if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
      if (fatalErrorMsg) break;
      const chunk = toTranslate.slice(i, i + EP_TRANSLATION_CHUNK_SIZE);
      await requestAndParseChunk(chunk);
    }

    const latest = getCachedEpisodeTranslations(tmdbId);
    const errToReport = fatalErrorMsg || lastErrorMsg;
    if (translatedCount === 0 && errToReport) {
      if (throwOnError) {
        throw new Error(errToReport);
      }
      if (typeof latest === "object" && latest) {
        Object.defineProperty(latest, "__partialError", {
          value: errToReport,
          enumerable: false,
          configurable: true,
        });
      }
      return latest;
    }

    if (errToReport && typeof latest === "object" && latest) {
      Object.defineProperty(latest, "__partialError", {
        value: errToReport,
        enumerable: false,
        configurable: true,
      });
    }
    return latest;
  })().finally(() => {
    _inFlightSeasonTranslations.delete(dedupeKey);
  });

  _inFlightSeasonTranslations.set(dedupeKey, task);
  return task;
}

function _isGenericSeasonName(name = "") {
  const clean = String(name || "").trim();
  return (
    !clean ||
    /^season\s*\d+$/i.test(clean) ||
    /^series\s*\d+$/i.test(clean) ||
    /^\d+-р бүлэг$/i.test(clean) ||
    /^specials$/i.test(clean) ||
    /^тусгай ангиуд$/i.test(clean)
  );
}

function _mapGenericSeasonNameToMongolian(seasonNumber, rawName = "") {
  const num = Number(seasonNumber);
  if (num === 0 || /^specials$/i.test(String(rawName || "").trim())) {
    return "Тусгай ангиуд";
  }
  if (_isGenericSeasonName(rawName) && Number.isFinite(num) && num > 0) {
    return `${num}-р бүлэг`;
  }
  return "";
}

/**
 * Translate top cast (actor names + characters) and key crew (directors, writers, creators)
 * into Mongolian Cyrillic and persist inside rich media metadata (`__meta_movie` / `__meta_tv`).
 */
export async function translateCastAndCrewWithGemini({
  tmdbId,
  mediaType = "movie",
  cast = [],
  crew = [],
  creators = [],
  tmdbApiKey = "",
  apiKey = "",
  model = "",
  force = false,
  signal,
  onStatus,
} = {}) {
  if (!tmdbId) return null;
  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
  if (!apiKey) {
    await hydrateGeminiConfigFromBackups();
  }

  const kind = mediaType === "tv" ? "tv" : "movie";
  const cfg = getGeminiSubtitleConfig();
  const finalKey = (apiKey || cfg.apiKey || "").trim();
  const finalModel = resolveTaskGeminiModel("metadata", model, cfg);
  const serverHasKey = !finalKey ? await checkServerGeminiStatus() : true;

  let rawCast = Array.isArray(cast) ? cast : [];
  let rawCrew = Array.isArray(crew) ? crew : [];
  let rawCreators = Array.isArray(creators) ? creators : [];

  if (rawCast.length === 0 && rawCrew.length === 0 && tmdbApiKey) {
    try {
      const creditsPath =
        kind === "tv"
          ? `/tv/${tmdbId}/aggregate_credits`
          : `/movie/${tmdbId}/credits`;
      const creditsData = await tmdbFetch(creditsPath, tmdbApiKey);
      if (creditsData) {
        rawCast = Array.isArray(creditsData.cast) ? creditsData.cast : [];
        rawCrew = Array.isArray(creditsData.crew) ? creditsData.crew : [];
      }
    } catch {}
  }

  if (rawCast.length === 0 && rawCrew.length === 0 && rawCreators.length === 0) {
    return null;
  }

  const existingMap = await fetchEpisodeTranslations(tmdbId);
  const existingRich = getCachedRichMediaMeta(kind, tmdbId, existingMap) || {};
  const existingCastMap = existingRich.cast || {};
  const existingCrewMap = existingRich.crew || {};

  // Match the same person IDs rendered in CastModal
  const topCast = rawCast.slice(0, 20).map((p) => {
    const charStr = Array.isArray(p.roles)
      ? p.roles
          .map((r) => r?.character)
          .filter(Boolean)
          .slice(0, 2)
          .join(", ")
      : String(p.character || "").trim();
    return {
      id: String(p.id),
      name: String(p.name || "").trim(),
      character: charStr,
    };
  });

  const relevantJobs = new Set([
    "Director",
    "Screenplay",
    "Writer",
    "Story",
    "Novel",
    "Creator",
  ]);
  const crewById = new Map();
  for (const c of rawCreators) {
    if (!c?.id || !c?.name) continue;
    crewById.set(String(c.id), {
      id: String(c.id),
      name: String(c.name).trim(),
      job: "Creator",
    });
  }
  for (const p of rawCrew) {
    if (!p?.id || !p?.name) continue;
    const pid = String(p.id);
    const jobList = Array.isArray(p.jobs)
      ? p.jobs.map((j) => j?.job).filter(Boolean)
      : p.job
        ? [p.job]
        : [];
    const matchedJob = jobList.find((j) => relevantJobs.has(j));
    if (!matchedJob) continue;
    if (!crewById.has(pid)) {
      crewById.set(pid, {
        id: pid,
        name: String(p.name).trim(),
        job: matchedJob,
      });
    }
  }
  const topCrew = [...crewById.values()].slice(0, 14);

  const immediateCrewPatch = {};
  for (const c of topCrew) {
    const prevC = existingCrewMap[c.id] || {};
    const mnJob = translateCrewJobToMongolian(c.job);
    if (mnJob && prevC.job !== mnJob) {
      immediateCrewPatch[c.id] = {
        name: prevC.name || c.name,
        job: mnJob,
      };
    }
  }

  const castToTranslate = topCast.filter((p) => {
    if (!p.id || !p.name) return false;
    if (force) return true;
    const prev = existingCastMap[p.id];
    const okName = isTranslatedCyrillicValue(prev?.name);
    const okChar = !p.character || isTranslatedCyrillicValue(prev?.character);
    return !(okName && okChar);
  });

  const crewToTranslate = topCrew.filter((p) => {
    if (!p.id || !p.name) return false;
    if (force) return true;
    const prev = existingCrewMap[p.id];
    return !isTranslatedCyrillicValue(prev?.name);
  });

  if (castToTranslate.length === 0 && crewToTranslate.length === 0) {
    if (Object.keys(immediateCrewPatch).length > 0) {
      await saveRichMediaMeta(kind, tmdbId, { crew: immediateCrewPatch });
    }
    return existingRich;
  }

  if (!finalKey && !serverHasKey) {
    if (Object.keys(immediateCrewPatch).length > 0) {
      await saveRichMediaMeta(kind, tmdbId, { crew: immediateCrewPatch });
    }
    return existingRich;
  }

  onStatus?.("Жүжигчид болон найруулагчдын нэрийг Монгол руу орчуулж байна…");

  const systemInstruction = [
    "Чи бол Монголын кино сайтын редактор, нэр галиглагч.",
    "Даалгавар: Өгөгдсөн жүжигчдийн нэр (`name`), дүрийн нэр (`character`), болон найруулагч/зохиолчдын нэрийг (`crew`) Монгол Кирилл үсгээр галиглаж эсвэл утгаар нь орчуул.",
    "Дүрэм:",
    "1. Бүх хүний нэр, дүрийн нэрийг ЗААВАЛ Монгол Кирилл үсгээр бичнэ (жишээ нь: 'Leonardo DiCaprio' -> 'Леонардо Ди Каприо', 'Walter White' -> 'Уолтер Уайт', 'Self' -> 'Өөрийн дүр').",
    "2. Хэрэв дүрийн нэр хоосон бол `\"\"` буцаа.",
    "3. `id` талбаруудыг яг хэвээр нь хадгал. Зөвхөн JSON объект буцаа.",
  ].join("\n");

  const res = await callGeminiGenerateContent({
    model: finalModel,
    apiKey: finalKey,
    signal,
    body: {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [
        {
          role: "user",
          parts: [
            {
              text: JSON.stringify({
                cast: castToTranslate,
                crew: crewToTranslate.map(({ id, name, job }) => ({
                  id,
                  name,
                  job,
                })),
              }),
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            cast: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  id: { type: "STRING" },
                  name: { type: "STRING" },
                  character: { type: "STRING" },
                },
                required: ["id", "name"],
              },
            },
            crew: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  id: { type: "STRING" },
                  name: { type: "STRING" },
                },
                required: ["id", "name"],
              },
            },
          },
          required: ["cast", "crew"],
        },
      },
    },
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Cast/Crew AI алдаа (${res.status}): ${errText.slice(0, 120)}`);
  }

  const data = await res.json();
  const parsed = parseGeminiJsonObject(_extractGeminiResponseText(data));
  const castPatch = {};
  const crewPatch = { ...immediateCrewPatch };

  if (Array.isArray(parsed?.cast)) {
    for (const row of parsed.cast) {
      const id = String(row?.id || "").trim();
      if (!id) continue;
      const orig = topCast.find((c) => c.id === id);
      const nextName = String(row?.name || "").trim();
      const nextChar = String(row?.character || "").trim();
      castPatch[id] = {
        name: hasCyrillicText(nextName) ? nextName : orig?.name || "",
        character: hasCyrillicText(nextChar)
          ? nextChar
          : orig?.character || "",
      };
    }
  }

  if (Array.isArray(parsed?.crew)) {
    for (const row of parsed.crew) {
      const id = String(row?.id || "").trim();
      if (!id) continue;
      const orig = topCrew.find((c) => c.id === id);
      const nextName = String(row?.name || "").trim();
      crewPatch[id] = {
        name: hasCyrillicText(nextName) ? nextName : orig?.name || "",
        job: translateCrewJobToMongolian(orig?.job || ""),
      };
    }
  }

  await saveRichMediaMeta(kind, tmdbId, {
    cast: castPatch,
    crew: crewPatch,
  });
  return getCachedRichMediaMeta(kind, tmdbId);
}

/**
 * Resolve all TV seasons (EpisodeGroup > AniList virtual seasons > TMDB seasons)
 * identically to TVPage.jsx, translate season titles and every episode's name + overview.
 */
export async function resolveAllTvSeasonEntries({
  tmdbId,
  tmdbApiKey = "",
  tvDetails = null,
  tvMeta = null,
  includeSpecials = true,
  signal,
} = {}) {
  if (!tmdbId) return { details: tvDetails, seasonEntries: [], seasonNames: {} };

  let details = tvDetails;
  if (!details && tmdbApiKey) {
    try {
      details = await tmdbFetch(`/tv/${tmdbId}`, tmdbApiKey);
    } catch {}
  }

  const seasonEntries = [];
  const seasonNames = {};

  // 1. Episode Group mode (e.g. Netflix/custom season split overrides)
  const groupId = EPISODE_GROUP_IDS[Number(tmdbId)];
  if (groupId && tmdbApiKey) {
    try {
      const groupData = await fetchEpisodeGroup(groupId, tmdbApiKey);
      if (Array.isArray(groupData?.groups) && groupData.groups.length > 0) {
        const sortedGroups = [...groupData.groups].sort(
          (a, b) => (a.order || 0) - (b.order || 0),
        );
        sortedGroups.forEach((g, idx) => {
          const sNum = idx + 1;
          seasonNames[String(sNum)] = g.name || `Season ${sNum}`;
          const eps = [...(g.episodes || [])]
            .sort((a, b) => (a.order || 0) - (b.order || 0))
            .map((ep, epIdx) => ({
              ...ep,
              episode_number: epIdx + 1,
            }));
          if (eps.length > 0) {
            seasonEntries.push({ seasonNumber: sNum, episodes: eps });
          }
        });
        return { details, seasonEntries, seasonNames };
      }
    } catch {}
  }

  // 2. AniList virtual seasons for single-season TMDB anime (matches TVPage)
  const rawTmdbSeasons = Array.isArray(details?.seasons) ? details.seasons : [];
  const regularTmdbSeasons = rawTmdbSeasons.filter((s) => s.season_number > 0);
  if (details && isAnimeContent(details) && tmdbApiKey) {
    try {
      const ani = await fetchAnilistData(
        details.name || details.original_name || details.title || "",
        "ANIME",
        tmdbId,
      );
      const aniSeasons = ani ? buildAnilistSeasons(ani) : null;
      if (
        Array.isArray(aniSeasons) &&
        aniSeasons.length > 0 &&
        regularTmdbSeasons.length <= 1
      ) {
        const s1Data = await tmdbFetch(`/tv/${tmdbId}/season/1`, tmdbApiKey);
        const rawEps = Array.isArray(s1Data?.episodes) ? s1Data.episodes : [];
        if (rawEps.length > 0) {
          let offset = 0;
          for (const s of aniSeasons) {
            const count = Number(s.episodes) || 0;
            const sliced = (count > 0
              ? rawEps.slice(offset, offset + count)
              : rawEps.slice(offset)
            ).map((ep, epIdx) => ({
              ...ep,
              episode_number: epIdx + 1,
            }));
            offset += count;
            seasonNames[String(s.seasonNum)] = s.title || `Season ${s.seasonNum}`;
            if (sliced.length > 0) {
              seasonEntries.push({
                seasonNumber: s.seasonNum,
                episodes: sliced,
              });
            }
          }
          if (seasonEntries.length > 0) {
            return { details, seasonEntries, seasonNames };
          }
        }
      }
    } catch {}
  }

  // 3. Standard TMDB seasons (prefer pre-loaded tvMeta if already fetched, else fetch every season)
  const targetSeasons = [...regularTmdbSeasons];
  if (includeSpecials && !isAnimeContent(details || {})) {
    const specials = rawTmdbSeasons.filter(
      (s) => s.season_number === 0 && (s.episode_count || 0) > 0 && (s.episode_count || 0) <= 30,
    );
    targetSeasons.push(...specials);
  }

  const preloadedMap = new Map();
  if (Array.isArray(tvMeta?.seasons)) {
    for (const s of tvMeta.seasons) {
      if (Array.isArray(s?.episodes) && s.episodes.length > 0) {
        preloadedMap.set(Number(s.seasonNumber), s);
      }
    }
  }

  const candidateNums =
    targetSeasons.length > 0
      ? targetSeasons.map((s) => Number(s.season_number))
      : [...preloadedMap.keys()];

  for (const sMeta of targetSeasons) {
    seasonNames[String(sMeta.season_number)] =
      sMeta.name || `Season ${sMeta.season_number}`;
  }

  for (const sNum of candidateNums) {
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    const pre = preloadedMap.get(sNum);
    if (pre) {
      seasonEntries.push({
        seasonNumber: sNum,
        episodes: pre.episodes.map((ep) => ({
          episode_number: ep.episode ?? ep.episode_number,
          name: ep.name || "",
          overview: ep.overview || "",
        })),
      });
      continue;
    }
    if (!tmdbApiKey) continue;
    try {
      const sData = await tmdbFetch(`/tv/${tmdbId}/season/${sNum}`, tmdbApiKey);
      if (Array.isArray(sData?.episodes) && sData.episodes.length > 0) {
        if (sData.name && !seasonNames[String(sNum)]) {
          seasonNames[String(sNum)] = sData.name;
        }
        seasonEntries.push({
          seasonNumber: sNum,
          episodes: sData.episodes,
        });
      }
    } catch {}
  }

  return { details, seasonEntries, seasonNames };
}

export async function translateAllTvSeasonsWithGemini({
  tmdbId,
  seriesTitle = "",
  tmdbApiKey = "",
  tvDetails = null,
  tvMeta = null,
  apiKey = "",
  model = "",
  force = false,
  signal,
  onProgress,
  onLog,
} = {}) {
  if (!tmdbId) return getCachedEpisodeTranslations(tmdbId);
  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
  if (!apiKey) {
    await hydrateGeminiConfigFromBackups();
  }

  const cfg = getGeminiSubtitleConfig();
  const finalKey = (apiKey || cfg.apiKey || "").trim();
  const finalModel = resolveTaskGeminiModel("metadata", model, cfg);
  const serverHasKey = !finalKey ? await checkServerGeminiStatus() : true;

  const { seasonEntries, seasonNames } = await resolveAllTvSeasonEntries({
    tmdbId,
    tmdbApiKey,
    tvDetails,
    tvMeta,
    signal,
  });

  // Translate season display names (generic via map, custom via Gemini)
  const existingMap = await fetchEpisodeTranslations(tmdbId);
  const existingSeasonNames = getCachedRichMediaMeta("tv", tmdbId, existingMap)?.seasons || {};
  const seasonPatch = {};
  const customSeasonsToTranslate = [];
  for (const [sKey, rawName] of Object.entries(seasonNames)) {
    const genericMn = _mapGenericSeasonNameToMongolian(sKey, rawName);
    if (genericMn) {
      if (force || !hasCyrillicText(existingSeasonNames[sKey])) {
        seasonPatch[sKey] = genericMn;
      }
    } else if (rawName && (force || !hasCyrillicText(existingSeasonNames[sKey]))) {
      customSeasonsToTranslate.push({ s: sKey, n: rawName });
    }
  }

  if (customSeasonsToTranslate.length > 0 && (finalKey || serverHasKey)) {
    try {
      const res = await callGeminiGenerateContent({
        model: finalModel,
        apiKey: finalKey,
        signal,
        body: {
          systemInstruction: {
            parts: [
              {
                text: "Кино/анимэ цувралын бүлгүүдийн (seasons) нэрийг Монгол Кирилл үсгээр товч, оновчтой орчуул. Зөвхөн JSON буцаа.",
              },
            ],
          },
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: JSON.stringify({
                    seriesTitle,
                    seasons: customSeasonsToTranslate,
                  }),
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 1024,
            responseMimeType: "application/json",
            responseSchema: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  s: { type: "STRING" },
                  n: { type: "STRING" },
                },
                required: ["s", "n"],
              },
            },
          },
        },
      });
      if (res.ok) {
        const parsed = parseGeminiJsonObject(_extractGeminiResponseText(await res.json()));
        if (Array.isArray(parsed)) {
          for (const row of parsed) {
            if (row?.s && hasCyrillicText(row?.n)) {
              seasonPatch[String(row.s)] = String(row.n).trim();
            }
          }
        }
      }
    } catch {}
  }
  if (Object.keys(seasonPatch).length > 0) {
    await saveRichMediaMeta("tv", tmdbId, { seasons: seasonPatch });
  }

  let latestMap = existingMap;
  for (let i = 0; i < seasonEntries.length; i++) {
    const se = seasonEntries[i];
    if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");
    onLog?.({
      level: "info",
      label: `Бүлэг ${se.seasonNumber}`,
      text: `${se.episodes.length} ангийн нэр & тайлбарыг орчуулж байна…`,
    });
    latestMap = await translateSeasonEpisodesWithGemini({
      tmdbId,
      seriesTitle,
      seasonNumber: se.seasonNumber,
      episodes: se.episodes,
      apiKey: finalKey,
      model: finalModel,
      force,
      signal,
      onProgress: (epProg) => {
        onProgress?.({
          seasonIndex: i,
          seasonCount: seasonEntries.length,
          seasonNumber: se.seasonNumber,
          ...epProg,
        });
      },
    });
    onLog?.({
      level: "success",
      label: `Бүлэг ${se.seasonNumber}`,
      text: `${se.episodes.length} ангийн мэдээлэл Монгол боллоо`,
    });
  }

  return {
    translations: latestMap,
    seasonEntries,
  };
}

/**
 * End-to-end Mongolian localization orchestrator for an admin-added or saved title:
 * hydrates keys -> TMDB details -> title/overview/tagline/collection/genres/status
 * -> cast/crew -> ALL TV seasons & episodes -> optional AI poster localization.
 */
export async function translateAllForAdminMedia({
  item,
  tmdbId,
  mediaType,
  tmdbApiKey = "",
  force = false,
  localizePoster = false,
  tvMeta = null,
  signal,
  onProgress,
  onLog,
  onMetadataTranslated,
} = {}) {
  const mt = (item?.media_type || mediaType) === "tv" ? "tv" : "movie";
  const id = Number(item?.id ?? tmdbId);
  if (!id) throw new Error("TMDB ID олдсонгүй");
  if (signal?.aborted) throw new Error("Орчуулгыг зогсоолоо");

  if (getGeminiSubtitleConfig().apiKeys.length === 0) {
    await hydrateGeminiConfigFromBackups({ force: true });
  }
  const cfg = getGeminiSubtitleConfig();
  const hasKey = Boolean(cfg.apiKey) || (await checkServerGeminiStatus(true));
  if (!hasKey) {
    throw new Error("Gemini API Key тохируулаагүй байна.");
  }

  const report = (patch) => {
    try {
      onProgress?.(patch);
    } catch {}
  };

  report({
    phase: "meta",
    phaseStep: 0,
    phaseLabel: "Нэр & тайлбар",
    overallPct: 10,
    stage: "1/3 Киноны нэр, тайлбар, жанр, цуглуулга орчуулж байна…",
    detail: `Модел: ${resolveTaskGeminiModel("metadata", cfg.model, cfg)}`,
  });

  let details = null;
  if (tmdbApiKey) {
    try {
      details = await tmdbFetch(`/${mt}/${id}?append_to_response=credits`, tmdbApiKey);
    } catch {
      try {
        details = await tmdbFetch(`/${mt}/${id}`, tmdbApiKey);
      } catch {}
    }
  }

  const rawTitle =
    details?.title ||
    details?.name ||
    item?.title ||
    item?.name ||
    item?.originalTitle ||
    "";
  const rawNative =
    details?.original_title ||
    details?.original_name ||
    item?.original_title ||
    item?.original_name ||
    item?.originalTitle ||
    "";
  const rawOverview = details?.overview || item?.overview || "";
  const rawTagline = details?.tagline || item?.tagline || "";
  const rawCollection =
    mt === "movie"
      ? details?.belongs_to_collection?.name || item?.belongs_to_collection?.name || ""
      : "";
  const rawGenres =
    details?.genres || item?.genres || [];

  const existingEpMap = await fetchEpisodeTranslations(id);
  const existingRich = getCachedRichMediaMeta(mt, id, existingEpMap) || {};
  const existingAdmin = getAdminItem(mt, id);

  const hasValidMainTitle = isTranslatedCyrillicValue(
    existingAdmin?.customTitle || existingRich?.title,
  );
  const hasValidMainOverview =
    !rawOverview ||
    hasCyrillicText(existingAdmin?.customOverview || existingRich?.overview);
  const hasValidTagline = !rawTagline || hasCyrillicText(existingRich?.tagline);
  const hasValidCollection =
    !rawCollection || isTranslatedCyrillicValue(existingRich?.collectionName);
  const normalizedGenreList = Array.isArray(rawGenres)
    ? rawGenres.map((g) => (typeof g === "string" ? g : g?.name || "")).filter(Boolean)
    : [];
  const hasMissingUnknownGenre = normalizedGenreList.some(
    (g) =>
      !hasCyrillicText(g) &&
      !MONGOLIAN_GENRE_MAP[g.toLowerCase()] &&
      !existingRich?.genres?.[g.toLowerCase()],
  );

  let metaRes = {
    title: existingAdmin?.customTitle || existingRich?.title || rawTitle,
    overview: existingAdmin?.customOverview || existingRich?.overview || rawOverview,
    tagline: existingRich?.tagline || "",
    collectionName: existingRich?.collectionName || "",
    status:
      existingRich?.status ||
      (details?.status ? translateTvStatusToMongolian(details.status) : ""),
  };

  if (
    force ||
    !hasValidMainTitle ||
    !hasValidMainOverview ||
    !hasValidTagline ||
    !hasValidCollection ||
    hasMissingUnknownGenre
  ) {
    metaRes = await translateMediaMetadataWithGemini({
      tmdbId: id,
      mediaType: mt,
      title: rawTitle,
      nativeTitle: rawNative,
      overview: rawOverview,
      tagline: rawTagline,
      collectionName: rawCollection,
      genres: normalizedGenreList,
      tmdbApiKey,
      apiKey: cfg.apiKey,
      model: cfg.model,
      force,
      signal,
      onStatus: (msg) => {
        report({
          phase: "meta",
          phaseStep: 0,
          phaseLabel: "Нэр & тайлбар",
          overallPct: 18,
          stage: "1/3 Үндсэн мэдээлэл орчуулж байна…",
          detail: msg,
        });
      },
    });
    if (metaRes?.title) {
      onLog?.({
        level: "success",
        label: "Мета",
        text: `Нэр & тайлбар: «${metaRes.title}»`,
      });
    }
  } else if (details?.status && !existingRich?.status) {
    await saveRichMediaMeta(mt, id, {
      status: translateTvStatusToMongolian(details.status),
    });
  }

  try {
    onMetadataTranslated?.(metaRes, { autoSave: true });
  } catch {}

  const resolvedTitle = metaRes?.title || rawTitle;

  report({
    phase: "fetch",
    phaseStep: 1,
    phaseLabel: "Жүжигчид",
    overallPct: 38,
    stage: "2/3 Жүжигчин, найруулагч, зохиолчдыг орчуулж байна…",
    detail: resolvedTitle,
  });

  try {
    await translateCastAndCrewWithGemini({
      tmdbId: id,
      mediaType: mt,
      cast: details?.credits?.cast || [],
      crew: details?.credits?.crew || [],
      creators: details?.created_by || [],
      tmdbApiKey,
      apiKey: cfg.apiKey,
      model: cfg.model,
      force,
      signal,
    });
    onLog?.({
      level: "success",
      label: "Баг",
      text: "Жүжигчид болон уран бүтээлчид Монгол боллоо",
    });
  } catch (castErr) {
    if (signal?.aborted) throw castErr;
    onLog?.({
      level: "warn",
      label: "Баг",
      text: `Жүжигчид алгасагдлаа: ${castErr?.message || "алдаа"}`,
    });
  }

  let seasonEntries = [];
  if (mt === "tv") {
    report({
      phase: "translate",
      phaseStep: 2,
      phaseLabel: "Анги & бүлэг",
      overallPct: 55,
      stage: "3/3 Бүх бүлэг, ангиудын нэр & тайлбарыг орчуулж байна…",
      detail: resolvedTitle,
    });

    const tvRes = await translateAllTvSeasonsWithGemini({
      tmdbId: id,
      seriesTitle: resolvedTitle,
      tmdbApiKey,
      tvDetails: details,
      tvMeta,
      apiKey: cfg.apiKey,
      model: cfg.model,
      force,
      signal,
      onLog,
      onProgress: (epProg) => {
        const sCount = Math.max(1, epProg.seasonCount || 1);
        const frac =
          ((epProg.seasonIndex || 0) +
            (epProg.translatedCount || 0) /
              Math.max(1, epProg.totalToTranslate || 1)) /
          sCount;
        report({
          phase: "translate",
          phaseStep: 2,
          phaseLabel: "Анги & бүлэг",
          overallPct: Math.min(92, Math.round(55 + frac * 35)),
          stage: `3/3 Бүлэг ${epProg.seasonNumber}: ${epProg.statusText || "Анги орчуулж байна…"}`,
          detail: `${resolvedTitle} • Модел: ${epProg.model || cfg.model}`,
        });
      },
    });
    seasonEntries = tvRes?.seasonEntries || [];
  }

  if (localizePoster) {
    const latestAdmin = getAdminItem(mt, id);
    const sourcePoster =
      latestAdmin?.originalPosterPath ||
      latestAdmin?.poster_path ||
      details?.poster_path ||
      item?.poster_path;
    const alreadyLocalized = String(latestAdmin?.poster_path || "").startsWith("data:");
    if (sourcePoster && (!alreadyLocalized || force)) {
      report({
        phase: "upload",
        phaseStep: 3,
        phaseLabel: "Постер AI",
        overallPct: 95,
        stage: "🎨 AI Монгол постер зурж байна…",
        detail: resolvedTitle,
      });
      try {
        const { localizePosterWithGemini } = await import("./aiPosterLocalizer");
        const posterRes = await localizePosterWithGemini({
          posterPath: sourcePoster,
          originalTitle: rawTitle || rawNative,
          mongolianTitle: resolvedTitle,
          overview: metaRes?.overview || rawOverview,
          mediaType: mt,
          tmdbId: id,
          tmdbApiKey,
          onStatus: (msg) =>
            report({
              phase: "upload",
              phaseStep: 3,
              phaseLabel: "Постер AI",
              overallPct: 96,
              stage: "🎨 AI Монгол постер зурж байна…",
              detail: msg,
            }),
        });
        const curAdmin = getAdminItem(mt, id);
        if (posterRes?.dataUrl && curAdmin) {
          addOrUpdateAdminItem(curAdmin, {
            categories: curAdmin.categories || ["featured"],
            isHero: Boolean(curAdmin.isHero),
            customTitle: curAdmin.customTitle || resolvedTitle,
            customOverview:
              curAdmin.customOverview || metaRes?.overview || rawOverview,
            customVideoUrl: curAdmin.customVideoUrl || "",
            posterPath: posterRes.dataUrl,
            backdropPath: curAdmin.backdrop_path,
          });
          onLog?.({
            level: "success",
            label: "Постер",
            text: "Монгол постер амжилттай шинэчлэгдлээ",
          });
        }
      } catch (posterErr) {
        onLog?.({
          level: "warn",
          label: "Постер",
          text: `Постер алгасагдлаа: ${posterErr?.message || "алдаа"}`,
        });
      }
    }
  }

  return {
    ...metaRes,
    details,
    seasonEntries,
  };
}

// ── Global Persistent Background Job Manager & Priority Queue ──────────────
// Keeps AI metadata & subtitle translation running even if the Admin modal
// is closed or the user navigates to another page, and prioritizes full
// metadata/cast/episode translation ahead of heavy .srt subtitle batches.
const PENDING_AI_JOBS_STORAGE_KEY = "pendingAiTranslationJobs_v1";
const AI_SYNC_CHANNEL_NAME = "streambert_ai_job_sync";
const _syncTabId =
  typeof Math !== "undefined"
    ? `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    : "tab";

let _globalAiJob = {
  running: false,
  dedupeKey: "",
  tmdbId: null,
  mediaType: null,
  season: null,
  episode: null,
  currentSubKey: "",
  activeTargets: [],
  title: "",
  jobKind: "subtitles",
  queueCount: 0,
  queuedJobs: [],
  startedAt: null,
  finishedAt: null,
  stopped: false,
  progress: null,
  summary: null,
  errorMsg: null,
  controller: null,
};
let _remoteJobState = null;
const _jobListeners = new Set();
const _aiJobQueue = [];
let _queueSeq = 0;

function _readPendingJobsStorage() {
  if (_isTestRuntime || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage?.getItem(PENDING_AI_JOBS_STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    const maxAgeMs = 2 * 60 * 60 * 1000;
    const now = Date.now();
    return arr.filter((x) => x && (!x.savedAt || now - Number(x.savedAt) < maxAgeMs));
  } catch {
    return [];
  }
}

function _writePendingJobsStorage(list) {
  if (_isTestRuntime || typeof window === "undefined") return;
  try {
    if (!Array.isArray(list) || list.length === 0) {
      window.localStorage?.removeItem(PENDING_AI_JOBS_STORAGE_KEY);
    } else {
      window.localStorage?.setItem(
        PENDING_AI_JOBS_STORAGE_KEY,
        JSON.stringify(list.slice(0, 20)),
      );
    }
  } catch {}
}

function _upsertPendingJobStorage(descriptor) {
  if (_isTestRuntime || !descriptor?.id) return;
  const list = _readPendingJobsStorage();
  const idx = list.findIndex((x) => x && x.id === descriptor.id);
  const withTimestamp = { savedAt: Date.now(), ...descriptor };
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...withTimestamp };
  } else {
    list.push({ completedSubKeys: [], ...withTimestamp });
  }
  _writePendingJobsStorage(list);
}

function _markPendingTargetDoneStorage(jobId, subKey) {
  if (_isTestRuntime || !jobId || !subKey) return;
  const list = _readPendingJobsStorage();
  const entry = list.find((x) => x && x.id === jobId);
  if (!entry) return;
  const doneSet = new Set(Array.isArray(entry.completedSubKeys) ? entry.completedSubKeys : []);
  doneSet.add(subKey);
  entry.completedSubKeys = Array.from(doneSet);
  _writePendingJobsStorage(list);
}

function _removePendingJobStorage(jobId) {
  if (_isTestRuntime || !jobId) return;
  const list = _readPendingJobsStorage().filter((x) => x && x.id !== jobId);
  _writePendingJobsStorage(list);
}

function _clearAllPendingJobsStorage() {
  if (_isTestRuntime) return;
  _writePendingJobsStorage([]);
}

function _buildQueuedJobsList() {
  return _aiJobQueue.map((q) => ({
    dedupeKey: q.dedupeKey,
    jobKind: q.jobKind,
    tmdbId: q.tmdbId,
    mediaType: q.mediaType,
    season: q.season ?? null,
    episode: q.episode ?? null,
    subKeys: Array.isArray(q.subKeys) ? [...q.subKeys] : [],
    title: q.title || "",
  }));
}

function _buildLocalJobSnapshot() {
  const queuedJobs = _buildQueuedJobsList();
  return {
    ..._globalAiJob,
    queueCount: queuedJobs.length,
    queuedJobs,
  };
}

let _broadcastChannel = null;
function _getBroadcastChannel() {
  if (_isTestRuntime || typeof BroadcastChannel === "undefined") return null;
  if (!_broadcastChannel) {
    try {
      _broadcastChannel = new BroadcastChannel(AI_SYNC_CHANNEL_NAME);
      _broadcastChannel.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || msg.senderId === _syncTabId) return;
        if (msg.type === "job-state" && msg.state) {
          if (_globalAiJob.running) return;
          _remoteJobState = msg.state.running || msg.state.queueCount > 0 || msg.state.summary || msg.state.errorMsg
            ? { ...msg.state, isRemoteTab: true }
            : null;
          const snap = getAiSubtitleJobState();
          for (const fn of _jobListeners) {
            try {
              fn(snap);
            } catch {}
          }
        } else if (msg.type === "stop-job") {
          if (_globalAiJob.running || _aiJobQueue.length > 0) {
            stopAiSubtitleJob({ broadcast: false });
          } else {
            _remoteJobState = null;
          }
        }
      };
    } catch {
      _broadcastChannel = null;
    }
  }
  return _broadcastChannel;
}

if (!_isTestRuntime && typeof window !== "undefined") {
  _getBroadcastChannel();
}

function _emitDataUpdatedEvent(detail = {}) {
  if (_isTestRuntime || typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent("streambert-ai-data-updated", { detail }),
    );
  } catch {}
}

function _emitJobState() {
  const snapshot = _buildLocalJobSnapshot();
  if (snapshot.running || snapshot.summary || snapshot.errorMsg || snapshot.queueCount > 0) {
    _remoteJobState = null;
  }
  const ch = _getBroadcastChannel();
  if (ch) {
    try {
      const compactProgress = snapshot.progress
        ? {
            ...snapshot.progress,
            logs: Array.isArray(snapshot.progress.logs)
              ? snapshot.progress.logs.slice(-15)
              : [],
          }
        : null;
      const { controller: _c, summary, ...rest } = snapshot;
      ch.postMessage({
        type: "job-state",
        senderId: _syncTabId,
        state: {
          ...rest,
          progress: compactProgress,
          summary: summary
            ? {
                completedCount: summary.completedCount,
                skippedCount: summary.skippedCount,
                failedList: summary.failedList,
                elapsedMs: summary.elapsedMs,
                jobKind: summary.jobKind,
              }
            : null,
        },
      });
    } catch {}
  }
  for (const fn of _jobListeners) {
    try {
      fn(snapshot);
    } catch {}
  }
}

if (!_isTestRuntime && typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (_globalAiJob.running || _aiJobQueue.length > 0) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

export function getAiSubtitleJobState() {
  if (
    !_globalAiJob.running &&
    _aiJobQueue.length === 0 &&
    !_globalAiJob.summary &&
    !_globalAiJob.errorMsg &&
    _remoteJobState
  ) {
    return { ..._remoteJobState };
  }
  return _buildLocalJobSnapshot();
}

export function subscribeAiSubtitleJob(listener) {
  _jobListeners.add(listener);
  listener(getAiSubtitleJobState());
  return () => _jobListeners.delete(listener);
}

export function clearAiTranslationQueue(reason = "Дараалал цэвэрлэгдлээ") {
  while (_aiJobQueue.length > 0) {
    const dropped = _aiJobQueue.shift();
    if (dropped?.dedupeKey) {
      _removePendingJobStorage(dropped.dedupeKey);
    }
    try {
      dropped?.reject?.(new Error(reason));
    } catch {}
  }
  _emitJobState();
}

export function stopAiSubtitleJob({ broadcast = true } = {}) {
  _clearAllPendingJobsStorage();
  clearAiTranslationQueue("Орчуулгыг зогсоолоо");
  _globalAiJob.controller?.abort();
  if (_remoteJobState) {
    _remoteJobState = null;
  }
  if (broadcast) {
    const ch = _getBroadcastChannel();
    if (ch) {
      try {
        ch.postMessage({ type: "stop-job", senderId: _syncTabId });
      } catch {}
    }
  }
  _emitJobState();
}

export function dismissAiSubtitleJobBanner() {
  if (_globalAiJob.running || _aiJobQueue.length > 0) return;
  _remoteJobState = null;
  _globalAiJob = {
    ..._globalAiJob,
    dedupeKey: "",
    season: null,
    episode: null,
    currentSubKey: "",
    activeTargets: [],
    startedAt: null,
    finishedAt: null,
    stopped: false,
    summary: null,
    errorMsg: null,
    progress: null,
  };
  _emitJobState();
}

function _buildJobLogger(startedAt, defaultLabel = "AI") {
  let logSeq = 0;
  const jobLogs = [];
  const pushJobLog = ({ level = "info", label = "", text = "" } = {}) => {
    if (!text) return;
    const at = Date.now();
    jobLogs.push({
      id: ++logSeq,
      at,
      elapsedMs: Math.max(0, at - startedAt),
      level,
      label: label || defaultLabel,
      text,
    });
    if (jobLogs.length > 60) {
      jobLogs.splice(0, jobLogs.length - 60);
    }
  };
  return { jobLogs, pushJobLog };
}

async function _executeFullMetaGlobalJob({
  item,
  tmdbId,
  mediaType,
  season = null,
  episode = null,
  title: rawTitleProp = "",
  tmdbApiKey = "",
  force = false,
  localizePoster = false,
  tvMeta = null,
  dedupeKey = "",
  onMetadataTranslated,
  onCompleteToast,
}) {
  const resolvedMediaType =
    (item?.media_type || mediaType) === "tv" ? "tv" : "movie";
  const resolvedId = item?.id ?? tmdbId;
  const title = item?.title || item?.name || rawTitleProp || "";
  const cfg = getGeminiSubtitleConfig();
  const controller = new AbortController();
  const startedAt = Date.now();
  const resolvedDedupeKey =
    dedupeKey || `full_meta:${resolvedMediaType}:${resolvedId}`;
  const { jobLogs, pushJobLog } = _buildJobLogger(startedAt, "AI Мета");

  pushJobLog({
    level: "info",
    label: "Эхлэл",
    text: `«${title || resolvedId}» — бүх мэдээллийг автоматаар Монгол болгож эхэллээ`,
  });

  const updateJobProgress = (nextProgress) => {
    _globalAiJob = {
      ..._globalAiJob,
      progress: {
        currentIndex: 1,
        total: 1,
        season,
        episode,
        currentSubKey: "",
        currentLabel: title || "Бүтэн орчуулга",
        completedCount: 0,
        skippedCount: 0,
        failedList: [],
        autoTranslateMeta: true,
        ...nextProgress,
        logs: [...jobLogs],
      },
    };
    _emitJobState();
  };

  _globalAiJob = {
    running: true,
    dedupeKey: resolvedDedupeKey,
    tmdbId: resolvedId,
    mediaType: resolvedMediaType,
    season,
    episode,
    currentSubKey: "",
    activeTargets: [],
    title,
    jobKind: "full_meta",
    queueCount: _aiJobQueue.length,
    startedAt,
    finishedAt: null,
    stopped: false,
    progress: {
      currentIndex: 1,
      total: 1,
      season,
      episode,
      currentSubKey: "",
      currentLabel: title,
      phase: "meta",
      phaseStep: 0,
      phaseLabel: "Нэр & тайлбар",
      itemStartedAt: startedAt,
      overallPct: 5,
      itemPct: 5,
      stage: "1/3 AI Монгол орчуулга бэлтгэж байна…",
      detail: `Модел: ${resolveTaskGeminiModel("metadata", cfg.model, cfg)}`,
      completedCount: 0,
      skippedCount: 0,
      failedList: [],
      autoTranslateMeta: true,
      logs: [...jobLogs],
    },
    summary: null,
    errorMsg: null,
    controller,
  };
  _emitJobState();

  try {
    const metaRes = await translateAllForAdminMedia({
      item,
      tmdbId: resolvedId,
      mediaType: resolvedMediaType,
      tmdbApiKey,
      force,
      localizePoster,
      tvMeta,
      signal: controller.signal,
      onLog: pushJobLog,
      onMetadataTranslated,
      onProgress: updateJobProgress,
    });

    const finishedAt = Date.now();
    const elapsedMs = Math.max(0, finishedAt - startedAt);
    const displayTitle = metaRes?.title || title;
    pushJobLog({
      level: "success",
      label: "Дууслаа",
      text: `«${displayTitle}» — бүх нэр, тайлбар, жанр, жүжигчид, ангиуд бэлэн боллоо (${formatElapsedDuration(elapsedMs)})`,
    });

    const finalSummary = {
      completedCount: 1,
      skippedCount: 0,
      failedList: [],
      elapsedMs,
      jobKind: "full_meta",
      logs: [...jobLogs],
      metaRes,
    };

    _globalAiJob = {
      ..._globalAiJob,
      running: false,
      title: displayTitle,
      finishedAt,
      stopped: false,
      summary: finalSummary,
      progress: _globalAiJob.progress
        ? {
            ..._globalAiJob.progress,
            phase: "done",
            phaseStep: 3,
            overallPct: 100,
            completedCount: 1,
            logs: [...jobLogs],
          }
        : null,
      controller: null,
    };
    _removePendingJobStorage(resolvedDedupeKey);
    _emitDataUpdatedEvent({ tmdbId: resolvedId, mediaType: resolvedMediaType, jobKind: "full_meta" });
    _emitJobState();
    onCompleteToast?.(
      `✨ «${displayTitle}» — бүх мэдээлэл Монгол хэл рүү орчуулагдлаа!`,
    );
    return finalSummary;
  } catch (err) {
    const finishedAt = Date.now();
    const elapsedMs = Math.max(0, finishedAt - startedAt);
    const wasStopped = Boolean(controller.signal.aborted);
    pushJobLog({
      level: wasStopped ? "warn" : "error",
      label: wasStopped ? "Зогсоосон" : "Алдаа",
      text: `${err?.message || "Алдаа гарлаа"} (${formatElapsedDuration(elapsedMs)})`,
    });
    _globalAiJob = {
      ..._globalAiJob,
      running: false,
      finishedAt,
      stopped: wasStopped,
      errorMsg: err?.message || "Алдаа гарлаа",
      progress: _globalAiJob.progress
        ? { ..._globalAiJob.progress, logs: [...jobLogs] }
        : null,
      controller: null,
    };
    _removePendingJobStorage(resolvedDedupeKey);
    _emitJobState();
    throw err;
  }
}

function _buildSubtitleDedupeKey(opts = {}) {
  const mt = (opts?.item?.media_type || opts?.mediaType) === "tv" ? "tv" : "movie";
  const id = Number(opts?.item?.id ?? opts?.tmdbId);
  if (opts?.season != null && opts?.episode != null) {
    return `subtitles:${mt}:${id}_s${Number(opts.season)}e${Number(opts.episode)}`;
  }
  if (opts?.season != null) {
    return `subtitles:${mt}:${id}_s${Number(opts.season)}`;
  }
  if (Array.isArray(opts?.targets) && opts.targets.length === 1 && opts.targets[0]?.subKey) {
    return `subtitles:${opts.targets[0].subKey}`;
  }
  return `subtitles:${mt}:${id}`;
}

function _buildInitialSubtitleTargets({ isTv, resolvedId, season, episode, title, targets }) {
  if (Array.isArray(targets) && targets.length > 0) {
    return targets.map((t) => {
      const s = t.season != null ? Number(t.season) : null;
      const e = t.episode != null ? Number(t.episode) : null;
      return {
        ...t,
        season: s,
        episode: e,
        subKey: t.subKey || getSubKey(isTv ? "tv" : "movie", resolvedId, s, e),
        label: t.label || (isTv && s != null && e != null ? `S${s}E${e}` : title || "Кино"),
      };
    });
  }
  if (isTv) {
    if (season != null && episode != null) {
      const s = Number(season) || 1;
      const e = Number(episode) || 1;
      return [
        {
          season: s,
          episode: e,
          subKey: getSubKey("tv", resolvedId, s, e),
          label: `S${s}E${e}`,
        },
      ];
    }
    return [];
  }
  return [
    {
      season: null,
      episode: null,
      subKey: getSubKey("movie", resolvedId),
      label: title || "Кино",
    },
  ];
}

async function _executeSubtitleGlobalJob(opts = {}) {
  const {
    item,
    tmdbId,
    mediaType,
    season,
    episode,
    title: rawTitleProp = "",
    overview: rawOverviewProp = "",
    force = false,
    tmdbApiKey = "",
    targets = [],
    skipExisting = true,
    autoTranslateMeta = true,
    autoTranslateMainMeta = false,
    autoTranslateEpisodeMeta = null,
    forceMeta = false,
    tvMeta = null,
    dedupeKey: explicitDedupeKey = "",
    onMetadataTranslated,
    onEpisodeMetaTranslated,
    onTargetComplete,
    onCompleteToast,
  } = opts;

  const resolvedMediaType =
    (item?.media_type || mediaType) === "tv" ? "tv" : "movie";
  const resolvedId = item?.id ?? tmdbId;
  if (!resolvedId) return;

  const isTv = resolvedMediaType === "tv";
  const initialCfg = getGeminiSubtitleConfig();
  const initialAdminItem = getAdminItem(resolvedMediaType, resolvedId);
  const initialTitle =
    initialAdminItem?.customTitle ||
    item?.title ||
    item?.name ||
    rawTitleProp ||
    `#${resolvedId}`;
  const dedupeKey = explicitDedupeKey || _buildSubtitleDedupeKey(opts);

  const initialTargets = _buildInitialSubtitleTargets({
    isTv,
    resolvedId,
    season,
    episode,
    title: initialTitle,
    targets,
  });

  const controller = new AbortController();
  const startedAt = Date.now();
  const hasAnyMetaPhase = Boolean(
    (autoTranslateMeta || autoTranslateMainMeta || autoTranslateEpisodeMeta) &&
      resolvedId,
  );
  const metaWeight = hasAnyMetaPhase ? 8 : 0;
  const { jobLogs, pushJobLog } = _buildJobLogger(
    startedAt,
    isTv ? "Цуврал" : "Кино",
  );

  const initialSeason =
    initialTargets[0]?.season ??
    (season != null && Number.isFinite(Number(season)) ? Number(season) : null);
  const initialEpisode =
    initialTargets[0]?.episode ??
    (episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null);
  const initialSubKey =
    initialTargets[0]?.subKey ||
    (initialSeason != null && initialEpisode != null
      ? getSubKey("tv", resolvedId, initialSeason, initialEpisode)
      : !isTv
        ? getSubKey("movie", resolvedId)
        : "");

  pushJobLog({
    level: "info",
    label: "Эхлэл",
    text: `«${initialTitle}» — орчуулах процесс эхэллээ (${resolveTaskGeminiModel("subtitle", initialCfg.model, initialCfg)}, ${initialCfg.speedProfile})`,
  });

  const updateJobProgress = (nextProgress) => {
    _globalAiJob = {
      ..._globalAiJob,
      season:
        nextProgress.season !== undefined
          ? nextProgress.season
          : _globalAiJob.season,
      episode:
        nextProgress.episode !== undefined
          ? nextProgress.episode
          : _globalAiJob.episode,
      currentSubKey:
        nextProgress.currentSubKey || _globalAiJob.currentSubKey,
      progress: {
        ...nextProgress,
        autoTranslateMeta: hasAnyMetaPhase,
        logs: [...jobLogs],
      },
    };
    _emitJobState();
  };

  // Emit synchronously BEFORE any await so progress/banner/percentage appear instantly
  _globalAiJob = {
    running: true,
    dedupeKey,
    tmdbId: resolvedId,
    mediaType: isTv ? "tv" : "movie",
    season: initialSeason,
    episode: initialEpisode,
    currentSubKey: initialSubKey,
    activeTargets: initialTargets,
    title: initialTitle,
    jobKind: "subtitles",
    queueCount: _aiJobQueue.length,
    startedAt,
    finishedAt: null,
    stopped: false,
    progress: {
      currentIndex: 1,
      total: Math.max(1, initialTargets.length),
      season: initialSeason,
      episode: initialEpisode,
      currentSubKey: initialSubKey,
      currentLabel: initialTargets[0]?.label || initialTitle,
      phase: hasAnyMetaPhase ? "meta" : "fetch",
      phaseStep: hasAnyMetaPhase ? 0 : 1,
      phaseLabel: hasAnyMetaPhase ? "Нэр & тайлбар" : "Эх хадмал татах",
      itemStartedAt: startedAt,
      overallPct: 2,
      itemPct: 2,
      stage: autoTranslateEpisodeMeta
        ? `0/3 ${initialTargets[0]?.label || ""} ангийн нэр, тайлбар орчуулж байна…`.trim()
        : hasAnyMetaPhase
          ? "0/3 Нэр, тайлбар & мэдээллийг бэлтгэж байна…"
          : "1/3 Эх хадмал хайхаар бэлтгэж байна…",
      detail: `Модел: ${resolveTaskGeminiModel("subtitle", initialCfg.model, initialCfg)} • ${initialCfg.apiKeys?.length || 1} түлхүүр`,
      completedCount: 0,
      skippedCount: 0,
      failedList: [],
      autoTranslateMeta: hasAnyMetaPhase,
      logs: [...jobLogs],
    },
    summary: null,
    errorMsg: null,
    controller,
  };
  _emitJobState();

  // Persist serializable job snapshot for page reload recovery
  if (!_isTestRuntime && initialTargets.length > 0) {
    _upsertPendingJobStorage({
      id: dedupeKey,
      kind: "subtitles",
      tmdbId: Number(resolvedId),
      mediaType: resolvedMediaType,
      season: initialSeason,
      episode: initialEpisode,
      title: initialTitle,
      overview: rawOverviewProp || item?.overview || "",
      force: Boolean(force),
      skipExisting: Boolean(skipExisting),
      autoTranslateMeta: Boolean(autoTranslateMeta),
      autoTranslateMainMeta: Boolean(autoTranslateMainMeta),
      autoTranslateEpisodeMeta:
        autoTranslateEpisodeMeta && typeof autoTranslateEpisodeMeta === "object"
          ? {
              seasonNumber: Number(autoTranslateEpisodeMeta.seasonNumber) || initialSeason || 1,
              episodes: (autoTranslateEpisodeMeta.episodes || []).map((ep) => ({
                episode_number: Number(ep.episode_number ?? ep.episode),
                name: ep.name || "",
                overview: ep.overview || "",
              })),
            }
          : Boolean(autoTranslateEpisodeMeta),
      forceMeta: Boolean(forceMeta),
      targets: initialTargets.map((t) => ({
        season: t.season,
        episode: t.episode,
        subKey: t.subKey,
        label: t.label,
      })),
    });
  }

  try {
    await hydrateGeminiConfigFromBackups();
    if (controller.signal.aborted) {
      throw new Error("Орчуулгыг зогсоолоо");
    }

    const resolvedItem = item || {
      id: resolvedId,
      media_type: resolvedMediaType,
      title: rawTitleProp,
      name: rawTitleProp,
      overview: rawOverviewProp,
    };

    const cfg = getGeminiSubtitleConfig();
    const adminItem = getAdminItem(resolvedMediaType, resolvedId);
    const title =
      adminItem?.customTitle ||
      resolvedItem?.title ||
      resolvedItem?.name ||
      rawTitleProp ||
      initialTitle;
    const overview =
      adminItem?.customOverview ||
      resolvedItem?.overview ||
      rawOverviewProp ||
      "";

    let resolvedTargets = [...initialTargets];
    if (resolvedTargets.length === 0 && isTv) {
      // Resolve every episode across all seasons automatically
      const { seasonEntries } = await resolveAllTvSeasonEntries({
        tmdbId: resolvedId,
        tmdbApiKey,
        tvMeta,
      });
      if (controller.signal.aborted) {
        throw new Error("Орчуулгыг зогсоолоо");
      }
      for (const se of seasonEntries) {
        for (const ep of se.episodes) {
          const epNum = Number(ep.episode_number ?? ep.episode);
          if (!Number.isFinite(epNum) || epNum <= 0) continue;
          resolvedTargets.push({
            season: se.seasonNumber,
            episode: epNum,
            subKey: getSubKey("tv", resolvedId, se.seasonNumber, epNum),
            label: `S${se.seasonNumber}E${epNum}`,
          });
        }
      }
      if (resolvedTargets.length === 0) {
        resolvedTargets = [
          {
            season: 1,
            episode: 1,
            subKey: getSubKey("tv", resolvedId, 1, 1),
            label: "S1E1",
          },
        ];
      }
      _globalAiJob = {
        ..._globalAiJob,
        title,
        season: resolvedTargets[0]?.season ?? null,
        episode: resolvedTargets[0]?.episode ?? null,
        currentSubKey: resolvedTargets[0]?.subKey || "",
        activeTargets: resolvedTargets,
      };
      if (!_isTestRuntime) {
        _upsertPendingJobStorage({
          id: dedupeKey,
          kind: "subtitles",
          tmdbId: Number(resolvedId),
          mediaType: "tv",
          title,
          overview,
          force: Boolean(force),
          skipExisting: Boolean(skipExisting),
          autoTranslateMeta: Boolean(autoTranslateMeta),
          targets: resolvedTargets,
        });
      }
      updateJobProgress({
        ..._globalAiJob.progress,
        total: resolvedTargets.length,
        season: resolvedTargets[0]?.season ?? null,
        episode: resolvedTargets[0]?.episode ?? null,
        currentSubKey: resolvedTargets[0]?.subKey || "",
        currentLabel: resolvedTargets[0]?.label || title,
      });
    }

    const resolvedSkipExisting = force ? false : skipExisting;

    let concurrentMetaPromise = Promise.resolve();

    if (hasAnyMetaPhase) {
      if (autoTranslateMeta) {
        pushJobLog({
          level: "info",
          label: "Мета",
          text: "Киноны нэр, тайлбар, жүжигчид болон ангийн мэдээллийг шалгаж орчуулж байна…",
        });
        updateJobProgress({
          ..._globalAiJob.progress,
          currentIndex: 1,
          total: resolvedTargets.length,
          currentLabel: title,
          phase: "meta",
          phaseStep: 0,
          phaseLabel: "Нэр & тайлбар",
          itemStartedAt: startedAt,
          overallPct: computeJobProgressPercent({
            isMetaPhase: true,
            metaWeight,
            metaPct: 30,
          }),
          itemPct: 30,
          stage: "0/3 Бүх нэр, тайлбар & жүжигчдийг Монгол руу орчуулж байна…",
          detail: `Модел: ${resolveTaskGeminiModel("metadata", cfg.model, cfg)}`,
        });

        try {
          await translateAllForAdminMedia({
            item: resolvedItem,
            tmdbId: resolvedId,
            mediaType: isTv ? "tv" : "movie",
            tmdbApiKey,
            force: Boolean(force || forceMeta),
            localizePoster: false,
            tvMeta,
            signal: controller.signal,
            onLog: pushJobLog,
            onMetadataTranslated,
            onProgress: (mProg) => {
              updateJobProgress({
                ..._globalAiJob.progress,
                overallPct: computeJobProgressPercent({
                  isMetaPhase: true,
                  metaWeight,
                  metaPct: mProg.overallPct || 50,
                }),
                itemPct: mProg.overallPct || 50,
                stage: `0/3 ${mProg.stage || "Мета мэдээлэл орчуулж байна…"}`,
                detail: mProg.detail || "",
              });
            },
          });
        } catch (metaErr) {
          if (controller.signal.aborted) {
            throw metaErr;
          }
          pushJobLog({
            level: "warn",
            label: "Мета",
            text: `Нэр/тайлбар алгасагдлаа: ${metaErr?.message || "алдаа"}`,
          });
          console.warn("Metadata AI translation failed:", metaErr);
        }
      } else {
        // Run focused main/episode metadata concurrently alongside subtitle fetch & translation
        // so .SRT downloading and batch translation start at 0.0s with zero sequential delay.
        concurrentMetaPromise = (async () => {
          if (autoTranslateMainMeta) {
            try {
              const mainMeta = await ensureMediaMetadataTranslated({
                tmdbId: resolvedId,
                mediaType: isTv ? "tv" : "movie",
                title,
                overview,
                tmdbApiKey,
                force: Boolean(forceMeta),
                signal: controller.signal,
              });
              if (mainMeta) {
                try {
                  onMetadataTranslated?.(mainMeta, { autoSave: false });
                } catch {}
              }
            } catch (metaErr) {
              if (!controller.signal.aborted) {
                pushJobLog({
                  level: "warn",
                  label: "Мета",
                  text: `Үндсэн нэр/тайлбар алгасагдлаа: ${metaErr?.message || "алдаа"}`,
                });
              }
            }
          }

          if (
            isTv &&
            autoTranslateEpisodeMeta &&
            typeof autoTranslateEpisodeMeta === "object"
          ) {
            const epMetaSeason =
              Number(autoTranslateEpisodeMeta.seasonNumber) || initialSeason || 1;
            const epMetaList = Array.isArray(autoTranslateEpisodeMeta.episodes)
              ? autoTranslateEpisodeMeta.episodes
              : [];
            if (epMetaList.length > 0) {
              try {
                const epMap = await translateSeasonEpisodesWithGemini({
                  tmdbId: resolvedId,
                  seriesTitle: title,
                  seasonNumber: epMetaSeason,
                  episodes: epMetaList,
                  tmdbApiKey,
                  apiKey: cfg.apiKey,
                  model: cfg.model,
                  force: Boolean(forceMeta),
                  signal: controller.signal,
                });
                if (epMap) {
                  try {
                    onEpisodeMetaTranslated?.(epMap);
                  } catch {}
                  _emitDataUpdatedEvent({
                    tmdbId: resolvedId,
                    mediaType: "tv",
                    season: epMetaSeason,
                    jobKind: "ep_meta",
                  });
                }
              } catch (epMetaErr) {
                if (!controller.signal.aborted) {
                  pushJobLog({
                    level: "warn",
                    label: "Ангийн мета",
                    text: `Ангийн нэр/тайлбар алгасагдлаа: ${epMetaErr?.message || "алдаа"}`,
                  });
                }
              }
            }
          }
        })();
      }
    }

    const [res] = await Promise.all([
      runAiSubtitlePipeline({
        mediaType: isTv ? "tv" : "movie",
        tmdbId: resolvedId,
        mediaTitle: title,
        mediaOverview: overview,
        targets: resolvedTargets,
        skipExisting: resolvedSkipExisting,
        metaWeight,
        signal: controller.signal,
        onLog: (entry) => {
          pushJobLog(entry);
        },
        onTargetDone: ({ subKey, target, status }) => {
          _markPendingTargetDoneStorage(dedupeKey, subKey);
          _emitDataUpdatedEvent({
            tmdbId: resolvedId,
            mediaType: resolvedMediaType,
            subKey,
            season: target?.season ?? null,
            episode: target?.episode ?? null,
            jobKind: "subtitles",
            status,
          });
          try {
            onTargetComplete?.({ subKey, target, status });
          } catch {}
        },
        onProgress: (p) => {
          updateJobProgress(p);
        },
      }),
      concurrentMetaPromise,
    ]);

    const finishedAt = Date.now();
    const elapsedMs = Math.max(0, finishedAt - startedAt);
    pushJobLog({
      level: res.completedCount > 0 ? "success" : "warn",
      label: "Дууслаа",
      text: `Шинээр: ${res.completedCount} • Алгассан: ${res.skippedCount} • Алдаа: ${res.failedList?.length || 0} (Нийт хугацаа: ${formatElapsedDuration(elapsedMs)})`,
    });

    const finalSummary = {
      ...res,
      elapsedMs,
      jobKind: "subtitles",
      logs: [...jobLogs],
    };

    _globalAiJob = {
      ..._globalAiJob,
      running: false,
      finishedAt,
      stopped: false,
      summary: finalSummary,
      progress: _globalAiJob.progress
        ? { ..._globalAiJob.progress, overallPct: 100, logs: [...jobLogs] }
        : null,
      controller: null,
    };
    _removePendingJobStorage(dedupeKey);
    _emitDataUpdatedEvent({
      tmdbId: resolvedId,
      mediaType: resolvedMediaType,
      jobKind: "subtitles",
      summary: finalSummary,
    });
    _emitJobState();

    if (res.completedCount > 0) {
      onCompleteToast?.(
        `🤖 Нийт ${res.completedCount} ангийн хадмал Монгол хэл рүү орчуулагдаж орлоо! (${formatElapsedDuration(elapsedMs)})`,
      );
    }
    return finalSummary;
  } catch (err) {
    const finishedAt = Date.now();
    const elapsedMs = Math.max(0, finishedAt - startedAt);
    const wasStopped = Boolean(controller.signal.aborted);
    pushJobLog({
      level: wasStopped ? "warn" : "error",
      label: wasStopped ? "Зогсоосон" : "Алдаа",
      text: `${err?.message || "Алдаа гарлаа"} (${formatElapsedDuration(elapsedMs)})`,
    });
    _globalAiJob = {
      ..._globalAiJob,
      running: false,
      finishedAt,
      stopped: wasStopped,
      errorMsg: err?.message || "Алдаа гарлаа",
      progress: _globalAiJob.progress
        ? { ..._globalAiJob.progress, logs: [...jobLogs] }
        : null,
      controller: null,
    };
    _removePendingJobStorage(dedupeKey);
    _emitJobState();
    throw err;
  }
}

let _drainingQueue = false;
let _startingSubtitleJob = false;

async function _drainAiJobQueue() {
  if (_drainingQueue || _globalAiJob.running || _startingSubtitleJob) return;
  _drainingQueue = true;
  try {
    while (_aiJobQueue.length > 0 && !_globalAiJob.running && !_startingSubtitleJob) {
      // Lower priority value runs first (1: full_meta/meta ahead of 2: subtitles)
      _aiJobQueue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
      const next = _aiJobQueue.shift();
      _emitJobState();
      if (!next) break;
      try {
        const res = await next.runFn();
        next.resolve(res);
      } catch (err) {
        next.reject(err);
      }
      if (_globalAiJob.stopped) {
        break;
      }
    }
  } finally {
    _drainingQueue = false;
    _emitJobState();
  }
}

function _enqueueQueueEntry({
  dedupeKey,
  priority,
  jobKind,
  tmdbId,
  mediaType,
  season = null,
  episode = null,
  subKeys = [],
  title,
  force = false,
  runFn,
}) {
  if (_globalAiJob.running && !force) {
    const exactDedupeMatch =
      Boolean(_globalAiJob.dedupeKey) && _globalAiJob.dedupeKey === dedupeKey;
    const sameMediaSubKeys =
      subKeys.length > 0 &&
      Array.isArray(_globalAiJob.activeTargets) &&
      subKeys.every((sk) =>
        _globalAiJob.activeTargets.some((at) => at.subKey === sk),
      );
    const matchesSublessSameJob =
      !_globalAiJob.dedupeKey &&
      subKeys.length === 0 &&
      _globalAiJob.tmdbId === tmdbId &&
      _globalAiJob.mediaType === mediaType &&
      _globalAiJob.jobKind === jobKind;
    if (exactDedupeMatch || sameMediaSubKeys || matchesSublessSameJob) {
      return Promise.resolve({ queued: false, alreadyRunning: true });
    }
  }

  const existingIdx = _aiJobQueue.findIndex((q) => q.dedupeKey === dedupeKey);
  if (existingIdx >= 0) {
    if (force) {
      _aiJobQueue[existingIdx].runFn = runFn;
    }
    return _aiJobQueue[existingIdx].promise;
  }

  let resolveFn;
  let rejectFn;
  const promise = new Promise((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  // Prevent unhandled rejection if caller doesn't await background queue task
  promise.catch(() => {});

  _aiJobQueue.push({
    seq: ++_queueSeq,
    dedupeKey,
    priority,
    jobKind,
    tmdbId,
    mediaType,
    season,
    episode,
    subKeys,
    title,
    runFn,
    resolve: resolveFn,
    reject: rejectFn,
    promise,
  });
  _emitJobState();
  Promise.resolve().then(() => {
    void _drainAiJobQueue();
  });
  return promise;
}

/**
 * Queue complete automatic Mongolian localization for a newly added or edited item:
 * 1) High-priority `full_meta` job (title, overview, tagline, collection, genres, status,
 *    cast/crew, ALL TV seasons & episodes, optional AI poster).
 * 2) Lower-priority `subtitles` job (.srt across movie or all TV episodes).
 */
export function enqueueMediaAutoTranslateJob({
  item,
  tmdbId,
  mediaType,
  title: rawTitleProp = "",
  overview: rawOverviewProp = "",
  tmdbApiKey = "",
  translateMetadata = true,
  translateSubtitles = true,
  localizePoster = false,
  force = false,
  tvMeta = null,
  onMetadataTranslated,
  onCompleteToast,
} = {}) {
  const resolvedMediaType =
    (item?.media_type || mediaType) === "tv" ? "tv" : "movie";
  const resolvedId = Number(item?.id ?? tmdbId);
  if (!resolvedId) return Promise.resolve(null);

  const title = item?.title || item?.name || rawTitleProp || `#${resolvedId}`;
  const tasks = [];

  if (translateMetadata || localizePoster) {
    const metaDedupeKey = `full_meta:${resolvedMediaType}:${resolvedId}`;
    tasks.push(
      _enqueueQueueEntry({
        dedupeKey: metaDedupeKey,
        priority: 1,
        jobKind: "full_meta",
        tmdbId: resolvedId,
        mediaType: resolvedMediaType,
        title,
        force,
        runFn: () =>
          _executeFullMetaGlobalJob({
            item,
            tmdbId: resolvedId,
            mediaType: resolvedMediaType,
            title,
            tmdbApiKey,
            force,
            localizePoster,
            tvMeta,
            dedupeKey: metaDedupeKey,
            onMetadataTranslated,
            onCompleteToast: translateSubtitles ? undefined : onCompleteToast,
          }),
      }),
    );
  }

  if (translateSubtitles) {
    const subDedupeKey = `subtitles:${resolvedMediaType}:${resolvedId}`;
    tasks.push(
      _enqueueQueueEntry({
        dedupeKey: subDedupeKey,
        priority: 2,
        jobKind: "subtitles",
        tmdbId: resolvedId,
        mediaType: resolvedMediaType,
        title,
        force,
        runFn: () =>
          _executeSubtitleGlobalJob({
            item,
            tmdbId: resolvedId,
            mediaType: resolvedMediaType,
            title,
            overview: rawOverviewProp || item?.overview || "",
            tmdbApiKey,
            force,
            skipExisting: !force,
            autoTranslateMeta: false,
            tvMeta,
            dedupeKey: subDedupeKey,
            onMetadataTranslated,
            onCompleteToast,
          }),
      }),
    );
  }

  return tasks.length === 1 ? tasks[0] : Promise.all(tasks);
}

/**
 * Unified persistent global runner for single-scope AI metadata / episode / cast / poster actions
 * from AdminQuickManageModal, AdminEpisodesEditorTab, AdminCastEditorTab, AdminImageEditor, and AdminCatalogTab.
 */
export function startAiMetadataJob(opts = {}) {
  const {
    mode = "full_meta", // "full_meta" | "main_meta" | "single_episode_meta" | "season_episodes" | "all_seasons" | "cast_crew" | "poster_ai"
    item,
    tmdbId,
    mediaType,
    title: rawTitleProp = "",
    overview: rawOverviewProp = "",
    tmdbApiKey = "",
    force = false,
    localizePoster = false,
    tvMeta = null,
    tvDetails = null,
    seasonNumber = null,
    seasonEpisodes = [],
    episode = null,
    cast = [],
    crew = [],
    creators = [],
    posterPath = "",
    originalTitle = "",
    genres = [],
    nativeTitle = "",
    tagline = "",
    collectionName = "",
    onMetadataTranslated,
    onResult,
    onCompleteToast,
  } = opts;

  const resolvedMediaType =
    (item?.media_type || mediaType) === "tv" ? "tv" : "movie";
  const resolvedId = Number(item?.id ?? tmdbId);
  if (!resolvedId) return Promise.resolve(null);

  const epNum =
    episode != null
      ? Number(episode.episode_number ?? episode.episode ?? episode)
      : null;
  const sNum = seasonNumber != null ? Number(seasonNumber) : null;
  const baseTitle = item?.title || item?.name || rawTitleProp || `#${resolvedId}`;
  const modeSuffix =
    sNum != null && epNum != null
      ? `_s${sNum}e${epNum}`
      : sNum != null
        ? `_s${sNum}`
        : "";
  const dedupeKey = `${mode}:${resolvedMediaType}:${resolvedId}${modeSuffix}`;
  const displayTitle =
    sNum != null && epNum != null
      ? `${baseTitle} S${sNum}E${epNum}`
      : sNum != null
        ? `${baseTitle} (${sNum}-р бүлэг)`
        : baseTitle;

  if (mode === "full_meta") {
    return _enqueueQueueEntry({
      dedupeKey,
      priority: 1,
      jobKind: "full_meta",
      tmdbId: resolvedId,
      mediaType: resolvedMediaType,
      season: sNum,
      episode: epNum,
      title: displayTitle,
      force,
      runFn: async () => {
        const res = await _executeFullMetaGlobalJob({
          item,
          tmdbId: resolvedId,
          mediaType: resolvedMediaType,
          season: sNum,
          episode: epNum,
          title: displayTitle,
          tmdbApiKey,
          force,
          localizePoster,
          tvMeta,
          dedupeKey,
          onMetadataTranslated,
          onCompleteToast,
        });
        onResult?.(res?.metaRes || res);
        return res;
      },
    });
  }

  return _enqueueQueueEntry({
    dedupeKey,
    priority: 1,
    jobKind: mode,
    tmdbId: resolvedId,
    mediaType: resolvedMediaType,
    season: sNum,
    episode: epNum,
    title: displayTitle,
    force: true,
    runFn: async () => {
      await hydrateGeminiConfigFromBackups();
      const cfg = getGeminiSubtitleConfig();
      const controller = new AbortController();
      const startedAt = Date.now();
      const { jobLogs, pushJobLog } = _buildJobLogger(startedAt, "AI Мета");
      const modeTitleMap = {
        main_meta: "Нэр & тайлбар орчуулж байна…",
        single_episode_meta: `S${sNum || 1}E${epNum || 1} ангийн нэр & тайлбар орчуулж байна…`,
        season_episodes: `${sNum || 1}-р бүлгийн ангиудыг орчуулж байна…`,
        all_seasons: "Бүх бүлэг, ангиудын мэдээлэл орчуулж байна…",
        cast_crew: "Жүжигчид & уран бүтээлчдийг орчуулж байна…",
        poster_ai: "AI Монгол постер зурж байна…",
      };

      pushJobLog({
        level: "info",
        label: "Эхлэл",
        text: `«${displayTitle}» — ${modeTitleMap[mode] || "AI боловсруулалт эхэллээ"}`,
      });

      const updateJobProgress = (patch) => {
        _globalAiJob = {
          ..._globalAiJob,
          progress: {
            ...(_globalAiJob.progress || {}),
            ...patch,
            logs: [...jobLogs],
          },
        };
        _emitJobState();
      };

      _globalAiJob = {
        running: true,
        dedupeKey,
        tmdbId: resolvedId,
        mediaType: resolvedMediaType,
        season: sNum,
        episode: epNum,
        currentSubKey: "",
        activeTargets: [],
        title: displayTitle,
        jobKind: mode,
        queueCount: _aiJobQueue.length,
        startedAt,
        finishedAt: null,
        stopped: false,
        progress: {
          currentIndex: 1,
          total: 1,
          season: sNum,
          episode: epNum,
          currentSubKey: "",
          currentLabel: displayTitle,
          phase: mode === "poster_ai" ? "upload" : "meta",
          phaseStep: mode === "poster_ai" ? 3 : 0,
          phaseLabel: mode === "poster_ai" ? "Постер AI" : "Мета мэдээлэл",
          itemStartedAt: startedAt,
          overallPct: 12,
          itemPct: 12,
          stage: modeTitleMap[mode] || "AI боловсруулж байна…",
          detail: `Модел: ${resolveTaskGeminiModel(mode === "poster_ai" ? "poster" : "metadata", cfg.model, cfg)}`,
          completedCount: 0,
          skippedCount: 0,
          failedList: [],
          autoTranslateMeta: true,
          logs: [...jobLogs],
        },
        summary: null,
        errorMsg: null,
        controller,
      };
      _emitJobState();

      try {
        let taskResult = null;
        if (mode === "main_meta") {
          let details = null;
          if (tmdbApiKey) {
            try {
              details = await tmdbFetch(`/${resolvedMediaType}/${resolvedId}`, tmdbApiKey);
            } catch {}
          }
          taskResult = await translateMediaMetadataWithGemini({
            tmdbId: resolvedId,
            mediaType: resolvedMediaType,
            title: details?.title || details?.name || item?.title || item?.name || rawTitleProp,
            nativeTitle: nativeTitle || details?.original_title || details?.original_name || "",
            overview: rawOverviewProp || details?.overview || item?.overview || "",
            tagline: tagline || details?.tagline || item?.tagline || "",
            collectionName:
              collectionName ||
              (resolvedMediaType === "movie" ? details?.belongs_to_collection?.name || "" : ""),
            genres: (genres?.length ? genres : details?.genres || item?.genres || []).map((g) =>
              typeof g === "string" ? g : g?.name || "",
            ),
            tmdbApiKey,
            apiKey: cfg.apiKey,
            model: cfg.model,
            force: Boolean(force),
            signal: controller.signal,
            onStatus: (msg) =>
              updateJobProgress({
                overallPct: 55,
                itemPct: 55,
                stage: "Үндсэн нэр, тайлбар & жанр орчуулж байна…",
                detail: msg,
              }),
          });
          onMetadataTranslated?.(taskResult, { autoSave: true });
        } else if (mode === "single_episode_meta") {
          const epObj =
            typeof episode === "object" && episode
              ? episode
              : { episode_number: epNum, name: "", overview: "" };
          taskResult = await translateSeasonEpisodesWithGemini({
            tmdbId: resolvedId,
            seriesTitle: baseTitle,
            seasonNumber: sNum || 1,
            episodes: [epObj],
            apiKey: cfg.apiKey,
            model: cfg.model,
            force: force !== undefined ? Boolean(force) : true,
            throwOnError: true,
            signal: controller.signal,
            onProgress: (p) =>
              updateJobProgress({
                overallPct: 60,
                itemPct: 60,
                stage: p?.statusText || `S${sNum || 1}E${epNum || 1} орчуулж байна…`,
                detail: `Модел: ${p?.model || cfg.model}`,
              }),
          });
        } else if (mode === "season_episodes") {
          let eps = Array.isArray(seasonEpisodes) ? seasonEpisodes : [];
          if (eps.length === 0 && tmdbApiKey) {
            const seasonRes = await tmdbFetch(
              `/tv/${resolvedId}/season/${sNum || 1}`,
              tmdbApiKey,
            );
            eps = seasonRes?.episodes || [];
          }
          taskResult = await translateSeasonEpisodesWithGemini({
            tmdbId: resolvedId,
            seriesTitle: baseTitle,
            seasonNumber: sNum || 1,
            episodes: eps,
            apiKey: cfg.apiKey,
            model: cfg.model,
            force: Boolean(force),
            throwOnError: true,
            signal: controller.signal,
            onProgress: (p) => {
              const frac =
                (p?.translatedCount || 0) /
                Math.max(1, p?.totalToTranslate || eps.length || 1);
              const pct = Math.max(15, Math.min(96, Math.round(15 + frac * 80)));
              updateJobProgress({
                overallPct: pct,
                itemPct: pct,
                stage: p?.statusText || "Ангиудыг орчуулж байна…",
                detail: `Модел: ${p?.model || cfg.model}`,
              });
            },
          });
        } else if (mode === "all_seasons") {
          taskResult = await translateAllTvSeasonsWithGemini({
            tmdbId: resolvedId,
            seriesTitle: baseTitle,
            tmdbApiKey,
            tvDetails,
            tvMeta,
            apiKey: cfg.apiKey,
            model: cfg.model,
            force: Boolean(force),
            signal: controller.signal,
            onLog: pushJobLog,
            onProgress: (epProg) => {
              const sCount = Math.max(1, epProg.seasonCount || 1);
              const frac =
                ((epProg.seasonIndex || 0) +
                  (epProg.translatedCount || 0) /
                    Math.max(1, epProg.totalToTranslate || 1)) /
                sCount;
              const pct = Math.max(15, Math.min(96, Math.round(15 + frac * 80)));
              updateJobProgress({
                overallPct: pct,
                itemPct: pct,
                stage: `Бүлэг ${epProg.seasonNumber}: ${epProg.statusText || "Орчуулж байна…"}`,
                detail: `Модел: ${epProg.model || cfg.model}`,
              });
            },
          });
        } else if (mode === "cast_crew") {
          taskResult = await translateCastAndCrewWithGemini({
            tmdbId: resolvedId,
            mediaType: resolvedMediaType,
            cast,
            crew,
            creators,
            tmdbApiKey,
            apiKey: cfg.apiKey,
            model: cfg.model,
            force: force !== undefined ? Boolean(force) : true,
            signal: controller.signal,
          });
        } else if (mode === "poster_ai") {
          const { localizePosterWithGemini } = await import("./aiPosterLocalizer");
          const curAdmin = getAdminItem(resolvedMediaType, resolvedId);
          const effectivePoster =
            posterPath ||
            curAdmin?.originalPosterPath ||
            curAdmin?.poster_path ||
            item?.poster_path ||
            "";
          taskResult = await localizePosterWithGemini({
            posterPath: effectivePoster,
            originalTitle: originalTitle || baseTitle,
            mongolianTitle: curAdmin?.customTitle || baseTitle,
            overview: curAdmin?.customOverview || rawOverviewProp || item?.overview || "",
            mediaType: resolvedMediaType,
            tmdbId: resolvedId,
            tmdbApiKey,
            onStatus: (msg) =>
              updateJobProgress({
                overallPct: 55,
                itemPct: 55,
                stage: "🎨 AI Монгол постер зурж байна…",
                detail: msg,
              }),
          });
          if (taskResult?.dataUrl && curAdmin) {
            addOrUpdateAdminItem(curAdmin, {
              categories: curAdmin.categories || ["featured"],
              isHero: Boolean(curAdmin.isHero),
              customTitle: curAdmin.customTitle || baseTitle,
              customOverview: curAdmin.customOverview || rawOverviewProp || "",
              customVideoUrl: curAdmin.customVideoUrl || "",
              posterPath: taskResult.dataUrl,
              backdropPath: curAdmin.backdrop_path,
            });
          }
        }

        const finishedAt = Date.now();
        const elapsedMs = Math.max(0, finishedAt - startedAt);
        pushJobLog({
          level: "success",
          label: "Дууслаа",
          text: `«${displayTitle}» амжилттай шинэчлэгдлээ (${formatElapsedDuration(elapsedMs)})`,
        });

        const finalSummary = {
          completedCount: 1,
          skippedCount: 0,
          failedList: [],
          elapsedMs,
          jobKind: mode,
          result: taskResult,
          logs: [...jobLogs],
        };

        _globalAiJob = {
          ..._globalAiJob,
          running: false,
          finishedAt,
          stopped: false,
          summary: finalSummary,
          progress: {
            ...(_globalAiJob.progress || {}),
            phase: "done",
            phaseStep: 3,
            overallPct: 100,
            completedCount: 1,
            logs: [...jobLogs],
          },
          controller: null,
        };
        _emitDataUpdatedEvent({
          tmdbId: resolvedId,
          mediaType: resolvedMediaType,
          season: sNum,
          episode: epNum,
          jobKind: mode,
          result: taskResult,
        });
        _emitJobState();
        onResult?.(taskResult);
        onCompleteToast?.(
          `✨ «${displayTitle}» — AI шинэчлэлт дууслаа! (${formatElapsedDuration(elapsedMs)})`,
        );
        return taskResult;
      } catch (err) {
        const finishedAt = Date.now();
        const elapsedMs = Math.max(0, finishedAt - startedAt);
        const wasStopped = Boolean(controller.signal.aborted);
        pushJobLog({
          level: wasStopped ? "warn" : "error",
          label: wasStopped ? "Зогсоосон" : "Алдаа",
          text: `${err?.message || "Алдаа гарлаа"} (${formatElapsedDuration(elapsedMs)})`,
        });
        _globalAiJob = {
          ..._globalAiJob,
          running: false,
          finishedAt,
          stopped: wasStopped,
          errorMsg: err?.message || "Алдаа гарлаа",
          progress: _globalAiJob.progress
            ? { ..._globalAiJob.progress, logs: [...jobLogs] }
            : null,
          controller: null,
        };
        _emitJobState();
        throw err;
      }
    },
  });
}

/**
 * Queue catalog-wide batch metadata or poster AI jobs from AdminCatalogTab
 * inside the global persistent job queue so closing modals or switching pages keeps them running.
 */
export function enqueueCatalogBatchAiJob({
  kind = "catalog_meta", // "catalog_meta" | "catalog_posters"
  items = [],
  tmdbApiKey = "",
  force = false,
  onItemDone,
  onCompleteToast,
} = {}) {
  const list = Array.isArray(items) ? items.filter((x) => x && x.id) : [];
  if (list.length === 0) return Promise.resolve({ completedCount: 0, skippedCount: 0, failedList: [] });

  const dedupeKey = `catalog:${kind}`;
  const isPoster = kind === "catalog_posters";
  const jobTitle = isPoster
    ? `Постер багц (${list.length} кино)`
    : `Бүрэн AI багц (${list.length} кино)`;

  return _enqueueQueueEntry({
    dedupeKey,
    priority: 1,
    jobKind: kind,
    tmdbId: list[0]?.id || null,
    mediaType: list[0]?.media_type === "tv" ? "tv" : "movie",
    title: jobTitle,
    force: true,
    runFn: async () => {
      await hydrateGeminiConfigFromBackups();
      const cfg = getGeminiSubtitleConfig();
      const controller = new AbortController();
      const startedAt = Date.now();
      const { jobLogs, pushJobLog } = _buildJobLogger(
        startedAt,
        isPoster ? "Постер AI" : "Мета багц",
      );

      pushJobLog({
        level: "info",
        label: "Эхлэл",
        text: `${list.length} кино/цувралын багц процесс эхэллээ`,
      });

      const updateJobProgress = (patch) => {
        _globalAiJob = {
          ..._globalAiJob,
          progress: {
            ...(_globalAiJob.progress || {}),
            ...patch,
            logs: [...jobLogs],
          },
        };
        _emitJobState();
      };

      _globalAiJob = {
        running: true,
        dedupeKey,
        tmdbId: list[0]?.id || null,
        mediaType: list[0]?.media_type === "tv" ? "tv" : "movie",
        season: null,
        episode: null,
        currentSubKey: "",
        activeTargets: [],
        title: jobTitle,
        jobKind: kind,
        queueCount: _aiJobQueue.length,
        startedAt,
        finishedAt: null,
        stopped: false,
        progress: {
          currentIndex: 1,
          total: list.length,
          season: null,
          episode: null,
          currentSubKey: "",
          currentLabel: list[0]?.customTitle || list[0]?.title || list[0]?.name || `#${list[0]?.id}`,
          phase: isPoster ? "upload" : "meta",
          phaseStep: isPoster ? 3 : 0,
          phaseLabel: isPoster ? "Постер AI" : "Мета багц",
          itemStartedAt: startedAt,
          overallPct: 2,
          itemPct: 2,
          stage: `1/${list.length} Эхэлж байна…`,
          detail: `Модел: ${resolveTaskGeminiModel(isPoster ? "poster" : "metadata", cfg.model, cfg)}`,
          completedCount: 0,
          skippedCount: 0,
          failedList: [],
          autoTranslateMeta: !isPoster,
          logs: [...jobLogs],
        },
        summary: null,
        errorMsg: null,
        controller,
      };
      _emitJobState();

      let completedCount = 0;
      let skippedCount = 0;
      const failedList = [];

      try {
        const posterMod = isPoster ? await import("./aiPosterLocalizer") : null;
        for (let i = 0; i < list.length; i++) {
          if (controller.signal.aborted) {
            throw new Error("Орчуулгыг зогсоолоо");
          }
          const entry = list[i];
          const mt = entry.media_type === "tv" ? "tv" : "movie";
          const displayName = entry.customTitle || entry.title || entry.name || `#${entry.id}`;
          const basePct = Math.round((i / list.length) * 100);
          _globalAiJob.tmdbId = entry.id;
          _globalAiJob.mediaType = mt;

          updateJobProgress({
            currentIndex: i + 1,
            total: list.length,
            currentLabel: displayName,
            overallPct: Math.max(2, Math.min(98, basePct)),
            itemPct: 10,
            completedCount,
            skippedCount,
            failedList: [...failedList],
            stage: `${i + 1}/${list.length} «${displayName}» боловсруулж байна…`,
            detail: isPoster ? "AI постер бүтээж байна" : "Нэр, тайлбар, ангиудыг орчуулж байна",
          });

          try {
            if (isPoster) {
              const existingPoster =
                entry.originalPosterPath || entry.poster_path || entry.posterPath;
              if (!existingPoster || (!force && String(entry.poster_path || "").startsWith("data:"))) {
                skippedCount++;
                continue;
              }
              const postRes = await posterMod.localizePosterWithGemini({
                posterPath: existingPoster,
                originalTitle: entry.originalTitle || entry.title || entry.name || displayName,
                mongolianTitle: displayName,
                overview: entry.customOverview || entry.overview || "",
                mediaType: mt,
                tmdbId: entry.id,
                tmdbApiKey,
              });
              if (postRes?.dataUrl) {
                addOrUpdateAdminItem(entry, {
                  categories: entry.categories || ["featured"],
                  isHero: Boolean(entry.isHero),
                  customTitle: entry.customTitle || displayName,
                  customOverview: entry.customOverview || entry.overview || "",
                  customVideoUrl: entry.customVideoUrl || "",
                  posterPath: postRes.dataUrl,
                  backdropPath: entry.backdrop_path,
                });
                completedCount++;
                onItemDone?.(entry, postRes);
              } else {
                skippedCount++;
              }
            } else {
              const metaRes = await translateAllForAdminMedia({
                item: entry,
                tmdbId: entry.id,
                mediaType: mt,
                tmdbApiKey,
                force,
                localizePoster: false,
                signal: controller.signal,
                onLog: pushJobLog,
              });
              if (metaRes?.title) {
                addOrUpdateAdminItem(entry, {
                  categories: entry.categories || ["featured"],
                  isHero: Boolean(entry.isHero),
                  customTitle: entry.customTitle || metaRes.title,
                  customOverview: entry.customOverview || metaRes.overview || "",
                  customVideoUrl: entry.customVideoUrl || "",
                  posterPath: entry.poster_path,
                  backdropPath: entry.backdrop_path,
                });
              }
              completedCount++;
              onItemDone?.(entry, metaRes);
            }
            pushJobLog({
              level: "success",
              label: displayName,
              text: `${i + 1}/${list.length} амжилттай шинэчлэгдлээ`,
            });
          } catch (itemErr) {
            if (controller.signal.aborted) throw itemErr;
            failedList.push({ label: displayName, error: itemErr?.message || "Алдаа" });
            pushJobLog({
              level: "warn",
              label: displayName,
              text: `Алгасагдлаа: ${itemErr?.message || "алдаа"}`,
            });
          }
          _emitDataUpdatedEvent({ tmdbId: entry.id, mediaType: mt, jobKind: kind });
        }

        const finishedAt = Date.now();
        const elapsedMs = Math.max(0, finishedAt - startedAt);
        const finalSummary = {
          completedCount,
          skippedCount,
          failedList,
          elapsedMs,
          jobKind: kind,
          logs: [...jobLogs],
        };

        _globalAiJob = {
          ..._globalAiJob,
          running: false,
          finishedAt,
          stopped: false,
          summary: finalSummary,
          progress: {
            ...(_globalAiJob.progress || {}),
            phase: "done",
            phaseStep: 3,
            overallPct: 100,
            completedCount,
            skippedCount,
            failedList,
            logs: [...jobLogs],
          },
          controller: null,
        };
        _emitDataUpdatedEvent({ jobKind: kind, summary: finalSummary });
        _emitJobState();
        onCompleteToast?.(
          `✨ ${completedCount}/${list.length} кино/цуврал шинэчлэгдлээ! (${formatElapsedDuration(elapsedMs)})`,
        );
        return finalSummary;
      } catch (err) {
        const finishedAt = Date.now();
        const elapsedMs = Math.max(0, finishedAt - startedAt);
        const wasStopped = Boolean(controller.signal.aborted);
        pushJobLog({
          level: wasStopped ? "warn" : "error",
          label: wasStopped ? "Зогсоосон" : "Алдаа",
          text: `${err?.message || "Алдаа гарлаа"} (${formatElapsedDuration(elapsedMs)})`,
        });
        _globalAiJob = {
          ..._globalAiJob,
          running: false,
          finishedAt,
          stopped: wasStopped,
          errorMsg: err?.message || "Алдаа гарлаа",
          progress: _globalAiJob.progress
            ? { ..._globalAiJob.progress, logs: [...jobLogs] }
            : null,
          controller: null,
        };
        _emitJobState();
        throw err;
      }
    },
  });
}

let _resumeAttempted = false;
/**
 * Restore any interrupted translation jobs saved in localStorage across page reloads.
 */
export function resumePendingAiJobsIfAny({ tmdbApiKey = "", onCompleteToast } = {}) {
  if (_isTestRuntime || _resumeAttempted) return 0;
  _resumeAttempted = true;
  if (_globalAiJob.running || _aiJobQueue.length > 0) return 0;

  const saved = _readPendingJobsStorage();
  if (!Array.isArray(saved) || saved.length === 0) return 0;

  let resumedCount = 0;
  for (const job of saved) {
    if (!job || !job.tmdbId) continue;
    if (job.kind === "subtitles") {
      const doneSet = new Set(Array.isArray(job.completedSubKeys) ? job.completedSubKeys : []);
      const remainingTargets = Array.isArray(job.targets)
        ? job.targets.filter((t) => t && !doneSet.has(t.subKey))
        : [];
      if (Array.isArray(job.targets) && job.targets.length > 0 && remainingTargets.length === 0) {
        _removePendingJobStorage(job.id);
        continue;
      }
      resumedCount++;
      void startAiSubtitleJob({
        tmdbId: job.tmdbId,
        mediaType: job.mediaType,
        season: job.season,
        episode: job.episode,
        title: job.title,
        overview: job.overview,
        tmdbApiKey: tmdbApiKey || getApiKey(),
        force: Boolean(job.force),
        skipExisting: doneSet.size > 0 ? true : Boolean(job.skipExisting),
        autoTranslateMeta: Boolean(job.autoTranslateMeta),
        autoTranslateMainMeta: Boolean(job.autoTranslateMainMeta),
        autoTranslateEpisodeMeta: job.autoTranslateEpisodeMeta || null,
        forceMeta: Boolean(job.forceMeta),
        targets: remainingTargets.length > 0 ? remainingTargets : undefined,
        dedupeKey: job.id,
        queueIfBusy: true,
        onCompleteToast,
      });
    }
  }
  return resumedCount;
}

export async function startAiSubtitleJob(opts = {}) {
  const dedupeKey = opts?.dedupeKey || _buildSubtitleDedupeKey(opts);
  const resolvedMediaType =
    (opts?.item?.media_type || opts?.mediaType) === "tv" ? "tv" : "movie";
  const resolvedId = Number(opts?.item?.id ?? opts?.tmdbId);
  const seasonPart = opts?.season != null ? `_s${opts.season}` : "";
  const epPart = opts?.episode != null ? `e${opts.episode}` : "";
  const title =
    opts?.title || opts?.item?.title || opts?.item?.name || `#${resolvedId}`;
  const subKeys =
    Array.isArray(opts?.targets) && opts.targets.length > 0
      ? opts.targets.map(
          (t) =>
            t.subKey ||
            getSubKey(resolvedMediaType, resolvedId, t.season, t.episode),
        )
      : resolvedMediaType === "tv" && opts?.season != null && opts?.episode != null
        ? [getSubKey("tv", resolvedId, opts.season, opts.episode)]
        : resolvedMediaType === "movie" && resolvedId
          ? [getSubKey("movie", resolvedId)]
          : [];

  if (_globalAiJob.running || _startingSubtitleJob) {
    if (opts?.queueIfBusy) {
      const displayTitle =
        seasonPart && epPart
          ? `${title} S${opts.season}E${opts.episode}`
          : seasonPart
            ? `${title} (${opts.season}-р бүлэг)`
            : title;
      const promise = _enqueueQueueEntry({
        dedupeKey,
        priority: 2,
        jobKind: "subtitles",
        tmdbId: resolvedId,
        mediaType: resolvedMediaType,
        season: opts?.season != null ? Number(opts.season) : null,
        episode: opts?.episode != null ? Number(opts.episode) : null,
        subKeys,
        title: displayTitle,
        force: Boolean(opts?.force),
        runFn: () => _executeSubtitleGlobalJob({ ...opts, dedupeKey }),
      });
      return { queued: true, dedupeKey, promise };
    }
    return null;
  }
  _startingSubtitleJob = true;
  try {
    const res = await _executeSubtitleGlobalJob({ ...opts, dedupeKey });
    _startingSubtitleJob = false;
    if (_aiJobQueue.length > 0 && !_globalAiJob.stopped) {
      void _drainAiJobQueue();
    }
    return res;
  } finally {
    _startingSubtitleJob = false;
  }
}
