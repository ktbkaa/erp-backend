#!/usr/bin/env node
'use strict';
/** node_modules içindeki BI ön yüz kütüphanelerini public/vendor altına kopyalar. */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const kopya = [
  ['node_modules/echarts/dist/echarts.min.js', 'public/vendor/echarts.min.js'],
  ['node_modules/gridstack/dist/gridstack-all.js', 'public/vendor/gridstack-all.js'],
  ['node_modules/gridstack/dist/gridstack.min.css', 'public/vendor/gridstack.min.css'],
  ['node_modules/tabulator-tables/dist/js/tabulator.min.js', 'public/vendor/tabulator.min.js'],
  ['node_modules/tabulator-tables/dist/css/tabulator.min.css', 'public/vendor/tabulator.min.css'],
];
for (const [src, dest] of kopya) {
  fs.copyFileSync(path.join(root, src), path.join(root, dest));
  console.log(dest);
}
