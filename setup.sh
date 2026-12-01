#!/usr/bin/env bash
# Installs the dependencies (pnpm install), then creates .env and config.json
# in this checkout from .env.example and config.example.json. A file that is
# already there is left as it is.
#
#   ./setup.sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if ! command -v pnpm >/dev/null 2>&1; then
    echo "error: pnpm is not installed (npm install -g pnpm)." >&2
    exit 1
fi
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
    # Both hold the token; keep them to this user.
    chmod 600 "$2"
    echo "Created $2 from $1"
}

create .env.example .env
create config.example.json config.json

echo
echo "Edit them for this machine, then:"
echo "  tnel start"
