'use strict';

/**
 * Otomatik testlerin bıraktığı firmaları (TSTUE*, TSTSAT*, TSTONAY*, FXT*, EBT*) siler. Gerçek/demo firmalara
 * (META, TEKS, MARVEL, ...) dokunmaz.
 *
 *   node scripts/test-firma-temizle.js            # özet (silmez)
 *   node scripts/test-firma-temizle.js --uygula   # siler
 *
 * Her firma için scripts/purge-firma-veri.js --also-org çalıştırılır, ardından firma kaydı ve yetki satırları silinir.
 * Değiştirilemez kayıt (örn. e_document_events) bağlı olan firma atlanır ve raporlanır.
 */
require('dotenv').config();
const { spawnSync } = require('child_process');
const path = require('path');
const pool = require('../db');

const DESEN = '^(TSTUE|TSTSAT|TSTONAY|FXT|EBT)';
const uygula = process.argv.includes('--uygula');

(async () => {
  const r = await pool.query(`SELECT id, company_code FROM companies WHERE company_code ~ $1 ORDER BY id`, [DESEN]);
  console.log(`Test firması: ${r.rows.length}${uygula ? '' : ' (özet; --uygula ile silinir)'}`);
  if (!uygula) { await pool.end(); return; }
  let silinen = 0;
  const atlanan = [];
  for (const f of r.rows) {
    const p = spawnSync(process.execPath, [path.join(__dirname, 'purge-firma-veri.js'), f.company_code, '--also-org'], {
      cwd: path.join(__dirname, '..'), encoding: 'utf8', env: process.env,
    });
    if (p.status !== 0) { atlanan.push(`${f.company_code}: temizlik hatası`); continue; }
    try {
      await pool.query('DELETE FROM user_company_permissions WHERE company_id = $1', [f.id]);
      await pool.query('DELETE FROM companies WHERE id = $1', [f.id]);
      silinen += 1;
    } catch (err) {
      atlanan.push(`${f.company_code}: ${err.message.slice(0, 90)}`);
    }
  }
  console.log(`Silinen: ${silinen} · atlanan: ${atlanan.length}`);
  atlanan.slice(0, 10).forEach((a) => console.log('  -', a));
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
