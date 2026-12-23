import { z } from "zod";
import { handler, abort, createBody, createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import {
  deleteColumnOverride,
  getColumnOverrideById,
  listColumnOverridesForConnection,
  listTableOverridesForConnection,
  setColumnOverride,
  setTableOverride,
} from "@/lib/metadata/store";
import { invalidateSearchTargets } from "@/lib/data/global-search";
import type { ConnectionOverrides } from "@/lib/types";

const getSearch = createSearchParams({ connectionId: z.string().min(1) });

export const GET = handler(getSearch, async function GET(_req, { connectionId }): Promise<ConnectionOverrides> {
  await permission.connection(connectionId, "read");
  const [tables, columns] = await Promise.all([
    listTableOverridesForConnection(connectionId),
    listColumnOverridesForConnection(connectionId),
  ]);
  return { tables, columns };
});

const tableOverrideSchema = z.object({
  kind: z.literal("table"),
  connectionId: z.string(),
  schema: z.string().nullable().default(null),
  table: z.string(),
  hidden: z.boolean().default(false),
  displayColumn: z.string().nullable().default(null),
  label: z.string().nullable().default(null),
  note: z.string().nullable().default(null),
  primaryKey: z.array(z.string()).nullable().default(null),
  searchable: z.boolean().default(true),
  defaultSort: z.string().nullable().default(null),
  defaultSortDir: z.enum(["asc", "desc"]).nullable().default(null),
  tags: z.array(z.string()).default([]),
});

const columnOverrideSchema = z.object({
  kind: z.literal("column"),
  id: z.uuid(),
  connectionId: z.string(),
  schema: z.string().nullable().default(null),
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

const getBody = createBody(z.discriminatedUnion("kind", [tableOverrideSchema, columnOverrideSchema]));

export const POST = handler(getBody, async function POST(_req, body) {
  await permission.metadata(body.connectionId);
  if (body.kind === "table") {
    await setTableOverride(body);
    invalidateSearchTargets();
  } else {
    await setColumnOverride(body);
  }
  return { saved: true };
});

const deleteSearch = createSearchParams({ ids: z.array(z.uuid()).default([]) });

export const DELETE = handler(deleteSearch, async function DELETE(_req, { ids }) {
  if (ids.length === 0) abort.badRequest("ids is required");
  const rows = (await Promise.all(ids.map((id) => getColumnOverrideById(id)))).filter((r) => r !== undefined);
  const connectionIds = new Set(rows.map((r) => r.connectionId));
  await Promise.all([...connectionIds].map((connectionId) => permission.metadata(connectionId)));
  await deleteColumnOverride(ids);
  return { deleted: true };
});
