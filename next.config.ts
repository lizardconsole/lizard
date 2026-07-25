import type { NextConfig } from "next";
import { withSerwist } from "@serwist/turbopack";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["@duckdb/node-api", "pg", "pino", "pino-pretty"],
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/@duckdb/node-bindings-linux-x64/**",
      "./node_modules/@duckdb/node-bindings-linux-x64-musl/**",
      "./node_modules/@duckdb/node-bindings-linux-arm64/**",
      "./node_modules/@duckdb/node-bindings-linux-arm64-musl/**",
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
