export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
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

    const { env } = await import("@/config");
    const adminPassword = env("LIZARD_ADMIN_PASSWORD");
    if (adminPassword) {
      const { userCount, createUser } = await import("@/lib/auth/store");
      if (userCount() === 0) {
        const email = env.str("LIZARD_ADMIN_EMAIL", "admin@lizard.local");
        createUser({ email, password: adminPassword, name: "Admin", role: "admin" });
      }
    }

    try {
      pruneAudit();
    } catch {}

    try {
      pruneExportJobs();
    } catch {}
  }
}
