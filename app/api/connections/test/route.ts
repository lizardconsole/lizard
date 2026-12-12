import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { probeCredentials } from "@/app/api/database/postgres/pool";
import { parseConnectionUri } from "@/lib/parse-uri";
import { DB_ENGINES, DEFAULT_PORTS, type DbEngine } from "@/lib/types";
import { storageConnectionFormat } from "@/lib/connection-files";
import { probeStorageConnection } from "@/app/api/database/duckdb/pool";
import { permission } from "@/lib/auth/permission";
import { isAbortError } from "@/lib/errors";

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
    await permission.admin();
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
      const source = await getConnection(connId);
      if (source) {
        engine = b.engine ?? source.engine;
        host = b.host ?? source.host;
        port = b.port ?? source.port;
        database = b.database ?? source.database;
        readUser = b.readUser ?? source.readUser;
        readPassword = b.readPassword !== undefined && b.readPassword !== "" ? b.readPassword : source.readPassword;
        writeUser = b.writeUser !== undefined ? b.writeUser : source.writeUser;
        writePassword =
          b.writePassword !== undefined && b.writePassword !== "" && b.writePassword !== null
            ? b.writePassword
            : (source.writePassword ?? "");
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

    if (engine === "duckdb") {
      if (!host || !storageConnectionFormat(host)) return fail(new Error("Only storage connections can be tested before saving"));
      const read = await probeStorageConnection({ host, database: database ?? "", options }, { signal: req.signal });
      return ok({ read, write: null });
    }

    if (!host || !database) {
      return fail(new Error("host and database are required to test"));
    }

    const baseProbe = {
      engine,
      host,
      port,
      database,
      ssl,
      options,
    };

    const wUser = writeUser || readUser || "";
    const wPass = writePassword || readPassword;
    const sameCreds = !readOnly && wUser === (readUser ?? "") && (wPass ?? "") === (readPassword ?? "");

    if (readOnly || sameCreds) {
      const read = await probeCredentials({ ...baseProbe, user: readUser ?? "", password: readPassword }, req.signal);
      return ok({ read, write: readOnly ? null : read });
    }

    const [read, write] = await Promise.all([
      probeCredentials({ ...baseProbe, user: readUser ?? "", password: readPassword }, req.signal),
      probeCredentials({ ...baseProbe, user: wUser, password: wPass }, req.signal),
    ]);
    return ok({ read, write });
  } catch (e) {
    if (req.signal.aborted || isAbortError(e)) {
      return fail.closed("Request cancelled");
    }
    return fail(e);
  }
}
