#!/bin/bash
# Load is done by GitHub Actions (`docker load`). This script only recreates the
# erp-frontend container from the image already on the host.
# It does not regenerate Supabase JWTs, recreate Kong/Studio/Storage, or restart Auth/Rest.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE="${ERP_IMAGE:-erp-frontend:ci}"
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "[ship-frontend] ERROR: image $IMAGE is not loaded" >&2
  exit 1
fi

if [ ! -f .env.production ]; then
  echo "[ship-frontend] ERROR: .env.production is missing (compose env_file). Not creating keys." >&2
  exit 1
fi

if docker inspect erp-frontend >/dev/null 2>&1; then
  current="$(docker inspect -f '{{.Image}}' erp-frontend)"
  docker tag "$current" erp-frontend:prev
  echo "[ship-frontend] Tagged the running frontend as erp-frontend:prev ($current)"
fi

echo "[ship-frontend] Recreating erp only (image=$IMAGE). Supabase keys and containers are left alone."
docker compose -f deploy/docker-compose.prod.yml --env-file .env.production up -d --no-build --force-recreate --no-deps erp
docker image prune -f >/dev/null || true
docker ps --filter name=erp-frontend --format 'erp-frontend {{.Status}} {{.Ports}}'
echo "[ship-frontend] Done. Web is /, mobile is /m, port 3001."
