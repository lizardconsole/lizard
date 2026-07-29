// End-to-end for encryption at rest: what actually sits in the file, what the
// app gets back, and the two shapes that must keep working — a passwordless
// database, and rows written before encryption was switched on.
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectionInput } from "@/lib/types";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-secrets-")), "meta.sqlite");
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

// Straight past the store, to see what is really on disk.
function stored(id: string): { read_password: string; write_password: string | null } {
  return store.getMetaDb().prepare("SELECT read_password, write_password FROM connections WHERE id = ?").get(id) as {
    read_password: string;
    write_password: string | null;
  };
}

describe("connection passwords at rest", () => {
  beforeAll(() => store.initMetadataDb());

  it("writes ciphertext but hands back the password", () => {
    const c = store.addConnection(connection("enc-a"));
    const raw = stored(c.id);
    expect(raw.read_password).not.toContain("read-secret");
    expect(raw.read_password.startsWith("enc:v1:")).toBe(true);
    expect(raw.write_password?.startsWith("enc:v1:")).toBe(true);

    // Everything that opens a connection reads through the store, so it must
    // come back usable.
    expect(store.getConnection(c.id)?.readPassword).toBe("read-secret");
    expect(store.getConnection("enc-a")?.writePassword).toBe("write-secret");
    expect(store.listConnections().find((x) => x.id === c.id)?.readPassword).toBe("read-secret");
    store.deleteConnection(c.id);
  });

  it("keeps a passwordless database working", () => {
    // Trust auth: no password to protect, so nothing is encrypted and the empty
    // value survives the round trip rather than becoming a ciphertext blob.
    const c = store.addConnection(connection("enc-trust", { readPassword: "", writePassword: null }));
    const raw = stored(c.id);
    expect(raw.read_password).toBe("");
    expect(raw.write_password).toBeNull();
    expect(store.getConnection(c.id)?.readPassword).toBe("");
    expect(store.getConnection(c.id)?.writePassword).toBeNull();
    store.deleteConnection(c.id);
  });

  it("re-encrypts on update, and leaves an untouched password intact", () => {
    const c = store.addConnection(connection("enc-b"));
    const before = stored(c.id).read_password;

    // A rename doesn't send passwords; the store re-encrypts what it read back,
    // so the value must survive — with fresh ciphertext, since the IV changes.
    store.updateConnection(c.id, { name: "enc-b2" });
    const after = stored(c.id).read_password;
    expect(after).not.toBe(before);
    expect(store.getConnection(c.id)?.readPassword).toBe("read-secret");

    store.updateConnection(c.id, { readPassword: "rotated" });
    expect(stored(c.id).read_password.startsWith("enc:v1:")).toBe(true);
    expect(store.getConnection(c.id)?.readPassword).toBe("rotated");
    store.deleteConnection(c.id);
  });

  it("reads a row written before encryption, and upgrades it on the next save", () => {
    const c = store.addConnection(connection("enc-legacy"));
    // Simulate a pre-encryption row.
    store.getMetaDb().prepare("UPDATE connections SET read_password = ? WHERE id = ?").run("old-plaintext", c.id);
    store.resetMetadataCaches();

    expect(store.getConnection(c.id)?.readPassword).toBe("old-plaintext");

    store.updateConnection(c.id, { name: "enc-legacy2" });
    expect(stored(c.id).read_password.startsWith("enc:v1:")).toBe(true);
    expect(store.getConnection(c.id)?.readPassword).toBe("old-plaintext");
    store.deleteConnection(c.id);
  });
});
