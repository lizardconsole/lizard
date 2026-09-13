import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { ENCRYPTION_KEY } from "@/config";

const PREFIX = "enc:v1:";

const IV_BYTES = 12;
const TAG_BYTES = 16;

const KEY_SALT = "lizard.connection-secrets.v1";

let cachedKey: Buffer | null = null;

function key(): Buffer {
  if (!cachedKey) {
    if (!ENCRYPTION_KEY) {
      throw new Error("LIZARD_ENCRYPTION_KEY is not set — it is required to read or write connection passwords.");
    }
    cachedKey = scryptSync(ENCRYPTION_KEY, KEY_SALT, 32);
  }
  return cachedKey;
}

export function isEncryptionEnabled(): boolean {
  return !!ENCRYPTION_KEY;
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encrypt<T extends string | null | undefined>(value: T): T | string {
  if (!value) return value;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

export function decrypt<T extends string | null | undefined>(value: T): T | string {
  if (!value || !isEncrypted(value)) return value;
  const raw = Buffer.from(value.slice(PREFIX.length), "base64");
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error(
      "Could not decrypt a stored connection password. LIZARD_ENCRYPTION_KEY may have changed " +
        "since it was saved — restore the previous key, or re-enter the password.",
    );
  }
}
