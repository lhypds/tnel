#!/bin/bash
# Pull the latest code, then restart tnel under PM2.
#
#   ./restart.sh          the server
#   ./restart.sh agent    the agent
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"

case "${1:-server}" in
  server|agent) ;;
  *) echo "usage: ./restart.sh [agent]" >&2; exit 2 ;;
esac

echo "Restarting..."

cd "$ROOT"

# A release tarball has no history to pull from — degrade to just restarting
# on whatever is already on disk, rather than failing on `git pull`.
if [ -d .git ]; then
  echo "Pulling latest code..."
  git pull --ff-only

  # web/dist (the built dashboard) is git-ignored, so it has to be rebuilt here
  # after every pull, not just when a dependency changes. The agent serves no
  # dashboard, but it does need its dependencies.
  echo "Installing dependencies..."
  pnpm install
  if [ "${1:-server}" = "server" ]; then
    echo "Rebuilding the dashboard..."
    pnpm run build
  fi
else
  echo "Not a git checkout — skipping pull and rebuild."
fi

"$ROOT/start.sh" "$@"
