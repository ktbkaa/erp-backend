'use strict';

/**
 * pg-boss 12: ESM paket, Node >= 22.12. Bu proje Node 22.24 + CommonJS;
 * require('pg-boss') Node 22.12+ üzerinde çalışır. Başlatılamazsa kuyruk kapanır, sunucu ayakta kalır.
 */
const pool = require('../../../db');
const { biHata } = require('./hata');
const { sorguCalistir } = require('./calistir');
const { disaAktar, ciktiKlasoru } = require('./cikti');
const { satisAylikYenile } = require('./mv');
const fs = require('fs');
const path = require('path');

const KUYRUK_RAPOR = 'bi-rapor-cikti';
const KUYRUK_MV = 'bi-mv-yenile';

let boss = null;
let durum = { hazir: false, mesaj: 'Kuyruk henüz başlatılmadı.' };

function baglantiDizesi() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const u = encodeURIComponent(process.env.DB_USER || 'postgres');
  const p = encodeURIComponent(process.env.DB_PASSWORD || '');
  const h = process.env.DB_HOST || 'localhost';
  const port = process.env.DB_PORT || 5432;
  const db = process.env.DB_NAME || 'postgres';
  return `postgresql://${u}:${p}@${h}:${port}/${db}`;
}

async function pgBossYukle() {
  try {
    const mod = require('pg-boss');
    return mod.PgBoss || mod.default || mod;
  } catch (err) {
    throw new Error(`pg-boss yüklenemedi: ${err.message}`);
  }
}

async function isIsle(job) {
  const data = job.data || {};
  const jobId = data.bi_job_id;
  try {
    if (data.tur === 'mv') {
      await satisAylikYenile();
      if (jobId) {
        await pool.query(
          `UPDATE bi_jobs SET status='tamam', finished_at=NOW() WHERE id=$1`,
          [jobId],
        );
      }
      return;
    }
    const fakeReq = {
      user: data.user || null,
      firmaId: data.company_id,
      _firmaBaglami: true,
      headers: { 'x-firma-id': String(data.company_id) },
      query: {},
    };
    const sonuc = await sorguCalistir(fakeReq, data.sorgu, { action: 'kuyruk', reportId: data.report_id || null });
    const cikti = await disaAktar({
      format: data.format || 'xlsx',
      sonuc,
      baslik: data.baslik || 'BI rapor',
      grafikTuru: data.grafik_turu,
    });
    const dir = ciktiKlasoru();
    const dosya = path.join(dir, `bi-${jobId || Date.now()}.${cikti.uzanti}`);
    fs.writeFileSync(dosya, cikti.buffer);
    if (jobId) {
      await pool.query(
        `UPDATE bi_jobs SET status='tamam', result_path=$2, finished_at=NOW() WHERE id=$1`,
        [jobId, dosya],
      );
    }
  } catch (err) {
    if (jobId) {
      await pool.query(
        `UPDATE bi_jobs SET status='hata', error_text=$2, finished_at=NOW() WHERE id=$1`,
        [jobId, String(err.message || err).slice(0, 500)],
      );
    }
    throw err;
  }
}

async function kuyrukBaslat() {
  if (process.env.BI_QUEUE === 'off') {
    durum = { hazir: false, mesaj: 'BI kuyruğu BI_QUEUE=off ile kapalı.' };
    return durum;
  }
  try {
    const PgBoss = await pgBossYukle();
    boss = new PgBoss({ connectionString: baglantiDizesi(), schema: 'pgboss' });
    boss.on('error', (err) => console.error('[bi-kuyruk]', err.message));
    await boss.start();
    await boss.createQueue(KUYRUK_RAPOR);
    await boss.createQueue(KUYRUK_MV);
    await boss.work(KUYRUK_RAPOR, async (jobs) => {
      const list = Array.isArray(jobs) ? jobs : [jobs];
      for (const job of list) await isIsle(job);
    });
    await boss.work(KUYRUK_MV, async (jobs) => {
      const list = Array.isArray(jobs) ? jobs : [jobs];
      for (const job of list) await isIsle({ ...job, data: { ...(job.data || {}), tur: 'mv' } });
    });
    try {
      await boss.schedule(KUYRUK_MV, '15 2 * * *', { tur: 'mv' });
    } catch (err) {
      console.warn('[bi-kuyruk] zamanlama:', err.message);
    }
    durum = { hazir: true, mesaj: 'pg-boss kuyruğu hazır.', pg_boss: '12' };
    return durum;
  } catch (err) {
    boss = null;
    durum = { hazir: false, mesaj: `BI kuyruğu başlatılamadı: ${err.message}` };
    console.error('[bi-kuyruk]', durum.mesaj);
    return durum;
  }
}

async function kuyrukDurumu() {
  return durum;
}

async function isEkle(req, { tur, sorgu, format, baslik, grafik_turu, report_id }) {
  if (!durum.hazir || !boss) {
    throw biHata(503, 'BI_KUYRUK_YOK', durum.mesaj || 'Arka plan kuyruğu kullanılamıyor.');
  }
  const { companyIdFromReq } = require('../../utils/firmaScope');
  const companyId = companyIdFromReq(req) || req.firmaId;
  const ins = await pool.query(
    `INSERT INTO bi_jobs (company_id, user_id, user_code, job_type, status, payload_json)
     VALUES ($1,$2,$3,$4,'bekliyor',$5::jsonb) RETURNING *`,
    [companyId, req.user?.id || null, req.user?.user_code || null, tur || 'cikti', JSON.stringify({ sorgu, format, report_id })],
  );
  const row = ins.rows[0];
  const bossId = await boss.send(tur === 'mv' ? KUYRUK_MV : KUYRUK_RAPOR, {
    bi_job_id: row.id,
    tur: tur || 'cikti',
    company_id: companyId,
    user: req.user ? { id: req.user.id, user_code: req.user.user_code, role: req.user.role, group_code: req.user.group_code, module_permissions: req.user.module_permissions } : null,
    sorgu,
    format,
    baslik,
    grafik_turu,
    report_id,
  });
  await pool.query(`UPDATE bi_jobs SET boss_job_id=$2, status='kuyrukta' WHERE id=$1`, [row.id, String(bossId || '')]);
  return { ...row, boss_job_id: bossId, status: 'kuyrukta' };
}

async function isGetir(req, id) {
  const r = await pool.query(
    `SELECT id, company_id, user_code, job_type, status, error_text, created_at, finished_at,
            CASE WHEN result_path IS NULL THEN NULL ELSE TRUE END AS cikti_var
       FROM bi_jobs WHERE id=$1 AND company_id=$2`,
    [id, require('../../utils/firmaScope').companyIdFromReq(req) || req.firmaId],
  );
  if (!r.rows[0]) throw biHata(404, 'BI_IS_YOK', 'İş bulunamadı.');
  return r.rows[0];
}

async function kuyrukDurdur() {
  if (boss) {
    try { await boss.stop(); } catch (_) { /* ignore */ }
    boss = null;
  }
}

module.exports = { kuyrukBaslat, kuyrukDurumu, isEkle, isGetir, kuyrukDurdur, KUYRUK_RAPOR };
