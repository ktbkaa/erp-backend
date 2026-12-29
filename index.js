require('dotenv').config();
const logger = require('./src/infra/logger').init();
const lifecycle = require('./src/infra/lifecycle');

const envCheck = lifecycle.checkEnvironment();
envCheck.warnings.forEach((w) => logger.warn(`[config] ${w}`));
if (envCheck.errors.length) {
    envCheck.errors.forEach((e) => logger.error(`[config] ${e}`));
    process.exit(1);
}
lifecycle.registerProcessHandlers(logger);

const path = require('path');
const express = require('express');
const app = express();
const port = Number(process.env.PORT || 3000);
const pool = require('./db');
const { authOptional, authRequired } = require('./src/middleware/authJwt');
const { auditMiddleware } = require('./src/services/auditService');
const { companyContext } = require('./src/middleware/firmaContext');
const { authorizeRequest } = require('./src/middleware/authorize');
const { firmaKayitKapsami } = require('./src/middleware/firmaKayitKapsami');
const { isDemoSeedEnabled } = require('./src/bootstrap/demoSeedPolicy');
const {
    corsMiddleware,
    helmetMiddleware,
    bodyParsers,
    trustProxySetting,
} = require('./src/middleware/security');
const { checkProductionConfig } = require('./src/utils/securityConfig');
const { warnDbStoredSecrets } = require('./src/utils/secretSettings');
const { httpLogger } = require('./src/infra/logger');
const { createHealthRouter } = require('./src/infra/health');

const startupCheck = checkProductionConfig();
startupCheck.warnings.forEach((w) => console.warn(`[güvenlik] ${w}`));
if (startupCheck.errors.length) {
    startupCheck.errors.forEach((e) => console.error(`[güvenlik] ${e}`));
    console.error('[güvenlik] Canlı yapılandırma hatalı; sunucu başlatılmadı.');
    process.exit(1);
}

// Ters vekil hop sayısı: TRUST_PROXY (canlıda varsayılan 1)
app.set('trust proxy', trustProxySetting());
app.disable('x-powered-by');
app.use(httpLogger(logger));
// Liveness / readiness: kimlik, firma bağlamı ve audit'ten önce
app.use(createHealthRouter({ pool, logger }));
app.use(helmetMiddleware());
// ALLOWED_ORIGINS (canlı); boşken geliştirmede her origin (Cursor Ports / önizleme)
app.use(corsMiddleware());
bodyParsers(app);
app.use(require('./src/middleware/bosAlanNull').bosAlanNull);
app.use(require('./src/middleware/hataMetni').hataMetni);
app.use((req, res, next) => {
    if (req.path === '/' || req.path.endsWith('.html') || req.path.endsWith('.js') || req.path.endsWith('.css')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
    next();
});
app.use(express.static(path.join(__dirname, 'public'), {
    etag: false,
    lastModified: false,
    cacheControl: false,
}));

// JWT / header kimlik + audit (başarısız kimlik denemeleri dahil) + firma bağlamı
// + rol/ekran yetkisi (src/auth/permissionMap.js) + firma kayıt kapsamı (health ve static hariç API)
app.use('/api/public', require('./routes/publicPaylasimRoutes'));
app.use(authOptional);
app.use(auditMiddleware(pool));
app.use(authRequired);
app.use(companyContext);
app.use(require('./src/middleware/licenseContext').licenseContext);
app.use(authorizeRequest);
app.use(firmaKayitKapsami());
app.use(require('./src/middleware/oturumTakip').oturumTakip);
app.use(require('./src/middleware/traceIzle').traceIzle);
app.use(require('./src/middleware/sayfalama').sayfalama);
app.use(require('./src/middleware/listeSuzgec').listeSuzgec);

app.use('/companies', require('./routes/companies'));
app.use('/is-yerleri', require('./routes/plants'));
app.use('/warehouses', require('./routes/warehouses'));
app.use('/olcu-birimleri', require('./routes/units_of_measure'));
app.use('/items', require('./routes/items'));
app.use('/stok-hareketleri', require('./routes/stock_movements'));
app.use('/stok-bakiyeleri', require('./routes/stok_bakiyeleri'));
app.use('/depo-gozleri', require('./routes/warehouse_bins'));
app.use('/wms', require('./routes/wms'));
app.use('/stok-islemleri', require('./routes/stok_islemleri'));
app.use('/ambalaj', require('./routes/ambalaj'));
app.use('/maliyet', require('./routes/maliyet'));
app.use('/etiket', require('./routes/etiket'));
app.use('/stok-hareket-raporu', require('./routes/stok_hareket_raporu'));
app.use('/mrp-hareket-raporu', require('./routes/mrp_hareket_raporu'));
app.use('/partners', require('./routes/partners'));
app.use('/invoices', require('./routes/invoices'));
app.use('/users', require('./routes/users'));
app.use('/kullanicilar', require('./routes/users'));
app.use('/kullanici-takip', require('./routes/kullanici_takip'));
app.use('/trace', require('./routes/trace'));
app.use('/kullanici-gruplari', require('./routes/user_groups'));
app.use('/sistem-parametreleri', require('./routes/system_parameters'));
app.use('/sales_orders', require('./routes/sales_orders'));
app.use('/satis-teklifleri', require('./routes/sales_quotations'));
app.use('/sevk-emirleri', require('./routes/shipment_orders'));
app.use('/delivery_notes', require('./routes/delivery_notes'));
app.use('/hareket-kodlari', require('./routes/movement_codes'));
app.use('/belge-tipleri', require('./routes/document_types'));
app.use('/mesaj-tanimlari', require('./routes/message_definitions'));
app.use('/zorunlu-alan-tanimlari', require('./routes/required_field_defs'));
app.use('/urun-agaclari', require('./routes/boms'));
app.use('/bom', require('./routes/bom_araclari'));
app.use('/stok-siniflari', require('./routes/item_classes'));
app.use('/is-merkezleri', require('./routes/work_centers'));
app.use('/is-merkezi-yuku', require('./routes/work_center_load'));
app.use('/is-takvimleri', require('./routes/work_calendars'));
app.use('/uretim-duruslari', require('./routes/production_downtimes'));
app.use('/is-istasyonlari', require('./routes/work_stations'));
app.use('/routings', require('./routes/routings'));
app.use('/satin-alma-talepleri', require('./routes/purchase_requisitions'));
app.use('/satin-alma-teklif-istekleri', require('./routes/rfqs'));
app.use('/satin-alma-teklifleri', require('./routes/purchase_quotations'));
app.use('/satin-alma-anlasmalari', require('./routes/purchase_agreements'));
app.use('/satin-alma-siparisleri', require('./routes/purchase_orders'));
app.use('/mal-kabuller', require('./routes/goods_receipts'));
app.use('/giris-kontrolleri', require('./routes/incoming_inspections'));
app.use('/tedarikci-irsaliyeleri', require('./routes/vendor_delivery_notes'));
app.use('/belge-yonetimi', require('./routes/belge_yonetimi'));
app.use('/uretim-emirleri', require('./routes/production_orders'));
app.use('/uretim-planlari', require('./routes/production_plans'));
app.use('/uretim-emri-tipleri', require('./routes/production_order_types'));
app.use('/stok-depo', require('./routes/item_warehouses'));
app.use('/stok-partileri', require('./routes/item_lots'));
app.use('/kk-kontrol-planlari', require('./routes/qc_control_plans'));
app.use('/kk-stok-planlari', require('./routes/qc_item_plans'));
app.use('/kk-emirleri', require('./routes/qc_orders'));
app.use('/kk-ret-nedenleri', require('./routes/qc_rejection_reasons'));
app.use('/mrp', require('./routes/mrp'));
app.use('/eposta-gonderimleri', require('./routes/email_dispatches'));
app.use('/crm-firsat-asamalari', require('./routes/crm_opportunity_stages'));
app.use('/crm-faaliyet-tipleri', require('./routes/crm_activity_types'));
app.use('/crm-adaylar', require('./routes/crm_leads'));
app.use('/crm-kontaklar', require('./routes/crm_contacts'));
app.use('/crm-firsatlar', require('./routes/crm_opportunities'));
app.use('/crm-faaliyetler', require('./routes/crm_activities'));
app.use('/crm-faaliyet-planlari', require('./routes/crm_activity_plans'));
app.use('/crm-gorevler', require('./routes/crm_tasks'));
app.use('/kod-serileri', require('./routes/number_series'));
app.use('/kategoriler', require('./routes/kategoriler'));
app.use('/kategori-tipleri', require('./routes/category_types'));
app.use('/countries', require('./routes/countries'));
app.use('/para-birimleri', require('./routes/currencies'));
app.use('/cities', require('./routes/cities'));
app.use('/districts', require('./routes/districts'));
app.use('/odeme-kosullari', require('./routes/payment_terms'));
app.use('/teslimat-kosullari', require('./routes/delivery_terms'));
app.use('/languages', require('./routes/languages'));
app.use('/banks', require('./routes/banks'));
app.use('/doviz-kurlari', require('./routes/exchange_rates'));
app.use('/transfer-emirleri', require('./routes/transfer_orders'));
app.use('/sayim-belgeleri', require('./routes/inventory_counts'));
app.use('/uretim-girisleri', require('./routes/production_receipts'));
app.use('/uretim-parametreleri', require('./routes/production_parameters'));
app.use('/fason', require('./routes/fason'));
app.use('/muhasebe-hesaplari', require('./routes/gl_accounts'));
app.use('/muhasebe-belgeleri', require('./routes/journal_entries'));
app.use('/mizan', require('./routes/mizan'));
app.use('/finans-country', require('./routes/finans_ulke'));
app.use('/muhasebe-donemleri', require('./routes/accounting_periods'));
app.use('/finans-raporlar', require('./routes/finans_raporlar'));
app.use('/finans-nakit', require('./routes/finans_nakit'));
app.use('/finans-yaslandirma', require('./routes/finans_yaslandirma'));
app.use('/banka-mutabakat', require('./routes/banka_mutabakat'));
app.use('/sabit-kiymetler', require('./routes/fixed_assets'));
app.use('/gl-butceler', require('./routes/gl_budgets'));
app.use('/bakim-emirleri', require('./routes/maintenance_orders'));
app.post('/bakim/cihaz-verisi', (req, res) => require('./routes/bakim').ingestDevice(req, res));
app.use('/bakim', require('./routes/bakim'));
app.use('/api', require('./routes/dokumanRoutes'));
app.use('/finans-vergi-kodlari', require('./routes/fin_tax_codes'));
app.use('/auth', require('./routes/auth'));
app.use('/kk-uygunsuzluklar', require('./routes/qc_nonconformances'));
app.use('/tahsilat-odemeler', require('./routes/receipts_payments'));
app.use('/cari-hareketleri', require('./routes/partner_ledger_entries'));
app.use('/cari-mutabakat', require('./routes/cari_mutabakat'));
app.use('/kur-farki', require('./routes/kur_farki'));
app.use('/e-belge', require('./routes/e_belge'));
app.use('/belge-kilit', require('./routes/belge_kilit'));
app.use('/fiyat-listeleri', require('./routes/price_lists'));
app.use('/kokpit', require('./routes/kokpit'));
app.use('/audit-log', require('./routes/audit_logs'));
app.use('/sistem-guncelleme', require('./routes/sistem_guncelleme'));
app.use('/meta', require('./routes/meta_ekran'));
app.use('/sql-console', require('./routes/sql_console'));
app.use('/stok-rezervasyonlari', require('./routes/item_reservations'));
app.use('/stok-serileri', require('./routes/item_serials'));
app.use('/kk-capa', require('./routes/qc_capa'));
app.use('/kk-kalite', require('./routes/qc_calibration'));
app.use('/lisanslar', require('./routes/licenses'));
app.use('/stok-ikame', require('./routes/item_substitutes'));
app.use('/crm-ajanda', require('./routes/crm_calendar_entries'));
app.use('/hesap-belirleme-kurallari', require('./routes/account_determination_rules'));
app.use('/fatura-kontrolleri', require('./routes/fatura_kontrolleri'));
app.use('/tedarikci-degerlendirme', require('./routes/supplier_evaluations'));
app.use('/onay-durumlari', require('./routes/approval_statuses'));
app.use('/onay-rolleri', require('./routes/approval_roles'));
app.use('/onay-rotalari', require('./routes/approval_routes'));
app.use('/onay-message-sablonlari', require('./routes/approval_message_templates'));
app.use('/onay-module-kullanimlari', require('./routes/approval_module_usages'));
app.use('/onay-kurallari', require('./routes/approval_rules'));
app.use('/onay-ekranlari', require('./routes/onay_ekranlari'));
app.use('/onay-yetki-devirleri', require('./routes/approval_delegations'));
app.use('/onay-kayitlari', require('./routes/approval_records'));
app.use('/onay-belge-turleri', require('./routes/approval_document_types'));
app.use('/onay-bekleyenler', require('./routes/approval_inbox'));
app.use('/onay-izi', require('./routes/approval_audit'));

// İK / HR
app.use('/hr-personel', require('./routes/hr_employees'));
app.use('/hr-org', require('./routes/hr_org'));
app.use('/hr-izin', require('./routes/hr_leave'));
app.use('/hr-takvim', require('./routes/hr_calendars'));
app.use('/hr-puantaj', require('./routes/hr_attendance'));
app.use('/hr-bordro', require('./routes/hr_payroll'));
app.use('/hr-bordro', require('./routes/hr_bordro_ek'));
app.use('/hr-ise-alim', require('./routes/hr_recruitment'));

// PRJ — Proje Yönetimi
const { createPrjDefRouter } = require('./routes/prj_defs');
app.use('/prj-project-types', createPrjDefRouter('project-types'));
app.use('/prj-project-categories', createPrjDefRouter('project-categories'));
app.use('/prj-project-statuses', createPrjDefRouter('project-statuses'));
app.use('/prj-project-priorities', createPrjDefRouter('project-priorities'));
app.use('/prj-project-roles', createPrjDefRouter('project-roles'));
app.use('/prj-work-item-types', createPrjDefRouter('work-item-types'));
app.use('/prj-work-item-statuses', createPrjDefRouter('work-item-statuses'));
app.use('/prj-work-item-priorities', createPrjDefRouter('work-item-priorities'));
app.use('/prj-relation-types', createPrjDefRouter('relation-types'));
app.use('/projects', require('./routes/projects'));
app.use('/prj-projeler', require('./routes/projects'));
app.use('/work-items', require('./routes/work_items'));
app.use('/prj-isler', require('./routes/work_items'));
app.use('/prj-workflows', require('./routes/prj_workflows'));
app.use('/prj-board', require('./routes/prj_boards'));
app.use('/prj-sprintler', require('./routes/prj_sprints'));
app.use('/prj-budget', require('./routes/prj_budget'));
app.use('/prj-planning', require('./routes/prj_planning'));
app.use('/prj-dashboard', require('./routes/prj_dashboard'));
app.use('/prj-integrations', require('./routes/prj_integrations'));
app.use('/prj-sablonlar', require('./routes/prj_templates'));
app.use('/prj-automations', require('./routes/prj_automations'));
app.use('/prj-riskler', require('./routes/prj_risks'));
app.use('/raporlar', require('./routes/raporlar'));
app.use('/bi', require('./routes/bi'));

const { errorHandler, notFoundHandler } = require('./src/middleware/errorHandler');
app.use(notFoundHandler);
app.use(errorHandler);

// Yerelde IPv6+IPv4 (::); PaaS’ta çoğunlukla 0.0.0.0 / HOST
const server = require('http').createServer(app);
const host = process.env.HOST || (process.env.DATABASE_URL ? '0.0.0.0' : '::');
const listenOpts = host === '::'
  ? { port, host: '::', ipv6Only: false }
  : { port, host };
lifecycle.enableGracefulShutdown({ server, pool, logger });
server.listen(listenOpts, () => {
    console.log(`Sistem http://${host === '::' ? 'localhost' : host}:${port} adresinde çalışıyor.`);
    console.log(`Konsol UI: http://localhost:${port}/`);
    if (startupCheck.production) {
      warnDbStoredSecrets(pool).catch(() => {});
    }
    if (process.env.NODE_ENV !== 'test') {
      try {
        require('./src/services/bakimService').startScheduler();
        require('./src/services/lifecycleService').startLifecycleScheduler();
      } catch (err) {
        console.error('[bakim] zamanlayıcı başlatılamadı:', err.message);
      }
      try {
        require('./src/services/licenseService').startLicenseReminderScheduler();
      } catch (err) {
        console.error('[lisans] hatırlatma başlatılamadı:', err.message);
      }
    }
    if (process.env.NODE_ENV !== 'test' && process.env.TCMB_SCHEDULER !== 'off') {
      try {
        const { startTcmbScheduler } = require('./src/services/tcmbRateService');
        startTcmbScheduler(pool, console);
      } catch (err) {
        console.error('[tcmb] zamanlayıcı başlatılamadı:', err.message);
      }
    }
    if (process.env.NODE_ENV !== 'test') {
      require('./src/services/eBelgeAdapterService').startQueueScheduler(pool, console)
        .catch((err) => console.error('[e-belge] zamanlayıcı başlatılamadı:', err.message));
      const { expireReservations } = require('./src/services/rezervasyonService');
      setInterval(() => {
        expireReservations(pool).catch((err) => console.error('[rezervasyon]', err.message));
      }, 15 * 60 * 1000).unref();
      require('./src/services/bi/kuyruk').kuyrukBaslat()
        .then((d) => { if (!d.hazir) console.warn('[bi]', d.mesaj); })
        .catch((err) => console.error('[bi] kuyruk:', err.message));
      require('./src/services/bi/katalog').registrySenkron(pool)
        .catch((err) => console.warn('[bi] katalog senkron:', err.message));
    }
    // Demo firma + örnek veri (veri silmez) — yalnız SEED_DEMO_DATA=1; canlıda kapalı.
    if (process.env.NODE_ENV !== 'test' && isDemoSeedEnabled()) {
      setImmediate(async () => {
        try {
          const { ensureDemoFirms } = require('./src/bootstrap/ensureDemoFirms');
          const { ensureDemoData } = require('./src/bootstrap/ensureDemoData');
          const { ensureDemoUsers } = require('./src/bootstrap/ensureDemoUsers');
          const users = await ensureDemoUsers(pool);
          if (users?.created) console.log(`[heal] demo kullanıcı oluşturuldu: ${users.created.join(',')}`);
          const firms = await ensureDemoFirms(pool);
          if (!firms?.skipped) {
            console.log(`[heal] firma profilleri: ${firms.count} · yeni: ${(firms.created || []).join(',') || '—'} · yetki+${firms.grants || 0}`);
          }
          const data = await ensureDemoData(pool);
          if (data?.seeded) console.log(`[heal] GIDA örnek veri yüklendi · OG stok: ${data.n}`);
          else if (data?.n != null) console.log(`[heal] örnek veri mevcut · OG stok: ${data.n}`);
        } catch (err) {
          console.error('[heal]', err.message);
        }
      });
    }
});
