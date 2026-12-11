const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bosAlanNull } = require('../src/middleware/bosAlanNull');
const { hataMetni, cevir } = require('../src/middleware/hataMetni');

describe('bosAlanNull', () => {
  it('tarih ve *_id alanlarında "" → null, diğer metinler korunur (satırlar dahil)', () => {
    const req = { body: { start_date: '', plant_id: '', name: '', approved_at: '', satirlar: [{ item_id: '', due_date: '', note: '' }] } };
    bosAlanNull(req, {}, () => {});
    assert.deepEqual(req.body, {
      start_date: null, plant_id: null, name: '', approved_at: null, satirlar: [{ item_id: null, due_date: null, note: '' }],
    });
  });
});

describe('hataMetni', () => {
  it('teknik zorunlu alan mesajını kullanıcı diline çevirir', () => {
    assert.equal(cevir('partner_id zorunlu.').hata, 'Cari zorunlu.');
    assert.equal(cevir('company_id, year_no, month_no zorunlu.').hata, 'Firma, Yıl, Ay zorunlu.');
    assert.equal(cevir('satirlar zorunlu.').hata, 'En az bir satır girin.');
    assert.equal(cevir('Vergi kodu zorunlu'), null);
  });

  it('yalnız hata yanıtlarında uygular, alanları korur', () => {
    let out = null;
    const res = { statusCode: 400, json(b) { out = b; return this; } };
    hataMetni({}, res, () => {});
    res.json({ hata: 'partner_id zorunlu.' });
    assert.deepEqual(out, { hata: 'Cari zorunlu.', alanlar: ['partner_id'] });
    res.statusCode = 200;
    res.json({ hata: 'partner_id zorunlu.' });
    assert.deepEqual(out, { hata: 'partner_id zorunlu.' });
  });
});
