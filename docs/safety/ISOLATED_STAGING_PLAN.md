# Isolated real-auth staging

Status: designed, not created. Creation needs a separate owner approval. Do not use `/home/ndm313/m70q/stacks/erp-db`. That stack sends `/storage` to production `supabase-envoy:8000` and REST to `erp-core-api`.

## Shape

A second compose project, name `erp-isolated-staging`, file `deploy/isolated-staging/docker-compose.yml`.

- Postgres 17.6, empty data volume, not the live `supabase-db` volume.
- GoTrue (Supabase Auth) with a staging-only `JWT_SECRET` and `GOTRUE_JWT_SECRET`.
- PostgREST pointed only at that Postgres.
- Optional storage container with its own empty volume.
- No published host ports. The network is `internal: true`, so the host cannot reach the containers except with `docker exec`. No Cloudflare hostname.
- `internal: true` network. No link to the production docker network.
- Staging test users created only inside this database.
- Frontend config is a separate env file that is not the production build. Synthetic rows preferred. A copy of production data is not part of this plan.

`deploy/isolated-staging/up.sh` exits 2 unless `ERP_ISOLATED_STAGING_APPROVED=YES`. Even then it refuses to run unless free disk is at least 20 GB and available memory is at least 6 GB. This repository does not set that variable.

## Capacity

Measured 2026-12-13 00:46 PKT: 12 CPUs, load about 0.5 to 0.9, 19 GiB RAM available, swap already 3.6 of 4.0 GiB used, 67 GB disk free, disk I/O idle. The last full backup took 10 to 12 minutes. This stack asks for about 3 GB of container limits and a new disk volume. That fits the free RAM and the 20 GB disk reserve. Do not start it while swap stays this full, and do not start it during the 03:00 backup. A separate machine is not required on these numbers. The existing `erp-stage` stack is not a substitute: its gateway holds the production `service_role` key and can sign production storage.

## Proof it cannot reach production

After a future approved start, from the PostgREST container:

- `getent hosts` must not resolve the production Supabase hostname to a connected service.
- A connection to `supabase-db` port 5432 must fail.
- The storage URL in the staging env must not be the production storage endpoint.

If any of those succeed, tear the stack down.

## Teardown

`docker compose -p erp-isolated-staging -f deploy/isolated-staging/docker-compose.yml down -v` removes only that project's containers and its named volumes. It does not prune the host.
