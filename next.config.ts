import path from "node:path";
import type { NextConfig } from "next";
import { withSerwist } from "@serwist/turbopack";

const duckdbArch = process.env.DUCKDB_TARGET_ARCH === "amd64" ? "x64" : "arm64";

const nextConfig: NextConfig = {
  output: "standalone",
  cacheHandler: path.join(__dirname, "cache-handler/incremental.ts"),
  cacheHandlers: {
    default: path.join(__dirname, "cache-handler/use-cache.ts"),
    remote: path.join(__dirname, "cache-handler/use-cache.ts"),
  },
  images: { unoptimized: true },
  serverExternalPackages: ["@duckdb/node-api", "better-sqlite3", "pg", "pino", "pino-pretty"],
  outputFileTracingIncludes: {
    "/**": [
      `./node_modules/@duckdb/node-bindings-linux-${duckdbArch}/**`,
      "./node_modules/better-sqlite3/prebuilds/**",
      "./node_modules/pino-pretty/**",
      "./node_modules/colorette/**",
      "./node_modules/dateformat/**",
      "./node_modules/fast-copy/**",
      "./node_modules/fast-safe-stringify/**",
      "./node_modules/help-me/**",
      "./node_modules/joycon/**",
      "./node_modules/minimist/**",
      "./node_modules/on-exit-leak-free/**",
      "./node_modules/pino-abstract-transport/**",
      "./node_modules/pump/**",
      "./node_modules/secure-json-parse/**",
      "./node_modules/sonic-boom/**",
      "./node_modules/strip-json-comments/**",
    ],
  },
  turbopack: {
    root: __dirname,
  },
};

export default withSerwist(nextConfig);
