const { currentRequest } = require('../infra/istekBaglami');
const trace = require('../services/traceService');

function traceIzle(req, res, next) {
  const started = process.hrtime.bigint();
  const ctx = currentRequest() || {};
  const correlationId = req.get('x-correlation-id') || req.id || null;
  if (correlationId) res.setHeader('X-Correlation-Id', correlationId);
  const nextCtx = {
    ...ctx,
    userId: req.user?.id || ctx.userId || null,
    requestId: req.id || null,
    correlationId,
    screenId: req.get('x-screen-id') || null,
    moduleName: req.get('x-module-name') || null,
  };
  const { runWithRequest } = require('../infra/istekBaglami');
  runWithRequest(nextCtx, () => {
    if (req.user?.id && !String(req.originalUrl || '').startsWith('/trace')) {
      trace.activeTrace(req.user.id).then((active) => {
        if (!active) return;
        trace.recordForCurrent({
          event_type: 'API',
          user_action: `${req.method} ${String(req.originalUrl || req.path || '').split('?')[0]}`,
          http_method: req.method,
          endpoint: String(req.originalUrl || req.path || '').split('?')[0].slice(0, 200),
          controller_name: String(req.baseUrl || req.path || '').split('/')[1] || null,
          service_name: null,
          severity: 'bilgi',
        }).catch(() => {});
      }).catch(() => {});
      res.on('finish', () => {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const status = res.statusCode;
        const failed = status >= 400;
        trace.recordForCurrent({
          event_type: failed ? 'API' : 'SERVICE',
          user_action: failed ? 'API hata yanıtı' : 'Servis tamamlandı',
          http_method: req.method,
          endpoint: String(req.originalUrl || req.path || '').split('?')[0].slice(0, 200),
          controller_name: String(req.path || '').split('/').filter(Boolean)[0] || null,
          service_name: String(req.path || '').split('/').filter(Boolean)[0] || null,
          duration_ms: Math.round(ms * 10) / 10,
          http_status: status,
          severity: status >= 500 ? 'kritik' : failed ? 'hata' : ms >= 2000 ? 'uyari' : 'bilgi',
          error_code: failed ? String(status) : null,
          error_message: failed ? `HTTP ${status}` : null,
          is_slow: ms >= 2000,
        }).catch(() => {});
      });
    }
    next();
  });
}

module.exports = { traceIzle };
