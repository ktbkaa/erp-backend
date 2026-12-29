/**
 * Test helper — Express app'i dinlemeden require eder.
 * DB: mevcut .env / migrate edilmiş postgres.
 * AUTH: testlerde soft kimlik (ERP_AUTH_SOFT=1); auth.test.js zorunluluğu ayrıca doğrular.
 */
require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';
// Yerel .env'deki varsayılan kullanıcı, kimliksiz istek (401) beklentilerini bozmasın
process.env.ERP_LOCAL_DEFAULT_USER = '';
// Testler kimlik zorunluluğunu loopback üzerinden doğrular; yerel makine muafiyeti kapalı
process.env.ERP_AUTH_LOCAL_BYPASS = '0';

function createApp() {
  // index.js listen eder; test için router-only mini app
  const express = require('express');
  const path = require('path');
  const pool = require('../../db');
  const { authOptional, authRequired } = require('../../src/middleware/authJwt');
  const { authorizeRequest } = require('../../src/middleware/authorize');
  const { auditMiddleware } = require('../../src/services/auditService');

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/api/public', require('../../routes/publicPaylasimRoutes'));
  app.use(authOptional);
  app.use(authRequired);
  app.use(authorizeRequest);

  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/auth', require('../../routes/auth'));
  app.use('/sales_orders', require('../../routes/sales_orders'));
  app.use('/invoices', require('../../routes/invoices'));
  app.use('/stok-bakiyeleri', require('../../routes/stok_bakiyeleri'));
  app.use('/stok-rezervasyonlari', require('../../routes/item_reservations'));
  app.use('/kokpit', require('../../routes/kokpit'));
  app.use('/fatura-kontrolleri', require('../../routes/fatura_kontrolleri'));
  app.use('/cari-hareketleri', require('../../routes/partner_ledger_entries'));
  app.use('/odeme-kosullari', require('../../routes/payment_terms'));
  app.use('/teslimat-kosullari', require('../../routes/delivery_terms'));
  app.use('/languages', require('../../routes/languages'));
  app.use('/banks', require('../../routes/banks'));
  app.use('/doviz-kurlari', require('../../routes/exchange_rates'));
  app.use('/transfer-emirleri', require('../../routes/transfer_orders'));
  app.use('/sayim-belgeleri', require('../../routes/inventory_counts'));
  app.use('/warehouses', require('../../routes/warehouses'));
  app.use('/items', require('../../routes/items'));
  app.use('/audit-log', require('../../routes/audit_logs'));
  app.use('/meta', require('../../routes/meta_ekran'));
  app.use('/sql-console', require('../../routes/sql_console'));
  app.use('/users', require('../../routes/users'));
  app.use('/kullanicilar', require('../../routes/users'));
  app.use('/kullanici-gruplari', require('../../routes/user_groups'));
  app.use('/sistem-parametreleri', require('../../routes/system_parameters'));
  app.use('/kod-serileri', require('../../routes/number_series'));
  app.use('/sistem-guncelleme', require('../../routes/sistem_guncelleme'));
  app.use('/partners', require('../../routes/partners'));
  const { createPrjDefRouter } = require('../../routes/prj_defs');
  app.use('/prj-project-types', createPrjDefRouter('project-types'));
  app.use('/prj-project-categories', createPrjDefRouter('project-categories'));
  app.use('/prj-project-statuses', createPrjDefRouter('project-statuses'));
  app.use('/prj-project-priorities', createPrjDefRouter('project-priorities'));
  app.use('/prj-project-roles', createPrjDefRouter('project-roles'));
  app.use('/prj-work-item-types', createPrjDefRouter('work-item-types'));
  app.use('/prj-work-item-statuses', createPrjDefRouter('work-item-statuses'));
  app.use('/prj-work-item-priorities', createPrjDefRouter('work-item-priorities'));
  app.use('/prj-relation-types', createPrjDefRouter('relation-types'));
  app.use('/projects', require('../../routes/projects'));
  app.use('/prj-projeler', require('../../routes/projects'));
  app.use('/work-items', require('../../routes/work_items'));
  app.use('/prj-isler', require('../../routes/work_items'));
  app.use('/prj-workflows', require('../../routes/prj_workflows'));
  app.use('/prj-board', require('../../routes/prj_boards'));
  app.use('/prj-sprintler', require('../../routes/prj_sprints'));
  app.use('/prj-budget', require('../../routes/prj_budget'));
  app.use('/prj-planning', require('../../routes/prj_planning'));
  app.use('/prj-dashboard', require('../../routes/prj_dashboard'));
  app.use('/prj-integrations', require('../../routes/prj_integrations'));
  app.use('/prj-sablonlar', require('../../routes/prj_templates'));
  app.use('/prj-automations', require('../../routes/prj_automations'));
  app.use('/prj-riskler', require('../../routes/prj_risks'));
  app.use('/finans-yaslandirma', require('../../routes/finans_yaslandirma'));
  app.use('/banka-mutabakat', require('../../routes/banka_mutabakat'));
  app.use('/sabit-kiymetler', require('../../routes/fixed_assets'));
  app.use('/gl-butceler', require('../../routes/gl_budgets'));
  app.use('/bakim-emirleri', require('../../routes/maintenance_orders'));
  app.use('/bakim', require('../../routes/bakim'));
  app.use('/api', require('../../routes/dokumanRoutes'));
  app.use('/is-merkezi-yuku', require('../../routes/work_center_load'));
  app.use('/invoices', require('../../routes/invoices'));
  app.use('/finans-vergi-kodlari', require('../../routes/fin_tax_codes'));
  app.use('/hr-bordro', require('../../routes/hr_payroll'));
  app.use('/hr-bordro', require('../../routes/hr_bordro_ek'));
  app.use('/hr-ise-alim', require('../../routes/hr_recruitment'));
  app.use('/hr-puantaj', require('../../routes/hr_attendance'));
  app.use('/hr-izin', require('../../routes/hr_leave'));
  app.use('/kk-stok-planlari', require('../../routes/qc_item_plans'));
  app.use('/uretim-emirleri', require('../../routes/production_orders'));
  app.use('/wms', require('../../routes/wms'));
  app.use('/stok-islemleri', require('../../routes/stok_islemleri'));
  app.use('/ambalaj', require('../../routes/ambalaj'));
  app.use('/maliyet', require('../../routes/maliyet'));
  app.use('/raporlar', require('../../routes/raporlar'));
  app.use('/bi', require('../../routes/bi'));
  app.use('/mizan', require('../../routes/mizan'));
  app.use('/finans-raporlar', require('../../routes/finans_raporlar'));
  app.use('/etiket', require('../../routes/etiket'));
  app.use('/stok-hareketleri', require('../../routes/stock_movements'));
  app.use('/depo-gozleri', require('../../routes/warehouse_bins'));
  app.use('/companies', require('../../routes/companies'));
  app.use('/is-yerleri', require('../../routes/plants'));
  app.use(auditMiddleware(pool));

  const { errorHandler, notFoundHandler } = require('../../src/middleware/errorHandler');
  app.use(notFoundHandler);
  app.use(errorHandler);
  return { app, pool };
}

async function request(app, method, url, { body, headers } = {}) {
  const http = require('http');
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(headers || {}) },
      body: body != null ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = text; }
    return { status: res.status, json, text };
  } finally {
    await new Promise((r) => server.close(r));
  }
}

module.exports = { createApp, request };
