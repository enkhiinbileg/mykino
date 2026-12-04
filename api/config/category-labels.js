const {
  parseJsonBody,
  requireAdminUser,
  getSupabaseServerConfig,
} = require("../_shared/security");

const SUB_CONFIG_KEY = "__config_hentai_category_labels__";
const APP_CONFIG_KEY = "hentai_category_labels";

module.exports = async function handler(req, res) {
  const { url, anonKey, serviceRoleKey } = getSupabaseServerConfig();

  if (req.method === "GET") {
    if (!url || !(serviceRoleKey || anonKey)) {
      return res.status(200).json({ ok: true, found: false, overrides: {} });
    }
    const apiKey = serviceRoleKey || anonKey;
    try {
      const r = await fetch(
        `${url}/rest/v1/streambert_subtitles?sub_key=eq.${encodeURIComponent(SUB_CONFIG_KEY)}&select=srt_content`,
        { headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` } },
      );
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows) && typeof rows[0]?.srt_content === "string") {
          const parsed = JSON.parse(rows[0].srt_content);
          if (parsed && typeof parsed === "object") {
            return res
              .status(200)
              .json({ ok: true, found: true, overrides: parsed });
          }
        }
      }
    } catch {}
    return res.status(200).json({ ok: true, found: false, overrides: {} });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const admin = await requireAdminUser(req, res, { max: 40, windowMs: 60_000 });
  if (!admin) return;

  try {
    const payload = parseJsonBody(req);
    const overrides = payload?.overrides;
    if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
      return res.status(400).json({ ok: false, error: "Invalid overrides payload" });
    }

    const token = String(req.headers.authorization || "").slice(7).trim();
    const apiKey = serviceRoleKey || anonKey;
    const authToken = serviceRoleKey || token;

    if (!url || !apiKey) {
      return res
        .status(503)
        .json({ ok: false, error: "Supabase server configuration missing" });
    }

    let lastErr = "";
    // 1. Primary: streambert_subtitles (__config_hentai_category_labels__)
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
          sub_key: SUB_CONFIG_KEY,
          file_name: `${SUB_CONFIG_KEY}.json`,
          title: "Hentai Category Labels Config",
          srt_content: JSON.stringify(overrides),
          srt_url: "",
          updated_at: Date.now(),
        }),
      },
    );
    if (subRes.ok) {
      return res
        .status(200)
        .json({ ok: true, persisted: "streambert_subtitles", overrides });
    }
    try {
      lastErr = (await subRes.text()) || `HTTP ${subRes.status}`;
    } catch {
      lastErr = `HTTP ${subRes.status}`;
    }

    // 2. Fallback: streambert_app_config
    const cfgRes = await fetch(
      `${url}/rest/v1/streambert_app_config?on_conflict=config_key`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
          Authorization: `Bearer ${authToken}`,
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          config_key: APP_CONFIG_KEY,
          config_value: overrides,
          updated_at: new Date().toISOString(),
        }),
      },
    );
    if (cfgRes.ok) {
      return res
        .status(200)
        .json({ ok: true, persisted: "streambert_app_config", overrides });
    }

    return res.status(500).json({
      ok: false,
      error: lastErr || `HTTP ${cfgRes.status}`,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ ok: false, error: err?.message || "Server error" });
  }
};
