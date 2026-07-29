// Next.js instrumentation hook — runs once when the server process boots,
// before any request is handled. Used to apply metadata store migrations
// up front instead of lazily on the first call to getDb().
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initMetadataDb, pruneAudit } = await import("@/lib/metadata/store");
    initMetadataDb();
    // Audit retention otherwise only advances as new entries arrive (see
    // maybePruneAudit), so a deployment that has been idle — or one that just
    // shipped a tighter policy — would sit over the limit until traffic
    // resumed. This is also where the one expensive prune lands on an
    // already-large log: at boot, rather than inside somebody's request.
    try {
      pruneAudit();
    } catch {
      // Never block startup on housekeeping.
    }
  }
}
