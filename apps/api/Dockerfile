# Build context: repository root (see infra/docker-compose.yml)
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile
COPY packages/core packages/core
COPY apps/api apps/api
RUN pnpm --filter @surveylab/core build && pnpm --filter @surveylab/api build \
 && pnpm --filter @surveylab/api deploy --prod --legacy /out \
 && cp -r apps/api/dist apps/api/migrations /out/

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 3000
CMD ["node", "dist/src/main.js"]
