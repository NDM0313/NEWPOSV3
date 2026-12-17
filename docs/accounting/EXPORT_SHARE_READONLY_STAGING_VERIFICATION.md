# Read-only staging verification

Use this after the staging frontend in `docs/infra/STAGING_FRONTEND_HANDOFF.md` is serving the candidate SHA. Every step is a read. Do not post, edit, void, or delete. Do not run this against production.

Fixture parity already compared two sanitized companies and two branches in `src/app/services/partyLedgerLoaderParity.test.ts` and in `playwright/statement.spec.ts`. This procedure is the live-data check those fixtures cannot replace.

## Before

- Confirm the staging host and the staging Supabase project. Stop if the URL is `https://erp.ndmcore.com` or the API host is the production project.
- Sign in as a staging user that can read accounting. Do not use the production owner account.
- Pick two companies and two branches that already have posted activity. Write the ids in the private run notes, not in git.

## Checks

For each company and each branch, set the header branch and the date range, then read the screen. Export only after the on-screen totals are written down. The file must use the same rows.

| Screen | Read | Compare |
| --- | --- | --- |
| Roznamcha | Opening, cash in, cash out, closing | Excel and CSV totals equal the cards. Zero amounts stay zero. |
| Customer statement | Opening, debit, credit, closing, branch label | Quick view and the full statement page show the same rows for all-branches. A single branch must not include another branch's non-null `branch_id`. |
| Supplier statement | Same as customer | Same |
| Worker statement | Rows from the worker GL loader | No invented opening or closing if that loader does not return them |
| GL, cash, bank, wallet | Rows from `getAccountLedger` | Running balance is the loader value |
| Trial Balance | A row with `account_id` | Statement link uses that id, the selected branch, and the page dates |
| Balance Sheet | A line with `accountId` | Same, as-of date |
| Profit & Loss | A revenue or expense line with `accountId` | Same |

## Export parity

- Download Excel, CSV, and PDF from the statement dialog.
- Opening, total debit, total credit, and closing in the file equal the dialog.
- The title names the company branch scope that was on screen. All-branch data is labeled all branches.

## Stop

Stop and do not continue the list if any exported total differs from the screen, if a branch statement shows another branch's id, or if the page wrote a journal. Record the screen, the ids, and the two numbers. Do not "fix" them in production.
