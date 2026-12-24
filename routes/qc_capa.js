const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { durumGecis, assertPutDurumSabit } = require('../src/utils/durumGecis');

const CAPA_GECIS = { Devam: ['Acik'], Kapali: ['Acik', 'Devam'], Iptal: ['Acik', 'Devam'] };

const CAPA_STATUSES = ['Acik', 'Devam', 'Kapali', 'Iptal'];
const CAPA_KAYNAKLARI = ['MusteriSikayeti', 'IcDenetim', 'TedarikciUygunsuzlugu', 'SurekliIyilestirme'];

function invalidStatus(status) {
  return status != null && status !== '' && !CAPA_STATUSES.includes(status);
}

async function fetchById(id) {
  const r = await pool.query(
    `
    SELECT c.*, u.id AS uygunsuzluk_no, u.description AS uygunsuzluk_aciklama,
           k.user_code AS sorumlu_kodu
    FROM qc_capa c
    LEFT JOIN qc_nonconformances u ON u.id = c.nonconformance_id
    LEFT JOIN users k ON k.id = c.owner_user_id
    WHERE c.id = $1
    `,
    [id]
  );
  return r.rows[0] || null;
}

router.get('/', async (req, res, next) => {
  try {
    const where = [];
    const params = [];
    const firmaId = companyIdFromReq(req);
    if (firmaId) {
      params.push(firmaId);
      where.push(`c.company_id = $${params.length}`);
    }
    if (req.query.status) {
      params.push(req.query.status);
      where.push(`c.status = $${params.length}`);
    }
    const r = await pool.query(
      `
      SELECT c.*, u.id AS uygunsuzluk_no
      FROM qc_capa c
      LEFT JOIN qc_nonconformances u ON u.id = c.nonconformance_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY c.id DESC
      `,
      params
    );
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await fetchById(req.params.id);
    if (!row) return res.status(404).json({ hata: 'CAPA bulunamadı.' });
    res.json(row);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { title: baslik, description, nonconformance_id, owner_user_id, target_date, status, source_type, source_ref } = req.body || {};
    if (!baslik) return res.status(400).json({ hata: 'baslik zorunlu.' });
    if (!nonconformance_id && !CAPA_KAYNAKLARI.includes(source_type)) {
      return res.status(400).json({
        hata: `CAPA kaynağı zorunlu: uygunsuzluk seçin veya kaynak türü verin (${CAPA_KAYNAKLARI.join(', ')}).`,
        kod: 'CAPA_KAYNAK_ZORUNLU',
      });
    }
    if (invalidStatus(status)) {
      return res.status(400).json({ hata: `Geçersiz durum: ${status}. İzin verilenler: ${CAPA_STATUSES.join(', ')}.` });
    }
    const id = await withTransaction(pool, async (client) => {
      let firmaId = companyIdFromReq(req) || req.body?.company_id || null;
      if (!firmaId && nonconformance_id) {
        const nc = await client.query(
          `SELECT o.company_id FROM qc_nonconformances n LEFT JOIN qc_orders o ON o.id = n.order_id WHERE n.id = $1`,
          [nonconformance_id]
        ).catch(() => ({ rows: [] }));
        firmaId = nc.rows[0]?.company_id || null;
      }
      const no = await nextDocumentNo(client, 'CAPA');
      const r = await client.query(
        `
        INSERT INTO qc_capa (capa_no, nonconformance_id, title, description, owner_user_id, target_date, status, company_id, source_type, source_ref)
        VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,'Acik'),$8,$9,$10)
        RETURNING id
        `,
        [no, nonconformance_id || null, baslik, description || null, owner_user_id || null, target_date || null, status || null, firmaId,
          nonconformance_id ? 'Uygunsuzluk' : source_type, source_ref || null]
      );
      return r.rows[0].id;
    });
    res.status(201).json(await fetchById(id));
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const mevcut = await pool.query('SELECT status FROM qc_capa WHERE id=$1', [req.params.id]);
    if (!mevcut.rows[0]) return res.status(404).json({ hata: 'CAPA bulunamadı.' });
    assertPutDurumSabit(mevcut.rows[0].status, req.body);
    if (['Kapali', 'Iptal'].includes(String(mevcut.rows[0].status))) {
      return res.status(409).json({ hata: 'Kapanmış CAPA düzeltilemez.', kod: 'BELGE_KILITLI' });
    }
    const fields = ['title', 'description', 'nonconformance_id', 'owner_user_id', 'target_date', 'source_type', 'source_ref'];
    const sets = [];
    const params = [req.params.id];
    for (const f of fields) {
      if (req.body[f] !== undefined) {
        params.push(req.body[f]);
        sets.push(`${f}=$${params.length}`);
      }
    }
    if (!sets.length) return res.status(400).json({ hata: 'Güncellenecek alan yok.' });
    const r = await pool.query(
      `UPDATE qc_capa SET ${sets.join(',')} WHERE id=$1 RETURNING id`,
      params
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'CAPA bulunamadı.' });
    res.json(await fetchById(req.params.id));
  } catch (err) {
    next(err);
  }
});

async function capaGecis(req, res, hedef) {
  try {
    await durumGecis(pool, {
      table: 'qc_capa', id: req.params.id, hedef, izin: CAPA_GECIS, notFound: 'CAPA bulunamadı.',
    });
    res.json(await fetchById(req.params.id));
  } catch (err) {
    sendRouteError(res, err);
  }
}

router.post('/:id/devam', (req, res) => capaGecis(req, res, 'Devam'));
router.post('/:id/kapat', (req, res) => capaGecis(req, res, 'Kapali'));
router.post('/:id/iptal', (req, res) => capaGecis(req, res, 'Iptal'));

const { registerIdCrud } = require('../src/utils/registerIdCrud');
registerIdCrud(router, pool, {
  path: '',
  table: 'qc_capa',
  notFound: 'CAPA bulunamadı.',
  skipGet: true,
  skipPut: true,
});

module.exports = router;
