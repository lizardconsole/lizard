import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import {
  listTableOverrides,
  listColumnOverrides,
  setTableOverride,
  setColumnOverride,
  deleteColumnOverride,
} from "@/lib/metadata/store";
import { requireUser, requireConnectionAccess } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import { invalidateSearchTargets } from "@/lib/data/global-search";

const tableOverrideSchema = z.object({
  kind: z.literal("table"),
  connectionId: z.string(),
  schema: z.string(),
  table: z.string(),
  hidden: z.boolean().default(false),
  displayColumn: z.string().nullable().default(null),
  label: z.string().nullable().default(null),
  note: z.string().nullable().default(null),
  primaryKey: z.array(z.string()).nullable().default(null),
  searchable: z.boolean().default(false),
  defaultSort: z.string().nullable().default(null),
  defaultSortDir: z.enum(["asc", "desc"]).nullable().default(null),
  tags: z.array(z.string()).default([]),
});

const columnOverrideSchema = z.object({
  kind: z.literal("column"),
  connectionId: z.string(),
  schema: z.string(),
  table: z.string(),
  column: z.string(),
  label: z.string().nullable().default(null),
  widget: z.string().nullable().default(null),
  hidden: z.boolean().default(false),
  hiddenInGrid: z.boolean().default(false),
  showOnCard: z.boolean().default(false),
  readonly: z.boolean().default(false),
  redacted: z.boolean().default(false),
  sortOrder: z.number().nullable().default(null),
  help: z.string().nullable().default(null),
  options: z
    .array(z.union([z.string(), z.object({ name: z.string(), label: z.string() })]))
    .nullable()
    .default(null),
  extra: z.object({ virtual: z.boolean().default(false) }).default({ virtual: false }),
});

export async function GET() {
  try {
    const user = await requireUser();
    const readable = readableConnectionIds(user);
    const tables = listTableOverrides();
    const columns = listColumnOverrides();
    if (readable === "all") return ok({ tables, columns });
    return ok({
      tables: tables.filter((t) => readable.has(t.connectionId)),
      columns: columns.filter((c) => readable.has(c.connectionId)),
    });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const body = z.discriminatedUnion("kind", [tableOverrideSchema, columnOverrideSchema]).parse(await req.json());
    await requireConnectionAccess(body.connectionId, "write");
    if (body.kind === "table") {
      setTableOverride(body);
      invalidateSearchTargets();
    } else {
      setColumnOverride(body);
    }
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}

const deleteQuery = createSearchParams({
  connectionId: z.string().optional(),
  schema: z.string().optional(),
  table: z.string().optional(),
  column: z.string().optional(),
});

export async function DELETE(req: Request) {
  try {
    const query = deleteQuery(req);
    if (!query.connectionId || !query.schema || !query.table || !query.column) {
      return fail(new Error("connectionId, schema, table, and column are all required"));
    }
    await requireConnectionAccess(query.connectionId, "write");
    deleteColumnOverride(query.connectionId, query.schema, query.table, query.column);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
