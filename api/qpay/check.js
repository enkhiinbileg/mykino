const { handleQpayCheck } = require("../_shared/qpay");

module.exports = async function handler(req, res) {
  return handleQpayCheck(req, res);
};
