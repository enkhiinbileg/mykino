const dns = require("dns").promises;
const net = require("net");

const OWNER_EMAILS = new Set(["artmongolian1@gmail.com"]);
const RATE_STORE = new Map();

function parseJsonBody(req) {
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body || "{}");
    } catch {
      return {};
    }
  }
  return req.body && typeof req.body === "object" ? req.body : {};
}

function getClientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "");
  if (fwd) return fwd.split(",")[0].trim();
  return String(req.socket?.remoteAddress || "unknown");
}

function checkRateLimit(bucketKey, maxRequests = 30, windowMs = 60_000) {
  const now = Date.now();
  const entry = RATE_STORE.get(bucketKey);
  if (!entry || now >= entry.resetAt) {
    RATE_STORE.set(bucketKey, { count: 1, resetAt: now + windowMs });
    if (RATE_STORE.size > 5000) {
      for (const [k, v] of RATE_STORE) {
        if (now >= v.resetAt) RATE_STORE.delete(k);
      }
    }
    return { allowed: true, remaining: maxRequests - 1 };
  }
  if (entry.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  entry.count += 1;
  return { allowed: true, remaining: maxRequests - entry.count };
}

const DEFAULT_SUPABASE_URL = "https://lbyvrpbvgfpffjrioppf.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY =
  "sb_publishable_2y9oHEzEJ1STAblWsUz_zg_VKMFI1K4";

function getSupabaseServerConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL
  )
    .trim()
    .replace(/\/+$/, "");
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_ANON_KEY
  ).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return { url, anonKey, serviceRoleKey };
}

async function requireAdminUser(req, res, rateLimitOpts = { max: 40, windowMs: 60_000 }) {
  const { url, anonKey, serviceRoleKey } = getSupabaseServerConfig();
  const authHeader = String(req.headers.authorization || "");
  if (!authHeader.startsWith("Bearer ")) {
    res.status(401).json({ ok: false, error: { message: "Нэвтрэх шаардлагатай." } });
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token || !url || !(serviceRoleKey || anonKey)) {
    res.status(401).json({ ok: false, error: { message: "Серверийн баталгаажуулалт хийгдээгүй байна." } });
    return null;
  }

  const apiKey = serviceRoleKey || anonKey;
  let user = null;
  try {
    const userRes = await fetch(`${url}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: apiKey,
      },
    });
    if (!userRes.ok) {
      res.status(401).json({ ok: false, error: { message: "Хүчингүй нэвтрэлт (Session дууссан)." } });
      return null;
    }
    user = await userRes.json();
  } catch {
    res.status(502).json({ ok: false, error: { message: "Auth сервертэй холбогдож чадсангүй." } });
    return null;
  }

  if (!user?.id) {
    res.status(401).json({ ok: false, error: { message: "Хэрэглэгч баталгаажсангүй." } });
    return null;
  }

  const email = String(user.email || "").trim().toLowerCase();
  let isAdmin = OWNER_EMAILS.has(email);

  if (!isAdmin) {
    try {
      const profRes = await fetch(
        `${url}/rest/v1/streambert_profiles?id=eq.${encodeURIComponent(user.id)}&select=is_admin`,
        {
          headers: {
            Authorization: serviceRoleKey ? `Bearer ${serviceRoleKey}` : `Bearer ${token}`,
            apikey: apiKey,
          },
        },
      );
      if (profRes.ok) {
        const rows = await profRes.json();
        isAdmin = Boolean(Array.isArray(rows) && rows[0]?.is_admin);
      }
    } catch {}
  }

  if (!isAdmin) {
    res.status(403).json({ ok: false, error: { message: "Зөвхөн админ эрхтэй хэрэглэгч ашиглах боломжтой." } });
    return null;
  }

  const rlKey = `${req.url || "api"}:${user.id}:${getClientIp(req)}`;
  const rl = checkRateLimit(rlKey, rateLimitOpts.max, rateLimitOpts.windowMs);
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    res.status(429).json({
      ok: false,
      error: { message: `Хэт олон хүсэлт илгээлээ. ${rl.retryAfterSec} сек дараа оролдоно уу.` },
    });
    return null;
  }

  return user;
}

function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || "").replace(/^::ffff:/i, "").toLowerCase();
  const ver = net.isIP(ip);
  if (!ver) return true;

  if (ver === 4) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  // IPv6 loopback, unspecified, ULA (fc00::/7), link-local (fe80::/10)
  if (ip === "::1" || ip === "::" || ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) {
    return true;
  }
  return false;
}

async function assertSafeExternalUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new Error("Invalid URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Unsupported protocol");
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !bareHost ||
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".internal") ||
    bareHost.endsWith(".local")
  ) {
    throw new Error("Forbidden host");
  }

  if (net.isIP(bareHost)) {
    if (isPrivateOrReservedIp(bareHost)) throw new Error("Forbidden IP");
    return parsed;
  }

  const records = await dns.lookup(bareHost, { all: true });
  if (!records || records.length === 0) {
    throw new Error("Host resolution failed");
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error("Forbidden resolved IP");
    }
  }
  return parsed;
}

async function safeFetchExternal(rawUrl, options = {}, maxRedirects = 3) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = await assertSafeExternalUrl(currentUrl);
    const res = await fetch(parsed.toString(), {
      ...options,
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc || hop === maxRedirects) {
        throw new Error("Unsafe or excessive redirects");
      }
      currentUrl = new URL(loc, parsed).toString();
      continue;
    }
    return res;
  }
  throw new Error("Redirect limit exceeded");
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  parseJsonBody,
  checkRateLimit,
  requireAdminUser,
  assertSafeExternalUrl,
  safeFetchExternal,
  fetchWithTimeout,
  getSupabaseServerConfig,
};
