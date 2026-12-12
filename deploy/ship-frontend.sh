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

COMPOSE=(docker compose -f deploy/docker-compose.prod.yml --env-file .env.production)

health_ok() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -o /dev/null http://127.0.0.1:3001/m/index.html
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O /dev/null http://127.0.0.1:3001/m/index.html
  else
    docker exec erp-frontend wget -q -O /dev/null http://127.0.0.1/m/index.html
  fi
}

wait_healthy() {
  local _i
  for _i in $(seq 1 20); do
    if health_ok >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

# The existing erp-frontend may belong to another compose project, so compose would
# try to create a second container with the same name, and docker rename fails on
# this host's swarm-mode network. Save the old image, stop and remove the old
# container, then start the new one; roll back to the saved image on failure.
OLD_SAVED=0
OLD_IMAGE_ID=""
if docker container inspect erp-frontend >/dev/null 2>&1; then
  SWARM_SVC="$(docker inspect -f '{{index .Config.Labels "com.docker.swarm.service.name"}}' erp-frontend 2>/dev/null || true)"
  if [ -n "$SWARM_SVC" ] && [ "$SWARM_SVC" != "<no value>" ]; then
    echo "[ship-frontend] ERROR: erp-frontend is a swarm task of service '$SWARM_SVC'. Not touching it." >&2
    exit 1
  fi
  TS="$(date -u +%Y%m%dT%H%M%SZ)"
  INSPECT_FILE="/root/erp-frontend-old-inspect-${TS}.json"
  if docker inspect erp-frontend > "$INSPECT_FILE" 2>/dev/null; then
    echo "[ship-frontend] Saved old container config to $INSPECT_FILE"
  else
    echo "[ship-frontend] WARNING: could not save old container inspect to $INSPECT_FILE" >&2
  fi
  OLD_IMAGE_ID="$(docker inspect -f '{{.Image}}' erp-frontend)"
  if docker tag "$OLD_IMAGE_ID" erp-frontend:prev; then
    OLD_SAVED=1
    echo "[ship-frontend] Tagged previous image $OLD_IMAGE_ID as erp-frontend:prev"
  else
    echo "[ship-frontend] ERROR: could not tag previous image $OLD_IMAGE_ID as erp-frontend:prev. Not touching erp-frontend." >&2
    exit 1
  fi
  echo "[ship-frontend] Stopping and removing existing erp-frontend"
  docker stop erp-frontend >/dev/null
  docker rm erp-frontend >/dev/null
fi

rollback() {
  echo "[ship-frontend] ERROR: $1" >&2
  docker rm -f erp-frontend >/dev/null 2>&1 || true
  if [ "$OLD_SAVED" != "1" ]; then
    echo "[ship-frontend] No previous image was saved; nothing to roll back to." >&2
    exit 1
  fi
  echo "[ship-frontend] Rolling back to erp-frontend:prev ($OLD_IMAGE_ID)" >&2
  # deploy/docker-compose.prod.yml pins image: erp-frontend:ci, so point that tag
  # at the previous image for the rollback.
  docker tag erp-frontend:prev "$IMAGE" || true
  "${COMPOSE[@]}" up -d --no-build --force-recreate --no-deps erp || true
  if wait_healthy; then
    echo "[ship-frontend] Rollback OK: previous erp-frontend is healthy on port 3001." >&2
  else
    echo "[ship-frontend] Rollback FAILED: erp-frontend is not answering http://127.0.0.1:3001/m/index.html." >&2
  fi
  docker ps -a --filter name=erp-frontend --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}' || true
  exit 1
}

if ! "${COMPOSE[@]}" up -d --no-build --force-recreate --no-deps erp; then
  rollback "docker compose up failed."
fi

if ! wait_healthy; then
  rollback "new erp-frontend did not answer http://127.0.0.1:3001/m/index.html within ~40s."
fi
echo "[ship-frontend] Health check OK: http://127.0.0.1:3001/m/index.html"

docker image prune -f >/dev/null || true
docker ps --filter name=erp-frontend --format 'erp-frontend {{.Status}} {{.Ports}}'
echo "[ship-frontend] Done. Web is /, mobile is /m, port 3001."
