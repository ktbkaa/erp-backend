/**
 * Test veri temizliği yardımcısı: filigrandan sonra eklenen satırlar silinir (FK / kilit tetikleyicilerine
 * takılmadan), filigran öncesi kayıtlara dokunulmaz.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { buildPoolConfig } = require('../src/utils/dbConfig');
const { kur, _test } = require('./helpers/testVeriTemizligi');

kur();

describe('testVeriTemizligi', () => {
  let client;
  const sfx = Date.now().toString(36).toUpperCase();
  let onceki;

  before(async () => {
    client = new Client(buildPoolConfig());
    await client.connect();
    onceki = (await client.query(
      `INSERT INTO user_groups (group_code, group_name) VALUES ($1, 'Temizlik testi önceki') RETURNING id`,
      [`TSTTMZ-ON-${sfx}`],
    )).rows[0].id;
  });

  after(async () => {
    await client.query('DELETE FROM user_groups WHERE id = $1', [onceki]);
    await client.end();
  });

  it('filigrandan sonra eklenen satırlar silinir, önceki satır kalır', async () => {
    const filigran = await _test.filigranAl(client);
    const yeni = (await client.query(
      `INSERT INTO user_groups (group_code, group_name) VALUES ($1, 'Temizlik testi sonraki') RETURNING id`,
      [`TSTTMZ-SON-${sfx}`],
    )).rows[0].id;
    const silinen = await _test.temizlikTuru(client, filigran);
    assert.ok(silinen >= 1);
    const kalan = (await client.query('SELECT id FROM user_groups WHERE id = ANY($1::int[])', [[onceki, yeni]])).rows.map((r) => r.id);
    assert.deepEqual(kalan, [onceki]);
  });

  it('yeni kullanıcı ve firma ile birlikte id kolonsuz yetki satırları da silinir', async () => {
    const filigran = await _test.filigranAl(client);
    const firma = (await client.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1, 'Temizlik testi firması') RETURNING id`,
      [`TSTTMZ${sfx}`],
    )).rows[0].id;
    const kullanici = (await client.query(
      `INSERT INTO users (user_code, first_name, last_name) VALUES ($1, 'Temizlik', 'Testi') RETURNING id`,
      [`tsttmz-${sfx.toLowerCase()}`],
    )).rows[0].id;
    await client.query('INSERT INTO user_company_permissions (user_id, company_id) VALUES ($1, $2)', [kullanici, firma]);

    await _test.temizlikTuru(client, filigran);

    const f = await client.query('SELECT 1 FROM companies WHERE id = $1', [firma]);
    const u = await client.query('SELECT 1 FROM users WHERE id = $1', [kullanici]);
    const p = await client.query('SELECT 1 FROM user_company_permissions WHERE user_id = $1 OR company_id = $2', [kullanici, firma]);
    assert.equal(f.rowCount + u.rowCount + p.rowCount, 0);
  });
});
