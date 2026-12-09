#!/bin/sh
# Daily database dump, keeping the last 14. Run from the repository root, e.g. by cron:
#   15 3 * * * cd /home/ubuntu/surveylab && sh infra/backup.sh >> infra/backups/backup.log 2>&1
set -eu
mkdir -p infra/backups
docker compose -f infra/docker-compose.prod.yml --env-file .env exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "infra/backups/surveylab-$(date +%F).dump"
ls -1t infra/backups/surveylab-*.dump | tail -n +15 | xargs -r rm --
echo "$(date -Is) backup ok"
