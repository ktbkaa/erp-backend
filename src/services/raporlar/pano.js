'use strict';

/**
 * Ana rapor panoları: KPI, birden fazla grafik ve özet listeler.
 * Liste uçları dizi döndürmeye devam eder; pano GET /raporlar/:kod/pano altındadır.
 */
const { asOf, period } = require('./sql');

const BOLUM_AD = {
  1: 'Dönen varlıklar',
  2: 'Duran varlıklar',
  3: 'Kısa vadeli yabancı kaynaklar',
  4: 'Uzun vadeli yabancı kaynaklar',
  5: 'Öz kaynaklar',
  6: 'Gelir tablosu hesapları',
  7: 'Maliyet hesapları',
  8: 'Serbest hesaplar',
  9: 'Nazım hesaplar',
};

function n(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

function firmaAnd(c, expr, p) {
  if (!c.firmaId) {
    const err = new Error('Rapor için firma seçilmelidir.');
    err.status = 400;
    err.kod = 'FIRMA_SECILMEDI';
    throw err;
  }
  p.push(c.firmaId);
  return ` AND ${expr} = $${p.length}`;
}

function kpi(etiket, deger, birim) {
  return { etiket, deger: n(deger), birim: birim || '' };
}

function seriDeger(s) {
  if (s == null) return 0;
  if (s.deger != null && s.deger !== '') return n(s.deger);
  for (const k of ['tutar', 'miktar', 'adet', 'kalan', 'satis', 'bakiye', 'yuzde', 'fire', 'tuketilen', 'debit', 'credit', 'giris']) {
    if (s[k] != null && s[k] !== '') return n(s[k]);
  }
  return 0;
}

function grafik(id, baslik, tip, seri) {
  return {
    id,
    baslik,
    tip,
    seri: (seri || []).map((s) => ({ ad: String(s.ad ?? '—'), deger: seriDeger(s) })),
  };
}

function liste(id, baslik, kolonlar, satirlar) {
  return { id, baslik, kolonlar, satirlar: satirlar || [] };
}

function topSeri(rows, adKey, degerKey, limit = 8) {
  return [...(rows || [])]
    .sort((a, b) => Math.abs(n(b[degerKey])) - Math.abs(n(a[degerKey])))
    .slice(0, limit)
    .map((r) => ({ ad: r[adKey] || '—', deger: n(r[degerKey]) }));
}

async function q(pool, sql, p) {
  const r = await pool.query(sql, p);
  return r.rows;
}

function paket(kod, baslik, kpis, grafikler, listeler, not) {
  return { kod, baslik, kpis, grafikler, listeler, not: not || null };
}

const TUTAR_SQL = `CASE WHEN COALESCE(b.total_cost,0) <> 0 THEN b.total_cost
  ELSE b.quantity * COALESCE(NULLIF(b.avg_unit_cost,0), st.last_cost, 0) END`;

async function stokDegerlemePano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'b.company_id', p);
  const depo = c.q.warehouse_code ? ` AND d.warehouse_code = $${p.push(c.q.warehouse_code)}` : '';
  const stok = c.q.item_code ? ` AND st.item_code = $${p.push(c.q.item_code)}` : '';
  const from = `FROM stock_balances b
       JOIN items st ON st.id = b.item_id
       JOIN warehouses d ON d.id = b.warehouse_id
      WHERE b.quantity <> 0 ${firma} ${depo} ${stok}`;
  const ozet = (await q(pool, `SELECT COUNT(*)::int AS kalem, COALESCE(SUM(b.quantity),0)::numeric AS miktar,
            COALESCE(SUM(${TUTAR_SQL}),0)::numeric AS tutar ${from}`, p))[0] || {};
  const depolar = await q(pool, `SELECT d.warehouse_code AS ad, COALESCE(SUM(${TUTAR_SQL}),0)::numeric AS tutar,
            COALESCE(SUM(b.quantity),0)::numeric AS miktar ${from}
       GROUP BY d.warehouse_code ORDER BY miktar DESC`, p);
  const statu = await q(pool, `SELECT COALESCE(b.stock_status,'(statü yok)') AS ad,
            COALESCE(SUM(${TUTAR_SQL}),0)::numeric AS tutar,
            COALESCE(SUM(b.quantity),0)::numeric AS miktar ${from}
       GROUP BY 1 ORDER BY miktar DESC`, p);
  const kalemler = await q(pool, `SELECT st.item_code, st.item_name, d.warehouse_code,
            SUM(b.quantity)::numeric AS miktar, SUM(${TUTAR_SQL})::numeric AS tutar ${from}
       GROUP BY st.item_code, st.item_name, d.warehouse_code
       ORDER BY miktar DESC LIMIT 12`, p);
  return paket('stok-degerleme', 'Stok Değerleme', [
    kpi('Kalem', ozet.kalem), kpi('Miktar', ozet.miktar), kpi('Tutar', ozet.tutar, 'TRY'),
  ], [
    grafik('depo-miktar', 'Depo bazında miktar', 'cubuk', depolar.map((r) => ({ ad: r.ad, deger: r.miktar }))),
    grafik('depo-tutar', 'Depo bazında tutar', 'cubuk', depolar.map((r) => ({ ad: r.ad, deger: r.tutar }))),
    grafik('statu', 'Statü miktarı', 'pasta', statu.map((r) => ({ ad: r.ad, deger: n(r.tutar) || n(r.miktar) }))),
    grafik('kalem', 'En yüksek miktarlı kalemler', 'cubuk', topSeri(kalemler, 'item_code', 'miktar')),
  ], [
    liste('depo', 'Depo özeti', [
      { key: 'ad', label: 'Depo' }, { key: 'miktar', label: 'Miktar' }, { key: 'tutar', label: 'Tutar' },
    ], depolar),
    liste('kalem', 'Kalem özeti', [
      { key: 'item_code', label: 'Stok' }, { key: 'item_name', label: 'Ad' },
      { key: 'warehouse_code', label: 'Depo' }, { key: 'miktar', label: 'Miktar' }, { key: 'tutar', label: 'Tutar' },
    ], kalemler),
  ], 'Tutar, depo bakiyesindeki total_cost yoksa ortalama veya son maliyetten gelir.');
}

async function depoBakiyePano(pool, c) {
  const pano = await stokDegerlemePano(pool, c);
  pano.kod = 'depo-bakiye';
  pano.baslik = 'Depo Bakiyeleri';
  const p = [];
  const firma = firmaAnd(c, 'b.company_id', p);
  const rezerv = await q(pool, `SELECT d.warehouse_code AS ad,
            COALESCE(SUM(b.quantity),0)::numeric AS fiziksel,
            COALESCE(SUM(b.reserved_quantity),0)::numeric AS rezerve,
            COALESCE(SUM(b.quantity - COALESCE(b.reserved_quantity,0)),0)::numeric AS kullanilabilir
       FROM stock_balances b JOIN warehouses d ON d.id = b.warehouse_id
      WHERE b.quantity <> 0 ${firma}
      GROUP BY d.warehouse_code ORDER BY fiziksel DESC`, p);
  pano.grafikler.push(grafik('kullanilabilir', 'Depoda kullanılabilir miktar', 'cubuk',
    rezerv.map((r) => ({ ad: r.ad, deger: r.kullanilabilir }))));
  pano.listeler.push(liste('rezerv', 'Fiziksel / rezerve / kullanılabilir', [
    { key: 'ad', label: 'Depo' }, { key: 'fiziksel', label: 'Fiziksel' },
    { key: 'rezerve', label: 'Rezerve' }, { key: 'kullanilabilir', label: 'Kullanılabilir' },
  ], rezerv));
  return pano;
}

async function tarihliEnvanterPano(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND (h.company_id = $${p.length} OR (h.company_id IS NULL AND COALESCE(d.company_id, isyeri.company_id) = $${p.length}))`;
  }
  const satir = `FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN items st ON st.id = s.item_id
       JOIN warehouses d ON d.id = h.warehouse_id
       LEFT JOIN plants isyeri ON isyeri.id = d.plant_id
      WHERE h.movement_date <= $1::date ${firma}`;
  const depolar = await q(pool, `SELECT d.warehouse_code AS ad, SUM(s.quantity * s.direction)::numeric AS miktar
       ${satir} GROUP BY d.warehouse_code HAVING SUM(s.quantity * s.direction) <> 0
       ORDER BY miktar DESC`, p);
  const kalem = await q(pool, `SELECT st.item_code AS ad, SUM(s.quantity * s.direction)::numeric AS miktar
       ${satir} GROUP BY st.item_code HAVING SUM(s.quantity * s.direction) <> 0
       ORDER BY miktar DESC LIMIT 10`, p);
  const aylik = await q(pool, `SELECT to_char(h.movement_date, 'YYYY-MM') AS ad,
            SUM(CASE WHEN s.direction > 0 THEN s.quantity ELSE 0 END)::numeric AS giris,
            SUM(CASE WHEN s.direction < 0 THEN s.quantity ELSE 0 END)::numeric AS cikis
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN warehouses d ON d.id = h.warehouse_id
       LEFT JOIN plants isyeri ON isyeri.id = d.plant_id
      WHERE h.movement_date <= $1::date AND h.movement_date >= ($1::date - INTERVAL '11 months') ${firma}
      GROUP BY 1 ORDER BY 1`, p);
  const toplam = depolar.reduce((a, r) => a + n(r.miktar), 0);
  return paket('tarihli-envanter', 'Tarihli Envanter', [
    { etiket: 'Kesit', deger: tarih, birim: '' }, kpi('Depo', depolar.length), kpi('Miktar', toplam),
  ], [
    grafik('depo', 'Depo miktarı', 'cubuk', depolar.map((r) => ({ ad: r.ad, deger: r.miktar }))),
    grafik('kalem', 'En yüksek miktarlı stok', 'cubuk', kalem),
    grafik('aylik-giris', 'Aylık giriş', 'cizgi', aylik.map((r) => ({ ad: r.ad, deger: r.giris }))),
  ], [
    liste('depo', 'Depo bakiyesi (kesit)', [{ key: 'ad', label: 'Depo' }, { key: 'miktar', label: 'Miktar' }], depolar),
    liste('ay', 'Aylık giriş / çıkış', [
      { key: 'ad', label: 'Ay' }, { key: 'giris', label: 'Giriş' }, { key: 'cikis', label: 'Çıkış' },
    ], aylik),
  ], 'Miktar, kesit tarihine kadar stok hareketlerinden yeniden kurulur.');
}

async function stokYaslandirmaPano(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 'b.company_id', p);
  const rows = await q(pool, `SELECT
            CASE
              WHEN giris.ilk_giris IS NULL THEN 'Tarih yok'
              WHEN ($1::date - giris.ilk_giris) <= 30 THEN '0–30'
              WHEN ($1::date - giris.ilk_giris) <= 60 THEN '31–60'
              WHEN ($1::date - giris.ilk_giris) <= 90 THEN '61–90'
              ELSE '90+'
            END AS kova,
            SUM(b.quantity)::numeric AS miktar,
            SUM(COALESCE(b.total_cost,0))::numeric AS tutar
       FROM stock_balances b
       LEFT JOIN LATERAL (
         SELECT MIN(h.movement_date) AS ilk_giris
           FROM stock_movement_lines s
           JOIN stock_movements h ON h.id = s.movement_id
          WHERE s.item_id = b.item_id AND h.warehouse_id = b.warehouse_id AND s.direction > 0
       ) giris ON TRUE
      WHERE b.quantity <> 0 ${firma}
      GROUP BY 1`, p);
  const sira = ['0–30', '31–60', '61–90', '90+', 'Tarih yok'];
  rows.sort((a, b) => sira.indexOf(a.kova) - sira.indexOf(b.kova));
  const pDepo = [];
  const firmaDepo = firmaAnd(c, 'b.company_id', pDepo);
  const depo = await q(pool, `SELECT d.warehouse_code AS ad, SUM(b.quantity)::numeric AS miktar
       FROM stock_balances b JOIN warehouses d ON d.id = b.warehouse_id
      WHERE b.quantity <> 0 ${firmaDepo}
      GROUP BY 1 ORDER BY miktar DESC`, pDepo);
  return paket('stok-yaslandirma', 'Stok Yaşlandırma', [
    kpi('Kova', rows.length), kpi('Miktar', rows.reduce((a, r) => a + n(r.miktar), 0)),
  ], [
    grafik('kova-miktar', 'Yaş kovası miktar', 'cubuk', rows.map((r) => ({ ad: r.kova, deger: r.miktar }))),
    grafik('kova-tutar', 'Yaş kovası tutar', 'pasta', rows.map((r) => ({ ad: r.kova, deger: r.tutar }))),
    grafik('depo', 'Depo miktarı', 'cubuk', depo),
  ], [
    liste('kova', 'Yaş kovaları', [
      { key: 'kova', label: 'Kova' }, { key: 'miktar', label: 'Miktar' }, { key: 'tutar', label: 'Tutar' },
    ], rows),
    liste('depo', 'Depo miktarı', [{ key: 'ad', label: 'Depo' }, { key: 'miktar', label: 'Miktar' }], depo),
  ], 'Yaş, ilk giriş hareket tarihinden sayılır. Parti tarihi ayrı kural olarak tanımlı değildir.');
}

async function abcPano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'b.company_id', p);
  const rows = await q(pool, `SELECT st.item_code, st.item_name, st.abc_code,
            SUM(${TUTAR_SQL})::numeric AS tutar,
            SUM(b.quantity)::numeric AS miktar
       FROM stock_balances b
       JOIN items st ON st.id = b.item_id
      WHERE b.quantity <> 0 ${firma}
      GROUP BY st.item_code, st.item_name, st.abc_code
      ORDER BY tutar DESC, miktar DESC`, p);
  const tutarToplam = rows.reduce((a, r) => a + n(r.tutar), 0);
  const olcu = tutarToplam > 0 ? 'tutar' : 'miktar';
  const toplam = rows.reduce((a, r) => a + n(r[olcu]), 0) || 1;
  let kum = 0;
  const zengin = rows.map((r, i) => {
    kum += n(r[olcu]);
    return { ...r, sira: i + 1, pay_yuzde: Math.round((n(r[olcu]) / toplam) * 1000) / 10, kumulatif_yuzde: Math.round((kum / toplam) * 1000) / 10 };
  });
  const kart = {};
  for (const r of zengin) {
    const k = r.abc_code || '(kart yok)';
    kart[k] = (kart[k] || 0) + n(r[olcu]);
  }
  return paket('abc', 'ABC', [
    kpi('Kalem', zengin.length), kpi(olcu === 'tutar' ? 'Tutar' : 'Miktar', rows.length ? toplam : 0, olcu === 'tutar' ? 'TRY' : ''),
  ], [
    grafik('sira', olcu === 'tutar' ? 'Tutar sırası (ilk 10)' : 'Miktar sırası (ilk 10)', 'cubuk', topSeri(zengin, 'item_code', olcu, 10)),
    grafik('kart', 'Kart ABC tutarı', 'pasta', Object.entries(kart).map(([ad, deger]) => ({ ad, deger }))),
    grafik('kumul', 'Kümülatif pay', 'cizgi', zengin.slice(0, 12).map((r) => ({ ad: String(r.sira), deger: r.kumulatif_yuzde }))),
  ], [
    liste('sira', 'ABC sıra', [
      { key: 'sira', label: 'Sıra' }, { key: 'item_code', label: 'Stok' }, { key: 'abc_code', label: 'Kart ABC' },
      { key: 'tutar', label: 'Tutar' }, { key: 'pay_yuzde', label: 'Pay %' }, { key: 'kumulatif_yuzde', label: 'Kümülatif %' },
    ], zengin.slice(0, 15)),
    liste('kart', 'Kart sınıfı özeti', [
      { key: 'ad', label: 'Sınıf' }, { key: 'deger', label: 'Tutar' },
    ], Object.entries(kart).map(([ad, deger]) => ({ ad, deger }))),
  ], tutarToplam > 0
    ? 'ABC sınıf eşiği tanımlı değil; karttaki abc_code varsa gösterilir, yeni sınıf atanmaz.'
    : 'Stok maliyet kolonları bu veride sıfır; sıra miktara göredir. ABC sınıf eşiği tanımlı değil.');
}

async function maliyetIzlemePano(pool, c) {
  if (!c.firmaId) {
    return paket('stok-maliyet-izleme', 'Stok Maliyet İzleme', [], [], [], 'Firma seçilmeden maliyet izlenmez.');
  }
  const { baslangic, bitis } = period(c);
  const p = [c.firmaId, baslangic, bitis];
  const where = `COALESCE(h.company_id, i.company_id) = $1
        AND h.movement_date::date BETWEEN $2::date AND $3::date`;
  const aylik = await q(pool, `SELECT to_char(h.movement_date, 'YYYY-MM') AS ad,
            SUM(s.quantity * COALESCE(s.uom_cost, i.last_cost, 0))::numeric AS tutar,
            SUM(s.quantity)::numeric AS miktar
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN items i ON i.id = s.item_id
      WHERE ${where}
      GROUP BY 1 ORDER BY 1`, p);
  const yon = await q(pool, `SELECT CASE WHEN s.direction > 0 THEN 'Giriş' ELSE 'Çıkış' END AS ad,
            SUM(s.quantity * COALESCE(s.uom_cost, i.last_cost, 0))::numeric AS tutar,
            SUM(s.quantity)::numeric AS miktar
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN items i ON i.id = s.item_id
      WHERE ${where}
      GROUP BY 1`, p);
  const depo = await q(pool, `SELECT COALESCE(w.warehouse_code, '(depo yok)') AS ad,
            SUM(s.quantity * COALESCE(s.uom_cost, i.last_cost, 0))::numeric AS tutar,
            SUM(s.quantity)::numeric AS miktar
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN items i ON i.id = s.item_id
       LEFT JOIN warehouses w ON w.id = h.warehouse_id
      WHERE ${where}
      GROUP BY 1 ORDER BY miktar DESC`, p);
  const kalem = await q(pool, `SELECT i.item_code, i.item_name,
            SUM(s.quantity)::numeric AS miktar,
            SUM(s.quantity * COALESCE(s.uom_cost, i.last_cost, 0))::numeric AS tutar
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN items i ON i.id = s.item_id
      WHERE ${where}
      GROUP BY i.item_code, i.item_name
      ORDER BY miktar DESC LIMIT 12`, p);
  const tutarVar = aylik.some((r) => n(r.tutar) !== 0);
  const olcu = tutarVar ? 'tutar' : 'miktar';
  return paket('stok-maliyet-izleme', 'Stok Maliyet İzleme', [
    kpi('Giriş tutarı', yon.find((r) => r.ad === 'Giriş')?.tutar, 'TRY'),
    kpi('Çıkış tutarı', yon.find((r) => r.ad === 'Çıkış')?.tutar, 'TRY'),
    kpi('Hareket ayı', aylik.length),
    kpi('Giriş miktar', yon.find((r) => r.ad === 'Giriş')?.miktar),
  ], [
    grafik('ay', tutarVar ? 'Aylık hareket tutarı' : 'Aylık hareket miktarı', 'cizgi', aylik.map((r) => ({ ad: r.ad, deger: r[olcu] }))),
    grafik('yon', tutarVar ? 'Giriş / çıkış tutarı' : 'Giriş / çıkış miktarı', 'pasta', yon.map((r) => ({ ad: r.ad, deger: r[olcu] }))),
    grafik('depo', tutarVar ? 'Depo hareket tutarı' : 'Depo hareket miktarı', 'cubuk', depo.map((r) => ({ ad: r.ad, deger: r[olcu] }))),
  ], [
    liste('ay', 'Aylık maliyet', [{ key: 'ad', label: 'Ay' }, { key: 'miktar', label: 'Miktar' }, { key: 'tutar', label: 'Tutar' }], aylik),
    liste('kalem', 'Kalem maliyet', [
      { key: 'item_code', label: 'Stok' }, { key: 'item_name', label: 'Ad' },
      { key: 'miktar', label: 'Miktar' }, { key: 'tutar', label: 'Tutar' },
    ], kalem),
  ], tutarVar ? 'Birim maliyet satırdaki uom_cost, yoksa items.last_cost.' : 'Maliyet kolonları bu veride sıfır; grafikler miktarı gösterir. Birim maliyet satırdaki uom_cost, yoksa items.last_cost.');
}

async function maliyetlendirmePano(pool, c) {
  if (!c.firmaId) {
    return paket('stok-maliyetlendirme', 'Dönemsel Maliyet', [], [], [], 'Firma seçilmeden maliyet çalışması okunmaz.');
  }
  const runs = await q(pool, `SELECT id, period_start, period_end, costing_method, status,
            total_inventory_value, total_cogs
       FROM cost_calculation_runs WHERE company_id = $1 ORDER BY id DESC LIMIT 12`, [c.firmaId]);
  const son = runs[0];
  let kalem = [];
  if (son) {
    kalem = await q(pool, `SELECT i.item_code, i.item_name, l.closing_qty, l.closing_total_cost, l.out_cogs_cost
         FROM cost_calculation_lines l JOIN items i ON i.id = l.item_id
        WHERE l.run_id = $1 ORDER BY l.closing_total_cost DESC NULLS LAST LIMIT 12`, [son.id]);
  }
  return paket('stok-maliyetlendirme', 'Dönemsel Maliyet', [
    kpi('Çalışma', runs.length),
    kpi('Son stok değeri', son?.total_inventory_value, 'TRY'),
    kpi('Son SMM', son?.total_cogs, 'TRY'),
  ], [
    grafik('stok', 'Çalışma stok değeri', 'cizgi', [...runs].reverse().map((r) => ({ ad: String(r.id), deger: r.total_inventory_value }))),
    grafik('smm', 'Çalışma SMM', 'cubuk', [...runs].reverse().map((r) => ({ ad: String(r.id), deger: r.total_cogs }))),
    grafik('kalem', 'Son çalışmada kapanış tutarı', 'cubuk', kalem.map((r) => ({ ad: r.item_code, deger: r.closing_total_cost }))),
  ], [
    liste('calisma', 'Maliyet çalışmaları', [
      { key: 'id', label: '#' }, { key: 'period_start', label: 'Başlangıç' }, { key: 'period_end', label: 'Bitiş' },
      { key: 'costing_method', label: 'Yöntem' }, { key: 'status', label: 'Durum' },
      { key: 'total_inventory_value', label: 'Stok değeri' }, { key: 'total_cogs', label: 'SMM' },
    ], runs),
    liste('kalem', 'Son çalışma kalemleri', [
      { key: 'item_code', label: 'Stok' }, { key: 'item_name', label: 'Ad' },
      { key: 'closing_qty', label: 'Kapanış miktar' }, { key: 'closing_total_cost', label: 'Kapanış tutar' },
      { key: 'out_cogs_cost', label: 'SMM' },
    ], kalem),
  ]);
}

async function maliyetSapmaPano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'v.company_id', p);
  const rows = await q(pool, `SELECT o.order_no, st.item_code, v.standard_cost, v.actual_material_cost,
            v.actual_operation_cost, v.variance_amount
       FROM production_cost_variances v
       JOIN production_orders o ON o.id = v.production_order_id
       LEFT JOIN items st ON st.id = o.item_id
      WHERE 1=1 ${firma}
      ORDER BY ABS(COALESCE(v.variance_amount,0)) DESC`, p);
  return paket('uretim-maliyet-sapma', 'Üretim Maliyet Sapması', [
    kpi('Emir', rows.length),
    kpi('Toplam sapma', rows.reduce((a, r) => a + n(r.variance_amount), 0), 'TRY'),
  ], [
    grafik('sapma', 'Emir sapması', 'cubuk', topSeri(rows, 'order_no', 'variance_amount', 10)),
    grafik('malzeme', 'Fiili malzeme', 'cubuk', topSeri(rows, 'order_no', 'actual_material_cost', 8)),
    grafik('operasyon', 'Fiili operasyon', 'cubuk', topSeri(rows, 'order_no', 'actual_operation_cost', 8)),
  ], [
    liste('emir', 'Sapma listesi', [
      { key: 'order_no', label: 'Emir' }, { key: 'item_code', label: 'Stok' },
      { key: 'standard_cost', label: 'Standart' }, { key: 'actual_material_cost', label: 'Malzeme' },
      { key: 'actual_operation_cost', label: 'Operasyon' }, { key: 'variance_amount', label: 'Sapma' },
    ], rows.slice(0, 15)),
    liste('stok', 'Stok bazında sapma', [
      { key: 'item_code', label: 'Stok' }, { key: 'variance_amount', label: 'Sapma' },
    ], Object.values(rows.reduce((acc, r) => {
      const k = r.item_code || '—';
      acc[k] = acc[k] || { item_code: k, variance_amount: 0 };
      acc[k].variance_amount += n(r.variance_amount);
      return acc;
    }, {}))),
  ]);
}

async function satisKarlilikPano(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'f.company_id', p);
  const satir = `FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND f.invoice_type = 'Satis'
        AND f.invoice_date BETWEEN $1::date AND $2::date ${firma}`;
  const cari = await q(pool, `SELECT COALESCE(c.partner_code,'(cari yok)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS satis,
            SUM(COALESCE(l.unit_cost,0) * COALESCE(l.quantity,0))::numeric AS maliyet
       ${satir} GROUP BY 1 ORDER BY satis DESC`, p);
  const stok = await q(pool, `SELECT COALESCE(st.item_code,'(stok yok)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS satis
       ${satir} GROUP BY 1 ORDER BY satis DESC LIMIT 10`, p);
  const ay = await q(pool, `SELECT to_char(f.invoice_date, 'YYYY-MM') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS satis
       ${satir} GROUP BY 1 ORDER BY 1`, p);
  const satis = cari.reduce((a, r) => a + n(r.satis), 0);
  const maliyet = cari.reduce((a, r) => a + n(r.maliyet), 0);
  return paket('satis-karlilik', 'Satış Kârlılığı', [
    kpi('Satış', satis, 'TRY'), kpi('Maliyet', maliyet, 'TRY'), kpi('Marj', satis - maliyet, 'TRY'),
  ], [
    grafik('cari', 'Cari satış', 'cubuk', cari.slice(0, 8).map((r) => ({ ad: r.ad, deger: r.satis }))),
    grafik('stok', 'Stok satış', 'cubuk', stok),
    grafik('ay', 'Aylık satış', 'cizgi', ay),
  ], [
    liste('cari', 'Cari kârlılık', [
      { key: 'ad', label: 'Cari' }, { key: 'satis', label: 'Satış' }, { key: 'maliyet', label: 'Maliyet' },
    ], cari.slice(0, 15)),
    liste('stok', 'Stok satış', [{ key: 'ad', label: 'Stok' }, { key: 'satis', label: 'Satış' }], stok),
  ], 'Satırda unit_cost yoksa maliyet 0 kalır; fatura satırına bağlı marj kuralı tanımlı değil.');
}

async function maliyetMerkeziPano(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND (b.company_id = $${p.length} OR b.company_id IS NULL)`;
  }
  const rows = await q(pool, `SELECT COALESCE(NULLIF(k.cost_center,''), '(merkez yok)') AS ad,
            SUM(k.debit)::numeric AS debit, SUM(k.credit)::numeric AS credit,
            SUM(k.debit - k.credit)::numeric AS bakiye
       FROM journal_entry_lines k
       JOIN journal_entries b ON b.id = k.document_id
      WHERE b.status = 'Onayli'
        AND b.document_date BETWEEN $1::date AND $2::date ${firma}
      GROUP BY 1 ORDER BY ABS(SUM(k.debit - k.credit)) DESC`, p);
  return paket('maliyet-merkezi', 'Maliyet Merkezi', [
    kpi('Merkez', rows.length),
    kpi('Borç', rows.reduce((a, r) => a + n(r.debit), 0), 'TRY'),
    kpi('Alacak', rows.reduce((a, r) => a + n(r.credit), 0), 'TRY'),
  ], [
    grafik('bakiye', 'Merkez bakiyesi', 'cubuk', topSeri(rows, 'ad', 'bakiye', 10)),
    grafik('borc', 'Merkez borç', 'cubuk', topSeri(rows, 'ad', 'debit', 8)),
    grafik('alacak', 'Merkez alacak', 'pasta', topSeri(rows, 'ad', 'credit', 8)),
  ], [
    liste('merkez', 'Merkez dökümü', [
      { key: 'ad', label: 'Merkez' }, { key: 'debit', label: 'Borç' }, { key: 'credit', label: 'Alacak' }, { key: 'bakiye', label: 'Bakiye' },
    ], rows.slice(0, 20)),
    liste('uc', 'En yüksek bakiyeler', [
      { key: 'ad', label: 'Merkez' }, { key: 'bakiye', label: 'Bakiye' },
    ], rows.slice(0, 8)),
  ], 'Maliyet merkezi kartı yok; fiş satırındaki serbest metin kullanılır.');
}

function butceFiltre(c, p) {
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND b.company_id = $${p.length}`;
  }
  let yil = '';
  if (c.q.fiscal_year) {
    p.push(Number(c.q.fiscal_year));
    yil = ` AND b.fiscal_year = $${p.length}`;
  }
  return { firma, yil };
}

const BUTCE_ACTUAL = `LEFT JOIN LATERAL (
         SELECT SUM(jl.debit - jl.credit)::numeric AS actual_net
           FROM journal_entry_lines jl
           JOIN journal_entries j ON j.id = jl.document_id
           JOIN gl_accounts a ON a.id = jl.account_id
          WHERE j.status IN ('Onayli','Kesin')
            AND a.account_code = l.account_code
            AND EXTRACT(YEAR FROM j.document_date) = b.fiscal_year
            AND (b.company_id IS NULL OR j.company_id = b.company_id OR j.company_id IS NULL)
       ) act ON TRUE`;

async function butceGerceklesenPano(pool, c) {
  const p = [];
  const { firma, yil } = butceFiltre(c, p);
  const hesap = await q(pool, `SELECT l.account_code AS ad, h.account_name,
            SUM(l.budget_amount)::numeric AS budget_amount,
            COALESCE(MAX(act.actual_net),0)::numeric AS actual_net,
            COALESCE(MAX(act.actual_net),0)::numeric - SUM(l.budget_amount)::numeric AS variance
       FROM gl_budgets b
       JOIN gl_budget_lines l ON l.budget_id = b.id
       LEFT JOIN gl_accounts h ON h.account_code = l.account_code
       ${BUTCE_ACTUAL}
      WHERE 1=1 ${firma} ${yil}
      GROUP BY l.account_code, h.account_name
      ORDER BY ABS(COALESCE(MAX(act.actual_net),0) - SUM(l.budget_amount)) DESC`, p);
  const butce = hesap.reduce((a, r) => a + n(r.budget_amount), 0);
  const fiili = hesap.reduce((a, r) => a + n(r.actual_net), 0);
  return paket('butce-gerceklesen', 'Bütçe / Gerçekleşen', [
    kpi('Hesap', hesap.length), kpi('Bütçe', butce, 'TRY'), kpi('Gerçekleşen', fiili, 'TRY'), kpi('Sapma', fiili - butce, 'TRY'),
  ], [
    grafik('butce', 'Hesap bütçesi', 'cubuk', topSeri(hesap, 'ad', 'budget_amount', 10)),
    grafik('fiili', 'Hesap gerçekleşen', 'cubuk', topSeri(hesap, 'ad', 'actual_net', 10)),
    grafik('sapma', 'Sapma', 'cubuk', topSeri(hesap, 'ad', 'variance', 10)),
  ], [
    liste('hesap', 'Hesap karşılaştırması', [
      { key: 'ad', label: 'Hesap' }, { key: 'account_name', label: 'Ad' },
      { key: 'budget_amount', label: 'Bütçe' }, { key: 'actual_net', label: 'Gerçekleşen' }, { key: 'variance', label: 'Sapma' },
    ], hesap.slice(0, 20)),
    liste('sapma', 'En büyük sapmalar', [
      { key: 'ad', label: 'Hesap' }, { key: 'variance', label: 'Sapma' },
    ], hesap.slice(0, 8)),
  ], hesap.length ? null : 'Bu firmada bütçe kartı yok.');
}

async function butceBolumleriPano(pool, c) {
  const p = [];
  const { firma, yil } = butceFiltre(c, p);
  const bolum = await q(pool, `SELECT COALESCE(NULLIF(h.account_class,''), LEFT(COALESCE(l.account_code,''),1), '?') AS bolum,
            SUM(l.budget_amount)::numeric AS budget_amount,
            SUM(COALESCE(act.actual_net,0))::numeric AS actual_net
       FROM gl_budgets b
       JOIN gl_budget_lines l ON l.budget_id = b.id
       LEFT JOIN gl_accounts h ON h.account_code = l.account_code
       ${BUTCE_ACTUAL}
      WHERE 1=1 ${firma} ${yil}
      GROUP BY 1 ORDER BY 1`, p);
  const zengin = bolum.map((r) => ({
    ...r,
    bolum_adi: BOLUM_AD[String(r.bolum)] || `Bölüm ${r.bolum}`,
    variance: n(r.actual_net) - n(r.budget_amount),
  }));
  const donem = await q(pool, `SELECT COALESCE(l.period_no, 0) AS period_no,
            SUM(l.budget_amount)::numeric AS budget_amount
       FROM gl_budgets b
       JOIN gl_budget_lines l ON l.budget_id = b.id
      WHERE 1=1 ${firma} ${yil}
      GROUP BY 1 ORDER BY 1`, p);
  return paket('butce-bolumleri', 'Bütçe Bölümleri', [
    kpi('Bölüm', zengin.length),
    kpi('Bütçe', zengin.reduce((a, r) => a + n(r.budget_amount), 0), 'TRY'),
    kpi('Gerçekleşen', zengin.reduce((a, r) => a + n(r.actual_net), 0), 'TRY'),
  ], [
    grafik('bolum-butce', 'Bölüm bütçesi', 'cubuk', zengin.map((r) => ({ ad: r.bolum_adi, deger: r.budget_amount }))),
    grafik('bolum-fiili', 'Bölüm gerçekleşen', 'pasta', zengin.map((r) => ({ ad: r.bolum_adi, deger: r.actual_net }))),
    grafik('donem', 'Dönem bütçesi', 'cizgi', donem.map((r) => ({ ad: r.period_no ? String(r.period_no) : 'Yıllık', deger: r.budget_amount }))),
  ], [
    liste('bolum', 'Bölüm karşılaştırması', [
      { key: 'bolum', label: 'Sınıf' }, { key: 'bolum_adi', label: 'Bölüm' },
      { key: 'budget_amount', label: 'Bütçe' }, { key: 'actual_net', label: 'Gerçekleşen' }, { key: 'variance', label: 'Sapma' },
    ], zengin),
    liste('donem', 'Dönem bütçesi', [
      { key: 'period_no', label: 'Dönem' }, { key: 'budget_amount', label: 'Bütçe' },
    ], donem),
  ], zengin.length ? 'Bölüm, hesap sınıfı veya hesap kodunun ilk hanesidir.' : 'Bu firmada bütçe kartı yok.');
}

async function crmHuniPano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const asama = await q(pool, `SELECT COALESCE(s.stage_name, s.stage_code, '(aşama yok)') AS ad,
            COUNT(*)::int AS firsat_adedi,
            SUM(COALESCE(o.expected_revenue,0))::numeric AS beklenen_gelir
       FROM crm_opportunities o
       LEFT JOIN crm_opportunity_stages s ON s.id = o.stage_id
      WHERE COALESCE(o.status,'') NOT IN ('Kapali','Iptal') ${firma}
      GROUP BY 1, s.line_no
      ORDER BY s.line_no NULLS LAST, 1`, p);
  const durum = await q(pool, `SELECT COALESCE(o.status,'(durum yok)') AS ad, COUNT(*)::int AS adet,
            SUM(COALESCE(o.expected_revenue,0))::numeric AS gelir
       FROM crm_opportunities o WHERE 1=1 ${firma}
       GROUP BY 1 ORDER BY adet DESC`, p);
  const sahipSrc = await q(pool, `SELECT COALESCE(u.user_code, o.followed_by_id::text, '(sahip yok)') AS ad,
            COUNT(*)::int AS adet
       FROM crm_opportunities o
       LEFT JOIN users u ON u.id = o.followed_by_id
      WHERE COALESCE(o.status,'') NOT IN ('Kapali','Iptal') ${firma}
      GROUP BY 1 ORDER BY adet DESC LIMIT 8`, p);
  return paket('crm-huni', 'CRM Satış Hunisi', [
    kpi('Açık fırsat', asama.reduce((a, r) => a + n(r.firsat_adedi), 0)),
    kpi('Beklenen gelir', asama.reduce((a, r) => a + n(r.beklenen_gelir), 0), 'TRY'),
  ], [
    grafik('asama-adet', 'Aşama adedi', 'cubuk', asama.map((r) => ({ ad: r.ad, deger: r.firsat_adedi }))),
    grafik('asama-gelir', 'Aşama beklenen gelir', 'cubuk', asama.map((r) => ({ ad: r.ad, deger: r.beklenen_gelir }))),
    grafik('durum', 'Durum dağılımı', 'pasta', durum.map((r) => ({ ad: r.ad, deger: r.adet }))),
  ], [
    liste('asama', 'Huni', [
      { key: 'ad', label: 'Aşama' }, { key: 'firsat_adedi', label: 'Fırsat' }, { key: 'beklenen_gelir', label: 'Beklenen gelir' },
    ], asama),
    liste('sahip', 'Sahip özeti', [{ key: 'ad', label: 'Sahip' }, { key: 'adet', label: 'Adet' }], sahipSrc),
  ]);
}

async function crmKazanilanPano(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'o.company_id', p);
  const durum = await q(pool, `SELECT COALESCE(o.status,'(durum yok)') AS ad,
            COUNT(*)::int AS adet, SUM(COALESCE(o.expected_revenue,0))::numeric AS tutar
       FROM crm_opportunities o
      WHERE o.close_date BETWEEN $1::date AND $2::date ${firma}
      GROUP BY 1 ORDER BY tutar DESC`, p);
  const neden = await q(pool, `SELECT COALESCE(NULLIF(o.close_reason,''),'(neden yok)') AS ad,
            COUNT(*)::int AS adet
       FROM crm_opportunities o
      WHERE o.close_date BETWEEN $1::date AND $2::date ${firma}
      GROUP BY 1 ORDER BY adet DESC`, p);
  const ay = await q(pool, `SELECT to_char(o.close_date, 'YYYY-MM') AS ad,
            COUNT(*)::int AS adet
       FROM crm_opportunities o
      WHERE o.close_date BETWEEN $1::date AND $2::date ${firma}
      GROUP BY 1 ORDER BY 1`, p);
  const satir = await q(pool, `SELECT o.opportunity_code, o.opportunity_name, o.status, o.close_date,
            o.close_reason, o.expected_revenue
       FROM crm_opportunities o
      WHERE o.close_date BETWEEN $1::date AND $2::date ${firma}
      ORDER BY o.close_date DESC LIMIT 15`, p);
  return paket('crm-kazanilan', 'Kazanılan ve Kaybedilen', [
    kpi('Kapanan', durum.reduce((a, r) => a + n(r.adet), 0)),
    kpi('Tutar', durum.reduce((a, r) => a + n(r.tutar), 0), 'TRY'),
  ], [
    grafik('durum', 'Kapanış durumu', 'pasta', durum.map((r) => ({ ad: r.ad, deger: r.adet }))),
    grafik('neden', 'Kapanış nedeni', 'cubuk', neden),
    grafik('ay', 'Aylık kapanış', 'cizgi', ay),
  ], [
    liste('durum', 'Durum özeti', [
      { key: 'ad', label: 'Durum' }, { key: 'adet', label: 'Adet' }, { key: 'tutar', label: 'Tutar' },
    ], durum),
    liste('firsat', 'Kapanan fırsatlar', [
      { key: 'opportunity_code', label: 'Fırsat' }, { key: 'opportunity_name', label: 'Ad' },
      { key: 'status', label: 'Durum' }, { key: 'close_date', label: 'Kapanış' },
      { key: 'close_reason', label: 'Neden' }, { key: 'expected_revenue', label: 'Tutar' },
    ], satir),
  ]);
}

async function crmFaaliyetPano(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firmaT = firmaAnd(c, 't.company_id', p);
  const firmaA = c.firmaId ? ` AND a.company_id = $2` : '';
  let rows = [];
  try {
    rows = await q(pool, `SELECT 'Görev' AS tip, COALESCE(t.status,'(yok)') AS status,
              CASE WHEN t.due_date < $1::date THEN 'Gecikmiş' ELSE 'Vadeli' END AS vade,
              COUNT(*)::int AS adet
         FROM crm_tasks t
        WHERE t.due_date IS NOT NULL
          AND COALESCE(t.status,'') NOT IN ('Tamamlandi','Iptal','Kapali') ${firmaT}
        GROUP BY 1, 2, 3
       UNION ALL
       SELECT 'Faaliyet', COALESCE(a.status,'(yok)'),
              CASE WHEN a.end_date::date < $1::date THEN 'Gecikmiş' ELSE 'Vadeli' END,
              COUNT(*)::int
         FROM crm_activities a
        WHERE a.end_date IS NOT NULL
          AND COALESCE(a.status,'') NOT IN ('Tamamlandi','Iptal','Kapali') ${firmaA}
        GROUP BY 1, 2, 3`, p);
  } catch (_) {
    rows = [];
  }
  const tip = {};
  const vade = {};
  for (const r of rows) {
    tip[r.tip] = (tip[r.tip] || 0) + n(r.adet);
    vade[r.vade] = (vade[r.vade] || 0) + n(r.adet);
  }
  return paket('crm-faaliyet-gecikme', 'CRM Faaliyet Gecikmesi', [
    kpi('Açık kayıt', rows.reduce((a, r) => a + n(r.adet), 0)),
    kpi('Gecikmiş', vade['Gecikmiş'] || 0),
  ], [
    grafik('tip', 'Tip adedi', 'pasta', Object.entries(tip).map(([ad, deger]) => ({ ad, deger }))),
    grafik('vade', 'Vade durumu', 'cubuk', Object.entries(vade).map(([ad, deger]) => ({ ad, deger }))),
    grafik('durum', 'Durum adedi', 'cubuk', rows.map((r) => ({ ad: `${r.tip} / ${r.status}`, deger: r.adet }))),
  ], [
    liste('ozet', 'Tip / durum / vade', [
      { key: 'tip', label: 'Tip' }, { key: 'status', label: 'Durum' }, { key: 'vade', label: 'Vade' }, { key: 'adet', label: 'Adet' },
    ], rows),
    liste('vade', 'Vade özeti', [
      { key: 'ad', label: 'Vade' }, { key: 'deger', label: 'Adet' },
    ], Object.entries(vade).map(([ad, deger]) => ({ ad, deger }))),
  ]);
}

function satisKalemWhere(c, p, aliasF = 'f') {
  const { baslangic, bitis } = period(c);
  p.push(baslangic, bitis);
  let sql = `COALESCE(${aliasF}.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND ${aliasF}.invoice_type = 'Satis'
        AND ${aliasF}.invoice_date BETWEEN $1::date AND $2::date`;
  sql += firmaAnd(c, `${aliasF}.company_id`, p);
  if (c.q.partner_code) {
    p.push(c.q.partner_code);
    sql += ` AND c.partner_code = $${p.length}`;
  }
  if (c.q.item_code) {
    p.push(c.q.item_code);
    sql += ` AND st.item_code = $${p.length}`;
  }
  if (c.q.sales_rep) {
    p.push(`%${c.q.sales_rep}%`);
    sql += ` AND ${aliasF}.sales_rep ILIKE $${p.length}`;
  }
  if (c.q.region) {
    p.push(`%${c.q.region}%`);
    sql += ` AND ${aliasF}.region ILIKE $${p.length}`;
  }
  return sql;
}

async function satisKalemPano(pool, c, kod, baslik) {
  const p = [];
  const where = satisKalemWhere(c, p);
  const from = `FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE ${where}`;
  const ozet = (await q(pool, `SELECT COUNT(*)::int AS satir,
            COALESCE(SUM(l.quantity),0)::numeric AS miktar,
            COALESCE(SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0)),0)::numeric AS tutar ${from}`, p))[0] || {};
  const ay = await q(pool, `SELECT to_char(f.invoice_date,'YYYY-MM') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from}
       GROUP BY 1 ORDER BY 1`, p);
  const cari = await q(pool, `SELECT COALESCE(c.partner_code,'(cari yok)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from}
       GROUP BY 1 ORDER BY tutar DESC LIMIT 10`, p);
  const stok = await q(pool, `SELECT COALESCE(st.item_code,'(stok yok)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from}
       GROUP BY 1 ORDER BY tutar DESC LIMIT 10`, p);
  const temsilci = await q(pool, `SELECT COALESCE(NULLIF(f.sales_rep,''),'(temsilci yok)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from}
       GROUP BY 1 ORDER BY tutar DESC LIMIT 8`, p);
  const bolge = await q(pool, `SELECT COALESCE(NULLIF(f.region,''),'(bölge yok)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from}
       GROUP BY 1 ORDER BY tutar DESC`, p);
  return paket(kod, baslik, [
    kpi('Satır', ozet.satir), kpi('Miktar', ozet.miktar), kpi('Tutar', ozet.tutar, 'TRY'),
  ], [
    grafik('ay', 'Aylık satış kalemi', 'cizgi', ay),
    grafik('cari', 'Cari tutar', 'cubuk', cari),
    grafik('stok', 'Stok tutar', 'cubuk', stok),
    grafik('temsilci', 'Temsilci tutar', 'pasta', temsilci),
  ], [
    liste('cari', 'Cari özeti', [{ key: 'ad', label: 'Cari' }, { key: 'tutar', label: 'Tutar' }], cari),
    liste('bolge', 'Bölge özeti', [{ key: 'ad', label: 'Bölge' }, { key: 'tutar', label: 'Tutar' }], bolge),
    liste('stok', 'Stok özeti', [{ key: 'ad', label: 'Stok' }, { key: 'tutar', label: 'Tutar' }], stok),
  ]);
}

async function yaslandirmaPano(pool, c) {
  const tarih = asOf(c);
  const yon = String(c.q.yon || 'alacak').toLowerCase();
  const alisMi = yon === 'borc' || yon === 'ap' || yon === 'tedarikci';
  const typeFilter = alisMi
    ? `(f.invoice_type ILIKE '%alis%' OR f.invoice_type ILIKE '%alış%')`
    : `(f.invoice_type ILIKE '%satis%' OR f.invoice_type ILIKE '%satış%')`;
  const p = [tarih];
  const firma = firmaAnd(c, 'f.company_id', p);
  const kovalar = (await q(pool, `WITH open_inv AS (
        SELECT (CASE WHEN f.invoice_type ILIKE '%iade%' THEN -1 ELSE 1 END
            * COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, f.net_amount, 0)
            * COALESCE(NULLIF(f.exchange_rate, 0), 1))::numeric AS amount,
          GREATEST($1::date - COALESCE(f.due_date, f.invoice_date + INTERVAL '30 days')::date, 0)::int AS days_overdue
        FROM invoices f
        WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
          AND ${typeFilter}
          AND COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, 0) > 0.004
          AND f.invoice_date <= $1::date ${firma}
      )
      SELECT
        COALESCE(SUM(CASE WHEN days_overdue = 0 THEN amount ELSE 0 END),0)::numeric AS vadesi_gelmemis,
        COALESCE(SUM(CASE WHEN days_overdue BETWEEN 1 AND 30 THEN amount ELSE 0 END),0)::numeric AS d_1_30,
        COALESCE(SUM(CASE WHEN days_overdue BETWEEN 31 AND 60 THEN amount ELSE 0 END),0)::numeric AS d_31_60,
        COALESCE(SUM(CASE WHEN days_overdue BETWEEN 61 AND 90 THEN amount ELSE 0 END),0)::numeric AS d_61_90,
        COALESCE(SUM(CASE WHEN days_overdue > 90 THEN amount ELSE 0 END),0)::numeric AS d_90_plus,
        COALESCE(SUM(amount),0)::numeric AS toplam
      FROM open_inv`, p))[0] || {};
  const cari = await q(pool, `SELECT c.partner_code AS ad,
            SUM((CASE WHEN f.invoice_type ILIKE '%iade%' THEN -1 ELSE 1 END
              * COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, 0)))::numeric AS tutar
       FROM invoices f JOIN partners c ON c.id = f.partner_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND ${typeFilter}
        AND COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, 0) > 0.004
        AND f.invoice_date <= $1::date ${firma}
      GROUP BY 1 ORDER BY tutar DESC LIMIT 10`, p);
  const seri = [
    { ad: 'Vadesi gelmemiş', deger: kovalar.vadesi_gelmemis },
    { ad: '1–30', deger: kovalar.d_1_30 },
    { ad: '31–60', deger: kovalar.d_31_60 },
    { ad: '61–90', deger: kovalar.d_61_90 },
    { ad: '90+', deger: kovalar.d_90_plus },
  ];
  return paket('finans-yaslandirma', 'Cari Yaşlandırma', [
    kpi('Açık tutar', kovalar.toplam, 'TRY'), kpi('90+', kovalar.d_90_plus, 'TRY'),
  ], [
    grafik('kova', 'Vade kovaları', 'cubuk', seri),
    grafik('kova-pasta', 'Kova payı', 'pasta', seri),
    grafik('cari', 'Cari açık tutar', 'cubuk', cari),
  ], [
    liste('kova', 'Kova özeti', [{ key: 'ad', label: 'Kova' }, { key: 'deger', label: 'Tutar' }], seri),
    liste('cari', 'Cari özeti', [{ key: 'ad', label: 'Cari' }, { key: 'tutar', label: 'Tutar' }], cari),
  ], 'Vade boşsa fatura tarihi + 30 gün kullanılır; bu kural onaylı iş kuralı olarak işaretlenmedi.');
}

async function mizanPano(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND (b.company_id = $${p.length} OR b.company_id IS NULL)`;
  }
  const sinif = await q(pool, `SELECT LEFT(h.account_code,1) AS ad,
            SUM(k.debit)::numeric AS debit, SUM(k.credit)::numeric AS credit,
            SUM(k.debit - k.credit)::numeric AS bakiye
       FROM journal_entry_lines k
       JOIN journal_entries b ON b.id = k.document_id
       JOIN gl_accounts h ON h.id = k.account_id
      WHERE b.status = 'Onayli'
        AND b.document_date BETWEEN $1::date AND $2::date ${firma}
      GROUP BY 1 ORDER BY 1`, p);
  const hesap = await q(pool, `SELECT h.account_code AS ad, SUM(k.debit - k.credit)::numeric AS bakiye
       FROM journal_entry_lines k
       JOIN journal_entries b ON b.id = k.document_id
       JOIN gl_accounts h ON h.id = k.account_id
      WHERE b.status = 'Onayli'
        AND b.document_date BETWEEN $1::date AND $2::date ${firma}
      GROUP BY 1 ORDER BY ABS(SUM(k.debit - k.credit)) DESC LIMIT 10`, p);
  return paket('mizan', 'Mizan', [
    kpi('Sınıf', sinif.length),
    kpi('Borç', sinif.reduce((a, r) => a + n(r.debit), 0), 'TRY'),
    kpi('Alacak', sinif.reduce((a, r) => a + n(r.credit), 0), 'TRY'),
  ], [
    grafik('sinif', 'Sınıf bakiyesi', 'cubuk', sinif.map((r) => ({ ad: BOLUM_AD[r.ad] || r.ad, deger: r.bakiye }))),
    grafik('borc', 'Sınıf borç', 'cubuk', sinif.map((r) => ({ ad: r.ad, deger: r.debit }))),
    grafik('hesap', 'Yüksek bakiyeli hesap', 'cubuk', hesap),
  ], [
    liste('sinif', 'Sınıf özeti', [
      { key: 'ad', label: 'Sınıf' }, { key: 'debit', label: 'Borç' }, { key: 'credit', label: 'Alacak' }, { key: 'bakiye', label: 'Bakiye' },
    ], sinif),
    liste('hesap', 'Hesap bakiyesi', [{ key: 'ad', label: 'Hesap' }, { key: 'bakiye', label: 'Bakiye' }], hesap),
  ]);
}

async function kasaBankaPano(pool, c) {
  const finans = require('./finans');
  const rows = await finans.kasaBanka(pool, c);
  const tip = {};
  for (const r of rows) tip[r.hesap_tipi] = (tip[r.hesap_tipi] || 0) + n(r.bakiye);
  return paket('kasa-banka', 'Kasa ve Banka', [
    kpi('Hesap', rows.length),
    kpi('Toplam bakiye', rows.reduce((a, r) => a + n(r.bakiye), 0), 'TRY'),
  ], [
    grafik('tip', 'Tip bakiyesi', 'pasta', Object.entries(tip).map(([ad, deger]) => ({ ad, deger }))),
    grafik('hesap', 'Hesap bakiyesi', 'cubuk', topSeri(rows, 'hesap_kodu', 'bakiye', 10)),
    grafik('pb', 'Para birimi', 'cubuk', Object.entries(rows.reduce((a, r) => {
      const k = r.currency_code || 'TRY';
      a[k] = (a[k] || 0) + n(r.bakiye);
      return a;
    }, {})).map(([ad, deger]) => ({ ad, deger }))),
  ], [
    liste('hesap', 'Hesap pozisyonu', [
      { key: 'hesap_tipi', label: 'Tip' }, { key: 'hesap_kodu', label: 'Hesap' },
      { key: 'currency_code', label: 'PB' }, { key: 'bakiye', label: 'Bakiye' },
    ], rows),
    liste('tip', 'Tip özeti', [
      { key: 'ad', label: 'Tip' }, { key: 'deger', label: 'Bakiye' },
    ], Object.entries(tip).map(([ad, deger]) => ({ ad, deger }))),
  ]);
}

async function kdvPano(pool, c) {
  const finans = require('./finans');
  const rows = await finans.kdvDokum(pool, c);
  const yon = {};
  const oran = {};
  for (const r of rows) {
    yon[r.kdv_yon] = (yon[r.kdv_yon] || 0) + n(r.kdv_tutari);
    const k = String(r.vat_rate ?? '—');
    oran[k] = (oran[k] || 0) + n(r.kdv_tutari);
  }
  return paket('kdv', 'KDV Dökümü', [
    kpi('Satır', rows.length),
    kpi('KDV', rows.reduce((a, r) => a + n(r.kdv_tutari), 0), 'TRY'),
  ], [
    grafik('yon', 'KDV yönü', 'pasta', Object.entries(yon).map(([ad, deger]) => ({ ad, deger }))),
    grafik('oran', 'Oran bazında KDV', 'cubuk', Object.entries(oran).map(([ad, deger]) => ({ ad, deger }))),
    grafik('matrah', 'Matrah', 'cubuk', topSeri(rows, 'vat_code', 'matrah', 8)),
  ], [
    liste('dokum', 'KDV dökümü', [
      { key: 'kdv_yon', label: 'Yön' }, { key: 'vat_code', label: 'Kod' }, { key: 'vat_rate', label: 'Oran' },
      { key: 'matrah', label: 'Matrah' }, { key: 'kdv_tutari', label: 'KDV' },
    ], rows),
    liste('yon', 'Yön özeti', [
      { key: 'ad', label: 'Yön' }, { key: 'deger', label: 'KDV' },
    ], Object.entries(yon).map(([ad, deger]) => ({ ad, deger }))),
  ], 'Beyanname satır eşlemesi tanımlı değil; döküm fatura satırı KDV tutarından gelir.');
}

async function cariBakiyePano(pool, c) {
  const finans = require('./finans');
  const rows = await finans.cariBakiye(pool, c);
  const borclu = rows.filter((r) => n(r.bakiye) > 0);
  const alacakli = rows.filter((r) => n(r.bakiye) < 0);
  return paket('cari-bakiye', 'Cari Bakiye', [
    kpi('Cari', rows.length),
    kpi('Borçlu bakiye', borclu.reduce((a, r) => a + n(r.bakiye), 0), 'TRY'),
    kpi('Alacaklı bakiye', alacakli.reduce((a, r) => a + n(r.bakiye), 0), 'TRY'),
  ], [
    grafik('borc', 'Borçlu cariler', 'cubuk', topSeri(borclu, 'partner_code', 'bakiye', 8)),
    grafik('alacak', 'Alacaklı cariler', 'cubuk', topSeri(alacakli.map((r) => ({ ...r, bakiye: Math.abs(n(r.bakiye)) })), 'partner_code', 'bakiye', 8)),
    grafik('tip', 'Cari tipi', 'pasta', Object.entries(rows.reduce((a, r) => {
      const k = r.partner_type || '(tip yok)';
      a[k] = (a[k] || 0) + 1;
      return a;
    }, {})).map(([ad, deger]) => ({ ad, deger }))),
  ], [
    liste('borc', 'Borçlu özet', [
      { key: 'partner_code', label: 'Cari' }, { key: 'partner_name', label: 'Unvan' }, { key: 'bakiye', label: 'Bakiye' },
    ], borclu.slice(0, 12)),
    liste('alacak', 'Alacaklı özet', [
      { key: 'partner_code', label: 'Cari' }, { key: 'partner_name', label: 'Unvan' }, { key: 'bakiye', label: 'Bakiye' },
    ], alacakli.slice(0, 12)),
  ]);
}

async function yonetimPano(pool, c) {
  const diger = require('./diger');
  const finans = require('./finans');
  const kpiRows = await diger.yonetimPano(pool, c);
  const satis = await satisKalemPano(pool, c, 'yonetim-pano', 'Yönetim Panosu');
  const kasa = await finans.kasaBanka(pool, c);
  return paket('yonetim-pano', 'Yönetim Panosu', kpiRows.map((r) => kpi(r.metrik, r.value, /sipariş/i.test(r.metrik) ? '' : 'TRY')), [
    grafik('kpi', 'Yönetim göstergeleri', 'cubuk', kpiRows.map((r) => ({ ad: r.metrik, deger: r.value }))),
    grafik('satis-ay', 'Aylık satış kalemi', 'cizgi', (satis.grafikler.find((g) => g.id === 'ay') || {}).seri || []),
    grafik('kasa', 'Kasa / banka bakiyesi', 'cubuk', topSeri(kasa, 'hesap_kodu', 'bakiye', 8)),
  ], [
    liste('kpi', 'Göstergeler', [
      { key: 'metrik', label: 'Metrik' }, { key: 'value', label: 'Değer' },
    ], kpiRows),
    liste('kasa', 'Nakit pozisyon', [
      { key: 'hesap_tipi', label: 'Tip' }, { key: 'hesap_kodu', label: 'Hesap' }, { key: 'bakiye', label: 'Bakiye' },
    ], kasa),
  ]);
}

async function isemriPano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const durum = await q(pool, `SELECT COALESCE(o.status,'(yok)') AS ad, COUNT(*)::int AS adet,
            SUM(COALESCE(o.planned_quantity,0))::numeric AS plan,
            SUM(COALESCE(o.produced_quantity,0))::numeric AS uretilen
       FROM production_orders o
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE AND o.status NOT IN ('Iptal','İptal') ${firma}
      GROUP BY 1 ORDER BY adet DESC`, p);
  const isyeri = await q(pool, `SELECT COALESCE(iy.plant_code,'(iş yeri yok)') AS ad, COUNT(*)::int AS adet
       FROM production_orders o LEFT JOIN plants iy ON iy.id = o.plant_id
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE AND o.status NOT IN ('Iptal','İptal') ${firma}
      GROUP BY 1 ORDER BY adet DESC`, p);
  const ilerleme = await q(pool, `SELECT o.order_no AS ad,
            CASE WHEN COALESCE(o.planned_quantity,0)=0 THEN 0
                 ELSE ROUND((COALESCE(o.produced_quantity,0)/o.planned_quantity)*100,1) END AS yuzde
       FROM production_orders o
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE AND o.status NOT IN ('Iptal','İptal','Kapali','Tamamlandi') ${firma}
      ORDER BY yuzde ASC LIMIT 10`, p);
  return paket('isemri-ilerleme', 'İş Emri İlerleme', [
    kpi('Emir', durum.reduce((a, r) => a + n(r.adet), 0)),
    kpi('Plan', durum.reduce((a, r) => a + n(r.plan), 0)),
    kpi('Üretilen', durum.reduce((a, r) => a + n(r.uretilen), 0)),
  ], [
    grafik('durum', 'Durum adedi', 'pasta', durum.map((r) => ({ ad: r.ad, deger: r.adet }))),
    grafik('isyeri', 'İş yeri emir adedi', 'cubuk', isyeri),
    grafik('ilerleme', 'Açık emir ilerleme %', 'cubuk', ilerleme.map((r) => ({ ad: r.ad, deger: r.yuzde }))),
  ], [
    liste('durum', 'Durum özeti', [
      { key: 'ad', label: 'Durum' }, { key: 'adet', label: 'Adet' }, { key: 'plan', label: 'Plan' }, { key: 'uretilen', label: 'Üretilen' },
    ], durum),
    liste('isyeri', 'İş yeri özeti', [{ key: 'ad', label: 'İş yeri' }, { key: 'adet', label: 'Adet' }], isyeri),
  ]);
}

async function wipPano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const emir = await q(pool, `SELECT o.order_no AS ad,
            SUM(COALESCE(k.consumed_quantity,0))::numeric AS tuketilen,
            SUM(COALESCE(k.planned_quantity,0))::numeric AS planlanan
       FROM production_orders o
       JOIN production_order_components k ON k.order_id = o.id
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE
        AND o.status IN ('Acik','Onayli','Uretimde','OnayBekliyor','Serbest') ${firma}
      GROUP BY o.order_no ORDER BY tuketilen DESC LIMIT 12`, p);
  const bilesen = await q(pool, `SELECT COALESCE(b.item_code,'(bileşen)') AS ad,
            SUM(COALESCE(k.consumed_quantity,0))::numeric AS tuketilen
       FROM production_orders o
       JOIN production_order_components k ON k.order_id = o.id
       LEFT JOIN items b ON b.id = k.item_id
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE
        AND o.status IN ('Acik','Onayli','Uretimde','OnayBekliyor','Serbest') ${firma}
      GROUP BY 1 ORDER BY tuketilen DESC LIMIT 10`, p);
  return paket('wip', 'WIP', [
    kpi('Açık emir', emir.length),
    kpi('Tüketilen', emir.reduce((a, r) => a + n(r.tuketilen), 0)),
  ], [
    grafik('emir', 'Emirde tüketilen', 'cubuk', emir.map((r) => ({ ad: r.ad, deger: r.tuketilen }))),
    grafik('plan', 'Emirde planlanan', 'cubuk', emir.map((r) => ({ ad: r.ad, deger: r.planlanan }))),
    grafik('bilesen', 'Bileşen tüketimi', 'cubuk', bilesen),
  ], [
    liste('emir', 'Emir WIP', [
      { key: 'ad', label: 'Emir' }, { key: 'planlanan', label: 'Planlanan' }, { key: 'tuketilen', label: 'Tüketilen' },
    ], emir),
    liste('bilesen', 'Bileşen özeti', [{ key: 'ad', label: 'Bileşen' }, { key: 'tuketilen', label: 'Tüketilen' }], bilesen),
  ], 'WIP değerleme kuralı tanımlı değil; tutar üretilmez, miktar gösterilir.');
}

async function fireVerimPano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'r.company_id', p);
  const stok = await q(pool, `SELECT COALESCE(st.item_code,'(stok)') AS ad,
            SUM(COALESCE(r.quantity,0))::numeric AS miktar,
            SUM(COALESCE(r.scrap_quantity,0))::numeric AS fire
       FROM production_receipts r
       JOIN production_orders o ON o.id = r.order_id
       LEFT JOIN items st ON st.id = o.item_id
      WHERE 1=1 ${firma}
      GROUP BY 1 ORDER BY fire DESC LIMIT 10`, p);
  const ay = await q(pool, `SELECT to_char(r.receipt_date,'YYYY-MM') AS ad,
            SUM(COALESCE(r.scrap_quantity,0))::numeric AS fire
       FROM production_receipts r
      WHERE 1=1 ${firma}
      GROUP BY 1 ORDER BY 1`, p);
  return paket('fire-verim', 'Fire ve Verim', [
    kpi('Üretim', stok.reduce((a, r) => a + n(r.miktar), 0)),
    kpi('Fire', stok.reduce((a, r) => a + n(r.fire), 0)),
  ], [
    grafik('fire', 'Stok fire', 'cubuk', stok.map((r) => ({ ad: r.ad, deger: r.fire }))),
    grafik('miktar', 'Stok üretim', 'cubuk', stok.map((r) => ({ ad: r.ad, deger: r.miktar }))),
    grafik('ay', 'Aylık fire', 'cizgi', ay),
  ], [
    liste('stok', 'Stok fire / üretim', [
      { key: 'ad', label: 'Stok' }, { key: 'miktar', label: 'Miktar' }, { key: 'fire', label: 'Fire' },
    ], stok),
    liste('ay', 'Aylık fire', [{ key: 'ad', label: 'Ay' }, { key: 'fire', label: 'Fire' }], ay),
  ]);
}

async function saAnalizPano(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'f.company_id', p);
  const from = `FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND (f.invoice_type ILIKE '%alis%' OR f.invoice_type ILIKE '%alış%')
        AND f.invoice_type NOT ILIKE '%iade%'
        AND f.invoice_date BETWEEN $1::date AND $2::date ${firma}`;
  const ay = await q(pool, `SELECT to_char(f.invoice_date,'YYYY-MM') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from} GROUP BY 1 ORDER BY 1`, p);
  const ted = await q(pool, `SELECT COALESCE(c.partner_code,'(tedarikçi)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from}
       GROUP BY 1 ORDER BY tutar DESC LIMIT 10`, p);
  const stok = await q(pool, `SELECT COALESCE(st.item_code,'(stok)') AS ad,
            SUM(COALESCE(l.amount_ex_tax, l.total_amount, 0))::numeric AS tutar ${from}
       GROUP BY 1 ORDER BY tutar DESC LIMIT 10`, p);
  return paket('sa-analiz', 'Satınalma Analizi', [
    kpi('Tedarikçi', ted.length),
    kpi('Tutar', ted.reduce((a, r) => a + n(r.tutar), 0), 'TRY'),
  ], [
    grafik('ay', 'Aylık alış', 'cizgi', ay),
    grafik('ted', 'Tedarikçi tutar', 'cubuk', ted),
    grafik('stok', 'Stok alış tutarı', 'pasta', stok),
  ], [
    liste('ted', 'Tedarikçi özeti', [{ key: 'ad', label: 'Tedarikçi' }, { key: 'tutar', label: 'Tutar' }], ted),
    liste('stok', 'Stok özeti', [{ key: 'ad', label: 'Stok' }, { key: 'tutar', label: 'Tutar' }], stok),
  ]);
}

async function acikSaPano(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 's.company_id', p);
  const ted = await q(pool, `SELECT COALESCE(c.partner_code,'(tedarikçi)') AS ad,
            SUM(GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0))::numeric AS kalan
       FROM purchase_orders s
       JOIN purchase_order_lines l ON l.purchase_order_id = s.id
       LEFT JOIN partners c ON c.id = s.partner_id
      WHERE COALESCE(s.is_deleted,FALSE)=FALSE
        AND s.status NOT IN ('Iptal','İptal','Kapali','Tamamlandi') ${firma}
      GROUP BY 1 ORDER BY kalan DESC LIMIT 10`, p);
  const durum = await q(pool, `SELECT COALESCE(s.status,'(yok)') AS ad, COUNT(*)::int AS adet
       FROM purchase_orders s
      WHERE COALESCE(s.is_deleted,FALSE)=FALSE
        AND s.status NOT IN ('Iptal','İptal','Kapali','Tamamlandi') ${firma}
      GROUP BY 1`, p);
  const stok = await q(pool, `SELECT COALESCE(st.item_code, l.item_code, '(stok)') AS ad,
            SUM(GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0))::numeric AS kalan
       FROM purchase_orders s
       JOIN purchase_order_lines l ON l.purchase_order_id = s.id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(s.is_deleted,FALSE)=FALSE
        AND s.status NOT IN ('Iptal','İptal','Kapali','Tamamlandi') ${firma}
      GROUP BY 1 ORDER BY kalan DESC LIMIT 10`, p);
  return paket('acik-sa-siparis', 'Açık Satınalma Siparişi', [
    kpi('Tedarikçi', ted.length),
    kpi('Kalan miktar', ted.reduce((a, r) => a + n(r.kalan), 0)),
  ], [
    grafik('ted', 'Tedarikçi kalan', 'cubuk', ted),
    grafik('durum', 'Sipariş durumu', 'pasta', durum.map((r) => ({ ad: r.ad, deger: r.adet }))),
    grafik('stok', 'Stok kalan', 'cubuk', stok),
  ], [
    liste('ted', 'Tedarikçi kalan', [{ key: 'ad', label: 'Tedarikçi' }, { key: 'kalan', label: 'Kalan' }], ted),
    liste('stok', 'Stok kalan', [{ key: 'ad', label: 'Stok' }, { key: 'kalan', label: 'Kalan' }], stok),
  ]);
}

const PANO = {
  'stok-degerleme': stokDegerlemePano,
  'depo-bakiye': depoBakiyePano,
  'tarihli-envanter': tarihliEnvanterPano,
  'stok-yaslandirma': stokYaslandirmaPano,
  abc: abcPano,
  'stok-maliyet-izleme': maliyetIzlemePano,
  'stok-maliyetlendirme': maliyetlendirmePano,
  'uretim-maliyet-sapma': maliyetSapmaPano,
  'satis-karlilik': satisKarlilikPano,
  'maliyet-merkezi': maliyetMerkeziPano,
  'butce-gerceklesen': butceGerceklesenPano,
  'butce-bolumleri': butceBolumleriPano,
  'crm-huni': crmHuniPano,
  'crm-kazanilan': crmKazanilanPano,
  'crm-faaliyet-gecikme': crmFaaliyetPano,
  'satis-kalemleri': (pool, c) => satisKalemPano(pool, c, 'satis-kalemleri', 'Satış Kalemleri'),
  'satis-analiz': (pool, c) => satisKalemPano(pool, c, 'satis-analiz', 'Satış Analizi'),
  'finans-yaslandirma': yaslandirmaPano,
  mizan: mizanPano,
  'kasa-banka': kasaBankaPano,
  kdv: kdvPano,
  'cari-bakiye': cariBakiyePano,
  'yonetim-pano': yonetimPano,
  'isemri-ilerleme': isemriPano,
  wip: wipPano,
  'fire-verim': fireVerimPano,
  'sa-analiz': saAnalizPano,
  'acik-sa-siparis': acikSaPano,
};

const PANO_KODLARI = new Set(Object.keys(PANO));

async function panoCalistir(pool, kod, c) {
  const fn = PANO[kod];
  if (!fn) {
    const err = new Error('Bu rapor için pano yok.');
    err.status = 404;
    err.kod = 'PANO_YOK';
    throw err;
  }
  return fn(pool, c);
}

module.exports = { PANO_KODLARI, panoCalistir };
