#!/usr/bin/env sh
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
BUN="${BUN:-}"

if [ -z "$BUN" ]; then
  if command -v bun >/dev/null 2>&1; then
    BUN="$(command -v bun)"
  elif [ -x "$HOME/.bun/bin/bun" ]; then
    BUN="$HOME/.bun/bin/bun"
  else
    echo "Bun est requis. Installation de Bun..."
    curl -fsSL https://bun.sh/install | bash
    BUN="$HOME/.bun/bin/bun"
  fi
fi

exec "$BUN" run "$ROOT/scripts/install.ts" "$@"
