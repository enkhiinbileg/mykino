const { createClient } = require("@supabase/supabase-js");

function convertSrtToWebVtt(rawText = "") {
  const clean = String(rawText || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (!clean || !clean.includes("-->")) {
    return "WEBVTT\n\n";
  }

  const normalized = clean
    // Convert SRT comma milliseconds (00:01:23,456) to WebVTT dot milliseconds (00:01:23.456)
    .replace(
      /(\d{1,2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}),(\d{3})/g,
      (_m, s1, ms1, s2, ms2) => {
        const pad = (t) => (t.length === 7 ? `0${t}` : t);
        return `${pad(s1)}.${ms1} --> ${pad(s2)}.${ms2}`;
      },
    )
    // Also pad single-digit hour dot timestamps (0:01:23.456 -> 00:01:23.456)
    .replace(
      /(^|\n)(\d):(\d{2}:\d{2}\.\d{3})\s*-->\s*(\d):(\d{2}:\d{2}\.\d{3})/g,
      "$10$2:$3 --> 0$4:$5",
    )
    // Strip ASS/SSA inline formatting tags like {\an8}
    .replace(/\{\\[^}]+\}/g, "");

  if (/^WEBVTT\b/i.test(normalized)) {
    return `${normalized}\n`;
  }
  return `WEBVTT\n\n${normalized}\n`;
}

async function handleSubtitleVtt(req, res, envSource = process.env) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "GET") {
    return res.status(405).end("Method Not Allowed");
  }

  const parsedUrl = new URL(req.url || "/", "http://localhost");
  const key = String(req.query?.key || parsedUrl.searchParams.get("key") || "").trim();
  if (!key || !/^[a-zA-Z0-9_-]{1,120}$/.test(key)) {
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    return res.status(400).end("WEBVTT\n\n");
  }

  const supabaseUrl = String(
    envSource.VITE_SUPABASE_URL ||
      envSource.SUPABASE_URL ||
      "https://lbyvrpbvgfpffjrioppf.supabase.co",
  )
    .trim()
    .replace(/\/+$/, "");
  const supabaseKey = String(
    envSource.SUPABASE_SERVICE_ROLE_KEY ||
      envSource.VITE_SUPABASE_ANON_KEY ||
      envSource.SUPABASE_ANON_KEY ||
      "sb_publishable_2y9oHEzEJ1STAblWsUz_zg_VKMFI1K4",
  ).trim();

  try {
    const db = createClient(supabaseUrl, supabaseKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await db
      .from("streambert_subtitles")
      .select("srt_content, srt_url")
      .eq("sub_key", key)
      .maybeSingle();

    if (error || !data) {
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=30");
      return res.status(404).end("WEBVTT\n\n");
    }

    let rawSrt = String(data.srt_content || "");
    if (!rawSrt.includes("-->") && data.srt_url && /^https?:\/\//i.test(data.srt_url)) {
      try {
        const subRes = await fetch(data.srt_url);
        if (subRes.ok) {
          rawSrt = await subRes.text();
        }
      } catch {}
    }

    const vtt = convertSrtToWebVtt(rawSrt);
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.status(200).end(vtt);
  } catch {
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    return res.status(500).end("WEBVTT\n\n");
  }
}

module.exports = handleSubtitleVtt;
module.exports.convertSrtToWebVtt = convertSrtToWebVtt;
module.exports.handleSubtitleVtt = handleSubtitleVtt;
