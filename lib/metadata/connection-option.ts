// The connection shape the browser gets, and the one mapping that builds it.
//
// Shared by the list route, the by-name route, and the authenticated layout
// (which seeds the default page during its server render), so the field set
// and the write-permission rule are defined once. A second copy of the
// canWrite pairing below would be a permissions bug waiting to happen.
import type { ConnectionPickerRow } from "@/lib/metadata/store";
import type { DbEngine } from "@/lib/types";

export interface ConnectionOption {
  id: string;
  name: string;
  engine: DbEngine;
  database: string;
  tags: string[];
  /**
   * This user's effective write permission. Both halves matter: `readOnly` is
   * the connection's own capability (no write credentials — the pools refuse a
   * write role outright), canWrite is the actor's permission. An admin passes
   * canWrite for every connection, so without the readOnly half they would be
   * offered write affordances that die at the pool.
   */
  canWrite: boolean;
}

export function toConnectionOption(row: ConnectionPickerRow, actorCanWrite: boolean): ConnectionOption {
  return {
    id: row.id,
    name: row.name,
    engine: row.engine,
    database: row.database,
    tags: row.tags,
    canWrite: !row.readOnly && actorCanWrite,
  };
}
