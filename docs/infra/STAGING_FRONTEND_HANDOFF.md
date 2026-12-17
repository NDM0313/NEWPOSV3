# Staging frontend handoff

This is a runbook for a coding agent that already has access to an isolated staging host. It does not deploy anything. It does not ask for production secrets or unrestricted credentials. Production remains commit `b5c0ac94` on `https://erp.ndmcore.com`.

## Candidate commits

| Pull request | Branch | Commit | Role |
| --- | --- | --- | --- |
| #41 | `cursor/unified-document-export-9081` | `123d44a8527bc62e926c9a29ccf729fe88d5c310` | Export engines |
| #42 | `cursor/account-statement-quick-view-9081` | `git rev-parse origin/cursor/account-statement-quick-view-9081` | Statement quick view, stacked on #41 |

Deploy the #42 head only. It contains #41. Do not deploy `main`.

## Environment variable names

Set these on the staging build only. Do not paste values into git, chat, or this file.

- `VITE_SUPABASE_URL` — staging API base, not the production host
- `VITE_SUPABASE_ANON_KEY` — staging anon key
- `VITE_BUILD_COMMIT` — the candidate SHA
- `ERP_IMAGE` — optional override; default image name is `erp-frontend:ci`

Do not set `VITE_UNIFIED_LEDGER_ENGINE_KILLED`. Do not copy `.env.production` from the live host onto a shared laptop.

## Isolation

- Use a staging hostname and a staging database project. Do not point the build at production Supabase.
- Do not run migrations. Do not apply `proposals/company-logos-rls.sql`.
- The frontend image only. `deploy/ship-frontend.sh` recreates the `erp` service with `--no-build --no-deps` and does not change other compose services.
- Give the staging agent a deploy role that can build and recreate the staging `erp` container. It does not need production SSH, the production service-role key, or a shell on the live ERP host.

## Disk and memory

- Image build needs roughly 4 GB free disk for `node_modules`, the Vite build, and one Docker image.
- Keep the previous image tag `erp-frontend:prev` until the check passes. That is one extra image, about the size of the frontend image.
- The ship script tags the running image as `erp-frontend:prev` before recreating `erp`.

## Build without migrations

From a clean checkout of the #42 head:

```bash
git fetch origin
git checkout <42-head-sha>
export VITE_BUILD_COMMIT=<42-head-sha>
# VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY come from the staging env file, not from this repo.
docker build -f deploy/Dockerfile --build-arg VITE_SUPABASE_URL --build-arg VITE_SUPABASE_ANON_KEY --build-arg VITE_BUILD_COMMIT -t erp-frontend:ci .
```

Do not run `npm run migrate`, `scripts/run-migrations.js`, or any file under `migrations/`.

## Recreate only the staging frontend

On the staging host, with the staging env file (not the production one):

```bash
# Confirm the image id, then:
bash deploy/ship-frontend.sh
```

`deploy/ship-frontend.sh` changes to the repo root, requires `erp-frontend:ci` and `.env.production` (point that filename at the staging env on this host only), tags the running `erp-frontend` image as `erp-frontend:prev`, and runs:

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file .env.production up -d --no-build --force-recreate --no-deps erp
```

It does not check out git and it does not SSH. Do not run `.github/workflows/deploy-vps.yml` against production. That workflow's confirmation text `ship-reporting-frontend` targets the live VPS.

## Read-only verification

Follow `docs/accounting/EXPORT_SHARE_READONLY_STAGING_VERIFICATION.md`. SELECT and UI reads only. No inserts, updates, deletes, or RPC calls that post journals.

## Health

- `docker ps` shows `erp` restarted after the ship.
- The staging URL returns the app shell.
- The built page source or the about/build marker contains `VITE_BUILD_COMMIT`.
- A signed-in staging user can open Customers & Suppliers and a statement dialog. If the dialog errors, stop. Do not repair data.

## Cleanup and rollback

```bash
docker tag erp-frontend:prev erp-frontend:ci
bash deploy/ship-frontend.sh
```

That restores the image that was running before this ship. If `erp-frontend:prev` is missing, rebuild from `b5c0ac94` with the staging env and run the ship script again. Do not delete the staging database. Do not touch production.
