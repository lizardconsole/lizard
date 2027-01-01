import type { ConnectionsParams, DBMLParams } from "./tool";
import type { PagedRows } from "@/lib/types/route";
import { PAGE_MAX_SIZE } from "@/config";
import { assertScopeIntrospectable, connectionNameResolver } from "@/app/api/ai/catalog-text";
import { searchTableOrColumn } from "@/app/api/ai/tools/search-table-or-column";
import { getCatalog } from "@/lib/introspect/catalog";
import { catalogToDBML, dbml2prompt } from "@/lib/introspect/dbml";
import { listConnectionOptions, type ListedConnection } from "@/lib/metadata/connection";
import { requireConnections } from "../access";
import type { ActionContext } from "../tool-result";

type ConnectionSummary = Pick<ListedConnection, "id" | "name" | "label" | "engine">;

export async function listConnections({ q }: ConnectionsParams, { user }: ActionContext): Promise<PagedRows<ConnectionSummary>> {
  const { rows, total } = await listConnectionOptions({ user, q, tags: [], limit: PAGE_MAX_SIZE });
  return { rows: rows.map(({ id, name, label, engine }) => ({ id, name, label, engine })), total };
}

export async function getDBML({ connections: names, keywords }: DBMLParams, { user, signal }: ActionContext): Promise<string> {
  const connections = (await requireConnections(user, names)).map((c) => c.name);
  const catalog = await getCatalog({ connections, signal });
  assertScopeIntrospectable(catalog, connections);
  if (keywords.length === 0) {
    const resolveConnectionName = await connectionNameResolver(catalog);
    return dbml2prompt(catalogToDBML(catalog, { connections, resolveConnectionName }));
  }
  const { text } = await searchTableOrColumn(catalog, keywords, { connections, charBudget: Infinity });
  return dbml2prompt(text);
}
