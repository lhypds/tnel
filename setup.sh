#!/usr/bin/env bash
# Installs the dependencies (pnpm install), then creates .env in this checkout
# from .env.example. A .env that is already there is left as it is.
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
    # It holds the token; keep it to this user.
    chmod 600 "$2"
    echo "Created $2 from $1"
}

create .env.example .env

echo
echo "Edit it for this machine, then:"
echo "  tnel start"
