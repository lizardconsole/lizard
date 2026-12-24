import { z } from "zod";
import { abort, createBody, handler } from "@/lib/handler";
import { discoverDatabases } from "@/app/api/database/postgres/pool";
import { getConnection } from "@/lib/metadata/store";
import { NETWORK_ENGINES, DEFAULT_PORTS, type DBEngine, type NetworkEngine } from "@/lib/types";
import { permission } from "@/lib/auth/permission";

const getBody = createBody(
  z.object({
    connectionId: z.string().optional(),
    engine: z.enum(NETWORK_ENGINES as [NetworkEngine, ...NetworkEngine[]]).optional(),
    host: z.string().optional(),
    port: z.coerce.number().optional(),
    database: z.string().optional(),
    user: z.string().optional(),
    password: z.string().optional(),
    ssl: z.boolean().optional(),
    options: z.string().nullish(),
  }),
);

function defaultDatabase(engine: DBEngine): string {
  if (engine === "postgres") return "postgres";
  if (engine === "mongo") return "admin";
  return "";
}

export const POST = handler(getBody, async function POST(_req, b) {
  await permission.admin();
  let engine: DBEngine;
  let host: string;
  let port: number;
  let database: string;
  let user: string;
  let password = "";
  let ssl = false;
  let options: string | null = null;

  if (b.connectionId) {
    const conn = await getConnection(b.connectionId);
    abort.assert(conn, "Connection not found");
    engine = conn.engine;
    host = conn.host;
    port = conn.port;
    database = conn.database;
    user = conn.readUser;
    password = conn.readPassword;
    ssl = conn.ssl;
    options = conn.options;
  } else {
    if (!b.engine || !b.host) abort.badRequest("Missing required connection parameters: engine and host are required");
    engine = b.engine;
    host = b.host;
    port = b.port ?? DEFAULT_PORTS[engine];
    database = b.database || defaultDatabase(engine);
    user = b.user ?? "";
    password = b.password ?? "";
    ssl = b.ssl ?? false;
    options = b.options ?? null;
  }

  return await discoverDatabases({
    engine,
    host,
    port,
    database,
    user,
    password,
    ssl,
    options,
  });
});
