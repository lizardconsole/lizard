import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { deleteConnection, getConnection, updateConnection } from "@/lib/metadata/store";
import { connectionBaseSchema, redact } from "@/lib/connections-shared";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { testConnection } from "@/app/api/database/postgres/pool";
import { closePools } from "@/app/api/database/pool/pools";
import { permission } from "@/lib/auth/permission";
import { connectionFileExtension } from "@/lib/connection-files";
import { storageConnectionFormat } from "@/lib/storage-formats";
import { assertStorageConnection, invalidateLakeTables } from "@/app/api/database/duckdb/storage/tables";
import { removeFileCaches } from "@/app/api/database/duckdb/file/cache";
import { cached } from "@/lib/cache";
import { connectionStatusTtl, connectionStatusKey } from "@/app/api/connection-status";
import { assertStoredFile, claimStorageKey, deleteStoredFileIfUnused } from "../file-connection";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await permission.connection(id, "read");
    const conn = await getConnection(id);
    if (!conn) return fail(new Error("Connection not found"));
    const managed = await permission.managed(user);
    return ok({ ...redact(conn), managed: managed === "all" || managed.has(conn.id) });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    await permission.admin();
    const { id } = await params;
    const existing = await getConnection(id);
    if (!existing) return fail(new Error("Connection not found"));
    const body = connectionBaseSchema.partial().parse(await req.json());
    const isFile = existing.engine === "duckdb";
    if (!isFile && body.engine === "duckdb") {
      throw new CrudError("A database connection can't be turned into a file connection — add a new file connection instead", 400);
    }
    const fromStorage = isFile && storageConnectionFormat(existing.host) !== null;
    if (isFile) delete body.engine;
    if (isFile && !fromStorage) delete body.database;
    const replacesFile = isFile && body.host !== undefined && body.host !== existing.host;
    if (isFile && !replacesFile) delete body.host;
    if (replacesFile && fromStorage !== (storageConnectionFormat(body.host!) !== null)) {
      throw new CrudError("A file connection and a storage connection can't be swapped — add a new connection instead", 400);
    }
    if (replacesFile && fromStorage) {
      await assertStorageConnection(body.host!);
    } else if (replacesFile) {
      await assertStoredFile(body.host!, connectionFileExtension(existing.host));
      body.host = await claimStorageKey(body.host!, id);
    }
    const updated = await updateConnection(id, {
      ...body,
      writeUser: body.writeUser === undefined ? undefined : body.writeUser,
      writePassword: body.writePassword === undefined ? undefined : body.writePassword,
      allowedSchemas: body.allowedSchemas === undefined ? undefined : body.allowedSchemas?.length ? body.allowedSchemas : null,
    });
    invalidateCatalog(id);
    closePools(id);
    await invalidateLakeTables(existing);
    await invalidateLakeTables(updated!);
    if (replacesFile) await deleteStoredFileIfUnused(existing.host);
    const status = await cached.revalidate(connectionStatusKey(id), () => testConnection(updated!), {
      ttl: connectionStatusTtl,
    });
    return ok({ ...redact(updated!), status });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    await permission.admin();
    const { id } = await params;
    const existing = await getConnection(id);
    await deleteConnection(id);
    invalidateCatalog(id);
    closePools(id);
    await cached.invalidate(connectionStatusKey(id));
    if (existing?.engine === "duckdb") {
      await deleteStoredFileIfUnused(existing.host);
      await removeFileCaches(id);
      await invalidateLakeTables(existing);
    }
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
