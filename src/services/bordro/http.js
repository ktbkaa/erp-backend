'use strict';

const { sendRouteError } = require('../../middleware/errorHandler');

/** İş kuralı hatalarını (status + kod + detay) olduğu gibi, diğerlerini merkezî hata biçimiyle döndürür. */
function hata(res, err) {
  if (err && err.status && err.status < 500 && !/^\d{5}$/.test(String(err.code || ''))) {
    return res.status(err.status).json({
      hata: err.message,
      kod: err.kod || err.code || `ERR-API-${err.status}`,
      ...(err.detay ? { detay: err.detay } : {}),
    });
  }
  return sendRouteError(res, err);
}

module.exports = { hata };
