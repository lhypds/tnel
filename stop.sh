#!/bin/bash
# Stop tnel's PM2 process. Its name comes from PM2_NAME in .env. The same as
# `tnel stop`, which is where it is done.
#
#   ./stop.sh          the server
#   ./stop.sh agent    the agent

ROOT="$(cd "$(dirname "$0")" && pwd)"

exec node "$ROOT/bin/tnel.js" stop "$@"
