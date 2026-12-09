# @surveylab/web

Angular 22 + Angular Material (MIT) + ECharts. One app for both the researcher dashboard and the
respondent web form (`/s/:slug`, lazy-loaded, no sign-in).

```bash
pnpm --filter @surveylab/web start   # http://localhost:4200, /api proxied to localhost:3000 (proxy.conf.json)
pnpm --filter @surveylab/web build   # dist/web/browser: static files
pnpm --filter @surveylab/web test
```

The API is called on the same origin under `/api` (auth cookies are `SameSite=Strict`), so in production
`/api/*` must be routed to the API server. The Docker image (`Dockerfile`) does this with Caddy
(`infra/Caddyfile`), which also serves the app with HTTPS.

UI texts: `src/app/core/i18n.ts` (uz, ru, en; Karakalpak falls back to Uzbek until its texts are added).
