# SurveyLab

Universal, multi-tenant platform for anonymous research surveys. Each researcher builds their own surveys,
collects answers through a shared Telegram bot or a web form link, and monitors only their own data.
Monitoring and analysis work from question types, so they fit any survey.

Architecture: [docs/architecture.md](docs/architecture.md).

## Layout

```
apps/api        NestJS API (PostgreSQL with Row-Level Security)
  migrations/   SQL migrations, applied in name order
packages/core   Question types, answer validation and skip logic (zod), shared by API, bot and web form
infra/          docker-compose
```

Planned next: `apps/web` (Angular researcher dashboard), `apps/form` (respondent web form), the bot module.

## Local development

Requirements: Node 22, pnpm 10, PostgreSQL 16.

```bash
pnpm install
cp .env.example .env                       # set passwords and RESPONDENT_HASH_SECRET
export $(grep -v '^#' .env | xargs)
pnpm --filter @surveylab/api migrate       # as the owner role; also sets surveylab_app's password
pnpm -r build
pnpm --filter @surveylab/api start         # GET http://localhost:3000/api/health
```

The API connects as `surveylab_app`, a role that does not own the tables and cannot bypass RLS.
Every query on tenant data runs inside `withContext(...)` (`apps/api/src/db/context.ts`), which sets
`app.role`, `app.user_id` and `app.response_id` for that transaction only.

## Tests

```bash
pnpm -r test
```

The RLS integration tests (`apps/api/test/rls.test.ts`) need a throwaway database and run only when
`TEST_MIGRATION_DATABASE_URL` (owner role) and `TEST_DATABASE_URL` (as `surveylab_app`) are set.
They drop and recreate the `public` schema of that database.

## Docker

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml --env-file .env up --build
```

## Languages

Content and interface languages: `uz`, `ru`, `en`, `kaa` (Karakalpak, ISO 639-3).
