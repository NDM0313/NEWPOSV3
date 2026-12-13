#!/usr/bin/env bash
# Isolated rehearsal. Synthetic rows with the confirmed ids and quantities.
# Does not connect to production.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DB=stock_report_repair_rehearsal
RESTORE_DB=stock_report_restore_rehearsal
DUMP=/tmp/stock_report_repair_rehearsal.sql.gz
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$DB\""
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$RESTORE_DB\""
sudo -u postgres createdb "$DB"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE companies (id uuid PRIMARY KEY, name text);
CREATE TABLE sales (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  branch_id uuid,
  invoice_no text,
  status text,
  shipping_status text,
  created_at timestamptz
);
CREATE TABLE sales_items (
  id uuid PRIMARY KEY,
  sale_id uuid NOT NULL,
  product_id uuid NOT NULL,
  variation_id uuid,
  quantity numeric,
  unit_price numeric
);
CREATE TABLE stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  branch_id uuid,
  product_id uuid NOT NULL,
  variation_id uuid,
  quantity numeric NOT NULL,
  movement_type text,
  reference_type text,
  reference_id uuid,
  notes text,
  created_at timestamptz,
  box_change numeric,
  piece_change numeric
);
CREATE TABLE inventory_balance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid,
  product_id uuid,
  branch_id uuid,
  qty numeric,
  boxes numeric,
  pieces numeric
);
CREATE TABLE stock_repair_backup_marker (
  run_id text PRIMARY KEY,
  dump_bytes bigint NOT NULL
);
INSERT INTO companies VALUES ('30bd8592-3384-4f34-899a-f3907e336485', 'DIN CHINA rehearsal');
INSERT INTO stock_movements (company_id, product_id, quantity, movement_type, reference_type, created_at)
VALUES
  ('30bd8592-3384-4f34-899a-f3907e336485', '71c8a39d-b31f-458b-801f-34c964fb9cb1', 30988.67, 'opening', 'opening_balance', '2026-01-01'),
  ('30bd8592-3384-4f34-899a-f3907e336485', '45e72f65-67aa-48b9-8e3b-2533f543e86b', 733.50, 'opening', 'opening_balance', '2026-01-01');
INSERT INTO inventory_balance (company_id, product_id, qty, boxes, pieces) VALUES
  ('30bd8592-3384-4f34-899a-f3907e336485', '71c8a39d-b31f-458b-801f-34c964fb9cb1', 30988.67, -1, -210),
  ('30bd8592-3384-4f34-899a-f3907e336485', '45e72f65-67aa-48b9-8e3b-2533f543e86b', 733.50, 0, 0);
INSERT INTO sales (id, company_id, branch_id, invoice_no, status, shipping_status, created_at) VALUES
  ('2ba50783-d861-4bf7-9dd4-ff3faf6d4049', '30bd8592-3384-4f34-899a-f3907e336485', '92f4184e-ee9b-4b6c-8e76-10ee1d166f55', 'SL-0028', 'final', 'pending', '2026-11-19 12:37:58+00'),
  ('1d7750af-2ef8-4959-99ca-ad4291495508', '30bd8592-3384-4f34-899a-f3907e336485', '92f4184e-ee9b-4b6c-8e76-10ee1d166f55', 'SL-0031', 'final', NULL, '2026-11-21 14:43:41+00'),
  ('87abb7e9-10f5-48a4-92ed-ceb93e60dfdd', '30bd8592-3384-4f34-899a-f3907e336485', '92f4184e-ee9b-4b6c-8e76-10ee1d166f55', 'SL-0032', 'final', NULL, '2026-12-11 17:50:55+00');
INSERT INTO sales_items (id, sale_id, product_id, variation_id, quantity, unit_price) VALUES
  ('06070a64-770b-4263-92b3-226556ab3f95', '2ba50783-d861-4bf7-9dd4-ff3faf6d4049', '71c8a39d-b31f-458b-801f-34c964fb9cb1', NULL, 1725.60, 350),
  ('02469151-3a15-4880-bbbc-3f3a3556f41c', '1d7750af-2ef8-4959-99ca-ad4291495508', '71c8a39d-b31f-458b-801f-34c964fb9cb1', NULL, 2258.50, 350),
  ('b1094207-be44-429f-bef0-ed87de3ba322', '87abb7e9-10f5-48a4-92ed-ceb93e60dfdd', '45e72f65-67aa-48b9-8e3b-2533f543e86b', 'df6daa8a-4790-49c4-8820-de568ff9bfd7', 336.00, 400);
SQL

sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -f "$DIR/01_preflight.sql"
sudo -u postgres pg_dump -d "$DB" | gzip -9 > "$DUMP"
BYTES=$(stat -c '%s' "$DUMP")
sha256sum "$DUMP"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 <<SQL
SET app.stock_repair_dump_bytes = '$BYTES';
\i $DIR/02_backup.sql
SQL
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -f "$DIR/03_apply.sql"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -f "$DIR/03_apply.sql"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 <<SQL
SET app.stock_repair_expect = 'repaired';
\i $DIR/04_verify.sql
SQL
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -f "$DIR/06_cache.sql"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "SELECT product_id, qty FROM inventory_balance ORDER BY qty"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -f "$DIR/05_rollback.sql"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 <<SQL
SET app.stock_repair_expect = 'original';
\i $DIR/04_verify.sql
SQL

# Restore the pre-apply dump into a second isolated database and verify it.
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$RESTORE_DB\""
bash "$DIR/../../../scripts/safety/restore-isolated.sh" "$DUMP" "$RESTORE_DB"
bash "$DIR/../../../scripts/safety/verify-restore.sh" "$RESTORE_DB"
echo "REHEARSAL_OK"
