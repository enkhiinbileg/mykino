const {
  handleQpayStatus,
  handleQpayCreate,
  handleQpayCheck,
  handleQpayCallback,
  handleQpayReconcileAll,
  handleQpayTelegramTest,
} = require("../_shared/qpay");

function resolveAction(req) {
  const fromQuery = Array.isArray(req.query?.action)
    ? req.query.action[0]
    : req.query?.action;
  if (fromQuery) return String(fromQuery).trim().toLowerCase();
  const pathname = String(req.url || "").split("?")[0];
  const m = pathname.match(/\/api\/qpay\/([^/]+)\/?$/i);
  return m ? m[1].trim().toLowerCase() : "";
}

module.exports = async function handler(req, res) {
  const action = resolveAction(req);
  if (action === "status") return handleQpayStatus(req, res);
  if (action === "create") return handleQpayCreate(req, res);
  if (action === "check") return handleQpayCheck(req, res);
  if (action === "callback") return handleQpayCallback(req, res);
  if (action === "reconcile") return handleQpayReconcileAll(req, res);
  if (action === "telegram-test") return handleQpayTelegramTest(req, res);
  return res.status(404).json({ ok: false, error: "Unknown QPay endpoint" });
};
