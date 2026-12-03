const { parseJsonBody, requireAdminUser, fetchWithTimeout } = require("../_shared/security");

const MODEL_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const RESILIENT_SERVER_FALLBACK_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.7-flash",
];
const DEFAULT_SAFETY_SETTINGS = [
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
];
let _rrIndex = 0;
const _cooldownMap = new Map();

function parseKeys(raw) {
  if (!raw) return [];
  const seen = new Set();
  const out = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const clean = line
      .replace(/#.*$/, "")
      .trim()
      .replace(/^(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=\s*/i, "")
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!clean) continue;
    for (const part of clean.split(/[,;\s]+/)) {
      const k = part.trim().replace(/^["']|["']$/g, "");
      if (k.length >= 10 && !seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
  }
  return out;
}

function prepareBodyForModel(rawBody = {}, candidateModel = "", isImageModel = false) {
  const cleanModel = String(candidateModel || "").toLowerCase();
  const baseGenCfg = { ...(rawBody?.generationConfig || {}) };
  const nextBody = {
    ...(rawBody || {}),
    generationConfig: baseGenCfg,
  };

  if (!isImageModel && !Array.isArray(nextBody.safetySettings)) {
    nextBody.safetySettings = DEFAULT_SAFETY_SETTINGS;
  }

  if (isImageModel || !/^gemini-[34]/i.test(cleanModel)) {
    delete baseGenCfg.thinkingConfig;
    return nextBody;
  }

  if (baseGenCfg.thinkingConfig?.thinkingLevel) {
    const lvl = String(baseGenCfg.thinkingConfig.thinkingLevel).toLowerCase();
    const safeLevel =
      lvl === "minimal" &&
      (cleanModel.includes("3.8") ||
        cleanModel.includes("3.7") ||
        cleanModel.includes("3.6"))
        ? "low"
        : lvl;
    baseGenCfg.thinkingConfig = {
      ...baseGenCfg.thinkingConfig,
      thinkingLevel: safeLevel,
    };
  }
  return nextBody;
}

function isInvalidApiKeyResponse(status, text = "") {
  if (status === 401 || status === 403) return true;
  if (status === 400) {
    return /api\s*key|api_key_invalid|invalid_api_key/i.test(String(text || ""));
  }
  return false;
}

function getOrderedKeys(keys) {
  const n = keys.length;
  if (n === 0) return [];
  const now = Date.now();
  const ready = [];
  const cooling = [];
  for (let i = 0; i < n; i++) {
    const k = keys[(_rrIndex + i) % n];
    const until = _cooldownMap.get(k) || 0;
    if (until <= now) ready.push(k);
    else cooling.push({ k, until });
  }
  _rrIndex = (_rrIndex + 1) % n;
  cooling.sort((a, b) => a.until - b.until);
  return [...ready, ...cooling.map((c) => c.k)];
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }

  const admin = await requireAdminUser(req, res, { max: 45, windowMs: 60_000 });
  if (!admin) return;

  try {
    const payload = parseJsonBody(req);
    const clientKeys = parseKeys(payload.apiKey || "");
    const serverKeys = parseKeys(
      [
        process.env.GEMINI_API_KEYS,
        process.env.GEMINI_API_KEY,
        process.env.VITE_GEMINI_API_KEYS,
        process.env.VITE_GEMINI_API_KEY,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    const allKeys = clientKeys.length > 0 ? clientKeys : serverKeys;

    const LEGACY_MODEL_UPGRADES = {
      "gemini-2.5-flash": "gemini-3.8-flash",
      "gemini-2.5-flash-lite": "gemini-3.8-flash",
      "gemini-2.5-pro": "gemini-3.8-flash",
      "gemini-2.0-flash": "gemini-3.8-flash",
    };
    const requestedModel = String(payload.model || "gemini-3.8-flash").trim();
    const rawModel = LEGACY_MODEL_UPGRADES[requestedModel] || requestedModel;
    if (!MODEL_NAME_RE.test(rawModel)) {
      return res.status(400).json({ error: { message: "Invalid Gemini model name" } });
    }

    if (allKeys.length === 0) {
      return res.status(400).json({
        error: { message: "Gemini API Key тохируулаагүй байна." },
      });
    }

    const isImageModel =
      rawModel.includes("image") ||
      (Array.isArray(payload.body?.generationConfig?.responseModalities) &&
        payload.body.generationConfig.responseModalities.includes("IMAGE"));
    const candidates = getOrderedKeys(allKeys);
    const modelsToTry = isImageModel
      ? [rawModel]
      : [
          rawModel,
          ...RESILIENT_SERVER_FALLBACK_MODELS.filter((m) => m !== rawModel),
        ];
    const perAttemptTimeoutMs = isImageModel ? 42_000 : 18_000;
    const deadlineAt = Date.now() + 50_000;
    let lastStatus = 500;
    let lastText = "{}";

    for (const apiKey of candidates) {
      if (Date.now() >= deadlineAt) break;
      let keyErrorStatus = 0;
      let keyInvalid = false;
      for (const candidateModel of modelsToTry) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs < 3_000) break;
        const attemptTimeoutMs = Math.min(perAttemptTimeoutMs, remainingMs);
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const preparedBody = prepareBodyForModel(
          payload.body || {},
          candidateModel,
          isImageModel,
        );
        try {
          let gRes = await fetchWithTimeout(
            endpoint,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(preparedBody),
            },
            attemptTimeoutMs,
          );
          let text = await gRes.text();

          // If a fallback model rejects thinkingConfig with HTTP 400, retry once without thinkingConfig
          if (
            gRes.status === 400 &&
            preparedBody?.generationConfig?.thinkingConfig &&
            /thinking/i.test(text)
          ) {
            const strippedGen = { ...(preparedBody.generationConfig || {}) };
            delete strippedGen.thinkingConfig;
            const retryRemaining = deadlineAt - Date.now();
            if (retryRemaining >= 3_000) {
              gRes = await fetchWithTimeout(
                endpoint,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    ...preparedBody,
                    generationConfig: strippedGen,
                  }),
                },
                Math.min(perAttemptTimeoutMs, retryRemaining),
              );
              text = await gRes.text();
            }
          }

          lastStatus = gRes.status;
          lastText = text;

          if (gRes.ok) {
            _cooldownMap.delete(apiKey);
            res.status(gRes.status).setHeader("Content-Type", "application/json; charset=utf-8");
            return res.send(text);
          }

          if (gRes.status === 503 || gRes.status === 404) {
            // Model unavailable/overloaded -> try next fallback model before switching keys
            continue;
          }

          if (isInvalidApiKeyResponse(gRes.status, text)) {
            keyInvalid = true;
            keyErrorStatus = gRes.status;
            break;
          }

          keyErrorStatus = gRes.status;
          break;
        } catch (fetchErr) {
          const isTimeout = fetchErr?.name === "AbortError";
          lastStatus = isTimeout ? 504 : 502;
          lastText = JSON.stringify({
            error: {
              message: isTimeout
                ? `${candidateModel} timeout (${Math.round(attemptTimeoutMs / 1000)}s)`
                : fetchErr?.message || "Gemini network error",
            },
          });
          continue;
        }
      }

      if (
        keyInvalid ||
        keyErrorStatus === 429 ||
        keyErrorStatus === 401 ||
        keyErrorStatus === 402 ||
        keyErrorStatus === 403
      ) {
        _cooldownMap.set(apiKey, Date.now() + 60_000);
        continue;
      }
      if (lastStatus === 503 || lastStatus === 504 || lastStatus === 502) {
        // Rotate to next key without putting key into 60s cooldown on transient model overload
        continue;
      }
      break;
    }

    res.status(lastStatus).setHeader("Content-Type", "application/json; charset=utf-8");
    return res.send(lastText);
  } catch (err) {
    return res.status(500).json({ error: { message: err.message } });
  }
};

module.exports._parseKeys = parseKeys;
module.exports._prepareBodyForModel = prepareBodyForModel;
module.exports._isInvalidApiKeyResponse = isInvalidApiKeyResponse;
