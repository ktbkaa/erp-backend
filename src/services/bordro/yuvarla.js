'use strict';

/**
 * Para yuvarlama: kuruş (2 hane), yarım yukarı. Kayan nokta hatasını önlemek için
 * değer önce 1e-9 hassasiyetle düzeltilir.
 */
function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  const sign = v < 0 ? -1 : 1;
  const abs = Math.abs(v);
  return (sign * Math.round(abs * 100 + 1e-7)) / 100;
}

function topla(...items) {
  return round2(items.flat().reduce((s, x) => s + Number(x || 0), 0));
}

module.exports = { round2, topla };
