#!/usr/bin/env bash
# Fails when a migration or deploy-script change has no checkpoint manifest in the same diff.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
BASE="${1:-origin/main}"
if [ "$BASE" = "0000000000000000000000000000000000000000" ] || [ -z "$BASE" ]; then
  BASE="origin/main"
fi
if ! git rev-parse --verify "$BASE" >/dev/null 2>&1; then
  BASE="HEAD~1"
fi
CHANGED="$(git diff --name-only "$BASE" HEAD)"
NEEDS=0
if echo "$CHANGED" | grep -Eq '^(migrations/|deploy/.*\.sh$)'; then
  NEEDS=1
fi
if [ "$NEEDS" = 1 ]; then
  if ! echo "$CHANGED" | grep -q '^docs/safety/checkpoints/'; then
    echo "REFUSED: migrations or deploy scripts changed without docs/safety/checkpoints/" >&2
    exit 1
  fi
  if ! grep -R -q "Do not restore this backup over production" docs/safety/checkpoints/; then
    echo "REFUSED: checkpoint does not forbid restoring an old full database over production" >&2
    exit 1
  fi
fi
if [ -f migrations/20261212190000_sale_final_stock_on_insert.sql ]; then
  if grep -q 'CREATE CONSTRAINT TRIGGER' migrations/20261212190000_sale_final_stock_on_insert.sql; then
    echo "REFUSED: sale posting migration still has a deferred header trigger" >&2
    exit 1
  fi
  if grep -q 'COALESCE(v_item.quantity, 1)' migrations/20261212190000_sale_final_stock_on_insert.sql; then
    echo "REFUSED: sale posting must not default quantity to 1" >&2
    exit 1
  fi
fi
echo "Release checkpoint check passed against $BASE"
