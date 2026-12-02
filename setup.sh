#!/usr/bin/env bash
# Installs pnpm and pm2 if they are missing, then the dependencies (pnpm install), then creates .env in this checkout
# from .env.example. A .env that is already there is left as it is.
#
#   ./setup.sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

# pnpm installs the dependencies; tnel start/publish run the agent under pm2.
# Either one that is missing is installed globally with npm.
for tool in pnpm pm2; do
    if command -v "$tool" >/dev/null 2>&1; then
        continue
    fi
    if ! command -v npm >/dev/null 2>&1; then
        echo "error: $tool is not installed, and npm (Node.js >= 18) is needed to install it." >&2
        exit 1
    fi
    echo "Installing $tool (npm install -g $tool)..."
    npm install -g "$tool"
done
pnpm install
echo

create() {
    if [ -e "$2" ]; then
        echo "$2 already exists - left as it is"
        return
    fi
    if [ ! -f "$1" ]; then
        echo "error: $1 is missing from $ROOT_DIR." >&2
        exit 1
    fi
    cp "$1" "$2"
    # It holds the token; keep it to this user.
    chmod 600 "$2"
    echo "Created $2 from $1"
}

create .env.example .env

echo
echo "Edit it for this machine, then:"
echo "  tnel start"
