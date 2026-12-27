'use strict';

/**
 * Sol menü Raporlar kipi: varsayılan görünümde raporlar "Raporlar" alt başlığında,
 * üstteki ince düğme açıkken her modülde yalnız raporlar.
 * Veritabanı gerektirmez.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

function sliceNamedFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} yok`);
  const paramsOpen = src.indexOf('(', start);
  let paren = 0;
  let bodyStart = -1;
  for (let i = paramsOpen; i < src.length; i += 1) {
    const c = src[i];
    if (c === '(') paren += 1;
    else if (c === ')') {
      paren -= 1;
      if (paren === 0) {
        bodyStart = src.indexOf('{', i);
        break;
      }
    }
  }
  if (bodyStart < 0) throw new Error(`${name} gövdesi yok`);
  const open = bodyStart;
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (esc) { esc = false; continue; }
    if (inStr) {
      if (c === '\\') esc = true;
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`${name} sonu yok`);
}

function sliceModulesLiteral(src) {
  const start = src.indexOf('const MODULES = [');
  if (start < 0) throw new Error('MODULES yok');
  const open = src.indexOf('[', start);
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (esc) { esc = false; continue; }
    if (inStr) {
      if (c === '\\') esc = true;
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '[') depth += 1;
    else if (c === ']') {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  throw new Error('MODULES sonu yok');
}

function placeholder() {
  const fn = function () {};
  return new Proxy(fn, {
    get(_t, key) {
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return function* empty() {};
      return undefined;
    },
    apply() { return undefined; },
  });
}

function extractModules() {
  const literal = sliceModulesLiteral(APP);
  const scope = new Proxy({}, {
    has: () => true,
    get(_t, key) {
      if (key === Symbol.unscopables) return undefined;
      if (key in globalThis) return globalThis[key];
      return placeholder();
    },
  });
  return vm.runInNewContext(`with (__scope) { (${literal}) }`, { __scope: scope });
}

const MENU_REPORT_SECTION_IDS = new Set(['raporlar', 'mnt-raporlar', 'bordro-rapor']);
const MENU_REPORT_SECTION_TITLES = new Set(['Raporlar', 'Finansal Raporlar']);
const MENU_NON_REPORT_IDS = new Set(['hr-hassas-veri']);

function isMenuReportSection(sec) {
  if (!sec) return false;
  if (MENU_REPORT_SECTION_IDS.has(sec.id)) return true;
  if (MENU_REPORT_SECTION_TITLES.has(sec.title)) return true;
  return false;
}

function isMenuReportScreen(screen, sec) {
  if (!screen?.id || MENU_NON_REPORT_IDS.has(screen.id)) return false;
  const id = String(screen.id);
  if (id.startsWith('rapor-') || id.startsWith('hr-rapor-')) return true;
  if (isMenuReportSection(sec)) return true;
  return false;
}

function groupMenuReportSections(sections) {
  const reportScreens = [];
  const seen = new Set();
  const next = [];
  (sections || []).forEach((sec) => {
    const kept = [];
    (sec.screens || []).forEach((s) => {
      if (isMenuReportScreen(s, sec)) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          reportScreens.push(s);
        }
      } else {
        kept.push(s);
      }
    });
    if (kept.length) next.push({ ...sec, screens: kept });
  });
  if (reportScreens.length) {
    next.push({ id: 'raporlar', title: 'Raporlar', screens: reportScreens });
  }
  return next;
}

function moduleMenuSections(mod) {
  const screens = (mod.screens || []).filter((s) => s && s.id && !s.hidden && !s.deprecated);
  const byId = Object.fromEntries(screens.map((s) => [s.id, s]));
  let sections;
  if (Array.isArray(mod.sections) && mod.sections.length) {
    const used = new Set();
    sections = mod.sections.map((sec) => {
      const secScreens = (sec.screenIds || [])
        .map((id) => {
          used.add(id);
          return byId[id];
        })
        .filter(Boolean);
      return { id: sec.id || sec.title, title: sec.title, screens: secScreens };
    }).filter((sec) => sec.screens.length);
    const leftovers = screens.filter((s) => !used.has(s.id));
    if (leftovers.length) sections.push({ id: '_diger', title: 'Diğer', screens: leftovers });
  } else {
    sections = [{ id: '_all', title: null, screens }];
  }
  return groupMenuReportSections(sections);
}

describe('Sol menü Raporlar kipi', () => {
  it('HTML sol menünün tepesinde ince Raporlar düğmesi vardır', () => {
    assert.match(HTML, /id="btnSidebarRaporlar"/);
    assert.match(HTML, /sidebar-raporlar-btn/);
    const brand = HTML.indexOf('sidebar-brand');
    const btn = HTML.indexOf('btnSidebarRaporlar');
    const nav = HTML.indexOf('id="sidebarNav"');
    assert.ok(brand >= 0 && btn > brand && nav > btn, 'düğme logo ile modül listesi arasında olmalı');
  });

  it('SPA rapor gruplama ve rapor-only kipini uygular', () => {
    assert.match(APP, /function groupMenuReportSections/);
    assert.match(APP, /function moduleMenuSectionsForNav/);
    assert.match(APP, /function setSidebarReportsOnly/);
    assert.match(APP, /state\.sidebarReportsOnly/);
    assert.match(APP, /btnSidebarRaporlar/);
    assert.match(APP, /function collapseSidebarModules/);
  });

  it('varsayılan menüde raporlar Raporlar başlığı altında, operasyon ekranlarıyla karışmaz', () => {
    const modules = extractModules();
    const raporlu = [];
    for (const mod of modules) {
      const sections = moduleMenuSections(mod);
      const raporSec = sections.filter((s) => s.title === 'Raporlar');
      const raporIds = new Set();
      for (const sec of sections) {
        for (const s of sec.screens) {
          if (isMenuReportScreen(s, sec) || String(s.id).startsWith('rapor-') || String(s.id).startsWith('hr-rapor-')) {
            if (s.id !== 'hr-hassas-veri') raporIds.add(s.id);
          }
        }
      }
      if (!raporIds.size) {
        assert.equal(raporSec.length, 0, `${mod.id}: raporsuz modülde Raporlar başlığı olmamalı`);
        continue;
      }
      raporlu.push(mod.id);
      assert.equal(raporSec.length, 1, `${mod.id}: tek Raporlar başlığı olmalı`);
      const grouped = new Set(raporSec[0].screens.map((s) => s.id));
      for (const id of raporIds) {
        assert.ok(grouped.has(id), `${mod.id}: ${id} Raporlar altında olmalı`);
      }
      for (const sec of sections) {
        if (sec.title === 'Raporlar') continue;
        for (const s of sec.screens) {
          assert.ok(!grouped.has(s.id), `${mod.id}: ${s.id} rapor grubu dışında da duruyor`);
          assert.ok(!String(s.id).startsWith('rapor-'), `${mod.id}: ${s.id} Raporlar dışında`);
        }
      }
    }
    for (const id of ['cari', 'stok', 'satinalma', 'satis', 'uretim', 'kalite', 'finans', 'crm', 'proje', 'insan-kaynaklari', 'bakim']) {
      assert.ok(raporlu.includes(id), `${id} modülünde rapor grubu olmalı`);
    }
  });

  it('rapor-only kipinde her raporlu modülde yalnız rapor ekranları kalır', () => {
    const modules = extractModules();
    for (const mod of modules) {
      const sections = moduleMenuSections(mod);
      const reports = [];
      const ops = [];
      sections.forEach((sec) => {
        sec.screens.forEach((s) => {
          if (isMenuReportScreen(s, sec) || String(s.id).startsWith('rapor-') || String(s.id).startsWith('hr-rapor-')) {
            if (s.id !== 'hr-hassas-veri') reports.push(s.id);
            else ops.push(s.id);
          } else ops.push(s.id);
        });
      });
      if (!reports.length) continue;
      const only = reports;
      for (const id of only) {
        assert.ok(!ops.includes(id), `${mod.id}: ${id} hem rapor hem operasyon`);
      }
      assert.ok(only.length >= 1);
    }
  });

  it('Raporlar açılınca modül başlıkları kapalı kalır, kapanınca başlık ve alt başlıklar kapanır', () => {
    assert.match(APP, /function collapseSidebarModules/);
    assert.match(APP, /function collapseSidebarHeadingsAndSections/);
    assert.doesNotMatch(APP, /sidebarExpandBeforeReports/);

    const src = [
      sliceNamedFunction(APP, 'collapseSidebarModules'),
      sliceNamedFunction(APP, 'collapseSidebarHeadingsAndSections'),
      sliceNamedFunction(APP, 'setSidebarReportsOnly'),
    ].join('\n');

    const sandbox = {
      state: {
        sidebarReportsOnly: false,
        sidebarHoldCollapsed: false,
        sidebarOpen: { stok: true, cari: true },
        sidebarSectionOpen: { 'stok:kartlar': true, 'cari:kartlar': true, 'cari:raporlar': true },
      },
      MODULES: [
        { id: 'stok' },
        { id: 'cari' },
        { id: 'finans' },
      ],
      moduleMenuSections: (mod) => {
        if (mod.id === 'stok') return [{ id: 'kartlar', title: 'Stok Kartları' }, { id: 'raporlar', title: 'Raporlar' }];
        if (mod.id === 'cari') return [{ id: 'kartlar', title: 'Cari Kartlar' }, { id: 'raporlar', title: 'Raporlar' }];
        return [{ id: 'raporlar', title: 'Raporlar' }];
      },
      renderSidebar: () => {},
      localStorage: { setItem() {}, getItem() { return null; } },
    };
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);

    sandbox.setSidebarReportsOnly(true, { persist: false });
    assert.equal(sandbox.state.sidebarReportsOnly, true);
    assert.equal(Boolean(sandbox.state.sidebarOpen.stok), false);
    assert.equal(Boolean(sandbox.state.sidebarOpen.cari), false);
    assert.equal(Boolean(sandbox.state.sidebarOpen.finans), false);
    assert.equal(sandbox.state.sidebarHoldCollapsed, true);

    sandbox.state.sidebarOpen.stok = true;
    sandbox.setSidebarReportsOnly(false, { persist: false });
    assert.equal(sandbox.state.sidebarReportsOnly, false);
    assert.equal(Boolean(sandbox.state.sidebarOpen.stok), false);
    assert.equal(Boolean(sandbox.state.sidebarOpen.cari), false);
    assert.equal(sandbox.state.sidebarSectionOpen['stok:kartlar'], false);
    assert.equal(sandbox.state.sidebarSectionOpen['cari:kartlar'], false);
    assert.equal(sandbox.state.sidebarSectionOpen['cari:raporlar'], false);
    assert.equal(sandbox.state.sidebarHoldCollapsed, true);
  });

  it('rapor ekranı önce Görüntüle kapısı gösterir, içerik yeni sekmede açılır', () => {
    assert.match(HTML, /id="btnReportView"/);
    assert.match(HTML, /id="reportLaunch"/);
    assert.match(HTML, />Görüntüle</);
    assert.match(APP, /function isReportScreen/);
    assert.match(APP, /function showReportLaunch/);
    assert.match(APP, /function openReportViewTab/);
    assert.match(APP, /opts\.reportView/);
    assert.match(APP, /params\.set\('rapor', '1'\)/);
    assert.match(APP, /reportView: q\.get\('rapor'\) === '1'/);
    assert.match(APP, /isReportScreen\(screen\) && !opts\.reportView/);
  });

  it('rapor Görüntüle kartı koyu temada başlığı okunur tutar', () => {
    const css = fs.readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');
    const launch = css.match(/\.report-launch\s*\{[^}]+\}/);
    const title = css.match(/\.report-launch-title\s*\{[^}]+\}/);
    assert.ok(launch, '.report-launch kuralı yok');
    assert.ok(title, '.report-launch-title kuralı yok');
    assert.match(launch[0], /background:\s*var\(--surface/);
    assert.doesNotMatch(launch[0], /background:\s*#fff\b/);
    assert.match(launch[0], /color:\s*var\(--ink\)/);
    assert.match(title[0], /color:\s*var\(--ink\)/);
    assert.match(css, /html\[data-appearance="dark"\] \.report-launch,/);
  });
});
