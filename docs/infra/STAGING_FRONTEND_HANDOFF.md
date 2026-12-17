# Staging frontend handoff

This runbook is for an agent that already has a shell on a host that is not serving production. It does not deploy production. It does not ask for production secrets.

Do not run `deploy/ship-frontend.sh`. Do not run `docker compose -f deploy/docker-compose.prod.yml`. Do not retag or recreate `erp`, `erp-frontend:ci`, or `erp-frontend:prev`. Those names belong to the live frontend.

Production remains commit `b5c0ac94` on `https://erp.ndmcore.com`.

## Candidate commit

Use the head of `cursor/account-statement-quick-view-9081` (PR #42). That branch contains PR #41 (`123d44a8527bc62e926c9a29ccf729fe88d5c310`). Do not deploy `main`.

```bash
SHA=$(git rev-parse origin/cursor/account-statement-quick-view-9081)
```

## Environment names only

Set these for the staging build. Do not paste values into git or chat. Do not copy the production env file.

- `VITE_SUPABASE_URL` — a staging or read-only Supabase URL. Never the production API host.
- `VITE_SUPABASE_ANON_KEY` — the anon key for that same staging project. Never the production anon key or the service-role key.
- `VITE_BUILD_COMMIT` — `$SHA`

Refuse to build if `VITE_SUPABASE_URL` contains `api.ndmcore.com`, `erp.ndmcore.com`, or `supabase.dincouture.pk`.

## Disk

The build needs about 4 GB free for `node_modules`, the Vite output, and one image tagged `erp-frontend:staging-$SHA`. Do not delete other images.

## Build

No migrations. Do not run `npm run migrate` or anything under `migrations/`.

```bash
git fetch origin
git checkout "$SHA"
export VITE_BUILD_COMMIT="$SHA"
docker build -f deploy/Dockerfile \
  --build-arg VITE_SUPABASE_URL \
  --build-arg VITE_SUPABASE_ANON_KEY \
  --build-arg VITE_BUILD_COMMIT \
  -t "erp-frontend:staging-$SHA" .
```

## Run one extra container

Pick a free port. Do not change firewall rules, cron, or tunnels that already exist.

```bash
PORT=4180
docker run -d --name erp-export-staging \
  --publish 127.0.0.1:${PORT}:80 \
  "erp-frontend:staging-$SHA"
```

The publish address is `127.0.0.1` only. The container is not attached to the production compose project.

## Access

From the operator's machine, either:

```bash
ssh -L 4180:127.0.0.1:4180 <staging-user>@<staging-host>
```

or open the host over Tailscale and keep the bind on `127.0.0.1` of that Tailscale node. Do not publish the port on a public interface.

## Health

```bash
docker inspect --format '{{.State.Status}}' erp-export-staging
curl -fsS "http://127.0.0.1:${PORT}/" | head
```

Status must be `running`, and the response must be the app shell. Then follow `docs/accounting/EXPORT_SHARE_READONLY_STAGING_VERIFICATION.md` through the SSH or Tailscale path. Reads only. If the statement dialog errors, stop. Do not repair data.

## Cleanup

Remove only this container and this image. No `docker system prune`, no image prune, no firewall, port, cron, or tunnel edits.

```bash
docker rm -f erp-export-staging
docker rmi "erp-frontend:staging-$SHA"
```

The live `erp` container and the `erp-frontend:ci` / `erp-frontend:prev` tags stay as they were.
