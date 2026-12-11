/**
 * KREDI_LIMITI — satış siparişi ve irsaliye onayında müşteri risk kontrolü.
 * credit_limit boş veya 0 ise sınır yoktur.
 */

const { parametreAl } = require('../utils/yetki');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

async function krediLimitiKontrol(client, {
  partnerId, companyId, belgeTutari, belgeTipi, belgeId, mevcutSiparisId = null,
}) {
  if (!partnerId) return { ok: true, sinirsiz: true };
  const params = [partnerId];
  let firmaSql = '';
  if (companyId) {
    params.push(companyId);
    firmaSql = 'AND company_id = $2';
  }
  const p = await client.query(
    `SELECT credit_limit FROM partner_company_params
     WHERE partner_id = $1 ${firmaSql}
     ORDER BY id LIMIT 1`,
    params,
  );
  const limit = p.rows[0]?.credit_limit;
  if (limit == null || Number(limit) === 0) return { ok: true, sinirsiz: true };

  const ledgerParams = [partnerId];
  let ledgerFirma = '';
  if (companyId) {
    ledgerParams.push(companyId);
    ledgerFirma = 'AND company_id = $2';
  }
  const ledger = await client.query(
    `SELECT COALESCE(SUM(
        CASE WHEN direction = 'Borc'
          THEN COALESCE(amount_try, amount)
          ELSE -COALESCE(amount_try, amount)
        END
      ), 0) AS bakiye
     FROM partner_ledger_entries
     WHERE partner_id = $1 ${ledgerFirma}`,
    ledgerParams,
  );
  const acikBakiye = round2(ledger.rows[0]?.bakiye);

  const orderParams = [partnerId];
  let orderFirma = '';
  if (companyId) {
    orderParams.push(companyId);
    orderFirma = 'AND company_id = $2';
  }
  if (mevcutSiparisId) orderParams.push(mevcutSiparisId);
  const acik = await client.query(
    `SELECT COALESCE(SUM(COALESCE(grand_total, total_amount, 0)), 0) AS tutar
     FROM sales_orders
     WHERE partner_id = $1
       ${orderFirma}
       AND status IN ('Onayli', 'Kismi', 'OnayBekliyor')
       AND COALESCE(is_invoiced, FALSE) = FALSE
       ${mevcutSiparisId ? `AND id <> $${orderParams.length}` : ''}`,
    orderParams,
  );
  const acikSiparis = round2(acik.rows[0]?.tutar);
  const belge = round2(belgeTutari);
  const risk = round2(acikBakiye + acikSiparis + belge);
  const krediLimiti = round2(limit);
  if (risk <= krediLimiti + 0.009) {
    return { ok: true, acikBakiye, acikSiparis, belge, risk, credit_limit: krediLimiti };
  }

  const asim = round2(risk - krediLimiti);
  const detay = {
    acik_bakiye: acikBakiye,
    acik_siparis: acikSiparis,
    belge_tutari: belge,
    risk,
    credit_limit: krediLimiti,
    asim,
    belge_tipi: belgeTipi || null,
    belge_id: belgeId || null,
  };
  const onayYolu = String(await parametreAl(client, 'KREDI_LIMITI_ONAY', 'Hayir')).toLowerCase();
  if (['evet', 'true', '1', 'yes'].includes(onayYolu)) {
    return { ok: false, onayBekliyor: true, kod: 'KREDI_LIMITI_ASILDI', detay };
  }
  const err = new Error('Kredi limiti aşıldı.');
  err.status = 409;
  err.code = 'KREDI_LIMITI_ASILDI';
  err.detay = detay;
  throw err;
}

module.exports = { krediLimitiKontrol };
