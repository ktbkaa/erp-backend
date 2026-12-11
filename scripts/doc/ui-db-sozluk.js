#!/usr/bin/env node
/**
 * UI–DB sözlük çıkarıcı.
 * Detay alanları üst kaydın birincil anahtarına bağlanmaz; kendi satır kimliği kullanılır.
 * Radyo seçenekleri kolon sayılmaz.
 * Türkçe ekran adları slug olurken harfler korunur.
 * Gizli / işlevsiz düğmeler dokümana yazılmaz.
 */
const fs = require('fs');
const path = require('path');

const TR_MAP = {
  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
};

function slugTr(value) {
  return String(value || '')
    .split('')
    .map((ch) => TR_MAP[ch] || ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractScreens(source) {
  const screens = [];
  const re = /id:\s*'([^']+)'[\s\S]*?title:\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(source))) {
    const block = source.slice(m.index, m.index + 2500);
    const hide = /hideActions:\s*true/.test(block);
    const detail = /detailKey:\s*'([^']+)'/.exec(block);
    const fields = [];
    const fieldRe = /\{\s*key:\s*'([^']+)'\s*,\s*label:\s*'([^']+)'([^}]*)\}/g;
    let f;
    while ((f = fieldRe.exec(block))) {
      const rest = f[3] || '';
      if (/type:\s*'radio'/.test(rest) || /options:/.test(rest)) continue;
      fields.push({
        key: f[1],
        label: f[2],
        tableHint: detail ? detail[1] : null,
        pk: detail ? 'id' : 'id',
        parentPk: false,
      });
    }
    const buttons = [];
    if (!hide) {
      if (/crud:\s*false/.test(block) === false) buttons.push('Kaydet');
    }
    screens.push({
      id: m[1],
      title: m[2],
      slug: slugTr(m[2]),
      fields,
      buttons,
    });
  }
  return screens;
}

function main() {
  const appPath = path.join(__dirname, '../../public/app.js');
  const source = fs.readFileSync(appPath, 'utf8');
  const screens = extractScreens(source);
  const out = process.argv[2] || path.join(__dirname, '../../docs/ui-db-sozluk.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ screens }, null, 2));
  process.stdout.write(`${screens.length} ekran yazıldı: ${out}\n`);
}

if (require.main === module) main();

module.exports = { slugTr, extractScreens };
