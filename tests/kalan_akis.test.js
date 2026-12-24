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
    const prj = await pool.query(`SELECT id, status_id, project_name FROM projects ORDER BY id DESC LIMIT 1`);
    if (!prj.rows[0]) return t.skip('proje yok');
    const hedef = await pool.query(
      `SELECT id FROM prj_project_statuses WHERE id <> $1 AND COALESCE(is_active,TRUE)=TRUE ORDER BY id LIMIT 1`,
      [prj.rows[0].status_id],
    );
    if (!hedef.rows[0]) return t.skip('ikinci proje durumu yok');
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
    await request(app, 'POST', `/prj-projeler/${prj.rows[0].id}/durum`, {
      body: { status_id: prj.rows[0].status_id },
    });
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
    const run = await pool.query(
      `SELECT id, status, company_id FROM mrp_runs WHERE status IN ('Tamamlandi','Hata','Taslak') ORDER BY id DESC LIMIT 1`,
    );
    if (!run.rows[0]) return t.skip('iptal edilebilir MRP yok');
    const put = await request(app, 'PUT', `/mrp/calismalar/${run.rows[0].id}`, { body: { status: 'Iptal' } });
    assert.equal(put.status, 409, put.text);
    const post = await request(app, 'POST', `/mrp/calismalar/${run.rows[0].id}/iptal`, {
      headers: { 'X-Firma-Id': String(run.rows[0].company_id) },
    });
    assert.equal(post.status, 200, post.text);
    assert.equal(post.json.status, 'Iptal');
    await pool.query(`UPDATE mrp_runs SET status=$2 WHERE id=$1`, [run.rows[0].id, run.rows[0].status]);
  });
});
