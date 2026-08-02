// Encryption at rest for the credentials Lizard stores.
//
// Connection passwords cannot be hashed the way user passwords are (see
// lib/auth/store.ts): Lizard has to replay them to open a connection, so it
// needs them back in plaintext. That makes this encryption with a key the
// process holds, and the only question worth asking is what it defends against.
//
// It defends against the file escaping: a backup, a volume snapshot, a copy of
// `data/` pulled for debugging, or anyone with read access to the disk but not
// to the process environment. It does *not* defend against a compromised host
// or code execution inside the app — either of those can read the key or ask
// the app to decrypt. That's a real but bounded win, and it's worth having
// because the blast radius of this one file is every database in the fleet.
//
// The key is *required*: the server refuses to start without one (see
// instrumentation.ts). Storing credentials to an entire fleet in the clear is a
// decision that should be made deliberately, not arrived at by omission and
// discovered from a backup.
import { env } from "./env";

/**
 * Any non-empty string; a 32-byte key is derived from it (see lib/crypto.ts),
 * so it can be a passphrase or generated material — `openssl rand -base64 32`.
 *
 * Losing it means every stored password becomes undecryptable and has to be
 * re-entered. Back it up wherever the rest of the deployment's secrets live.
 */
export const ENCRYPTION_KEY = env("LIZARD_ENCRYPTION_KEY");
