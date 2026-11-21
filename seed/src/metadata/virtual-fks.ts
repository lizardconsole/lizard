// The cross-engine domain: orders/tickets/page_views all reference
// users_service.public.customers by the same fixed 1..1000 id range each
// dataset module seeds — see seed/src/datasets/*.
import { newId, type MetadataDb } from "../lib/metadata-db.js";

interface VirtualFkRow {
  fromKey: string;
  fromSchema: string;
  fromTable: string;
  toSchema: string;
  toTable: string;
}

const VIRTUAL_FKS: VirtualFkRow[] = [
  { fromKey: "orders_service", fromSchema: "public", fromTable: "orders", toSchema: "public", toTable: "customers" },
  {
    fromKey: "support_service",
    fromSchema: "support_service",
    fromTable: "tickets",
    toSchema: "public",
    toTable: "customers",
  },
  {
    fromKey: "events_service",
    fromSchema: "events_service",
    fromTable: "page_views",
    toSchema: "public",
    toTable: "customers",
  },
  { fromKey: "events_service", fromSchema: "events_service", fromTable: "sessions", toSchema: "public", toTable: "customers" },
  { fromKey: "events_service", fromSchema: "events_service", fromTable: "carts", toSchema: "public", toTable: "customers" },
  { fromKey: "events_service", fromSchema: "events_service", fromTable: "customer_activity", toSchema: "public", toTable: "customers" },
];

export async function seedVirtualFks(db: MetadataDb, byName: Map<string, string>): Promise<void> {
  const usersServiceId = byName.get("users_service");
  if (!usersServiceId) return;

  const findExisting = `
    SELECT id FROM virtual_fks
    WHERE from_connection = ? AND from_table = ? AND to_connection = ? AND to_table = ?
  `;
  const insert = `
    INSERT INTO virtual_fks (id, from_connection, from_schema, from_table, to_connection, to_schema, to_table, pairs, constants, label)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  for (const fk of VIRTUAL_FKS) {
    const fromId = byName.get(fk.fromKey);
    if (!fromId) continue;
    const existing = await db.get(findExisting, fromId, fk.fromTable, usersServiceId, fk.toTable);
    if (existing) {
      console.log(`[seed] virtual fk ${fk.fromTable} -> ${fk.toTable}: already registered, skipping`);
      continue;
    }
    await db.run(
      insert,
      newId(),
      fromId,
      fk.fromSchema,
      fk.fromTable,
      usersServiceId,
      fk.toSchema,
      fk.toTable,
      JSON.stringify([{ from: "customer_id", to: "id" }]),
      JSON.stringify([]),
      "customer",
    );
    console.log(`[seed] virtual fk ${fk.fromTable} -> ${fk.toTable}: registered`);
  }
}
