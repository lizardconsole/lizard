# Fully self-contained — build context is THIS directory (see
# docker-compose.yml's `seeder` service), not the repo root. This subproject
# has its own package.json (pg/mysql2/mongodb/@faker-js/faker as real
# dependencies — isolated from the main app's package.json, so no
# dependency-pollution concern) and does not import any of the main app's
# code; it writes to data/lizard.sqlite directly (see src/lib/sqlite.ts).
FROM node:26.5-slim

# postgresql-client (psql) / default-mysql-client (mysql): load the Pagila/
# Sakila dumps (fetched over plain Node `fetch()`, not curl).
RUN apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends postgresql-client default-mysql-client \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

CMD ["node", "dist/index.js"]
