const { handleQpayCreate } = require("../_shared/qpay");

module.exports = async function handler(req, res) {
  return handleQpayCreate(req, res);
};
