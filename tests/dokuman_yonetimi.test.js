'use strict';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { createApp, request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('doküman yönetimi', () => {
  let app;
  let pool;
  let company;
  let other;
  const stamp = Date.now().toString().slice(-6);
  const ctx = {};

  before(async () => {
    ({ app, pool } = createApp());
    const companies = await pool.query('SELECT id, company_code FROM companies ORDER BY id LIMIT 2');
    company = companies.rows[0];
    other = companies.rows[1] || companies.rows[0];
  });

  function headers(id = company.id) {
    return { 'x-firma-id': String(id) };
  }
  function post(url, body, extra = {}) {
    return request(app, 'POST', url, { body, headers: { ...headers(), ...extra } });
  }
  function b64(buf) {
    return Buffer.from(buf).toString('base64');
  }

  async function pdfWith(text) {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([400, 200]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText(text, { x: 20, y: 120, size: 14, font });
    return Buffer.from(await pdf.save());
  }

  it('tip, etiket, yükleme, numara, hash, detay ve indirme', async () => {
    const typ = await post('/api/dokuman-tipleri', {
      tip_kodu: `T${stamp}`, aciklama: 'TEST tip', numara_oneki: `TT${stamp}`, varsayilan_onay_tipi: 'ONAYSIZ',
    });
    assert.equal(typ.status, 201, JSON.stringify(typ.json));
    ctx.typeId = typ.json.id;
    ctx.typeCode = typ.json.tip_kodu;
    const tag = await post('/api/dokuman-etiketleri', {
      etiket_kodu: `sozlesme_${stamp}`, etiket_adi: 'Sözleşme numarası', veri_tipi: 'YAZI',
    });
    assert.equal(tag.status, 201, JSON.stringify(tag.json));
    const bind = await post('/api/dokuman-tipi-etiketleri', {
      dokuman_tipi_id: ctx.typeId, etiket_id: tag.json.id, sira_no: 1, zorunlu_mu: true,
    });
    assert.equal(bind.status, 201, JSON.stringify(bind.json));
    const missing = await post('/api/dokumanlar', {
      dokuman_tipi: ctx.typeCode, dosya_adi: 'eksik.txt', icerik_base64: b64('zorunlu etiket yok'),
    });
    assert.equal(missing.status, 400);

    const created = await post('/api/dokumanlar', {
      dokuman_tipi: ctx.typeCode,
      dosya_adi: `sozlesme-${stamp}.txt`,
      icerik_base64: b64(`TEST belge ${stamp} içerik`),
      mime_tipi: 'text/plain',
      aciklama: 'TEST yükleme',
      hashtags: 'test,sozlesme',
      etiket_degerleri: { [`sozlesme_${stamp}`]: `SZ-${stamp}` },
      gecerlilik_bitis_tarihi: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
      uyari_gun_sayisi: 15,
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.match(created.json.dokuman_no, new RegExp(`^TT${stamp}-\\d{8}$`));
    assert.equal(String(created.json.hashcode).length, 64);
    assert.equal(created.json.dosya_yolu, undefined);
    ctx.docId = created.json.id;
    ctx.docNo = created.json.dokuman_no;

    const detail = await request(app, 'GET', `/api/dokumanlar/${ctx.docId}`, { headers: headers() });
    assert.equal(detail.status, 200, JSON.stringify(detail.json));
    assert.equal(detail.json.dokuman_no, ctx.docNo);
    assert.ok(Array.isArray(detail.json.revizyonlar));

    const down = await request(app, 'GET', `/api/dokumanlar/${ctx.docId}/indir`, { headers: headers() });
    assert.equal(down.status, 200, down.text);
    assert.match(down.text, /TEST belge/);
    const preview = await request(app, 'GET', `/api/dokumanlar/${ctx.docId}/indir?onizleme=1`, { headers: headers() });
    assert.equal(preview.status, 200);
    const signed = await request(app, 'GET', `/api/dokumanlar/${ctx.docId}/imzali-url`, { headers: headers() });
    assert.equal(signed.status, 200, JSON.stringify(signed.json));
    assert.match(signed.json.url, /imza=/);
  });

  it('mükerrer dosya 409 döner ve zorla yükleme kayıtları korur', async () => {
    const payload = {
      dokuman_tipi: 'GEN',
      dosya_adi: `dup-${stamp}.txt`,
      icerik_base64: b64(`duplicate-${stamp}`),
      aciklama: 'TEST mükerrer',
    };
    const first = await post('/api/dokumanlar', payload);
    assert.equal(first.status, 201, JSON.stringify(first.json));
    const second = await post('/api/dokumanlar', payload);
    assert.equal(second.status, 409, JSON.stringify(second.json));
    assert.equal(second.json.dokuman_no, first.json.dokuman_no);
    const forced = await post('/api/dokumanlar', { ...payload, zorla_yukle: true });
    assert.equal(forced.status, 201, JSON.stringify(forced.json));
    assert.notEqual(forced.json.id, first.json.id);
    const still = await request(app, 'GET', `/api/dokumanlar/${first.json.id}`, { headers: headers() });
    assert.equal(still.status, 200);
  });

  it('revizyon kilidi, onay, ret ve yayın', async () => {
    const created = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `rev-${stamp}.txt`, icerik_base64: b64(`rev-base-${stamp}`),
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const locked = await post(`/api/dokumanlar/${created.json.id}/kilit`, { islem: 'al' });
    assert.equal(locked.status, 200, JSON.stringify(locked.json));
    const user = await pool.query(`SELECT id FROM users WHERE user_code='owner' LIMIT 1`);
    const rev = await post(`/api/dokumanlar/${created.json.id}/revizyonlar`, {
      dosya_adi: `rev-${stamp}-2.txt`,
      icerik_base64: b64(`rev-next-${stamp}`),
      revizyon_aciklamasi: 'TEST revizyon',
      onay_tipi: 'HEPSI',
      onayci_idler: user.rows[0] ? [user.rows[0].id] : [],
    });
    assert.equal(rev.status, 201, JSON.stringify(rev.json));
    if (user.rows[0]) {
      const decided = await post(`/api/dokumanlar/${created.json.id}/revizyonlar/${rev.json.id}/karar`, {
        karar: 'ONAYLA', yorum: 'uygun', kullanici_id: user.rows[0].id,
      });
      assert.equal(decided.status, 200, JSON.stringify(decided.json));
      const again = await post(`/api/dokumanlar/${created.json.id}/revizyonlar/${rev.json.id}/karar`, {
        karar: 'ONAYLA', kullanici_id: user.rows[0].id,
      });
      assert.equal(again.status, 409);
    } else {
      const pub = await request(app, 'PATCH', `/api/dokumanlar/${created.json.id}/revizyonlar/${rev.json.id}/gecerli-yap`, { headers: headers(), body: {} });
      assert.equal(pub.status, 200, JSON.stringify(pub.json));
    }
    const detail = await request(app, 'GET', `/api/dokumanlar/${created.json.id}`, { headers: headers() });
    assert.equal(detail.json.aktif_revizyon_no, rev.json.revizyon_no);
    assert.equal(detail.json.uzerine_alan_kullanici_id, null);

    const rejectedDoc = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `ret-${stamp}.txt`, icerik_base64: b64(`ret-base-${stamp}`),
    });
    const rev2 = await post(`/api/dokumanlar/${rejectedDoc.json.id}/revizyonlar`, {
      dosya_adi: `ret-${stamp}-2.txt`, icerik_base64: b64(`ret-next-${stamp}`),
      onay_tipi: 'HEPSI', onayci_idler: user.rows[0] ? [user.rows[0].id] : [],
    });
    if (user.rows[0]) {
      const rej = await post(`/api/dokumanlar/${rejectedDoc.json.id}/revizyonlar/${rev2.json.id}/karar`, {
        karar: 'REDDET', yorum: 'eksik', kullanici_id: user.rows[0].id,
      });
      assert.equal(rej.status, 200, JSON.stringify(rej.json));
      assert.equal(rej.json.sonuc, 'REDDEDILDI');
    }
  });

  it('dış paylaşım süre, şifre, limit, iptal ve log', async () => {
    const created = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `pay-${stamp}.txt`, icerik_base64: b64(`paylas-${stamp}`),
    });
    const share = await post(`/api/dokumanlar/${created.json.id}/paylasim-linki`, {
      sifre: 'Gizli123', sadece_goruntule: false, maksimum_erisim_sayisi: 2,
      son_gecerlilik_tarihi: new Date(Date.now() + 3600000).toISOString(),
    });
    assert.equal(share.status, 201, JSON.stringify(share.json));
    assert.ok(share.json.token);
    const stored = await pool.query('SELECT token FROM dokuman_paylasim_linkleri WHERE id=$1', [share.json.id]);
    assert.notEqual(stored.rows[0].token, share.json.token);

    const noPass = await request(app, 'GET', `/api/public/dokuman/${share.json.token}`);
    assert.equal(noPass.status, 401);
    const ok = await request(app, 'POST', `/api/public/dokuman/${share.json.token}`, { body: { sifre: 'Gizli123' } });
    assert.equal(ok.status, 200, ok.text);
    const second = await request(app, 'POST', `/api/public/dokuman/${share.json.token}`, { body: { sifre: 'Gizli123', indir: true } });
    assert.equal(second.status, 200, second.text);
    const limited = await request(app, 'POST', `/api/public/dokuman/${share.json.token}`, { body: { sifre: 'Gizli123' } });
    assert.equal(limited.status, 429);

    const expired = await post(`/api/dokumanlar/${created.json.id}/paylasim-linki`, {
      son_gecerlilik_tarihi: new Date(Date.now() - 1000).toISOString(), sadece_goruntule: true,
    });
    const expiredGet = await request(app, 'GET', `/api/public/dokuman/${expired.json.token}`);
    assert.equal(expiredGet.status, 410);

    const revocable = await post(`/api/dokumanlar/${created.json.id}/paylasim-linki`, { sadece_goruntule: true });
    const revoked = await request(app, 'DELETE', `/api/dokumanlar/paylasim-linki/${revocable.json.id}`, { headers: headers() });
    assert.equal(revoked.status, 200);
    const after = await request(app, 'GET', `/api/public/dokuman/${revocable.json.token}`);
    assert.equal(after.status, 404);
    const logs = await pool.query('SELECT * FROM dokuman_paylasim_loglari WHERE paylasim_link_id=$1', [share.json.id]);
    assert.ok(logs.rows.length >= 1);
  });

  it('cari ve bakım bağlantısı, üst kayıt ve ilişki kaldırma', async () => {
    const partner = await pool.query('SELECT id, partner_code, company_id FROM partners WHERE company_id=$1 AND partner_code IS NOT NULL ORDER BY id LIMIT 1', [company.id]);
    const created = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `cari-${stamp}.txt`, icerik_base64: b64(`cari-belge-${stamp}`),
      kaynak_modul: partner.rows[0] ? 'CARI' : undefined,
      kaynak_id: partner.rows[0]?.id,
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    if (partner.rows[0]) {
      const listed = await request(app, 'GET', `/api/dokuman-baglantilari/CARI/${encodeURIComponent(partner.rows[0].partner_code)}`, { headers: headers() });
      assert.equal(listed.status, 200, JSON.stringify(listed.json));
      assert.ok(listed.json.some((d) => d.id === created.json.id));
      const central = await request(app, 'GET', `/api/dokumanlar?dokuman_no=${created.json.dokuman_no}`, { headers: headers() });
      assert.ok(central.json.some((d) => d.id === created.json.id));
    }

    const order = await pool.query('SELECT id, order_no, equipment_id, location_id FROM maintenance_orders WHERE company_id=$1 ORDER BY id DESC LIMIT 1', [company.id]);
    if (order.rows[0]) {
      const mnt = await post('/api/dokumanlar', {
        dokuman_tipi: 'GEN', dosya_adi: `bakim-${stamp}.txt`, icerik_base64: b64(`bakim-belge-${stamp}`),
        kaynak_modul: 'BAKIM_EMRI', kaynak_id: order.rows[0].id,
      });
      assert.equal(mnt.status, 201, JSON.stringify(mnt.json));
      if (order.rows[0].equipment_id) {
        const eq = await pool.query('SELECT equipment_code FROM mnt_equipment WHERE id=$1', [order.rows[0].equipment_id]);
        if (eq.rows[0]) {
          await post('/api/dokumanlar', {
            dokuman_tipi: 'GEN', dosya_adi: `ekipman-${stamp}.txt`, icerik_base64: b64(`ekipman-belge-${stamp}`),
            kaynak_modul: 'EKIPMAN', kaynak_id: order.rows[0].equipment_id,
          });
        }
      }
      const withParents = await request(app, 'GET', `/api/dokuman-baglantilari/BAKIM_EMRI/${encodeURIComponent(order.rows[0].order_no)}?ust_baglilari_getir=true`, { headers: headers() });
      assert.equal(withParents.status, 200, JSON.stringify(withParents.json));
      assert.ok(withParents.json.some((d) => d.id === mnt.json.id));
    }

    const otherDoc = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `rel-${stamp}.txt`, icerik_base64: b64(`rel-${stamp}`),
    });
    const rel = await post(`/api/dokumanlar/${created.json.id}/iliskili-dokumanlar`, { iliskili_dokuman_id: otherDoc.json.id });
    assert.equal(rel.status, 201, JSON.stringify(rel.json));
    const removed = await request(app, 'DELETE', `/api/dokumanlar/${created.json.id}/iliskili-dokumanlar/${otherDoc.json.id}`, { headers: headers() });
    assert.equal(removed.status, 200);
    assert.equal(removed.json.dokuman_duruyor, true);
    const kept = await request(app, 'GET', `/api/dokumanlar/${otherDoc.json.id}`, { headers: headers() });
    assert.equal(kept.status, 200);
  });

  it('firma izolasyonu ve yetkisiz işlem', async () => {
    const created = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `iso-${stamp}.txt`, icerik_base64: b64(`iso-${stamp}`),
    });
    const foreign = await request(app, 'GET', `/api/dokumanlar/${created.json.id}`, { headers: headers(other.id) });
    if (other.id !== company.id) assert.equal(foreign.status, 404);

    const group = `DOCX${stamp}`;
    await pool.query(
      `INSERT INTO user_groups (group_code, group_name, module_permissions, is_active) VALUES ($1,$2,$3,true)`,
      [group, 'Doküman yok', '["stok"]'],
    );
    const user = await pool.query(
      `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active)
       VALUES ($1,$1,'Yetkisiz','Doc','Kullanici',$2,true) RETURNING user_code`,
      [`docx${stamp}`, group],
    );
    for (const [method, url] of [
      ['GET', `/api/dokumanlar/${created.json.id}/indir`],
      ['DELETE', `/api/dokumanlar/${created.json.id}`],
      ['POST', `/api/dokumanlar/${created.json.id}/paylasim-linki`],
      ['POST', `/api/dokumanlar/${created.json.id}/revizyonlar`],
    ]) {
      const res = await request(app, method, url, {
        headers: { 'x-kullanici-kodu': user.rows[0].user_code, ...headers() },
        body: method === 'GET' || method === 'DELETE' ? undefined : { dosya_adi: 'x.txt', icerik_base64: b64('x') },
      });
      assert.equal(res.status, 403, `${method} ${url} ${res.status} ${JSON.stringify(res.json)}`);
    }
  });

  it('yaşam döngüsü, çöp kutusu, geri alma ve saklama engeli', async () => {
    const created = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `life-${stamp}.txt`, icerik_base64: b64(`life-${stamp}`),
      gecerlilik_bitis_tarihi: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
      uyari_gun_sayisi: 10,
      saklama_bitis_tarihi: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const notes = await request(app, 'GET', '/api/dokuman-bildirimleri', { headers: headers() });
    assert.equal(notes.status, 200, JSON.stringify(notes.json));
    assert.ok(notes.json.yaklasan.some((n) => n.dokuman_id === created.json.id));
    const again = await request(app, 'GET', '/api/dokuman-bildirimleri', { headers: headers() });
    const count = again.json.yaklasan.filter((n) => n.dokuman_id === created.json.id).length;
    assert.equal(count, 1);

    await pool.query(
      `UPDATE dokumanlar SET arsivlendi_mi=true, arsiv_bitis_tarihi=CURRENT_DATE - 1 WHERE id=$1`,
      [created.json.id],
    );
    const lifecycle = require('../src/services/lifecycleService');
    await lifecycle.runLifecycle(company.id);
    const archived = await pool.query('SELECT arsivlendi_mi FROM dokumanlar WHERE id=$1', [created.json.id]);
    assert.equal(archived.rows[0].arsivlendi_mi, false);

    const trashed = await request(app, 'DELETE', `/api/dokumanlar/${created.json.id}`, { headers: headers() });
    assert.equal(trashed.status, 200, JSON.stringify(trashed.json));
    const bin = await request(app, 'GET', '/api/dokumanlar?durum=COP_KUTUSU', { headers: headers() });
    assert.ok(bin.json.some((d) => d.id === created.json.id));
    const restored = await post(`/api/dokumanlar/${created.json.id}/geri-al`, {});
    assert.equal(restored.status, 200);
    const blocked = await request(app, 'DELETE', `/api/dokumanlar/${created.json.id}/kalici`, { headers: headers() });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.kod, 'SAKLAMA');

    const folder = await post('/api/dokuman-klasorleri', { klasor_adi: `TEST klasor ${stamp}`, klasor_tipi: 'GENEL' });
    assert.equal(folder.status, 201, JSON.stringify(folder.json));
    await pool.query(
      'INSERT INTO dokuman_klasor_iliskileri (dokuman_id, klasor_id, kullanici_id) VALUES ($1,$2,NULL)',
      [created.json.id, folder.json.id],
    );
    const detached = await request(app, 'DELETE', `/api/dokumanlar/${created.json.id}/klasor/${folder.json.id}`, { headers: headers() });
    assert.equal(detached.status, 200);
    assert.equal(detached.json.dokuman_duruyor, true);
    const delFolder = await request(app, 'DELETE', `/api/dokuman-klasorleri/${folder.json.id}`, { headers: headers() });
    assert.equal(delFolder.status, 200);
    const still = await request(app, 'GET', `/api/dokumanlar/${created.json.id}`, { headers: headers() });
    assert.equal(still.status, 200);
  });

  it('PDF, DOCX, görsel, arama ve Türkçe metin', async () => {
    const pdf = await pdfWith(`Kalibrasyon ${stamp} ${Date.now()}`);
    const pdfDoc = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `kalibrasyon-${stamp}.pdf`, icerik_base64: b64(pdf), mime_tipi: 'application/pdf',
      aciklama: 'TEST pdf', etiket_degerleri: {},
    });
    assert.equal(pdfDoc.status, 201, JSON.stringify(pdfDoc.json));
    const pdfRow = await pool.query('SELECT cikarilan_metin, ocr_durumu FROM dokumanlar WHERE id=$1', [pdfDoc.json.id]);
    assert.equal(pdfRow.rows[0].ocr_durumu, 'TAMAM');
    assert.match(String(pdfRow.rows[0].cikarilan_metin || ''), /Kalibrasyon|kalibrasyon/i);

    const txt = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `turkce-${stamp}.txt`, icerik_base64: b64(`Şişli ölçüm raporu ğüşıöç ${stamp}`),
      aciklama: 'Türkçe arama', hashtags: 'ölçüm',
    });
    assert.equal(txt.status, 201, JSON.stringify(txt.json));
    const byNo = await request(app, 'GET', `/api/dokumanlar?q=${encodeURIComponent(txt.json.dokuman_no)}`, { headers: headers() });
    assert.ok(byNo.json.some((d) => d.id === txt.json.id));
    const byTag = await request(app, 'GET', `/api/dokumanlar?etiket=${encodeURIComponent('ölçüm')}`, { headers: headers() });
    assert.ok(byTag.json.some((d) => d.id === txt.json.id));
    const byWord = await request(app, 'GET', `/api/dokumanlar?q=${encodeURIComponent('Şişli')}`, { headers: headers() });
    assert.ok(byWord.json.some((d) => d.id === txt.json.id), JSON.stringify(byWord.json.slice(0, 3)));

    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
    const img = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `gorsel-${stamp}.png`, icerik_base64: b64(Buffer.concat([png, Buffer.from(String(Date.now()))])), mime_tipi: 'image/png',
    });
    assert.equal(img.status, 201, JSON.stringify(img.json));
    assert.ok(['TAMAM', 'HATA', 'ATLANDI'].includes(img.json.ocr_durumu));

    const docx = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: `metin-${stamp}.docx`,
      icerik_base64: b64(Buffer.from(`PK\u0003\u0004docx-${Date.now()}`)),
      mime_tipi: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    assert.equal(docx.status, 201, JSON.stringify(docx.json));
    const kept = await request(app, 'GET', `/api/dokumanlar/${docx.json.id}`, { headers: headers() });
    assert.equal(kept.status, 200);
  });

  it('politika değişikliği ve tehlikeli dosya reddedilir', async () => {
    const locked = await request(app, 'PATCH', `/api/dokuman-tipleri/${ctx.typeId}`, {
      headers: headers(),
      body: { sifreleme_modu: 'SIFRELENMELI' },
    });
    assert.equal(locked.status, 409);
    const exe = await post('/api/dokumanlar', {
      dokuman_tipi: 'GEN', dosya_adi: 'virus.exe', icerik_base64: b64('MZ executable'),
    });
    assert.equal(exe.status, 400);
  });
});
