import { describe, it, expect, beforeAll } from "vitest";
import type { ConnectionInput } from "@/lib/types";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("connection-options");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const connection = await import("@/lib/metadata/connection");
const { permission } = await import("@/lib/auth/permission");

function input(name: string): ConnectionInput {
  return {
    name,
    engine: "postgres",
    host: "localhost",
    port: 5432,
    database: "d",
    readUser: "u",
    readPassword: "p",
    writeUser: null,
    writePassword: null,
    ssl: false,
    allowedSchemas: null,
    options: null,
    disabled: false,
  };
}

describe("listConnectionOptions", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("lists only granted connections, with write access from the grant and the member's role", async () => {
    const writable = await store.addConnection(input("opt_writable"));
    const readOnly = await store.addConnection(input("opt_read_only"));
    await store.addConnection(input("opt_hidden"));

    const owner = await auth.createUser({ email: "opt-owner@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Options team" }, owner.id);
    await auth.setTeamGrant(team.id, writable.id, "write");
    await auth.setTeamGrant(team.id, readOnly.id, "read");

    const reader = await auth.createUser({ email: "opt-reader@corp.com", password: "pw12345678" });
    const editor = await auth.createUser({ email: "opt-editor@corp.com", password: "pw12345678" });
    await auth.addTeamMember(team.id, reader.id, "reader");
    await auth.addTeamMember(team.id, editor.id, "editor");

    async function listed(user: typeof reader): Promise<Record<string, boolean>> {
      const { rows, total } = await connection.listConnectionOptions({ user, q: "opt_", tags: [], limit: 50 });
      expect(total).toBe(rows.length);
      return Object.fromEntries(rows.map((r) => [r.name, r.actorCanWrite]));
    }

    expect(await listed(reader)).toEqual({ opt_writable: false, opt_read_only: false });
    expect(await listed(editor)).toEqual({ opt_writable: true, opt_read_only: false });

    for (const user of [reader, editor]) {
      for (const conn of [writable, readOnly]) {
        const row = (await connection.listConnectionOptions({ user, q: conn.name, tags: [], limit: 1 })).rows[0];
        expect(row?.actorCanWrite).toBe(await permission.can.write(user, conn.id));
      }
    }

    const admin = await createAdmin({ email: "opt-admin@corp.com", password: "pw12345678" });
    expect(await listed(admin)).toEqual({ opt_writable: true, opt_read_only: true, opt_hidden: true });
  });

  it("returns nothing for a user with no team, without loading every grant", async () => {
    const loner = await auth.createUser({ email: "opt-loner@corp.com", password: "pw12345678" });
    expect(await connection.listConnectionOptions({ user: loner, q: undefined, tags: [], limit: 50 })).toEqual({ rows: [], total: 0 });
  });

  it("finds a single option by id or by name, and skips disabled connections", async () => {
    const conn = await store.addConnection(input("opt_lookup"));
    expect((await connection.getConnectionOption(conn.id))?.name).toBe("opt_lookup");
    expect((await connection.getConnectionOption("opt_lookup"))?.id).toBe(conn.id);
    await store.updateConnection(conn.id, { disabled: true });
    expect(await connection.getConnectionOption("opt_lookup")).toBeNull();
  });
});
