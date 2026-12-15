'use strict';

/**
 * Net → brüt çözücü. "Net ücret", normal ücretin yasal kesintilerden sonraki net katkısıdır:
 * net(tüm kalemler) − net(ücret hariç kalemler) = hedef net. Kümülatif vergi durumu hesaba katılır.
 * Fonksiyon monoton arttığı için ikili aramayla çözülür; sonuç kuruşa kadar doğrulanır.
 */
const { hesaplaBordro } = require('./motor');
const { round2 } = require('./yuvarla');

function hedefToplam(wage, paidDays, monthDays) {
  const amount = Number(wage.amount || 0);
  switch (wage.type) {
    case 'Gunluk': return { total: amount * (wage.quantity != null ? Number(wage.quantity) : paidDays), factor: wage.quantity != null ? Number(wage.quantity) : paidDays };
    case 'Saatlik':
    case 'ParcaBasi': return { total: amount * Number(wage.quantity || 0), factor: Number(wage.quantity || 0) };
    case 'Aylik':
    default: return { total: (amount * paidDays) / monthDays, factor: paidDays / monthDays };
  }
}

function netiBruteCevir(input) {
  const { wage } = input;
  if (!wage || wage.basis !== 'Net') throw new Error('netiBruteCevir: wage.basis Net olmalı');
  const params = input.params;
  const paidDays = input.paidDays == null ? 30 : input.paidDays;
  const monthDays = params.value('MONTH_DAYS', `${input.year}-${String(input.month).padStart(2, '0')}-28`, { required: false, fallback: 30 });
  const { total: targetNet, factor } = hedefToplam(wage, paidDays, monthDays);
  if (targetNet <= 0 || factor <= 0) {
    return { gross_unit: 0, gross_total: 0, result: hesaplaBordro({ ...input, wage: { type: 'Toplam', basis: 'Brut', amount: 0 } }) };
  }
  const without = hesaplaBordro({ ...input, wage: { type: 'Toplam', basis: 'Brut', amount: 0 } }).net_legal;
  const net = (g) => round2(hesaplaBordro({ ...input, wage: { type: 'Toplam', basis: 'Brut', amount: g } }).net_legal - without);

  let lo = targetNet;
  let hi = targetNet * 2;
  let guard = 0;
  while (net(hi) < targetNet && guard < 40) { hi *= 1.6; guard += 1; }
  for (let i = 0; i < 80; i += 1) {
    const mid = (lo + hi) / 2;
    if (net(mid) < targetNet) lo = mid; else hi = mid;
    if (hi - lo < 0.0005) break;
  }
  let g = round2(hi);
  let diff = round2(net(g) - targetNet);
  for (let k = 0; k < 20 && diff !== 0; k += 1) {
    g = round2(g + (diff > 0 ? -0.01 : 0.01));
    diff = round2(net(g) - targetNet);
  }
  const result = hesaplaBordro({ ...input, wage: { type: 'Toplam', basis: 'Brut', amount: g } });
  return {
    gross_unit: round2(g / factor),
    gross_total: g,
    target_net: round2(targetNet),
    net_difference: diff,
    result,
  };
}

module.exports = { netiBruteCevir };
