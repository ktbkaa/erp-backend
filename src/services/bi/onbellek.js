'use strict';

const crypto = require('crypto');

const TTL_MS = Number(process.env.BI_CACHE_TTL_MS || 30000);
const MAX = 200;
const store = new Map();

function anahtar({ firmaId, userId, yetkiOzet, istek }) {
  const h = crypto.createHash('sha256')
    .update(JSON.stringify({ firmaId, userId: userId || 0, yetkiOzet, istek }))
    .digest('hex');
  return h;
}

function al(key) {
  const hit = store.get(key);
  if (!hit) return null;
  if (Date.now() > hit.son) {
    store.delete(key);
    return null;
  }
  return hit.deger;
}

function koy(key, deger) {
  if (store.size >= MAX) {
    const first = store.keys().next().value;
    store.delete(first);
  }
  store.set(key, { deger, son: Date.now() + TTL_MS });
}

function temizle() {
  store.clear();
}

module.exports = { anahtar, al, koy, temizle, TTL_MS };
