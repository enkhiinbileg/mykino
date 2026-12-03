const { requireAdminUser } = require("../_shared/security");

function parseKeys(raw) {
  if (!raw) return [];
  const seen = new Set();
  const out = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const clean = line
      .replace(/#.*$/, "")
      .trim()
      .replace(/^(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=\s*/i, "")
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!clean) continue;
    for (const part of clean.split(/[,;\s]+/)) {
      const k = part.trim().replace(/^["']|["']$/g, "");
      if (k.length >= 10 && !seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
  }
  return out;
}

module.exports = async function handler(req, res) {
  const admin = await requireAdminUser(req, res, { max: 60, windowMs: 60_000 });
  if (!admin) return;
  const raw = [
    process.env.GEMINI_API_KEYS,
    process.env.GEMINI_API_KEY,
    process.env.VITE_GEMINI_API_KEYS,
    process.env.VITE_GEMINI_API_KEY,
  ]
    .filter(Boolean)
    .join("\n");
  const keys = parseKeys(raw);
  return res.status(200).json({
    ok: true,
    hasKey: keys.length > 0,
    keyCount: keys.length,
  });
};
