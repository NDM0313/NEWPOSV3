#!/usr/bin/env bash
# Simulates the ERP: the header commits before the lines exist.
# One SQL transaction that inserts both would hide the bug. This does not.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DB=stock_report_staging
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -f "$ROOT/migrations/20261212190000_sale_final_stock_on_insert.sql"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS notes text"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS total_cost numeric"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS unit_cost numeric"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "ALTER TABLE stock_movements ALTER COLUMN id SET DEFAULT gen_random_uuid()"

SALE=a2000000-0000-4000-8000-000000000099
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM stock_movements WHERE reference_id = '$SALE'"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM sales_items WHERE sale_id = '$SALE'"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM sales WHERE id = '$SALE'"

# Request 1: header only, already final.
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "INSERT INTO sales (id, company_id, status, invoice_no) VALUES ('$SALE', '11111111-1111-1111-1111-111111111111', 'final', 'API-SEQ')"
COUNT=$(sudo -u postgres psql -d "$DB" -tAc "SELECT COUNT(*) FROM stock_movements WHERE reference_id = '$SALE'")
if [ "$COUNT" != "0" ]; then
  echo "FAIL: header insert posted stock before items ($COUNT)" >&2
  exit 1
fi

# Request 2: two lines of the same product, plus a null quantity that must not become 1.
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 <<SQL
INSERT INTO sales_items (sale_id, product_id, quantity, unit_price) VALUES
  ('$SALE', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 3.5, 10),
  ('$SALE', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 4.0, 10),
  ('$SALE', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', NULL, 10);
SQL
COUNT=$(sudo -u postgres psql -d "$DB" -tAc "SELECT COUNT(*) FROM stock_movements WHERE reference_id = '$SALE'")
if [ "$COUNT" != "0" ]; then
  echo "FAIL: items insert posted stock without completion ($COUNT)" >&2
  exit 1
fi

# Request 3: completion, then a retry.
POSTED=$(sudo -u postgres psql -d "$DB" -tAc "SELECT public.complete_sale_stock_posting('$SALE')")
RETRY=$(sudo -u postgres psql -d "$DB" -tAc "SELECT public.complete_sale_stock_posting('$SALE')")
SUM=$(sudo -u postgres psql -d "$DB" -tAc "SELECT COALESCE(SUM(quantity), 0) FROM stock_movements WHERE reference_id = '$SALE'")
echo "posted=$POSTED retry=$RETRY sum=$SUM"
if [ "$POSTED" != "2" ] || [ "$RETRY" != "0" ] || [ "$SUM" != "-7.5" ]; then
  echo "FAIL: expected posted 2, retry 0, sum -7.5" >&2
  exit 1
fi

sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM stock_movements WHERE reference_id = '$SALE'"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM sales_items WHERE sale_id = '$SALE'"
sudo -u postgres psql -d "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM sales WHERE id = '$SALE'"
echo "API_SEQUENCE_OK"
