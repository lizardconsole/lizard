// Registers the docker-compose fleet as Lizard connections, writing directly
// to data/lizard.sqlite (see ../lib/sqlite.ts) rather than importing the main
// app's code. Host/port are the HOST-mapped values (localhost:54321 etc.),
// not the in-container ones the other seed/src/** modules connect through —
// the actual Lizard app that reads these back runs on the HOST via
// `npm run dev`, not inside Docker.
import { encrypt, getDb, newId } from "../lib/sqlite.js";

interface ConnectionRow {
  name: string;
  engine: "postgres" | "mysql" | "mongo";
  host: string;
  port: number;
  database: string;
  readUser: string;
  readPassword: string;
  writeUser: string | null;
  writePassword: string | null;
  readOnly: boolean;
}

const CONNECTIONS: ConnectionRow[] = [
  {
    name: "users_service",
    engine: "postgres",
    host: "localhost",
    port: 54321,
    database: "users_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    readOnly: false,
  },
  {
    name: "orders_service",
    engine: "postgres",
    host: "localhost",
    port: 54322,
    database: "orders_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    readOnly: false,
  },
  {
    name: "support_service",
    engine: "mysql",
    host: "localhost",
    port: 33061,
    database: "support_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    readOnly: false,
  },
  {
    name: "events_service",
    engine: "mongo",
    host: "localhost",
    port: 27018,
    database: "events_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    readOnly: false,
  },
  {
    name: "pagila",
    engine: "postgres",
    host: "localhost",
    port: 54323,
    database: "pagila",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: null,
    writePassword: null,
    readOnly: true,
  },
  {
    name: "sakila",
    engine: "mysql",
    host: "localhost",
    port: 33062,
    database: "sakila",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: null,
    writePassword: null,
    readOnly: true,
  },
];

/** Registers all 6 connections, skipping any that already exist. Returns name -> id. */
export function seedConnections(enabled: Set<string>): Map<string, string> {
  const db = getDb();
  const getByName = db.prepare("SELECT id FROM connections WHERE name = ?");
  const insert = db.prepare(`
    INSERT INTO connections
      (id, name, host, port, database, read_user, read_password, write_user, write_password, ssl, engine, read_only)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `);

  const byName = new Map<string, string>();
  for (const conn of CONNECTIONS) {
    if (!enabled.has(conn.name)) continue;
    const existing = getByName.get(conn.name) as { id: string } | undefined;
    if (existing) {
      console.log(`[seed] connection ${conn.name}: already registered, skipping`);
      byName.set(conn.name, existing.id);
      continue;
    }
    const id = newId();
    insert.run(
      id,
      conn.name,
      conn.host,
      conn.port,
      conn.database,
      conn.readUser,
      encrypt(conn.readPassword) as string,
      conn.writeUser,
      encrypt(conn.writePassword) ?? null,
      conn.engine,
      conn.readOnly ? 1 : 0,
    );
    console.log(`[seed] connection ${conn.name}: registered`);
    byName.set(conn.name, id);
  }
  return byName;
}
