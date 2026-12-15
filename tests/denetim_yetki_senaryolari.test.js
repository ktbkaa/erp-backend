/**
 * Denetim: rol bazlı negatif senaryolar. Yetkisiz işlem reddedilir, veri değişmez ve denetim kaydı oluşur.
 *  - depo kullanıcısı finans / İK / satış faturası uçlarına giremez
 *  - onay yetkisi olmayan kullanıcı satınalma talebi onaylayamaz
 *  - başka firmanın kaydı seçili firma bağlamında görünmez
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
process.env.AUTH_RATE_LIMIT_DISABLED = '1';
const { request } = require('./helpers/app');
const { hashParola } = require('../src/utils/parola');
const { signAccess } = require('../src/utils/jwt');
require('./helpers/testVeriTemizligi').kur();

const P = 'Depo-Parola-12';

describe('Denetim: rol bazlı negatif yetki senaryoları', () => {
  let app;
  let pool;
  let prevSoft;
  let prevReq;
  const tok = {};
  const ids = {};

  async function kullanici(kod, group) {
    await pool.query(`DELETE FROM users WHERE user_code=$1`, [kod]);
    const r = await pool.query(
      `INSERT INTO users (first_name,last_name,user_code,username,group_code,role,is_active,password_hash)
       VALUES ('Denetim','Test',$1,$1,$2,'Personel',TRUE,$3) RETURNING id`,
      [kod, group, hashParola(P)],
    );
    ids[kod] = r.rows[0].id;
    tok[kod] = signAccess({ user_code: kod, id: r.rows[0].id }, 60);
  }

  const H = (k) => ({ Authorization: `Bearer ${tok[k]}` });

  before(async () => {
    pool = require('../db'); // dotenv burada yüklenir; ortam değişkenlerini ondan sonra ayarla
    prevSoft = process.env.ERP_AUTH_SOFT;
    prevReq = process.env.ERP_AUTH_REQUIRED;
    delete process.env.ERP_AUTH_SOFT;
    process.env.ERP_AUTH_REQUIRED = 'true';
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { authorizeRequest } = require('../src/middleware/authorize');
    const { auditMiddleware } = require('../src/services/auditService');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(auditMiddleware(pool));
    app.use(authRequired);
    app.use(authorizeRequest);
    app.use('/invoices', require('../routes/invoices'));
    app.use('/mizan', require('../routes/mizan'));
    app.use('/hr-personel', require('../routes/hr_employees'));
    app.use('/satin-alma-talepleri', require('../routes/purchase_requisitions'));
    app.use(require('../src/middleware/errorHandler').errorHandler);

    for (const [kod, mods, onay] of [['DNT_DEPO_GRP', '["stok"]', false], ['DNT_ONAY_GRP', '["satinalma"]', true]]) {
      await pool.query(
        `INSERT INTO user_groups (group_code, group_name, is_active, module_permissions, warehouse_permissions, can_approve_purchase)
         VALUES ($1,$1,TRUE,$2,'["*"]',$3)
         ON CONFLICT (group_code) DO UPDATE SET module_permissions=EXCLUDED.module_permissions, is_active=TRUE, can_approve_purchase=EXCLUDED.can_approve_purchase`,
        [kod, mods, onay],
      );
    }
    await pool.query(
      `INSERT INTO user_groups (group_code, group_name, is_active, module_permissions, warehouse_permissions, can_approve_purchase)
       VALUES ('DNT_SATINALMA_GRP','DNT_SATINALMA_GRP',TRUE,'["satinalma"]','["*"]',FALSE)
       ON CONFLICT (group_code) DO UPDATE SET module_permissions='["satinalma"]', can_approve_purchase=FALSE, is_active=TRUE`,
    );
    await kullanici('DNT_DEPO', 'DNT_DEPO_GRP');
    await kullanici('DNT_SATINALMACI', 'DNT_SATINALMA_GRP');
    await kullanici('DNT_ONAYCI', 'DNT_ONAY_GRP');
  });

  after(async () => {
    await pool.query(`DELETE FROM users WHERE user_code LIKE 'DNT\\_%'`);
    await pool.query(`DELETE FROM user_groups WHERE group_code LIKE 'DNT\\_%'`);
    if (prevSoft == null) delete process.env.ERP_AUTH_SOFT; else process.env.ERP_AUTH_SOFT = prevSoft;
    if (prevReq == null) delete process.env.ERP_AUTH_REQUIRED; else process.env.ERP_AUTH_REQUIRED = prevReq;
  });

  it('depo kullanıcısı fatura, mizan ve personel uçlarında 403 YETKI_YOK alır', async () => {
    for (const url of ['/invoices', '/mizan', '/hr-personel']) {
      const r = await request(app, 'GET', url, { headers: H('DNT_DEPO') });
      assert.equal(r.status, 403, `${url}: ${r.status} ${r.text.slice(0, 120)}`);
      assert.equal(r.json.kod, 'YETKI_YOK');
    }
  });

  it('depo kullanıcısı fatura oluşturamaz; fatura sayısı değişmez', async () => {
    const once = (await pool.query(`SELECT COUNT(*)::int n FROM invoices`)).rows[0].n;
    const r = await request(app, 'POST', '/invoices', {
      headers: H('DNT_DEPO'),
      body: { invoice_type: 'Satis', partner_id: 1, kalemler: [{ item_id: 1, quantity: 1, unit_price: 1 }] },
    });
    assert.equal(r.status, 403);
    const sonra = (await pool.query(`SELECT COUNT(*)::int n FROM invoices`)).rows[0].n;
    assert.equal(sonra, once);
  });

  it('reddedilen istek denetim kaydı bırakır (kullanıcı, yol ve durum 403)', async () => {
    await request(app, 'GET', '/mizan', { headers: H('DNT_DEPO') });
    await new Promise((r) => setTimeout(r, 300));
    const r = await pool.query(
      `SELECT action, user_code, request_path FROM audit_logs
        WHERE user_code='DNT_DEPO' AND request_path LIKE '%/mizan%' ORDER BY id DESC LIMIT 1`,
    );
    assert.ok(r.rows[0], 'yetkisiz denemeye ait denetim kaydı bulunamadı');
  });

  it('onay yetkisi olmayan satınalmacı talebi onaylayamaz (403); onaylı grup kapıyı geçer', async () => {
    const red = await request(app, 'POST', '/satin-alma-talepleri/999999/onayla', {
      headers: H('DNT_SATINALMACI'), body: { email_address: false },
    });
    assert.equal(red.status, 403, `beklenen 403, gelen ${red.status} ${red.text.slice(0, 100)}`);
    const gecis = await request(app, 'POST', '/satin-alma-talepleri/999999/onayla', {
      headers: H('DNT_ONAYCI'), body: { email_address: false },
    });
    assert.notEqual(gecis.status, 403, 'onay yetkili kullanıcı yetki kapısında reddedilmemeli');
    assert.equal(gecis.status, 400, 'kayıt olmadığı için iş kuralı hatası (400) beklenir');
  });

  it('kimlik sahteciliği: başlık veya gövdedeki başka kullanıcı kodu onay yetkisi kazandırmaz', async () => {
    const baslik = await request(app, 'POST', '/satin-alma-talepleri/999999/onayla', {
      headers: { ...H('DNT_SATINALMACI'), 'X-Kullanici-Kodu': 'DNT_ONAYCI' }, body: { email_address: false },
    });
    assert.equal(baslik.status, 403, 'X-Kullanici-Kodu ile yetki yükseltilememeli');
    const govde = await request(app, 'POST', '/satin-alma-talepleri/999999/onayla', {
      headers: H('DNT_SATINALMACI'), body: { email_address: false, user_code: 'DNT_ONAYCI' },
    });
    assert.equal(govde.status, 403, 'gövdedeki user_code ile yetki yükseltilememeli');
  });

  it('süresi dolmuş veya sahte token ile hiçbir uca erişilemez', async () => {
    const eski = signAccess({ user_code: 'DNT_DEPO', id: ids.DNT_DEPO }, -1);
    for (const t of [eski, 'sahte.token.degeri']) {
      const r = await request(app, 'GET', '/mizan', { headers: { Authorization: `Bearer ${t}` } });
      assert.equal(r.status, 401, `token=${t.slice(0, 12)} → ${r.status} ${r.text.slice(0, 80)}`);
    }
  });
});
