#!/bin/bash
# Start tnel under PM2. PORT and PM2_NAME come from .env in this folder, the
# rest from config.json.
#
#   ./start.sh          the server
#   ./start.sh agent    the agent
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if ! command -v pm2 >/dev/null 2>&1; then
  echo "pm2 not found — npm install -g pm2" >&2
  exit 1
fi

setting() { node "$ROOT/utils/config.js" get "$1" "${2:-}"; }

PM2_NAME=$(setting pm2_name tnel)
case "${1:-server}" in
  server) ;;
  agent)  PM2_NAME="$PM2_NAME-agent" ;;
  *)      echo "usage: ./start.sh [agent]" >&2; exit 2 ;;
esac

if pm2 describe "$PM2_NAME" >/dev/null 2>&1; then
  echo "Restarting..."
  # PM2 restart keeps the entry it cached when the process was created.
  # Recreate it so changes in ecosystem.config.cjs take effect.
  pm2 delete "$PM2_NAME" >/dev/null
else
  echo "Starting..."
fi
pm2 start ecosystem.config.cjs --only "$PM2_NAME" --update-env

if [ "${1:-server}" = "agent" ]; then
  echo "tnel agent connecting to $(setting server '(no server configured)')"
  echo "what it published: pm2 logs $PM2_NAME"
else
  BASE="http://$(setting host 127.0.0.1):$(setting port 4100)"
  echo "tnel listening on ${BASE}"
  echo "health check: ${BASE}/health"
fi
