'use strict';

const pool = require('../../../db');
const { biHata } = require('./hata');
const { firmaZorunlu } = require('./yetki');
const { sorguCalistir } = require('./calistir');

function kullanici(req) {
  return {
    id: req.user?.id || null,
    kod: req.user?.user_code || 'sistem',
  };
}

async function paylasilanMi(companyId, tur, id, user) {
  if (!user?.id && !user?.kod) return false;
  const r = await pool.query(
    `SELECT 1 FROM bi_shares
      WHERE company_id=$1 AND resource_type=$2 AND resource_id=$3
        AND (grantee_user_id IS NULL OR grantee_user_id=$4 OR grantee_user_code=$5)
      LIMIT 1`,
    [companyId, tur, id, user.id, user.kod],
  );
  return r.rows.length > 0;
}

async function raporGetir(req, id) {
  const firmaId = await firmaZorunlu(req);
  const u = kullanici(req);
  const r = await pool.query(
    `SELECT r.*, v.query_json, v.chart_type, v.chart_json, v.version_no
       FROM bi_reports r
       JOIN bi_report_versions v ON v.report_id = r.id AND v.version_no = r.current_version
      WHERE r.id=$1 AND r.company_id=$2`,
    [id, firmaId],
  );
  const row = r.rows[0];
  if (!row) throw biHata(404, 'BI_RAPOR_YOK', 'Rapor bulunamadı.');
  const sahip = (u.id && row.owner_user_id === u.id) || row.owner_user_code === u.kod;
  const admin = !req.user || req.user.role === 'Yönetici' || req.user.group_code === 'ADMIN';
  if (!sahip && !admin && !(await paylasilanMi(firmaId, 'rapor', id, u))) {
    throw biHata(404, 'BI_RAPOR_YOK', 'Rapor bulunamadı.');
  }
  return row;
}

async function raporListe(req) {
  const firmaId = await firmaZorunlu(req);
  const u = kullanici(req);
  const r = await pool.query(
    `SELECT r.id, r.title, r.description, r.current_version, r.owner_user_code, r.updated_at,
            v.chart_type, v.query_json
       FROM bi_reports r
       JOIN bi_report_versions v ON v.report_id = r.id AND v.version_no = r.current_version
      WHERE r.company_id=$1
        AND (
          r.owner_user_id = $2 OR r.owner_user_code = $3
          OR EXISTS (
            SELECT 1 FROM bi_shares s
             WHERE s.resource_type='rapor' AND s.resource_id=r.id AND s.company_id=$1
               AND (s.grantee_user_id IS NULL OR s.grantee_user_id=$2 OR s.grantee_user_code=$3)
          )
        )
      ORDER BY r.updated_at DESC
      LIMIT 200`,
    [firmaId, u.id, u.kod],
  );
  return r.rows;
}

async function raporKaydet(req, body, mevcutId = null) {
  const firmaId = await firmaZorunlu(req);
  const u = kullanici(req);
  const title = String(body?.baslik || body?.title || '').trim();
  if (!title) throw biHata(400, 'BI_ISTEK', 'Rapor başlığı zorunludur.');
  const query = body.sorgu || body.query_json;
  if (!query || typeof query !== 'object') throw biHata(400, 'BI_ISTEK', 'Sorgu tanımı zorunludur.');
  if (query.sql) throw biHata(400, 'BI_HAM_SQL', 'Ham SQL kabul edilmez.');

  if (!mevcutId) {
    const ins = await pool.query(
      `INSERT INTO bi_reports (company_id, owner_user_id, owner_user_code, title, description)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [firmaId, u.id, u.kod, title, body.aciklama || null],
    );
    const rapor = ins.rows[0];
    await pool.query(
      `INSERT INTO bi_report_versions (report_id, version_no, query_json, chart_type, chart_json, created_by)
       VALUES ($1,1,$2::jsonb,$3,$4::jsonb,$5)`,
      [rapor.id, JSON.stringify(query), body.grafik_turu || null, JSON.stringify(body.grafik || null), u.kod],
    );
    return raporGetir(req, rapor.id);
  }

  const mevcut = await raporGetir(req, mevcutId);
  const sahip = (u.id && mevcut.owner_user_id === u.id) || mevcut.owner_user_code === u.kod;
  if (!sahip) throw biHata(403, 'BI_YETKI', 'Yalnız rapor sahibi güncelleyebilir.');
  const next = Number(mevcut.current_version) + 1;
  await pool.query(
    `INSERT INTO bi_report_versions (report_id, version_no, query_json, chart_type, chart_json, created_by)
     VALUES ($1,$2,$3::jsonb,$4,$5::jsonb,$6)`,
    [mevcutId, next, JSON.stringify(query), body.grafik_turu || mevcut.chart_type, JSON.stringify(body.grafik || mevcut.chart_json), u.kod],
  );
  await pool.query(
    `UPDATE bi_reports SET title=$2, description=$3, current_version=$4, updated_at=NOW() WHERE id=$1`,
    [mevcutId, title, body.aciklama || mevcut.description, next],
  );
  return raporGetir(req, mevcutId);
}

async function raporCalistir(req, id) {
  const rapor = await raporGetir(req, id);
  // Paylaşılan rapor, çalıştıran kullanıcının yetkileriyle çalışır
  return sorguCalistir(req, rapor.query_json, { action: 'rapor', reportId: rapor.id });
}

async function raporPaylas(req, id, body) {
  const rapor = await raporGetir(req, id);
  const u = kullanici(req);
  const sahip = (u.id && rapor.owner_user_id === u.id) || rapor.owner_user_code === u.kod;
  if (!sahip) throw biHata(403, 'BI_YETKI', 'Yalnız rapor sahibi paylaşabilir.');
  const firmaId = await firmaZorunlu(req);
  await pool.query(
    `INSERT INTO bi_shares (company_id, resource_type, resource_id, grantee_user_id, grantee_user_code, created_by)
     VALUES ($1,'rapor',$2,$3,$4,$5)`,
    [firmaId, id, body.kullanici_id || null, body.kullanici_kodu || null, u.kod],
  );
  return { ok: true };
}

async function panoListe(req) {
  const firmaId = await firmaZorunlu(req);
  const u = kullanici(req);
  const r = await pool.query(
    `SELECT d.id, d.title, d.description, d.current_version, d.owner_user_code, d.updated_at, v.layout_json
       FROM bi_dashboards d
       JOIN bi_dashboard_versions v ON v.dashboard_id = d.id AND v.version_no = d.current_version
      WHERE d.company_id=$1
        AND (
          d.owner_user_id=$2 OR d.owner_user_code=$3
          OR EXISTS (
            SELECT 1 FROM bi_shares s
             WHERE s.resource_type='pano' AND s.resource_id=d.id AND s.company_id=$1
               AND (s.grantee_user_id IS NULL OR s.grantee_user_id=$2 OR s.grantee_user_code=$3)
          )
        )
      ORDER BY d.updated_at DESC LIMIT 100`,
    [firmaId, u.id, u.kod],
  );
  return r.rows;
}

async function panoKaydet(req, body, mevcutId = null) {
  const firmaId = await firmaZorunlu(req);
  const u = kullanici(req);
  const title = String(body?.baslik || '').trim();
  if (!title) throw biHata(400, 'BI_ISTEK', 'Pano başlığı zorunludur.');
  const layout = body.yerlesim || body.layout_json;
  if (!layout || typeof layout !== 'object') throw biHata(400, 'BI_ISTEK', 'Yerleşim tanımı zorunludur.');

  if (!mevcutId) {
    const ins = await pool.query(
      `INSERT INTO bi_dashboards (company_id, owner_user_id, owner_user_code, title, description)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [firmaId, u.id, u.kod, title, body.aciklama || null],
    );
    await pool.query(
      `INSERT INTO bi_dashboard_versions (dashboard_id, version_no, layout_json, created_by)
       VALUES ($1,1,$2::jsonb,$3)`,
      [ins.rows[0].id, JSON.stringify(layout), u.kod],
    );
    return { ...ins.rows[0], layout_json: layout };
  }
  const mevcut = await pool.query(
    `SELECT * FROM bi_dashboards WHERE id=$1 AND company_id=$2`,
    [mevcutId, firmaId],
  );
  if (!mevcut.rows[0]) throw biHata(404, 'BI_PANO_YOK', 'Pano bulunamadı.');
  const sahip = (u.id && mevcut.rows[0].owner_user_id === u.id) || mevcut.rows[0].owner_user_code === u.kod;
  if (!sahip) throw biHata(403, 'BI_YETKI', 'Yalnız pano sahibi güncelleyebilir.');
  const next = Number(mevcut.rows[0].current_version) + 1;
  await pool.query(
    `INSERT INTO bi_dashboard_versions (dashboard_id, version_no, layout_json, created_by)
     VALUES ($1,$2,$3::jsonb,$4)`,
    [mevcutId, next, JSON.stringify(layout), u.kod],
  );
  await pool.query(
    `UPDATE bi_dashboards SET title=$2, current_version=$3, updated_at=NOW() WHERE id=$1`,
    [mevcutId, title, next],
  );
  return { ...mevcut.rows[0], title, current_version: next, layout_json: layout };
}

module.exports = {
  raporListe, raporGetir, raporKaydet, raporCalistir, raporPaylas,
  panoListe, panoKaydet,
};
