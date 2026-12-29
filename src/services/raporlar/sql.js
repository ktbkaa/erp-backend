'use strict';

const { companyIdFromReq } = require('../../utils/firmaScope');
const { listeKuyruk } = require('../../utils/listeSiniri');

function isoDate(v) {
  const s = String(v || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function yearStart() {
  return `${new Date().getFullYear()}-01-01`;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function ctx(req) {
  const firmaId = companyIdFromReq(req);
  const params = [];
  const api = {
    req,
    firmaId,
    params,
    q: req.query || {},
    add(v) {
      params.push(v);
      return `$${params.length}`;
    },
    firma(expr) {
      if (!firmaId) {
        const err = new Error('Rapor için firma seçilmelidir.');
        err.status = 400;
        err.kod = 'FIRMA_SECILMEDI';
        throw err;
      }
      params.push(firmaId);
      return ` AND ${expr} = $${params.length}`;
    },
    dateGte(expr, key) {
      const d = isoDate(api.q[key]);
      if (!d) return '';
      params.push(d);
      return ` AND ${expr} >= $${params.length}`;
    },
    dateLte(expr, key) {
      const d = isoDate(api.q[key]);
      if (!d) return '';
      params.push(d);
      return ` AND ${expr} <= $${params.length}`;
    },
    like(expr, key) {
      const v = String(api.q[key] || '').trim();
      if (!v) return '';
      params.push(`%${v}%`);
      return ` AND ${expr} ILIKE $${params.length}`;
    },
    eq(expr, key) {
      const v = api.q[key];
      if (v == null || v === '') return '';
      params.push(v);
      return ` AND ${expr} = $${params.length}`;
    },
    id(expr, key) {
      const v = num(api.q[key]);
      if (!v) return '';
      params.push(v);
      return ` AND ${expr} = $${params.length}`;
    },
    limitSql() {
      return listeKuyruk(api.req, 'LIMIT 1500');
    },
  };
  return api;
}

function asOf(c) {
  return isoDate(c.q.as_of || c.q.tarih || c.q.bitis) || today();
}

function period(c) {
  return {
    baslangic: isoDate(c.q.baslangic) || yearStart(),
    bitis: isoDate(c.q.bitis) || today(),
  };
}

module.exports = { ctx, isoDate, today, yearStart, num, asOf, period };
