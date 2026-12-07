const {
  handleSupportNotify,
  handleSupportAnalyzeReceipt,
} = require("../_shared/support");

function resolveAction(req) {
  const fromQuery = Array.isArray(req.query?.action)
    ? req.query.action[0]
    : req.query?.action;
  if (fromQuery) return String(fromQuery).trim().toLowerCase();
  const pathname = String(req.url || "").split("?")[0];
  const m = pathname.match(/\/api\/support\/([^/]+)\/?$/i);
  return m ? m[1].trim().toLowerCase() : "";
}

module.exports = async function handler(req, res) {
  const action = resolveAction(req);
  if (action === "notify") return handleSupportNotify(req, res);
  if (action === "analyze-receipt") return handleSupportAnalyzeReceipt(req, res);
  return res.status(404).json({ ok: false, error: "Unknown Support endpoint" });
};
