FROM node:26.8.2-slim AS node

FROM node AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node AS build
WORKDIR /app
ARG TARGETARCH
ENV DUCKDB_TARGET_ARCH=$TARGETARCH
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build \
  && rm -rf .next/standalone/node_modules/sharp .next/standalone/node_modules/@img .next/standalone/data

FROM node
WORKDIR /app
ENV NODE_ENV=production \
  PORT=3111 \
  HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
USER node
EXPOSE 3111
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://localhost:3111/api/health').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"
CMD ["node", "./server.js"]
