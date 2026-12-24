export const ME_QUERY_KEY = ["me"] as const;

export const CONNECTIONS_QUERY_KEY = ["connections"] as const;

export const connectionListKey = (term: string, tags: string[], limit: number, engine: string | null = null, team: string | null = null) =>
  [...CONNECTIONS_QUERY_KEY, "list", term, tags.toSorted(), limit, engine, team] as const;

export const connectionByNameKey = (name: string) => [...CONNECTIONS_QUERY_KEY, "by-name", name] as const;

export const schemaMetaKey = (connection: string | undefined, schema: string | null) => ["schema-meta", connection, schema] as const;

export const tableDetailKey = (connection: string, schema: string | null, table: string) =>
  [...schemaMetaKey(connection, schema), "table", table] as const;

export const CONNECTION_TAGS_QUERY_KEY = ["connection-tags"] as const;

export const DASHBOARDS_QUERY_KEY = ["dashboards"] as const;

export const dashboardListKey = (
  q: string,
  limit: number | null,
  pinnedOnly: boolean,
  offset = 0,
  tags: string[] = [],
  owner = "",
  audience = "",
  connection = "",
  sort = "",
) => [...DASHBOARDS_QUERY_KEY, q, limit, pinnedOnly, offset, tags.toSorted().join(","), owner, audience, connection, sort] as const;

export const userPrefKey = (key: string) => ["userPref", key] as const;

export const userConnPrefKey = (connectionId: string, key: string) => ["userConnPref", connectionId, key] as const;
