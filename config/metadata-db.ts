import { env } from "./env";

// Lizard's own metadata sqlite (data/lizard.sqlite) — not the external target
// connections config/database.ts covers.

// Whether declared foreign keys (currently just user_conn_prefs ->
// connections, ON DELETE CASCADE — see migrations/0025_user_conn_prefs.ts)
// are actually enforced. On by default; an operator can turn it off without
// waiting on a migration if an existing deployment's data turns out not to
// be clean. See lib/metadata/store.ts's getDb().
export const METADATA_FK_ENFORCEMENT = env.bool("LIZARD_METADATA_FK_ENFORCEMENT", true);
