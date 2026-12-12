# Checkpoint CKPT-20261212-STOCK-36

- Checkpoint id: CKPT-20261212-STOCK-36
- Date/time: 2026-12-12
- Repo: NDM0313/NEWPOSV3
- Branch: cursor/stock-report-repair-4711
- Git SHA: recorded in MASTER_REPORT after this commit
- Production deployment SHA: fdd3c17dae920b9947778f2e68ec508b78594905
- Candidate SHA: this branch, not deployed
- DB environment: production identity not read from this environment. Local rehearsal database name: stock_report_repair_rehearsal
- Applied migration versions on production: unknown from this environment. Local staging has the stock-report RPC and the posting function only on databases created here.
- Schema fingerprint: unknown for production
- Backup location / checksum / size: no production dump was taken or uploaded. Rehearsal dump checksum is printed by the rehearsal script and is not stored in git.
- Restore verification: VERIFIED for the synthetic rehearsal only. Production restore is not verified.
- App config version: unknown
- Storage backup refs: unknown. Attachments are not in the database dump.
- Affected modules: stock report, sale stock posting, safety docs
- Rollback: frontend SHA above; posting function is not on production; three-item repair has 05_rollback.sql and was not applied to production
- Approval: not approved for any production gate
- PITR: unknown
