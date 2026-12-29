require('./helpers/testVeriTemizligi').kur();
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createApp, request } = require('./helpers/app');
const pool = require('../db');
const { PANO_KODLARI } = require('../src/services/raporlar/pano');
const { extractSpaModules } = require('./helpers/spaModules');

describe('ERP rapor panoları', () => {
  let app;
  let firmaId;
  let marvelId;
  let gidaId;

  before(async () => {
    ({ app } = createApp());
    const r = await pool.query(`SELECT id, company_code FROM companies WHERE company_code IN ('GIDA','MARVEL','DOKUM')`);
    const by = Object.fromEntries(r.rows.map((x) => [x.company_code, x.id]));
    gidaId = by.GIDA;
    marvelId = by.MARVEL;
    firmaId = by.DOKUM || by.MARVEL || by.GIDA || (await pool.query(`SELECT id FROM companies ORDER BY id LIMIT 1`)).rows[0]?.id;
  });

  it('pano kodları KPI, en az iki grafik ve iki özet liste döner', async () => {
    assert.ok(firmaId, 'firma yok');
    const hatalar = [];
    for (const kod of PANO_KODLARI) {
      const res = await request(app, 'GET', `/raporlar/${kod}/pano`, {
        headers: { 'X-Firma-Id': String(firmaId) },
      });
      if (res.status !== 200 || !res.json || Array.isArray(res.json)) {
        hatalar.push(`${kod} ${res.status} ${JSON.stringify(res.json).slice(0, 160)}`);
        continue;
      }
      if (!Array.isArray(res.json.grafikler) || res.json.grafikler.length < 2) {
        hatalar.push(`${kod} grafik ${res.json.grafikler?.length}`);
      }
      if (!Array.isArray(res.json.listeler) || res.json.listeler.length < 2) {
        hatalar.push(`${kod} liste ${res.json.listeler?.length}`);
      }
      if (!Array.isArray(res.json.kpis)) hatalar.push(`${kod} kpi yok`);
    }
    if (gidaId) {
      const sa = await request(app, 'GET', '/raporlar/acik-sa-siparis/pano', {
        headers: { 'X-Firma-Id': String(gidaId) },
      });
      const ted = (sa.json.grafikler || []).find((g) => g.id === 'ted');
      if (sa.status !== 200 || !ted || !Array.isArray(ted.seri)) {
        hatalar.push('acik-sa-siparis GIDA tedarikçi kalan grafiği yok');
      } else {
        const kalan = await pool.query(
          `SELECT COALESCE(SUM(GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0)),0)::numeric AS kalan
             FROM purchase_orders s
             JOIN purchase_order_lines l ON l.purchase_order_id = s.id
            WHERE COALESCE(s.is_deleted,FALSE)=FALSE
              AND s.status NOT IN ('Iptal','İptal','Kapali','Tamamlandi')
              AND s.company_id = $1`,
          [gidaId],
        );
        if (Number(kalan.rows[0].kalan) > 0 && !(ted.seri || []).some((s) => Number(s.deger) > 0)) {
          hatalar.push('acik-sa-siparis GIDA tedarikçi kalan grafiği boş');
        }
      }
    }
    assert.deepEqual(hatalar, []);
  });

  it('liste uçları dizi kalır; satış kalemleri ve bütçe bölümleri katalogdadır', async () => {
    const kalem = await request(app, 'GET', '/raporlar/satis-kalemleri', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    const bolum = await request(app, 'GET', '/raporlar/butce-bolumleri', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(kalem.status, 200);
    assert.equal(bolum.status, 200);
    assert.ok(Array.isArray(kalem.json));
    assert.ok(Array.isArray(bolum.json));
  });

  it('pano başka firmanın stok tutarını karıştırmaz', async (t) => {
    if (!gidaId || !marvelId) {
      t.skip('GIDA/MARVEL yok');
      return;
    }
    const gida = await request(app, 'GET', '/raporlar/stok-degerleme/pano', {
      headers: { 'X-Firma-Id': String(gidaId) },
    });
    const marvel = await request(app, 'GET', '/raporlar/stok-degerleme/pano', {
      headers: { 'X-Firma-Id': String(marvelId) },
    });
    assert.equal(gida.status, 200);
    assert.equal(marvel.status, 200);
    const gidaKalem = (gida.json.listeler || []).find((l) => l.id === 'kalem')?.satirlar || [];
    const marvelKalem = (marvel.json.listeler || []).find((l) => l.id === 'kalem')?.satirlar || [];
    const gidaKod = new Set(gidaKalem.map((r) => r.item_code));
    const ortak = marvelKalem.filter((r) => gidaKod.has(r.item_code) && String(r.item_code || '').startsWith('MARVEL'));
    assert.equal(ortak.length, 0);
  });

  it('SPA ana rapor ekranları pano açar; Görüntüle kartı geri gelmez', () => {
    const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.match(html, /id="raporPano"/);
    assert.match(appJs, /function loadRaporPano/);
    assert.match(appJs, /\/pano/);
    assert.doesNotMatch(appJs, /report-launch|rapor-launch-card|Görüntüle ile yeni sekme/);
    const modules = extractSpaModules();
    const ids = [
      'rapor-stok-degerleme', 'rapor-satis-kalemleri', 'rapor-butce-bolumleri', 'rapor-butce-gerceklesen',
      'rapor-crm-huni', 'stok-maliyet-izleme', 'finans-yaslandirma', 'mizan', 'rapor-yonetim-pano',
      'rapor-sa-analiz', 'rapor-isemri-ilerleme',
    ];
    const ekranlar = modules.flatMap((m) => m.screens || []);
    for (const id of ids) {
      const s = ekranlar.find((x) => x.id === id);
      assert.ok(s, id);
      const blok = appJs.slice(appJs.indexOf(`id: '${id}'`), appJs.indexOf(`id: '${id}'`) + 180);
      assert.match(blok, /pano:\s*true/, `${id} pano`);
    }
  });
});
