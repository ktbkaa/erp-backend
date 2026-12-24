require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('Kalan tanım, durum ve süzgeç kuralları', () => {
  let app;
  let pool;

  before(() => {
    pool = require('../db');
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { errorHandler } = require('../src/middleware/errorHandler');
    const { createPrjDefRouter } = require('../routes/prj_defs');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(authRequired);
    app.use('/languages', require('../routes/languages'));
    app.use('/banks', require('../routes/banks'));
    app.use('/kategoriler', require('../routes/kategoriler'));
    app.use('/prj-project-types', createPrjDefRouter('project-types'));
    app.use('/prj-projeler', require('../routes/projects'));
    app.use('/prj-isler', require('../routes/work_items'));
    app.use('/hr-personel', require('../routes/hr_employees'));
    app.use('/delivery_notes', require('../routes/delivery_notes'));
    app.use('/mrp', require('../routes/mrp'));
    app.use('/hr-bordro', require('../routes/hr_bordro_ek'));
    app.use('/invoices', require('../routes/invoices'));
    app.use('/prj-board', require('../routes/prj_boards'));
    app.use(errorHandler);
  });

  it('kullanımdaki banka silinemez', async () => {
    const kod = `BK${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const created = await request(app, 'POST', '/banks', {
      body: { bank_code: kod, bank_name: `Banka ${kod}` },
    });
    assert.equal(created.status, 201, created.text);
    await pool.query(
      `INSERT INTO fin_bank_accounts (account_code, account_name, bank_id, currency_code)
       VALUES ($1,$2,$3,'TRY')`,
      [`H${kod}`, `Hesap ${kod}`, created.json.id],
    );
    const del = await request(app, 'DELETE', `/banks/${created.json.id}`);
    assert.equal(del.status, 409, del.text);
    assert.equal(del.json.kod, 'TANIM_KULLANIMDA');
  });

  it('kullanılmayan dil silinebilir veya pasife alınır', async () => {
    const kod = `Z${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const created = await request(app, 'POST', '/languages', {
      body: { language_code: kod, language_name: `Dil ${kod}` },
    });
    assert.equal(created.status, 201, created.text);
    const del = await request(app, 'DELETE', `/languages/${created.json.id}`);
    assert.equal(del.status, 200, del.text);
  });

  it('proje status_id PUT ile değişmez, POST durum yazar', async (t) => {
    const prj = await pool.query(
      `SELECT p.id, p.status_id, p.project_name, s.status_code
       FROM projects p JOIN prj_project_statuses s ON s.id=p.status_id
       ORDER BY p.id DESC LIMIT 1`,
    );
    if (!prj.rows[0]) return t.skip('proje yok');
    const izin = { 10: '20', 20: '30', 30: '40', 40: '30' };
    const hedefKod = izin[String(prj.rows[0].status_code)];
    if (!hedefKod) return t.skip('proje geçişe kapalı durumda');
    const hedef = await pool.query(
      `SELECT id FROM prj_project_statuses WHERE status_code=$1 AND COALESCE(is_active,TRUE)=TRUE`,
      [hedefKod],
    );
    if (!hedef.rows[0]) return t.skip('hedef proje durumu yok');
    const put = await request(app, 'PUT', `/prj-projeler/${prj.rows[0].id}`, {
      body: { project_name: prj.rows[0].project_name, status_id: hedef.rows[0].id },
    });
    assert.equal(put.status, 409, put.text);
    const ayni = await request(app, 'PUT', `/prj-projeler/${prj.rows[0].id}`, {
      body: { project_name: prj.rows[0].project_name, status_id: prj.rows[0].status_id },
    });
    assert.equal(ayni.status, 200, ayni.text);
    const post = await request(app, 'POST', `/prj-projeler/${prj.rows[0].id}/durum`, {
      body: { status_id: hedef.rows[0].id },
    });
    assert.equal(post.status, 200, post.text);
    assert.equal(Number(post.json.status_id), Number(hedef.rows[0].id));
    await pool.query(`UPDATE projects SET status_id=$2 WHERE id=$1`, [prj.rows[0].id, prj.rows[0].status_id]);
  });

  it('iş status_id PUT ile değişmez', async (t) => {
    const wi = await pool.query(`SELECT id, status_id, title FROM work_items ORDER BY id DESC LIMIT 1`);
    if (!wi.rows[0]) return t.skip('iş yok');
    const hedef = await pool.query(
      `SELECT id FROM prj_work_item_statuses WHERE id <> $1 AND COALESCE(is_active,TRUE)=TRUE ORDER BY id LIMIT 1`,
      [wi.rows[0].status_id],
    );
    if (!hedef.rows[0]) return t.skip('ikinci iş durumu yok');
    const put = await request(app, 'PUT', `/prj-isler/${wi.rows[0].id}`, {
      body: { title: wi.rows[0].title, status_id: hedef.rows[0].id },
    });
    assert.equal(put.status, 409, put.text);
  });

  it('personel employment_status PUT ile değişmez, POST durum yazar', async (t) => {
    const emp = await pool.query(
      `SELECT id, employment_status, first_name, last_name FROM hr_employees WHERE employment_status='Aktif' ORDER BY id LIMIT 1`,
    );
    if (!emp.rows[0]) return t.skip('aktif personel yok');
    const put = await request(app, 'PUT', `/hr-personel/${emp.rows[0].id}`, {
      body: { first_name: emp.rows[0].first_name, last_name: emp.rows[0].last_name, employment_status: 'Izinli' },
    });
    assert.equal(put.status, 409, put.text);
    const post = await request(app, 'POST', `/hr-personel/${emp.rows[0].id}/durum`, {
      body: { employment_status: 'Izinli' },
    });
    assert.equal(post.status, 200, post.text);
    assert.equal(post.json.employment_status, 'Izinli');
    const geri = await request(app, 'POST', `/hr-personel/${emp.rows[0].id}/durum`, {
      body: { employment_status: 'Aktif' },
    });
    assert.equal(geri.status, 200, geri.text);
  });

  it('irsaliye invoice_status ve e_document_status PUT ile değişmez', async (t) => {
    const dn = await pool.query(
      `SELECT id, status, partner_id, warehouse_id, invoice_status, e_document_status
       FROM delivery_notes WHERE COALESCE(status,'Taslak')='Taslak' ORDER BY id DESC LIMIT 1`,
    );
    if (!dn.rows[0]) return t.skip('taslak irsaliye yok');
    const putFatura = await request(app, 'PUT', `/delivery_notes/${dn.rows[0].id}`, {
      body: {
        partner_id: dn.rows[0].partner_id,
        warehouse_id: dn.rows[0].warehouse_id,
        invoice_status: dn.rows[0].invoice_status === 'Faturalandi' ? 'Irsaliye' : 'Faturalandi',
      },
    });
    assert.equal(putFatura.status, 409, putFatura.text);
    const putBelge = await request(app, 'PUT', `/delivery_notes/${dn.rows[0].id}`, {
      body: {
        partner_id: dn.rows[0].partner_id,
        warehouse_id: dn.rows[0].warehouse_id,
        e_document_status: dn.rows[0].e_document_status === 'Hazir' ? 'Gonderildi' : 'Hazir',
      },
    });
    assert.equal(putBelge.status, 409, putBelge.text);
    const sonra = await pool.query(
      'SELECT invoice_status, e_document_status FROM delivery_notes WHERE id=$1',
      [dn.rows[0].id],
    );
    assert.equal(sonra.rows[0].invoice_status, dn.rows[0].invoice_status);
    assert.equal(sonra.rows[0].e_document_status, dn.rows[0].e_document_status);
  });

  it('MRP çalışması PUT ile değişmez, POST iptal Iptal yazar', async (t) => {
    const ornek = await pool.query(
      `SELECT company_id, plant_id FROM mrp_runs ORDER BY id DESC LIMIT 1`,
    );
    if (!ornek.rows[0]) return t.skip('MRP firması yok');
    const runIns = await pool.query(
      `INSERT INTO mrp_runs (run_no, company_id, plant_id, status, description)
       VALUES ($1,$2,$3,'Tamamlandi','MRP iptal testi') RETURNING id, status, company_id`,
      [`MRP-IPT-${Date.now().toString(36).slice(-8)}`, ornek.rows[0].company_id, ornek.rows[0].plant_id],
    );
    const run = { rows: runIns.rows };
    const put = await request(app, 'PUT', `/mrp/calismalar/${run.rows[0].id}`, { body: { status: 'Iptal' } });
    assert.equal(put.status, 409, put.text);
    const talepNo = `MRP-T-${Date.now().toString(36).slice(-6)}`;
    const plant = await pool.query(`SELECT id FROM plants WHERE company_id=$1 ORDER BY id LIMIT 1`, [run.rows[0].company_id]);
    const talep = await pool.query(
      `INSERT INTO purchase_requisitions (requisition_no, plant_id, status, description, company_id, source_document_type, source_document_id)
       VALUES ($1,$2,'SipariseDonustu','MRP iptal testi',$3,'MRP',$4) RETURNING id`,
      [talepNo, plant.rows[0]?.id || null, run.rows[0].company_id, run.rows[0].id],
    );
    const sipNo = `MRP-S-${Date.now().toString(36).slice(-6)}`;
    const cari = await pool.query(
      `SELECT id FROM partners WHERE company_id=$1 OR company_id IS NULL ORDER BY id LIMIT 1`,
      [run.rows[0].company_id],
    );
    if (!cari.rows[0]) return t.skip('cari yok');
    const siparis = await pool.query(
      `INSERT INTO purchase_orders (order_no, partner_id, requisition_id, status, company_id, source_document_type, source_document_id)
       VALUES ($1,$2,$3,'Taslak',$4,'MRP',$5) RETURNING id`,
      [sipNo, cari.rows[0].id, talep.rows[0].id, run.rows[0].company_id, run.rows[0].id],
    );
    const post = await request(app, 'POST', `/mrp/calismalar/${run.rows[0].id}/iptal`, {
      headers: { 'X-Firma-Id': String(run.rows[0].company_id) },
    });
    assert.equal(post.status, 200, post.text);
    assert.equal(post.json.status, 'Iptal');
    const talepSonra = await pool.query(`SELECT status FROM purchase_requisitions WHERE id=$1`, [talep.rows[0].id]);
    assert.equal(talepSonra.rows[0].status, 'Iptal');
    const sipSonra = await pool.query(`SELECT status FROM purchase_orders WHERE id=$1`, [siparis.rows[0].id]);
    assert.equal(sipSonra.rows[0].status, 'Iptal');
  });

  it('kategori kodu cari category_slots içindeyse silinemez', async (t) => {
    const kod = `JS${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const created = await request(app, 'POST', '/kategoriler', {
      body: { category_type: 'Cari', category_code: kod, category_name: `Kat ${kod}` },
    });
    assert.equal(created.status, 201, created.text);
    const cari = await pool.query(`SELECT id, category_slots FROM partners ORDER BY id LIMIT 1`);
    if (!cari.rows[0]) return t.skip('cari yok');
    const onceki = cari.rows[0].category_slots || {};
    await pool.query(
      `UPDATE partners SET category_slots = COALESCE(category_slots, '{}'::jsonb) || $2::jsonb WHERE id=$1`,
      [cari.rows[0].id, JSON.stringify({ category_01: kod })],
    );
    const del = await request(app, 'DELETE', `/kategoriler/${created.json.id}`);
    assert.equal(del.status, 409, del.text);
    assert.equal(del.json.kod, 'TANIM_KULLANIMDA');
    await pool.query(`UPDATE partners SET category_slots=$2::jsonb WHERE id=$1`, [cari.rows[0].id, JSON.stringify(onceki)]);
    const sil = await request(app, 'DELETE', `/kategoriler/${created.json.id}`);
    assert.equal(sil.status, 200, sil.text);
  });

  it('fatura e_document_status PUT ile değişmez', async (t) => {
    const fat = await pool.query(
      `SELECT id, e_document_status, partner_id FROM invoices WHERE COALESCE(status,'Taslak')='Taslak' ORDER BY id DESC LIMIT 1`,
    );
    if (!fat.rows[0]) return t.skip('taslak fatura yok');
    const hedef = fat.rows[0].e_document_status === 'Gonderildi' ? 'Hazir' : 'Gonderildi';
    const put = await request(app, 'PUT', `/invoices/${fat.rows[0].id}`, {
      body: { partner_id: fat.rows[0].partner_id, e_document_status: hedef },
    });
    assert.equal(put.status, 409, put.text);
    assert.equal(put.json.kod, 'BELGE_DURUM_GECISI');
    const sonra = await pool.query(`SELECT e_document_status FROM invoices WHERE id=$1`, [fat.rows[0].id]);
    assert.equal(sonra.rows[0].e_document_status, fat.rows[0].e_document_status);
  });

  it('puantaj özeti POST onayla Onaylandi yazar', async (t) => {
    const emp = await pool.query(
      `SELECT e.id, e.company_id, p.id AS period_id
       FROM hr_employees e
       JOIN hr_payroll_periods p ON p.company_id=e.company_id
       WHERE p.status NOT IN ('Kesin','OdemeAktarildi','Muhasebelesti','Iptal')
       ORDER BY e.id LIMIT 1`,
    );
    if (!emp.rows[0]) return t.skip('puantaj dönemi yok');
    const mevcut = await pool.query(
      `SELECT id FROM hr_timesheets WHERE period_id=$1 AND employee_id=$2`,
      [emp.rows[0].period_id, emp.rows[0].id],
    );
    if (mevcut.rows[0]) return t.skip('personelin puantaj özeti zaten var');
    const ins = await pool.query(
      `INSERT INTO hr_timesheets (company_id, period_id, employee_id, status, pay_days, sgk_days)
       VALUES ($1,$2,$3,'Taslak',30,30) RETURNING id`,
      [emp.rows[0].company_id, emp.rows[0].period_id, emp.rows[0].id],
    );
    const post = await request(app, 'POST', `/hr-bordro/puantaj-ozet/${ins.rows[0].id}/onayla`, {
      headers: { 'X-Firma-Id': String(emp.rows[0].company_id) },
      body: {},
    });
    assert.equal(post.status, 200, post.text);
    assert.ok(post.json.period_code, post.text);
    assert.ok(post.json.employee_no, post.text);
    const detay = await request(app, 'GET', `/hr-bordro/puantaj-ozet/${ins.rows[0].id}`, {
      headers: { 'X-Firma-Id': String(emp.rows[0].company_id) },
    });
    assert.equal(detay.status, 200, detay.text);
    assert.ok(detay.json.period_code, detay.text);
    assert.ok(detay.json.employee_no, detay.text);
    const sonra = await pool.query(`SELECT status FROM hr_timesheets WHERE id=$1`, [ins.rows[0].id]);
    assert.equal(sonra.rows[0].status, 'Onaylandi');
    const put = await request(app, 'PUT', `/hr-bordro/puantaj-ozet/${ins.rows[0].id}`, {
      headers: { 'X-Firma-Id': String(emp.rows[0].company_id) },
      body: { status: 'Taslak', override_note: 'kilit', pay_days: 29 },
    });
    assert.equal(put.status, 409, put.text);
  });

  it('iş geçersiz durum geçişini reddeder', async (t) => {
    const wi = await pool.query(
      `SELECT w.id, s.status_code FROM work_items w
       JOIN prj_work_item_statuses s ON s.id=w.status_id
       WHERE s.status_code='OPEN' ORDER BY w.id DESC LIMIT 1`,
    );
    if (!wi.rows[0]) return t.skip('açık iş yok');
    const post = await request(app, 'POST', `/prj-isler/${wi.rows[0].id}/durum`, {
      body: { status_code: 'REVIEW' },
    });
    assert.equal(post.status, 409, post.text);
  });

  it('DRAFT iş Başlat ile OPEN olur', async (t) => {
    const wi = await pool.query(
      `SELECT w.id, w.status_id, s.status_code FROM work_items w
       JOIN prj_work_item_statuses s ON s.id=w.status_id
       WHERE s.status_code='DRAFT' ORDER BY w.id DESC LIMIT 1`,
    );
    if (!wi.rows[0]) return t.skip('taslak iş yok');
    const post = await request(app, 'POST', `/prj-isler/${wi.rows[0].id}/durum`, {
      body: { status_code: 'OPEN' },
    });
    assert.equal(post.status, 200, post.text);
    assert.equal(post.json.status_code, 'OPEN');
    await pool.query(`UPDATE work_items SET status_id=$2 WHERE id=$1`, [wi.rows[0].id, wi.rows[0].status_id]);
  });

  it('pano tanımsız geçişi reddeder', async (t) => {
    const wi = await pool.query(
      `SELECT w.id, s.status_code FROM work_items w
       JOIN prj_work_item_statuses s ON s.id=w.status_id
       WHERE s.status_code='OPEN' ORDER BY w.id DESC LIMIT 1`,
    );
    if (!wi.rows[0]) return t.skip('açık iş yok');
    const review = await pool.query(`SELECT id FROM prj_work_item_statuses WHERE status_code='REVIEW' LIMIT 1`);
    if (!review.rows[0]) return t.skip('REVIEW durumu yok');
    const post = await request(app, 'POST', '/prj-board/move', {
      body: { work_item_id: wi.rows[0].id, to_status_id: review.rows[0].id },
    });
    assert.equal(post.status, 409, post.text);
  });

  it('teslim alınmış sipariş MRP iptalini durdurur', async (t) => {
    const ornek = await pool.query(`SELECT company_id, plant_id FROM mrp_runs ORDER BY id DESC LIMIT 1`);
    if (!ornek.rows[0]) return t.skip('MRP firması yok');
    const runIns = await pool.query(
      `INSERT INTO mrp_runs (run_no, company_id, plant_id, status, description)
       VALUES ($1,$2,$3,'Tamamlandi','MRP teslim testi') RETURNING id, company_id`,
      [`MRP-TES-${Date.now().toString(36).slice(-8)}`, ornek.rows[0].company_id, ornek.rows[0].plant_id],
    );
    const cari = await pool.query(
      `SELECT id FROM partners WHERE company_id=$1 OR company_id IS NULL ORDER BY id LIMIT 1`,
      [runIns.rows[0].company_id],
    );
    if (!cari.rows[0]) return t.skip('cari yok');
    await pool.query(
      `INSERT INTO purchase_orders (order_no, partner_id, status, company_id, source_document_type, source_document_id)
       VALUES ($1,$2,'KismiTeslim',$3,'MRP',$4)`,
      [`MRP-K-${Date.now().toString(36).slice(-6)}`, cari.rows[0].id, runIns.rows[0].company_id, runIns.rows[0].id],
    );
    const post = await request(app, 'POST', `/mrp/calismalar/${runIns.rows[0].id}/iptal`, {
      headers: { 'X-Firma-Id': String(runIns.rows[0].company_id) },
    });
    assert.equal(post.status, 409, post.text);
    assert.equal(post.json.kod, 'MRP_IPTAL_BAGLI');
    const sonra = await pool.query(`SELECT status FROM mrp_runs WHERE id=$1`, [runIns.rows[0].id]);
    assert.equal(sonra.rows[0].status, 'Tamamlandi');
  });
});
