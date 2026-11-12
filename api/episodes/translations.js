module.exports = function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  try {
    const payload =
      typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    return res.status(200).json({
      ok: true,
      translations: payload.translations || {},
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
