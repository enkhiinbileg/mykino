const {
  parseJsonBody,
  requireAdminUser,
  getSupabaseServerConfig,
} = require("../_shared/security");

module.exports = async function handler(req, res) {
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
    try {
      const r = await fetch(
        `${url}/rest/v1/streambert_episode_meta?tmdb_id=eq.${safeId}&select=translations`,
        { headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` } },
      );
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows) && rows[0]?.translations) {
          return res.status(200).json({ ok: true, translations: rows[0].translations });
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
    if (!safeId || !translations || typeof translations !== "object") {
      return res.status(400).json({ ok: false, error: "Invalid payload" });
    }

    const token = String(req.headers.authorization || "").slice(7).trim();
    const apiKey = serviceRoleKey || anonKey;
    const authToken = serviceRoleKey || token;

    if (url && apiKey) {
      const dbRes = await fetch(`${url}/rest/v1/streambert_episode_meta`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
          Authorization: `Bearer ${authToken}`,
          Prefer: "resolution=merge-duplicates,return=representation",
        },
        body: JSON.stringify({
          tmdb_id: Number(safeId),
          translations,
          updated_at: new Date().toISOString(),
        }),
      });
      if (dbRes.ok) {
        return res.status(200).json({ ok: true, persisted: "supabase", translations });
      }
    }

    return res.status(200).json({ ok: true, persisted: "memory", translations });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
