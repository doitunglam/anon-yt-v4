# syntax=docker/dockerfile:1

FROM caddy:2-alpine AS caddy

FROM node:26-slim AS base
WORKDIR /app
RUN npm install -g pnpm@12.16.1

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json tsconfig.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/agent-events/package.json packages/agent-events/package.json
COPY packages/contract/package.json packages/contract/package.json
COPY packages/domain-agent/package.json packages/domain-agent/package.json
COPY packages/test-support/package.json packages/test-support/package.json
COPY packages/video/package.json packages/video/package.json
RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
COPY apps/web ./apps/web

# Build without VITE_API_URL so the web bundle uses window.location.origin (one-origin image).
ENV NODE_ENV=production
RUN pnpm build:packages \
  && pnpm --filter @aio/api build \
  && pnpm --filter @aio/worker build \
  && pnpm --filter @aio/web build

FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/agent-events/package.json packages/agent-events/package.json
COPY packages/contract/package.json packages/contract/package.json
COPY packages/domain-agent/package.json packages/domain-agent/package.json
COPY packages/test-support/package.json packages/test-support/package.json
COPY packages/video/package.json packages/video/package.json
RUN pnpm install --prod --frozen-lockfile --ignore-scripts --filter @aio/api... --filter @aio/worker...

FROM node:26-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    XDG_DATA_HOME=/tmp/caddy/data \
    XDG_CONFIG_HOME=/tmp/caddy/config

COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=prod-deps /app/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=prod-deps /app/packages/agent-events/node_modules ./packages/agent-events/node_modules
COPY --from=prod-deps /app/packages/contract/node_modules ./packages/contract/node_modules
COPY --from=prod-deps /app/packages/domain-agent/node_modules ./packages/domain-agent/node_modules
COPY --from=prod-deps /app/packages/video/node_modules ./packages/video/node_modules

COPY --from=builder /app/packages/agent-events/package.json ./packages/agent-events/package.json
COPY --from=builder /app/packages/agent-events/dist ./packages/agent-events/dist
COPY --from=builder /app/packages/contract/package.json ./packages/contract/package.json
COPY --from=builder /app/packages/contract/dist ./packages/contract/dist
COPY --from=builder /app/packages/domain-agent/package.json ./packages/domain-agent/package.json
COPY --from=builder /app/packages/domain-agent/dist ./packages/domain-agent/dist
COPY --from=builder /app/packages/video/package.json ./packages/video/package.json
COPY --from=builder /app/packages/video/dist ./packages/video/dist

COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/drizzle ./apps/api/drizzle

COPY --from=builder /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist

COPY --from=builder /app/apps/web/dist /srv/web
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile
COPY deploy/version.default.json /srv/meta/version.json

RUN mkdir -p /app/.media /tmp/caddy/data /tmp/caddy/config \
  && chown -R node:node /app/.media /tmp/caddy /srv/meta

USER node
EXPOSE 4101 8080
CMD ["node", "apps/api/dist/main.js"]
