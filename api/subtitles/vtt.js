const { createClient } = require("@supabase/supabase-js");

const VTT_DIALOGUE_START_RE = /^[-–—](?![-–—])\s*\S/;
const VTT_DIALOGUE_SLASH_RE =
  /(\s+\/\s*|([.!?…»"')\]])\/\s*)(?=[-–—](?![-–—])\s*[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[])/g;
const VTT_DIALOGUE_DASHED_RE =
  /([.!?…»"')\]\u2014]|--)\s+([-–—](?![-–—])\s*(?=[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[]))/g;
const VTT_DIALOGUE_PLAIN_RE =
  /([.!?…»"')\]\u2014]|--)\s+([-–](?![-–—])\s*(?=[А-ЯЁӨҮA-Z«"'(\[]))/g;
const VTT_DIALOGUE_PAD_RE = /^([-–—])(?=[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[])/;

function normalizeVttDialogueText(rawText = "") {
  if (!rawText) return "";
  const inputLines = String(rawText)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const outLines = [];
  for (const rawLine of inputLines) {
    const slashParts = rawLine
      .replace(VTT_DIALOGUE_SLASH_RE, (_m, _full, punct) =>
        punct ? `${punct}\n` : "\n",
      )
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    for (const part of slashParts) {
      const startsWithDash = VTT_DIALOGUE_START_RE.test(part);
      const splitPart = startsWithDash
        ? part.replace(VTT_DIALOGUE_DASHED_RE, "$1\n$2")
        : part.replace(VTT_DIALOGUE_PLAIN_RE, "$1\n$2");
      for (const s of splitPart.split("\n")) {
        const trimmed = s.trim();
        if (trimmed) outLines.push(trimmed);
      }
    }
  }

  const hasSpeakerTurnBreak = outLines.some(
    (l, idx) => idx > 0 && VTT_DIALOGUE_START_RE.test(l),
  );
  if (hasSpeakerTurnBreak) {
    return outLines
      .map((l) => l.replace(VTT_DIALOGUE_PAD_RE, "$1 "))
      .join("\n");
  }
  return outLines.join("\n");
}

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

  const formatted = normalized
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split("\n");
      const timeIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeIdx === -1) return block;
      const header = lines.slice(0, timeIdx + 1);
      const body = normalizeVttDialogueText(lines.slice(timeIdx + 1).join("\n"));
      return body ? `${header.join("\n")}\n${body}` : header.join("\n");
    })
    .join("\n\n");

  if (/^WEBVTT\b/i.test(formatted)) {
    return `${formatted}\n`;
  }
  return `WEBVTT\n\n${formatted}\n`;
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
