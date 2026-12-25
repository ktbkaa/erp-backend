const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq, assertCompanyRecord, resolveDocumentCompanyId } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { matchInvoice } = require('../src/services/faturaEslestirmeService');
const { faturadanMuhasebe } = require('../src/services/muhasebeEntegrasyonService');
const { documentHtml } = require('../src/services/belgePdfService');
const { reqUserCode, parametreAl, isAdminUser } = require('../src/utils/yetki');
const { belgeGuncellemeKontrol, belgeSil, belgeIptal } = require('../src/services/belgeKilitService');
const { normalizeInvoiceCurrencyFields } = require('../src/services/kurService');
const eBelge = require('../src/services/eBelgeAdapterService');
const {
  pickFields,
  appendInsert,
  FATURA_BASLIK,
  FATURA_SATIR,
} = require('../src/utils/belgeAlanlari');
const { SPECS: FIRMA_KAPSAM, kayitKapsamParam } = require('../src/middleware/firmaKayitKapsami');
const { assertPutAlanSabit } = require('../src/utils/putDurum');

// PUT/DELETE, /eslestir, /eslestirme-onay, /muhasebelestir, /yazdir, /pdf, /iade
router.param('id', kayitKapsamParam(FIRMA_KAPSAM['/invoices']));

/** 3-way kontrolünü aşma (force=1) yalnız yönetici; manuel eşleştirme onayı ayrıca satınalma onaycısı. */
function canOverride3Way(req, { allowPurchaseApprover = false } = {}) {
  if (!req.user) return true;
  if (isAdminUser(req.user)) return true;
  return allowPurchaseApprover && Boolean(req.user.can_approve_purchase);
}

const EBELGE_ALANLAR = [
  'scenario', 'invoice_category', 'customization_no', 'uuid_ettn',
  'payment_due_days', 'payment_term_code', 'currency_code', 'exchange_rate',
  'ship_to_address', 'description', 'invoice_date',
  'net_amount', 'total_discount', 'tax_amount', 'payable_amount',
  'movement_code_id', 'sales_order_id', 'delivery_note_id', 'goods_receipt_id',
  'source_document_type', 'source_document_id', 'status', 'vat_rate_default',
];

/** Başlık güncellemesi: e-belge + FATURA_BASLIK birleşik */
function headerUpdateParams(body) {
  return pickFields({ ...ebelgeParams(body), ...body }, FATURA_BASLIK);
}

async function getInvoice(id, clientOrPool = pool) {
  const f = await clientOrPool.query(
    `
    SELECT f.*, c.partner_code, c.partner_name,
           kaynak.invoice_no AS source_invoice_no
    FROM invoices f
    JOIN partners c ON f.partner_id = c.id
    LEFT JOIN invoices kaynak ON kaynak.id = COALESCE(f.invoice_source_id, f.source_document_id)
    WHERE f.id = $1
    `,
    [id]
  );
  if (!f.rows[0]) return null;
  if (!f.rows[0].invoice_source_id && f.rows[0].source_invoice_no && f.rows[0].source_document_id) {
    f.rows[0].invoice_source_id = f.rows[0].source_document_id;
  }
  const kalemler = await clientOrPool.query(
    `
    SELECT fd.*, s.item_code, s.item_name
    FROM invoice_lines fd
    JOIN items s ON fd.item_id = s.id
    WHERE fd.invoice_id = $1
    ORDER BY fd.id
    `,
    [id]
  );
  return { ...f.rows[0], kalemler: kalemler.rows, satirlar: kalemler.rows };
}

function ebelgeParams(body) {
  const out = {};
  for (const k of EBELGE_ALANLAR) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  return out;
}

router.get('/', async (req, res, next) => {
  try {
    const { invoice_type, partner_id, status } = req.query;
    const where = [];
    const params = [];
    if (invoice_type) {
      const types = String(invoice_type).split(',').map((s) => s.trim()).filter(Boolean);
      if (types.length > 1) {
        params.push(types);
        where.push(`f.invoice_type = ANY($${params.length}::text[])`);
      } else {
        params.push(types[0] || invoice_type);
        where.push(`f.invoice_type = $${params.length}`);
      }
    }
    if (partner_id) {
      params.push(Number(partner_id));
      where.push(`f.partner_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      where.push(`f.status = $${params.length}`);
    }
    const firmaId = companyIdFromReq(req);
    if (firmaId) {
      params.push(firmaId);
      where.push(`f.company_id = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // Üst sınır: varsayılan 1500 (en yeni), limit/offset ile sayfalanır; toplam X-Total-Count başlığında.
    const { suzgecAktif } = require('../src/utils/listeSiniri');
    const filtreli = suzgecAktif(req);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 1500, 1), 20000);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const sayfaSql = filtreli ? '' : `LIMIT ${limit} OFFSET ${offset}`;
    const toplam = await pool.query(
      `SELECT COUNT(*)::int AS n FROM invoices f ${whereSql}`,
      params
    );
    // Sayfayı önce kes, satır sayısını yalnız o sayfa için hesapla
    const liste = await pool.query(
      `
      WITH s AS (
        SELECT f.*, c.partner_code, c.partner_name, kaynak.invoice_no AS source_invoice_no
        FROM invoices f
        JOIN partners c ON f.partner_id = c.id
        LEFT JOIN invoices kaynak ON kaynak.id = COALESCE(f.invoice_source_id, f.source_document_id)
        ${whereSql}
        ORDER BY f.id DESC
        ${sayfaSql}
      )
      SELECT s.*, (SELECT COUNT(*)::int FROM invoice_lines fd WHERE fd.invoice_id = s.id) AS kalem_sayisi
      FROM s ORDER BY s.id DESC
      `,
      params
    );
    res.setHeader('X-Total-Count', String(toplam.rows[0].n));
    res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count');
    // Detayları ihtiyaç halinde tek tek değil; liste için satırlar opsiyonel
    const withLines = String(req.query.detay || '').toLowerCase() === '1'
      || String(req.query.detay || '').toLowerCase() === 'true';
    if (!withLines) {
      return res.json(liste.rows.map((r) => ({ ...r, kalemler: [], satirlar: [] })));
    }
    const invoices = [];
    for (const r of liste.rows) invoices.push(await getInvoice(r.id));
    res.json(invoices);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const fatura = await getInvoice(req.params.id);
    if (!fatura) return res.status(404).json({ hata: 'Fatura bulunamadı.' });
    const firmaId = companyIdFromReq(req);
    if (firmaId && !(await assertCompanyRecord(pool, 'invoices', fatura.id, firmaId))) {
      return res.status(404).json({ hata: 'Fatura bulunamadı (firma kapsamı).' });
    }
    res.json(fatura);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { invoice_no, partner_id, invoice_type } = req.body;
    const kalemler = req.body.kalemler || req.body.satirlar;
    if (!partner_id) return res.status(400).json({ hata: 'partner_id zorunludur.' });
    if (!Array.isArray(kalemler) || kalemler.length === 0) {
      return res.status(400).json({ hata: 'En az bir fatura kalemi gerekli.' });
    }
    const ekstra = headerUpdateParams(req.body);

    const id = await withTransaction(pool, async (client) => {
      Object.assign(ekstra, await normalizeInvoiceCurrencyFields(client, ekstra));
      let tur = invoice_type || ekstra.invoice_category || 'Satis';
      if (tur === 'Iade') tur = 'SatisIade';
      if (!['Satis', 'Alis', 'SatisIade', 'AlisIade'].includes(tur)) {
        throw Object.assign(new Error('Geçersiz fatura türü.'), { status: 400 });
      }
      const seri = String(tur).toLowerCase().includes('alis') ? 'ALIS_FATURA' : 'FATURA';
      const no = invoice_no || (await nextDocumentNo(client, seri));

      let total_amount = 0;
      let tax_amount = 0;
      for (const k of kalemler) {
        const satir = Number(k.quantity) * Number(k.unit_price);
        const kdvOran = Number(k.vat_rate ?? ekstra.vat_rate_default ?? 20);
        total_amount += satir;
        tax_amount += satir * (kdvOran / 100);
      }

      const extras = { ...ekstra };
      delete extras.vat_rate_default;
      if (extras.company_id == null) {
        extras.company_id = resolveDocumentCompanyId(req, req.body);
      }
      if (tur === 'AlisIade' || tur === 'SatisIade' || req.body.is_return) {
        extras.invoice_category = 'IADE';
        extras.is_return = true;
      } else if (String(tur) === 'Alis' && (!extras.invoice_category || extras.invoice_category === 'SATIS')) {
        extras.invoice_category = 'ALIS';
      }
      extras.direction = String(tur).includes('Alis') ? 'Gelen' : 'Giden';
      if (String(tur).includes('Alis')) {
        const ref = String(req.body.customer_invoice_ref || '').trim();
        if (!ref) throw Object.assign(new Error('Tedarikçi fatura no zorunludur.'), { status: 400, code: 'TEDARIKCI_FATURA_NO' });
        const mukerrer = await client.query(
          `SELECT id FROM invoices
           WHERE partner_id=$1 AND customer_invoice_ref=$2 AND invoice_type IN ('Alis','AlisIade')
           LIMIT 1`,
          [partner_id, ref],
        );
        if (mukerrer.rows[0]) {
          throw Object.assign(new Error('Bu tedarikçi fatura no daha önce kaydedilmiş.'), { status: 409, code: 'TEDARIKCI_FATURA_MUKERRER' });
        }
        extras.customer_invoice_ref = ref;
      }
      if (!req.body.due_date) {
        let gun = Number(extras.payment_due_days || 0);
        if (extras.payment_term_code) {
          const vade = await client.query(`SELECT due_days FROM payment_terms WHERE term_code=$1 ORDER BY (company_id IS NOT DISTINCT FROM $2::int) DESC LIMIT 1`, [extras.payment_term_code, Number(req.body.company_id) || companyIdFromReq(req) || null]);
          if (vade.rows[0]) gun = Number(vade.rows[0].due_days || 0);
        }
        const base = extras.invoice_date ? new Date(extras.invoice_date) : new Date();
        base.setDate(base.getDate() + gun);
        extras.due_date = base.toISOString().slice(0, 10);
      }

      if (extras.remaining_amount == null) extras.remaining_amount = total_amount + tax_amount;
      const baslik = appendInsert(
        ['invoice_no', 'partner_id', 'invoice_type', 'total_amount', 'net_amount', 'tax_amount', 'payable_amount'],
        [no, partner_id, tur, total_amount, total_amount, tax_amount, total_amount + tax_amount],
        extras
      );
      const faturaSonuc = await client.query(
        `INSERT INTO invoices (${baslik.cols.join(',')}) VALUES (${baslik.placeholders}) RETURNING id`,
        baslik.vals
      );
      const faturaId = faturaSonuc.rows[0].id;

      let sira = 1;
      for (const k of kalemler) {
        if (!k.item_id || k.quantity == null || k.unit_price == null) {
          throw Object.assign(new Error('Her kalemde item_id, quantity ve unit_price zorunludur.'), { status: 400 });
        }
        const satirToplam = Number(k.quantity) * Number(k.unit_price);
        const kdvOran = Number(k.vat_rate ?? ekstra.vat_rate_default ?? 20);
        const kdvTutari = satirToplam * (kdvOran / 100);
        const satirEx = pickFields(k, FATURA_SATIR);
        if (satirEx.amount_ex_tax == null) satirEx.amount_ex_tax = satirToplam;
        if (satirEx.amount_ttc == null) satirEx.amount_ttc = satirToplam + kdvTutari;
        if (satirEx.net_unit_price == null) satirEx.net_unit_price = k.unit_price;
        if (satirEx.line_no == null) satirEx.line_no = sira++;
        if (satirEx.vat_rate == null) satirEx.vat_rate = kdvOran;
        if (satirEx.vat_amount == null) satirEx.vat_amount = kdvTutari;
        if (satirEx.uom_code == null) satirEx.uom_code = k.uom_code || null;
        const sat = appendInsert(
          ['invoice_id', 'item_id', 'quantity', 'unit_price', 'total_amount', 'goods_service_amount'],
          [faturaId, k.item_id, k.quantity, k.unit_price, satirToplam, satirToplam],
          satirEx
        );
        await client.query(
          `INSERT INTO invoice_lines (${sat.cols.join(',')}) VALUES (${sat.placeholders})`,
          sat.vals
        );
      }
      return faturaId;
    });

    res.status(201).json(await getInvoice(id));
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const { invoice_type, partner_id } = req.body;
    const kalemler = req.body.kalemler || req.body.satirlar;
    const ekstra = headerUpdateParams(req.body);

    const id = await withTransaction(pool, async (client) => {
      const mevcut = await client.query(
        'SELECT id, is_posted, currency_code, exchange_rate, e_document_status FROM invoices WHERE id=$1 FOR UPDATE',
        [req.params.id]
      );
      if (!mevcut.rows[0]) {
        throw Object.assign(new Error('Fatura bulunamadı.'), { status: 404 });
      }
      assertPutAlanSabit(mevcut.rows[0].e_document_status, req.body, 'e_document_status', 'e-Belge durumu');
      const kilit = await belgeGuncellemeKontrol(client, 'invoices', Number(req.params.id), req.body, { req });
      if (kilit.uygulandi) return Number(req.params.id);
      delete ekstra.status;
      delete ekstra.e_document_status;
      Object.assign(ekstra, await normalizeInvoiceCurrencyFields(client, ekstra));
      if (mevcut.rows[0].is_posted) {
        const pbDegisti = ekstra.currency_code !== undefined
          && String(ekstra.currency_code) !== String(mevcut.rows[0].currency_code || 'TRY');
        const kurDegisti = ekstra.exchange_rate !== undefined
          && Number(ekstra.exchange_rate) !== Number(mevcut.rows[0].exchange_rate);
        if (pbDegisti || kurDegisti) {
          throw Object.assign(
            new Error('Muhasebeleşmiş faturanın para birimi/kuru değiştirilemez. Önce fişe ters kayıt atın.'),
            { status: 409, kod: 'KUR_KILIT' }
          );
        }
      }

      const sets = [];
      const params = [req.params.id];
      if (invoice_type !== undefined) {
        params.push(invoice_type);
        sets.push(`invoice_type = $${params.length}`);
      }
      if (partner_id !== undefined) {
        params.push(partner_id);
        sets.push(`partner_id = $${params.length}`);
      }
      for (const [k, v] of Object.entries(ekstra)) {
        if (k === 'vat_rate_default') continue;
        params.push(v);
        sets.push(`${k} = $${params.length}`);
      }

      if (Array.isArray(kalemler)) {
        let toplam = 0;
        let tax_amount = 0;
        for (const k of kalemler) {
          const satir = Number(k.quantity) * Number(k.unit_price);
          const kdvOran = Number(k.vat_rate ?? 20);
          toplam += satir;
          tax_amount += satir * (kdvOran / 100);
        }
        params.push(toplam);
        sets.push(`total_amount = $${params.length}`);
        params.push(toplam);
        sets.push(`net_amount = $${params.length}`);
        params.push(tax_amount);
        sets.push(`tax_amount = $${params.length}`);
        params.push(toplam + tax_amount);
        sets.push(`payable_amount = $${params.length}`);

        if (sets.length) {
          await client.query(`UPDATE invoices SET ${sets.join(', ')} WHERE id = $1`, params);
        }
        await client.query('DELETE FROM invoice_lines WHERE invoice_id=$1', [req.params.id]);
        let sira = 1;
        for (const k of kalemler) {
          if (!k.item_id || k.quantity == null || k.unit_price == null) continue;
          const satirToplam = Number(k.quantity) * Number(k.unit_price);
          const kdvOran = Number(k.vat_rate ?? 20);
          const kdvTutari = satirToplam * (kdvOran / 100);
          const satirEx = pickFields(k, FATURA_SATIR);
          if (satirEx.amount_ex_tax == null) satirEx.amount_ex_tax = satirToplam;
          if (satirEx.amount_ttc == null) satirEx.amount_ttc = satirToplam + kdvTutari;
          if (satirEx.net_unit_price == null) satirEx.net_unit_price = k.unit_price;
          if (satirEx.line_no == null) satirEx.line_no = sira++;
          if (satirEx.vat_rate == null) satirEx.vat_rate = kdvOran;
          if (satirEx.vat_amount == null) satirEx.vat_amount = kdvTutari;
          if (satirEx.uom_code == null) satirEx.uom_code = k.uom_code || null;
          const sat = appendInsert(
            ['invoice_id', 'item_id', 'quantity', 'unit_price', 'total_amount', 'goods_service_amount'],
            [req.params.id, k.item_id, k.quantity, k.unit_price, satirToplam, satirToplam],
            satirEx
          );
          await client.query(
            `INSERT INTO invoice_lines (${sat.cols.join(',')}) VALUES (${sat.placeholders})`,
            sat.vals
          );
        }
      } else if (sets.length) {
        await client.query(`UPDATE invoices SET ${sets.join(', ')} WHERE id = $1`, params);
      }
      return Number(req.params.id);
    });
    res.json(await getInvoice(id));
  } catch (err) {
    next(err);
  }
});

/** POST /invoices/:id/eslestir — 3-way match (PUR-007) */
router.post('/:id/eslestir', async (req, res, next) => {
  try {
    const row = await withTransaction(pool, (client) => matchInvoice(client, Number(req.params.id)));
    res.status(201).json(row);
  } catch (err) {
    next(err);
  }
});

/** POST /invoices/:id/eslestirme-onay */
router.post('/:id/eslestirme-onay', async (req, res, next) => {
  try {
    if (!canOverride3Way(req, { allowPurchaseApprover: true })) {
      return res.status(403).json({
        hata: 'Manuel 3-way eşleştirme onayı için yönetici veya satınalma onay yetkisi gerekli.',
        kod: 'YETKI_YOK',
      });
    }
    const r = await pool.query(
      `UPDATE invoice_matches SET result='Uyumlu', description=COALESCE(description,'') || ' [Manuel onay]'
       WHERE invoice_id=$1
       RETURNING *`,
      [req.params.id]
    );
    if (!r.rows[0]) {
      const created = await withTransaction(pool, (client) => matchInvoice(client, Number(req.params.id)));
      await pool.query(`UPDATE invoice_matches SET result='Uyumlu' WHERE id=$1`, [created.id]);
      return res.json({ ...created, result: 'Uyumlu' });
    }
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

/** POST /invoices/:id/muhasebelestir — belge→fiş + cari (FIN-004/005) */
router.post('/:id/muhasebelestir', async (req, res, next) => {
  try {
    const force = String(req.query.force || req.body?.force || '') === '1'
      || String(req.body?.force || '').toLowerCase() === 'true';
    if (force && !canOverride3Way(req)) {
      return res.status(403).json({
        hata: 'force=1 (3-way kontrolünü aşma) yalnız yönetici (ADMIN) yetkisiyle kullanılabilir.',
        kod: 'YETKI_YOK',
      });
    }
    const faturaId = Number(req.params.id);
    const fatura = await getInvoice(faturaId);
    if (!fatura) return res.status(404).json({ hata: 'Fatura bulunamadı.' });
    if (fatura.status === 'Iptal') {
      return res.status(409).json({ hata: `Fatura ${fatura.invoice_no} iptal edilmiş; muhasebeleştirilemez.`, kod: 'BELGE_IPTAL_EDILMIS' });
    }
    const isAlis = String(fatura.invoice_type || '').toLowerCase().includes('alis');
    const threeWay = String(await parametreAl(pool, 'ALIS_3WAY_ZORUNLU', 'Evet')).toLowerCase() === 'evet';
    if (isAlis && threeWay && !force) {
      const m = await pool.query(
        `SELECT result FROM invoice_matches WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1`,
        [faturaId]
      );
      const sonuc = m.rows[0]?.result;
      if (sonuc !== 'Uyumlu') {
        return res.status(409).json({
          hata: 'Alış faturası muhasebeleştirme için 3-way match sonucu Uyumlu olmalı '
            + `(mevcut: ${sonuc || 'yok'}). Önce /eslestir veya /eslestirme-onay; aşmak için force=1.`,
          kod: '3WAY_ZORUNLU',
          match_result: sonuc || null,
        });
      }
    }
    const result = await withTransaction(pool, (client) =>
      faturadanMuhasebe(client, faturaId, {
        kullaniciKodu: reqUserCode(req),
      })
    );
    // Durumu Onayli yap
    await pool.query(
      `UPDATE invoices SET status='Onayli' WHERE id=$1 AND COALESCE(status,'') <> 'Onayli'`,
      [req.params.id]
    ).catch(() => {});
    res.status(201).json({ ...result, fatura: await getInvoice(req.params.id) });
  } catch (err) {
    next(err);
  }
});

/** GET yazdır / pdf */
router.get('/:id/yazdir', async (req, res, next) => {
  try {
    const f = await getInvoice(req.params.id);
    if (!f) return res.status(404).json({ hata: 'Fatura bulunamadı.' });
    const html = documentHtml({
      title: String(f.invoice_type || '').toLowerCase().includes('alis') ? 'Alış Faturası' : 'Satış Faturası',
      belgeNo: f.invoice_no,
      tarih: f.invoice_date || f.created_at,
      cari: f,
      satirlar: f.kalemler || [],
      toplamlar: {
        net_amount: f.net_amount,
        tax_amount: f.tax_amount,
        payable_amount: f.payable_amount,
        total_amount: f.total_amount,
      },
      ekstra: {
        uuid_ettn: f.uuid_ettn,
        description: f.description,
        qr_text: await eBelge.qrTextFor(pool, 'Fatura', f.id),
        pdf_url: `/invoices/${f.id}/pdf`,
      },
    });
    res.type('html').send(html);
  } catch (err) {
    next(err);
  }
});

/** GET /invoices/:id/pdf?sablon=standart|matbu — UTF-8 fontlu, GİB QR kodlu PDF (e-belge kaydı yoksa TASLAK). */
router.get('/:id/pdf', async (req, res, next) => {
  try {
    const firmaId = companyIdFromReq(req);
    if (firmaId && !(await assertCompanyRecord(pool, 'invoices', Number(req.params.id), firmaId))) {
      return res.status(404).json({ hata: 'Fatura bulunamadı.' });
    }
    const out = await eBelge.documentPdf(pool, { documentType: 'Fatura', documentId: Number(req.params.id), template: req.query.sablon || null });
    res.type('application/pdf');
    res.set('Content-Disposition', `${req.query.indir ? 'attachment' : 'inline'}; filename="${encodeURIComponent(out.fileName)}"`);
    res.send(out.buffer);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ hata: err.message });
    next(err);
  }
});

/** POST /invoices/:id/iade — iade faturası (ters amount) */
router.post('/:id/iade', async (req, res, next) => {
  try {
    const source = await getInvoice(req.params.id);
    if (!source) return res.status(404).json({ hata: 'Fatura bulunamadı.' });
    if (source.status === 'Iptal') {
      return res.status(409).json({ hata: `Fatura ${source.invoice_no} iptal edilmiş; iade faturası düzenlenemez.`, kod: 'BELGE_IPTAL_EDILMIS' });
    }
    const id = await withTransaction(pool, async (client) => {
      const kaynakKategori = String(source.invoice_category || '').toUpperCase();
      const alis = kaynakKategori === 'ALIS'
        || kaynakKategori === 'ALIS_IADE'
        || String(source.invoice_type || '').toLowerCase().includes('alis');
      const tur = alis ? 'AlisIade' : 'SatisIade';
      const kategori = 'IADE';
      const seri = alis ? 'ALIS_FATURA' : 'FATURA';
      const istenen = Array.isArray(req.body?.kalemler) ? req.body.kalemler : (source.kalemler || []);
      const onceki = await client.query(
        `SELECT l.item_id, COALESCE(SUM(ABS(l.quantity)),0) AS miktar
         FROM invoice_lines l
         JOIN invoices i ON i.id = l.invoice_id
         WHERE (i.invoice_source_id = $1 OR (i.source_document_id = $1 AND COALESCE(i.is_return, FALSE) = TRUE))
           AND COALESCE(i.status, '') <> 'Iptal'
         GROUP BY l.item_id`,
        [source.id],
      );
      const iadeEdilen = new Map(onceki.rows.map((r) => [Number(r.item_id), Number(r.miktar) || 0]));
      const kaynakMiktar = new Map();
      for (const k of source.kalemler || []) {
        kaynakMiktar.set(Number(k.item_id), (kaynakMiktar.get(Number(k.item_id)) || 0) + Math.abs(Number(k.quantity) || 0));
      }
      const satirlar = [];
      for (const k of istenen) {
        const kaynak = (source.kalemler || []).find((s) => Number(s.item_id) === Number(k.item_id)) || k;
        const miktar = Math.abs(Number(k.quantity != null ? k.quantity : kaynak.quantity) || 0);
        const kalan = (kaynakMiktar.get(Number(k.item_id)) || 0) - (iadeEdilen.get(Number(k.item_id)) || 0);
        if (miktar - kalan > 1e-9) {
          const err = new Error(`İade miktarı kaynak faturayı aşıyor (kalan ${Math.max(0, kalan)}).`);
          err.status = 409;
          err.code = 'IADE_MIKTAR_ASIMI';
          throw err;
        }
        iadeEdilen.set(Number(k.item_id), (iadeEdilen.get(Number(k.item_id)) || 0) + miktar);
        satirlar.push({ ...kaynak, ...k, quantity: miktar, unit_price: Math.abs(Number(k.unit_price ?? kaynak.unit_price) || 0) });
      }
      const no = await nextDocumentNo(client, seri);
      const firmaId = source.company_id || companyIdFromReq(req) || null;
      const plantId = source.plant_id || null;
      const oran = satirlar.reduce((s, k) => s + k.quantity * k.unit_price, 0);
      const kaynakTutar = (source.kalemler || []).reduce((s, k) => s + Math.abs(Number(k.quantity) || 0) * Math.abs(Number(k.unit_price) || 0), 0) || 1;
      const pay = Math.min(1, oran / kaynakTutar);
      const r = await client.query(
        `
        INSERT INTO invoices
          (invoice_no, partner_id, invoice_type, total_amount, net_amount, tax_amount, payable_amount,
           status, source_document_type, source_document_id, description, company_id, plant_id,
           currency_code, exchange_rate, rate_type, rate_option, is_return, vat_rate_default,
           invoice_category, invoice_source_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'Taslak',$8,$9,$10,$11,$12,$13,$14,$15,$16,TRUE,$17,$18,$9)
        RETURNING id
        `,
        [
          no, source.partner_id, tur,
          -Math.abs(Number(source.total_amount || 0)) * pay,
          -Math.abs(Number(source.net_amount || source.total_amount || 0)) * pay,
          -Math.abs(Number(source.tax_amount || 0)) * pay,
          -Math.abs(Number(source.payable_amount || source.total_amount || 0)) * pay,
          alis ? 'ALIS_IADE' : 'SATIS_IADE',
          source.id,
          `İade ← ${source.invoice_no}`,
          firmaId, plantId,
          source.currency_code || 'TRY', source.exchange_rate || 1,
          source.rate_type || 'TCMB-SATIS', source.rate_option || 'BelgeTarihi',
          source.vat_rate_default ?? 20,
          kategori,
        ]
      );
      const iadeId = r.rows[0].id;
      for (const k of satirlar) {
        const quantity = Math.abs(Number(k.quantity));
        const uom_code = Math.abs(Number(k.unit_price));
        const satir = quantity * uom_code;
        await client.query(
          `
          INSERT INTO invoice_lines
            (invoice_id, item_id, quantity, unit_price, total_amount, uom_code, vat_rate, vat_amount, goods_service_amount)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          `,
          [
            iadeId, k.item_id, quantity, uom_code, -Math.abs(satir), k.uom_code || null,
            k.vat_rate, -Math.abs(Number(k.vat_amount || 0)), -Math.abs(satir),
          ]
        );
      }
      return iadeId;
    });
    res.status(201).json(await getInvoice(id));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.code || null });
    next(err);
  }
});

/**
 * POST /invoices/:id/iptal — silme yerine iptal.
 * Muhasebeleşmişse ters fiş + ters cari hareket; e-belge gönderilmişse iade faturası gerekir.
 */
router.post('/:id/iptal', async (req, res, next) => {
  try {
    const r = await withTransaction(pool, (client) => belgeIptal(client, 'invoices', Number(req.params.id), {
      req, aciklama: req.body?.aciklama || req.body?.description || null,
    }));
    if (!r) return res.status(404).json({ hata: 'Fatura bulunamadı.' });
    res.json({ ...(r.sonuc || {}), fatura: await getInvoice(req.params.id) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const r = await withTransaction(pool, (client) => belgeSil(client, 'invoices', Number(req.params.id), { req }));
    if (!r) return res.status(404).json({ hata: 'Fatura bulunamadı.' });
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
