# SurveyLab

Universal, multi-tenant platform for anonymous research surveys. Each researcher builds their own surveys,
collects answers through a shared Telegram bot or a web form link, and monitors only their own data.
Monitoring and analysis work from question types, so they fit any survey.

Architecture: [docs/architecture.md](docs/architecture.md).

## Layout

```
apps/api        NestJS API (PostgreSQL with Row-Level Security)
  migrations/   SQL migrations, applied in name order
apps/web        Angular dashboard, survey builder and respondent web form (/s/:slug)
packages/core   Question types, answer validation and skip logic (zod), shared by API, bot and web form
infra/          docker-compose, Caddyfile (web + HTTPS), backup.sh
```

Run the web app with `pnpm --filter @surveylab/web start` (see `apps/web/README.md`).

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

Create the platform's super admin once (as the owner role):

```bash
SUPER_ADMIN_EMAIL=you@example.com SUPER_ADMIN_PASSWORD='a long passphrase' \
  node apps/api/dist/scripts/create-super-admin.js
```

## Auth API

All routes need a signed-in, active user unless noted. Sessions use two httpOnly cookies:
`sl_access` (JWT, 15 min) and `sl_refresh` (opaque, 30 days, rotated on every refresh; reusing an old one
signs out that whole session family).

| Route | Who | Notes |
| --- | --- | --- |
| `POST /api/auth/register` | public | `{email, password, uiLanguage}`; always 202, sends a verification link |
| `POST /api/auth/verify-email` | public | `{token}` |
| `POST /api/auth/login` | public | `{email, password}`; locks for 15 min after 5 wrong passwords |
| `POST /api/auth/refresh` | public | uses the refresh cookie |
| `POST /api/auth/logout` | public | |
| `POST /api/auth/forgot-password` | public | `{email}`; always 202 |
| `POST /api/auth/reset-password` | public | `{token, password}`; signs out every session |
| `GET /api/auth/me` | signed in | |
| `GET /api/admin/users` | super admin | `?status=active\|blocked\|pending` |
| `PATCH /api/admin/users/:id` | super admin | `{status: "active" \| "blocked"}`; a block takes effect at once |

## Survey builder API

Signed-in researchers only; each sees and changes only their own surveys (enforced by RLS).

| Route | Notes |
| --- | --- |
| `GET /api/surveys` | own surveys with response counts |
| `POST /api/surveys` | `{title, slug?, languages, channels, consentText, settings, questions?}`; `questions` imports a definition |
| `GET / PATCH / DELETE /api/surveys/:id` | delete only while the survey has no responses |
| `GET /api/surveys/:id/questions?version=draft\|live` | draft falls back to the live questions |
| `PUT /api/surveys/:id/questions` | `{questions}` replaces the draft; editing a published survey opens a new version |
| `POST /api/surveys/:id/publish` | needs every text in every survey language |
| `POST /api/surveys/:id/status` | `{status: "live" \| "closed"}` |
| `GET /api/surveys/:id/definition` | portable JSON (`surveylab/v1`) |

Question and option ids are UUIDs made by the builder and kept across versions, so answers to the same
question can be compared between versions. Skip-logic conditions refer to these ids.

## Respondent channels

Both channels run through one engine (`apps/api/src/engine`): next question with skip logic, validation,
back, resume, and completion. A respondent is stored only as `HMAC(RESPONDENT_HASH_SECRET, channel + survey + key)`,
where the key is the Telegram user id or a random browser token; the raw value is never stored.

**Web form API** (public, 60 requests/min per client):

| Route | Body |
| --- | --- |
| `GET /api/public/s/:slug` | title, languages, consent text |
| `POST /api/public/s/:slug/start` | `{token, lang?, source?}`; starting again resumes |
| `POST /api/public/s/:slug/current` | `{token}` |
| `POST /api/public/s/:slug/answer` | `{token, questionId, value}`; `value: null` skips an optional question |
| `POST /api/public/s/:slug/back` | `{token}` |

`token` is 32-128 random URL-safe characters the browser keeps (e.g. in localStorage).

**Telegram bot**: one shared bot for every survey. Link: `https://t.me/<bot>?start=<slug>` or
`?start=<slug>_<source>` to count where respondents came from. Flow: language, consent, then one question
per message with buttons (choices, scales, multi-select with Done), typed answers for numbers, text and dates,
Back and Skip. Set the webhook once per deployment:

```bash
TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... PUBLIC_API_URL=https://api.example.com \
  node apps/api/dist/scripts/set-telegram-webhook.js
```

## Monitoring and analysis API

Signed-in owner (or super admin) of the survey only. Answers from every published version are mapped onto
the latest version by stable question and option keys.

| Route | Returns |
| --- | --- |
| `GET /api/surveys/:id/analytics/summary` | started, completed, completion rate, median time, quality flags, by channel / source / language, daily counts |
| `GET /api/surveys/:id/analytics/funnel` | per question: reached, answered, stopped here |
| `GET /api/surveys/:id/analytics/questions` | per question by type: option counts and %, scale distribution, mean / median / sd / quartiles, number histogram, text samples, dates by month |
| `GET /api/surveys/:id/analytics/crosstab?row=&col=` | contingency table, row %, chi-square (p, Cramér's V) or Spearman's rho |
| `GET /api/surveys/:id/responses?page=&pageSize=` | response list with time, flags and exclusion |
| `PATCH /api/surveys/:id/responses/:responseId` | `{excluded}`: keep a response out of analysis without deleting it |
| `GET /api/surveys/:id/export?format=csv\|sps\|codebook&lang=` | wide CSV (UTF-8 BOM, single choice coded 1..n, multi as 0/1 columns), SPSS syntax that reads it, JSON codebook |

Filters on every route: `status=completed|all` (default completed), `channel`, `source`, `lang`,
`from` / `to` (YYYY-MM-DD, UTC), `includeExcluded=true`, and `f=<questionId>:<optionId>` (repeatable, ANDed).

- **k-anonymity**: a question or cross-table with fewer than `k` answers is returned as `suppressed`,
  and cross-table cells between 1 and k-1 come back as `null`. `k` is the survey's `settings.kAnonymity` (default 5).
  Exports are not masked: they are the researcher's own data.
- **Quality flags**, set when a response completes: `speeder` (under 30% of `settings.expectedMinutes`, or of
  the median time once 10 responses are in), `straight_lining` (4+ scale answers all the same),
  `gibberish` (text that looks like keyboard mashing).
- Chi-square is skipped when either side is multiple choice (a respondent can fall into several cells);
  `lowExpectedShare` above 0.2 means the test is unreliable.

Sign-in endpoints allow 5 requests a minute per client address; client addresses are kept only in memory.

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
cp .env.example .env                       # set DOMAIN, passwords and secrets
docker compose -f infra/docker-compose.yml --env-file .env up --build
```

This runs PostgreSQL, the migrations, the API and `web`: Caddy serving the Angular app, proxying `/api` to the
API on the same origin and getting an HTTPS certificate for `DOMAIN` automatically (`localhost` gets a local
certificate). Only ports 80 and 443 are public. `infra/backup.sh` takes a daily `pg_dump`.

Deploying the pilot on a server (DNS, super admin, Telegram webhook, backups and restore, pilot plan):
[docs/pilot.md](docs/pilot.md).

Alternative production setup (Cloudflare Pages + one VM with PostgreSQL, API and Caddy for HTTPS): see [docs/deploy.md](docs/deploy.md).

## Vercel

Free alternative: one Vercel project (web on the CDN, the API as one function under `/api`) with a Neon
database. Setup: [docs/deploy-vercel.md](docs/deploy-vercel.md).
With the site on Cloudflare Pages in front of that API: [docs/deploy-cloudflare.md](docs/deploy-cloudflare.md).

## Languages

Content and interface languages: `uz`, `ru`, `en`, `kaa` (Karakalpak, ISO 639-3).
