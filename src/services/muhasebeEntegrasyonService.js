const { addPartnerLedgerEntry } = require('./cariHareketService');
const { normCurrency, isBaseCurrency, resolveDocumentRate, ymd, round6 } = require('./kurService');
const {
  createJournalEntry,
  hasSourceJournalEntry,
  resolveAccountId,
  round2,
} = require('./muhasebeMotorService');

async function findRule(client, belgeTipi, companyId = null) {
  const r = await client.query(
    `SELECT * FROM account_determination_rules
     WHERE document_type=$1 AND is_active=TRUE
       AND ($2::int IS NULL OR company_id = $2 OR company_id IS NULL)
     ORDER BY CASE WHEN company_id = $2 THEN 0 ELSE 1 END,
              CASE WHEN rule_code LIKE '%_TR' THEN 0 ELSE 1 END
     LIMIT 1`,
    [belgeTipi, companyId]
  );
  if (r.rows[0]) return r.rows[0];
  const any = await client.query(
    `SELECT * FROM account_determination_rules
     WHERE document_type=$1 AND is_active=TRUE
     ORDER BY CASE WHEN rule_code LIKE '%_TR' THEN 0 ELSE 1 END
     LIMIT 1`,
    [belgeTipi],
  );
  return any.rows[0] || null;
}

async function taxByCode(client, vatCode, rate, companyId) {
  if (vatCode) {
    const byCode = await client.query(
      `SELECT tax_code, input_tax_account_code, output_tax_account_code
       FROM fin_tax_codes
       WHERE tax_code=$1 AND is_active
         AND ($2::int IS NULL OR company_id = $2 OR company_id IS NULL)
       ORDER BY CASE WHEN company_id = $2 THEN 0 ELSE 1 END
       LIMIT 1`,
      [vatCode, companyId || null],
    );
    if (byCode.rows[0]) return byCode.rows[0];
  }
  const byRate = await client.query(
    `SELECT vk.tax_code, vk.input_tax_account_code, vk.output_tax_account_code
     FROM fin_tax_codes vk
     JOIN fin_tax_rates vo ON vo.tax_code_id = vk.id
     WHERE vk.is_active AND ABS(vo.rate - $1) < 0.01
     ORDER BY vo.valid_from DESC
     LIMIT 1`,
    [Number(rate) || 20],
  );
  return byRate.rows[0] || null;
}

async function leafAccount(client, code) {
  const exact = await client.query(
    `SELECT id, account_type, account_code FROM gl_accounts WHERE account_code=$1 LIMIT 1`,
    [code],
  );
  if (exact.rows[0]?.account_type === 'Dogrudan') return exact.rows[0].id;
  const leaf = await client.query(
    `SELECT id FROM gl_accounts
     WHERE account_type='Dogrudan' AND account_code LIKE $1 AND COALESCE(is_active, TRUE)=TRUE
     ORDER BY account_code LIMIT 1`,
    [`${code}%`],
  );
  return leaf.rows[0]?.id || null;
}

async function taxRate(client, ulkeKodu, rate) {
  const r = await client.query(
    `
    SELECT vk.tax_code, vk.input_tax_account_code, vk.output_tax_account_code, vo.rate
    FROM fin_tax_codes vk
    JOIN fin_tax_rates vo ON vo.tax_code_id = vk.id
    WHERE vk.country_code=$1 AND vk.is_active
      AND vo.valid_from <= CURRENT_DATE
      AND (vo.valid_to IS NULL OR vo.valid_to >= CURRENT_DATE)
      AND ABS(vo.rate - $2) < 0.01
    ORDER BY vo.valid_from DESC
    LIMIT 1
    `,
    [ulkeKodu || 'TR', Number(rate) || 20]
  );
  return r.rows[0] || null;
}

function isIadeFatura(fatura) {
  return fatura.is_return === true || /iade/i.test(String(fatura.invoice_type || ''));
}

/**
 * Belge para biriminden TRY'ye. Toplam (odenecek) esas alınır; yuvarlama farkı KDV satırına
 * (KDV yoksa mal/hizmet satırına) eklenir ki fiş dengeli kalsın.
 * FC tutarlar dengeli değilse (iskonto/tevkifat kaynaklı) fark olduğu gibi bırakılır ve
 * motor FIS_DENGESIZ ile reddeder — TRY ile aynı davranış.
 */
function tryTutarlari({ mal, kdv, odenecek, rate }) {
  const r = Number(rate) > 0 ? Number(rate) : 1;
  const odenecekTry = round2(odenecek * r);
  let malTry = round2(mal * r);
  let kdvTry = round2(kdv * r);
  const fcDengeli = Math.abs(odenecek - (mal + kdv)) < 0.005;
  if (fcDengeli) {
    const fark = round2(odenecekTry - (malTry + kdvTry));
    if (Math.abs(fark) <= 0.02) {
      if (kdv > 0) kdvTry = round2(kdvTry + fark);
      else malTry = round2(malTry + fark);
    }
  }
  return { malTry, kdvTry, odenecekTry };
}

async function faturaKuru(client, fatura, iade) {
  const cur = normCurrency(fatura.currency_code);
  if (isBaseCurrency(cur)) return { currency_code: 'TRY', rate: 1, rate_date: null, source: 'TRY' };

  if (iade && fatura.source_document_id) {
    const src = await client.query(
      `SELECT currency_code, exchange_rate, exchange_rate_date FROM invoices WHERE id=$1`,
      [fatura.source_document_id]
    );
    const k = src.rows[0];
    if (k && normCurrency(k.currency_code) === cur && Number(k.exchange_rate) > 0 && Number(k.exchange_rate) !== 1) {
      return {
        currency_code: cur,
        rate: round6(k.exchange_rate),
        rate_date: ymd(k.exchange_rate_date),
        source: 'IadeKaynakFatura',
      };
    }
  }
  const tarih = String(fatura.rate_option || '').toLowerCase().startsWith('sevk')
    ? (fatura.stock_date || fatura.invoice_date)
    : fatura.invoice_date;
  return resolveDocumentRate(client, {
    currency: cur,
    entered: fatura.exchange_rate,
    date: tarih || new Date(),
    rateType: fatura.rate_type || 'TCMB-SATIS',
  });
}

/**
 * Onaylı faturadan muhasebe belgesi + cari hareket.
 * Idempotent: aynı fatura ikinci kez işlenmez.
 *
 * Para birimi: fatura tutarları belge para birimindedir. Dövizli faturada kur (girilen ya da
 * TCMB/kur tablosu) ile TRY karşılığı hesaplanır: fiş kalemleri debit/credit = TRY,
 * debit_fc/credit_fc = döviz; cari hareket amount = döviz, amount_try = TRY.
 * İade (SatisIade/AlisIade): ters yönlü fiş + cari; kur kaynak faturadan alınır.
 */
async function faturadanMuhasebe(client, faturaId, { kullaniciKodu = null, ulkeKodu = 'TR' } = {}) {
  const f = await client.query(`SELECT * FROM invoices WHERE id=$1 FOR UPDATE`, [faturaId]);
  if (!f.rows[0]) throw Object.assign(new Error('Fatura bulunamadı.'), { status: 404 });
  const fatura = f.rows[0];

  const iade = isIadeFatura(fatura);
  const type = String(fatura.invoice_type || '').toLowerCase().includes('alis') ? 'Alis' : 'Satis';
  const kaynakTip = `${type === 'Alis' ? 'ALIS' : 'SATIS'}${iade ? '_IADE' : ''}_FATURA`;
  const kisaAd = `${type === 'Alis' ? 'Alış' : 'Satış'}${iade ? ' iade' : ''}`;

  const mevcut = await hasSourceJournalEntry(client, {
    firmaId: fatura.company_id,
    kaynakBelgeTipi: kaynakTip,
    kaynakBelgeId: faturaId,
  });
  if (mevcut) {
    throw Object.assign(
      new Error(`Fatura zaten muhasebeleştirilmiş (fiş ${mevcut.document_no}).`),
      { status: 409, kod: 'MUKERRER_FIS', gl_document_id: mevcut.id }
    );
  }

  const tutar = (v) => (iade ? Math.abs(Number(v) || 0) : Number(v) || 0);
  const mal = round2(tutar(fatura.net_amount || fatura.total_amount || 0));
  const kdv = round2(tutar(fatura.tax_amount || 0));
  const odenecek = round2(tutar(fatura.payable_amount || mal + kdv));
  if (odenecek <= 0) throw Object.assign(new Error('Fatura tutarı sıfır.'), { status: 400 });

  const kur = await faturaKuru(client, fatura, iade);
  const doviz = !isBaseCurrency(kur.currency_code);
  const { malTry, kdvTry, odenecekTry } = tryTutarlari({ mal, kdv, odenecek, rate: kur.rate });

  const kural = await findRule(client, type, fatura.company_id || null);
  if (!kural) {
    throw Object.assign(new Error(`Hesap belirleme kuralı yok: ${type}. Finans → Hesap Belirleme Kuralları.`), {
      status: 400,
      kod: 'KURAL_YOK',
    });
  }

  const country = ulkeKodu || 'TR';
  const lines = [];
  const kalem = (hesap, taraf, tryTutar, fcTutar, extra = {}) => {
    const l = {
      account_id: hesap,
      debit: taraf === 'B' ? tryTutar : 0,
      credit: taraf === 'A' ? tryTutar : 0,
      ...extra,
    };
    if (doviz) {
      l.currency_code = kur.currency_code;
      l.exchange_rate = kur.rate;
      l.debit_fc = taraf === 'B' ? fcTutar : null;
      l.credit_fc = taraf === 'A' ? fcTutar : null;
    }
    return l;
  };

  const partnerHesap = await client.query(`SELECT gl_account_id FROM partners WHERE id=$1`, [fatura.partner_id]);
  const satirKod = await client.query(
    `SELECT vat_code, vat_rate, withholding_amount, amount_ex_tax, total_amount
     FROM invoice_lines WHERE invoice_id=$1 ORDER BY id`,
    [faturaId],
  );
  const ilkKod = satirKod.rows.find((s) => s.vat_code)?.vat_code || null;
  const tevkifatTutar = round2(Math.abs(Number(fatura.withholding_amount || fatura.total_withholding || 0))
    || satirKod.rows.reduce((s, r) => s + Math.abs(Number(r.withholding_amount) || 0), 0));
  const altIskonto = round2(Math.abs(Number(fatura.invoice_footer_discount || 0)));

  if (type === 'Satis') {
    let alici = await resolveAccountId(client, { account_code: kural.debit_account_code, country_code: country });
    if (partnerHesap.rows[0]?.gl_account_id) {
      alici = await resolveAccountId(client, { account_id: partnerHesap.rows[0].gl_account_id });
    }
    const gelir = await resolveAccountId(client, { account_code: kural.credit_account_code, country_code: country });
    // Satış: Borç alıcı / Alacak gelir+KDV. İade: ters.
    lines.push(kalem(alici, iade ? 'A' : 'B', odenecekTry, odenecek, {
      partner_id: fatura.partner_id, description: fatura.invoice_no,
    }));
    const gelirTutar = round2(mal + altIskonto);
    const gelirTry = round2(gelirTutar * (kur.rate || 1));
    lines.push(kalem(gelir, iade ? 'B' : 'A', gelirTry, gelirTutar, { description: fatura.invoice_no }));
    if (altIskonto > 0) {
      const iskHesap = await leafAccount(client, kural.discount_account_code || '611');
      if (iskHesap) {
        lines.push(kalem(iskHesap, iade ? 'A' : 'B', round2(altIskonto * (kur.rate || 1)), altIskonto, {
          description: `İskonto ${fatura.invoice_no}`,
        }));
      }
    }
    if (kdv > 0) {
      const vo = await taxByCode(client, ilkKod, fatura.vat_rate_default || 20, fatura.company_id);
      const kdvKod = vo?.output_tax_account_code;
      if (!kdvKod) throw Object.assign(new Error('Satış KDV hesabı vergi kodundan bulunamadı.'), { status: 400, kod: 'KDV_HESAP_YOK' });
      const kdvHesap = await resolveAccountId(client, { account_code: kdvKod, country_code: country });
      const tev = Math.min(kdv, tevkifatTutar);
      const kalanKdv = round2(kdv - tev);
      if (kalanKdv > 0) {
        lines.push(kalem(kdvHesap, iade ? 'B' : 'A', round2(kalanKdv * (kur.rate || 1)), kalanKdv, {
          tax_code: vo?.tax_code || ilkKod, description: `KDV ${fatura.invoice_no}`,
        }));
      }
      if (tev > 0) {
        const tevHesap = await leafAccount(client, kural.withholding_account_code || '360');
        lines.push(kalem(tevHesap, iade ? 'B' : 'A', round2(tev * (kur.rate || 1)), tev, {
          description: `Tevkifat ${fatura.invoice_no}`,
        }));
      }
    }
    if (altIskonto > 0) {
      const fark = round2(lines.reduce((s, l) => s + Number(l.debit || 0), 0) - lines.reduce((s, l) => s + Number(l.credit || 0), 0));
      if (Math.abs(fark) >= 0.01) {
        lines.push(kalem(gelir, fark > 0 ? 'A' : 'B', Math.abs(fark), Math.abs(fark), { description: 'İskonto dengeleme' }));
      }
    }
  } else {
    let satici = await resolveAccountId(client, { account_code: kural.credit_account_code, country_code: country });
    if (partnerHesap.rows[0]?.gl_account_id) {
      satici = await resolveAccountId(client, { account_id: partnerHesap.rows[0].gl_account_id });
    }
    const satirlar = await client.query(
      `SELECT il.*, i.item_type
       FROM invoice_lines il
       LEFT JOIN items i ON i.id = il.item_id
       WHERE il.invoice_id = $1
       ORDER BY il.id`,
      [faturaId],
    );
    const hesapId = async (kod, yedek) => {
      const bulunan = await client.query(
        `SELECT id FROM gl_accounts
         WHERE account_type = 'Dogrudan' AND (account_code = $1 OR account_code LIKE $2)
         ORDER BY CASE WHEN account_code = $1 THEN 0 ELSE 1 END, account_code
         LIMIT 1`,
        [kod, `${yedek || kod}%`],
      );
      if (bulunan.rows[0]) return bulunan.rows[0].id;
      return resolveAccountId(client, { account_code: kural.debit_account_code, country_code: country });
    };
    let tevkifat = 0;
    if (satirlar.rows.length) {
      for (const satir of satirlar.rows) {
        const tip = String(satir.line_type || satir.item_type || 'S').toUpperCase();
        const net = round2(tutar(satir.amount_ex_tax || satir.goods_service_amount || satir.total_amount || 0));
        const netTry = round2(net * (kur.rate || 1));
        let hesap;
        if (tip === 'H' || tip === 'M') {
          const giderKod = satir.expense_account_code || satir.gl_account_code || '770';
          hesap = await hesapId(giderKod, '770');
        } else {
          hesap = await hesapId('150', '150');
        }
        if (netTry > 0) {
          lines.push(kalem(hesap, iade ? 'A' : 'B', netTry, net, { description: fatura.invoice_no }));
        }
        if (Number(satir.withholding_rate) > 0) {
          tevkifat += round2(tutar(satir.withholding_amount || 0));
        }
      }
    } else {
      const stok = await resolveAccountId(client, { account_code: kural.debit_account_code, country_code: country });
      lines.push(kalem(stok, iade ? 'A' : 'B', malTry, mal, { description: fatura.invoice_no }));
    }
    if (kdv > 0) {
      const vo = await taxByCode(client, ilkKod, fatura.vat_rate_default || 20, fatura.company_id);
      const kdvKod = vo?.input_tax_account_code;
      if (!kdvKod) throw Object.assign(new Error('Alış KDV hesabı vergi kodundan bulunamadı.'), { status: 400, kod: 'KDV_HESAP_YOK' });
      const kdvHesap = await resolveAccountId(client, { account_code: kdvKod, country_code: country });
      lines.push(kalem(kdvHesap, iade ? 'A' : 'B', kdvTry, kdv, {
        tax_code: vo?.tax_code || 'KDV20', description: `KDV ${fatura.invoice_no}`,
      }));
    }
    if (tevkifat > 0.009) {
      const tevHesap = await leafAccount(client, kural.withholding_account_code || '360');
      const tevTry = round2(tevkifat * (kur.rate || 1));
      lines.push(kalem(tevHesap, iade ? 'B' : 'A', tevTry, tevkifat, { description: `Tevkifat ${fatura.invoice_no}` }));
    }
    const alacakTry = round2(odenecekTry);
    lines.push(kalem(satici, iade ? 'B' : 'A', alacakTry, odenecek, {
      partner_id: fatura.partner_id, description: fatura.invoice_no,
    }));
    const borc = round2(lines.reduce((s, l) => s + Number(l.debit || 0), 0));
    const alacak = round2(lines.reduce((s, l) => s + Number(l.credit || 0), 0));
    if (Math.abs(borc - alacak) >= 0.01) {
      const fark = round2(borc - alacak);
      const denge = await hesapId('150', '150');
      if (fark > 0) lines.push(kalem(denge, 'A', fark, fark, { description: 'Alış fiş dengeleme' }));
      else lines.push(kalem(denge, 'B', Math.abs(fark), Math.abs(fark), { description: 'Alış fiş dengeleme' }));
    }
  }

  const fis = await createJournalEntry(client, {
    firmaId: fatura.company_id || null,
    ulkeKodu: country,
    fisTipi: 'Mahsup',
    belgeTarihi: fatura.invoice_date || null,
    description: `${kisaAd} fatura ${fatura.invoice_no}`,
    paraBirimi: kur.currency_code,
    exchange_rate: kur.rate,
    lines,
    kaynakBelgeTipi: kaynakTip,
    kaynakBelgeId: faturaId,
    olusturanKullanici: kullaniciKodu,
    kesinlestir: true,
  });

  const cariYon = (type === 'Satis') !== iade ? 'Borc' : 'Alacak';
  await addPartnerLedgerEntry(client, {
    cariId: fatura.partner_id,
    direction: cariYon,
    amount: odenecek,
    paraBirimi: kur.currency_code,
    exchange_rate: kur.rate,
    amountTry: odenecekTry,
    belgeTipi: kaynakTip,
    belgeId: faturaId,
    description: `${kisaAd} fatura ${fatura.invoice_no}`,
    hareketTarihi: doviz ? ymd(fatura.invoice_date) : null,
    dueDate: fatura.due_date || null,
  });

  const isaret = iade ? -1 : 1;
  await client.query(
    `UPDATE invoices SET
       is_posted=TRUE, gl_document_id=$2, status=COALESCE(status,'Onayli'),
       exchange_rate=$3, exchange_rate_date=$4::date,
       net_amount_try=$5, tax_amount_try=$6, payable_amount_try=$7
     WHERE id=$1`,
    [faturaId, fis.id, kur.rate, kur.rate_date, isaret * malTry, isaret * kdvTry, isaret * odenecekTry]
  );

  return {
    gl_document_id: fis.id,
    document_no: fis.document_no,
    amount: odenecek,
    mal_hizmet: mal,
    kdv,
    currency_code: kur.currency_code,
    exchange_rate: kur.rate,
    exchange_rate_source: kur.source,
    amount_try: odenecekTry,
    mal_hizmet_try: malTry,
    kdv_try: kdvTry,
    is_iade: iade,
    kural,
    kullaniciKodu,
    line_count: lines.length,
  };
}

const FATURA_KAYNAK_TIPLERI = ['SATIS_FATURA', 'ALIS_FATURA', 'SATIS_IADE_FATURA', 'ALIS_IADE_FATURA'];

/**
 * Fatura fişine ters kayıt atıldığında cari hareketi de aynı döviz/TRY tutarlarla tersler
 * (kur yeniden hesaplanmaz — orijinal kur ve TRY tutar kopyalanır). Fatura muhasebe bayrağı sıfırlanır.
 */
async function faturaTersKayitCari(client, { kaynakTip, faturaId, kullaniciKodu = null }) {
  if (!FATURA_KAYNAK_TIPLERI.includes(kaynakTip) || faturaId == null) return { reversed: 0 };
  const tersTip = `${kaynakTip}_IPTAL`;
  const zaten = await client.query(
    `SELECT 1 FROM partner_ledger_entries WHERE document_type=$1 AND document_id=$2 LIMIT 1`,
    [tersTip, faturaId]
  );
  if (zaten.rows[0]) return { reversed: 0 };
  const org = await client.query(
    `SELECT * FROM partner_ledger_entries WHERE document_type=$1 AND document_id=$2 ORDER BY id`,
    [kaynakTip, faturaId]
  );
  for (const h of org.rows) {
    await addPartnerLedgerEntry(client, {
      cariId: h.partner_id,
      direction: h.direction === 'Borc' ? 'Alacak' : 'Borc',
      amount: Number(h.amount),
      paraBirimi: h.currency_code,
      exchange_rate: Number(h.exchange_rate) || 1,
      amountTry: h.amount_try != null ? Number(h.amount_try) : null,
      belgeTipi: tersTip,
      belgeId: faturaId,
      description: `Ters kayıt ← ${h.movement_no}`,
      createdBy: kullaniciKodu,
    });
  }
  // Belge kilidi (BK001) muhasebeleşmiş faturanın kilidini açmayı engeller; bu servis
  // akışı (fiş ters kaydı) kilidi bilinçli kaldırır, bypass yalnız bu UPDATE için açılır.
  const oncekiBypass = (await client.query(
    `SELECT COALESCE(current_setting('erp.belge_kilit_bypass', true), '') AS v`
  )).rows[0].v;
  await client.query(`SELECT set_config('erp.belge_kilit_bypass', 'on', true)`);
  try {
    await client.query(
      `UPDATE invoices SET is_posted=FALSE, gl_document_id=NULL WHERE id=$1`,
      [faturaId]
    );
  } finally {
    await client.query(`SELECT set_config('erp.belge_kilit_bypass', $1, true)`, [oncekiBypass]);
  }
  return { reversed: org.rows.length };
}

module.exports = {
  faturadanMuhasebe, findRule, tryTutarlari, isIadeFatura, faturaTersKayitCari, FATURA_KAYNAK_TIPLERI,
};
