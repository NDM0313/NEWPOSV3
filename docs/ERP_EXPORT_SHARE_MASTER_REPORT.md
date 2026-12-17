# ERP export, PDF, print, download, and share

Date: 2026-12-17. Branch: `cursor/unified-document-export-9081`. Pull request: https://github.com/NDM0313/NEWPOSV3/pull/41. Commits: `ace6f384` (engines), `647932a4` (report link), `b889aef4` (mobile image). Production (`https://erp.ndmcore.com`, frontend `b5c0ac94`) was not changed.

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
| EX11 Native mobile sharing | PARTIAL | Active mobile reports download `.xlsx` through the copied engine and gate share on the same fetch stamp. Capacitor cancel handling is unchanged. A physical Android or iPhone share sheet was not run. |
| EX12 Cross-platform compatibility | PARTIAL | Headless OOXML, CSV, and PDF checks passed, including openpyxl and pdftotext. Excel Win/Mac, Safari, Android, iPhone, PWA, and the native app are MANUAL QA REQUIRED. |
| EX13 Unicode and language | PARTIAL | Separate Urdu and Chinese cells embed Noto Naskh and Droid Sans Fallback, and pdftotext reads them. A cell that mixes both scripts still cannot use one vector font, so the download falls back to the html2canvas path. That mixed-cell raster PDF was produced locally in Chrome. GitHub's runner may skip it when Chrome does not open a debug port. |
| EX14 Company and branch permissions | COMPLETE | Missing scope, a company switch, a branch switch, and a stale request id are rejected. All-branch stays valid only when the fetch was all-branch. Every active export caller now commits that stamp. |
| EX15 Data and totals parity | PARTIAL | Roznamcha Excel uses the filtered rows plus opening, cash in, cash out, and closing from the same summary. Zero amounts are kept. Ledger math was not edited. Live tie-out against production data was not run. |
| EX16 Security | PARTIAL | Removed the fake-XLSX XSS print HTML, formula injection on CSV text cells, unsafe filename characters, and the vulnerable `xlsx` writer. Object URLs are revoked. No new public URL. `company-logos` SELECT/INSERT/UPDATE/DELETE still allow any authenticated user (`migrations/20260611120000_company_logos_storage_rls.sql`). A scoped replacement is proposed in `proposals/company-logos-rls.sql` and has not been applied. |
| EX17 Performance | COMPLETE | Measured in Node. 10,000 rows: about 80 ms, 172,101 bytes. No row cap. |
| EX18 Duplicate-click protection | COMPLETE | The in-flight guard and report toolbar busy state are tested. Export handlers return the promise, and success toasts run in `.then` or after `await`. |
| EX19 Automated tests | COMPLETE | `npm run test:export` covers OOXML, openpyxl, scope, caller stamps, and Urdu/Chinese vector plus raster PDFs. CI installs poppler-utils and openpyxl. |
| EX20 Staging and production deployment | BLOCKED | No deploy. `deploy/ship-frontend.sh` still only retags the running `erp-frontend` image as `erp-frontend:prev` and recreates that container from `erp-frontend:ci`. It does not check out git or SSH. Real staging is blocked because this agent cannot reach the owner's server and there is no owner-approved isolated staging host. Production remains `b5c0ac94`. |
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
| EX22 Audit and reuse | PARTIAL | Customers and suppliers use the party-ledger loader. A worker row with a UUID opens the existing worker GL loader in `UnifiedLedgerView`. Cash, bank, wallet, and GL account lists were not given a second in-place statement. |
| EX23 Central provider | PARTIAL | `useStatementQuickView` and `StatementQuickViewDialog` key the session by entity id and role. |
| EX24 Customers & Suppliers click | PARTIAL | A customer or supplier name opens the dialog. A headed browser click of that page was not run. |
| EX25 Parent stays mounted | PARTIAL | A jsdom test opens and closes a sibling statement. Filters, page, and scroll stay, and the mount and load effects do not run again. Open measured 0.22 ms. The full Customers & Suppliers page was not booted. |
| EX26 Dialog layout and focus | PARTIAL | 95vw by 90vh, Escape, and focus restore are in the component. Escape does not close the statement while a transaction detail is open. Not verified on a device. |
| EX27 Canonical columns | PARTIAL | The table shows the ledger row fields already returned: date, reference, type, description, debit, credit, running balance. It does not recreate the full ledger page. |
| EX28 Other financial screens | PARTIAL | Worker names on Customers & Suppliers open the existing worker GL loader when the contact id is a UUID. Customer and supplier names open the party statement. Cash, bank, wallet, and other GL screens were not linked in place. |
| EX29 Detail stack | PARTIAL | A reference with a journal, payment, or source UUID opens `TransactionDetailModal` read-only above the statement. Opening balance stays plain text. The modal was not opened in a browser. |
| EX30 Export from the dialog | PARTIAL | The dialog has Excel, PDF download, preview, print, and share for the statement rows, using the PR #41 engines and the statement stamp. Those buttons were not clicked in a browser. |
| EX31 Scope and stale responses | PARTIAL | Company change closes the session. A unit test rejects a stale request id and a different company. Permission checks are the ones already inside the ledger loader. |
| EX32 Match the full statement | PARTIAL | The header states that the grid's activity columns and period-end due are a different basis from the statement rows. No automated row-by-row compare against the full page. |
| EX33 Load on click and cache | PARTIAL | The ledger loads on click, duplicate responses are dropped, and the cache holds at most 20 keys. The sibling open measured 0.22 ms. The network load was not timed. |
| EX34 Tests | PARTIAL | State tests plus one jsdom test for filters, page, scroll, mount, and refetch passed. The wider headed browser list was not run. |
| EX35 This appendix | COMPLETE | This section is the EX22–EX35 record. Rollback stays the PR #41 note: do not deploy; `b5c0ac94` remains production. |

## Acceptance

The branch builds, the export tests pass, Excel downloads are OOXML, CSV is a separate text format, PDF download is a PDF, and share copy does not claim delivery. Production stays on `b5c0ac94` until the owner approves EX20.
