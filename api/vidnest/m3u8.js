import { proxyVidnestM3u8 } from "../_shared/vidnestHls.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "GET") {
    return res.status(405).end("Method Not Allowed");
  }

  const { url, referer } = req.query || {};
  const result = await proxyVidnestM3u8({ targetUrl: url, referer });
  if (!result.ok) {
    return res.status(result.status || 502).end(result.error || "Proxy error");
  }
  res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=120");
  return res.status(200).end(result.content);
}
