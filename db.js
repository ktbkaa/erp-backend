require('dotenv').config();
const { Pool, types } = require('pg');
const { buildPoolConfig } = require('./src/utils/dbConfig');

// DATE kolonlarını YYYY-MM-DD string olarak döndür. JS Date + JSON UTC dönüşümü
// gün bazlı tarihi bir gün kaydırır.
types.setTypeParser(1082, (value) => value);

const pool = new Pool(buildPoolConfig());

pool.on('error', (err) => {
    console.error('Beklenmeyen PostgreSQL havuz hatası:', err);
});

pool.query('SELECT 1')
    .then(() => console.log('Veritabanı bağlantı havuzu (Pool) hazır.'))
    .catch((err) => console.error('Veritabanı bağlantısında pürüz:', err.message));

module.exports = pool;
