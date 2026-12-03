const { parseJsonBody, requireAdminUser, fetchWithTimeout } = require("../_shared/security");

const MODEL_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const RESILIENT_SERVER_FALLBACK_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.7-flash",
];
let _rrIndex = 0;
const _cooldownMap = new Map();

function parseKeys(raw) {
  if (!raw) return [];
  const seen = new Set();
  const out = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "").trim();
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
      for (const candidateModel of modelsToTry) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs < 3_000) break;
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        try {
          const gRes = await fetchWithTimeout(
            endpoint,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload.body || {}),
            },
            Math.min(perAttemptTimeoutMs, remainingMs),
          );
          const text = await gRes.text();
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
