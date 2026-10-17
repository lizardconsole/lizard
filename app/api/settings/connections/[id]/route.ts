import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { deleteConnection, getConnection, updateConnection } from "@/lib/metadata/store";
import { connectionBaseSchema, redact } from "@/lib/connections-shared";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { testConnection } from "@/app/api/database/postgres/pool";
import { closePools } from "@/app/api/database/pool/pools";
import { requireAdmin, requireConnectionAccess } from "@/lib/auth/session";
import { CrudError } from "@/lib/errors";
import { connectionFileExtension } from "@/lib/connection-files";
import { storageDisk } from "@/lib/storage";
import { logger } from "@/lib/logger";
import type { ConnectionConfig } from "@/lib/types";

type Params = ParamsProps<IdParams>;

async function assertReplacementFile(existing: ConnectionConfig, key: string): Promise<void> {
  if (connectionFileExtension(key) !== connectionFileExtension(existing.host)) {
    throw new CrudError("The replacement file must be the same type as the current one");
  }
  if (!(await storageDisk().exists(key))) throw new CrudError("The replacement file was not found in storage");
}

async function deleteReplacedFile(key: string): Promise<void> {
  try {
    await storageDisk().delete(key);
  } catch (err) {
    logger.warn({ err, key }, "failed to delete replaced connection file");
  }
}

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await requireConnectionAccess(id, "read");
    const conn = await getConnection(id);
    if (!conn) return fail(new Error("Connection not found"));
    return ok(redact(conn));
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const existing = await getConnection(id);
    if (!existing) return fail(new Error("Connection not found"));
    const body = connectionBaseSchema.partial().parse(await req.json());
    const replacesFile = existing.engine === "duckdb" && body.host !== undefined && body.host !== existing.host;
    if (replacesFile) await assertReplacementFile(existing, body.host!);
    const updated = await updateConnection(id, {
      ...body,
      writeUser: body.writeUser === undefined ? undefined : body.writeUser,
      writePassword: body.writePassword === undefined ? undefined : body.writePassword,
      allowedSchemas: body.allowedSchemas === undefined ? undefined : body.allowedSchemas?.length ? body.allowedSchemas : null,
    });
    invalidateCatalog(id);
    closePools(id);
    if (replacesFile) await deleteReplacedFile(existing.host);
    const status = await testConnection(updated!);
    return ok({ ...redact(updated!), status });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    await deleteConnection(id);
    invalidateCatalog(id);
    closePools(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
