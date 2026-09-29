import { describe, it, expect, beforeAll } from "vitest";
import type { ConnectionInput } from "@/lib/types";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("secrets");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");

function connection(name: string, over: Partial<ConnectionInput> = {}): ConnectionInput {
  return {
    name,
    engine: "postgres",
    host: "localhost",
    port: 5432,
    database: "d",
    readUser: "reader",
    readPassword: "read-secret",
    writeUser: "writer",
    writePassword: "write-secret",
    ssl: false,
    allowedSchemas: null,
    options: null,
    disabled: false,
    ...over,
  };
}

async function stored(id: string): Promise<{ read_password: string; write_password: string | null }> {
  return (await store
    .statement("SELECT read_password, write_password FROM connections WHERE id = ?")
    .get<{ read_password: string; write_password: string | null }>(id))!;
}

describe("connection passwords at rest", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("writes ciphertext but hands back the password", async () => {
    const c = await store.addConnection(connection("enc-a"));
    const raw = await stored(c.id);
    expect(raw.read_password).not.toContain("read-secret");
    expect(raw.read_password.startsWith("enc:v1:")).toBe(true);
    expect(raw.write_password?.startsWith("enc:v1:")).toBe(true);

    expect((await store.getConnection(c.id))?.readPassword).toBe("read-secret");
    expect((await store.getConnection("enc-a"))?.writePassword).toBe("write-secret");
    expect((await store.listConnections()).find((x) => x.id === c.id)?.readPassword).toBe("read-secret");
    await store.deleteConnection(c.id);
  });

  it("keeps a passwordless database working", async () => {
    const c = await store.addConnection(connection("enc-trust", { readPassword: "", writePassword: null }));
    const raw = await stored(c.id);
    expect(raw.read_password).toBe("");
    expect(raw.write_password).toBeNull();
    expect((await store.getConnection(c.id))?.readPassword).toBe("");
    expect((await store.getConnection(c.id))?.writePassword).toBeNull();
    await store.deleteConnection(c.id);
  });

  it("re-encrypts on update, and leaves an untouched password intact", async () => {
    const c = await store.addConnection(connection("enc-b"));
    const before = (await stored(c.id)).read_password;

    await store.updateConnection(c.id, { name: "enc-b2" });
    const after = (await stored(c.id)).read_password;
    expect(after).not.toBe(before);
    expect((await store.getConnection(c.id))?.readPassword).toBe("read-secret");

    await store.updateConnection(c.id, { readPassword: "rotated" });
    expect((await stored(c.id)).read_password.startsWith("enc:v1:")).toBe(true);
    expect((await store.getConnection(c.id))?.readPassword).toBe("rotated");
    await store.deleteConnection(c.id);
  });

  it("reads a row written before encryption, and upgrades it on the next save", async () => {
    const c = await store.addConnection(connection("enc-legacy"));
    await store.statement("UPDATE connections SET read_password = ? WHERE id = ?").run("old-plaintext", c.id);
    store.resetMetadataCaches();

    expect((await store.getConnection(c.id))?.readPassword).toBe("old-plaintext");

    await store.updateConnection(c.id, { name: "enc-legacy2" });
    expect((await stored(c.id)).read_password.startsWith("enc:v1:")).toBe(true);
    expect((await store.getConnection(c.id))?.readPassword).toBe("old-plaintext");
    await store.deleteConnection(c.id);
  });
});
