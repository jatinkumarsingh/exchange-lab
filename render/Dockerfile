# syntax=docker/dockerfile:1
# Single-container deployment image for platforms that run one web service
# without native TimescaleDB/Redis (Render free tier, etc.).

FROM node:22-bookworm-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY packages/package*.json ./packages/
COPY packages ./packages
COPY render ./render

WORKDIR /app/packages

# Render automatically translates the service's environment variables into
# Docker build arguments of the same name. These NEXT_PUBLIC_* values are baked
# into the Next.js bundle at build time.
ARG NEXT_PUBLIC_BASE_URL
ARG NEXT_PUBLIC_REST_API_URL
ARG NEXT_PUBLIC_WS_BASE_URL
ARG NEXT_PUBLIC_BACKEND
ENV NEXT_PUBLIC_BASE_URL=$NEXT_PUBLIC_BASE_URL \
    NEXT_PUBLIC_REST_API_URL=$NEXT_PUBLIC_REST_API_URL \
    NEXT_PUBLIC_WS_BASE_URL=$NEXT_PUBLIC_WS_BASE_URL \
    NEXT_PUBLIC_BACKEND=$NEXT_PUBLIC_BACKEND

RUN npm ci --include=dev --no-audit --no-fund
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npm run db:generate --workspace=db
RUN npm run build --workspace=shared \
 && npm run build --workspace=engine \
 && npm run build --workspace=api \
 && npm run build --workspace=ws \
 && npm run build --workspace=db \
 && npm run build --workspace=web

FROM caddy:2-alpine AS caddy

FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends redis-server ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy

WORKDIR /app
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/render ./render

ENV NODE_ENV=production \
    PORT=10000 \
    REDIS_URL=redis://127.0.0.1:6379
EXPOSE 10000

CMD ["bash", "./render/start.sh"]
