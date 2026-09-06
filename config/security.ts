// Encryption key for connection credentials at rest — protects a copy of the
// data escaping (backup, volume snapshot, disk access), not a compromised host
// or code execution in the app itself. Required: the server refuses to start
// without one (see instrumentation.ts). Losing it makes every stored password
// undecryptable.
import { env } from "./env";

export const ENCRYPTION_KEY = env("LIZARD_ENCRYPTION_KEY");
