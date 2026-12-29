/* BI pano — ECharts + GridStack + Tabulator. Katalog/sorgu API kullanır; ham SQL yok. */
(function () {
  const state = { grid: null, charts: [], table: null };

  function $(sel) { return document.querySelector(sel); }

  function toastMsg(msg) {
    if (typeof toast === 'function') toast(msg);
    else console.warn(msg);
  }

  async function biApi(path, opts) {
    return api(path, opts);
  }

  function kolonlarTabulator(kolonlar) {
    return (kolonlar || []).map((k) => ({
      title: k.ad || k.id,
      field: k.id,
      headerFilter: 'input',
      sorter: k.rol === 'olcu' ? 'number' : 'string',
    }));
  }

  function grafikOption(tur, sonuc) {
    const boyut = (sonuc.kolonlar || []).find((k) => k.rol === 'boyut') || sonuc.kolonlar[0];
    const olcu = (sonuc.kolonlar || []).find((k) => k.rol === 'olcu') || sonuc.kolonlar[1] || sonuc.kolonlar[0];
    const cats = (sonuc.satirlar || []).map((r) => String(r[boyut.id] ?? ''));
    const vals = (sonuc.satirlar || []).map((r) => Number(r[olcu.id]) || 0);
    if (tur === 'pasta') {
      return {
        tooltip: { trigger: 'item' },
        series: [{ type: 'pie', radius: '65%', data: cats.map((c, i) => ({ name: c, value: vals[i] })) }],
      };
    }
    return {
      tooltip: { trigger: 'axis' },
      grid: { left: 72, right: 16, top: 24, bottom: 40 },
      xAxis: { type: 'category', data: cats, axisLabel: { rotate: cats.length > 8 ? 30 : 0 } },
      yAxis: { type: 'value' },
      series: [{ type: tur === 'cizgi' ? 'line' : 'bar', data: vals, smooth: tur === 'cizgi' }],
    };
  }

  function cizGrafik(el, tur, sonuc) {
    if (!window.echarts) return;
    const chart = window.echarts.init(el);
    chart.setOption(grafikOption(tur, sonuc));
    state.charts.push(chart);
    requestAnimationFrame(() => { try { chart.resize(); } catch (_) { /* ignore */ } });
  }

  async function yuklePortlet(p) {
    return biApi('/bi/sorgu', { method: 'POST', body: JSON.stringify(p.sorgu) });
  }

  async function openBiPano() {
    const root = $('#biPanoRoot');
    if (!root) return;
    state.charts.forEach((c) => { try { c.dispose(); } catch (_) { /* ignore */ } });
    state.charts = [];
    if (state.grid) { try { state.grid.destroy(false); } catch (_) { /* ignore */ } state.grid = null; }
    if (state.table) { try { state.table.destroy(); } catch (_) { /* ignore */ } state.table = null; }

    root.innerHTML = '<div class="bi-status" id="biStatus">Pano yükleniyor…</div><div class="grid-stack" id="biGrid"></div>';
    const status = $('#biStatus');

    let durum = { chromium: {}, kuyruk: {} };
    try { durum = await biApi('/bi/durum'); } catch (_) { /* durum isteğe bağlı */ }

    const portlets = [
      {
        id: 'satis-ay', x: 0, y: 0, w: 6, h: 4, tur: 'bar', baslik: 'Satış sipariş tutarı (ay)',
        sorgu: {
          veri_kumesi: 'satis_siparis',
          boyutlar: ['ay'],
          olculer: [{ alan: 'net_tutar', islem: 'sum' }],
          siralama: [{ alan: 'ay', yon: 'asc' }],
          limit: 24,
        },
      },
      {
        id: 'stok-depo', x: 6, y: 0, w: 6, h: 4, tur: 'pasta', baslik: 'Depo bakiyesi (miktar)',
        sorgu: {
          veri_kumesi: 'stok_bakiye',
          boyutlar: ['depo_adi'],
          olculer: [{ alan: 'miktar', islem: 'sum' }],
          siralama: [{ alan: 'sum_miktar', yon: 'desc' }],
          limit: 12,
        },
      },
      {
        id: 'sa-tablo', x: 0, y: 4, w: 12, h: 5, tur: 'tablo', baslik: 'Satınalma siparişleri',
        sorgu: {
          veri_kumesi: 'satinalma_siparis',
          boyutlar: ['siparis_no', 'siparis_tarihi', 'cari_adi', 'durum'],
          olculer: [{ alan: 'net_tutar', islem: 'sum' }, { alan: 'miktar', islem: 'sum' }],
          siralama: [{ alan: 'siparis_tarihi', yon: 'desc' }],
          limit: 100,
        },
      },
    ];

    const gridEl = $('#biGrid');
    if (!window.GridStack) {
      status.textContent = 'GridStack yüklenemedi.';
      return;
    }
    state.grid = window.GridStack.init({
      column: 12,
      cellHeight: 70,
      margin: 8,
      float: true,
      animate: true,
    }, gridEl);

    for (const p of portlets) {
      const widget = document.createElement('div');
      widget.className = 'grid-stack-item';
      widget.innerHTML = `<div class="grid-stack-item-content bi-portlet">
        <div class="bi-portlet-head"><strong>${p.baslik}</strong></div>
        <div class="bi-portlet-body" id="bi-body-${p.id}"></div>
      </div>`;
      gridEl.appendChild(widget);
      widget.setAttribute('gs-x', String(p.x));
      widget.setAttribute('gs-y', String(p.y));
      widget.setAttribute('gs-w', String(p.w));
      widget.setAttribute('gs-h', String(p.h));
      widget.setAttribute('gs-id', p.id);
      state.grid.makeWidget(widget);
    }

    state.grid.on('resizestop', () => {
      state.charts.forEach((c) => { try { c.resize(); } catch (_) { /* ignore */ } });
    });

    const hatalar = [];
    for (const p of portlets) {
      const body = document.getElementById(`bi-body-${p.id}`);
      try {
        const sonuc = await yuklePortlet(p);
        if (p.tur === 'tablo') {
          if (!window.Tabulator) throw new Error('Tabulator yüklenemedi');
          state.table = new window.Tabulator(body, {
            data: sonuc.satirlar || [],
            columns: kolonlarTabulator(sonuc.kolonlar),
            layout: 'fitColumns',
            height: '100%',
            placeholder: 'Kayıt yok',
            groupBy: sonuc.kolonlar.some((k) => k.id === 'durum') ? 'durum' : undefined,
          });
        } else {
          const chartEl = document.createElement('div');
          chartEl.className = 'bi-chart';
          body.appendChild(chartEl);
          cizGrafik(chartEl, p.tur, sonuc);
        }
      } catch (err) {
        hatalar.push(`${p.baslik}: ${err.message || err}`);
        body.innerHTML = `<div class="bi-empty">${(err && err.message) || 'Yüklenemedi'}</div>`;
      }
    }

    const chromeNot = durum.chromium && durum.chromium.hazir === false
      ? ` · PDF/PNG: ${durum.chromium.mesaj || 'Chromium yok'}`
      : '';
    setTimeout(() => {
      state.charts.forEach((c) => { try { c.resize(); } catch (_) { /* ignore */ } });
    }, 80);
    status.textContent = hatalar.length
      ? `Bazı portletler yüklenemedi. ${hatalar[0]}${chromeNot}`
      : `BI pano hazır · sürükleyip boyutlandırabilirsiniz${chromeNot}`;
  }

  window.openBiPano = openBiPano;
  window.addEventListener('resize', () => {
    state.charts.forEach((c) => { try { c.resize(); } catch (_) { /* ignore */ } });
  });
})();
