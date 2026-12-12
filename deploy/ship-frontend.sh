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

echo "[ship-frontend] Recreating erp only (image=$IMAGE). Supabase keys and containers are left alone."

# The existing erp-frontend may belong to another compose project, so compose would
# try to create a second container with the same name. Set it aside first so it can
# be restored if the new one fails its health check.
OLD_SAVED=0
if docker container inspect erp-frontend-old >/dev/null 2>&1; then
  echo "[ship-frontend] ERROR: a container named erp-frontend-old already exists (leftover from an earlier run). Inspect it manually before redeploying." >&2
  exit 1
fi
if docker container inspect erp-frontend >/dev/null 2>&1; then
  echo "[ship-frontend] Setting aside existing erp-frontend as erp-frontend-old"
  docker rename erp-frontend erp-frontend-old
  OLD_SAVED=1
  docker stop erp-frontend-old >/dev/null
fi

rollback() {
  echo "[ship-frontend] ERROR: $1 Rolling back to the previous erp-frontend." >&2
  docker rm -f erp-frontend >/dev/null 2>&1 || true
  if [ "$OLD_SAVED" = "1" ]; then
    docker rename erp-frontend-old erp-frontend || true
    docker start erp-frontend || true
    docker ps -a --filter name=erp-frontend --format '{{.Names}} {{.Status}} {{.Ports}}' || true
  fi
  exit 1
}

if ! docker compose -f deploy/docker-compose.prod.yml --env-file .env.production up -d --no-build --force-recreate --no-deps erp; then
  rollback "docker compose up failed."
fi

health_ok() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -o /dev/null http://127.0.0.1:3001/m/index.html
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O /dev/null http://127.0.0.1:3001/m/index.html
  else
    docker exec erp-frontend wget -q -O /dev/null http://127.0.0.1/m/index.html
  fi
}

HEALTHY=0
for _ in $(seq 1 15); do
  if health_ok >/dev/null 2>&1; then
    HEALTHY=1
    break
  fi
  sleep 2
done

if [ "$HEALTHY" != "1" ]; then
  rollback "new erp-frontend did not answer http://127.0.0.1:3001/m/index.html within ~30s."
fi
echo "[ship-frontend] Health check OK: http://127.0.0.1:3001/m/index.html"

if [ "$OLD_SAVED" = "1" ]; then
  docker rm erp-frontend-old >/dev/null
  echo "[ship-frontend] Removed erp-frontend-old"
fi

docker image prune -f >/dev/null || true
docker ps --filter name=erp-frontend --format 'erp-frontend {{.Status}} {{.Ports}}'
echo "[ship-frontend] Done. Web is /, mobile is /m, port 3001."
