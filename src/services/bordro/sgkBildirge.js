'use strict';

/**
 * SGK aylık prim ve hizmet bildirimi (4/a) dosyaları.
 *  - e-Bildirge V2 XML (AYLIKBILDIRGELER, şema sürümü 2.1) — XSD ile doğrulanır.
 *  - MPHB (1003B) "SGK Bildirimleri / Sigortalı Çalışan Bilgileri" giriş tablosu (CSV).
 *
 * Kaynaklar, doğrulanan/doğrulanamayan alanlar: docs/ik-bordro/08_SGK_GIB_BILDIRIM_DOSYALARI.md
 * Maaş, TCKN ve işyeri sicili günlüğe yazılmaz.
 */
const fs = require('fs');
const path = require('path');
const { round2 } = require('./yuvarla');
const { andKapsam, maskeleKimlik } = require('./yetkiKapsam');

const XSD_YOLU = path.join(__dirname, '../../../schemas/sgk/AYLIKBILDIRGELER.xsd');
const KAYNAK_XSD = 'https://ebildirge.sgk.gov.tr/WPEB/jsp/duyuru/meslekkod_files/AYLIKBILDIRGELER.xsd';

const NIHAI_DURUMLAR = ['Kesin', 'OdemeAktarildi', 'Muhasebelesti'];
const HESAPLI_DURUMLAR = ['Hesaplandi', 'KontrolBekliyor', 'Onaylandi', ...NIHAI_DURUMLAR];

// "Prim, ikramiye ve bu nitelikteki istihkak" (kılavuz 3.2.14) için bileşen kodları: sistemde ayrı bir sınıf alanı yok.
const PRIM_IKRAMIYE_KODLARI = ['PRIM', 'IKRAMIYE', 'URETIM_PRIMI'];

// SGK "İşten Ayrılış Nedenleri" tablosu (uyg.sgk.gov.tr/SigortaliTescil/jsp/nedenleryeni.html) — yalnız birebir eşleşenler.
const CIKIS_NEDENI_ESLEME = Object.freeze({
  Istifa: '03', IsverenFeshi: '04', Askerlik: '12', Olum: '10', Evlilik: '13',
});
const CIKIS_NEDENI_KODLARI = Object.freeze([
  1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
  30, 31, 32, 33, 34, 37, 38, 39, 40, 42, 43, 44, 45, 46, 47, 48, 49, 50,
].map((n) => String(n).padStart(2, '0')));

// Eksik gün nedeni kodları (SGK 4/a aylık prim ve hizmet belgesi açıklamaları; 02/14 kullanılmaz).
const EKSIK_GUN_KODLARI = Object.freeze({
  Istirahat: '01', DisiplinCezasi: '03', Gozalti: '04', Tutukluluk: '05', KismiIstihdam: '06', Puantaj: '07',
  Grev: '08', Lokavt: '09', GenelHayatiEtkileyen: '10', DogalAfet: '11', BirdenFazla: '12', Diger: '13',
  Devamsizlik: '15', FesihTarihindeCalismamis: '16', EvHizmetleri: '17', KisaCalisma: '18',
  UcretsizDogumIzni: '19', UcretsizYolIzni: '20', DigerUcretsizIzin: '21',
});

// Belge türü 1 için SGK'nın yayımladığı seçilebilir kanun numaraları (belgeturleri.pdf, Last-Modified 2022-11-23).
const BELGE1_KANUNLARI = new Set(('4857-5084-5350-5510-5615-5746-5921-6111-6486-6645-14447-14857-15746-15921-16322-24447-25225-25510-'
  + '26322-44447-46486-54857-55225-56486-64447-66486-84447-85084-85350-85615-1687-687').split('-'));

const BELGE_TURU = Object.freeze({ Normal: '01', EmekliSGDP: '02' });

function httpErr(status, message, kod, detay) {
  const e = new Error(message);
  e.status = status;
  e.kod = kod;
  if (detay) e.detay = detay;
  return e;
}

/** 26 haneli SGK işyeri sicilini e-Bildirge XSD uzunluklarına (21 + 2 + 3) ve MPHB alanlarına böler. */
function isyeriBol(kod) {
  const s = String(kod || '').replace(/\s+/g, '');
  if (!/^\d{26}$/.test(s)) return null;
  return {
    tam: s,
    isyeriSicil: s.slice(0, 21),
    kontrolNo: s.slice(21, 23),
    araciNo: s.slice(23, 26),
    yeniUnite: s.slice(5, 7),
    eskiUnite: s.slice(7, 9),
    siraNo: s.slice(9, 16),
    il: s.slice(16, 19),
    altIsveren: s.slice(23, 26),
  };
}

/** GGAA biçimi (XSD aralığı 0–3112; kılavuz "Gün/Ay"). */
function gunAy(dateStr) {
  const [, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  return d * 100 + m;
}

function ayIcinde(dateStr, start, end) {
  if (!dateStr) return false;
  const d = String(dateStr).slice(0, 10);
  return d >= String(start).slice(0, 10) && d <= String(end).slice(0, 10);
}

function ayGunSayisi(start, end) {
  const s = Date.UTC(...String(start).slice(0, 10).split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x))));
  const e = Date.UTC(...String(end).slice(0, 10).split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x))));
  return Math.round((e - s) / 86400000) + 1;
}

/** puantajService.hesaplaOzet ile aynı tabanlı gün: tam ay 30, kısmi ay fiili gün. */
function tabanGun({ hire, termination, start, end }) {
  const ps = String(start).slice(0, 10);
  const pe = String(end).slice(0, 10);
  const from = hire && String(hire).slice(0, 10) > ps ? String(hire).slice(0, 10) : ps;
  const to = termination && String(termination).slice(0, 10) < pe ? String(termination).slice(0, 10) : pe;
  if (from > to) return 0;
  const dim = ayGunSayisi(ps, pe);
  const employed = ayGunSayisi(from, to);
  return employed >= dim ? 30 : Math.min(30, employed);
}

/**
 * Eksik gün nedeni: yalnız puantajdaki kategoriler eşlenir; birden fazla neden "12", belirsiz "13".
 * Ücretsiz izin türü (doğum 19 / yol 20) ayrımı puantajda tutulmadığından "21" kullanılır.
 */
function eksikGunNedeni({ ucretsiz = 0, rapor = 0, devamsiz = 0, kismi = false }) {
  const nedenler = [];
  if (rapor > 0) nedenler.push(EKSIK_GUN_KODLARI.Istirahat);
  if (ucretsiz > 0) nedenler.push(EKSIK_GUN_KODLARI.DigerUcretsizIzin);
  if (devamsiz > 0) nedenler.push(EKSIK_GUN_KODLARI.Devamsizlik);
  if (nedenler.length > 1) return { kod: EKSIK_GUN_KODLARI.BirdenFazla, belirsiz: false };
  if (nedenler.length === 1) return { kod: nedenler[0], belirsiz: false };
  if (kismi) return { kod: EKSIK_GUN_KODLARI.KismiIstihdam, belirsiz: false };
  return { kod: EKSIK_GUN_KODLARI.Diger, belirsiz: true };
}

function kanunNormalize(v) {
  const s = String(v == null ? '' : v).trim();
  if (!/^\d{1,5}$/.test(s)) return null;
  return s.padStart(5, '0');
}

function eslemeParse(txt, anahtarKontrol) {
  const out = {};
  if (!txt) return out;
  for (const parca of String(txt).split(',')) {
    const [k, v] = parca.split(':').map((x) => x && x.trim());
    if (!k || !v) throw httpErr(400, `Eşleme biçimi "anahtar:kod,anahtar:kod" olmalı: ${parca}`, 'ESLEME_GECERSIZ');
    if (anahtarKontrol && !anahtarKontrol(k, v)) throw httpErr(400, `Geçersiz eşleme: ${k}:${v}`, 'ESLEME_GECERSIZ');
    out[k] = v;
  }
  return out;
}

function sinirla(txt, n) {
  const s = String(txt == null ? '' : txt).replace(/\s+/g, ' ').trim();
  return s.length > n ? { deger: s.slice(0, n), kisaltildi: true } : { deger: s, kisaltildi: false };
}

const xmlKacis = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Bordro çalışmasından bildirim satırlarını hazırlar.
 * @returns {{run, firma, gruplar: Map, hatalar: object[], uyarilar: object[]}}
 */
async function hazirla(db, { companyId, runId, kapsam, kanunEsleme = {}, cikisNedeni = {} }) {
  const run = (await db.query(
    `SELECT r.*, p.year_no, p.month_no, p.start_date, p.end_date, p.period_code
     FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id WHERE r.id=$1`, [runId],
  )).rows[0];
  if (!run || Number(run.company_id) !== Number(companyId)) throw httpErr(404, 'Bordro çalışması bulunamadı (firma kapsamı).', 'FIRMA_KAPSAM');
  if (run.run_type !== 'Normal') {
    throw httpErr(409, 'Fark bordrosu için SGK bildirimi üretilemez: ek/iptal belge (BELGEMAHIYET E/I) kuralları doğrulanamadı.', 'SGK_FARK_DESTEKLENMIYOR');
  }
  if (!HESAPLI_DURUMLAR.includes(run.status)) throw httpErr(409, `Bu durumdaki çalışma için bildirim hazırlanamaz: ${run.status}`, 'DURUM_UYGUN_DEGIL');

  const firma = (await db.query(`SELECT company_name, address, tax_id FROM companies WHERE id=$1`, [companyId])).rows[0] || {};
  const params = [runId];
  const w = andKapsam(kapsam || { kisitli: false }, 'e', params);
  const satirlar = (await db.query(
    `SELECT l.employee_id, l.sgk_days, l.sgk_base, l.income_tax_base, l.income_tax, l.insured_type AS line_insured_type,
            l.employer_incentive_amount, e.employee_no, e.first_name, e.last_name, e.national_id, e.hire_date, e.termination_date,
            e.insured_type, e.sgk_workplace_code, e.sgk_incentive_code, e.work_type, e.plant_id,
            ts.unpaid_leave_days, ts.sick_days, ts.absence_days, pl.address AS plant_address
     FROM hr_payroll_lines l
     JOIN hr_employees e ON e.id=l.employee_id
     LEFT JOIN hr_timesheets ts ON ts.period_id=$${params.length + 1} AND ts.employee_id=l.employee_id
     LEFT JOIN plants pl ON pl.id=e.plant_id
     WHERE l.run_id=$1 ${w} ORDER BY e.employee_no`,
    [...params, run.period_id],
  )).rows;

  const ids = satirlar.map((s) => s.employee_id);
  const primMap = new Map();
  const cikisMap = new Map();
  if (ids.length) {
    for (const r of (await db.query(
      `SELECT employee_id, SUM(sgk_amount) AS tutar FROM hr_payroll_line_items
       WHERE run_id=$1 AND kind='Kazanc' AND component_code = ANY($2::text[]) GROUP BY employee_id`,
      [runId, PRIM_IKRAMIYE_KODLARI],
    )).rows) primMap.set(r.employee_id, Number(r.tutar));
    for (const r of (await db.query(
      `SELECT DISTINCT ON (employee_id) employee_id, reason_code FROM hr_terminations
       WHERE company_id=$1 AND employee_id = ANY($2::int[]) AND termination_date BETWEEN $3::date AND $4::date
         AND COALESCE(status,'') <> 'Iptal'
       ORDER BY employee_id, id DESC`,
      [companyId, ids, run.start_date, run.end_date],
    )).rows) cikisMap.set(r.employee_id, r.reason_code);
  }

  const hatalar = [];
  const uyarilar = [];
  const gruplar = new Map();
  const uyar = (kod, s, metin) => uyarilar.push({ kod, employee_id: s.employee_id, employee_no: s.employee_no, metin });
  const hata = (kod, s, metin) => hatalar.push({ kod, employee_id: s.employee_id, employee_no: s.employee_no, metin });
  const teshvikliler = new Set();

  for (const s of satirlar) {
    const isyeri = isyeriBol(s.sgk_workplace_code);
    if (!isyeri) { hata('ISYERI_SICIL_GECERSIZ', s, 'SGK işyeri sicil no (personel kartı) 26 haneli sayısal olmalı; personel dosyaya alınmadı.'); continue; }
    const tckn = String(s.national_id || '').replace(/\s+/g, '');
    if (!/^[1-9]\d{10}$/.test(tckn)) { hata('TCKN_GECERSIZ', s, 'T.C. kimlik no (11 hane) eksik/geçersiz; personel dosyaya alınmadı.'); continue; }
    const belgeTuru = BELGE_TURU[s.insured_type];
    if (!belgeTuru) { hata('BELGE_TURU_ESLENEMEDI', s, `Sigortalı türü için belge türü bilinmiyor: ${s.insured_type}`); continue; }
    if (!s.first_name || !s.last_name) { hata('AD_SOYAD_EKSIK', s, 'Ad/soyad eksik.'); continue; }

    const ad = sinirla(s.first_name, 18);
    const soyad = sinirla(s.last_name, 18);
    if (ad.kisaltildi || soyad.kisaltildi) uyar('AD_SOYAD_KISALTILDI', s, 'Ad/soyad 18 karakteri aşıyor (XSD sınırı); SGK kaydıyla birebir olduğunu kontrol edin.');

    let kanun = '00000';
    if (belgeTuru === '01') {
      const tesvikKodu = s.sgk_incentive_code || 'IND2';
      if (Number(s.employer_incentive_amount) > 0) {
        const k = kanunEsleme[tesvikKodu];
        if (k) {
          kanun = kanunNormalize(k);
          if (!kanun) { hata('KANUN_GECERSIZ', s, `Kanun kodu 5 haneli sayı olmalı: ${k}`); continue; }
          if (!BELGE1_KANUNLARI.has(String(Number(kanun)))) uyar('KANUN_LISTEDE_YOK', s, `Kanun ${kanun}, SGK'nın yayımladığı (2022-11-23) belge 1 listesinde yok; güncelliğini doğrulayın.`);
        } else {
          teshvikliler.add(s.employee_id);
          uyar('TESVIK_KANUN_ESLENMEDI', s, `Bordroda işveren teşviki var (${tesvikKodu}) ama bildirimde kanun kodu "00000" gidiyor; kanun eşlemesi verin (kanun=${tesvikKodu}:XXXXX).`);
        }
      }
    }

    const taban = tabanGun({ hire: s.hire_date, termination: s.termination_date, start: run.start_date, end: run.end_date });
    const gun = Math.round(Number(s.sgk_days || 0));
    if (Math.abs(gun - Number(s.sgk_days || 0)) > 1e-9) uyar('GUN_YUVARLANDI', s, `Prim ödeme günü kesirli (${s.sgk_days}); tam sayıya yuvarlandı.`);
    const pek = round2(s.sgk_base);
    const primIkr = Math.min(round2(primMap.get(s.employee_id) || 0), pek);

    const girisAy = ayIcinde(s.hire_date, run.start_date, run.end_date);
    const cikisAy = ayIcinde(s.termination_date, run.start_date, run.end_date);
    const eksik = Math.max(0, taban - gun);
    let eksikNeden = null;
    if (eksik > 0) {
      const n = eksikGunNedeni({
        ucretsiz: Number(s.unpaid_leave_days || 0), rapor: Number(s.sick_days || 0), devamsiz: Number(s.absence_days || 0), kismi: s.work_type === 'KismiZamanli',
      });
      eksikNeden = n.kod;
      if (n.belirsiz) uyar('EKSIK_GUN_NEDENI_BELIRSIZ', s, `${eksik} eksik gün için puantajda neden yok; "13 Diğer" yazıldı, gerçek nedeni kontrol edin.`);
    }

    let cikisKodu = null;
    if (cikisAy) {
      cikisKodu = cikisNedeni[String(s.employee_id)] || cikisNedeni[s.employee_no] || CIKIS_NEDENI_ESLEME[cikisMap.get(s.employee_id)] || null;
      if (cikisKodu && !CIKIS_NEDENI_KODLARI.includes(String(cikisKodu).padStart(2, '0'))) { hata('CIKIS_NEDENI_GECERSIZ', s, `SGK işten ayrılış nedeni tablosunda yok: ${cikisKodu}`); continue; }
      if (!cikisKodu) { hata('ISTEN_CIKIS_NEDENI_ESLENEMEDI', s, `İşten çıkış nedeni (${cikisMap.get(s.employee_id) || 'kayıt yok'}) SGK koduna birebir eşlenemedi; cikis=<personel_id>:<kod> verin.`); continue; }
    }
    if (Number(s.sick_days || 0) > 0) uyar('RAPCALISTI_DOGRULANAMADI', s, 'İstirahatli personel: "istirahatte çalışmamıştır" (RAPCALISTI) kod anlamı doğrulanamadığı için yazılmadı.');

    const sat = {
      employee_id: s.employee_id, employee_no: s.employee_no, tckn, ad: ad.deger, soyad: soyad.deger,
      belgeTuru, kanun, gun, pek, primIkramiye: primIkr, hakEdilenUcret: round2(pek - primIkr),
      girisGunAy: girisAy ? gunAy(s.hire_date) : null, cikisGunAy: cikisAy ? gunAy(s.termination_date) : null,
      eksikGun: eksik, eksikGunNedeni: eksikNeden, istenCikisNedeni: cikisKodu ? String(cikisKodu).padStart(2, '0') : null,
      gvMatrah: round2(s.income_tax_base), gvKesinti: round2(s.income_tax), plantAddress: s.plant_address,
    };
    if (!gruplar.has(isyeri.tam)) gruplar.set(isyeri.tam, { isyeri, satirlar: [] });
    gruplar.get(isyeri.tam).satirlar.push(sat);
  }
  return { run, firma, gruplar, hatalar, uyarilar };
}

/** @returns {string} UTF-8 XML (AYLIKBILDIRGELER, v2.1) */
function xmlUret({ run, firma, grup }) {
  const unvan = sinirla(firma.company_name, 50);
  const adresKaynak = firma.address || grup.satirlar.find((s) => s.plantAddress)?.plantAddress || '';
  const adres = sinirla(adresKaynak, 50);
  if (!unvan.deger) throw httpErr(422, 'Firma unvanı boş.', 'ISYERI_UNVAN_YOK');
  if (!adres.deger) throw httpErr(422, 'İşyeri adresi (firma/iş yeri kartı) boş; XSD 1–50 karakter ister.', 'ISYERI_ADRES_YOK');
  const vergiNo = /^\d{10,11}$/.test(String(firma.tax_id || '').trim()) ? String(firma.tax_id).trim() : null;
  const { isyeri } = grup;

  const belgeler = new Map();
  for (const s of grup.satirlar) {
    const key = `${s.belgeTuru}|${s.kanun}`;
    if (!belgeler.has(key)) belgeler.set(key, []);
    belgeler.get(key).push(s);
  }
  const L = ['<?xml version="1.0" encoding="UTF-8"?>', '<AYLIKBILDIRGELER>'];
  L.push(`  <ISYERI ISYERISICIL="${isyeri.isyeriSicil}" KONTROLNO="${isyeri.kontrolNo}" ISYERIARACINO="${isyeri.araciNo}" ISYERIUNVAN="${xmlKacis(unvan.deger)}" ISYERIADRES="${xmlKacis(adres.deger)}"${vergiNo ? ` ISYERIVERGINO="${vergiNo}"` : ''}/>`);
  L.push(`  <BORDRO DONEMAY="${run.month_no}" DONEMYIL="${run.year_no}" BELGEMAHIYET="A"/>`);
  for (const [key, list] of belgeler) {
    const [tur, kanun] = key.split('|');
    L.push(`  <BILDIRGELER BELGETURU="${tur}" KANUN="${kanun}">`, '    <SIGORTALILAR>');
    list.forEach((s, i) => {
      const a = [`SIRA="${i + 1}"`, `TCKNO="${s.tckn}"`, `AD="${xmlKacis(s.ad)}"`, `SOYAD="${xmlKacis(s.soyad)}"`, `PEK="${s.pek.toFixed(2)}"`];
      if (s.primIkramiye > 0) a.push(`PRIM_IKRAMIYE="${s.primIkramiye.toFixed(2)}"`);
      a.push(`GUN="${s.gun}"`);
      if (s.girisGunAy != null) a.push(`GIRISGUN="${s.girisGunAy}"`);
      if (s.cikisGunAy != null) a.push(`CIKISGUN="${s.cikisGunAy}"`);
      if (s.eksikGun > 0) a.push(`EKSIKGUNSAYISI="${s.eksikGun}"`, `EKSIKGUNNEDENI="${Number(s.eksikGunNedeni)}"`);
      if (s.istenCikisNedeni) a.push(`ISTENCIKISNEDENI="${Number(s.istenCikisNedeni)}"`);
      L.push(`      <SIGORTALI ${a.join(' ')}/>`);
    });
    L.push('    </SIGORTALILAR>', '  </BILDIRGELER>');
  }
  L.push('</AYLIKBILDIRGELER>');
  const kisaltma = [];
  if (unvan.kisaltildi) kisaltma.push({ kod: 'ISYERI_UNVAN_KISALTILDI', metin: 'Firma unvanı 50 karakterle sınırlandı (XSD).' });
  if (adres.kisaltildi) kisaltma.push({ kod: 'ISYERI_ADRES_KISALTILDI', metin: 'İşyeri adresi 50 karakterle sınırlandı (XSD).' });
  return { xml: `${L.join('\n')}\n`, kisaltma };
}

let xsdIcerik = null;
/** XSD (libxml2/xmllint-wasm) doğrulaması. */
async function xmlDogrula(xml) {
  if (!xsdIcerik) xsdIcerik = fs.readFileSync(XSD_YOLU, 'utf8');
  const { validateXML } = require('xmllint-wasm');
  const r = await validateXML({ xml: [{ fileName: 'bildirge.xml', contents: xml }], schema: { fileName: 'AYLIKBILDIRGELER.xsd', contents: xsdIcerik } });
  return {
    gecerli: Boolean(r.valid),
    hatalar: (r.errors || []).map((e) => ({ metin: e.message || e.rawMessage || String(e), satir: e.loc && e.loc.lineNumber })),
  };
}

const csvKacis = (v) => { const t = v == null ? '' : String(v); return /[";\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

const MPHB_KOLONLAR = [
  'belge_mahiyeti', 'belge_turu', 'kanun_no', 'yeni_unite', 'eski_unite', 'isyeri_sira_no', 'il_kodu', 'alt_isveren_kodu',
  'tckn', 'ad', 'soyad', 'prim_odeme_gunu', 'hak_edilen_ucret', 'prim_ikramiye', 'ise_giris_gun_ay', 'isten_cikis_gun_ay',
  'isten_cikis_nedeni', 'eksik_gun_sayisi', 'eksik_gun_nedeni', 'tahakkuk_nedeni', 'hizmet_donem_ay', 'hizmet_donem_yil',
  'gelir_vergisi_matrahi', 'gelir_vergisi_kesintisi',
];

/**
 * MPHB 1003B "Sigortalı Çalışan Bilgileri" tablosu için giriş listesi (kılavuz 3.2). Beyannamenin XML'i (MUHSGK2) üretilmez.
 * Tahakkuk nedeni "A" (yasal süresinde) sabittir; süresinden sonra verilecekse "B" elle değiştirilmelidir.
 */
function mphbCsv({ run, grup }) {
  const { isyeri } = grup;
  const sat = [MPHB_KOLONLAR.join(';')];
  for (const s of grup.satirlar) {
    sat.push([
      'A', s.belgeTuru, s.kanun, isyeri.yeniUnite, isyeri.eskiUnite, isyeri.siraNo, isyeri.il, isyeri.altIsveren,
      s.tckn, s.ad, s.soyad, s.gun, s.hakEdilenUcret.toFixed(2), s.primIkramiye.toFixed(2), s.girisGunAy ?? '', s.cikisGunAy ?? '',
      s.istenCikisNedeni ?? '', s.eksikGun || '', s.eksikGunNedeni ?? '', 'A', run.month_no, run.year_no,
      s.gvMatrah.toFixed(2), s.gvKesinti.toFixed(2),
    ].map(csvKacis).join(';'));
  }
  return `\ufeff${sat.join('\n')}\n`;
}

/** Önizleme: TCKN maskeli; ücret/PEK/vergi tutarları yalnız hassas veri yetkisi varsa. */
function onizleme({ run, grup, hassas }) {
  return {
    isyeri_sicil_maskeli: `${'•'.repeat(18)}${grup.isyeri.tam.slice(-8)}`,
    personel: grup.satirlar.length,
    toplam_gun: grup.satirlar.reduce((a, s) => a + s.gun, 0),
    ...(hassas ? { toplam_pek: round2(grup.satirlar.reduce((a, s) => a + s.pek, 0)) } : {}),
    satirlar: grup.satirlar.map((s) => ({
      employee_id: s.employee_id, employee_no: s.employee_no, tckn: maskeleKimlik(s.tckn), ad: s.ad, soyad: s.soyad,
      belge_turu: s.belgeTuru, kanun: s.kanun, gun: s.gun, eksik_gun: s.eksikGun, eksik_gun_nedeni: s.eksikGunNedeni,
      giris_gun_ay: s.girisGunAy, cikis_gun_ay: s.cikisGunAy, isten_cikis_nedeni: s.istenCikisNedeni,
      ...(hassas ? { pek: s.pek, prim_ikramiye: s.primIkramiye, hak_edilen_ucret: s.hakEdilenUcret, gv_matrahi: s.gvMatrah, gv_kesintisi: s.gvKesinti } : {}),
    })),
    donem: { yil: run.year_no, ay: run.month_no },
  };
}

module.exports = {
  hazirla, xmlUret, xmlDogrula, mphbCsv, onizleme, eslemeParse,
  isyeriBol, gunAy, tabanGun, eksikGunNedeni, kanunNormalize,
  NIHAI_DURUMLAR, CIKIS_NEDENI_KODLARI, CIKIS_NEDENI_ESLEME, EKSIK_GUN_KODLARI, KAYNAK_XSD,
};
