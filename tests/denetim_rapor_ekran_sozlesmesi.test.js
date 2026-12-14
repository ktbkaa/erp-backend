/**
 * Denetim: salt okunur rapor/özet ekranlarında satır açıldığında kayıt-detay isteği (GET /<uç>/<id>) atılmaz.
 * Bu ekranlar `noDetail: true` ile işaretlidir; işaret yalnız detay ucu olmayan, liste olarak sunulan ekranlara konur.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { extractSpaModules } = require('./helpers/spaModules');

describe('Denetim: rapor ekranı sözleşmesi', () => {
  const modules = extractSpaModules();
  const ekranlar = modules.flatMap((m) => (m.screens || []).map((s) => ({ ...s, modul: m.id })));
  const isaretli = ekranlar.filter((s) => s.noDetail);

  it('noDetail ekranları kayıt formu olmayan (crud:false veya salt okunur) ekranlardır', () => {
    assert.ok(isaretli.length >= 30, `beklenenden az: ${isaretli.length}`);
    for (const s of isaretli) {
      assert.ok(s.crud === false || s.readOnly === true, `${s.id}: noDetail yalnız crud:false/readOnly ekranlara konur`);
    }
  });

  it('noDetail ekranlarında kayıt yazma uçları (yeni/düzelt/sil) tanımlı değildir', () => {
    for (const s of isaretli) {
      const aksiyon = s.listActions || [];
      assert.ok(!aksiyon.includes('duzelt') && !aksiyon.includes('yeni'), `${s.id}: düzenlenebilir ekran noDetail olamaz`);
    }
  });

  it('ekran düzenlenebiliyorsa (listActions duzelt) detay yüklenir: noDetail yoktur', () => {
    for (const s of ekranlar.filter((x) => (x.listActions || []).includes('duzelt'))) {
      assert.ok(!s.noDetail, `${s.id}`);
    }
  });
});
