/**
 * Pool üzerinden güvenli transaction yardımcısı.
 * BEGIN -> iş -> COMMIT; hata olursa ROLLBACK.
 */
async function withTransaction(pool, work) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        try {
          const { currentRequest } = require('../infra/istekBaglami');
          const ctx = currentRequest();
          if (ctx?.operationId) {
            await require('../services/oturumService').baglaIslemPid(ctx.operationId, client.processID);
          }
        } catch (_) { /* işlem kaydı ana transaction'ı bozmasın */ }
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        try {
            await client.query('ROLLBACK');
        } catch (_) {
            // rollback hatası ana hatayı gizlemesin
        }
        throw err;
    } finally {
        client.release();
    }
}

module.exports = { withTransaction };
