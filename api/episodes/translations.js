const {
  parseJsonBody,
  requireAdminUser,
  getSupabaseServerConfig,
} = require("../_shared/security");

const SUB_META_KEY_PREFIX = "__config_ep_meta_";

function getEpisodeMetaSubKey(safeId) {
  return `${SUB_META_KEY_PREFIX}${safeId}`;
}

async function handler(req, res) {
  const { url, anonKey, serviceRoleKey } = getSupabaseServerConfig();

  if (req.method === "GET") {
    const safeId = String(req.query?.tmdbId || "").replace(/[^0-9]/g, "");
    if (!safeId) {
      return res.status(400).json({ ok: false, error: "Invalid tmdbId" });
    }
    if (!url || !(serviceRoleKey || anonKey)) {
      return res.status(200).json({ ok: true, translations: {} });
    }
    const apiKey = serviceRoleKey || anonKey;
    const subKey = getEpisodeMetaSubKey(safeId);

    // 1. Primary: streambert_subtitles (__config_ep_meta_<tmdbId>)
    try {
      const r = await fetch(
        `${url}/rest/v1/streambert_subtitles?sub_key=eq.${encodeURIComponent(subKey)}&select=srt_content`,
        { headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` } },
      );
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows) && typeof rows[0]?.srt_content === "string") {
          const parsed = JSON.parse(rows[0].srt_content);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return res.status(200).json({
              ok: true,
              persisted: "streambert_subtitles",
              translations: parsed,
            });
          }
        }
      }
    } catch {}

    // 2. Secondary fallback: streambert_episode_meta (for deployments that ran migration 001)
    try {
      const r = await fetch(
        `${url}/rest/v1/streambert_episode_meta?tmdb_id=eq.${safeId}&select=translations`,
        { headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` } },
      );
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows) && rows[0]?.translations) {
          return res.status(200).json({
            ok: true,
            persisted: "streambert_episode_meta",
            translations: rows[0].translations,
          });
        }
      }
    } catch {}

    return res.status(200).json({ ok: true, translations: {} });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const admin = await requireAdminUser(req, res, { max: 40, windowMs: 60_000 });
  if (!admin) return;

  try {
    const payload = parseJsonBody(req);
    const safeId = String(payload.tmdbId || "").replace(/[^0-9]/g, "");
    const translations = payload.translations;
    if (!safeId || !translations || typeof translations !== "object" || Array.isArray(translations)) {
      return res.status(400).json({ ok: false, error: "Invalid payload" });
    }

    const token = String(req.headers.authorization || "").slice(7).trim();
    const apiKey = serviceRoleKey || anonKey;
    const authToken = serviceRoleKey || token;

    if (!url || !apiKey) {
      return res
        .status(503)
        .json({ ok: false, error: "Supabase server configuration missing" });
    }

    const subKey = getEpisodeMetaSubKey(safeId);
    let lastErr = "";

    // 1. Primary: streambert_subtitles (__config_ep_meta_<tmdbId>)
    const subRes = await fetch(
      `${url}/rest/v1/streambert_subtitles?on_conflict=sub_key`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
          Authorization: `Bearer ${authToken}`,
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          sub_key: subKey,
          file_name: `${subKey}.json`,
          title: `Episode Meta ${safeId}`,
          srt_content: JSON.stringify(translations),
          srt_url: "",
          updated_at: Date.now(),
        }),
      },
    );
    if (subRes.ok) {
      return res.status(200).json({
        ok: true,
        persisted: "streambert_subtitles",
        translations,
      });
    }
    try {
      lastErr = (await subRes.text()) || `HTTP ${subRes.status}`;
    } catch {
      lastErr = `HTTP ${subRes.status}`;
    }

    // 2. Secondary fallback: streambert_episode_meta
    const dbRes = await fetch(
      `${url}/rest/v1/streambert_episode_meta?on_conflict=tmdb_id`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
          Authorization: `Bearer ${authToken}`,
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          tmdb_id: Number(safeId),
          translations,
          updated_at: new Date().toISOString(),
        }),
      },
    );
    if (dbRes.ok) {
      return res.status(200).json({
        ok: true,
        persisted: "streambert_episode_meta",
        translations,
      });
    }

    return res.status(500).json({
      ok: false,
      error: lastErr || `HTTP ${dbRes.status}`,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}

handler.SUB_META_KEY_PREFIX = SUB_META_KEY_PREFIX;
handler.getEpisodeMetaSubKey = getEpisodeMetaSubKey;

module.exports = handler;
