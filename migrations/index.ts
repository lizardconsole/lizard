import { Migrator } from "kysely/migration";
import { METADATA_SCHEMA, metaDb } from "@/lib/metadata/db";
import { MIGRATIONS } from "./list";

export async function runMigrations(): Promise<void> {
  const migrator = new Migrator({
    db: metaDb(),
    provider: { getMigrations: async () => MIGRATIONS },
    ...(METADATA_SCHEMA && { migrationTableSchema: METADATA_SCHEMA }),
  });
  const { error, results } = await migrator.migrateToLatest();
  if (error) {
    const failed = results?.find((r) => r.status === "Error")?.migrationName;
    const what = failed ? `migration ${failed}` : "migrations";
    throw new Error(`Metadata ${what} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}
