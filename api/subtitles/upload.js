const {
  parseJsonBody,
  requireAdminUser,
  getSupabaseServerConfig,
} = require("../_shared/security");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const admin = await requireAdminUser(req, res, { max: 60, windowMs: 60_000 });
  if (!admin) return;

  try {
    const payload = parseJsonBody(req);
    const safeKey = String(payload?.key || "").replace(/[^a-zA-Z0-9_-]/g, "");
    const rawContent = String(payload?.srtContent || "")
      .replace(/^\uFEFF/, "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");

    if (!safeKey || safeKey.length > 120) {
      return res.status(400).json({ ok: false, error: "Invalid subtitle key" });
    }
    if (!rawContent.trim() || !rawContent.includes("-->")) {
      return res.status(400).json({
        ok: false,
        error: "Хүчинтэй .SRT/.VTT цагийн мөр (-->) олдсонгүй.",
      });
    }

    const { url, anonKey, serviceRoleKey } = getSupabaseServerConfig();
    const token = String(req.headers.authorization || "").slice(7).trim();
    const apiKey = serviceRoleKey || anonKey;
    const authToken = serviceRoleKey || token;

    if (!url || !apiKey) {
      return res
        .status(503)
        .json({ ok: false, error: "Supabase server configuration missing" });
    }

    const fileName = String(payload?.fileName || `${safeKey}.mn.srt`).slice(0, 240);
    const title = String(payload?.title || "").slice(0, 240);
    const srtUrl = String(payload?.srtUrl || `/subtitles/${safeKey}.srt`).slice(0, 500);
    const updatedAt = Math.max(Number(payload?.updatedAt) || 0, Date.now());

    const dbRes = await fetch(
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
          sub_key: safeKey,
          file_name: fileName,
          title,
          srt_content: rawContent,
          srt_url: srtUrl,
          updated_at: updatedAt,
        }),
      },
    );

    if (!dbRes.ok) {
      let errText = `HTTP ${dbRes.status}`;
      try {
        errText = (await dbRes.text()) || errText;
      } catch {}
      return res.status(dbRes.status >= 400 && dbRes.status < 600 ? dbRes.status : 500).json({
        ok: false,
        error: errText,
      });
    }

    return res.status(200).json({
      ok: true,
      persisted: "supabase",
      entry: {
        key: safeKey,
        fileName,
        title,
        updatedAt,
        srtUrl,
        vttUrl: `/api/subtitles/vtt?key=${encodeURIComponent(safeKey)}&v=${updatedAt}`,
      },
    });
  } catch (err) {
    return res
      .status(500)
      .json({ ok: false, error: err?.message || "Server error" });
  }
};
