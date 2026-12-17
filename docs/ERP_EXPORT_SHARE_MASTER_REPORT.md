# ERP export, PDF, print, download, and share

Date: 2026-12-17. Export pull request: https://github.com/NDM0313/NEWPOSV3/pull/41 (`123d44a8`). Statement pull request: https://github.com/NDM0313/NEWPOSV3/pull/42 (stacked on #41). This checklist is the only EX01–EX35 record. Production (`https://erp.ndmcore.com`, frontend `b5c0ac94`) was not changed.

## EX checklist

| ID | Status | Result |
| --- | --- | --- |
| EX01 Root cause | COMPLETE | `exportToExcel` wrote CSV bytes with MIME `text/csv` and a `.xlsx` name. Excel refused the file. |
| EX02 XLSX engine | COMPLETE | OOXML workbook via JSZip. MIME `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`. No formula elements. |
| EX03 All Excel callers | COMPLETE | A test lists every `exportToExcel` / `exportToCSV` / `exportToPDF` / `downloadMobileTable` caller under `src` and `erp-mobile-app` and fails if that file does not seal the fetch. Handlers return the promise. Report toolbar toasts run after that promise resolves. |
| EX04 CSV engine | COMPLETE | Separate UTF-8 BOM CSV. Import-template downloads were not switched, so their headers stay stable. |
| EX05 Numeric accuracy and spreadsheet safety | COMPLETE | Numbers, negatives, zero, and decimals are numeric cells. IDs, phones, and leading zeros stay text. CSV prefixes formula-like text. XLSX stores those characters unchanged as inline strings, with no formula element. |
| EX06 PDF architecture audit | COMPLETE | Kept `pdfExportService` (preview, print, thermal, branded raster) and `jspdf-autotable` (tabular download). No third engine. |
| EX07 PDF pagination | COMPLETE | Tabular PDF repeats headers and avoids mid-row breaks. Raster capture slices on table-row boundaries when a table is present. A 90-row raster sample produced more than one page. |
| EX08 Preview and download | COMPLETE | Preview and Print stay preview/print. Download PDF and `exportToPDF` produce a `%PDF` file. |
| EX09 WhatsApp sharing | COMPLETE | File is saved or offered to the share sheet. The message says the file is not attached. No Cloud API, Meta, Chatwoot, or n8n call. |
| EX10 Email sharing | COMPLETE | Same honest rule. `mailto:` cannot attach a file, and the UI says so. |
| EX11 Native mobile sharing | PARTIAL | Active mobile reports download `.xlsx` through the copied engine and gate share on the same fetch stamp. Playwright clicks WhatsApp, email, and share and the fallback downloads the file. Capacitor cancel handling is unchanged. A physical Android or iPhone share sheet was not run. |
| EX12 Cross-platform compatibility | PARTIAL | Chromium, Firefox, and WebKit each passed the three statement tests (9 passed, `playwright-results.json`). Firefox cannot patch `print` on a blob iframe (`Permission denied to access property "print" on cross-origin object`); the preview still opened. Excel Win/Mac, Safari on a phone, Android, iPhone, an installed PWA, and the native app remain MANUAL QA REQUIRED. |
| EX13 Unicode and language | COMPLETE | Separate Urdu and Chinese cells embed Noto Naskh and Droid Sans Fallback, and pdftotext reads them. One cell `خریدار INV-1 供应商` uses the raster fallback (`downloads/mixed-urdu-english-chinese.pdf`, 74 ms, 25,568 bytes, one page). Tesseract `urd+chi_sim+eng` read `INV-1 供应 商 خریدار` (`mixed-cell-ocr.txt`). `INV-1` matches. `خریدار` is present. `供应商` is present with a space before `商`. |
| EX14 Company and branch permissions | COMPLETE | Missing scope, a company switch, a branch switch, and a stale request id are rejected. All-branch stays valid only when the fetch was all-branch. Every active export caller now commits that stamp. |
| EX15 Data and totals parity | PARTIAL | Sanitized fixtures compare two companies and two branches in `partyLedgerLoaderParity.test.ts` and the Playwright report. The live read-only procedure is `docs/accounting/EXPORT_SHARE_READONLY_STAGING_VERIFICATION.md`. It has not been run. Ledger math was not edited. |
| EX16 Security | PARTIAL | Removed the fake-XLSX XSS print HTML, formula injection on CSV text cells, unsafe filename characters, and the vulnerable `xlsx` writer. Object URLs are revoked. No new public URL. `company-logos` SELECT/INSERT/UPDATE/DELETE still allow any authenticated user (`migrations/20260611120000_company_logos_storage_rls.sql`). Impact, compatibility, and rollback are in `docs/accounting/COMPANY_LOGOS_RLS_PROPOSAL.md`. `proposals/company-logos-rls.sql` is not applied. |
| EX17 Performance | COMPLETE | Measured in Node. 10,000 rows: about 80 ms, 172,101 bytes. No row cap. |
| EX18 Duplicate-click protection | COMPLETE | The in-flight guard and report toolbar busy state are tested. Export handlers return the promise, and success toasts run in `.then` or after `await`. |
| EX19 Automated tests | COMPLETE | `npm run test:export` covers OOXML, openpyxl, scope, caller stamps, and Urdu/Chinese vector plus raster PDFs. CI installs poppler-utils and openpyxl. |
| EX20 Staging and production deployment | BLOCKED | No deploy. `docs/infra/STAGING_FRONTEND_HANDOFF.md` builds `erp-frontend:staging-<sha>` and runs only `erp-export-staging` on `127.0.0.1`. It does not call `deploy/ship-frontend.sh`, does not use `docker-compose.prod.yml`, and does not retag `erp-frontend:ci` or `erp-frontend:prev`. This agent cannot reach the owner's server. Production remains `b5c0ac94`. |
| EX21 Documentation and rollback | COMPLETE | This file. |

## Review follow-up (same PR)

Scope is fail closed. `assertExportScope` rejects a missing stamp, a company switch, a branch switch, a stale request id, and an all-branch snapshot exported after the selection narrows to one branch. All-branch stays valid when both the fetch and the current selection are all-branch. Every active web and mobile export caller commits that stamp in the fetch that stored the rows.

XLSX text that looks like a formula is an inline string with the original characters. The apostrophe prefix is only used in CSV, where a cell has no type. openpyxl reads phone text, a negative amount, a tiny number, a quantity, an FX rate, a calendar date, an invalid date kept as text, an opening label, an unchanged `=1+1`, and an 18-digit id.

Vector PDF embeds Noto Naskh Arabic for Urdu and Droid Sans Fallback for Chinese. pdftotext reads those glyphs. A cell that needs both fonts throws `GLYPH_COVERAGE` and the browser falls back to the html2canvas path. That raster path was run in headless Chrome for Urdu, Chinese, and mixed rows; the rendered pages contain the glyphs, and a 90-row table spans more than one page.

`deploy/ship-frontend.sh` lives at `deploy/ship-frontend.sh` and, when run, `cd`s to the repo root. It requires image `erp-frontend:ci` (override with `ERP_IMAGE`) and `.env.production`. If container `erp-frontend` exists it tags that image `erp-frontend:prev`, then runs `docker compose -f deploy/docker-compose.prod.yml --env-file .env.production up -d --no-build --force-recreate --no-deps erp`. It does not check out git and it does not SSH. `.github/workflows/deploy-vps.yml` sets `VPS_HOST` to `72.62.254.176`, and the ship step (manual dispatch only, confirmation `ship-reporting-frontend`) resets `/root/NEWPOSV3` to the chosen ref and runs `bash /root/NEWPOSV3/deploy/ship-frontend.sh`. Pull-request runs build the image and do not SSH. This repo's workflow does not mention `dinserver`. A 2026-11-08 toolkit note names Mini PC `dinserver` at `192.168.86.235`; that file does not say the live ERP frontend is served from there. Rollback is therefore: on the host that is actually running `erp-frontend`, `docker tag erp-frontend:prev erp-frontend:ci` and run `bash /root/NEWPOSV3/deploy/ship-frontend.sh` from a checkout of `b5c0ac94` only if that script path is the one on that host. Do not treat the GitHub runner as able to SSH.

Company-logos storage (`migrations/20260601150000_company_logos_storage_bucket.sql`) is a private bucket whose SELECT policy allows any authenticated user, not a company check. That is a gap. This change does not alter RLS. Report share still does not mint public URLs. An `expires` query on an app host is not treated as authorization.

## EX01 Root cause

Confirmed in `src/app/utils/exportUtils.ts` on `b5c0ac94`:

- `exportToExcel` joined cells with commas, built a `text/csv` blob, and downloaded it as `.xlsx`.
- `exportToPDF` wrote cell values into an HTML string and called `window.print()`. Values were not escaped.
- `documentShareService.buildShareMessage` defaulted to "Please find … attached" while `wa.me` and `mailto:` send text only.
- `package.json` had `xlsx@0.18.5` (CVE-2023-30533 prototype pollution, CVE-2024-22363 ReDoS). The only caller was `exportCustomersSuppliersExcel`, which used it to write a real workbook. That writer is gone and the dependency is removed. SheetJS CDN was not added.

## Architecture

```text
screen data already loaded for this company / branch / filters
        |  (no new query, no ledger math)
        v
ExportData
        |
        +-- buildXlsxBytes (JSZip OOXML) --> .xlsx
        +-- buildCsvString (UTF-8 BOM)    --> .csv
        +-- buildTabularPdfBytes          --> .pdf download for tables
        |
        +-- pdfExportService (html2canvas + jsPDF)
              preview, print, thermal, branded raster download
```

Heavy writers load on click (`import()`), not at startup. JSZip stays in `vendor-excel` (97 KB, gzip 30 KB). jsPDF stays in `vendor-pdf`.

Share plan (`src/app/export/sharePlan.ts`):

- Download: real file, success toast only after the blob exists.
- Native share: only when `canShare({ files })` and the call came from a click. Cancel (`AbortError`) does not download again and does not open WhatsApp.
- WhatsApp and email on desktop: save the file, open the app with text that says the file is not attached and nothing was sent.
- Copy link: allowed only for `https://erp.ndmcore.com` (or localhost) with a future `expires` query. No URL is created. Supabase storage hosts are rejected.

## Inventory

Active web Excel/CSV/PDF that called `exportToExcel` / `exportToCSV` / `exportToPDF` now go through the engines. Status: fixed by the shared functions unless noted.

| Screen | File | Format | Fix |
| --- | --- | --- | --- |
| Roznamcha | `src/app/components/reports/RoznamchaReport.tsx` | xlsx, preview PDF, WhatsApp text | Real xlsx. Same filtered rows. Opening, in, out, closing. Zeros kept. |
| Day Book | `DayBookReport.tsx` | xlsx, preview PDF | Real xlsx. Company scope passed. |
| Trial Balance, P&L, Balance Sheet, Sales Profit, Inventory Valuation | matching report pages | xlsx | Real xlsx via `exportToExcel`. |
| Account statements | `AccountLedgerReportPage.tsx` | xlsx, pdf | Real files. |
| Account ledger view | `AccountLedgerView.tsx` | xlsx | Raw debit, credit, and balance numbers. |
| Cash flow | `CashFlowReportPage.tsx` | csv | CSV engine. |
| Remaining balance | `RemainingBalanceReport.tsx` | xlsx, csv, pdf | Raw due amounts. Company scope. |
| Stock, product sell, stock movement | report pages | xlsx, csv | Real files. |
| Sales, purchases, products, expenses, inventory overview | list pages | xlsx, csv, pdf | Toasts after the file is built. |
| Studio sales and workers | `StudioSalesListNew.tsx`, `StudioWorkflowPage.tsx` | xlsx, csv, pdf | Real files. |
| Customers & Suppliers | `customersSuppliersReportExport.ts` | xlsx, csv, pdf | Left the vulnerable `xlsx` package. |
| Unified ledger and Ledger Statement V2 | those views | xlsx, csv, pdf | Real files. Honest PDF toast. |
| Reports dashboards and balance-basis guide | those pages | xlsx, csv, pdf | Real files. |
| Rentals queue and financial trace and company backup | `rentalQueueUtils.ts`, `financialTraceExport.ts`, `backupExport.ts` | csv | CSV engine. |
| Invoices, quotations, receipts, thermal | `PdfPreviewModal`, `DocumentShareActions`, `pdfExportService` | preview, print, thermal, pdf | Raster PDF kept. Share text no longer claims an attachment. |
| Mobile Roznamcha / Day Book | `erp-mobile-app/.../DayBookReport.tsx` | xlsx plus existing PDF preview | New Excel button. Engines are copied under `erp-mobile-app/src/export` because the mobile image does not contain the web tree. PDF share cancel and honest fallback. |
| Mobile other reports | `erp-mobile-app/src/components/accounts/reports/*` | PDF preview | Existing PDF share path, with the cancel and honesty fix in `pdfGenerator.ts`. |
| PWA | same web bundle (`vite-plugin-pwa`) | same as web | No separate exporter. |

Left unchanged on purpose:

- Import templates in `ImportProductsModal`, `ImportContactsModal`, `AccountingImportCenter`, and inventory template buttons. They stay hand-built CSV so importers keep the same header row. `buildCsvString(..., { bom: false, formulaGuard: false })` is available if a template must opt in later.
- `Figma Mobile ERP App Design/` and `figma-extract/` are design references, not the running app.
- `CustomerLedgerTestPage`, `InventoryDesignTestPage`, and `customer-ledger-test` print modals are prototype screens. They were not wired into the new engine.

There is no report permalink. Payment and logo files use existing storage signed URLs (about 3600 seconds). Those URLs were not copied into the share flow and were not widened.

Roznamcha policy lock was not edited. The export reads `filteredRows` and `displaySummary` from the screen. It does not add journal-only rows and does not change `roznamchaService`.

## Security

- Excel cells that are text and start with `=`, `+`, `-`, `@`, tab, or CR are stored as inline strings with a leading apostrophe. Numeric negatives stay numbers. The sheet XML has no `<f>` element.
- CSV uses the same text guard. Import templates can turn it off.
- `exportToPDF` no longer interpolates values into HTML.
- `escapeHtml` is covered by a test for any remaining HTML.
- Filenames strip path separators and control characters.
- Download object URLs are revoked after 1.5 seconds.
- `xlsx@0.18.5` is not installed.

## Tests and performance

`npx tsx --test src/app/export/spreadsheetEngine.test.ts` (also `npm run test:export` and included in `npm run test:unit`):

- ZIP header `PK`, `[Content_Types].xml`, worksheet XML, spreadsheet MIME.
- Source guard: `exportUtils.ts` does not contain `text/csv`.
- Customers & Suppliers file does not import `xlsx`.
- Numbers, zero, `-12.5`, leading-zero phone, ISO date serial, Urdu, Chinese, `<script>` escaped in XML.
- CSV BOM, quotes, newlines, formula prefix, and the import-template opt-out.
- Empty sheet, scope mismatch, duplicate click, share cancel, authorized-link rejection, row-aligned page slices, multi-page `%PDF`.

| Rows | Time | Size |
| --- | --- | --- |
| 0 | 6 ms | 3,316 bytes |
| 1 | 5 ms | 3,363 bytes |
| 500 | 16 ms | 11,752 bytes |
| 1,000 | 9 ms | 20,432 bytes |
| 10,000 | 89 ms | 172,101 bytes |

Heap deltas moved with garbage collection (about +1 MB to −11 MB) and are not a stable peak. There is no silent truncation.

`npx vite build` completed (`built in 23.38s`). `npx tsc --noEmit` completed with no errors in this workspace's `src` project.

Sample files were validated by unzipping the OOXML and reading the worksheet XML, and by checking the PDF header and page objects. They were not opened in desktop Excel, Safari, or a phone. That is MANUAL QA REQUIRED, not PASS.

## EX20 Deploy

BLOCKED. Awaiting the owner's approval. This branch was not merged and was not deployed. No migration, RLS, feature flag, backend, or production data change.

Staging is not this path. `docs/infra/STAGING_FRONTEND_HANDOFF.md` starts a separate `erp-export-staging` container from `erp-frontend:staging-<sha>` on `127.0.0.1`. It must not run `deploy/ship-frontend.sh` or retag `erp-frontend:prev`. The commands below are only for undoing a later production ship.

When the owner later approves a frontend-only ship, the existing path is the GitHub workflow `.github/workflows/deploy-vps.yml`: manual run, deploy checked, confirmation text `ship-reporting-frontend`. That workflow builds `erp-frontend:ci`, loads it on the VPS, and runs `deploy/ship-frontend.sh`, which recreates only the `erp` service. Supabase is not part of that ship.

Rollback, if a later ship must be undone:

`deploy/ship-frontend.sh` tags the container that was running as `erp-frontend:prev` before it recreates `erp`. The approved production build to return to is commit `b5c0ac94`.

```bash
ssh dincouture-vps
docker tag erp-frontend:prev erp-frontend:ci
cd /root/NEWPOSV3
git fetch origin
git checkout b5c0ac94
bash deploy/ship-frontend.sh
```

Do not run that until a newer image has actually replaced `b5c0ac94`. If `erp-frontend:prev` is missing, rebuild the frontend image from commit `b5c0ac94` with the existing `/root/NEWPOSV3/.env.production` and then run `deploy/ship-frontend.sh`. Do not regenerate Supabase keys.

## MANUAL QA REQUIRED

- Windows Excel and Mac Excel open `Roznamcha_YYYY-MM-DD.xlsx` and show numeric cash columns.
- Safari download of xlsx, csv, and pdf.
- Android Chrome, installed PWA, and the Capacitor app: share sheet attaches the PDF, cancel does not send anything.
- iPhone share sheet.
- Preview PDF shows Urdu and Chinese with the device fonts. Vector table PDF does not embed those fonts.
- Thermal invoice print still uses the thermal path.
- A second click while a file is preparing does not download twice.

## EX22–EX35 Statement quick view

Started on `cursor/account-statement-quick-view-9081`, based on PR #41. It reuses `loadPartyLedgerUnifiedMain` for a contact id. It does not add a ledger query or a second balance engine.

| ID | Status | Result |
| --- | --- | --- |
| EX22 Audit and reuse | PARTIAL | Customer and supplier quick view calls `loadPartyLedgerUnifiedMain` with an opt-in branch. Omitting the branch still means all branches, which is what the full statement page does. Worker uses `getWorkerPartyGlJournalLedger`. GL, cash, bank, and wallet use `getAccountLedger`. Fixture parity covers two companies and two branches. Live rows were not compared. The read-only procedure is `docs/accounting/EXPORT_SHARE_READONLY_STAGING_VERIFICATION.md`. |
| EX23 Central provider | COMPLETE | `StatementQuickViewProvider` is mounted in `App` inside `NavigationProvider`. The Playwright harness uses that same provider around the real Customers & Suppliers page. |
| EX24 Customers & Suppliers click | COMPLETE | Playwright clicked the real page for Company A North (`Ayesha North` / `NORTH-CUSTOMER-SALE`), Company A South (`SOUTH-CUSTOMER-SALE`), and Company B (`COMPANY-B-ONLY`). Supplier rapid-switch settled on `NORTH-SUPPLIER-BILL`. |
| EX25 Parent stays mounted | COMPLETE | After open and close, the report search still said `Ayesha` and `get_customers_suppliers_report` stayed at 1 request. Later branch and company changes raised it to 5, which is those refetches. See `docs/evidence/export-share/network-counts.json`. |
| EX26 Dialog layout and focus | COMPLETE | The dialog is `max-w-[100vw]` and `h-[100dvh]`, the toolbar scrolls on its own, and the table scrolls inside `[data-statement-table-scroll]`. Widths 320, 375, 390, 430, 768, and 1280 stay inside the viewport (`viewports.json`). Tab stays in the dialog. Escape and browser Back close it and leave the report search in place. |
| EX27 Canonical columns | COMPLETE | The dialog, CSV, XLSX, and rendered PDF show the loader values: opening 10, debit 100, credit 0, closing 110, row `NORTH-CUSTOMER-SALE`. Account and worker rows do not add a summary the loader did not return. |
| EX28 Other financial screens | PARTIAL | Statement links are on Trial Balance, Balance Sheet, P&L, Roznamcha, Day Book, the receivables breakdown, the AR/AP/worker party list, contacts, and the cash/bank/wallet/GL account list, using the id already on the row. Playwright clicked cash, bank, wallet, GL, worker, receivable, and payable from those lists. Trial Balance, Balance Sheet, P&L, and Day Book were opened on non-empty fixtures and each row's account id was clicked. Closing did not add a Customers & Suppliers report request. Roznamcha shows `ROZNAMCHA-CASH-IN` and has no statement link because `get_unified_cash_bank_ledger` returns `account_code` and `account_name`, not `account_id` (`migrations/20260621150000_unified_ledger_phase_15_rpcs.sql`). See `financial-pages.json`. |
| EX29 Detail stack | COMPLETE | Clicking `JE-1001` opened the read-only transaction dialog on the fixture journal. Closing that dialog left the statement open. |
| EX30 Export from the dialog | COMPLETE | Excel, CSV, and PDF were saved from the fixture. CSV and XLSX contain `NORTH-CUSTOMER-SALE`. The PDF is a jsPDF image, so pdftotext reads no text layer; the rendered page shows the same title, row, and totals. Preview, print, WhatsApp, email, and share were clicked. Headless print was stubbed on the preview frame so the browser print dialog would not block the run. |
| EX31 Scope and stale responses | COMPLETE | `npm run test:statement-hook` renders the hook in jsdom with `vi.mock` on `@/lib/supabase`. Deferred responses are dropped after close, branch change, company change, entity switch, and logout. Logout also drops the in-flight response. |
| EX32 Match the full statement | COMPLETE | `partyLedgerLoaderParity.test.ts` calls `loadPartyLedgerUnifiedMain` the way the full statement page does (no branch) and the way the dialog does. On one fixture the rows and opening, debit, credit, and closing totals match. Passing branch North returns only `NORTH-SALE` and debit 100. |
| EX33 Load on click and cache | PARTIAL | Fixture timings are in `docs/evidence/export-share/performance.json`. Trial Balance cold open was 874 ms including a 200 ms simulated ledger delay. The cached open was 38 ms. Refresh bypasses the cache. Close does not refetch the parent report. These are not production round trips. A production click-to-visible time was not measured. |
| EX34 Tests | COMPLETE | Playwright passed: 1 expected, 0 unexpected (`playwright-results.json`). The hook test and the loader comparison passed. CI job `statement-browser` runs both. |
| EX35 This appendix | COMPLETE | This section is the EX22–EX35 record. Rollback stays the PR #41 note: do not deploy; `b5c0ac94` remains production. |

## Acceptance

The branch builds. Export tests and the statement browser passed on fixtures. Excel downloads are OOXML, CSV is a separate text format, PDF download is a PDF, and share copy does not claim delivery. This is not production approval. EX20 is still blocked. Roznamcha still has no account id on the cash-bank RPC row. Production stays on `b5c0ac94`.
