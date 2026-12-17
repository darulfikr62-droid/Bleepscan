#!/usr/bin/env bash
# Stop everything started by scripts/start-stack.sh (and stray dev processes).
set -uo pipefail
cd "$(dirname "$0")/.."

stop_pidfile() {
  local f="logs/$1.pid"
  if [ -f "$f" ]; then
    local pid
    pid=$(cat "$f")
    kill "$pid" 2>/dev/null || true
    rm -f "$f"
    echo "[stack] stopped $1"
  fi
}

stop_pidfile web
stop_pidfile api
stop_pidfile correlator
stop_pidfile sepolia-indexer
stop_pidfile bleep-indexer
stop_pidfile sim

# Fallback: match by command for processes started manually.
pkill -f 'bin/sim\.ts' 2>/dev/null || true
pkill -f 'bin/bleep-indexer\.ts' 2>/dev/null || true
pkill -f 'bin/sepolia-indexer\.ts' 2>/dev/null || true
pkill -f 'bin/correlator\.ts' 2>/dev/null || true
pkill -f 'bin/api\.ts' 2>/dev/null || true
pkill -f 'next dev -p' 2>/dev/null || true

echo "[stack] stopped"
