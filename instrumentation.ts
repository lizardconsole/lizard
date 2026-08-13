// Next.js instrumentation hook — runs once when the server process boots,
// before any request is handled. Used to apply metadata store migrations
// up front instead of lazily on the first call to getDb().
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Refuse to start without an encryption key. Lizard holds the credentials
    // to every database in the fleet, so storing them in the clear has to be a
    // decision someone makes deliberately — not something discovered from a
    // leaked backup. Checked before anything opens the metadata file, so a
    // misconfigured deployment fails immediately and visibly.
    const { isEncryptionEnabled } = await import("@/lib/crypto");
    if (!isEncryptionEnabled()) {
      throw new Error(
        "LIZARD_ENCRYPTION_KEY is not set. It encrypts stored database passwords at rest and is required to start.\n" +
          "Generate one with:  openssl rand -base64 32\n" +
          "Keep it with the rest of your deployment secrets — losing it means every connection password must be re-entered.",
      );
    }

    const { initMetadataDb, pruneAudit, pruneExportJobs } = await import("@/lib/metadata/store");
    initMetadataDb();

    // Headless/deployment bootstrap: derive the initial admin from env vars
    // instead of requiring someone to click through /setup. Same guard as
    // that route (userCount() === 0) — it only ever creates the FIRST user,
    // so a stale LIZARD_ADMIN_PASSWORD left in the environment after setup
    // can't later escalate or reset anything.
    const { env } = await import("@/config");
    const adminPassword = env("LIZARD_ADMIN_PASSWORD");
    if (adminPassword) {
      const { userCount, createUser } = await import("@/lib/auth/store");
      if (userCount() === 0) {
        const email = env.str("LIZARD_ADMIN_EMAIL", "admin@lizard.local");
        createUser({ email, password: adminPassword, name: "Admin", role: "admin" });
      }
    }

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

    // Export job files otherwise only get reaped when a *new* export job is
    // created (see createExportJob's insert-time prune) — a deployment that
    // sat idle after its last export would leave a done-but-never-downloaded
    // file on disk past its TTL until someone exports again. Same boot-time
    // backstop as pruneAudit above.
    try {
      pruneExportJobs();
    } catch {
      // Never block startup on housekeeping.
    }
  }
}
