import { Migrator, type MigrationProvider, type MigratorProps } from "kysely/migration";
import { METADATA_SCHEMA, metaDb } from "@/lib/metadata/db";
import { MIGRATIONS } from "./list";

export async function runMigrations(): Promise<void> {
  const provider: MigrationProvider = { getMigrations: async () => MIGRATIONS };
  const props: MigratorProps = METADATA_SCHEMA
    ? { db: metaDb(), provider, migrationTableSchema: METADATA_SCHEMA }
    : { db: metaDb(), provider };
  const migrator = new Migrator(props);
  const { error, results } = await migrator.migrateToLatest();
  if (error) {
    const failed = results?.find((r) => r.status === "Error")?.migrationName;
    const what = failed ? `migration ${failed}` : "migrations";
    throw new Error(`Metadata ${what} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}
