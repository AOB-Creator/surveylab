# Build context: repository root (see infra/docker-compose.yml)
# Builds the Angular app and serves it with Caddy, which also proxies /api to the API and gets HTTPS certificates.
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @surveylab/web...
COPY packages/core packages/core
COPY apps/web apps/web
RUN pnpm --filter @surveylab/core build && pnpm --filter @surveylab/web build

FROM caddy:2-alpine
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist/web/browser /srv
