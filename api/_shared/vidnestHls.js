import crypto from "crypto";

const VIDNEST_SECRET = "K3p8vQ2mX9rL5wZ0fN7bG1sH4tJ6dC9_y8S3wM1nQ5pL2";
const VIDNEST_API_BASE = "https://new.vidnest.fun";

function makeNonce() {
  return crypto.randomBytes(16).toString("base64url");
}

async function decryptVidnestPayload(json) {
  if (!json || json.v !== 2 || !json.d || !json.n) {
    return json;
  }
  const keyHash = crypto
    .createHash("sha256")
    .update(`${json.n}|${VIDNEST_SECRET}`, "utf8")
    .digest();
  const raw = Buffer.from(String(json.d), "base64url");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const encrypted = raw.subarray(12, raw.length - 16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyHash, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString("utf8");
  try {
    return JSON.parse(decrypted);
  } catch {
    return null;
  }
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function resolveVidnestAnimeHls({
  anilistId,
  episode,
  dubMode = "sub",
} = {}) {
  const cleanId = Number(anilistId);
  const cleanEp = Number(episode);
  const lang = String(dubMode || "sub").toLowerCase() === "dub" ? "dub" : "sub";
  if (!Number.isFinite(cleanId) || cleanId <= 0 || !Number.isFinite(cleanEp) || cleanEp <= 0) {
    return { ok: false, error: "Invalid anilistId or episode" };
  }

  const candidates = [
    {
      path: `/hianime/anime/${cleanId}/${cleanEp}/${lang}/hd-2`,
      defaultReferer: "https://megaplay.buzz/",
    },
    {
      path: `/aniwave_hls/${cleanId}/${cleanEp}/${lang}`,
      defaultReferer: "https://play.echovideo.ru/",
    },
    {
      path: `/animehub/${cleanId}/${cleanEp}/${lang}`,
      defaultReferer: "https://megaplay.buzz/",
    },
  ];

  for (const cand of candidates) {
    const nonce = makeNonce();
    const url = `${VIDNEST_API_BASE}${cand.path}?_n=${encodeURIComponent(nonce)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          Origin: "https://vidnest.fun",
          Referer: "https://vidnest.fun/",
        },
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const rawJson = await res.json();
      const data = await decryptVidnestPayload(rawJson);
      const sources = data?.sources || data?.multiSrc || [];
      if (!Array.isArray(sources) || sources.length === 0) continue;

      const best =
        sources.find((s) => s?.server === "HD-2" && (s.url || s.file)) ||
        sources.find((s) => s?.quality === "HD" && (s.url || s.file)) ||
        sources.find((s) => s?.url || s?.file) ||
        sources[0];
      const streamUrl = String(best?.url || best?.file || "").trim();
      if (!streamUrl || !isSafeExternalUrl(streamUrl)) continue;

      const referer = String(best?.referer || cand.defaultReferer).trim();
      const m3u8Url = `/api/vidnest/m3u8?url=${encodeURIComponent(streamUrl)}&referer=${encodeURIComponent(referer)}`;
      return {
        ok: true,
        m3u8Url,
        rawM3u8Url: streamUrl,
        referer,
        intro: data?.intro || null,
        outro: data?.outro || null,
      };
    } catch {
      // try next candidate
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: "No Vidnest HLS stream found" };
}

export async function proxyVidnestM3u8({
  targetUrl,
  referer = "https://megaplay.buzz/",
} = {}) {
  const cleanUrl = String(targetUrl || "").trim();
  if (!isSafeExternalUrl(cleanUrl)) {
    return { ok: false, status: 400, error: "Invalid target URL" };
  }

  let refOrigin = "https://megaplay.buzz";
  let cleanReferer = "https://megaplay.buzz/";
  try {
    const parsedRef = new URL(String(referer || "https://megaplay.buzz/").trim());
    if (parsedRef.protocol === "https:" || parsedRef.protocol === "http:") {
      refOrigin = parsedRef.origin;
      cleanReferer = parsedRef.toString();
    }
  } catch {}

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(cleanUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:137.0) Gecko/20100101 Firefox/137.0",
        Accept: "*/*",
        "Accept-Language": "en-US,en;q=0.5",
        Origin: refOrigin,
        Referer: cleanReferer,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Upstream HTTP ${res.status}` };
    }
    const text = await res.text();
    if (!text || !text.includes("#EXTM3U")) {
      return { ok: false, status: 502, error: "Not a valid HLS playlist" };
    }

    const wrapM3u8Proxy = (absUrl) =>
      `/api/vidnest/m3u8?url=${encodeURIComponent(absUrl)}&referer=${encodeURIComponent(cleanReferer)}`;

    const rewritten = text
      .split(/\r?\n/)
      .filter((line) => !/^#EXT-X-MEDIA:.*TYPE=SUBTITLES/i.test(line.trim()))
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith("#")) {
          return line.replace(/URI="([^"]+)"/g, (_m, uriVal) => {
            try {
              const abs = new URL(uriVal, cleanUrl).toString();
              if (/\.m3u8(?:$|[?#])/i.test(abs)) {
                return `URI="${wrapM3u8Proxy(abs)}"`;
              }
              return `URI="${abs}"`;
            } catch {
              return _m;
            }
          });
        }
        try {
          const abs = new URL(trimmed, cleanUrl).toString();
          if (/\.m3u8(?:$|[?#])/i.test(abs)) {
            return wrapM3u8Proxy(abs);
          }
          return abs;
        } catch {
          return line;
        }
      })
      .join("\n");

    return { ok: true, content: rewritten };
  } catch (err) {
    return { ok: false, status: 502, error: err?.message || "Fetch error" };
  } finally {
    clearTimeout(timer);
  }
}
