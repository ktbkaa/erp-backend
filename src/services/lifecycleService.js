'use strict';

const pool = require('../../db');

async function notify(client, doc, tur, mesaj) {
  const key = `${tur}:${doc.id}:${doc.olusturan || 'sistem'}`;
  await client.query(
    `INSERT INTO dokuman_bildirimleri (company_id, dokuman_id, bildirim_turu, bildirim_anahtari, mesaj)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (bildirim_anahtari) DO NOTHING`,
    [doc.company_id, doc.id, tur, key, mesaj],
  );
}

async function runLifecycle(companyId = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const docs = await client.query(
      `SELECT * FROM dokumanlar WHERE silindi_mi=false AND ($1::int IS NULL OR company_id=$1)`,
      [companyId],
    );
    const today = new Date().toISOString().slice(0, 10);
    for (const doc of docs.rows) {
      if (doc.gecerlilik_bitis_tarihi) {
        const end = String(doc.gecerlilik_bitis_tarihi).slice(0, 10);
        const warn = new Date(`${end}T00:00:00Z`);
        warn.setUTCDate(warn.getUTCDate() - Number(doc.uyari_gun_sayisi || 0));
        const warnDay = warn.toISOString().slice(0, 10);
        if (end < today) await notify(client, doc, 'SURESI_DOLDU', `${doc.dokuman_no} geçerlilik süresi doldu`);
        else if (warnDay <= today) await notify(client, doc, 'SURESI_YAKLASAN', `${doc.dokuman_no} geçerlilik süresi yaklaşıyor`);
      }
      if (doc.arsivlendi_mi && doc.arsiv_bitis_tarihi && String(doc.arsiv_bitis_tarihi).slice(0, 10) <= today) {
        await client.query(
          `UPDATE dokumanlar SET arsivlendi_mi=false, arsiv_bitis_tarihi=NULL WHERE id=$1`,
          [doc.id],
        );
      }
      if (doc.saklama_bitis_tarihi && String(doc.saklama_bitis_tarihi).slice(0, 10) <= today && !doc.hukuki_bekletme) {
        await client.query(`UPDATE dokumanlar SET silme_isaretli=true WHERE id=$1`, [doc.id]);
      }
    }
    await client.query('COMMIT');
    return { islenen: docs.rows.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

let timer = null;
function startLifecycleScheduler() {
  if (timer || process.env.NODE_ENV === 'test') return;
  timer = setInterval(() => {
    runLifecycle(null).catch((err) => console.error('[dokuman] yaşam döngüsü', err.message));
  }, 60 * 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = { runLifecycle, startLifecycleScheduler };
