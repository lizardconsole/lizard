export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (!process.env.LIZARD_ENCRYPTION_KEY) {
      throw new Error(
        "LIZARD_ENCRYPTION_KEY is not set. It encrypts stored database passwords at rest and is required to start.\n" +
          "Generate one with:  openssl rand -base64 32\n" +
          "Keep it with the rest of your deployment secrets — losing it means every connection password must be re-entered.",
      );
    }

    const { logger } = await import("@/lib/logger");

    const { authSettings } = await import("@/config/auth");
    const auth = authSettings();
    logger.info({ mode: auth.mode, provider: auth.sso?.issuer.host }, "Authentication");

    const { llmSettings: llm } = await import("@/config/ai");
    logger.info(
      llm
        ? { provider: llm.provider, api: llm.api, model: llm.model, endpoint: llm.baseURL, apiKey: llm.apiKey ? "*****" : undefined }
        : { enabled: false },
      "LLM",
    );

    const { DUCKDB_TARGET, DUCKDB_TARGET_LABEL, verifyDuckDBServer } = await import("@/lib/federation/duckdb-runtime");
    await verifyDuckDBServer();
    logger.info({ mode: DUCKDB_TARGET.kind, url: DUCKDB_TARGET_LABEL }, "DuckDB engine");

    const { initMetadataDb } = await import("@/lib/metadata/store");
    const { pruneAudit, logAudit } = await import("@/lib/metadata/audit");
    const { onShutdown } = await import("@/lib/shutdown");
    onShutdown(logAudit.flush);
    await initMetadataDb();

    const { env } = await import("@/config");
    const adminPassword = env("LIZARD_ADMIN_PASSWORD");
    if (adminPassword) {
      const email = env.str.lower("LIZARD_ADMIN_EMAIL", "admin@lizard.local");
      const { ensureEnvAdmin } = await import("@/lib/metadata/admin");
      const outcome = await ensureEnvAdmin(email, adminPassword);
      if (outcome !== "unchanged") logger.warn({ email, outcome }, "admin account set from LIZARD_ADMIN_PASSWORD");
    }

    try {
      await pruneAudit();
    } catch {}
  }
}
