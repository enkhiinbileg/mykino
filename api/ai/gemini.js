module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }
  try {
    const payload =
      typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const apiKey = (
      payload.apiKey ||
      process.env.GEMINI_API_KEY ||
      process.env.VITE_GEMINI_API_KEY ||
      ""
    ).trim();
    const model = payload.model || "gemini-3.8-flash";

    if (!apiKey) {
      return res.status(400).json({
        error: { message: "Gemini API Key тохируулаагүй байна." },
      });
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const gRes = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload.body || {}),
    });
    const text = await gRes.text();
    res.status(gRes.status).setHeader("Content-Type", "application/json; charset=utf-8");
    return res.send(text);
  } catch (err) {
    return res.status(500).json({ error: { message: err.message } });
  }
};
