#!/bin/sh
# Creates .env for a server deployment with fresh random passwords and secrets.
# Run once from the repository root:
#   infra/init-env.sh survey.example.uz
# Then fill in SMTP_URL, MAIL_FROM and TELEGRAM_BOT_TOKEN in .env (see docs/pilot.md).
set -eu

cd "$(dirname "$0")/.."
domain=${1:-}
if [ -z "$domain" ]; then
  echo "usage: infra/init-env.sh <domain>" >&2
  exit 1
fi
if [ -e .env ]; then
  echo ".env already exists; not overwriting it (its secrets must not change once data is collected)" >&2
  exit 1
fi

rand() { openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | cut -c1-"$1"; }

umask 077
sed \
  -e "s|^DOMAIN=.*|DOMAIN=$domain|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rand 40)|" \
  -e "s|^APP_DB_PASSWORD=.*|APP_DB_PASSWORD=$(rand 40)|" \
  -e "s|^RESPONDENT_HASH_SECRET=.*|RESPONDENT_HASH_SECRET=$(rand 64)|" \
  -e "s|^JWT_SECRET=.*|JWT_SECRET=$(rand 64)|" \
  -e "s|^TELEGRAM_WEBHOOK_SECRET=.*|TELEGRAM_WEBHOOK_SECRET=$(rand 48)|" \
  -e "s|^APP_URL=.*|APP_URL=https://$domain|" \
  -e "s|^PUBLIC_API_URL=.*|PUBLIC_API_URL=https://$domain|" \
  -e "s|^MAIL_FROM=.*|MAIL_FROM=SurveyLab <no-reply@$domain>|" \
  -e "s|^COOKIE_SECURE=.*|COOKIE_SECURE=true|" \
  .env.example > .env

# Connection URLs repeat the passwords; keep them in step.
owner_pw=$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2)
app_pw=$(grep '^APP_DB_PASSWORD=' .env | cut -d= -f2)
sed -i \
  -e "s|^DATABASE_URL=.*|DATABASE_URL=postgres://surveylab_app:$app_pw@localhost:5432/surveylab|" \
  -e "s|^MIGRATION_DATABASE_URL=.*|MIGRATION_DATABASE_URL=postgres://surveylab_owner:$owner_pw@localhost:5432/surveylab|" \
  .env

echo ".env created for https://$domain"
echo "Still to fill in: SMTP_URL and TELEGRAM_BOT_TOKEN. Keep a copy of .env somewhere safe:"
echo "without RESPONDENT_HASH_SECRET, unfinished respondents cannot be recognised after a rebuild."
