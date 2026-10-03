import { getConnection } from "@/lib/metadata/store";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { catalogIndex, findTableIn } from "@/lib/introspect/catalog-index";
import { connectionToDbml } from "@/lib/introspect/dbml";
import type { Catalog, ConnectionCatalog, ConnectionConfig, TableInfo } from "@/lib/types";
import { AI_MAX_DYNAMIC_CROSS_DB_CONNECTIONS, AI_MAX_SCOPE_CONNECTIONS } from "@/config";
import type { FoundTable } from "@/app/api/ai/catalog-text";
import type { TableRef } from "@/app/api/ai/tools/describe-table";

interface ResolvedTable {
  connection: string;
  table: TableInfo;
}

export interface ScopeExpansionOptions {
  expandScope?: boolean;
  autoDetectRelations?: boolean;
  maxDynamicConnections?: number;
}

export class OnDemandCatalog {
  readonly initialScope: string[];
  readonly dynamicConnections = new Set<string>();
  readonly expandScope: boolean;
  readonly autoDetectRelations: boolean;
  readonly maxDynamicConnections: number;

  catalog: Catalog;

  constructor(catalog: Catalog, initialScope: string[], options: ScopeExpansionOptions = {}) {
    this.catalog = { ...catalog, connections: [...catalog.connections] };
    this.initialScope = initialScope;
    this.expandScope = options.expandScope ?? false;
    this.autoDetectRelations = options.autoDetectRelations ?? false;
    this.maxDynamicConnections = options.maxDynamicConnections ?? AI_MAX_DYNAMIC_CROSS_DB_CONNECTIONS;
  }

  async allInScopeConnections(): Promise<string[]> {
    const names = new Set<string>();
    for (const s of this.initialScope) {
      const conn = await getConnection(s);
      if (conn) names.add(conn.name);
      names.add(s);
    }
    for (const d of this.dynamicConnections) {
      const conn = await getConnection(d);
      if (conn) names.add(conn.name);
      names.add(d);
    }
    return [...names];
  }

  getConnectionCatalog(idOrName: string): ConnectionCatalog | undefined {
    const idx = catalogIndex(this.catalog);
    return (
      idx.byName.get(idOrName) ??
      (idx.nameById.has(idOrName) ? idx.byName.get(idx.nameById.get(idOrName)!) : undefined) ??
      idx.byName.get(idOrName.toLowerCase())
    );
  }

  async canAccessConnection(connectionName: string): Promise<boolean> {
    const existing = this.getConnectionCatalog(connectionName);
    if (existing) return true;

    if (!this.expandScope || this.autoDetectRelations) {
      return false;
    }

    if (this.dynamicConnections.size >= this.maxDynamicConnections || this.catalog.connections.length >= AI_MAX_SCOPE_CONNECTIONS) {
      return false;
    }

    const conn = await getConnection(connectionName);
    if (!conn || conn.disabled) return false;

    const loadedConnectionIds = new Set([
      ...this.catalog.connections.map((c) => c.connectionId),
      ...this.catalog.connections.map((c) => c.connectionName),
      ...this.catalog.connections.map((c) => c.connectionName.toLowerCase()),
    ]);
    const targetIds = new Set([conn.id, conn.name, conn.name.toLowerCase()]);
    for (const v of this.catalog.virtualFks) {
      const vFromConn = await getConnection(v.fromConnection);
      const vToConn = await getConnection(v.toConnection);
      const fromIds = [v.fromConnection, vFromConn?.id, vFromConn?.name, vFromConn?.name.toLowerCase()].filter(Boolean) as string[];
      const toIds = [v.toConnection, vToConn?.id, vToConn?.name, vToConn?.name.toLowerCase()].filter(Boolean) as string[];
      const fromLoaded = fromIds.some((id) => loadedConnectionIds.has(id));
      const toLoaded = toIds.some((id) => loadedConnectionIds.has(id));
      const fromTarget = fromIds.some((id) => targetIds.has(id));
      const toTarget = toIds.some((id) => targetIds.has(id));
      if ((fromLoaded && toTarget) || (toLoaded && fromTarget)) return true;
    }
    return false;
  }

  async ensureConnection(connectionName: string): Promise<ConnectionCatalog | null> {
    const existing = this.getConnectionCatalog(connectionName);
    if (existing) return existing;

    if (!(await this.canAccessConnection(connectionName))) {
      return null;
    }

    const conn = await getConnection(connectionName);
    if (!conn || conn.disabled) return null;

    const connCatalog = await getConnectionCatalog(conn);
    const connEntry: ConnectionCatalog = {
      ...connCatalog,
      tags: conn.tags ?? [],
      description: conn.description ?? null,
    };
    this.catalog = {
      ...this.catalog,
      connections: [...this.catalog.connections, connEntry],
    };
    this.dynamicConnections.add(conn.name);

    return connEntry;
  }

  async findTable(connection: string, schema: string, table: string): Promise<FoundTable | null> {
    let conn = this.getConnectionCatalog(connection);
    if (!conn) {
      conn = (await this.ensureConnection(connection)) ?? undefined;
    }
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
    if (!idx.byName.has(conn.name) && !idx.nameById.has(conn.id) && !idx.byName.has(conn.name.toLowerCase())) {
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
        if (!this.expandScope && !this.initialScope.includes(connection)) {
          missing.push(`// connection "${connection}" is outside of scope (enable expand scope to query cross-database)`);
        } else {
          missing.push(`// no such table: ${connection}.${schema}.${table}`);
        }
        continue;
      }
      resolved.push({ connection: found.conn.connectionName, table: found.table });
    }

    const blocks = Map.groupBy(resolved, (r) => r.connection)
      .entries()
      .map(([connection, group]) =>
        connectionToDbml(
          this.getConnectionCatalog(connection)!,
          group.map((r) => r.table),
        ),
      )
      .toArray();

    return [...blocks, ...missing].join("\n\n");
  }
}
