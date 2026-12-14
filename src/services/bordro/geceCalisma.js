'use strict';

/**
 * Gece çalışması süresi (4857 s. İş K. md.69): "gece" en geç 20:00'de başlayıp en erken 06:00'ya kadar süren,
 * en çok 11 saatlik dönemdir; işyeri bu pencereyi genişletebilir (örn. 19:00–06:00). Sistem yasal asgari pencereyi
 * (20:00–06:00) uygular. İşçinin gece çalışması 7,5 saati geçemez (turizm, özel güvenlik, sağlık, petrol arama
 * sondaj istisnaları md.69 ek cümlesinde) — aşım yalnız uyarı olarak raporlanır.
 * Gece çalışması için kanunda sabit ücret oranı yoktur; prim yalnızca sözleşme/uygulama ile
 * (GECE_CALISMA_PRIMI personel ataması: saat başı tutar) ödenir.
 */
const GECE_BASLANGIC_DK = 20 * 60;
const GECE_BITIS_DK = 6 * 60;
const GECE_AZAMI_DK = 450;

const DK = 60000;

function yerelGunBaslangici(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** [giris, cikis] aralığının 20:00–06:00 ile kesişim süresi (dakika). Girdiler yerel saatli Date/ISO değeridir. */
function geceDakikasi(giris, cikis) {
  const g = new Date(giris);
  const c = new Date(cikis);
  if (Number.isNaN(g.getTime()) || Number.isNaN(c.getTime()) || c <= g) return 0;
  let toplam = 0;
  const bas = yerelGunBaslangici(g);
  const son = yerelGunBaslangici(c);
  for (let gun = bas - 86400000; gun <= son; gun += 86400000) {
    const d = new Date(gun);
    const wStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, GECE_BASLANGIC_DK).getTime();
    const wEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, GECE_BITIS_DK).getTime();
    const ov = Math.min(wEnd, c.getTime()) - Math.max(wStart, g.getTime());
    if (ov > 0) toplam += ov / DK;
  }
  return Math.round(toplam);
}

/** Günlük puantaj satırı için gece dakikası; ara dinlenmenin gece penceresinde olduğu varsayılır (süre fiili çalışmayı aşamaz). */
function gunlukGeceDakikasi({ giris, cikis, actualMinutes }) {
  if (!giris || !cikis) return 0;
  return Math.max(0, Math.min(geceDakikasi(giris, cikis), Math.max(0, Number(actualMinutes) || 0)));
}

module.exports = { geceDakikasi, gunlukGeceDakikasi, GECE_AZAMI_DK, GECE_BASLANGIC_DK, GECE_BITIS_DK };
