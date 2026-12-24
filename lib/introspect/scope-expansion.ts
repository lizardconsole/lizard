import { getConnection } from "@/lib/metadata/store";
import { catalogIndex, findTableIn } from "@/lib/introspect/catalog-index";
import { connectionToDBML, isMultiConnectionDBML } from "@/lib/introspect/dbml";
import type { Catalog, ConnectionCatalog, ConnectionConfig, SchemaTable } from "@/lib/types";
import type { FoundTable } from "@/app/api/ai/catalog-text";
import type { TableRef } from "@/app/api/ai/tools/describe-table";
import { qualifiedName } from "@/lib/utils";

interface ResolvedTable {
  connection: string;
  table: SchemaTable;
}

export interface ScopeOptions {
  autoDetectRelations?: boolean;
}

export class OnDemandCatalog {
  readonly initialScope: string[];
  readonly autoDetectRelations: boolean;

  catalog: Catalog;

  constructor(catalog: Catalog, initialScope: string[], options: ScopeOptions = {}) {
    this.catalog = { ...catalog, connections: [...catalog.connections] };
    this.initialScope = initialScope;
    this.autoDetectRelations = options.autoDetectRelations ?? false;
  }

  async allInScopeConnections(): Promise<string[]> {
    const names = new Set<string>();
    for (const s of this.initialScope) {
      const conn = await getConnection(s);
      if (conn) names.add(conn.name);
      names.add(s);
    }
    return [...names];
  }

  getConnectionCatalog(idOrName: string): ConnectionCatalog | undefined {
    const idx = catalogIndex(this.catalog);
    return idx.byName.get(idOrName) ?? (idx.nameById.has(idOrName) ? idx.byName.get(idx.nameById.get(idOrName)!) : undefined);
  }

  async findTable(connection: string, schema: string | null, table: string): Promise<FoundTable | null> {
    const conn = this.getConnectionCatalog(connection);
    if (!conn) return null;
    const t = findTableIn(conn, schema, table);
    return t ? { conn, table: t } : null;
  }

  async resolveScopedConnection(connectionName: string): Promise<ConnectionConfig> {
    const conn = await getConnection(connectionName);
    if (!conn || conn.disabled) {
      throw new Error(`Connection "${connectionName}" is disabled or not found.`);
    }
    const idx = catalogIndex(this.catalog);
    if (!idx.byName.has(conn.name) && !idx.nameById.has(conn.id)) {
      throw new Error(`Connection "${connectionName}" is not in scope for this query.`);
    }
    return conn;
  }

  async describeTable(tables: TableRef[]): Promise<string> {
    const resolved: ResolvedTable[] = [];
    const missing: string[] = [];

    for (const { connection, schema, table } of tables) {
      const found = await this.findTable(connection, schema, table);
      if (!found) {
        missing.push(
          this.getConnectionCatalog(connection)
            ? `// no such table: ${qualifiedName(connection, schema, table)}`
            : `// connection "${connection}" is not in the selected scope — select it to query it`,
        );
        continue;
      }
      resolved.push({ connection: found.conn.connectionName, table: found.table });
    }

    const blocks = Map.groupBy(resolved, (r) => r.connection)
      .entries()
      .map(([connection, group]) =>
        connectionToDBML(this.getConnectionCatalog(connection)!, {
          tables: group.map((r) => r.table),
          qualified: isMultiConnectionDBML(this.catalog),
        }),
      )
      .toArray();

    return [...blocks, ...missing].join("\n\n");
  }
}
