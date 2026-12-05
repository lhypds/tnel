#!/usr/bin/env bash
# One-line install of tnel on Linux and macOS:
#
#   curl -fsSL https://raw.githubusercontent.com/lhypds/tnel/master/get.sh | bash
#
# tnel has no release zips: it is installed as a checkout, which is what
# `tnel update` (git pull --ff-only) expects. This clones the repository into
# ~/.tnel, then runs the quick start from there — ./setup.sh, pnpm run build,
# ./install.sh — which leaves the tnel command in ~/.local/bin.
#
# Run it again on a machine that has it and it pulls instead of cloning, so it
# doubles as an upgrade; .env and config.json are untouched either way.
#
#   TNEL_INSTALL_DIR=/opt/tnel   ... | bash   # install somewhere other than ~/.tnel
#   TNEL_INSTALL_REPO=owner/repo ... | bash   # clone a fork
set -euo pipefail

REPO="${TNEL_INSTALL_REPO:-lhypds/tnel}"
INSTALL_DIR="${TNEL_INSTALL_DIR:-$HOME/.tnel}"

die() {
    echo "error: $*" >&2
    exit 1
}

have() { command -v "$1" >/dev/null 2>&1; }

have git || die "git is required to install tnel."
have node || die "tnel needs Node.js >= 18."
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' \
    || die "tnel needs Node.js >= 18 (found $(node --version))."

case "$INSTALL_DIR" in
    ""|"/"|"$HOME"|"$HOME/") die "TNEL_INSTALL_DIR must be a directory of its own, not $INSTALL_DIR." ;;
    /*) ;;
    *) die "TNEL_INSTALL_DIR must be an absolute path (got: $INSTALL_DIR)." ;;
esac

if [ -d "$INSTALL_DIR/.git" ]; then
    echo "==> Updating the tnel checkout in $INSTALL_DIR"
    git -C "$INSTALL_DIR" pull --ff-only
elif [ -e "$INSTALL_DIR" ] && [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
    die "$INSTALL_DIR is not empty and is not a tnel checkout. Move it aside first."
else
    echo "==> Cloning $REPO into $INSTALL_DIR"
    mkdir -p "$(dirname "$INSTALL_DIR")"
    git clone --depth 1 "https://github.com/$REPO.git" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"
chmod +x ./*.sh bin/tnel.js 2>/dev/null || true

# `curl … | bash` leaves stdin pointing at this script, which the child scripts
# must not read: hand them the terminal, or nothing when there is none.
if (: </dev/tty) 2>/dev/null; then
    CHILD_STDIN=/dev/tty
else
    CHILD_STDIN=/dev/null
fi

echo "==> Installing dependencies"
./setup.sh <"$CHILD_STDIN"

echo "==> Building the dashboard"
pnpm run build <"$CHILD_STDIN"

echo "==> Installing the tnel command"
./install.sh <"$CHILD_STDIN"

cat <<EOF

tnel is installed in $INSTALL_DIR

Settings:   $INSTALL_DIR/.env
Upgrade:    tnel update
            (or re-run: curl -fsSL https://raw.githubusercontent.com/$REPO/master/get.sh | bash)
Uninstall:  rm ~/.local/bin/tnel && rm -rf $INSTALL_DIR
EOF
