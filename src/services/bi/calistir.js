'use strict';

const { uretSql, pivotUygula } = require('./sorgu');
const { biQuery } = require('./okumaHavuzu');
const { maliyetGorebilir, firmaZorunlu, veriKumesiYetkisi } = require('./yetki');
const { anahtar, al, koy } = require('./onbellek');
const { biDenetimYaz } = require('./denetim');

async function sorguCalistir(req, istek, { action = 'sorgu', reportId = null } = {}) {
  const t0 = Date.now();
  const firmaId = await firmaZorunlu(req);
  const dsId = istek && istek.veri_kumesi;
  await veriKumesiYetkisi(req, dsId);
  const maliyet = await maliyetGorebilir(req);
  const plan = uretSql(istek, { firmaId, maliyetGorebilir: maliyet });

  const key = anahtar({
    firmaId,
    userId: req.user?.id,
    yetkiOzet: `${maliyet ? 1 : 0}:${req.user?.user_code || ''}`,
    istek,
  });
  const cached = al(key);
  if (cached) {
    await biDenetimYaz({
      companyId: firmaId,
      userCode: req.user?.user_code,
      action,
      datasetId: dsId,
      reportId,
      rowCount: cached.satirlar.length,
      durationMs: Date.now() - t0,
      cacheHit: true,
      status: 'ok',
      istek,
    });
    return { ...cached, onbellek: true };
  }

  const r = await biQuery(plan.sql, plan.params);
  let satirlar = r.rows;
  let kolonlar = plan.kolonlar;
  if (plan.pivot) {
    const p = pivotUygula(satirlar, plan.pivot);
    satirlar = p.satirlar;
    if (p.kolonlar) kolonlar = p.kolonlar;
  }
  const sonuc = {
    veri_kumesi: plan.veri_kumesi.id,
    kolonlar,
    satirlar,
    satir_sayisi: satirlar.length,
    limit: plan.limit,
    sure_ms: Date.now() - t0,
    onbellek: false,
  };
  koy(key, sonuc);
  await biDenetimYaz({
    companyId: firmaId,
    userCode: req.user?.user_code,
    action,
    datasetId: dsId,
    reportId,
    rowCount: satirlar.length,
    durationMs: sonuc.sure_ms,
    cacheHit: false,
    status: 'ok',
    istek,
  });
  return sonuc;
}

module.exports = { sorguCalistir };
