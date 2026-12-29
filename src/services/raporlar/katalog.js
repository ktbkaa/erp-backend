'use strict';

const finans = require('./finans');
const ticaret = require('./ticaret');
const stok = require('./stok');
const uretim = require('./uretim');
const diger = require('./diger');

/** kod → { modul, ekran, calistir } */
const KATALOG = {
  'buyuk-defter': { modul: 'finans', ekran: 'rapor-buyuk-defter', calistir: finans.buyukDefter },
  'nakit-akis': { modul: 'finans', ekran: 'rapor-nakit-akis', calistir: finans.nakitAkis },
  'kasa-banka': { modul: 'finans', ekran: 'rapor-kasa-banka', calistir: finans.kasaBanka },
  'cari-bakiye': { modul: 'cari', ekran: 'rapor-cari-bakiye', calistir: finans.cariBakiye },
  'acik-kalem': { modul: 'cari', ekran: 'rapor-acik-kalem', calistir: finans.acikKalem },
  'mutabakat-mektup': { modul: 'cari', ekran: 'rapor-mutabakat-mektup', calistir: finans.mutabakatMektup },
  'kredi-risk': { modul: 'cari', ekran: 'rapor-kredi-risk', calistir: finans.krediRisk },
  kdv: { modul: 'finans', ekran: 'rapor-kdv', calistir: finans.kdvDokum },
  'butce-gerceklesen': { modul: 'finans', ekran: 'rapor-butce-gerceklesen', calistir: finans.butceGerceklesen },
  'butce-bolumleri': { modul: 'finans', ekran: 'rapor-butce-bolumleri', calistir: finans.butceBolumleri },
  'kur-degerleme': { modul: 'finans', ekran: 'rapor-kur-degerleme', calistir: finans.kurDegerleme },
  'maliyet-merkezi': { modul: 'finans', ekran: 'rapor-maliyet-merkezi', calistir: finans.maliyetMerkezi },
  'gr-ir': { modul: 'finans', ekran: 'rapor-gr-ir', calistir: finans.grIr },
  'donem-kapanis': { modul: 'finans', ekran: 'rapor-donem-kapanis', calistir: finans.donemKapanis },
  'kiymet-envanter': { modul: 'finans', ekran: 'rapor-kiymet-envanter', calistir: finans.kiymetEnvanter },
  amortisman: { modul: 'finans', ekran: 'rapor-amortisman', calistir: finans.amortisman },
  'kiymet-tarihce': { modul: 'finans', ekran: 'rapor-kiymet-tarihce', calistir: finans.kiymetTarihce },

  'acik-satis-siparis': { modul: 'satis', ekran: 'rapor-acik-satis-siparis', calistir: ticaret.acikSatisSiparis },
  'sevk-geciken': { modul: 'satis', ekran: 'rapor-sevk-geciken', calistir: ticaret.sevkGeciken },
  'faturalanacak-irsaliye': { modul: 'satis', ekran: 'rapor-faturalanacak-irsaliye', calistir: ticaret.faturalanacakIrsaliye },
  'satis-analiz': { modul: 'satis', ekran: 'rapor-satis-analiz', calistir: ticaret.satisAnaliz },
  'satis-kalemleri': { modul: 'satis', ekran: 'rapor-satis-kalemleri', calistir: ticaret.satisKalemleri },
  'satis-iade': { modul: 'satis', ekran: 'rapor-satis-iade', calistir: ticaret.satisIade },
  'teklif-donusum': { modul: 'satis', ekran: 'rapor-teklif-donusum', calistir: ticaret.teklifDonusum },
  'satis-karlilik': { modul: 'satis', ekran: 'rapor-satis-karlilik', calistir: ticaret.satisKarlilik },

  'acik-sa-siparis': { modul: 'satinalma', ekran: 'rapor-acik-sa-siparis', calistir: ticaret.acikSaSiparis },
  'geciken-sa-teslim': { modul: 'satinalma', ekran: 'rapor-geciken-sa-teslim', calistir: ticaret.gecikenSaTeslim },
  'acik-sa-talep': { modul: 'satinalma', ekran: 'rapor-acik-sa-talep', calistir: ticaret.acikSaTalep },
  'faturasiz-mal-kabul': { modul: 'satinalma', ekran: 'rapor-faturasiz-mal-kabul', calistir: ticaret.faturasizMalKabul },
  'sa-teklif-karsilastirma': { modul: 'satinalma', ekran: 'rapor-sa-teklif-karsilastirma', calistir: ticaret.saTeklifKarsilastirma },
  'sa-analiz': { modul: 'satinalma', ekran: 'rapor-sa-analiz', calistir: ticaret.saAnaliz },
  'tedarikci-degerlendirme': { modul: 'satinalma', ekran: 'tedarikci-degerlendirme', calistir: ticaret.tedarikciDegerlendirme },

  'tarihli-envanter': { modul: 'stok', ekran: 'rapor-tarihli-envanter', calistir: stok.tarihliEnvanter },
  'stok-degerleme': { modul: 'stok', ekran: 'rapor-stok-degerleme', calistir: stok.stokDegerleme },
  'stok-yaslandirma': { modul: 'stok', ekran: 'rapor-stok-yaslandirma', calistir: stok.stokYaslandirma },
  skt: { modul: 'stok', ekran: 'rapor-skt', calistir: stok.sktRapor },
  'emniyet-stok': { modul: 'stok', ekran: 'rapor-emniyet-stok', calistir: stok.emniyetStok },
  'hareketsiz-stok': { modul: 'stok', ekran: 'rapor-hareketsiz-stok', calistir: stok.hareketsizStok },
  abc: { modul: 'stok', ekran: 'rapor-abc', calistir: stok.abcRapor },
  'sayim-fark': { modul: 'stok', ekran: 'rapor-sayim-fark', calistir: stok.sayimFark },
  'yoldaki-stok': { modul: 'stok', ekran: 'rapor-yoldaki-stok', calistir: stok.yoldakiStok },
  'raf-icerik': { modul: 'stok', ekran: 'rapor-raf-icerik', calistir: stok.rafIcerik },
  'toplama-is': { modul: 'stok', ekran: 'rapor-toplama-is', calistir: stok.toplamaIs },

  'isemri-ilerleme': { modul: 'uretim', ekran: 'rapor-isemri-ilerleme', calistir: uretim.isemriIlerleme },
  'eksik-malzeme': { modul: 'uretim', ekran: 'rapor-eksik-malzeme', calistir: uretim.eksikMalzeme },
  'uretim-maliyet-sapma': { modul: 'uretim', ekran: 'rapor-uretim-maliyet-sapma', calistir: uretim.maliyetSapma },
  'fire-verim': { modul: 'uretim', ekran: 'rapor-fire-verim', calistir: uretim.fireVerim },
  durus: { modul: 'uretim', ekran: 'rapor-durus', calistir: uretim.durus },
  'nerede-kullanilir': { modul: 'uretim', ekran: 'rapor-nerede-kullanilir', calistir: uretim.neredeKullanilir },
  wip: { modul: 'uretim', ekran: 'rapor-wip', calistir: uretim.wip },
  'stok-ihtiyac': { modul: 'uretim', ekran: 'rapor-stok-ihtiyac', calistir: uretim.stokIhtiyac },
  'acik-fason': { modul: 'uretim', ekran: 'rapor-acik-fason', calistir: uretim.acikFason },
  'fason-maliyet': { modul: 'uretim', ekran: 'rapor-fason-maliyet', calistir: uretim.fasonMaliyet },

  'kalite-ret': { modul: 'kalite', ekran: 'rapor-kalite-ret', calistir: diger.kaliteRet },
  'capa-yas': { modul: 'kalite', ekran: 'rapor-capa-yas', calistir: diger.capaYas },
  'kalibrasyon-vade': { modul: 'kalite', ekran: 'rapor-kalibrasyon-vade', calistir: diger.kalibrasyonVade },
  'tedarikci-kalite': { modul: 'kalite', ekran: 'rapor-tedarikci-kalite', calistir: diger.tedarikciKalite },

  kadro: { modul: 'insan-kaynaklari', ekran: 'rapor-kadro', calistir: diger.kadro },
  'giris-cikis': { modul: 'insan-kaynaklari', ekran: 'rapor-giris-cikis', calistir: diger.girisCikis },
  devamsizlik: { modul: 'insan-kaynaklari', ekran: 'rapor-devamsizlik', calistir: diger.devamsizlik },
  'izin-kullanim': { modul: 'insan-kaynaklari', ekran: 'rapor-izin-kullanim', calistir: diger.izinKullanim },
  'bordro-icmal': { modul: 'insan-kaynaklari', ekran: 'hr-rapor-icmal', calistir: diger.bordroIcmal, bordro: true },
  'kidem-yuku': { modul: 'insan-kaynaklari', ekran: 'rapor-kidem-yuku', calistir: diger.kidemYuku, bordro: true },

  'crm-huni': { modul: 'crm', ekran: 'rapor-crm-huni', calistir: diger.crmHuni },
  'crm-kazanilan': { modul: 'crm', ekran: 'rapor-crm-kazanilan', calistir: diger.crmKazanilan },
  'crm-faaliyet-gecikme': { modul: 'crm', ekran: 'rapor-crm-faaliyet-gecikme', calistir: diger.crmFaaliyetGecikme },

  'ebelge-ozet': { modul: 'cari', ekran: 'rapor-ebelge-ozet', calistir: diger.ebelgeOzet },
  'ebelge-hata': { modul: 'cari', ekran: 'rapor-ebelge-hata', calistir: diger.ebelgeHata },
  'gelen-ebelge': { modul: 'cari', ekran: 'rapor-gelen-ebelge', calistir: diger.gelenEbelge },

  'yonetim-pano': { modul: 'finans', ekran: 'rapor-yonetim-pano', calistir: diger.yonetimPano },
  'proje-maliyet': { modul: 'proje', ekran: 'rapor-proje-maliyet', calistir: diger.projeMaliyet },
  'bakim-maliyet': { modul: 'bakim', ekran: 'rapor-bakim-maliyet', calistir: diger.bakimMaliyet },
  'geciken-periyodik': { modul: 'bakim', ekran: 'rapor-geciken-periyodik', calistir: diger.gecikenPeriyodik },
};

module.exports = { KATALOG };
