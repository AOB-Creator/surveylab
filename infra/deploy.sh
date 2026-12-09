#!/bin/sh
# Pull the latest code and restart the API on the VM. Run from the repository root.
set -eu
git pull --ff-only
docker compose -f infra/docker-compose.prod.yml --env-file .env up -d --build
docker image prune -f >/dev/null
docker compose -f infra/docker-compose.prod.yml --env-file .env ps
