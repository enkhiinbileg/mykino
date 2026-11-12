module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  try {
    const payload =
      typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const rawUrl = String(payload.url || "").trim();
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ ok: false, error: "Invalid image URL" });
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return res.status(400).json({ ok: false, error: "Unsupported protocol" });
    }

    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return res.status(403).json({ ok: false, error: "Forbidden host" });
    }

    const imgRes = await fetch(parsed.toString(), {
      headers: { "User-Agent": "Streambert/2.7" },
    });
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
