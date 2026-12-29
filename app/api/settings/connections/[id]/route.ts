import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { deleteConnection, getConnection, updateConnection } from "@/lib/metadata/store";
import { allowedSchemaList, connectionBaseSchema, redact } from "@/lib/connections-shared";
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

const getRouteParams = createParams({ id: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { id }) {
  await permission("session");
  const user = await permission.connection(id, "read");
  const conn = await getConnection(id);
  abort.assert(conn, "Connection not found");
  const managed = await permission.managed(user);
  return { ...redact(conn), managed: managed === "all" || managed.has(conn.id) };
});

const getBody = createBody(connectionBaseSchema.partial());

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { id }) {
  await permission.admin();
  const existing = await getConnection(id);
  abort.assert(existing, "Connection not found");
  const isFile = existing.engine === "duckdb";
  if (!isFile && body.engine === "duckdb") {
    abort.badRequest("A database connection can't be turned into a file connection — add a new file connection instead");
  }
  const fromStorage = isFile && storageConnectionFormat(existing.host) !== null;
  if (isFile) delete body.engine;
  if (isFile && !fromStorage) delete body.database;
  const replacesFile = isFile && body.host !== undefined && body.host !== existing.host;
  if (isFile && !replacesFile) delete body.host;
  if (replacesFile && fromStorage !== (storageConnectionFormat(body.host!) !== null)) {
    abort.badRequest("A file connection and a storage connection can't be swapped — add a new connection instead");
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
    allowedSchemas: body.allowedSchemas === undefined ? undefined : allowedSchemaList(body.allowedSchemas),
  });
  invalidateCatalog(id);
  closePools(id);
  await invalidateLakeTables(existing);
  await invalidateLakeTables(updated!);
  if (replacesFile) await deleteStoredFileIfUnused(existing.host);
  const status = await cached.revalidate(connectionStatusKey(id), () => testConnection(updated!), {
    ttl: connectionStatusTtl,
  });
  return { ...redact(updated!), status };
});

export const DELETE = handler(getRouteParams, async function DELETE(_req, { id }) {
  await permission.admin();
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
  return { deleted: true };
});
