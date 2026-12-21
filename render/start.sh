#!/usr/bin/env bash
# Starts the entire Exchange-Lab stack inside one container (Render free web
# service): Redis, schema sync, API, engine, ledger worker, WebSocket server,
# Next.js web app, and Caddy as the public gateway on $PORT.
set -euo pipefail

cd /app

echo "[start] starting redis on 127.0.0.1:6379"
redis-server \
  --bind 127.0.0.1 \
  --port 6379 \
  --save "" \
  --appendonly no \
  --daemonize yes

for _ in $(seq 1 50); do
  if redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null | grep -q PONG; then
    break
  fi
  sleep 0.2
done
export REDIS_URL="redis://127.0.0.1:6379"

echo "[start] syncing database schema"
cd /app/packages/db
npx prisma db push
cd /app
node /app/packages/db/render-init.mjs
node /app/packages/db/seed-market-history.mjs

pids=()
start() {
  local name="$1"
  shift
  "$@" &
  local pid=$!
  pids+=("$pid")
  echo "[start] $name pid=$pid"
}

# Render injects PORT for Caddy; each Node service reads PORT too, so pass the
# internal ports explicitly.
start engine bash -c 'cd /app/packages/engine && exec node dist/index.js'
start ledger bash -c 'cd /app/packages/db && exec node dist/ledgerWorker.js'
start api env PORT=3001 bash -c 'cd /app/packages/api && exec node dist/index.js'
start ws env PORT=3002 bash -c 'cd /app/packages/ws && exec node dist/index.js'
start web env PORT=3000 bash -c 'cd /app/packages/web && exec /app/packages/node_modules/.bin/next start -p 3000'
start caddy env XDG_DATA_HOME=/tmp/caddy/data XDG_CONFIG_HOME=/tmp/caddy/config bash -c 'exec caddy run --config /app/render/Caddyfile --adapter caddyfile'

set +e
wait -n "${pids[@]}"
status=$?
set -e

echo "[start] a service exited (status $status); stopping the rest"
kill "${pids[@]}" 2>/dev/null || true
wait 2>/dev/null || true
exit "$status"
