#!/bin/sh
# Vercel build (vercel.json "buildCommand"). Builds the shared package, the web app and the API.
# Migrations run only for production deployments, so a preview of an unmerged branch never changes the database.
set -eu
pnpm --filter @surveylab/core build
pnpm --filter @surveylab/web build
pnpm --filter @surveylab/api build
if [ "${VERCEL_ENV:-}" = "production" ]; then
  node apps/api/dist/scripts/migrate.js
else
  echo "skipping migrations (VERCEL_ENV=${VERCEL_ENV:-unset})"
fi
