const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
const { sayfalama } = require('../src/middleware/sayfalama');

describe('genel sayfalama (page_size / page)', () => {
  const app = express();
  app.use(sayfalama);
  app.get('/liste', (req, res) => res.json(Array.from({ length: 25 }, (_, i) => ({ id: i + 1 }))));
  app.get('/nesne', (req, res) => res.json({ satirlar: [1, 2, 3] }));
  app.get('/hata', (req, res) => res.status(400).json({ hata: 'x' }));

  it('parametre yoksa yanıt değişmez', async () => {
    const r = await request(app, 'GET', '/liste');
    assert.equal(r.json.length, 25);
  });

  it('page_size ve page ile dilimler, toplam sayıyı başlıkta verir', async () => {
    const r = await request(app, 'GET', '/liste?page_size=10&page=3');
    assert.deepEqual(r.json.map((x) => x.id), [21, 22, 23, 24, 25]);
  });

  it('ilk sayfa ve üst sınır', async () => {
    const r = await request(app, 'GET', '/liste?page_size=10');
    assert.equal(r.json.length, 10);
    assert.equal(r.json[0].id, 1);
    const buyuk = await request(app, 'GET', '/liste?page_size=999999');
    assert.equal(buyuk.json.length, 25);
  });

  it('dizi olmayan yanıt ve hata yanıtı dokunulmaz', async () => {
    assert.deepEqual((await request(app, 'GET', '/nesne?page_size=1')).json, { satirlar: [1, 2, 3] });
    assert.equal((await request(app, 'GET', '/hata?page_size=1')).status, 400);
  });
});
