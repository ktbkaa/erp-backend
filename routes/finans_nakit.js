const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { reqUserCode } = require('../src/utils/yetki');
const { createJournalEntry, resolveAccountId, fisTersKayit } = require('../src/services/muhasebeMotorService');
const { registerIdCrud } = require('../src/utils/registerIdCrud');
const { sendRouteError } = require('../src/middleware/errorHandler');

async function listBanks(firmaId) {
  const r = await pool.query(
    `
    SELECT b.*, h.account_code AS gl_account_code, bk.bank_name
    FROM fin_bank_accounts b
    LEFT JOIN gl_accounts h ON h.id=b.gl_account_id
    LEFT JOIN banks bk ON bk.id=b.bank_id
    WHERE ($1::int IS NULL OR b.company_id=$1 OR b.company_id IS NULL)
    ORDER BY b.id DESC
    `,
    [firmaId]
  );
  return r.rows;
}

router.get('/banka-hesaplari', async (req, res, next) => {
  try {
    res.json(await listBanks(companyIdFromReq(req)));
  } catch (err) {
    next(err);
  }
});

router.post('/banka-hesaplari', async (req, res, next) => {
  try {
    const firmaId = companyIdFromReq(req);
    const { account_code, account_name, bank_id, iban, currency_code, gl_account_id } = req.body || {};
    if (!account_name) return res.status(400).json({ hata: 'account_name zorunlu.' });
    const kod = account_code || (await withTransaction(pool, (c) => nextDocumentNo(c, 'FIN_BANKA_HESAP')));
    const r = await pool.query(
      `
      INSERT INTO fin_bank_accounts
        (company_id, account_code, account_name, bank_id, iban, currency_code, gl_account_id)
      VALUES ($1,$2,$3,$4,$5,COALESCE($6,'TRY'),$7) RETURNING *
      `,
      [firmaId, kod, account_name, bank_id || null, iban || null, currency_code, gl_account_id || null]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.get('/kasa-hesaplari', async (req, res, next) => {
  try {
    const firmaId = companyIdFromReq(req);
    const r = await pool.query(
      `
      SELECT k.*, h.account_code AS gl_account_code
      FROM fin_cash_accounts k
      LEFT JOIN gl_accounts h ON h.id=k.gl_account_id
      WHERE ($1::int IS NULL OR k.company_id=$1 OR k.company_id IS NULL)
      ORDER BY k.id DESC
      `,
      [firmaId]
    );
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/kasa-hesaplari', async (req, res, next) => {
  try {
    const firmaId = companyIdFromReq(req);
    const { cash_code, cash_name, currency_code, gl_account_id } = req.body || {};
    if (!cash_name) return res.status(400).json({ hata: 'cash_name zorunlu.' });
    const kod = cash_code || (await withTransaction(pool, (c) => nextDocumentNo(c, 'FIN_KASA')));
    const r = await pool.query(
      `
      INSERT INTO fin_cash_accounts (company_id, cash_code, cash_name, currency_code, gl_account_id)
      VALUES ($1,$2,$3,COALESCE($4,'TRY'),$5) RETURNING *
      `,
      [firmaId, kod, cash_name, currency_code, gl_account_id || null]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

const HAREKET_SELECT = `
  SELECT n.*, c.partner_name,
         n.counter_account_code AS karsi_hesap_kodu,
         n.post_to_gl AS muhasebelestir,
         b.account_name AS bank_account_name, b.account_code AS bank_account_code,
         k.cash_name, k.cash_code,
         cb.account_name AS counter_bank_account_name,
         ck.cash_name AS counter_cash_name
  FROM fin_cash_movements n
  LEFT JOIN partners c ON c.id=n.partner_id
  LEFT JOIN fin_bank_accounts b ON b.id=n.bank_account_id
  LEFT JOIN fin_cash_accounts k ON k.id=n.cash_account_id
  LEFT JOIN fin_bank_accounts cb ON cb.id=n.counter_bank_account_id
  LEFT JOIN fin_cash_accounts ck ON ck.id=n.counter_cash_account_id
`;

function firmaEslesir(row, firmaId) {
  if (!firmaId) return true;
  if (row.company_id == null) return true;
  return Number(row.company_id) === Number(firmaId);
}

async function nakitGlHesap(client, { bankAccountId, cashAccountId, countryCode }) {
  let nakitHesapId = null;
  if (bankAccountId) {
    const bh = await client.query(`SELECT gl_account_id FROM fin_bank_accounts WHERE id=$1`, [bankAccountId]);
    nakitHesapId = bh.rows[0]?.gl_account_id;
  } else if (cashAccountId) {
    const kh = await client.query(`SELECT gl_account_id FROM fin_cash_accounts WHERE id=$1`, [cashAccountId]);
    nakitHesapId = kh.rows[0]?.gl_account_id;
  }
  if (!nakitHesapId) {
    nakitHesapId = await resolveAccountId(client, {
      account_code: bankAccountId ? '102.01.001' : '100.01.001',
      country_code: countryCode || 'TR',
    });
  }
  return nakitHesapId;
}

async function muhasebelestirHareket(client, har, req) {
  const country = 'TR';
  const t = Number(har.amount);
  const description = har.description;
  let lines;
  let fisTipi;
  if (har.direction === 'Virman') {
    const kaynakId = await nakitGlHesap(client, {
      bankAccountId: har.bank_account_id,
      cashAccountId: har.cash_account_id,
      countryCode: country,
    });
    const hedefId = await nakitGlHesap(client, {
      bankAccountId: har.counter_bank_account_id,
      cashAccountId: har.counter_cash_account_id,
      countryCode: country,
    });
    lines = [
      { account_id: hedefId, debit: t, credit: 0, description },
      { account_id: kaynakId, debit: 0, credit: t, description },
    ];
    fisTipi = 'Mahsup';
  } else {
    const nakitHesapId = await nakitGlHesap(client, {
      bankAccountId: har.bank_account_id,
      cashAccountId: har.cash_account_id,
      countryCode: country,
    });
    const karsiKod = har.counter_account_code || (har.direction === 'Giris' ? '120.01.001' : '320.01.001');
    const karsiId = await resolveAccountId(client, { account_code: karsiKod, country_code: country });
    lines = har.direction === 'Cikis'
      ? [
        { account_id: karsiId, debit: t, credit: 0, description },
        { account_id: nakitHesapId, debit: 0, credit: t, description },
      ]
      : [
        { account_id: nakitHesapId, debit: t, credit: 0, description },
        { account_id: karsiId, debit: 0, credit: t, description },
      ];
    fisTipi = har.direction === 'Giris' ? 'Tahsilat' : 'Tediye';
  }
  const fis = await createJournalEntry(client, {
    firmaId: har.company_id,
    ulkeKodu: country,
    fisTipi,
    belgeTarihi: har.movement_date,
    description: description || `${har.direction} ${har.movement_no}`,
    paraBirimi: har.currency_code || 'TRY',
    exchange_rate: har.exchange_rate || 1,
    lines,
    kaynakBelgeTipi: 'NAKIT_HAREKET',
    kaynakBelgeId: har.id,
    olusturanKullanici: reqUserCode(req),
    kesinlestir: true,
  });
  await client.query(`UPDATE fin_cash_movements SET gl_document_id=$2, status='Onayli' WHERE id=$1`, [har.id, fis.id]);
  return fis;
}

function validateHareketBody(body) {
  const direction = body.direction;
  if (!['Giris', 'Cikis', 'Virman'].includes(direction)) {
    return 'direction Giris|Cikis|Virman olmalı.';
  }
  if (!(Number(body.amount) > 0)) return 'tutar > 0 olmalı.';
  if (!body.bank_account_id && !body.cash_account_id) {
    return 'bank_account_id veya cash_account_id gerekli.';
  }
  if (direction === 'Virman') {
    if (!body.counter_bank_account_id && !body.counter_cash_account_id) {
      return 'Virman için karşı banka veya kasa hesabı gerekli.';
    }
    if (body.bank_account_id && Number(body.bank_account_id) === Number(body.counter_bank_account_id)) {
      return 'Virman kaynak ve hedef banka hesabı aynı olamaz.';
    }
    if (body.cash_account_id && Number(body.cash_account_id) === Number(body.counter_cash_account_id)) {
      return 'Virman kaynak ve hedef kasa hesabı aynı olamaz.';
    }
  }
  return null;
}

router.get('/hareketler', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const r = await pool.query(
      `${HAREKET_SELECT}
       WHERE ($1::int IS NULL OR n.company_id=$1 OR n.company_id IS NULL)
       ORDER BY n.id DESC`,
      [firmaId]
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

/**
 * Nakit hareket.
 * status=Taslak: yalnız belge. status yok veya Onayli: eski davranış, hemen Onayli.
 * Demo / simülasyon POST'ları status göndermez; onlar bozulmaz.
 */
router.post('/hareketler', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const body = req.body || {};
    const hata = validateHareketBody(body);
    if (hata) return res.status(400).json({ hata });
    const istenen = String(body.status || '').trim();
    const taslak = istenen === 'Taslak' || istenen === 'DRAFT';
    const postToGl = Boolean(body.muhasebelestir || body.post_to_gl);

    const result = await withTransaction(pool, async (client) => {
      const no = await nextDocumentNo(client, 'FIN_NAKIT_HAREKET');
      const ins = await client.query(
        `
        INSERT INTO fin_cash_movements
          (company_id, movement_no, movement_date, direction, amount, currency_code, exchange_rate,
           bank_account_id, cash_account_id, partner_id, description, status,
           counter_bank_account_id, counter_cash_account_id, post_to_gl, counter_account_code)
        VALUES ($1,$2,COALESCE($3::date,CURRENT_DATE),$4,$5,COALESCE($6,'TRY'),COALESCE($7::numeric,1),
                $8,$9,$10,$11,$12,$13,$14,$15,$16)
        RETURNING *
        `,
        [
          firmaId, no, body.movement_date || null, body.direction, Number(body.amount),
          body.currency_code, body.exchange_rate,
          body.bank_account_id || null, body.cash_account_id || null, body.partner_id || null,
          body.description || null, taslak ? 'Taslak' : 'Onayli',
          body.counter_bank_account_id || null, body.counter_cash_account_id || null,
          postToGl, body.karsi_hesap_kodu || body.counter_account_code || null,
        ]
      );
      let har = ins.rows[0];
      let fis = null;
      if (!taslak && postToGl) {
        fis = await muhasebelestirHareket(client, har, req);
        har = (await client.query(`${HAREKET_SELECT} WHERE n.id=$1`, [har.id])).rows[0];
      }
      return { hareket: har, fis };
    });
    res.status(201).json({ ...result.hareket, fis: result.fis });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/hareketler/:id', async (req, res) => {
  try {
    const r = await pool.query(`${HAREKET_SELECT} WHERE n.id=$1`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Nakit hareket bulunamadı.' });
    if (!firmaEslesir(r.rows[0], companyIdFromReq(req))) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    res.json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.put('/hareketler/:id', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT * FROM fin_cash_movements WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'Nakit hareket bulunamadı.' });
    if (!firmaEslesir(cur.rows[0], companyIdFromReq(req))) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    if (cur.rows[0].status !== 'Taslak') {
      return res.status(409).json({ hata: 'Nakit hareketi düzeltilemez. İptal edip yeni hareket girin.', kod: 'NAKIT_KILIT' });
    }
    const body = { ...cur.rows[0], ...(req.body || {}) };
    const hata = validateHareketBody(body);
    if (hata) return res.status(400).json({ hata });
    await pool.query(
      `UPDATE fin_cash_movements SET
         movement_date=COALESCE($2::date, movement_date),
         direction=$3, amount=$4, currency_code=COALESCE($5, currency_code),
         exchange_rate=COALESCE($6::numeric, exchange_rate),
         bank_account_id=$7, cash_account_id=$8, partner_id=$9, description=$10,
         counter_bank_account_id=$11, counter_cash_account_id=$12,
         post_to_gl=$13, counter_account_code=$14
       WHERE id=$1`,
      [
        req.params.id, body.movement_date || null, body.direction, Number(body.amount),
        body.currency_code || null, body.exchange_rate || null,
        body.bank_account_id || null, body.cash_account_id || null, body.partner_id || null,
        body.description || null,
        body.counter_bank_account_id || null, body.counter_cash_account_id || null,
        Boolean(body.muhasebelestir || body.post_to_gl),
        body.karsi_hesap_kodu || body.counter_account_code || null,
      ],
    );
    const full = await pool.query(`${HAREKET_SELECT} WHERE n.id=$1`, [req.params.id]);
    res.json(full.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.delete('/hareketler/:id', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT * FROM fin_cash_movements WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'Nakit hareket bulunamadı.' });
    if (!firmaEslesir(cur.rows[0], companyIdFromReq(req))) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    if (cur.rows[0].status !== 'Taslak' || cur.rows[0].gl_document_id) {
      return res.status(409).json({ hata: 'Yalnız taslak nakit hareket silinebilir. Onaylı kayıt için iptal kullanın.', kod: 'NAKIT_KILIT' });
    }
    await pool.query(`DELETE FROM fin_cash_movements WHERE id=$1`, [req.params.id]);
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/hareketler/:id/onayla', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const result = await withTransaction(pool, async (client) => {
      const cur = await client.query(`SELECT * FROM fin_cash_movements WHERE id=$1 FOR UPDATE`, [req.params.id]);
      const har = cur.rows[0];
      if (!har) throw Object.assign(new Error('Nakit hareket bulunamadı.'), { status: 404 });
      if (!firmaEslesir(har, firmaId)) {
        throw Object.assign(new Error('Kayıt bulunamadı (firma kapsamı).'), { status: 404, kod: 'FIRMA_KAPSAM' });
      }
      if (har.status !== 'Taslak') {
        throw Object.assign(new Error(`Yalnız taslak onaylanır (durum: ${har.status}).`), { status: 409, kod: 'NAKIT_ONAY' });
      }
      const hata = validateHareketBody(har);
      if (hata) throw Object.assign(new Error(hata), { status: 400 });
      let fis = null;
      if (har.post_to_gl) fis = await muhasebelestirHareket(client, har, req);
      else await client.query(`UPDATE fin_cash_movements SET status='Onayli' WHERE id=$1`, [har.id]);
      const full = (await client.query(`${HAREKET_SELECT} WHERE n.id=$1`, [har.id])).rows[0];
      return { hareket: full, fis };
    });
    res.json({ ...result.hareket, fis: result.fis });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/hareketler/:id/iptal', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const result = await withTransaction(pool, async (client) => {
      const cur = await client.query(`SELECT * FROM fin_cash_movements WHERE id=$1 FOR UPDATE`, [req.params.id]);
      const har = cur.rows[0];
      if (!har) throw Object.assign(new Error('Nakit hareket bulunamadı.'), { status: 404 });
      if (!firmaEslesir(har, firmaId)) {
        throw Object.assign(new Error('Kayıt bulunamadı (firma kapsamı).'), { status: 404, kod: 'FIRMA_KAPSAM' });
      }
      if (har.status === 'Iptal') {
        throw Object.assign(new Error('Nakit hareket zaten iptal.'), { status: 409, kod: 'NAKIT_IPTAL' });
      }
      if (!['Taslak', 'Onayli'].includes(har.status)) {
        throw Object.assign(new Error(`Nakit hareket iptal edilemez (durum: ${har.status}).`), { status: 409, kod: 'NAKIT_IPTAL' });
      }
      let ters = null;
      if (har.gl_document_id) {
        ters = await fisTersKayit(client, har.gl_document_id, {
          kullaniciKodu: reqUserCode(req),
          description: req.body?.description || `Nakit iptal ${har.movement_no}`,
        });
        await client.query(
          `UPDATE fin_cash_movements SET status='Iptal', reversed_gl_document_id=$2 WHERE id=$1`,
          [har.id, ters.id],
        );
      } else {
        await client.query(`UPDATE fin_cash_movements SET status='Iptal' WHERE id=$1`, [har.id]);
      }
      const full = (await client.query(`${HAREKET_SELECT} WHERE n.id=$1`, [har.id])).rows[0];
      return { hareket: full, ters };
    });
    res.json(result.hareket);
  } catch (err) {
    sendRouteError(res, err);
  }
});

registerIdCrud(router, pool, {
  path: '/banka-hesaplari',
  table: 'fin_bank_accounts',
  notFound: 'Banka hesabı bulunamadı.',
  updatable: ['account_name', 'bank_id', 'iban', 'currency_code', 'gl_account_id'],
});
registerIdCrud(router, pool, {
  path: '/kasa-hesaplari',
  table: 'fin_cash_accounts',
  notFound: 'Kasa hesabı bulunamadı.',
  updatable: ['cash_name', 'currency_code', 'gl_account_id'],
});

module.exports = router;
