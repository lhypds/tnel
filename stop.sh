#!/bin/bash
# Stop tnel's PM2 process. Its name comes from PM2_NAME in .env.
#
#   ./stop.sh          the server
#   ./stop.sh agent    the agent

ROOT="$(cd "$(dirname "$0")" && pwd)"

PM2_NAME=$(node "$ROOT/utils/config.js" get pm2_name tnel 2>/dev/null || echo tnel)
PM2_NAME="${PM2_NAME:-tnel}"
[ "${1:-server}" = "agent" ] && PM2_NAME="$PM2_NAME-agent"

echo "Stopping..."
if pm2 stop "$PM2_NAME" >/dev/null 2>&1; then
  echo "Stopped $PM2_NAME."
else
  echo "$PM2_NAME was not running"
fi
