import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { range } from "@/lib/utils";
import type { User } from "@/lib/auth/store";
import type { SchemaDetail, TableInfo } from "@/lib/types";
import type { ConnectionOption } from "@/lib/metadata/connection";

process.env.LIZARD_TABLE_SSR_MAX_COLUMNS = "3";
process.env.LIZARD_TABLE_SSR_TIMEOUT_MS = "50";

vi.mock("@/lib/introspect/schema-detail", () => ({ loadSchemaDetail: vi.fn() }));
vi.mock("@/lib/auth/connection-option", () => ({ loadConnectionOption: vi.fn() }));

const { loadSchemaDetail } = await import("@/lib/introspect/schema-detail");
const { loadConnectionOption } = await import("@/lib/auth/connection-option");
const { hydrateTable } = await import("@/app/(app)/browse/[connection]/[table]/hydrate-table");
const { connectionByNameKey, schemaMetaKey } = await import("@/lib/query-keys");

const user = { id: "u1" } as User;
const option: ConnectionOption = {
  id: "c1",
  name: "main",
  label: "Main",
  engine: "postgres",
  database: "app",
  tags: [],
  canWrite: true,
  hasSchemas: true,
};

function detail(columnCount: number): SchemaDetail {
  const columns = range(0, columnCount).map((i) => ({ name: `c${i}` }));
  return {
    name: "public",
    tables: [{ name: "orders", columns } as unknown as TableInfo],
    virtualFks: [],
    tableOverrides: [],
    columnOverrides: [],
  } as SchemaDetail;
}

describe("hydrateTable", () => {
  beforeEach(() => {
    vi.mocked(loadConnectionOption).mockResolvedValue(option);
    vi.mocked(loadSchemaDetail).mockResolvedValue(detail(2));
  });

  it("seeds the connection and the schema under the keys the client reads", async () => {
    const qc = new QueryClient();
    await hydrateTable(qc, user, "main", "public");

    expect(qc.getQueryData(connectionByNameKey("main"))).toEqual(option);
    expect(qc.getQueryData(schemaMetaKey("main", "public"))).toEqual(detail(2));
  });

  it("uses an undefined schema key when the url has no schema", async () => {
    const qc = new QueryClient();
    await hydrateTable(qc, user, "main", undefined);

    expect(qc.getQueryData(schemaMetaKey("main", undefined))).toBeDefined();
    expect(vi.mocked(loadSchemaDetail)).toHaveBeenCalledWith(user, "main", null);
  });

  it("skips schemas with too many columns", async () => {
    vi.mocked(loadSchemaDetail).mockResolvedValue(detail(4));
    const qc = new QueryClient();
    await hydrateTable(qc, user, "main", "public");

    expect(qc.getQueryData(schemaMetaKey("main", "public"))).toBeUndefined();
    expect(qc.getQueryData(connectionByNameKey("main"))).toEqual(option);
  });

  it("still seeds the connection when the schema takes longer than the timeout", async () => {
    vi.mocked(loadSchemaDetail).mockReturnValue(new Promise(() => {}));
    const qc = new QueryClient();
    await hydrateTable(qc, user, "main", "public");

    expect(qc.getQueryData(schemaMetaKey("main", "public"))).toBeUndefined();
    expect(qc.getQueryData(connectionByNameKey("main"))).toEqual(option);
  });

  it("still seeds the connection when the schema fails to load", async () => {
    vi.mocked(loadSchemaDetail).mockRejectedValue(new Error("db down"));
    const qc = new QueryClient();
    await hydrateTable(qc, user, "main", "public");

    expect(qc.getQueryData(schemaMetaKey("main", "public"))).toBeUndefined();
    expect(qc.getQueryData(connectionByNameKey("main"))).toEqual(option);
  });

  it("still seeds the schema when the connection is not visible to the user", async () => {
    vi.mocked(loadConnectionOption).mockResolvedValue(null);
    const qc = new QueryClient();
    await hydrateTable(qc, user, "main", "public");

    expect(qc.getQueryData(connectionByNameKey("main"))).toBeUndefined();
    expect(qc.getQueryData(schemaMetaKey("main", "public"))).toEqual(detail(2));
  });

  it("loads both with the decoded name but keys the cache by the raw one", async () => {
    const qc = new QueryClient();
    await hydrateTable(qc, user, "my%20db", undefined);

    expect(vi.mocked(loadConnectionOption)).toHaveBeenCalledWith(user, "my db");
    expect(vi.mocked(loadSchemaDetail)).toHaveBeenCalledWith(user, "my db", null);
    expect(qc.getQueryData(connectionByNameKey("my%20db"))).toEqual(option);
  });
});
