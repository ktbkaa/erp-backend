const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ensureDemoUsers } = require('../src/bootstrap/ensureDemoUsers');

function fakePool(existing) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/^SELECT/i.test(sql.trim())) return { rows: existing ? [{ id: 1 }] : [] };
      return { rows: [] };
    },
  };
}

describe('demo users bootstrap', () => {
  it('SEED_DEMO_DATA yoksa kullanıcı yazmaz', async () => {
    const pool = fakePool(false);
    const r = await ensureDemoUsers(pool, { env: {} });
    assert.equal(r.skipped, true);
    assert.equal(pool.calls.length, 0);
  });

  it('canlıda bayrak olsa da kullanıcı yazmaz', async () => {
    const pool = fakePool(false);
    const r = await ensureDemoUsers(pool, { env: { SEED_DEMO_DATA: '1', NODE_ENV: 'production' } });
    assert.equal(r.reason, 'production');
    assert.equal(pool.calls.length, 0);
  });

  it('owner yoksa ADMIN grubunda parola hash ile oluşturur', async () => {
    const pool = fakePool(false);
    const r = await ensureDemoUsers(pool, { env: { SEED_DEMO_DATA: '1' } });
    assert.deepEqual(r.created, ['owner']);
    const ins = pool.calls.find((c) => /INSERT INTO users/i.test(c.sql));
    assert.ok(ins);
    assert.equal(ins.params[0], 'owner');
    assert.equal(ins.params[4], 'ADMIN');
    assert.notEqual(ins.params[5], 'Demo123!');
  });

  it('owner varsa dokunmaz', async () => {
    const pool = fakePool(true);
    const r = await ensureDemoUsers(pool, { env: { SEED_DEMO_DATA: '1' } });
    assert.equal(r.reason, 'exists');
    assert.ok(!pool.calls.some((c) => /INSERT|UPDATE/i.test(c.sql)));
  });
});
