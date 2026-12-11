const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { isLocalMachineRequest, isAuthRequired } = require('../src/middleware/authJwt');

const KEYS = ['NODE_ENV', 'ERP_AUTH_SOFT', 'ERP_AUTH_REQUIRED', 'ERP_AUTH_LOCAL_BYPASS'];

function fakeReq(remoteAddress, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { socket: { remoteAddress }, get: (h) => lower[String(h).toLowerCase()] };
}

describe('yerel makine kimlik muafiyeti', () => {
  let saved;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('loopback ve proxy başlığı yoksa yerel sayılır', () => {
    process.env.ERP_AUTH_LOCAL_BYPASS = '1';
    process.env.NODE_ENV = 'development';
    assert.equal(isLocalMachineRequest(fakeReq('127.0.0.1')), true);
    assert.equal(isLocalMachineRequest(fakeReq('::1')), true);
    assert.equal(isLocalMachineRequest(fakeReq('::ffff:127.0.0.1')), true);
  });

  it('uzak adres veya proxy başlığı varsa yerel sayılmaz', () => {
    assert.equal(isLocalMachineRequest(fakeReq('10.0.0.5')), false);
    assert.equal(isLocalMachineRequest(fakeReq('127.0.0.1', { 'X-Forwarded-For': '1.2.3.4' })), false);
    assert.equal(isLocalMachineRequest(fakeReq('127.0.0.1', { Forwarded: 'for=1.2.3.4' })), false);
    assert.equal(isLocalMachineRequest(null), false);
  });

  it('ERP_AUTH_LOCAL_BYPASS=0 muafiyeti kapatır', () => {
    process.env.ERP_AUTH_LOCAL_BYPASS = '0';
    assert.equal(isLocalMachineRequest(fakeReq('127.0.0.1')), false);
  });

  it('production ve ERP_AUTH_REQUIRED loopback olsa da zorunlu', async () => {
    process.env.NODE_ENV = 'production';
    assert.equal(await isAuthRequired(fakeReq('127.0.0.1')), true);
    delete process.env.NODE_ENV;
    process.env.ERP_AUTH_REQUIRED = 'true';
    assert.equal(await isAuthRequired(fakeReq('127.0.0.1')), true);
  });

  it('üretim dışında loopback istek zorunlu değil', async () => {
    process.env.ERP_AUTH_LOCAL_BYPASS = '1';
    process.env.NODE_ENV = 'development';
    assert.equal(await isAuthRequired(fakeReq('127.0.0.1')), false);
  });

  it('yerel muafiyet varsayılan olarak kapalıdır', () => {
    assert.equal(isLocalMachineRequest(fakeReq('127.0.0.1')), false);
  });
});
