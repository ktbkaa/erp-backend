const { currentRequest, runWithRequest } = require('../infra/istekBaglami');
const trace = require('../services/traceService');

function yolOf(req) {
  return String(req.originalUrl || req.path || '').split('?')[0];
}

function olaySinifi(req) {
  const path = yolOf(req);
  if (path.startsWith('/kullanici-takip/heartbeat') || path.startsWith('/kullanici-takip/paylasim')) {
    return 'arka_plan';
  }
  if (req.method === 'GET' || req.method === 'HEAD') return 'sayfa';
  return 'islem';
}

function yakalaGovde(res) {
  const sakla = (body) => {
    if (body == null) return;
    let parsed = body;
    if (typeof body === 'string') {
      try { parsed = JSON.parse(body); } catch (_) { parsed = { hata: body.slice(0, 500) }; }
    }
    if (parsed && typeof parsed === 'object') res.locals.traceHata = parsed;
  };
  const json = res.json.bind(res);
  res.json = (body) => {
    sakla(body);
    return json(body);
  };
  const send = res.send.bind(res);
  res.send = (body) => {
    sakla(body);
    return send(body);
  };
}

function hataOzeti(res) {
  const body = res.locals?.traceHata;
  const status = res.statusCode;
  if (!body || typeof body !== 'object') {
    return { mesaj: `HTTP ${status}`, kod: String(status) };
  }
  const mesaj = body.hata || body.message || body.detay || `HTTP ${status}`;
  const kod = body.kod || body.code || String(status);
  return {
    mesaj: String(mesaj).slice(0, 500),
    kod: String(kod).slice(0, 40),
  };
}

function traceIzle(req, res, next) {
  const started = process.hrtime.bigint();
  const ctx = currentRequest() || {};
  const correlationId = req.get('x-correlation-id') || req.id || null;
  if (correlationId) res.setHeader('X-Correlation-Id', correlationId);
  const path = yolOf(req);
  const sinif = olaySinifi(req);
  const nextCtx = {
    ...ctx,
    userId: req.user?.id || ctx.userId || null,
    requestId: req.id || null,
    correlationId,
    screenId: req.get('x-screen-id') || null,
    moduleName: req.get('x-module-name') || null,
    httpMethod: req.method,
    endpoint: path.slice(0, 200),
    olaySinifi: sinif,
  };
  yakalaGovde(res);
  runWithRequest(nextCtx, () => {
    if (req.user?.id && !path.startsWith('/trace')) {
      trace.activeTrace(req.user.id).then((active) => {
        if (!active) return;
        const sayfa = sinif === 'sayfa';
        trace.recordForCurrent({
          event_type: sayfa ? 'SAYFA' : 'API',
          user_action: sayfa
            ? `Sayfa verisi: ${req.method} ${path}`
            : `İşlem: ${req.method} ${path}`,
          http_method: req.method,
          endpoint: path.slice(0, 200),
          controller_name: String(req.baseUrl || req.path || '').split('/')[1] || null,
          service_name: null,
          severity: 'bilgi',
          detail_json: { olay_sinifi: sinif },
        }).catch(() => {});
      }).catch(() => {});
      res.on('finish', () => {
        runWithRequest(nextCtx, () => {
          const ms = Number(process.hrtime.bigint() - started) / 1e6;
          const status = res.statusCode;
          const failed = status >= 400;
          const ozet = failed ? hataOzeti(res) : null;
          const bitisSinif = failed ? 'islem' : sinif;
          trace.recordForCurrent({
            event_type: failed ? 'HATA' : (sinif === 'sayfa' ? 'SAYFA' : 'SERVICE'),
            user_action: failed
              ? `İşlem hata: ${ozet.mesaj}`.slice(0, 120)
              : (sinif === 'sayfa' ? 'Sayfa yüklendi' : 'İşlem tamamlandı'),
            http_method: req.method,
            endpoint: path.slice(0, 200),
            controller_name: String(req.path || '').split('/').filter(Boolean)[0] || null,
            service_name: String(req.path || '').split('/').filter(Boolean)[0] || null,
            duration_ms: Math.round(ms * 10) / 10,
            http_status: status,
            severity: status >= 500 ? 'kritik' : failed ? 'hata' : ms >= 2000 ? 'uyari' : 'bilgi',
            error_code: failed ? ozet.kod : null,
            error_message: failed ? ozet.mesaj : null,
            is_slow: ms >= 2000,
            detail_json: {
              olay_sinifi: bitisSinif,
              yanit: failed ? (res.locals.traceHata || null) : null,
            },
          }).catch(() => {});
        });
      });
    }
    next();
  });
}

module.exports = { traceIzle, olaySinifi };
