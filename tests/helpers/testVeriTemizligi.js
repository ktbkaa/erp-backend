/**
 * Test veri temizliği: bir test dosyasının geliştirme/CI veritabanında bıraktığı kayıtları dosya bitince siler.
 *
 * Kullanım (test dosyasının en üstünde, describe dışında):
 *
 *   require('./helpers/testVeriTemizligi').kur();
 *
 * Çalışma biçimi:
 *   1. Dosya başlamadan önce her `id` kolonlu tablonun en büyük id'si (filigran) kaydedilir.
 *   2. Dosya bitince filigrandan büyük id'li satırlar silinir. Silme `session_replication_role = replica`
 *      ile yapılır: FK / belge-kilidi / değiştirilemez-kayıt tetikleyicileri çalışmaz, bu yüzden sıra gerekmez.
 *      Yalnız bu dosyanın başlangıcından sonra eklenmiş satırlar silinir; mevcut üretim/demo verisine dokunulmaz.
 *   3. node:test dosyaları paralel süreçlerde koşar. Bir dosyanın filigranı başka bir dosyanın satırını silmesin
 *      diye kurulum ile temizlik arasında PostgreSQL advisory kilidi tutulur; kirleten dosyalar sırayla çalışır.
 *      Ayrı bir bağlantı kullanıldığı için test `pool.end()` çağırsa bile temizlik çalışır.
 *
 * Sınır: Aynı veritabanına aynı anda yazan başka bir süreç (çalışan sunucuda elle işlem vb.) varsa onun yeni
 * satırları da filigranın üstünde kalır. Güvenli ve temiz sonuç için `npm run test:isolated` kullanılabilir.
 * Süper kullanıcı olmayan DB rolünde `session_replication_role` ayarlanamaz; bu durumda temizlik atlanır ve uyarılır.
 */
const { Client } = require('pg');
const { before, after } = require('node:test');
const { buildPoolConfig } = require('../../src/utils/dbConfig');

require('dotenv').config();

const KILIT_ANAHTARI = 720181214;

/** `id` kolonu olmayan tablolar: üst kayıt (kullanıcı/firma) filigranına göre silinir. */
const IDSIZ_TABLOLAR = [
  { tablo: 'user_company_permissions', kosullar: [['user_id', 'users'], ['company_id', 'companies']] },
  { tablo: 'e_document_settings', kosullar: [['company_id', 'companies']] },
];

const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const tirnak = (ad) => `"${String(ad).replace(/"/g, '""')}"`;

async function idliTablolar(client) {
  const r = await client.query(
    `SELECT c.table_name
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public' AND c.column_name = 'id' AND c.data_type IN ('integer', 'bigint')
        AND c.table_name <> 'schema_migrations'
      ORDER BY c.table_name`,
  );
  return r.rows.map((x) => x.table_name);
}

async function enBuyukIdler(client, tablolar) {
  if (!tablolar.length) return {};
  const sql = tablolar
    .map((t) => `SELECT '${t}'::text AS tablo, COALESCE(MAX(id), 0)::bigint AS m FROM public.${tirnak(t)}`)
    .join(' UNION ALL ');
  const r = await client.query(sql);
  const o = {};
  for (const x of r.rows) o[x.tablo] = Number(x.m);
  return o;
}

async function filigranAl(client) {
  const tablolar = await idliTablolar(client);
  return { tablolar, maks: await enBuyukIdler(client, tablolar) };
}

async function temizlikTuru(client, filigran) {
  const simdi = await enBuyukIdler(client, filigran.tablolar);
  const silinecek = filigran.tablolar.filter((t) => simdi[t] > (filigran.maks[t] || 0));
  let toplam = 0;
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL session_replication_role = 'replica'");
    for (const { tablo, kosullar } of IDSIZ_TABLOLAR) {
      const parcalar = [];
      for (const [kolon, ust] of kosullar) {
        if (simdi[ust] > (filigran.maks[ust] || 0)) parcalar.push(`${tirnak(kolon)} > ${Number(filigran.maks[ust] || 0)}`);
      }
      if (!parcalar.length) continue;
      const r = await client.query(`DELETE FROM public.${tirnak(tablo)} WHERE ${parcalar.join(' OR ')}`);
      toplam += r.rowCount;
    }
    for (const t of silinecek) {
      const r = await client.query(`DELETE FROM public.${tirnak(t)} WHERE id > $1`, [filigran.maks[t] || 0]);
      toplam += r.rowCount;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  }
  return toplam;
}

/**
 * Kök (dosya düzeyi) before/after kancalarını kaydeder.
 * @param {{ bekleMs?: number }} [secenek] bekleMs: asenkron audit yazımlarının oturması için son tur öncesi bekleme.
 */
function kur(secenek = {}) {
  const bekleMs = secenek.bekleMs ?? 250;
  let client = null;
  let filigran = null;
  let uyar = null;

  before(async () => {
    client = new Client(buildPoolConfig());
    await client.connect();
    await client.query('SELECT pg_advisory_lock($1)', [KILIT_ANAHTARI]);
    const su = await client.query(`SELECT rolsuper FROM pg_roles WHERE rolname = current_user`);
    if (!su.rows[0]?.rolsuper) {
      uyar = 'DB rolü süper kullanıcı değil; session_replication_role ayarlanamaz, test verisi temizliği atlanıyor.';
      return;
    }
    filigran = await filigranAl(client);
  });

  after(async () => {
    if (!client) return;
    try {
      if (uyar) {
        console.warn(`[testVeriTemizligi] ${uyar}`);
      } else if (filigran) {
        await bekle(bekleMs);
        await temizlikTuru(client, filigran);
        await bekle(bekleMs);
        await temizlikTuru(client, filigran);
      }
    } catch (err) {
      console.error(`[testVeriTemizligi] temizlik başarısız: ${err.message}`);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [KILIT_ANAHTARI]).catch(() => null);
      await client.end().catch(() => null);
    }
  });
}

module.exports = { kur, _test: { filigranAl, temizlikTuru } };
