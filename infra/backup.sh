#!/bin/sh
# Daily PostgreSQL backup for the docker compose deployment. Run from the repository root:
#   infra/backup.sh
# cron (03:15 every day):
#   15 3 * * * cd /opt/surveylab && infra/backup.sh >> backups/backup.log 2>&1
# For the Cloudflare Pages + VM setup (docs/deploy.md), point it at that compose file:
#   COMPOSE_FILE=infra/docker-compose.prod.yml infra/backup.sh
# Restore steps: docs/pilot.md ("Zaxira nusxa").
set -eu

cd "$(dirname "$0")/.."
# Read only the settings this script needs from .env (values are never echoed).
env_value() { grep -E "^$1=" .env 2>/dev/null | tail -n 1 | cut -d= -f2-; }
POSTGRES_USER=${POSTGRES_USER:-$(env_value POSTGRES_USER)}
POSTGRES_DB=${POSTGRES_DB:-$(env_value POSTGRES_DB)}
BACKUP_DIR=${BACKUP_DIR:-$(env_value BACKUP_DIR)}
BACKUP_DIR=${BACKUP_DIR:-./backups}
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-$(env_value BACKUP_KEEP_DAYS)}
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
COMPOSE_FILE=${COMPOSE_FILE:-infra/docker-compose.yml}

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
file="$BACKUP_DIR/surveylab-$(date -u +%Y%m%d-%H%M%S).dump"

# Custom format: compressed, restorable table by table with pg_restore.
docker compose -f "$COMPOSE_FILE" --env-file .env exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner > "$file.partial"
mv "$file.partial" "$file"
chmod 600 "$file"
echo "$(date -u +%FT%TZ) backup written: $file ($(du -h "$file" | cut -f1))"

find "$BACKUP_DIR" -name 'surveylab-*.dump' -mtime "+$BACKUP_KEEP_DAYS" -print -delete
