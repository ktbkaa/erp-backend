#!/usr/bin/env bash
# Cloud Agent / yerel geliştirme ortamı için tek komutla çalışır hale getirme.
#
#   bash scripts/cloud/bootstrap.sh install   # build sırasında: paketler, PostgreSQL, DB, .env, migrate, demo veri
#   bash scripts/cloud/bootstrap.sh start     # her açılışta: PostgreSQL + sunucu (+ eksikse demo veri)
#
# Idempotent: tekrar çalıştırmak veriyi silmez. Gerçek parola/token yazılmaz; .env yerelde
# rastgele üretilir ve git'e girmez. DATABASE_URL ortam değişkeni (secret) tanımlıysa yerel
# PostgreSQL kurulmaz, ortam o veritabanını kullanır.
set -euo pipefail

MODE="${1:-start}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

DB_NAME_LOCAL="${ERP_LOCAL_DB_NAME:-ktb_erp}"
PORT_LOCAL="${PORT:-3000}"
TMUX_CONF=/exec-daemon/tmux.portal.conf
tmx() { if [ -f "$TMUX_CONF" ]; then tmux -f "$TMUX_CONF" "$@"; else tmux "$@"; fi; }

use_external_db() { [ -n "${DATABASE_URL:-}" ]; }

install_packages() {
  if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    npm ci --no-audit --no-fund
  fi
  if ! use_external_db && ! command -v psql >/dev/null 2>&1; then
    sudo apt-get update -qq
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql postgresql-contrib
  fi
  command -v tmux >/dev/null 2>&1 || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tmux
}

start_postgres() {
  use_external_db && return 0
  sudo service postgresql start >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do
    sudo -u postgres psql -qAtc 'select 1' >/dev/null 2>&1 && return 0
    sleep 1
  done
  echo "PostgreSQL açılamadı" >&2
  return 1
}

ensure_env_and_db() {
  use_external_db && return 0
  if [ ! -f .env ]; then
    local pw jwt
    pw="$(openssl rand -hex 16)"
    jwt="$(openssl rand -hex 32)"
    sudo -u postgres psql -qc "ALTER USER postgres PASSWORD '$pw';"
    cp .env.example .env
    sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=$pw/; s/^DB_NAME=.*/DB_NAME=$DB_NAME_LOCAL/; s/^DB_HOST=.*/DB_HOST=127.0.0.1/" .env
    {
      echo ""
      echo "# bootstrap.sh tarafından üretildi (yerel geliştirme; canlıda kullanmayın)"
      echo "JWT_SECRET=$jwt"
      echo "SEED_DEMO_DATA=1"
      echo "ERP_AUTH_SOFT=1"
      echo "ERP_LOCAL_DEFAULT_USER=owner"
    } >> .env
  fi
  if ! sudo -u postgres psql -qAtc "select 1 from pg_database where datname='$DB_NAME_LOCAL'" | grep -q 1; then
    sudo -u postgres psql -qc "CREATE DATABASE $DB_NAME_LOCAL;"
  fi
}

migrate() { npm run migrate --silent >/tmp/erp-migrate.log 2>&1 || { tail -20 /tmp/erp-migrate.log; return 1; }; }

wait_ready() {
  for _ in $(seq 1 60); do
    curl -fsS "http://127.0.0.1:$PORT_LOCAL/ready" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

demo_missing() {
  use_external_db && return 1
  local n
  n="$(node -e 'require("dotenv").config();const p=require("./db");p.query("select count(*)::int n from companies where company_code=$1",["MARVEL"]).then(r=>{console.log(r.rows[0].n);return p.end()}).catch(()=>{console.log(1);process.exit(0)})' 2>/dev/null | tail -1)"
  [ "${n:-1}" = "0" ]
}

seed_demo() {
  demo_missing || return 0
  wait_ready || { echo "sunucu hazır değil, demo veri atlandı" >&2; return 1; }
  npm run demo:marvel --silent >/tmp/erp-seed-marvel.log 2>&1 || true
  npm run qa:ornek-all --silent >/tmp/erp-seed-ornek.log 2>&1 || true
  node scripts/marvel-stok-10000.js >/tmp/erp-seed-stok.log 2>&1 || true
  # demo script'leri izlenen rapor dosyalarını yeniden yazar; çalışma ağacını temiz bırak
  git checkout -- docs/metal-marvel/evidence docs/qa 2>/dev/null || true
}

server_running() { curl -fsS "http://127.0.0.1:$PORT_LOCAL/health" >/dev/null 2>&1; }

case "$MODE" in
  install)
    install_packages
    start_postgres
    ensure_env_and_db
    migrate
    if demo_missing; then
      nohup node index.js >/tmp/erp-install-server.log 2>&1 &
      SRV=$!
      seed_demo || true
      kill "$SRV" 2>/dev/null || true
      wait "$SRV" 2>/dev/null || true
    fi
    echo "install tamam"
    ;;
  start)
    start_postgres
    ensure_env_and_db
    migrate
    if ! server_running; then
      tmx has-session -t erp-server 2>/dev/null || tmx new-session -d -s erp-server -c "$ROOT" -- bash -lc 'npm start 2>&1 | tee /tmp/erp-server.log; exec bash'
    fi
    if demo_missing; then
      tmx has-session -t erp-seed 2>/dev/null || tmx new-session -d -s erp-seed -c "$ROOT" -- bash -lc "bash scripts/cloud/bootstrap.sh seed 2>&1 | tee /tmp/erp-seed.log; exec bash"
    fi
    echo "start tamam"
    ;;
  seed)
    seed_demo
    ;;
  *)
    echo "Kullanım: bootstrap.sh install|start|seed" >&2
    exit 2
    ;;
esac
