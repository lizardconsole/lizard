import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { probeCredentials } from "@/app/api/database/postgres/pool";
import { parseConnectionUri } from "@/lib/parse-uri";
import { DB_ENGINES, DEFAULT_PORTS, type DbEngine } from "@/lib/types";
import { requireAdmin } from "@/lib/auth/session";

import { getConnection } from "@/lib/metadata/store";

const schema = z.object({
  uri: z.string().optional(),
  cloneFrom: z.string().optional(),
  connectionId: z.string().optional(),
  engine: z.enum(DB_ENGINES as [DbEngine, ...DbEngine[]]).optional(),
  host: z.string().optional(),
  port: z.coerce.number().optional(),
  database: z.string().optional(),
  readUser: z.string().optional(),
  readPassword: z.string().optional(),
  writeUser: z.string().nullish(),
  writePassword: z.string().nullish(),
  ssl: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  options: z.string().nullish(),
});

export async function POST(req: Request) {
  try {
    await requireAdmin();
    const b = schema.parse(await req.json());
    let engine: DbEngine = b.engine ?? "postgres";
    let host = b.host;
    let port = b.port ?? DEFAULT_PORTS[engine];
    let database = b.database;
    let readUser = b.readUser;
    let readPassword = b.readPassword ?? "";
    let writeUser = b.writeUser;
    let writePassword = b.writePassword ?? "";
    let ssl = b.ssl ?? false;
    let readOnly = b.readOnly ?? false;
    let options: string | null = b.options ?? null;

    const connId = b.connectionId || b.cloneFrom;
    if (connId) {
      const source = getConnection(connId);
      if (source) {
        engine = b.engine ?? source.engine;
        host = b.host ?? source.host;
        port = b.port ?? source.port;
        database = b.database ?? source.database;
        readUser = b.readUser ?? source.readUser;
        readPassword = (b.readPassword !== undefined && b.readPassword !== "") ? b.readPassword : source.readPassword;
        writeUser = b.writeUser !== undefined ? b.writeUser : source.writeUser;
        writePassword = (b.writePassword !== undefined && b.writePassword !== "" && b.writePassword !== null) ? b.writePassword : (source.writePassword ?? "");
        ssl = b.ssl ?? source.ssl;
        readOnly = b.readOnly ?? source.readOnly;
        options = b.options !== undefined ? b.options : source.options;
      }
    }

    if (b.uri) {
      const p = parseConnectionUri(b.uri);
      if (!p) return fail(new Error("Could not parse that connection URI"));
      engine = p.engine;
      host = p.host;
      port = p.port;
      database = p.database;
      readUser = p.user;
      readPassword = p.password;
      ssl = p.ssl;
      options = p.options;
    }

    if (!host || !database) {
      return fail(new Error("host and database are required to test"));
    }

    const read = await probeCredentials({
      engine,
      host,
      port,
      database,
      user: readUser ?? "",
      password: readPassword,
      ssl,
      options,
    });
    let write: string | null = null;
    if (!readOnly) {
      const wUser = writeUser || readUser || "";
      const wPass = writePassword || readPassword;
      write = await probeCredentials({
        engine,
        host,
        port,
        database,
        user: wUser,
        password: wPass,
        ssl,
        options,
      });
    }
    return ok({ read, write });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
