# Gateward Multi-Stage Production Container
# Pin patched Node 22.23.5 Alpine for module.registerHooks + native TypeScript stripping parity.

FROM node:22.23.5-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22.23.5-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22.23.5-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22.23.5-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup -S -g 1001 gateward \
  && adduser -S -u 1001 -G gateward gateward

COPY --from=builder --chown=gateward:gateward /app/.next/standalone ./
COPY --from=prod-deps --chown=gateward:gateward /app/node_modules ./node_modules
COPY --from=builder --chown=gateward:gateward /app/.next/static ./.next/static
COPY --from=builder --chown=gateward:gateward /app/public ./public
COPY --from=builder --chown=gateward:gateward /app/scripts/worker.mjs ./scripts/worker.mjs
COPY --from=builder --chown=gateward:gateward /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=builder --chown=gateward:gateward /app/scripts/env-check.mjs ./scripts/env-check.mjs
COPY --from=builder --chown=gateward:gateward /app/migrations ./migrations
COPY --from=builder --chown=gateward:gateward /app/src/lib ./src/lib

USER gateward
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
