#!/bin/bash
# Checkpoint method (read-only) to run on dinserver immediately before an approved apply.
# Usage: checkpoint_before_apply.sh <container> <db> <outdir>   prod: supabase-db postgres /home/ndm313/m70q/checkpoints/<stamp>-pre-sale-stock-fix
set -euo pipefail; umask 077
C=$1; DB=$2; OUT=$3; mkdir -p "$OUT"; cd "$OUT"
docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$C" pg_dump -U postgres -h localhost -d "$DB" -Fc -Z 6 > prod_postgres.dump
docker exec "$C" pg_dumpall -U postgres -h localhost --roles-only --no-role-passwords > prod_roles.sql
docker exec -i "$C" pg_restore -l < prod_postgres.dump > dump.list
docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$C" psql -U postgres -h localhost -d "$DB" -X -At -c "select 'sales='||count(*) from sales" -c "select 'stock_movements='||count(*)||' sum='||coalesce(sum(quantity),0) from stock_movements" -c "select 'sl0028_mv='||count(*) from stock_movements where reference_id='2ba50783-d861-4bf7-9dd4-ff3faf6d4049'" -c "select 'migrations_last='||max(version) from supabase_migrations.schema_migrations" > baseline.txt 2>&1 || true
sha256sum prod_postgres.dump prod_roles.sql dump.list baseline.txt > SHA256SUMS
sha256sum -c SHA256SUMS
test "$(grep -c 'TABLE DATA public stock_movements' dump.list)" -ge 1
echo "CHECKPOINT_OK $OUT"
