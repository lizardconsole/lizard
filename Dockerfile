# syntax=docker/dockerfile:1
FROM node:26.15.1-slim AS node

FROM node AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,id=npm-cache,target=/root/.npm,sharing=locked \
  npm ci --ignore-scripts --prefer-offline --no-audit --no-fund

FROM node AS build
WORKDIR /app
ARG TARGETARCH
ENV DUCKDB_TARGET_ARCH=$TARGETARCH
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN --mount=type=cache,id=next-cache-${TARGETARCH},target=/app/.next/cache,sharing=locked \
  npm run build \
  && rm -rf .next/standalone/node_modules/sharp .next/standalone/node_modules/@img .next/standalone/data

FROM node
LABEL org.opencontainers.image.licenses="Apache-2.0" \
  org.opencontainers.image.vendor="Lizard Console"
WORKDIR /app
RUN apt update \
  && apt install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
  NEXT_MANUAL_SIG_HANDLE=1 \
  NODE_USE_SYSTEM_CA=1 \
  UV_THREADPOOL_SIZE=16 \
  PORT=3111 \
  HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --chown=node:node LICENSE ./LICENSE
COPY --chown=node:node NOTICE ./NOTICE
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
USER node
EXPOSE 3111
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://localhost:3111/api/health').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"
CMD ["node", "./server.js"]
