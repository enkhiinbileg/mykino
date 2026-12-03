const {
  parseJsonBody,
  requireAdminUser,
  safeFetchExternal,
} = require("../_shared/security");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const admin = await requireAdminUser(req, res, { max: 40, windowMs: 60_000 });
  if (!admin) return;

  try {
    const payload = parseJsonBody(req);
    const rawUrl = String(payload.url || "").trim();

    let imgRes;
    try {
      imgRes = await safeFetchExternal(rawUrl, {
        headers: { "User-Agent": "UZVERSE/2.7" },
      });
    } catch (e) {
      const isForbidden = /Forbidden/i.test(e.message || "");
      return res.status(isForbidden ? 403 : 400).json({
        ok: false,
        error: e.message || "Invalid image URL",
      });
    }

    if (!imgRes.ok) {
      return res.status(imgRes.status).json({
        ok: false,
        error: `Зураг татахад алдаа гарлаа (HTTP ${imgRes.status})`,
      });
    }

    const contentType =
      (imgRes.headers.get("content-type") || "image/jpeg")
        .split(";")[0]
        .trim() || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return res
        .status(400)
        .json({ ok: false, error: "Зөвхөн зургийн файл татах боломжтой" });
    }

    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) {
      return res
        .status(413)
        .json({ ok: false, error: "Зургийн хэмжээ хэт том байна" });
    }

    return res.status(200).json({
      ok: true,
      mimeType: contentType,
      base64: buf.toString("base64"),
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
