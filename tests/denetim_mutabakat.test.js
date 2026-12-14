/**
 * Denetim: otomatik mutabakat kontrolleri.
 *  Genel değişmezler (tüm veri): fiş dengesi, stok defteri = bakiye, negatif bakiye yok, kesinleşmiş faturanın fişi var.
 *  MARVEL örnek veri değişmezleri (firma yoksa atlanır): alt defter = genel muhasebe, dönemsel dağılım,
 *  yaşlandırma = açık bakiye, kapanan üretim emri maliyet kalitesi, uygunsuzluk/CAPA ilişkisi.
 */
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./helpers/app');

describe('Denetim: mutabakat', () => {
  let pool;
  let marvel = null;

  before(async () => {
    ({ pool } = createApp());
    const m = await pool.query(`SELECT id FROM companies WHERE company_code='MARVEL'`);
    const id = m.rows[0]?.id;
    if (id) {
      const j = await pool.query(`SELECT COUNT(*)::int n FROM journal_entries WHERE company_id=$1`, [id]);
      if (j.rows[0].n > 0) marvel = id;
    }
  });

  describe('genel değişmezler', () => {
    it('hiçbir muhasebe fişinde borç ≠ alacak yok', async () => {
      const r = await pool.query(
        `SELECT j.id, j.document_no FROM journal_entries j
          WHERE (SELECT COALESCE(SUM(debit) - SUM(credit), 0) FROM journal_entry_lines l WHERE l.document_id = j.id) <> 0
          LIMIT 5`,
      );
      assert.deepEqual(r.rows, [], `dengesiz fişler: ${JSON.stringify(r.rows)}`);
    });

    it('stok bakiyeleri negatif değil', async () => {
      const r = await pool.query(`SELECT COUNT(*)::int n FROM stock_balances WHERE quantity < 0`);
      assert.equal(r.rows[0].n, 0);
    });

    it('stok defteri (hareket satırları) ile stok bakiyesi (madde, depo, statü) birebir tutar — Marvel kapsamı', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const r = await pool.query(
        `WITH h AS (
           SELECT s.item_id, h.warehouse_id, COALESCE(s.stock_status,'Kullanilabilir') st, SUM(s.quantity * COALESCE(s.direction,1)) q
             FROM stock_movement_lines s JOIN stock_movements h ON h.id = s.movement_id
            WHERE h.company_id = $1 GROUP BY 1,2,3),
         b AS (SELECT item_id, warehouse_id, stock_status st, SUM(quantity) q FROM stock_balances WHERE company_id = $1 GROUP BY 1,2,3)
         SELECT COUNT(*)::int satir,
                COUNT(*) FILTER (WHERE ABS(COALESCE(h.q,0) - COALESCE(b.q,0)) > 0.0001)::int farkli
           FROM h FULL JOIN b USING (item_id, warehouse_id, st)`,
        [marvel],
      );
      assert.ok(r.rows[0].satir > 0);
      assert.equal(r.rows[0].farkli, 0);
    });

    it('muhasebeleşmiş her faturanın fişi vardır — Marvel kapsamı (motor ile üretilen veri)', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const r = await pool.query(
        `SELECT i.id, i.invoice_no FROM invoices i
          WHERE i.company_id = $1 AND i.is_posted = TRUE AND i.status = 'Onayli'
            AND (i.gl_document_id IS NULL OR NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.id = i.gl_document_id))
          LIMIT 5`,
        [marvel],
      );
      assert.deepEqual(r.rows, []);
    });
  });

  describe('MARVEL örnek veri değişmezleri', () => {
    it('cari alt defter bakiyesi = 120 ve 320 hesaplarının toplamı', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const ledger = await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN direction ILIKE 'bor%' THEN amount_try ELSE -amount_try END),0)::numeric AS net
           FROM partner_ledger_entries WHERE company_id=$1`, [marvel]);
      const gl = await pool.query(
        `SELECT COALESCE(SUM(l.debit - l.credit),0)::numeric AS net
           FROM journal_entry_lines l JOIN journal_entries j ON j.id=l.document_id JOIN gl_accounts a ON a.id=l.account_id
          WHERE j.company_id=$1 AND (a.account_code LIKE '120%' OR a.account_code LIKE '320%')`, [marvel]);
      assert.equal(Number(ledger.rows[0].net).toFixed(2), Number(gl.rows[0].net).toFixed(2));
    });

    it('satış faturaları (iade düşülmüş) toplamı = 600 gelir + 391 hesaplanan KDV; her faturada net + KDV = ödenecek', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const f = await pool.query(
        `SELECT COUNT(*)::int n, COUNT(*) FILTER (WHERE ABS(net_amount + tax_amount - payable_amount) > 0.01)::int bozuk
           FROM invoices WHERE company_id=$1 AND status='Onayli' AND invoice_type IN ('Satis','Alis')`, [marvel]);
      assert.ok(f.rows[0].n > 0);
      assert.equal(f.rows[0].bozuk, 0, 'net + KDV ≠ ödenecek olan fatura var');
      const t1 = await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN invoice_type='SatisIade' THEN -payable_amount ELSE payable_amount END),0)::numeric s
           FROM invoices WHERE company_id=$1 AND status='Onayli' AND is_posted=TRUE AND invoice_type IN ('Satis','SatisIade')`, [marvel]);
      const t2 = await pool.query(
        `SELECT COALESCE(SUM(l.credit - l.debit),0)::numeric s
           FROM journal_entry_lines l JOIN journal_entries j ON j.id=l.document_id JOIN gl_accounts a ON a.id=l.account_id
          WHERE j.company_id=$1 AND (a.account_code LIKE '600%' OR a.account_code LIKE '391%')`, [marvel]);
      assert.equal(Number(t1.rows[0].s).toFixed(2), Number(t2.rows[0].s).toFixed(2));
    });

    it('fatura toplam tutarı tüm oluşturma yollarında KDV hariçtir (total_amount = net_amount)', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const r = await pool.query(
        `SELECT COUNT(*)::int n FROM invoices
          WHERE company_id=$1 AND status='Onayli' AND ABS(total_amount - net_amount) > 0.01`, [marvel]);
      assert.equal(r.rows[0].n, 0);
    });

    it('belgeler dört aya yayılmıştır (fatura, stok hareketi, fiş, cari hareket)', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      for (const [tablo, kolon] of [['invoices', 'invoice_date'], ['stock_movements', 'movement_date'],
        ['journal_entries', 'document_date'], ['partner_ledger_entries', 'movement_date']]) {
        const r = await pool.query(
          `SELECT COUNT(DISTINCT to_char(${kolon}, 'YYYY-MM'))::int ay FROM ${tablo} WHERE company_id=$1`, [marvel]);
        assert.ok(r.rows[0].ay >= 4, `${tablo}.${kolon} yalnızca ${r.rows[0].ay} ayda`);
      }
    });

    it('fişler tarihlerine uygun muhasebe dönemindedir', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const r = await pool.query(
        `SELECT COUNT(*)::int n FROM journal_entries j JOIN accounting_periods p ON p.id = j.period_id
          WHERE j.company_id=$1 AND j.document_date NOT BETWEEN p.start_date AND p.end_date`, [marvel]);
      assert.equal(r.rows[0].n, 0);
    });

    it('yaşlandırma toplamı açık fatura bakiyeleri (iade düşülmüş) toplamına eşittir; kapanmış fatura görünmez', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const { request } = require('./helpers/app');
      const { app } = createApp();
      const api = await request(app, 'GET', `/finans-yaslandirma?company_id=${marvel}&yon=alacak`, { headers: { 'X-Firma-Id': String(marvel) } });
      assert.equal(api.status, 200);
      const apiToplam = api.json.satirlar.reduce((s, x) => s + Number(x.toplam), 0);
      const db = await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN invoice_type='SatisIade' THEN -remaining_amount ELSE remaining_amount END
                             * COALESCE(NULLIF(exchange_rate,0),1)),0)::numeric s FROM invoices
          WHERE company_id=$1 AND invoice_type IN ('Satis','SatisIade') AND status NOT IN ('Iptal','İptal','Taslak') AND remaining_amount > 0.004`, [marvel]);
      assert.equal(apiToplam.toFixed(2), Number(db.rows[0].s).toFixed(2));
    });

    it('kapanan üretim emirlerinde planlı bileşenlerin tamamı tüketilmiştir ve operasyon maliyeti sıfır değildir', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const eksik = await pool.query(
        `SELECT COUNT(*)::int n FROM production_orders o JOIN production_order_components c ON c.order_id = o.id
          WHERE o.company_id=$1 AND o.status='Kapali'
            AND c.planned_quantity - COALESCE(c.consumed_quantity,0) > GREATEST(0.000001, c.planned_quantity * 0.0001)`, [marvel]);
      assert.equal(eksik.rows[0].n, 0, 'tüketilmeden kapanan bileşen satırı var');
      const v = await pool.query(
        `SELECT COUNT(*)::int n, COUNT(*) FILTER (WHERE actual_operation_cost = 0)::int sifir,
                COALESCE(SUM(unconsumed_component_count),0)::int eksik
           FROM production_cost_variances WHERE company_id=$1`, [marvel]);
      assert.ok(v.rows[0].n > 0);
      assert.equal(v.rows[0].sifir, 0, 'operasyon maliyeti 0 olan sapma kaydı var');
      assert.equal(v.rows[0].eksik, 0);
    });

    it('tüketilen hiçbir malzemenin son maliyeti 0 değildir', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const r = await pool.query(
        `SELECT i.item_code FROM items i
          WHERE i.company_id=$1 AND COALESCE(i.last_cost,0)=0
            AND EXISTS (SELECT 1 FROM production_order_components c WHERE c.item_id=i.id AND c.consumed_quantity > 0)`, [marvel]);
      assert.deepEqual(r.rows, []);
    });

    it('uygunsuzluk kayıtları firmaya damgalıdır ve her CAPA bir kaynağa bağlıdır', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const nc = await pool.query(`SELECT COUNT(*)::int n FROM qc_nonconformances WHERE company_id=$1`, [marvel]);
      assert.ok(nc.rows[0].n > 0, 'uygunsuzluk kaydı firmaya damgalı olmalı');
      const sahipsiz = await pool.query(
        `SELECT COUNT(*)::int n FROM qc_capa WHERE company_id=$1 AND nonconformance_id IS NULL AND source_type IS NULL`, [marvel]);
      assert.equal(sahipsiz.rows[0].n, 0);
      const bos = await pool.query(`SELECT COUNT(*)::int n FROM qc_nonconformances WHERE company_id IS NULL`);
      assert.equal(bos.rows[0].n, 0, 'firmasız uygunsuzluk kaydı kalmamalı');
    });

    it('personel dağılımı toplamı verir (beyaz + mavi yaka = toplam)', async (t) => {
      if (!marvel) return t.skip('MARVEL verisi yok');
      const r = await pool.query(
        `SELECT COUNT(*)::int toplam, COUNT(*) FILTER (WHERE collar_type IN ('BeyazYaka','MaviYaka'))::int dagilim
           FROM hr_employees WHERE company_id=$1`, [marvel]);
      assert.equal(r.rows[0].dagilim, r.rows[0].toplam);
    });
  });
});
