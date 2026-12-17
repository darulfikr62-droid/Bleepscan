#!/usr/bin/env bash
# Start the full BLEEPSCAN stack for local/autonomous operation.
# Order: sim → workers → api → web. Everything logs to ./logs.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p logs

echo "[stack] installing dependencies (idempotent)…"
npm install --no-audit --no-fund >/dev/null

is_up() { curl -sf -o /dev/null "$1" 2>/dev/null; }

if ! is_up "http://127.0.0.1:8546/rpc/health"; then
  echo "[stack] starting simulator :8546"
  nohup npx tsx apps/explorer/src/bin/sim.ts >logs/sim.log 2>&1 &
  echo $! >logs/sim.pid
  for i in $(seq 1 30); do is_up "http://127.0.0.1:8546/rpc/health" && break; sleep 0.5; done
fi

start_worker() {
  local name="$1" entry="$2"
  if pgrep -f "$entry" >/dev/null 2>&1; then
    echo "[stack] $name already running"
    return
  fi
  echo "[stack] starting $name"
  nohup npx tsx "apps/explorer/src/bin/$entry" >"logs/${name}.log" 2>&1 &
  echo $! >"logs/${name}.pid"
}

start_worker bleep-indexer bleep-indexer.ts
start_worker sepolia-indexer sepolia-indexer.ts
start_worker correlator correlator.ts

if ! is_up "http://127.0.0.1:4010/api/health"; then
  echo "[stack] starting explorer API :4010"
  nohup npx tsx apps/explorer/src/bin/api.ts >logs/api.log 2>&1 &
  echo $! >logs/api.pid
  for i in $(seq 1 30); do is_up "http://127.0.0.1:4010/api/health" && break; sleep 0.5; done
fi

if ! is_up "http://127.0.0.1:3000"; then
  echo "[stack] starting web :3000"
  nohup npm run dev -w bleepscan-web >logs/web.log 2>&1 &
  echo $! >logs/web.pid
fi

echo
echo "[stack] BLEEPSCAN is up:"
echo "   explorer   http://localhost:3000"
echo "   api        http://localhost:4010/api/health"
echo "   simulator  http://localhost:8546/rpc/health"
echo "   logs       ./logs/"
