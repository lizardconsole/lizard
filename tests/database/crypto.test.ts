import { describe, it, expect, vi } from "vitest";

process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { encrypt, decrypt, isEncrypted, isEncryptionEnabled } = await import("@/lib/crypto");

describe("secret encryption", () => {
  it("round-trips a password", () => {
    const secret = "s3cr3t-p@ssw0rd";
    const stored = encrypt(secret);
    expect(stored).not.toBe(secret);
    expect(String(stored)).not.toContain(secret);
    expect(decrypt(stored)).toBe(secret);
  });

  it("marks what it produces, so stored values are self-describing", () => {
    expect(isEncrypted(String(encrypt("x")))).toBe(true);
    expect(isEncrypted("plain-password")).toBe(false);
    expect(isEncryptionEnabled()).toBe(true);
  });

  it("produces different ciphertext each time", () => {
    expect(encrypt("same")).not.toBe(encrypt("same"));
  });

  it("passes plaintext written before encryption straight through", () => {
    expect(decrypt("legacy-plaintext")).toBe("legacy-plaintext");
  });

  it("leaves empty and absent passwords alone", () => {
    expect(encrypt("")).toBe("");
    expect(encrypt(null)).toBeNull();
    expect(encrypt(undefined)).toBeUndefined();
    expect(decrypt("")).toBe("");
    expect(decrypt(null)).toBeNull();
    expect(decrypt(undefined)).toBeUndefined();
    expect(isEncrypted("")).toBe(false);
  });

  it("handles unicode and long values", () => {
    const secret = "pässwörd-🔐-" + "x".repeat(500);
    expect(decrypt(encrypt(secret))).toBe(secret);
  });

  it("rejects tampered ciphertext rather than returning garbage", () => {
    const stored = String(encrypt("original"));
    const body = stored.slice("enc:v1:".length);
    const bytes = Buffer.from(body, "base64");
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    expect(() => decrypt("enc:v1:" + bytes.toString("base64"))).toThrow(/could not decrypt/i);
  });

  it("rejects ciphertext from a different key", async () => {
    const stored = String(encrypt("original"));
    process.env.LIZARD_ENCRYPTION_KEY = "a-completely-different-key";
    vi.resetModules();
    const other = await import("@/lib/crypto");
    expect(() => other.decrypt(stored)).toThrow(/could not decrypt/i);
    process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";
    vi.resetModules();
  });
});
