module.exports = function handler(req, res) {
  const key = (
    process.env.GEMINI_API_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    ""
  ).trim();
  res.status(200).json({ ok: true, hasKey: Boolean(key) });
};
