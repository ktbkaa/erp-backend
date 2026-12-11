'use strict';

function decisionResult(onayTipi, rows) {
  if (rows.some((r) => r.durum === 'REDDEDILDI')) return 'REDDEDILDI';
  const total = rows.length;
  const approved = rows.filter((r) => r.durum === 'ONAYLANDI').length;
  if (!total) return 'BEKLIYOR';
  if (onayTipi === 'HERHANGI_BIRI') return approved >= 1 ? 'ONAYLANDI' : 'BEKLIYOR';
  if (onayTipi === 'YARIDAN_FAZLASI') return approved > total / 2 ? 'ONAYLANDI' : 'BEKLIYOR';
  if (onayTipi === 'HEPSI') return approved === total ? 'ONAYLANDI' : 'BEKLIYOR';
  return 'ONAYLANDI';
}

async function assignApprovers(client, revizyonId, userIds, groupCode) {
  for (const userId of userIds) {
    await client.query(
      `INSERT INTO dokuman_revizyon_onaylari (revizyon_id, kullanici_id, onay_grubu_kodu, durum)
       VALUES ($1,$2,$3,'BEKLIYOR')
       ON CONFLICT (revizyon_id, kullanici_id) DO NOTHING`,
      [revizyonId, userId, groupCode || null],
    );
  }
}

async function decide(client, revizyonId, userId, karar, yorum) {
  const rev = await client.query('SELECT * FROM dokuman_revizyonlari WHERE id=$1 FOR UPDATE', [revizyonId]);
  if (!rev.rows[0]) {
    const err = new Error('Revizyon bulunamadı.');
    err.status = 404;
    throw err;
  }
  const current = await client.query(
    'SELECT * FROM dokuman_revizyon_onaylari WHERE revizyon_id=$1 AND kullanici_id=$2 FOR UPDATE',
    [revizyonId, userId],
  );
  if (!current.rows[0]) {
    const err = new Error('Bu revizyon için onaycı değilsiniz.');
    err.status = 403;
    throw err;
  }
  if (current.rows[0].durum !== 'BEKLIYOR') {
    const err = new Error('Bu revizyon için karar zaten verilmiş.');
    err.status = 409;
    throw err;
  }
  const durum = karar === 'REDDET' ? 'REDDEDILDI' : 'ONAYLANDI';
  await client.query(
    `UPDATE dokuman_revizyon_onaylari SET durum=$3, yorum=$4, islem_tarihi=now()
     WHERE revizyon_id=$1 AND kullanici_id=$2`,
    [revizyonId, userId, durum, yorum || null],
  );
  const all = await client.query('SELECT durum FROM dokuman_revizyon_onaylari WHERE revizyon_id=$1', [revizyonId]);
  const sonuc = decisionResult(rev.rows[0].onay_tipi, all.rows);
  await client.query('UPDATE dokuman_revizyonlari SET onay_durumu=$2 WHERE id=$1', [revizyonId, sonuc]);
  return { sonuc, revizyon: rev.rows[0] };
}

module.exports = { decisionResult, assignApprovers, decide };
