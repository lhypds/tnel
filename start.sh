#!/bin/bash
# Start tnel under PM2. PORT and PM2_NAME come from .env in this folder, the
# rest from config.json. The same as `tnel start`, which is where it is done.
#
#   ./start.sh          the server
#   ./start.sh agent    the agent
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "node not found" >&2
  exit 1
fi

exec node "$ROOT/bin/tnel.js" start "$@"
