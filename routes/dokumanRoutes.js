'use strict';

const express = require('express');
const router = express.Router();
const pool = require('../db');
const c = require('../src/controllers/dokumanController');
const svc = require('../src/services/dokumanService');

function companyFilter(req) {
  return Number(req.headers['x-firma-id'] || req.query.company_id || req.body?.company_id) || null;
}

async function companyRow(req) {
  const id = companyFilter(req);
  if (id) {
    const r = await pool.query('SELECT id, company_code FROM companies WHERE id=$1', [id]);
    return r.rows[0];
  }
  if (req.body?.firma_kodu) {
    const r = await pool.query('SELECT id, company_code FROM companies WHERE company_code=$1', [req.body.firma_kodu]);
    return r.rows[0];
  }
  return null;
}

router.get('/dokuman-tipleri', async (req, res) => {
  try {
    const company = await companyRow(req);
    if (company) await svc.ensureTypeSeed(pool, company);
    const r = await pool.query(
      `SELECT id, company_id, firma_kodu, tip_kodu, aciklama, numara_oneki, son_numara, revizyon_aktif_mi, revizyon_hane_sayisi,
              varsayilan_onay_tipi, varsayilan_onay_grubu_kodu, sifreleme_modu, sifre_goster, sifre_indir, sifre_paylas,
              sifre_degistir, sifre_sil, filigran_aktif_mi, filigran_sablonu, arsiv_suresi_gun, varsayilan_saklama_gun
       FROM dokuman_tipleri WHERE ($1::int IS NULL OR company_id=$1) ORDER BY tip_kodu`,
      [company?.id || null],
    );
    res.json(r.rows);
  } catch (err) { c.sendErr(res, err); }
});

const TEK_KAYIT = [
  ['dokuman-tipleri', 'dokuman_tipleri', true],
  ['dokuman-etiketleri', 'dokuman_etiket_tanimlari', false],
  ['dokuman-tipi-etiketleri', 'dokuman_tipi_etiketleri', false],
  ['dokuman-tipi-yetkileri', 'dokuman_tipi_yetkileri', false],
  ['dokuman-klasorleri', 'dokuman_klasorleri', true],
  ['uygulama-dokuman-kurallari', 'uygulama_dokuman_kurallari', true],
];

for (const [yol, tablo, firmali] of TEK_KAYIT) {
  router.get(`/${yol}/:id`, async (req, res) => {
    try {
      if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ hata: 'Kayıt bulunamadı.', kod: 'DOKUMAN_YOK' });
      const company = await companyRow(req);
      const r = await pool.query(`SELECT * FROM ${tablo} WHERE id=$1`, [req.params.id]);
      const row = r.rows[0];
      if (!row || (firmali && company && !require('../src/utils/firmaScope').kayitFirmaEslesir(company.id, row.company_id))) {
        return res.status(404).json({ hata: 'Kayıt bulunamadı.', kod: 'DOKUMAN_YOK' });
      }
      return res.json(row);
    } catch (err) { return c.sendErr(res, err); }
  });
}

router.post('/dokuman-tipleri', async (req, res) => {
  try {
    const company = await companyRow(req);
    if (!company) return res.status(400).json({ hata: 'Firma zorunlu.' });
    const b = req.body || {};
    if (!b.tip_kodu) return res.status(400).json({ hata: 'Tip kodu zorunlu.' });
    const r = await pool.query(
      `INSERT INTO dokuman_tipleri (company_id, firma_kodu, tip_kodu, aciklama, numara_oneki, revizyon_aktif_mi, revizyon_hane_sayisi,
        varsayilan_onay_tipi, varsayilan_onay_grubu_kodu, sifreleme_modu, sifre_goster, sifre_indir, sifre_paylas, sifre_degistir, sifre_sil,
        filigran_aktif_mi, filigran_sablonu, arsiv_suresi_gun, varsayilan_saklama_gun, olusturan)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
      [company.id, company.company_code, b.tip_kodu, b.aciklama || b.tip_kodu, b.numara_oneki || b.tip_kodu,
        b.revizyon_aktif_mi !== false, b.revizyon_hane_sayisi || 2, b.varsayilan_onay_tipi || 'ONAYSIZ',
        b.varsayilan_onay_grubu_kodu || null, b.sifreleme_modu || 'TERCIHE_GORE', Boolean(b.sifre_goster), Boolean(b.sifre_indir),
        Boolean(b.sifre_paylas), Boolean(b.sifre_degistir), Boolean(b.sifre_sil), Boolean(b.filigran_aktif_mi),
        b.filigran_sablonu || null, b.arsiv_suresi_gun || 365, b.varsayilan_saklama_gun || 365, req.user?.user_code || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.patch('/dokuman-tipleri/:id', async (req, res) => {
  try {
    const cur = await pool.query('SELECT * FROM dokuman_tipleri WHERE id=$1', [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'Doküman tipi bulunamadı.' });
    const used = await pool.query('SELECT 1 FROM dokumanlar WHERE dokuman_tipi_id=$1 LIMIT 1', [req.params.id]);
    const b = req.body || {};
    if (used.rows[0] && ((b.revizyon_aktif_mi != null && b.revizyon_aktif_mi !== cur.rows[0].revizyon_aktif_mi)
      || (b.sifreleme_modu && b.sifreleme_modu !== cur.rows[0].sifreleme_modu))) {
      return res.status(409).json({ hata: 'Revizyon ve şifreleme politikası doküman oluştuktan sonra değiştirilemez.', kod: 'POLITIKA_KILIT' });
    }
    const r = await pool.query(
      `UPDATE dokuman_tipleri SET aciklama=COALESCE($2, aciklama), numara_oneki=COALESCE($3, numara_oneki),
         revizyon_aktif_mi=COALESCE($4, revizyon_aktif_mi), sifreleme_modu=COALESCE($5, sifreleme_modu),
         varsayilan_onay_tipi=COALESCE($6, varsayilan_onay_tipi), filigran_aktif_mi=COALESCE($7, filigran_aktif_mi),
         filigran_sablonu=COALESCE($8, filigran_sablonu), degistiren=$9, degistirme_tarihi=now()
       WHERE id=$1 RETURNING *`,
      [req.params.id, b.aciklama, b.numara_oneki, b.revizyon_aktif_mi, b.sifreleme_modu, b.varsayilan_onay_tipi,
        b.filigran_aktif_mi, b.filigran_sablonu, req.user?.user_code || null],
    );
    res.json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.get('/dokuman-etiketleri', async (req, res) => {
  try {
    const company = await companyRow(req);
    const r = await pool.query(
      'SELECT * FROM dokuman_etiket_tanimlari WHERE ($1::int IS NULL OR company_id=$1) ORDER BY etiket_kodu',
      [company?.id || null],
    );
    res.json(r.rows);
  } catch (err) { c.sendErr(res, err); }
});

router.post('/dokuman-etiketleri', async (req, res) => {
  try {
    const company = await companyRow(req);
    if (!company) return res.status(400).json({ hata: 'Firma zorunlu.' });
    const b = req.body || {};
    const r = await pool.query(
      `INSERT INTO dokuman_etiket_tanimlari (company_id, firma_kodu, etiket_kodu, etiket_adi, veri_tipi, referans_tablo, referans_alan)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [company.id, company.company_code, b.etiket_kodu, b.etiket_adi, b.veri_tipi || 'YAZI', b.referans_tablo || null, b.referans_alan || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.get('/dokuman-tipi-etiketleri', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT e.*, t.etiket_kodu, t.etiket_adi FROM dokuman_tipi_etiketleri e
       JOIN dokuman_etiket_tanimlari t ON t.id=e.etiket_id ORDER BY e.sira_no, e.id`,
    );
    res.json(r.rows);
  } catch (err) { c.sendErr(res, err); }
});

router.post('/dokuman-tipi-etiketleri', async (req, res) => {
  try {
    const b = req.body || {};
    const r = await pool.query(
      `INSERT INTO dokuman_tipi_etiketleri (dokuman_tipi_id, etiket_id, sira_no, zorunlu_mu) VALUES ($1,$2,$3,$4) RETURNING *`,
      [b.dokuman_tipi_id, b.etiket_id, b.sira_no || 1, Boolean(b.zorunlu_mu)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.get('/dokuman-tipi-yetkileri', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM dokuman_tipi_yetkileri ORDER BY id');
    res.json(r.rows);
  } catch (err) { c.sendErr(res, err); }
});

router.post('/dokuman-tipi-yetkileri', async (req, res) => {
  try {
    const b = req.body || {};
    const r = await pool.query(
      `INSERT INTO dokuman_tipi_yetkileri
        (dokuman_tipi_id, kullanici_id, rol_kodu, gorebilir, olusturabilir, degistirebilir, silebilir, kalici_silebilir, indirebilir, yayinlayabilir, dis_paylasabilir)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [b.dokuman_tipi_id, b.kullanici_id || null, b.rol_kodu || null, b.gorebilir !== false, Boolean(b.olusturabilir),
        Boolean(b.degistirebilir), Boolean(b.silebilir), Boolean(b.kalici_silebilir), Boolean(b.indirebilir),
        Boolean(b.yayinlayabilir), Boolean(b.dis_paylasabilir)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.get('/dokuman-klasorleri/agac', async (req, res) => {
  try {
    const company = await companyRow(req);
    const r = await pool.query(
      'SELECT * FROM dokuman_klasorleri WHERE ($1::int IS NULL OR company_id=$1) ORDER BY id',
      [company?.id || null],
    );
    res.json(r.rows);
  } catch (err) { c.sendErr(res, err); }
});

router.get('/dokuman-klasorleri', async (req, res) => {
  try {
    const company = await companyRow(req);
    const r = await pool.query(
      'SELECT * FROM dokuman_klasorleri WHERE ($1::int IS NULL OR company_id=$1) ORDER BY id',
      [company?.id || null],
    );
    res.json(r.rows);
  } catch (err) { c.sendErr(res, err); }
});

router.post('/dokuman-klasorleri', async (req, res) => {
  try {
    const company = await companyRow(req);
    if (!company) return res.status(400).json({ hata: 'Firma zorunlu.' });
    const b = req.body || {};
    const r = await pool.query(
      `INSERT INTO dokuman_klasorleri (company_id, firma_kodu, ust_klasor_id, klasor_adi, klasor_tipi, sahip_kullanici_id)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [company.id, company.company_code, b.ust_klasor_id || null, b.klasor_adi, b.klasor_tipi || 'GENEL', b.sahip_kullanici_id || req.user?.id || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.patch('/dokuman-klasorleri/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const r = await pool.query(
      `UPDATE dokuman_klasorleri SET klasor_adi=COALESCE($2, klasor_adi), ust_klasor_id=COALESCE($3, ust_klasor_id) WHERE id=$1 RETURNING *`,
      [req.params.id, b.klasor_adi, b.ust_klasor_id],
    );
    res.json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.delete('/dokuman-klasorleri/:id', async (req, res) => {
  try {
    const child = await pool.query('SELECT 1 FROM dokuman_klasorleri WHERE ust_klasor_id=$1 LIMIT 1', [req.params.id]);
    if (child.rows[0]) return res.status(409).json({ hata: 'Alt klasörü olan klasör silinemez.' });
    await pool.query('DELETE FROM dokuman_klasor_iliskileri WHERE klasor_id=$1', [req.params.id]);
    await pool.query('DELETE FROM dokuman_klasorleri WHERE id=$1', [req.params.id]);
    const docs = await pool.query('SELECT COUNT(*)::int AS n FROM dokumanlar');
    res.json({ ok: true, dokumanlar_korundu: true, dokuman_sayisi: docs.rows[0].n });
  } catch (err) { c.sendErr(res, err); }
});

router.get('/uygulama-dokuman-kurallari', async (req, res) => {
  try {
    const company = await companyRow(req);
    if (company) await svc.ensureTypeSeed(pool, company);
    const r = await pool.query(
      'SELECT * FROM uygulama_dokuman_kurallari WHERE ($1::int IS NULL OR company_id=$1) ORDER BY modul_kodu',
      [company?.id || null],
    );
    res.json(r.rows);
  } catch (err) { c.sendErr(res, err); }
});

router.post('/uygulama-dokuman-kurallari', async (req, res) => {
  try {
    const company = await companyRow(req);
    if (!company) return res.status(400).json({ hata: 'Firma zorunlu.' });
    const b = req.body || {};
    const types = Array.isArray(b.izinli_dokuman_tipleri)
      ? b.izinli_dokuman_tipleri
      : String(b.izinli_dokuman_tipleri || '').split(',').map((s) => s.trim()).filter(Boolean);
    const r = await pool.query(
      `INSERT INTO uygulama_dokuman_kurallari (company_id, firma_kodu, modul_kodu, izinli_dokuman_tipleri, ust_modul_kodu, ust_baglanti_alani)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (company_id, modul_kodu) DO UPDATE SET izinli_dokuman_tipleri=EXCLUDED.izinli_dokuman_tipleri,
         ust_modul_kodu=EXCLUDED.ust_modul_kodu, ust_baglanti_alani=EXCLUDED.ust_baglanti_alani
       RETURNING *`,
      [company.id, company.company_code, b.modul_kodu, types, b.ust_modul_kodu || null, b.ust_baglanti_alani || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.get('/dokuman-bildirimleri', c.notifications);
router.get('/dokuman-baglantilari/:modul/:kaynakKodu', c.links);

router.post('/dokumanlar', c.create);
router.get('/dokumanlar', c.list);
router.delete('/dokumanlar/paylasim-linki/:linkId', c.revokeShare);
router.patch('/dokumanlar/gorevler/:gorevId/tamamla', c.completeTask);
router.get('/dokumanlar/:id', c.getOne);
router.patch('/dokumanlar/:id', c.patch);
router.get('/dokumanlar/:id/indir', c.download);
router.get('/dokumanlar/:id/imzali-url', c.signed);
router.post('/dokumanlar/:id/kilit', c.lock);
router.post('/dokumanlar/:id/favori', c.favorite);
router.delete('/dokumanlar/:id/klasor/:klasorId', c.detachFolder);
router.delete('/dokumanlar/:id/kalici', c.purge);
router.delete('/dokumanlar/:id', c.remove);
router.post('/dokumanlar/:id/geri-al', c.restore);
router.post('/dokumanlar/:id/revizyonlar', c.addRevision);
router.post('/dokumanlar/:id/revizyonlar/:revId/karar', c.decide);
router.patch('/dokumanlar/:id/revizyonlar/:revId/gecerli-yap', c.makeCurrent);
router.post('/dokumanlar/:id/paylasim-linki', c.share);
router.post('/dokumanlar/:id/gorevler', c.addTask);
router.post('/dokumanlar/:id/iliskili-dokumanlar', c.addRelation);
router.delete('/dokumanlar/:id/iliskili-dokumanlar/:iliskiliId', c.removeRelation);
router.post('/dokumanlar/:id/baglantilar', c.addLink);
router.delete('/dokumanlar/:id/baglantilar/:baglantiId', c.removeLink);
router.post('/dokumanlar/:id/notlar', async (req, res) => {
  try {
    const r = await pool.query(
      'INSERT INTO dokuman_notlari (dokuman_id, not_metni, olusturan) VALUES ($1,$2,$3) RETURNING *',
      [req.params.id, req.body.not_metni, req.user?.user_code || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { c.sendErr(res, err); }
});

router.svc = svc;
module.exports = router;
