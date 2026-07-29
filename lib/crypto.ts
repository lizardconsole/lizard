// Symmetric encryption for secrets Lizard must be able to read back — database
// connection passwords, which it replays on every connect. AES-256-GCM from
// node:crypto, no dependency added, matching the scrypt-over-a-library choice
// the auth layer already made.
//
// GCM rather than CBC so the ciphertext is authenticated: a value tampered with
// on disk fails to decrypt instead of silently yielding a different password.
//
// See config/security.ts for what this does and does not protect against.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { ENCRYPTION_KEY } from "@/config";

// Versioned, so stored values are self-describing: anything without the marker
// is plaintext written before encryption was switched on, and anything with it
// names the scheme that produced it. A future v2 can be introduced without
// guessing at what old rows contain.
const PREFIX = "enc:v1:";

const IV_BYTES = 12; // GCM's standard nonce length
const TAG_BYTES = 16;

// A fixed application salt. Per-install salting would be better in principle,
// but it would have to live next to the ciphertext it protects, and the input
// here is a deployment secret rather than a human-chosen password — the salt's
// usual job (making precomputation across installs worthless) matters far less
// than it does for a password database.
const KEY_SALT = "lizard.connection-secrets.v1";

let cachedKey: Buffer | null = null;

// Derived once: scrypt is deliberately slow, and this runs on every read of
// every connection.
//
// The key is guaranteed by then — the server refuses to start without it (see
// instrumentation.ts), so there is no "no key configured" mode to fall back to.
// Throwing here rather than degrading is the point: silently writing plaintext
// because a variable went missing is exactly the failure this is meant to
// prevent. The only callers that can reach it are scripts and tests, which get
// a clear message instead of a mystery.
function key(): Buffer {
  if (!cachedKey) {
    if (!ENCRYPTION_KEY) {
      throw new Error("LIZARD_ENCRYPTION_KEY is not set — it is required to read or write connection passwords.");
    }
    cachedKey = scryptSync(ENCRYPTION_KEY, KEY_SALT, 32);
  }
  return cachedKey;
}

/** Whether a key is configured. Used by the startup check in instrumentation.ts. */
export function isEncryptionEnabled(): boolean {
  return !!ENCRYPTION_KEY;
}

/** Whether a stored value is ciphertext this module produced. */
export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

/**
 * Encrypts a secret for storage.
 *
 * Empty and null pass through untouched. Both are real configurations here, not
 * oversights: a database using trust auth has no password at all, and a
 * connection registered read-only has no write password (see
 * lib/connections-shared.ts). Encrypting them would turn "there is no secret"
 * into a ciphertext blob that has to be decrypted to discover it means nothing,
 * and would break on any key change for a value that never needed protecting.
 */
export function encrypt<T extends string | null | undefined>(value: T): T | string {
  if (!value) return value;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  // iv || tag || ciphertext, one base64 blob — the fixed-width prefix makes
  // this trivial to split without a delimiter that could occur in the payload.
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

/**
 * Decrypts a stored secret. A value without the marker is returned as-is: rows
 * written before encryption was enabled stay readable, and get upgraded the
 * next time the connection is saved.
 *
 * Throws when the value *is* encrypted but can't be read — a missing or wrong
 * key, or tampered ciphertext. Failing loudly beats handing back something that
 * isn't the password, which would surface as a baffling auth error against the
 * target database instead.
 */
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
    // GCM's tag check failing means the key is wrong or the bytes changed.
    throw new Error(
      "Could not decrypt a stored connection password. LIZARD_ENCRYPTION_KEY may have changed " +
        "since it was saved — restore the previous key, or re-enter the password.",
    );
  }
}
