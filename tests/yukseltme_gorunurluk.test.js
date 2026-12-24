/**
 * #167/#169 sonrası yükseltmede mevcut verinin görünür kalması:
 * - 171 migration’ı: eski (kesim öncesi) firma yetkisiz kullanıcılara profil firmaları,
 *   kesim sonrası kullanıcılar kısıtlı kalır; aktif yönetici yoksa tek kullanıcı yükseltilir.
 * - /auth/me firma_yetkileri companyContext ile aynı firma yöneticisi kuralını kullanır.
 * - demo:marvel owner’ı girişten önce hazırlar ve MARVEL’i kullanıcılara yetkilendirir.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';

const pool = require('../db');
const { createApp, request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

const MIGRATION = fs.readFileSync(
  path.join(__dirname, '..', 'db', 'migrations', '171_firma_yetki_yukseltme_onarimi.sql'),
  'utf8'
);
const TAG = `YG${Date.now().toString(36).toUpperCase()}`;

async function insertCompany(client, suffix, { profile, createdAt }) {
  const r = await client.query(
    `INSERT INTO companies (company_code, company_name, is_profile, created_at)
     VALUES ($1, $2, $3, ${createdAt}) RETURNING id`,
    [`${TAG}${suffix}`, `${TAG} ${suffix}`, profile]
  );
  return r.rows[0].id;
}

async function insertUser(client, suffix, { createdAt, group = null, role = 'Personel' }) {
  const r = await client.query(
    `INSERT INTO users (first_name, last_name, user_code, username, role, group_code, is_active, created_at)
     VALUES ('Yuk', 'Test', $1, $1, $2, $3, TRUE, ${createdAt}) RETURNING id`,
    [`${TAG}_${suffix}`, role, group]
  );
  return r.rows[0].id;
}

async function companyIdsOf(client, userId) {
  const r = await client.query(
    `SELECT company_id FROM user_company_permissions WHERE user_id = $1 ORDER BY company_id`,
    [userId]
  );
  return r.rows.map((x) => Number(x.company_id));
}

async function inRolledBackTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

describe('171 migration — yükseltme firma yetkisi onarımı', () => {
  it('kesim öncesi yetkisiz kullanıcı profil firmalarını alır; kısıtlı ve yeni kullanıcı değişmez', async () => {
    await inRolledBackTx(async (client) => {
      const past = `TIMESTAMP '2000-01-01'`;
      const future = `CURRENT_TIMESTAMP + INTERVAL '1 hour'`;
      const profil = await insertCompany(client, 'P', { profile: true, createdAt: past });
      const profilDegil = await insertCompany(client, 'N', { profile: false, createdAt: past });
      const yeniProfil = await insertCompany(client, 'Y', { profile: true, createdAt: future });

      const eski = await insertUser(client, 'ESKI', { createdAt: past });
      const kisitli = await insertUser(client, 'KISITLI', { createdAt: past });
      await client.query(
        `INSERT INTO user_company_permissions (user_id, company_id) VALUES ($1, $2)`,
        [kisitli, profilDegil]
      );
      const yeni = await insertUser(client, 'YENI', { createdAt: future });
      const yonetici = await insertUser(client, 'ADM', { createdAt: past, group: 'ADMIN' });

      await client.query(MIGRATION);

      const eskiFirmalar = await companyIdsOf(client, eski);
      assert.ok(eskiFirmalar.includes(profil), 'eski kullanıcı profil firmasını görmeli');
      assert.ok(!eskiFirmalar.includes(profilDegil), 'profil olmayan firma eklenmez');
      assert.ok(!eskiFirmalar.includes(yeniProfil), 'kesim sonrası firma eklenmez');
      const profiller = await client.query(
        `SELECT c.id FROM companies c
         WHERE COALESCE(c.is_profile, FALSE)
           AND c.created_at <= COALESCE(
             (SELECT applied_at FROM schema_migrations WHERE filename = '120_firma_yetki_gecis.sql'),
             CURRENT_TIMESTAMP)`
      );
      for (const { id } of profiller.rows) assert.ok(eskiFirmalar.includes(Number(id)));

      assert.deepEqual(await companyIdsOf(client, kisitli), [profilDegil], 'açık kısıt korunur');
      assert.deepEqual(await companyIdsOf(client, yeni), [], 'yükseltme sonrası kullanıcı kısıtlı kalır');
      assert.deepEqual(await companyIdsOf(client, yonetici), [], 'yönetici satıra ihtiyaç duymaz');
    });
  });

  it('aktif yönetici varken kimse yükseltilmez', async () => {
    await inRolledBackTx(async (client) => {
      await insertUser(client, 'ADM2', { createdAt: `TIMESTAMP '2000-01-01'`, group: 'ADMIN' });
      const tam = await insertUser(client, 'TAM', { createdAt: `TIMESTAMP '1990-01-01'` });
      await client.query(MIGRATION);
      const r = await client.query(`SELECT group_code, role FROM users WHERE id = $1`, [tam]);
      assert.equal(r.rows[0].group_code, null);
      assert.equal(r.rows[0].role, 'Personel');
    });
  });

  it('aktif yönetici yoksa en eski tam yetkili kullanıcı ADMIN olur (yalnız biri)', async () => {
    await inRolledBackTx(async (client) => {
      await client.query(
        `UPDATE users SET is_active = FALSE
         WHERE UPPER(COALESCE(group_code, '')) = 'ADMIN'
            OR LOWER(COALESCE(role, '')) IN ('yonetici', 'admin', 'administrator')`
      );
      const ilk = await insertUser(client, 'ILK', { createdAt: `TIMESTAMP '1990-01-01'` });
      const ikinci = await insertUser(client, 'IKINCI', { createdAt: `TIMESTAMP '1990-01-02'` });
      await client.query(MIGRATION);
      const r = await client.query(
        `SELECT id, group_code FROM users WHERE id = ANY($1::int[]) ORDER BY id`,
        [[ilk, ikinci]]
      );
      const byId = Object.fromEntries(r.rows.map((x) => [x.id, x.group_code]));
      assert.equal(byId[ilk], 'ADMIN');
      assert.equal(byId[ikinci], null);
    });
  });
});

describe('/auth/me firma_yetkileri — companyContext ile aynı kural', () => {
  let userId;
  let firmaId;
  const code = `${TAG}_ME`;

  before(async () => {
    firmaId = (await pool.query(
      `INSERT INTO companies (company_code, company_name, is_profile) VALUES ($1, $1, TRUE) RETURNING id`,
      [`${TAG}ME`]
    )).rows[0].id;
    userId = (await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, username, role, group_code, is_active)
       VALUES ('Me', 'Test', $1, $1, 'Personel', 'ADMIN', TRUE) RETURNING id`,
      [code]
    )).rows[0].id;
    await pool.query(
      `INSERT INTO user_company_permissions (user_id, company_id) VALUES ($1, $2)`,
      [userId, firmaId]
    );
  });

  after(async () => {
    delete process.env.FIRMA_ADMIN_TUM_FIRMALAR;
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId]).catch(() => {});
    await pool.query(`DELETE FROM companies WHERE id = $1`, [firmaId]).catch(() => {});
  });

  it('yönetici tüm profil firmalarını görür', async () => {
    const res = await request(createApp().app, 'GET', '/auth/me', { headers: { 'X-Kullanici-Kodu': code } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const profiller = await pool.query(`SELECT COUNT(*)::int AS n FROM companies WHERE COALESCE(is_profile, TRUE)`);
    assert.equal(res.json.firma_yetkileri.length, profiller.rows[0].n);
  });

  it('FIRMA_ADMIN_TUM_FIRMALAR=0 iken yönetici yalnız yetkili firmalarını görür', async () => {
    process.env.FIRMA_ADMIN_TUM_FIRMALAR = '0';
    try {
      const res = await request(createApp().app, 'GET', '/auth/me', { headers: { 'X-Kullanici-Kodu': code } });
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.deepEqual(res.json.firma_yetkileri.map((f) => Number(f.company_id)), [firmaId]);
    } finally {
      delete process.env.FIRMA_ADMIN_TUM_FIRMALAR;
    }
  });
});

describe('demo:marvel — kimlik ve firma yetkisi', () => {
  it('owner girişten önce hazırlanır (AUTH_ZORUNLU=Evet varsayılanında 401 zinciri olmaz)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'demo-metal-marvel-sim.js'), 'utf8');
    const iUser = src.indexOf('await ensureOwnerUser()');
    const iLogin = src.indexOf('await ensureOwnerLogin()');
    assert.ok(iUser > 0 && iLogin > iUser, 'ensureOwnerUser → ensureOwnerLogin sırası');
    assert.match(src, /process\.exit\(summary\.errors\.length \? 1 : 0\)/);
  });

  it('grantMarvelToUsers tüm aktif kullanıcılara; MARVEL_YETKI_TUM_KULLANICILAR=0 iken yalnız owner/admin/tester', async () => {
    const { grantMarvelToUsers } = require('../scripts/lib/marvel-org');
    const firma = (await pool.query(
      `INSERT INTO companies (company_code, company_name, is_profile) VALUES ($1, $1, TRUE) RETURNING id`,
      [`${TAG}MV`]
    )).rows[0].id;
    const aktif = (await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, username, is_active)
       VALUES ('Mv', 'Aktif', $1, $1, TRUE) RETURNING id`, [`${TAG}_MVA`]
    )).rows[0].id;
    const pasif = (await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, username, is_active)
       VALUES ('Mv', 'Pasif', $1, $1, FALSE) RETURNING id`, [`${TAG}_MVP`]
    )).rows[0].id;
    const prev = process.env.MARVEL_YETKI_TUM_KULLANICILAR;
    try {
      process.env.MARVEL_YETKI_TUM_KULLANICILAR = '0';
      await grantMarvelToUsers(pool, firma);
      assert.deepEqual(await companyIdsOf(pool, aktif), []);

      delete process.env.MARVEL_YETKI_TUM_KULLANICILAR;
      await grantMarvelToUsers(pool, firma);
      assert.deepEqual(await companyIdsOf(pool, aktif), [firma]);
      assert.deepEqual(await companyIdsOf(pool, pasif), []);
    } finally {
      if (prev == null) delete process.env.MARVEL_YETKI_TUM_KULLANICILAR;
      else process.env.MARVEL_YETKI_TUM_KULLANICILAR = prev;
      await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [[aktif, pasif]]).catch(() => {});
      await pool.query(`DELETE FROM companies WHERE id = $1`, [firma]).catch(() => {});
    }
  });
});
