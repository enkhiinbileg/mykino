const { handleQpayStatus } = require("../_shared/qpay");

module.exports = async function handler(req, res) {
  return handleQpayStatus(req, res);
};
