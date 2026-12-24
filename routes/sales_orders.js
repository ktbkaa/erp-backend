const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { withTransaction } = require('../src/utils/withTransaction');
const {
    submitForApproval, assertNotPending, assertManualStatusChange,
} = require('../src/services/onayKapisiService');
const { getUser, reqUserCode } = require('../src/utils/yetki');

async function requestUser(client, req) {
    if (req.user) return req.user;
    const kod = reqUserCode(req);
    return kod ? getUser(client, kod) : null;
}
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { parametreAl } = require('../src/utils/yetki');
const {
  kullanilabilirNet,
  reserveOrder,
  cancelOrderReservations,
} = require('../src/services/rezervasyonService');
const {
  pickFields,
  appendInsert,
  buildUpdateSets,
  SIPARIS_BASLIK,
  SIPARIS_SATIR,
} = require('../src/utils/belgeAlanlari');

const { companyIdFromReq, assertCompanyRecord, andCompany, andCompanyViaPlant, andItemCompany, andPartnerCompany } = require('../src/utils/firmaScope');
const { belgeGuncellemeKontrol, belgeDurumGecisi, belgeSil, belgeIptal, kilitHatasiYanit } = require('../src/services/belgeKilitService');
const { assertPutDurumSabit } = require('../src/utils/putDurum');
const { sendRouteError } = require('../src/middleware/errorHandler');
/** ATP: kullanılabilir stok (fiziksel − rezerv) vs sipariş kalemleri (REQ-SAL-008 / INV-004) */
async function checkAtp(clientOrPool, kalemler, { sert = null, depoId = null } = {}) {
  let zorunlu = sert;
  if (zorunlu == null) {
    const vSert = await parametreAl(clientOrPool, 'ATP_SERT', 'Hayir');
    const vZorunlu = await parametreAl(clientOrPool, 'ATP_ZORUNLU', 'Hayir');
    zorunlu = String(vSert).toLowerCase() === 'evet'
      || String(vZorunlu).toLowerCase() === 'evet';
  }
  const uyari = [];
  for (const k of kalemler) {
    const stokId = k.item_id;
    const quantity = Number(k.quantity || 0);
    if (!stokId || quantity <= 0) continue;
    const net = await kullanilabilirNet(clientOrPool, stokId, depoId || null);
    if (net.kullanilabilir + 1e-9 < quantity) {
      uyari.push({
        item_id: stokId,
        item_code: k.item_code,
        istenen: quantity,
        bakiye: net.bakiye,
        rezerve: net.rezerve,
        kullanilabilir: net.kullanilabilir,
      });
    }
  }
  if (uyari.length && zorunlu) {
    const err = new Error(
      `ATP: yetersiz stok — ${uyari.map((u) => `${u.item_code || u.item_id}:${u.kullanilabilir}/${u.istenen}`).join(', ')}`
    );
    err.status = 409;
    err.detay = uyari;
    throw err;
  }
  return uyari;
}

async function getOrders(ids) {
    if (!ids.length) return [];
    const bas = await pool.query(
        `
        SELECT sp.*, c.partner_code AS cari_kodu_ref, c.partner_name AS cari_adi_ref
        FROM sales_orders sp
        LEFT JOIN partners c ON c.id = sp.partner_id
        WHERE sp.id = ANY($1::int[])
        `,
        [ids]
    );
    const kal = await pool.query(
        `
        SELECT sd.*, st.item_code AS stok_kodu_ref, st.item_name AS stok_adi_ref,
               GREATEST(0, COALESCE(sd.quantity,0) - COALESCE(sd.shipped_quantity,0)) AS kalan_sevk_miktar,
               GREATEST(0, COALESCE(sd.quantity,0) - COALESCE(sd.delivered_quantity,0)) AS kalan_irsaliye_miktar,
               GREATEST(0, COALESCE(sd.quantity,0) - COALESCE(sd.invoiced_quantity,0)) AS kalan_fatura_miktar
        FROM sales_order_lines sd
        LEFT JOIN items st ON st.id = sd.item_id
        WHERE sd.sales_order_id = ANY($1::int[])
        ORDER BY sd.sales_order_id, sd.id
        `,
        [ids]
    );
    const harita = new Map();
    for (const k of kal.rows) {
        if (!harita.has(k.sales_order_id)) harita.set(k.sales_order_id, []);
        harita.get(k.sales_order_id).push(k);
    }
    const basMap = new Map(bas.rows.map((r) => [r.id, r]));
    return ids.filter((id) => basMap.has(id)).map((id) => {
        const kalemler = harita.get(id) || [];
        return { ...basMap.get(id), kalemler, satirlar: kalemler };
    });
}

async function getOrder(id) {
    return (await getOrders([Number(id)]))[0] || null;
}

router.get('/', async (req, res) => {
    try {
        const { order_type, status } = req.query;
        const where = [];
        const params = [];
        if (order_type) {
            params.push(order_type);
            where.push(`order_type = $${params.length}`);
        }
        if (status) {
            params.push(status);
            where.push(`status = $${params.length}`);
        }
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
          params.push(firmaId);
          where.push(`company_id = $${params.length}`);
        }
        // Varsayılan: satış siparişleri (satınalma ayrı ekranda)
        if (!order_type && req.query.kapsam !== 'hepsi') {
            where.push(`(order_type ILIKE '%satis%' OR order_type ILIKE '%satış%' OR order_type = 'SatisSiparis' OR order_type = 'AlinanSiparis')`);
        }
        const sql = `
            SELECT id, COUNT(*) OVER() AS _toplam FROM sales_orders
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY id DESC${sinir(req).tail}
        `;
        const liste = await pool.query(sql, params);
        const sales_orders = await getOrders(liste.rows.map((r) => r.id));
        baslik(res, liste.rows);
        res.json(sales_orders);
    } catch (err) {
        console.error('Sipariş listeleme hatası:', err);
        res.status(500).json({ hata: 'Siparişler çekilirken bir pürüz çıktı.' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const siparis = await getOrder(req.params.id);
        if (!siparis) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
        const { companyIdFromReq, assertCompanyRecord } = require('../src/utils/firmaScope');
        const firmaId = companyIdFromReq(req);
        if (firmaId && !(await assertCompanyRecord(require('../db'), 'sales_orders', siparis.id, firmaId))) {
            return res.status(404).json({ hata: 'Sipariş bulunamadı (firma kapsamı).' });
        }
        res.json(siparis);
    } catch (err) {
        if (err.code === '23503') {
                    return res.status(409).json({
                        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                        kod: 'ERR-FK-23503',
                    });
                }
        sendRouteError(res, err);
    }
});

async function resolvePartner(client, body) {
    if (body.partner_id) {
        const r = await client.query(
            'SELECT id, partner_code, partner_name FROM partners WHERE id = $1',
            [body.partner_id]
        );
        if (!r.rows[0]) throw new Error(`Cari bulunamadı (id=${body.partner_id}).`);
        return r.rows[0];
    }
    if (body.partner_code) {
        const r = await client.query(
            'SELECT id, partner_code, partner_name FROM partners WHERE partner_code = $1',
            [body.partner_code]
        );
        if (!r.rows[0]) throw new Error(`Belirtilen cari kodu (${body.partner_code}) sistemde bulunamadı!`);
        return r.rows[0];
    }
    throw new Error('partner_id veya partner_code zorunludur.');
}

async function resolveKalemler(client, kalemler) {
    const { calculateLine, belgelerToplam } = require('../src/utils/kalemHesap');
    const islenmis = [];
    let toplam = 0;
    for (const k of kalemler) {
        let stok;
        if (k.item_id) {
            const r = await client.query(
                'SELECT id, item_code, item_name, uom_code, sales_price FROM items WHERE id = $1',
                [k.item_id]
            );
            stok = r.rows[0];
        } else if (k.item_code) {
            const r = await client.query(
                'SELECT id, item_code, item_name, uom_code, sales_price FROM items WHERE item_code = $1',
                [k.item_code]
            );
            stok = r.rows[0];
        }
        if (!stok) throw new Error(`Stok bulunamadı (${k.item_id || k.item_code}).`);
        if (k.quantity == null) throw new Error('Her kalemde miktar zorunludur.');
        const unit_price =
            k.unit_price !== undefined && k.unit_price !== null
                ? Number(k.unit_price)
                : Number(stok.sales_price);
        const hesap = calculateLine({
            quantity: k.quantity,
            unit_price,
            discount_rate: k.discount_rate,
            discount_rate_2: k.discount_rate_2,
            discount_rate_3: k.discount_rate_3,
            vat_rate: k.vat_rate != null ? k.vat_rate : 20,
            vat_mode: k.vat_mode || 'Haric',
            exchange_rate: k.exchange_rate || 1,
        });
        const satirToplam = hesap.satir_toplam;
        toplam += satirToplam;
        islenmis.push({
            item_id: stok.id,
            item_code: stok.item_code,
            item_name: stok.item_name,
            stock_uom: k.uom_code || stok.uom_code,
            quantity: k.quantity,
            unit_price,
            total_amount: satirToplam,
            hesap,
        });
    }
    const baslikToplam = belgelerToplam(islenmis.map((x) => x.hesap));
    return { islenmis, toplam, baslikToplam };
}

router.post('/', async (req, res) => {
    try {
        const { order_no, order_date, order_type, status } = req.body;
        const kalemler = req.body.kalemler || req.body.satirlar;
        if (!order_type) {
            return res.status(400).json({ hata: 'order_type zorunludur.' });
        }
        if (!Array.isArray(kalemler) || kalemler.length === 0) {
            return res.status(400).json({ hata: 'En az bir sipariş kalemi gerekli.' });
        }

        const id = await withTransaction(pool, async (client) => {
            const cari = await resolvePartner(client, req.body);
            const { islenmis, toplam, baslikToplam } = await resolveKalemler(client, kalemler);

            const belgeTipi =
                String(order_type).toLowerCase().includes('verilen') ||
                String(order_type).toLowerCase().includes('satinal') ||
                String(order_type).toLowerCase().includes('satın')
                    ? 'SATINALMA_SIPARIS'
                    : 'SATIS_SIPARIS';

            // ATP yalnızca satış siparişlerinde
            let atpUyari = [];
            if (belgeTipi === 'SATIS_SIPARIS') {
                atpUyari = await checkAtp(client, islenmis, { depoId: req.body.warehouse_id || null });
            }

            // Formda numaratörden ayrılan no varsa ona sadık kal — yeniden ayırma
            const reserved = order_no != null && String(order_no).trim() !== ''
              ? String(order_no).trim()
              : null;
            const no = reserved || (await nextDocumentNo(client, belgeTipi));
            const extras = pickFields(req.body, SIPARIS_BASLIK);
            extras.subtotal = baslikToplam.subtotal;
            extras.tax_amount = baslikToplam.tax_amount;
            extras.grand_total = baslikToplam.grand_total;
            extras.discount_amount = baslikToplam.total_discount;
            if (extras.company_id == null) {
              const fid = companyIdFromReq(req);
              if (fid) extras.company_id = Number(fid);
            }
            if (status && status !== 'Onayli') {
                await assertManualStatusChange(client, 'SATIS_SIPARIS', {
                    status: 'Taslak',
                    company_id: extras.company_id ?? null,
                    plant_id: extras.plant_id ?? null,
                    grand_total: extras.grand_total,
                }, status);
            }
            const baslik = appendInsert(
                ['order_no', 'partner_id', 'partner_code', 'partner_name', 'order_date', 'order_type', 'total_amount', 'status'],
                [no, cari.id, cari.partner_code, cari.partner_name, order_date || new Date(), order_type, toplam, status || 'Taslak'],
                extras
            );
            const siparisSonuc = await client.query(
                `INSERT INTO sales_orders (${baslik.cols.join(',')}) VALUES (${baslik.placeholders}) RETURNING id`,
                baslik.vals
            );
            client._atpUyari = atpUyari;
            const siparisId = siparisSonuc.rows[0].id;

            const bodySatirlar = req.body.kalemler || req.body.satirlar || [];
            const hdrWh = extras.warehouse_id != null ? Number(extras.warehouse_id) : null;
            for (let i = 0; i < islenmis.length; i++) {
                const ik = islenmis[i];
                const raw = bodySatirlar[i] || {};
                const satirEx = pickFields(raw, SIPARIS_SATIR);
                if (ik.hesap) {
                    satirEx.discount_amount = ik.hesap.discount_amount;
                    satirEx.discount_amount_2 = ik.hesap.discount_amount_2;
                    satirEx.discount_amount_3 = ik.hesap.discount_amount_3;
                    satirEx.vat_amount = ik.hesap.vat_amount;
                    satirEx.vat_mode = ik.hesap.vat_mode;
                    satirEx.amount_ex_tax = ik.hesap.amount_ex_tax;
                    satirEx.amount_ttc = ik.hesap.amount_ttc;
                    satirEx.discount_rate = ik.hesap.discount_rate;
                    satirEx.discount_rate_2 = ik.hesap.discount_rate_2;
                    satirEx.discount_rate_3 = ik.hesap.discount_rate_3;
                    satirEx.vat_rate = ik.hesap.vat_rate;
                }
                if (satirEx.amount_ex_tax == null) satirEx.amount_ex_tax = ik.total_amount;
                if (satirEx.net_unit_price == null) satirEx.net_unit_price = ik.unit_price;
                if (satirEx.line_no == null) satirEx.line_no = i + 1;
                if (satirEx.uom_code == null) satirEx.uom_code = ik.stock_uom;
                if (satirEx.line_type == null) satirEx.line_type = raw.line_type || 'S';
                // Tek depo = master: satıra master deposunu yaz
                if (hdrWh) satirEx.warehouse_id = hdrWh;
                const sat = appendInsert(
                    ['sales_order_id', 'item_id', 'item_code', 'item_name', 'stock_uom', 'quantity', 'unit_price', 'total_amount'],
                    [siparisId, ik.item_id, ik.item_code, ik.item_name, ik.stock_uom, ik.quantity, ik.unit_price, ik.total_amount],
                    satirEx
                );
                await client.query(
                    `INSERT INTO sales_order_lines (${sat.cols.join(',')}) VALUES (${sat.placeholders})`,
                    sat.vals
                );
            }
            let onayKayit = null;
            if (belgeTipi === 'SATIS_SIPARIS' && (status || 'Taslak') === 'Onayli') {
                const { krediLimitiKontrol } = require('../src/services/krediLimitiService');
                const kredi = await krediLimitiKontrol(client, {
                    partnerId: cari.id,
                    companyId: extras.company_id || null,
                    belgeTutari: extras.grand_total || toplam,
                    belgeTipi: 'SATIS_SIPARIS',
                    belgeId: siparisId,
                    mevcutSiparisId: siparisId,
                });
                if (kredi.onayBekliyor) {
                    await client.query(`UPDATE sales_orders SET status='OnayBekliyor' WHERE id=$1`, [siparisId]);
                }
                const kapi = await submitForApproval(client, {
                    documentTypeCode: 'SATIS_SIPARIS',
                    documentId: siparisId,
                    user: await requestUser(client, req),
                    fromStatuses: ['Onayli'],
                });
                if (kapi.gated) onayKayit = kapi.record;
            }
            return { siparisId, atpUyari, onayKayit };
        });

        const row = await getOrder(id.siparisId);
        res.status(201).json({
            ...row,
            atp_uyari: id.atpUyari || [],
            ...(id.onayKayit ? { onay_bekliyor: true, onay_kayit: id.onayKayit } : {}),
        });
    } catch (err) {
        console.error('Sipariş kayıt hatası:', err);
        const status = err.status || (String(err.message || '').includes('bulunamadı') ? 400 : 500);
        res.status(status).json({
            hata: err.message || 'Sipariş kaydedilirken bir pürüz çıktı.',
            detay: err.detay,
        });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const { order_date, order_type, status } = req.body;
        const kalemler = req.body.kalemler || req.body.satirlar;
        let onayKayit = null;

        const id = await withTransaction(pool, async (client) => {
            const mevcut = await client.query(
                'SELECT * FROM sales_orders WHERE id=$1 FOR UPDATE',
                [req.params.id]
            );
            if (!mevcut.rows[0]) {
                const err = new Error('Sipariş bulunamadı.');
                err.status = 404;
                throw err;
            }
            assertPutDurumSabit(mevcut.rows[0].status, req.body);
            const kilit = await belgeGuncellemeKontrol(client, 'sales_orders', Number(req.params.id), req.body, { req });
            if (kilit.uygulandi) return Number(req.params.id);

            let cari = {
                id: mevcut.rows[0].partner_id,
                partner_code: mevcut.rows[0].partner_code,
                partner_name: mevcut.rows[0].partner_name,
            };
            if (req.body.partner_id || req.body.partner_code) {
                cari = await resolvePartner(client, req.body);
            }

            let toplam = mevcut.rows[0].total_amount;
            const bodySatirlar = Array.isArray(kalemler) ? kalemler : [];
            // Tüm başlık alanlarını yaz (teslim, müş. sip. no, ödeme, address…)
            const extras = pickFields(req.body, SIPARIS_BASLIK);
            const hdrWh = extras.warehouse_id != null
              ? Number(extras.warehouse_id)
              : (mevcut.rows[0].warehouse_id != null ? Number(mevcut.rows[0].warehouse_id) : null);
            if (Array.isArray(kalemler)) {
                const resolved = await resolveKalemler(client, kalemler);
                toplam = resolved.baslikToplam ? resolved.baslikToplam.grand_total : resolved.toplam;
                if (resolved.baslikToplam) {
                    extras.subtotal = resolved.baslikToplam.subtotal;
                    extras.tax_amount = resolved.baslikToplam.tax_amount;
                    extras.grand_total = resolved.baslikToplam.grand_total;
                    extras.discount_amount = resolved.baslikToplam.total_discount;
                }
                await client.query('DELETE FROM sales_order_lines WHERE sales_order_id=$1', [req.params.id]);
                for (let i = 0; i < resolved.islenmis.length; i++) {
                    const ik = resolved.islenmis[i];
                    const raw = bodySatirlar[i] || {};
                    const satirEx = pickFields(raw, SIPARIS_SATIR);
                    if (ik.hesap) {
                        satirEx.discount_amount = ik.hesap.discount_amount;
                        satirEx.discount_amount_2 = ik.hesap.discount_amount_2;
                        satirEx.discount_amount_3 = ik.hesap.discount_amount_3;
                        satirEx.vat_amount = ik.hesap.vat_amount;
                        satirEx.vat_mode = ik.hesap.vat_mode;
                        satirEx.amount_ex_tax = ik.hesap.amount_ex_tax;
                        satirEx.amount_ttc = ik.hesap.amount_ttc;
                        satirEx.discount_rate = ik.hesap.discount_rate;
                        satirEx.discount_rate_2 = ik.hesap.discount_rate_2;
                        satirEx.discount_rate_3 = ik.hesap.discount_rate_3;
                        satirEx.vat_rate = ik.hesap.vat_rate;
                    }
                    if (satirEx.amount_ex_tax == null) satirEx.amount_ex_tax = ik.total_amount;
                    if (satirEx.net_unit_price == null) satirEx.net_unit_price = ik.unit_price;
                    if (satirEx.line_no == null) satirEx.line_no = i + 1;
                    if (satirEx.uom_code == null) satirEx.uom_code = ik.stock_uom;
                    if (hdrWh) satirEx.warehouse_id = hdrWh;
                    const sat = appendInsert(
                        ['sales_order_id', 'item_id', 'item_code', 'item_name', 'stock_uom', 'quantity', 'unit_price', 'total_amount'],
                        [req.params.id, ik.item_id, ik.item_code, ik.item_name, ik.stock_uom, ik.quantity, ik.unit_price, ik.total_amount],
                        satirEx
                    );
                    await client.query(
                        `INSERT INTO sales_order_lines (${sat.cols.join(',')}) VALUES (${sat.placeholders})`,
                        sat.vals
                    );
                }
            }
            extras.partner_id = cari.id;
            extras.partner_code = cari.partner_code;
            extras.partner_name = cari.partner_name;
            extras.total_amount = toplam;
            if (order_date != null && order_date !== '') extras.order_date = order_date;
            if (order_type != null && order_type !== '') extras.order_type = order_type;
            const oncekiDurum = mevcut.rows[0].status;
            let onayaGonder = false;
            if (extras.subtotal == null && Array.isArray(kalemler)) extras.subtotal = toplam;
            if (extras.grand_total == null && Array.isArray(kalemler)) extras.grand_total = toplam;
            if (extras.company_id == null) {
                const fid = companyIdFromReq(req);
                if (fid) extras.company_id = Number(fid);
            }
            // order_no numaratörden gelir — PUT ile değiştirilmez
            delete extras.order_no;

            const { sets, params } = buildUpdateSets(extras, 2);
            if (sets.length) {
                await client.query(
                    `UPDATE sales_orders SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`,
                    [req.params.id, ...params]
                );
            }
            if (onayaGonder) {
                const { krediLimitiKontrol } = require('../src/services/krediLimitiService');
                const kredi = await krediLimitiKontrol(client, {
                    partnerId: cari.id,
                    companyId: mevcut.rows[0].company_id || extras.company_id || null,
                    belgeTutari: extras.grand_total || mevcut.rows[0].grand_total || toplam,
                    belgeTipi: 'SATIS_SIPARIS',
                    belgeId: Number(req.params.id),
                    mevcutSiparisId: Number(req.params.id),
                });
                if (kredi.onayBekliyor) {
                    await client.query(`UPDATE sales_orders SET status='OnayBekliyor', updated_at=NOW() WHERE id=$1`, [req.params.id]);
                    onayaGonder = false;
                }
            }
            if (onayaGonder) {
                const kapi = await submitForApproval(client, {
                    documentTypeCode: 'SATIS_SIPARIS',
                    documentId: Number(req.params.id),
                    user: await requestUser(client, req),
                    fromStatuses: [oncekiDurum],
                });
                if (kapi.gated) {
                    onayKayit = kapi.record;
                } else {
                    await client.query(
                        `UPDATE sales_orders SET status = 'Onayli', updated_at = NOW() WHERE id = $1`,
                        [req.params.id]
                    );
                }
            }
            return Number(req.params.id);
        });

        const row = await getOrder(id);
        res.json(onayKayit ? { ...row, onay_bekliyor: true, onay_kayit: onayKayit } : row);
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        if (err.code === '23503') {
                    return res.status(409).json({
                        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                        kod: 'ERR-FK-23503',
                    });
                }
        sendRouteError(res, err);
    }
});

/** POST /sales_orders/:id/rezerve — stok rezervasyonu (INV-004) */
router.post('/:id/rezerve', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    if (firmaId && !(await assertCompanyRecord(pool, 'sales_orders', Number(req.params.id), firmaId))) {
      return res.status(403).json({ hata: 'Bu firma için sipariş erişimi yok.' });
    }
    const olusan = await withTransaction(pool, async (client) => {
      return reserveOrder(client, Number(req.params.id), {
        depoId: req.body.warehouse_id ? Number(req.body.warehouse_id) : null,
      });
    });
    const siparis = await getOrder(req.params.id);
    res.status(201).json({ rezervasyonlar: olusan, siparis });
  } catch (err) {
    res.status(err.status || 500).json({ hata: err.message, detay: err.detay });
  }
});

/** POST /sales_orders/:id/rezervasyon-iptal */
router.post('/:id/rezervasyon-iptal', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    if (firmaId && !(await assertCompanyRecord(pool, 'sales_orders', Number(req.params.id), firmaId))) {
      return res.status(403).json({ hata: 'Bu firma için sipariş erişimi yok.' });
    }
    await withTransaction(pool, async (client) => {
      await cancelOrderReservations(client, Number(req.params.id));
    });
    res.json(await getOrder(req.params.id));
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

/** Satış siparişi → Sevk emri (P01 ref + P04 depo + P32 açık quantity) */
router.post('/:id/sevk-emri-olustur', async (req, res) => {
    try {
        const { BELGE_TIPI, findMovementCode, remainingQuantity, onerilenDepolar } = require('../src/utils/belgeOmurga');
        const { warehouseItemBalance } = require('../src/services/stokHareketService');
        const siparis = await getOrder(req.params.id);
        if (!siparis) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
        const firmaId = companyIdFromReq(req);
        if (firmaId && !(await assertCompanyRecord(pool, 'sales_orders', siparis.id, firmaId))) {
            return res.status(403).json({ hata: 'Bu firma için sipariş erişimi yok.' });
        }
        try {
            await assertNotPending(pool, 'SATIS_SIPARIS', siparis, 'sevk emri');
        } catch (gateErr) {
            return res.status(gateErr.status || 409).json({ hata: gateErr.message, kod: gateErr.code });
        }
        if (!['Onayli', 'Taslak', 'Kismi'].includes(siparis.status)) {
            return res.status(400).json({ hata: `Sipariş durumu uygun değil: ${siparis.status}` });
        }
        const warehouse_id = Number(req.body.warehouse_id);
        if (!warehouse_id) return res.status(400).json({ hata: 'warehouse_id zorunlu.' });

        // Depo bakiyesi ön uyarısı (sevk stok düşmez ama kullanıcıyı bilgilendir)
        const uyariSatirlar = [];
        for (const k of siparis.kalemler || []) {
            if (!k.item_id) continue;
            const kalan = remainingQuantity(k);
            if (kalan <= 0) continue;
            const bakiye = await warehouseItemBalance(pool, warehouse_id, k.item_id);
            if (bakiye + 1e-9 < kalan) {
                uyariSatirlar.push({
                    item_id: k.item_id,
                    item_code: k.item_code || k.stok_kodu_ref,
                    kalan,
                    bakiye,
                    onerilen_depolar: await onerilenDepolar(pool, k.item_id, kalan, warehouse_id),
                });
            }
        }
        if (uyariSatirlar.length && req.body.stok_uyari_yoksay !== true) {
            // Sevk emri stok düşürmez; yine de net uyarı + öneri dön (zorla devam için flag)
            // Varsayılan: oluşturmaya izin ver ama yanıtta uyari taşı — UI gösterecek.
            // Kritik stok yoksa bile devam.
        }

        const { getShipment } = require('./shipment_orders');
        const id = await withTransaction(pool, async (client) => {
            const no = await nextDocumentNo(client, 'SEVK_EMRI');
            const hk = await findMovementCode(client, BELGE_TIPI.SEVK_EMRI);
            const cari = await client.query(`SELECT * FROM partners WHERE id=$1`, [siparis.partner_id]);
            const c = cari.rows[0] || {};
            const baslik = await client.query(
                `
                INSERT INTO shipment_orders
                    (shipment_no, sales_order_id, partner_id, warehouse_id, ship_date, ship_to_address,
                     ship_city, ship_district, ship_country, ship_postal_code, status, movement_code_id, description,
                     source_document_type, source_document_id, company_id)
                VALUES ($1,$2,$3,$4,CURRENT_DATE,$5,$6,$7,COALESCE($8,'TR'),$9,
                        COALESCE($10,'Onayli'),$11,$12,$13,$14,$15)
                RETURNING id
                `,
                [
                    no, siparis.id, siparis.partner_id, warehouse_id,
                    req.body.ship_to_address || siparis.ship_to_address || c.bill_address_1 || c.address,
                    req.body.ship_city || c.province, req.body.ship_district || c.district,
                    req.body.ship_country || c.country, req.body.ship_postal_code || c.postal_code,
                    req.body.status || 'Onayli', hk?.id || null,
                    req.body.description || `Sipariş ${siparis.order_no}`,
                    BELGE_TIPI.SATIS_SIPARIS, siparis.id,
                    siparis.company_id || req.body.company_id || null,
                ]
            );
            const sid = baslik.rows[0].id;
            let sira = 1;
            let sevkEdilenVar = false;
            for (const k of siparis.kalemler || []) {
                if (!k.item_id) continue;
                const kalan = remainingQuantity(k);
                if (kalan <= 0) continue;
                const quantity = req.body.miktarlar?.[k.id] != null
                    ? Number(req.body.miktarlar[k.id])
                    : kalan;
                if (quantity <= 0) continue;
                if (quantity > kalan + 1e-9) {
                    throw new Error(`Satır ${k.id}: sevk miktarı açık miktarı aşıyor (açık=${kalan}).`);
                }
                await client.query(
                    `
                    INSERT INTO shipment_order_lines
                        (ship_id, line_no, item_id, sales_order_line_id, quantity, uom_code,
                         source_document_type, source_document_id, source_document_line_id)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
                    `,
                    [
                        sid, sira++, k.item_id, k.id, quantity, k.stock_uom || k.uom_code || null,
                        BELGE_TIPI.SATIS_SIPARIS, siparis.id, k.id,
                    ]
                );
                await client.query(
                    `UPDATE sales_order_lines
                     SET shipped_quantity = COALESCE(shipped_quantity,0) + $2
                     WHERE id=$1`,
                    [k.id, quantity]
                );
                sevkEdilenVar = true;
            }
            if (!sevkEdilenVar) throw new Error('Sevk edilecek açık miktar yok.');

            // Sipariş durumu: kısmi / kapalı (sevk bazlı)
            const guncel = await client.query(
                `SELECT quantity, shipped_quantity FROM sales_order_lines WHERE sales_order_id=$1`,
                [siparis.id]
            );
            const hepsi = guncel.rows.every(
                (r) => Number(r.shipped_quantity) + 1e-9 >= Number(r.quantity)
            );
            await client.query(
                `UPDATE sales_orders SET status=$2 WHERE id=$1`,
                [siparis.id, hepsi ? 'Kapali' : 'Kismi']
            );
            return sid;
        });
        const sevk = await getShipment(id);
        res.status(201).json({
            ...sevk,
            stok_uyari: uyariSatirlar.length ? uyariSatirlar : undefined,
        });
    } catch (err) {
        if (err.code === '23503') {
                    return res.status(409).json({
                        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                        kod: 'ERR-FK-23503',
                    });
                }
        sendRouteError(res, err);
    }
});

router.post('/:id/onayla', async (req, res) => {
    try {
        const siparis = await getOrder(req.params.id);
        if (!siparis) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
        if (!['Taslak', 'OnayBekliyor'].includes(siparis.status)) {
            return res.status(409).json({ hata: `Sipariş onaylanamaz. Durum: ${siparis.status}` });
        }
        const { krediLimitiKontrol } = require('../src/services/krediLimitiService');
        const kredi = await krediLimitiKontrol(pool, {
            partnerId: siparis.partner_id,
            companyId: siparis.company_id || companyIdFromReq(req),
            belgeTutari: siparis.grand_total || siparis.total_amount || 0,
            belgeTipi: 'SATIS_SIPARIS',
            belgeId: siparis.id,
            mevcutSiparisId: siparis.id,
        });
        if (kredi.onayBekliyor) {
            await pool.query(`UPDATE sales_orders SET status='OnayBekliyor' WHERE id=$1`, [siparis.id]);
            return res.json({ ...(await getOrder(siparis.id)), onay_bekliyor: true, kod: 'KREDI_LIMITI_ASILDI', detay: kredi.detay });
        }
        let onayKayit = null;
        await withTransaction(pool, async (client) => {
            const kapi = await submitForApproval(client, {
                documentTypeCode: 'SATIS_SIPARIS',
                documentId: siparis.id,
                user: await requestUser(client, req),
                fromStatuses: [siparis.status],
            });
            if (kapi.gated) onayKayit = kapi.record;
            else {
                await client.query(`UPDATE sales_orders SET status='Onayli', updated_at=NOW() WHERE id=$1`, [siparis.id]);
            }
        });
        const row = await getOrder(siparis.id);
        res.json(onayKayit ? { ...row, onay_bekliyor: true, onay_kayit: onayKayit } : row);
    } catch (err) {
        res.status(err.status || 500).json({ hata: err.message, kod: err.code, detay: err.detay });
    }
});

/** POST /sales_orders/:id/iptal — silme yerine iptal (rezervasyonlar çözülür) */
router.post('/:id/taslak', async (req, res) => {
    try {
        const sonuc = await withTransaction(pool, (client) => belgeDurumGecisi(client, 'sales_orders', Number(req.params.id), 'Taslak', { req }));
        if (!sonuc) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
        res.json(await getOrder(req.params.id));
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        sendRouteError(res, err);
    }
});

router.post('/:id/kapat', async (req, res) => {
    try {
        const sonuc = await withTransaction(pool, (client) => belgeDurumGecisi(client, 'sales_orders', Number(req.params.id), 'Kapali', { req }));
        if (!sonuc) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
        res.json(await getOrder(req.params.id));
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        sendRouteError(res, err);
    }
});

router.post('/:id/iptal', async (req, res) => {
    try {
        const firmaId = companyIdFromReq(req);
        if (firmaId && !(await assertCompanyRecord(pool, 'sales_orders', Number(req.params.id), firmaId))) {
            return res.status(403).json({ hata: 'Bu firma için sipariş erişimi yok.' });
        }
        const r = await withTransaction(pool, (client) => belgeIptal(client, 'sales_orders', Number(req.params.id), {
            req, aciklama: req.body?.aciklama || req.body?.description || null,
        }));
        if (!r) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
        res.json(await getOrder(req.params.id));
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        sendRouteError(res, err);
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const r = await withTransaction(pool, (client) => belgeSil(client, 'sales_orders', Number(req.params.id), { req }));
        if (!r) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
        res.json({ is_deleted: true, id: Number(req.params.id) });
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        if (err.code === '23503') {
                    return res.status(409).json({
                        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                        kod: 'ERR-FK-23503',
                    });
                }
        sendRouteError(res, err);
    }
});

module.exports = router;
