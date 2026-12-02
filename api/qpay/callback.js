const { handleQpayCallback } = require("../_shared/qpay");

module.exports = async function handler(req, res) {
  return handleQpayCallback(req, res);
};
