const PG = {
  '23503': {
    kategori: 'foreign_key',
    onem: 'hata',
    aciklama: 'Bu kayıt, başka bir tabloda kullanılan bir veriye bağlı olduğu için silinemedi veya güncellenemedi. İlgili kaydı kullanan bağlantılı kayıtlar kontrol edilmelidir.',
    oneri: 'Bağlı kayıtları bulun, ilişkiyi düzeltin veya işlemi bağlı kayıtlar kaldırıldıktan sonra tekrarlayın.',
  },
  '23505': {
    kategori: 'unique',
    onem: 'hata',
    aciklama: 'Kaydedilmeye çalışılan bilgi sistemde zaten mevcut. İlgili alanda benzersiz olması gereken bir değer tekrar kullanılmış.',
    oneri: 'Aynı kod veya benzersiz değeri kontrol edin ve farklı bir değer girin.',
  },
  '23502': {
    kategori: 'not_null',
    onem: 'hata',
    aciklama: 'Zorunlu bir alan boş bırakıldığı için kayıt yazılamadı.',
    oneri: 'Zorunlu alanları doldurup işlemi yeniden kaydedin.',
  },
  '23514': {
    kategori: 'check',
    onem: 'hata',
    aciklama: 'Girilen değer izin verilen kuralların dışında kaldığı için kayıt reddedildi.',
    oneri: 'Alan değerini izin verilen aralığa göre düzeltin.',
  },
  '40P01': {
    kategori: 'deadlock',
    onem: 'kritik',
    aciklama: 'İki işlem birbirinin kilitlediği kaydı beklediği için veritabanı işlemi durduruldu.',
    oneri: 'İşlemi kısa süre sonra yeniden deneyin.',
  },
  '57014': {
    kategori: 'timeout',
    onem: 'kritik',
    aciklama: 'Sorgu izin verilen sürede tamamlanamadığı için iptal edildi.',
    oneri: 'Filtreleri daraltın ve işlemi yeniden deneyin.',
  },
  '40001': {
    kategori: 'serialization',
    onem: 'hata',
    aciklama: 'Eşzamanlı güncelleme çakışması nedeniyle işlem geri alındı.',
    oneri: 'Kaydı yenileyip işlemi tekrar kaydedin.',
  },
  '08006': {
    kategori: 'connection',
    onem: 'kritik',
    aciklama: 'Veritabanı bağlantısı işlem sırasında koptu.',
    oneri: 'Bağlantının düzelmesini bekleyip işlemi yeniden deneyin.',
  },
  '08001': {
    kategori: 'connection',
    onem: 'kritik',
    aciklama: 'Veritabanına bağlanılamadı.',
    oneri: 'Veritabanı servisinin ayakta olduğunu kontrol edin.',
  },
  '53300': {
    kategori: 'connection',
    onem: 'kritik',
    aciklama: 'Veritabanı bağlantı limiti dolduğu için işlem başlatılamadı.',
    oneri: 'Açık işlemlerin bitmesini bekleyip yeniden deneyin.',
  },
  '42P01': {
    kategori: 'sql',
    onem: 'kritik',
    aciklama: 'Sorguda adı geçen tablo bulunamadı.',
    oneri: 'İlgili ekranın veritabanı nesnelerini kontrol edin.',
  },
  '42703': {
    kategori: 'sql',
    onem: 'kritik',
    aciklama: 'Sorguda adı geçen kolon bulunamadı.',
    oneri: 'Ekran ile veritabanı şemasının uyumunu kontrol edin.',
  },
  '22P02': {
    kategori: 'data',
    onem: 'hata',
    aciklama: 'Girilen değer beklenen sayı, tarih veya veri biçimine uymuyor.',
    oneri: 'Alan biçimini kontrol edip değeri düzeltin.',
  },
};

const HTTP = {
  400: 'İstek geçersiz olduğu için işlem tamamlanamadı.',
  401: 'Oturum doğrulanamadığı için işlem reddedildi.',
  403: 'Kullanıcının bu işlem için yetkisi yok.',
  404: 'İstenen kayıt veya adres bulunamadı.',
  409: 'İşlem mevcut kayıt veya iş kuralı ile çakıştı.',
  423: 'Kullanıcının işlemleri yönetici tarafından durdurulduğu için kayıt yapılamadı.',
  500: 'Sunucu işlemi beklenmeyen bir hatayla durdu.',
};

function classifyError(input = {}) {
  const code = String(input.error_code || input.code || '').trim();
  const status = Number(input.http_status || input.status || 0);
  const message = String(input.error_message || input.message || '');
  if (PG[code]) {
    return { kod: code, ...PG[code], kaynak: 'postgresql' };
  }
  if (code === 'ECONNREFUSED' || /ECONNREFUSED/.test(message)) {
    return {
      kod: 'ECONNREFUSED', kategori: 'connection', onem: 'kritik', kaynak: 'node',
      aciklama: 'Bağlanılmak istenen servis bağlantıyı reddetti.',
      oneri: 'İlgili servisin çalıştığını kontrol edip işlemi yeniden deneyin.',
    };
  }
  if (code === 'ETIMEDOUT' || /timeout/i.test(message) || code === 'ABORT_ERR') {
    return {
      kod: code || 'TIMEOUT', kategori: 'timeout', onem: 'kritik', kaynak: 'node',
      aciklama: 'İşlem zaman aşımına uğradı.',
      oneri: 'İşlemi yeniden deneyin. Süre aşımı sürerse sistem yöneticisine bildirin.',
    };
  }
  if (status >= 500) {
    return { kod: String(status), kategori: 'http', onem: 'kritik', kaynak: 'http', aciklama: HTTP[500], oneri: 'Hata kaydındaki işlem zincirini inceleyin.' };
  }
  if (HTTP[status]) {
    return {
      kod: String(status), kategori: 'http', onem: status >= 500 ? 'kritik' : 'hata', kaynak: 'http',
      aciklama: HTTP[status], oneri: 'İşlem adımlarını ve girilen bilgileri kontrol edin.',
    };
  }
  if (/express|ValidationError/i.test(message) || input.name === 'ValidationError') {
    return {
      kod: code || 'EXPRESS', kategori: 'express', onem: 'hata', kaynak: 'express',
      aciklama: 'İstek, uygulama doğrulamasından geçemedi.',
      oneri: 'Gönderilen alanları ve zorunlu bilgileri kontrol edin.',
    };
  }
  return {
    kod: code || null,
    kategori: 'genel',
    onem: status >= 500 || /fatal|panic/i.test(message) ? 'kritik' : 'hata',
    kaynak: 'genel',
    aciklama: message ? `İşlem hata ile durdu: ${message}` : 'İşlem sırasında sınıflandırılamayan bir hata oluştu.',
    oneri: 'Trace olay sırasını inceleyerek hatanın oluştuğu adımı kontrol edin.',
  };
}

function tableFromSql(sql) {
  const m = String(sql || '').match(/\b(?:from|into|update|join)\s+([a-zA-Z0-9_."]+)/i);
  return m ? m[1].replace(/"/g, '') : null;
}

function isErrorEvent(ev) {
  return ev.severity === 'hata' || ev.severity === 'kritik' || Boolean(ev.error_code) || Number(ev.http_status) >= 400;
}

function analyzeTrace(events = []) {
  const ordered = [...events].sort((a, b) => (a.seq_no || 0) - (b.seq_no || 0));
  const errors = ordered.filter(isErrorEvent);
  const groups = new Map();
  for (const ev of errors) {
    const key = ev.correlation_id || ev.request_id || 'genel';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ev);
  }
  const zincirler = [];
  for (const [key, list] of groups) {
    const root = list[0];
    const classified = classifyError(root);
    zincirler.push({
      correlation_id: key,
      root_seq: root.seq_no,
      root_code: classified.kod,
      secondary: list.slice(1).map((e) => e.seq_no),
      events: list.map((e) => e.seq_no),
    });
  }
  const repeats = {};
  for (const ev of errors) {
    const key = `${ev.error_code || ev.http_status || ''}|${ev.error_message || ''}`;
    repeats[key] = (repeats[key] || 0) + 1;
  }
  const tekrarlar = Object.entries(repeats).filter(([, n]) => n > 1).map(([key, n]) => ({ key, adet: n }));
  const first = errors[0] || null;
  const classified = first ? classifyError(first) : null;
  const rollback = ordered.some((e) => e.tx_state === 'ROLLBACK' || e.event_type === 'TX_ROLLBACK');
  const commit = ordered.some((e) => e.tx_state === 'COMMIT' || e.event_type === 'TX_COMMIT');
  const failedSql = ordered.find((e) => e.event_type === 'SQL' && (e.error_code || e.severity === 'hata' || e.severity === 'kritik'));
  const table = failedSql ? (failedSql.table_name || tableFromSql(failedSql.sql_text)) : null;
  const flow = ordered
    .filter((e) => ['UI', 'API', 'SERVICE', 'SAYFA', 'HATA', 'SQL', 'TX_BEGIN', 'TX_COMMIT', 'TX_ROLLBACK'].includes(e.event_type))
    .slice(0, 40)
    .map((e) => e.user_action || e.endpoint || e.service_name || e.sql_command || e.event_type);
  const critical = errors.filter((e) => (e.severity === 'kritik') || classifyError(e).onem === 'kritik').length;
  return {
    summary_text: first
      ? `Kullanıcı işlemi sırasında ${classified.aciklama}`
      : 'Trace sırasında hata oluşmadı. İşlem akışı kaydedildi.',
    module_name: first?.module_name || ordered.find((e) => e.module_name)?.module_name || null,
    screen_id: first?.screen_id || ordered.find((e) => e.screen_id)?.screen_id || null,
    error_at: first?.event_at || null,
    technical_text: first ? `${first.error_code || first.http_status || ''} ${first.error_message || ''}`.trim() : null,
    probable_cause: classified?.aciklama || null,
    user_impact: first
      ? (rollback ? 'İşlem tamamlanmadı ve veritabanı değişikliği geri alındı.' : 'İşlem kullanıcıya hata olarak döndü.')
      : 'Kullanıcı işlemi hata almadan izlendi.',
    completed: !first,
    tx_outcome: rollback ? 'ROLLBACK' : commit ? 'COMMIT' : null,
    suggestion: classified?.oneri || null,
    root_error_code: classified?.kod || null,
    error_count: errors.length,
    critical_count: critical,
    analysis_json: {
      akis: flow,
      zincirler,
      tekrarlar,
      etkilenen_tablo: table,
      kok_neden: first ? { seq_no: first.seq_no, kod: classified.kod, aciklama: classified.aciklama } : null,
      ikincil: zincirler.flatMap((z) => z.secondary),
      sinif: classified,
    },
  };
}

module.exports = { classifyError, analyzeTrace, tableFromSql, PG, HTTP };
