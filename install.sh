#!/usr/bin/env bash
# Adds ~/.local/bin/tnel, a link to bin/tnel.js in this checkout.
#
#   ./install.sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LAUNCHER_DIR="$HOME/.local/bin"
LAUNCHER="$LAUNCHER_DIR/tnel"

if ! command -v node >/dev/null 2>&1; then
    echo "error: need Node.js >= 18." >&2
    exit 1
fi

if [ -e "$LAUNCHER" ] && [ ! -L "$LAUNCHER" ]; then
    echo "error: $LAUNCHER already exists and was not created by tnel." >&2
    exit 1
fi

mkdir -p "$LAUNCHER_DIR"
ln -sfn "$ROOT_DIR/bin/tnel.js" "$LAUNCHER"
echo "Installed $LAUNCHER -> $ROOT_DIR/bin/tnel.js"

case ":$PATH:" in
    *":$LAUNCHER_DIR:"*) ;;
    *) echo "Add $LAUNCHER_DIR to your PATH to run \`tnel\` from anywhere." ;;
esac
