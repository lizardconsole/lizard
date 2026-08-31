// The cross-engine domain: orders/tickets/page_views all reference
// users_service.public.customers by the same fixed 1..1000 id range each
// dataset module seeds — see seed/src/datasets/*.
import { getDb, newId } from "../lib/sqlite.js";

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
];

export function seedVirtualFks(byName: Map<string, string>): void {
  const usersServiceId = byName.get("users_service");
  if (!usersServiceId) return;

  const db = getDb();
  const findExisting = db.prepare(`
    SELECT id FROM virtual_fks
    WHERE from_connection = ? AND from_table = ? AND to_connection = ? AND to_table = ?
  `);
  const insert = db.prepare(`
    INSERT INTO virtual_fks (id, from_connection, from_schema, from_table, to_connection, to_schema, to_table, pairs, constants, label)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const fk of VIRTUAL_FKS) {
    const fromId = byName.get(fk.fromKey);
    if (!fromId) continue;
    const existing = findExisting.get(fromId, fk.fromTable, usersServiceId, fk.toTable);
    if (existing) {
      console.log(`[seed] virtual fk ${fk.fromTable} -> ${fk.toTable}: already registered, skipping`);
      continue;
    }
    insert.run(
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
