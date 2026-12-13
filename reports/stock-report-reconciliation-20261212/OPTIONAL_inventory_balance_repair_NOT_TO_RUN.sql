-- OPTIONAL cache alignment for two DIN CHINA products. DO NOT RUN.
-- 2026-12-12 18:17 UTC read: 0003-3 has three variations and its cache 733.50
-- equals the full signed ledger. Do not repair 0003-3.
-- Confirmed missing stock movements, not inserted by this file:
--   SL-0028 sale 2ba50783-d861-4bf7-9dd4-ff3faf6d4049 item 06070a64-770b-4263-92b3-226556ab3f95 qty 1725.60
--   SL-0031 sale 1d7750af-2ef8-4959-99ca-ad4291495508 item 02469151-3a15-4880-bbbc-3f3a3556f41c qty 2258.50
--   SL-0032 item b1094207-be44-429f-bef0-ed87de3ba322 qty 336.00 on variation 0003-3
-- Inserting those movements is a separate historical-repair gate.
-- The stock report does not need this cache update. It reads stock_movements, not inventory_balance.
-- This file only exists so a later, separate approval can align the cache.
-- It does not change sales, purchases, stock_movements, or journals.
-- It aborts unless the session explicitly opts in, and it ends with ROLLBACK
-- so a mistaken run still persists nothing.
--
-- Observed 2026-12-12 16:49 UTC (read-only), company DIN CHINA
-- 30bd8592-3384-4f34-899a-f3907e336485:
--   0014    71c8a39d-b31f-458b-801f-34c964fb9cb1  cache 30709.67 ledger 30988.67
--   0017-1  b881fbdd-b5c4-4fab-8e4b-5330263b2e42 cache 341.25   ledger 901.25
-- Nine other listed SKUs already match the signed movement sum.
-- Do not stamp variation_id onto historical sale movements from this file.

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF COALESCE(current_setting('app.stock_report_repair_confirm', true), '')
     IS DISTINCT FROM 'YES_REPAIR_DIN_CHINA_CACHE_ONLY' THEN
    RAISE EXCEPTION 'REFUSED: set app.stock_report_repair_confirm only after a separate owner approval';
  END IF;
  IF current_database() = 'stock_report_staging' THEN
    RAISE EXCEPTION 'REFUSED: this package is for the reviewed production ids, not the synthetic staging database';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.inventory_balance_repair_backup_20261212 (
  LIKE public.inventory_balance INCLUDING ALL
);

INSERT INTO public.inventory_balance_repair_backup_20261212
SELECT ib.*
FROM public.inventory_balance ib
WHERE ib.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
  AND ib.product_id IN (
    '71c8a39d-b31f-458b-801f-34c964fb9cb1',
    'b881fbdd-b5c4-4fab-8e4b-5330263b2e42'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.inventory_balance_repair_backup_20261212 b
    WHERE b.id = ib.id
  );

DO $$
DECLARE
  v_drift int;
BEGIN
  WITH expected(product_id, ledger_qty) AS (
    VALUES
      ('71c8a39d-b31f-458b-801f-34c964fb9cb1'::uuid, 30988.67::numeric),
      ('b881fbdd-b5c4-4fab-8e4b-5330263b2e42'::uuid, 901.25::numeric)
  ),
  live AS (
    SELECT sm.product_id, ROUND(SUM(sm.quantity)::numeric, 2) AS qty
    FROM public.stock_movements sm
    WHERE sm.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
      AND sm.product_id IN (SELECT product_id FROM expected)
    GROUP BY sm.product_id
  )
  SELECT COUNT(*) INTO v_drift
  FROM expected e
  JOIN live l ON l.product_id = e.product_id
  WHERE ABS(l.qty - e.ledger_qty) > 0.02;

  IF v_drift <> 0 THEN
    RAISE EXCEPTION 'REFUSED: signed movement totals no longer match the 2026-12-12 snapshot';
  END IF;

  IF (
    SELECT COUNT(*) FROM (
      SELECT ib.product_id
      FROM public.inventory_balance ib
      WHERE ib.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
        AND ib.product_id IN (
          '71c8a39d-b31f-458b-801f-34c964fb9cb1',
          'b881fbdd-b5c4-4fab-8e4b-5330263b2e42'
        )
      GROUP BY ib.product_id
      HAVING COUNT(*) <> 1
    ) bad
  ) <> 0 THEN
    RAISE EXCEPTION 'REFUSED: a product has zero or several inventory_balance rows; do not write the company total onto every branch row';
  END IF;
END $$;

UPDATE public.inventory_balance ib
SET qty = src.ledger_qty,
    updated_at = now()
FROM (
  SELECT sm.product_id, ROUND(SUM(sm.quantity)::numeric, 4) AS ledger_qty
  FROM public.stock_movements sm
  WHERE sm.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
    AND sm.product_id IN (
      '71c8a39d-b31f-458b-801f-34c964fb9cb1',
      'b881fbdd-b5c4-4fab-8e4b-5330263b2e42'
    )
  GROUP BY sm.product_id
) src
WHERE ib.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
  AND ib.product_id = src.product_id;

-- Rollback of a future committed run (do not run as part of this file):
-- UPDATE public.inventory_balance ib
-- SET qty = b.qty, updated_at = b.updated_at
-- FROM public.inventory_balance_repair_backup_20261212 b
-- WHERE ib.id = b.id;

ROLLBACK;
