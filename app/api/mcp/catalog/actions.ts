import type { ConnectionsParams, DBMLParams } from "./tool";
import Papa from "papaparse";
import { PAGE_MAX_SIZE } from "@/config";
import { assertScopeIntrospectable } from "@/app/api/ai/catalog-text";
import { searchTableOrColumn } from "@/app/api/ai/tools/search-table-or-column";
import { getCatalog } from "@/lib/introspect/catalog";
import { schema2prompt } from "@/lib/introspect/dbml";
import { listConnectionOptions } from "@/lib/metadata/connection";
import { requireConnections } from "../access";
import type { ActionContext } from "../tool-result";

export async function listConnections({ q }: ConnectionsParams, { user }: ActionContext): Promise<string> {
  const { rows, total } = await listConnectionOptions({ user, q, tags: [], limit: PAGE_MAX_SIZE });
  const csv = Papa.unparse(rows, { columns: ["id", "name", "label", "engine"], newline: "\n" });
  if (total <= rows.length) return csv;
  return `${csv}\n\nShowing ${rows.length} of ${total}. Send q to narrow the list.`;
}

export async function getDBML({ connections: names, keywords }: DBMLParams, { user, signal }: ActionContext): Promise<string> {
  const connections = (await requireConnections(user, names)).map((c) => c.name);
  const catalog = await getCatalog({ scope: connections, signal });
  assertScopeIntrospectable(catalog, connections);
  const { text } = await searchTableOrColumn(catalog, keywords, { connections, charBudget: Infinity });
  return schema2prompt(text);
}
