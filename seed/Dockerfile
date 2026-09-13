FROM node:26.8.2-slim

RUN apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends postgresql-client default-mysql-client \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build \
  && npm prune --omit=dev

CMD ["node", "dist/index.js"]
