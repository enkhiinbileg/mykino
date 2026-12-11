const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

function isAssText(raw = "") {
  const s = String(raw || "");
  return /\[Events\]/i.test(s) && /^Dialogue:\s*/im.test(s) && !s.includes("-->");
}

function formatServerSrtTs(sec) {
  const totalMs = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${String(ms).padStart(3, "0")}`;
}

function parseServerAssTs(raw = "") {
  const m = String(raw || "")
    .trim()
    .match(/^(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})$/);
  if (!m) return 0;
  const frac =
    m[4].length === 2
      ? Number(m[4]) / 100
      : m[4].length === 1
        ? Number(m[4]) / 10
        : Number(m[4]) / 1000;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + frac;
}

function convertAssToSrtServer(assText = "") {
  const lines = String(assText || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n");
  let inEvents = false;
  let cols = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
  const cues = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^\[Events\]/i.test(line)) {
      inEvents = true;
      continue;
    }
    if (/^\[[^\]]+\]$/.test(line)) {
      inEvents = false;
      continue;
    }
    if (!inEvents) continue;
    if (/^Format:/i.test(line)) {
      cols = line.slice(7).split(",").map((c) => c.trim().toLowerCase());
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;
    const body = line.slice(9).trim();
    const textCol = Math.max(cols.indexOf("text"), cols.length - 1);
    const parts = [];
    let cursor = 0;
    for (let i = 0; i < textCol; i++) {
      const comma = body.indexOf(",", cursor);
      if (comma === -1) break;
      parts.push(body.slice(cursor, comma).trim());
      cursor = comma + 1;
    }
    parts.push(body.slice(cursor));
    const startSec = parseServerAssTs(parts[Math.max(0, cols.indexOf("start"))] || parts[1]);
    const endSec = parseServerAssTs(parts[Math.max(1, cols.indexOf("end"))] || parts[2]);
    let text = String(parts[parts.length - 1] || "");
    if (/\{\\[^}]*\\?p[1-9]\b[^}]*\}/i.test(text)) continue;
    const isTop = /\{\\[^}]*\\?an[789]\b[^}]*\}/i.test(text);
    text = text
      .replace(/\\N|\\n/g, "\n")
      .replace(/\\h/g, " ")
      .replace(/\{\\i1\}/gi, "<i>")
      .replace(/\{\\i0\}/gi, "</i>")
      .replace(/\{\\b1\}/gi, "<b>")
      .replace(/\{\\b0\}/gi, "</b>")
      .replace(/\{\\u1\}/gi, "<u>")
      .replace(/\{\\u0\}/gi, "</u>")
      .replace(/\{\\[^}]+\}/g, "")
      .trim();
    if (!text || endSec < startSec) continue;
    cues.push({
      startSec,
      endSec,
      text: isTop ? `{\\an8}${text}` : text,
    });
  }
  cues.sort((a, b) => a.startSec - b.startSec);
  return cues
    .map(
      (c, i) =>
        `${i + 1}\n${formatServerSrtTs(c.startSec)} --> ${formatServerSrtTs(c.endSec)}\n${c.text}`,
    )
    .join("\n\n");
}

function sanitizeVttInlineMarkup(raw = "") {
  return String(raw || "")
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/\{\\i1\}/gi, "<i>")
    .replace(/\{\\i0\}/gi, "</i>")
    .replace(/\{\\b1\}/gi, "<b>")
    .replace(/\{\\b0\}/gi, "</b>")
    .replace(/\{\\u1\}/gi, "<u>")
    .replace(/\{\\u0\}/gi, "</u>")
    .replace(/\{\\[^}]+\}/g, "")
    .replace(/<(?!\/?(?:i|b|u)\b)[^>]+>/gi, "");
}

const VTT_DIALOGUE_START_RE = /^[-–—](?![-–—])\s*\S/;
const VTT_DIALOGUE_SLASH_RE =
  /(\s+\/\s*|([.!?…»"')\]])\/\s*)(?=[-–—](?![-–—])\s*[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[])/g;
const VTT_DIALOGUE_DASHED_RE =
  /([.!?…»"')\]\u2014]|--)\s+([-–—](?![-–—])\s*(?=[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[]))/g;
const VTT_DIALOGUE_PLAIN_RE =
  /([.!?…»"')\]\u2014]|--)\s+([-–](?![-–—])\s*(?=[А-ЯЁӨҮA-Z«"'(\[]))/g;
const VTT_DIALOGUE_PAD_RE = /^([-–—])(?=[А-ЯЁӨҮа-яёөүA-Za-z«"'(\[])/;
const VTT_SENTENCE_END_PUNCT_RE = /[.!?…»"')\]\u2014]$/;
const VTT_UPPER_START_RE = /^[«"'(\[]?[А-ЯЁӨҮA-Z]/;
const VTT_SPEAKER_LABEL_RE =
  /^[А-ЯЁӨҮA-Z][а-яёөүa-zА-ЯЁӨҮA-Z-]{1,18}:\s+\S/;
const VTT_NAMEPLATE_LINE_RE =
  /^[А-ЯЁӨҮA-Z][а-яёөүa-z-]+(?:\s+[А-ЯЁӨҮA-Z][а-яёөүa-z-]+){1,2}$/;
const VTT_TIMECARD_LINE_RE =
  /^[А-ЯЁӨҮ0-9][а-яёөүА-ЯЁӨҮ0-9-]*(?:\s+[а-яёөүА-ЯЁӨҮ0-9-]+){0,3}\s+(?:өмнө|дараа|хойно)[.…!]*$/i;
const VTT_EPISODE_HEADER_RE = /^(?:№\s*\d+[.)\s]|Бүлэг\s+\d+|Анги\s+\d+)/i;
const VTT_LOWER_START_RE = /^[«"'(\[]?[а-яёөүa-z]/;

function isTopVttCaptionText(text) {
  const clean = String(text || "").trim();
  if (!clean || clean.includes("\n")) return false;
  if (VTT_NAMEPLATE_LINE_RE.test(clean)) return true;
  if (VTT_TIMECARD_LINE_RE.test(clean)) return true;
  if (VTT_EPISODE_HEADER_RE.test(clean)) return true;
  const upperCount = (clean.match(/[А-ЯЁӨҮA-Z]/g) || []).length;
  const lowerCount = (clean.match(/[а-яёөүa-z]/g) || []).length;
  return upperCount >= 4 && lowerCount === 0;
}

function parseVttTimestampSec(ts) {
  const clean = String(ts || "").trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 3) {
    return (
      (parseFloat(parts[0]) || 0) * 3600 +
      (parseFloat(parts[1]) || 0) * 60 +
      (parseFloat(parts[2]) || 0)
    );
  }
  if (parts.length === 2) {
    return (parseFloat(parts[0]) || 0) * 60 + (parseFloat(parts[1]) || 0);
  }
  return 0;
}

function isSeparateVttTurnLine(prevLine, nextLine) {
  if (!prevLine || !nextLine) return false;
  if (VTT_DIALOGUE_START_RE.test(nextLine)) return true;
  if (VTT_SPEAKER_LABEL_RE.test(nextLine)) return true;
  if (VTT_SENTENCE_END_PUNCT_RE.test(prevLine) && VTT_UPPER_START_RE.test(nextLine)) {
    return true;
  }
  if (
    (VTT_NAMEPLATE_LINE_RE.test(prevLine) || VTT_TIMECARD_LINE_RE.test(prevLine)) &&
    VTT_UPPER_START_RE.test(nextLine)
  ) {
    return true;
  }
  return false;
}

function splitVttSpeakerTurns(rawText = "") {
  const normalized = normalizeVttDialogueText(rawText);
  if (!normalized) return [];
  const lines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) return lines.length ? [lines[0]] : [];
  const turns = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    if (isSeparateVttTurnLine(lines[i - 1], lines[i])) {
      turns.push(lines[i]);
    } else {
      turns[turns.length - 1] += `\n${lines[i]}`;
    }
  }
  return turns;
}

const VTT_DEFAULT_BOTTOM_LINE = 84;
const VTT_FONT_STACKS = {
  display: "'Oswald', 'Inter', 'Noto Sans', sans-serif",
  sans: "'Inter', 'Noto Sans', system-ui, sans-serif",
  rounded: "'Nunito', 'SF Pro Rounded', ui-rounded, 'Noto Sans', system-ui, sans-serif",
  serif: "Georgia, 'Noto Serif', 'Times New Roman', serif",
};

function withVttTopPosition(timeLine) {
  if (/\bline:/i.test(timeLine)) return timeLine;
  return `${timeLine.trim()} line:8%`;
}

function withVttBottomPosition(timeLine, bottomLinePct) {
  if (bottomLinePct == null || !Number.isFinite(Number(bottomLinePct))) {
    return timeLine;
  }
  if (/\bline:/i.test(timeLine)) return timeLine;
  const pct = Math.max(60, Math.min(90, Math.round(Number(bottomLinePct))));
  return `${timeLine.trim()} line:${pct}%`;
}

function buildWebVttStyleBlock(cueStyle = null) {
  if (!cueStyle || typeof cueStyle !== "object") return "";
  const rawColor = String(cueStyle.color || "#ffffff").trim();
  const normalizedColor = /^#?[0-9a-f]{6}$/i.test(rawColor)
    ? rawColor.startsWith("#")
      ? rawColor.toLowerCase()
      : `#${rawColor.toLowerCase()}`
    : "#ffffff";
  const bgPct = Math.max(0, Math.min(100, Number(cueStyle.bgOpacity ?? 0) || 0));
  const opacity = bgPct / 100;
  const fontId = Object.prototype.hasOwnProperty.call(
    VTT_FONT_STACKS,
    String(cueStyle.fontFamily || "display"),
  )
    ? String(cueStyle.fontFamily || "display")
    : "display";
  const fontCss = VTT_FONT_STACKS[fontId];
  const edge = ["outline", "shadow", "none"].includes(cueStyle.edgeStyle)
    ? cueStyle.edgeStyle
    : "outline";
  const shadowCss =
    edge === "none"
      ? "none"
      : edge === "shadow"
        ? "0 1px 3px rgba(0, 0, 0, 0.96), 0 2px 8px rgba(0, 0, 0, 0.84), 0 0 14px rgba(0, 0, 0, 0.5)"
        : "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 1px 2px #000, 0 -1px 2px #000, 1px 0 2px #000, -1px 0 2px #000, 1px 1px 2px #000, -1px -1px 2px #000, 1px -1px 2px #000, -1px 1px 2px #000, 0 3px 8px rgba(0, 0, 0, 0.85)";
  const sizePct =
    cueStyle.fontSize === "sm"
      ? "88%"
      : cueStyle.fontSize === "lg"
        ? "116%"
        : cueStyle.fontSize === "xl"
          ? "134%"
          : "100%";
  const bgLines =
    opacity <= 0.02
      ? ["  background-color: rgba(6, 6, 10, 0.00);"]
      : [`  background-color: rgba(6, 6, 10, ${opacity.toFixed(2)});`];

  return [
    "STYLE",
    "::cue {",
    `  color: ${normalizedColor};`,
    ...bgLines,
    `  font-family: ${fontCss};`,
    "  font-weight: 600;",
    `  font-size: ${sizePct};`,
    `  text-shadow: ${shadowCss};`,
    "}",
  ].join("\n");
}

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

function formatServerVttTs(sec) {
  const totalMs = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}.${String(ms).padStart(3, "0")}`;
}

const VTT_TS_LINE_RE =
  /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?(?:\s|$)/;
const VTT_PURE_INDEX_RE = /^\s*\d+\s*$/;
const VTT_PLACEHOLDER_RE =
  /^(?:\[(?:\.{2,}|…+|эх хадмал тодорхойгүй|unclear|inaudible|missing|\?+)\]|\?+)$/i;

function splitRawVttBlocks(normalizedText = "") {
  const lines = String(normalizedText || "").split("\n");
  const tsIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (VTT_TS_LINE_RE.test(lines[i])) tsIndices.push(i);
  }
  if (tsIndices.length === 0) return [];
  const blockStarts = tsIndices.map((tsIdx, k) => {
    if (tsIdx === 0) return 0;
    if (!VTT_PURE_INDEX_RE.test(lines[tsIdx - 1])) return tsIdx;
    if (k === 0) return tsIdx - 1;
    if (tsIdx - 1 > tsIndices[k - 1] + 1) return tsIdx - 1;
    return tsIdx;
  });
  const out = [];
  for (let k = 0; k < tsIndices.length; k++) {
    const startIdx = blockStarts[k];
    const endIdx = k + 1 < tsIndices.length ? blockStarts[k + 1] : lines.length;
    const slice = lines.slice(startIdx, endIdx);
    while (slice.length > 0 && !slice[slice.length - 1].trim()) slice.pop();
    if (slice.length > 0) out.push(slice.join("\n"));
  }
  return out;
}

function computeVttStretchedLeadIns(parsedBlocks = []) {
  const recs = new Map();
  if (parsedBlocks.length < 2) return recs;
  let zeroGap = 0;
  let stretchedCount = 0;
  const meta = parsedBlocks.map((b, i) => {
    const plain = String(b.sanitizedBody || "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const dur = Math.max(0, b.endSec - b.startSec);
    const cps = dur > 0 ? plain.length / dur : 999;
    const naturalDur =
      !plain || VTT_PLACEHOLDER_RE.test(plain)
        ? 2.5
        : Math.min(7.0, Math.max(2.8, Math.round((plain.length / 9.5 + 1.6) * 10) / 10));
    const lines = String(b.sanitizedBody || "")
      .replace(/<[^>]+>/g, "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const protectedCue =
      !plain ||
      /[♪♫]/.test(plain) ||
      (lines.length >= 2 && lines.filter((l) => VTT_DIALOGUE_START_RE.test(l)).length >= 2);
    if (i > 0 && Math.abs(b.startSec - parsedBlocks[i - 1].endSec) <= 0.05) zeroGap++;
    if (!protectedCue && dur >= 8.0 && cps < 4.8 && dur > naturalDur * 1.6) stretchedCount++;
    return { start: b.startSec, end: b.endSec, dur, cps, naturalDur, protectedCue };
  });
  const zeroRatio = zeroGap / Math.max(1, parsedBlocks.length - 1);
  const isAsrChained = parsedBlocks.length >= 10 && zeroRatio >= 0.65 && stretchedCount >= 3;

  for (let i = 0; i < meta.length; i++) {
    const m = meta[i];
    if (m.protectedCue) continue;
    const isOpening =
      i === 0 && m.start <= 1.5 && m.dur >= 12.0 && m.cps < 5.0 && m.dur > m.naturalDur * 2.0;
    const gapBefore = i > 0 ? m.start - meta[i - 1].end : 0;
    const isChained =
      isAsrChained &&
      m.dur >= 8.0 &&
      m.cps < 4.8 &&
      m.dur > m.naturalDur * 1.6 &&
      (i === 0 || gapBefore <= 0.15 || m.dur >= 11.0);
    if (isOpening || isChained) {
      const nextStart = Math.min(
        m.end - 1.2,
        Math.max(m.start, Math.round((m.end - m.naturalDur) * 1000) / 1000),
      );
      if (nextStart - m.start >= 2.0) {
        recs.set(i, nextStart);
      }
    }
  }
  return recs;
}

function convertSrtToWebVtt(rawText = "", options = {}) {
  const bottomLine =
    options && options.bottomLine != null && Number.isFinite(Number(options.bottomLine))
      ? Math.max(60, Math.min(90, Math.round(Number(options.bottomLine))))
      : null;
  const styleBlock = buildWebVttStyleBlock(options?.cueStyle || null);
  const sourceText = isAssText(rawText)
    ? convertAssToSrtServer(rawText)
    : rawText;
  const clean = String(sourceText || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (!clean || !clean.includes("-->")) {
    return "WEBVTT\n\n";
  }

  const normalized = clean
    .replace(/^WEBVTT[^\n]*\n+/i, "")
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
    );

  const rawBlocks = splitRawVttBlocks(normalized);
  const parsedCueEntries = [];
  for (const block of rawBlocks) {
    const lines = block.split("\n");
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    const prefixLines = lines.slice(0, timeIdx);
    const timeLine = lines[timeIdx];
    const [startRaw, endRaw] = timeLine.split("-->");
    const startSec = parseVttTimestampSec(startRaw);
    const endRest = String(endRaw || "").trim();
    const endSec = parseVttTimestampSec(endRest.split(/\s+/)[0]);
    const rawCueBody = lines.slice(timeIdx + 1).join("\n");
    const hasExplicitTopAlign = /\{\\[^}]*\\?an[789]\b[^}]*\}/i.test(rawCueBody);
    const sanitizedBody = sanitizeVttInlineMarkup(rawCueBody);
    parsedCueEntries.push({
      lines,
      timeIdx,
      prefixLines,
      timeLine,
      endRest,
      startSec,
      endSec,
      hasExplicitTopAlign,
      sanitizedBody,
    });
  }

  const stretchedLeadIns = computeVttStretchedLeadIns(parsedCueEntries);
  const outBlocks = [];
  let activeBottom = null;

  for (let idx = 0; idx < parsedCueEntries.length; idx++) {
    const entry = parsedCueEntries[idx];
    let { prefixLines, timeLine, startSec, endSec, hasExplicitTopAlign, sanitizedBody } = entry;
    const trimmedStart = stretchedLeadIns.get(idx);
    if (trimmedStart !== undefined && trimmedStart > startSec) {
      startSec = trimmedStart;
      timeLine = `${formatServerVttTs(startSec)} --> ${entry.endRest}`;
    }
    const turns = splitVttSpeakerTurns(sanitizedBody);

    if (turns.length === 0) {
      outBlocks.push(entry.lines.slice(0, entry.timeIdx + 1).join("\n"));
      continue;
    }

    if (turns.length >= 2) {
      const splitAt = Math.ceil(turns.length / 2);
      const firstText = turns.slice(0, splitAt).join("\n");
      const secondText = turns.slice(splitAt).join("\n");
      const firstBelongsTop =
        (isTopVttCaptionText(firstText) && !isTopVttCaptionText(secondText)) ||
        (VTT_LOWER_START_RE.test(firstText) && VTT_UPPER_START_RE.test(secondText));
      const topText = firstBelongsTop ? firstText : secondText;
      const bottomText = firstBelongsTop ? secondText : firstText;
      const topCue = `${withVttTopPosition(timeLine)}\n${topText}`;
      const bottomTimeLine = withVttBottomPosition(timeLine, bottomLine);
      const bottomCue =
        prefixLines.length > 0
          ? `${prefixLines.join("\n")}\n${bottomTimeLine}\n${bottomText}`
          : `${bottomTimeLine}\n${bottomText}`;
      outBlocks.push(bottomCue, topCue);
      activeBottom = {
        outIndex: outBlocks.length - 2,
        startSec,
        endSec,
        text: bottomText,
        prefixLines,
        timeLine,
      };
      continue;
    }

    const cueText = turns[0];
    const curIsCaption = isTopVttCaptionText(cueText);
    const overlapsActiveBottom =
      activeBottom && activeBottom.endSec - startSec > 0.08;

    let placeOnTop = hasExplicitTopAlign;
    if (!placeOnTop && overlapsActiveBottom) {
      const prevIsCaption = isTopVttCaptionText(activeBottom.text);
      const prevLen = activeBottom.text.replace(/\s+/g, " ").trim().length;
      const curLen = cueText.replace(/\s+/g, " ").trim().length;
      const prevDur = Math.max(0.1, activeBottom.endSec - activeBottom.startSec);
      const curDur = Math.max(0.1, endSec - startSec);
      const overlapTail = activeBottom.endSec - startSec;
      const curTakesBottom =
        !curIsCaption &&
        (prevIsCaption ||
          (curLen >= prevLen * 1.6 && curDur >= prevDur * 0.8) ||
          (curDur >= prevDur * 1.45 && curLen >= prevLen * 1.1) ||
          (overlapTail <= 0.6 && endSec > activeBottom.endSec + 0.5 && curLen >= prevLen * 0.8));

      if (curTakesBottom) {
        // Move the previous short/caption cue to TOP and place the main cue at BOTTOM
        const prevHeader =
          activeBottom.prefixLines.length > 0
            ? `${activeBottom.prefixLines.join("\n")}\n${withVttTopPosition(activeBottom.timeLine)}`
            : withVttTopPosition(activeBottom.timeLine);
        outBlocks[activeBottom.outIndex] = `${prevHeader}\n${activeBottom.text}`;
        placeOnTop = false;
      } else {
        placeOnTop = true;
      }
    }

    const finalTimeLine = placeOnTop
      ? withVttTopPosition(timeLine)
      : withVttBottomPosition(timeLine, bottomLine);
    const header =
      prefixLines.length > 0
        ? `${prefixLines.join("\n")}\n${finalTimeLine}`
        : finalTimeLine;
    outBlocks.push(`${header}\n${cueText}`);
    if (!placeOnTop) {
      activeBottom = {
        outIndex: outBlocks.length - 1,
        startSec,
        endSec,
        text: cueText,
        prefixLines,
        timeLine,
      };
    }
  }

  const formatted = outBlocks.join("\n\n");

  if (/^WEBVTT\b/i.test(formatted)) {
    return `${formatted}\n`;
  }
  if (styleBlock) {
    return `WEBVTT\n\n${styleBlock}\n\n${formatted}\n`;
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

    const hasVersionParam = Boolean(
      req.query?.v || parsedUrl.searchParams.get("v"),
    );
    const rawLine = req.query?.line ?? parsedUrl.searchParams.get("line");
    const parsedLine =
      rawLine !== null && rawLine !== undefined && String(rawLine).trim() !== ""
        ? Number(rawLine)
        : VTT_DEFAULT_BOTTOM_LINE;
    const bottomLine = Number.isFinite(parsedLine)
      ? Math.max(60, Math.min(90, Math.round(parsedLine)))
      : VTT_DEFAULT_BOTTOM_LINE;
    const cueStyle = {
      color: req.query?.color ?? parsedUrl.searchParams.get("color") ?? "#ffffff",
      bgOpacity: req.query?.bg ?? parsedUrl.searchParams.get("bg") ?? 0,
      fontFamily: req.query?.font ?? parsedUrl.searchParams.get("font") ?? "display",
      edgeStyle: req.query?.edge ?? parsedUrl.searchParams.get("edge") ?? "outline",
      fontSize: req.query?.size ?? parsedUrl.searchParams.get("size") ?? "md",
    };
    const vtt = convertSrtToWebVtt(rawSrt, { bottomLine, cueStyle });
    const etag = `W/"${crypto.createHash("sha1").update(vtt).digest("hex").slice(0, 16)}"`;
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    res.setHeader("ETag", etag);
    res.setHeader("Access-Control-Expose-Headers", "ETag");
    res.setHeader(
      "Cache-Control",
      hasVersionParam
        ? "public, max-age=300, stale-while-revalidate=600"
        : "public, max-age=0, must-revalidate, stale-while-revalidate=300",
    );
    const ifNoneMatch = String(req.headers?.["if-none-match"] || "").trim();
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === "*")) {
      return res.status(304).end();
    }
    return res.status(200).end(vtt);
  } catch {
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    return res.status(500).end("WEBVTT\n\n");
  }
}

module.exports = handleSubtitleVtt;
module.exports.convertSrtToWebVtt = convertSrtToWebVtt;
module.exports.handleSubtitleVtt = handleSubtitleVtt;
