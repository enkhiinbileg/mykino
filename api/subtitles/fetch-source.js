const path = require("path");
const zlib = require("zlib");
const { parseJsonBody, requireAdminUser, fetchWithTimeout } = require("../_shared/security");

const STREMIO_LANG_MAP = {
  en: ["eng", "en"],
  ko: ["kor", "ko"],
  zh: ["zho", "chi", "zht", "zh"],
  ja: ["jpn", "ja"],
  ru: ["rus", "ru"],
};

function extractFirstSrtFromZipBuffer(buf) {
  let offset = 0;
  const maxBytes = 10 * 1024 * 1024;
  while (offset < buf.length - 30) {
    if (
      buf[offset] === 0x50 &&
      buf[offset + 1] === 0x4b &&
      buf[offset + 2] === 0x03 &&
      buf[offset + 3] === 0x04
    ) {
      const compression = buf.readUInt16LE(offset + 8);
      const compressedSize = buf.readUInt32LE(offset + 18);
      const fileNameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const rawFileName = buf
        .slice(offset + 30, offset + 30 + fileNameLen)
        .toString("utf8");
      const dataOffset = offset + 30 + fileNameLen + extraLen;
      const fileName = path.basename(rawFileName);
      const ext = fileName.toLowerCase().split(".").pop();

      if (ext === "srt" || ext === "vtt") {
        const compressedData = buf.slice(dataOffset, dataOffset + compressedSize);
        try {
          if (compression === 0 && compressedData.length <= maxBytes) {
            return { text: compressedData.toString("utf8"), fileName };
          } else if (compression === 8) {
            const out = zlib.inflateRawSync(compressedData, {
              maxOutputLength: maxBytes,
            });
            return { text: out.toString("utf8"), fileName };
          }
        } catch {}
      }
      offset = dataOffset + compressedSize;
    } else {
      offset++;
    }
  }
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const admin = await requireAdminUser(req, res, { max: 40, windowMs: 60_000 });
  if (!admin) return;

  try {
    const {
      tmdbId,
      imdbId = "",
      tmdbApiKey = process.env.TMDB_API_KEY || "3fd2be6f0c70a2a598f084ddfb75487c",
      mediaType,
      season,
      episode,
      language = "en",
      wyzieApiKey = "",
      subdlApiKey = "",
    } = parseJsonBody(req);

    const errors = [];

    if (wyzieApiKey) {
      try {
        const params = new URLSearchParams({
          id: String(tmdbId),
          format: "srt",
          key: wyzieApiKey,
        });
        if (language) params.set("language", language);
        if (mediaType === "tv" && season != null)
          params.set("season", String(season));
        if (mediaType === "tv" && episode != null)
          params.set("episode", String(episode));

        const searchRes = await fetchWithTimeout(
          `https://sub.wyzie.io/search?${params}`,
          { headers: { "User-Agent": "UZVERSE/2.7" } },
          12_000,
        );
        if (searchRes.ok) {
          const list = await searchRes.json();
          const sorted = (Array.isArray(list) ? list : [])
            .filter((r) => r && r.url)
            .sort(
              (a, b) =>
                Number(!!a.isHearingImpaired) - Number(!!b.isHearingImpaired),
            );
          for (const candidate of sorted.slice(0, 4)) {
            const rawUrl = candidate.url || "";
            const fullUrl = rawUrl.startsWith("http")
              ? rawUrl
              : `https://sub.wyzie.io${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
            try {
              const subRes = await fetchWithTimeout(
                fullUrl,
                { headers: { "User-Agent": "UZVERSE/2.7" } },
                12_000,
              );
              if (!subRes.ok) continue;
              const text = await subRes.text();
              if (text && text.includes("-->") && !/^\s*<!doctype/i.test(text)) {
                return res.status(200).json({
                  ok: true,
                  srtContent: text,
                  fileName:
                    candidate.display_name ||
                    candidate.fileName ||
                    `${tmdbId}.${language}.srt`,
                  source: "Wyzie",
                  language: candidate.language || language,
                });
              }
            } catch {}
          }
        } else {
          errors.push(`Wyzie HTTP ${searchRes.status}`);
        }
      } catch (e) {
        errors.push(`Wyzie: ${e.message}`);
      }
    }

    try {
      let resolvedImdb = imdbId;
      if (!resolvedImdb && tmdbId) {
        const kind = mediaType === "tv" ? "tv" : "movie";
        const extUrl = `https://api.themoviedb.org/3/${kind}/${tmdbId}/external_ids?api_key=${encodeURIComponent(tmdbApiKey)}`;
        const extRes = await fetchWithTimeout(extUrl, {}, 12_000);
        if (extRes.ok) {
          const extData = await extRes.json();
          if (extData?.imdb_id) resolvedImdb = extData.imdb_id;
        }
      }

      if (resolvedImdb) {
        const stremioUrl =
          mediaType === "tv"
            ? `https://opensubtitles-v3.strem.io/subtitles/series/${encodeURIComponent(resolvedImdb)}:${Number(season)}:${Number(episode)}.json`
            : `https://opensubtitles-v3.strem.io/subtitles/movie/${encodeURIComponent(resolvedImdb)}.json`;

        const osRes = await fetchWithTimeout(
          stremioUrl,
          { headers: { "User-Agent": "UZVERSE/2.7" } },
          12_000,
        );
        if (osRes.ok) {
          const osJson = await osRes.json();
          const subs = Array.isArray(osJson?.subtitles) ? osJson.subtitles : [];
          const wantedCodes = STREMIO_LANG_MAP[language] || [language, "eng"];
          const matching = subs.filter((s) =>
            wantedCodes.includes(String(s.lang || "").toLowerCase()),
          );
          const candidates =
            matching.length > 0
              ? matching
              : subs.filter((s) =>
                  ["eng", "en"].includes(String(s.lang || "").toLowerCase()),
                );

          for (const cand of candidates.slice(0, 4)) {
            if (!cand?.url) continue;
            try {
              const dlRes = await fetchWithTimeout(
                cand.url,
                { headers: { "User-Agent": "UZVERSE/2.7" } },
                12_000,
              );
              if (!dlRes.ok) continue;
              const txt = await dlRes.text();
              if (txt && txt.includes("-->") && !/^\s*<!doctype/i.test(txt)) {
                return res.status(200).json({
                  ok: true,
                  srtContent: txt,
                  fileName:
                    cand.subtitleFileName || `${resolvedImdb}.${language}.srt`,
                  source: "OpenSubtitles",
                  language: cand.lang || language,
                });
              }
            } catch {}
          }
          if (candidates.length === 0) {
            errors.push("OpenSubtitles: хадмал олдсонгүй");
          }
        } else {
          errors.push(`OpenSubtitles HTTP ${osRes.status}`);
        }
      }
    } catch (e) {
      errors.push(`OpenSubtitles: ${e.message}`);
    }

    if (subdlApiKey) {
      try {
        const params = new URLSearchParams({
          api_key: subdlApiKey,
          tmdb_id: String(tmdbId),
          type: mediaType === "tv" ? "tv" : "movie",
          subs_per_page: "15",
        });
        if (mediaType === "tv" && season != null)
          params.set("season_number", String(season));
        if (mediaType === "tv" && episode != null)
          params.set("episode_number", String(episode));
        if (language)
          params.set("languages", language.split("-")[0].toUpperCase());

        const sRes = await fetchWithTimeout(
          `https://api.subdl.com/api/v1/subtitles?${params}`,
          { headers: { "User-Agent": "UZVERSE/2.7" } },
          12_000,
        );
        if (sRes.ok) {
          const data = await sRes.json();
          const subs = (data.subtitles || []).filter((s) => s.url);
          for (const sub of subs.slice(0, 3)) {
            try {
              const zipRes = await fetchWithTimeout(
                `https://dl.subdl.com${sub.url}`,
                { headers: { "User-Agent": "UZVERSE/2.7" } },
                12_000,
              );
              if (!zipRes.ok) continue;
              const buf = Buffer.from(await zipRes.arrayBuffer());
              const extracted = extractFirstSrtFromZipBuffer(buf);
              if (extracted && extracted.text.includes("-->")) {
                return res.status(200).json({
                  ok: true,
                  srtContent: extracted.text,
                  fileName: extracted.fileName,
                  source: "SubDL",
                  language,
                });
              }
            } catch {}
          }
        }
      } catch (e) {
        errors.push(`SubDL: ${e.message}`);
      }
    }

    return res.status(200).json({
      ok: false,
      error: errors.join(" | ") || "Эх хадмал олдсонгүй",
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
