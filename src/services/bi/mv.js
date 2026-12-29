'use strict';

const pool = require('../../../db');

async function satisAylikYenile({ concurrently = true } = {}) {
  const log = await pool.query(
    `INSERT INTO bi_mv_refresh_log (view_name) VALUES ('bi.mv_satis_aylik') RETURNING id`,
  );
  const id = log.rows[0].id;
  try {
    if (concurrently) {
      await pool.query('REFRESH MATERIALIZED VIEW CONCURRENTLY bi.mv_satis_aylik');
    } else {
      await pool.query('REFRESH MATERIALIZED VIEW bi.mv_satis_aylik');
    }
    await pool.query(
      `UPDATE bi_mv_refresh_log SET finished_at=NOW(), ok=TRUE WHERE id=$1`,
      [id],
    );
    return { ok: true, view: 'bi.mv_satis_aylik' };
  } catch (err) {
    if (concurrently) {
      try {
        await pool.query('REFRESH MATERIALIZED VIEW bi.mv_satis_aylik');
        await pool.query(
          `UPDATE bi_mv_refresh_log SET finished_at=NOW(), ok=TRUE WHERE id=$1`,
          [id],
        );
        return { ok: true, view: 'bi.mv_satis_aylik', concurrently: false };
      } catch (err2) {
        err = err2;
      }
    }
    await pool.query(
      `UPDATE bi_mv_refresh_log SET finished_at=NOW(), ok=FALSE, error_text=$2 WHERE id=$1`,
      [id, String(err.message || err).slice(0, 500)],
    );
    throw err;
  }
}

module.exports = { satisAylikYenile };
