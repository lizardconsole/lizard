// Writes directly to Lizard's own data/lizard.sqlite via node:sqlite — no
// import of lib/metadata/store.ts or lib/auth/store.ts, and no migration
// tracking: this just seeds data into the 5 tables it needs
// (connections/virtual_fks/users/dashboards/panels), `CREATE TABLE IF NOT
// EXISTS` with their current column shape (see migrations/*.ts). If the real
// app hasn't run yet, this brings those 5 tables far enough along to insert
// into; when the app's own migrations/runner.ts does run later, its existing
// "duplicate column = already applied" tolerance means it doesn't collide
// with what's already here, and it creates every other table (table_overrides,
// audit_log, sessions, etc.) this seeder never touches.
//
// What's replicated here (by value, not by import):
// - encrypt() — same AES-256-GCM scheme as lib/crypto.ts (same salt, prefix,
//   IV/tag layout), keyed from the same LIZARD_ENCRYPTION_KEY env var, so
//   passwords this seeder writes decrypt correctly when the real app reads
//   them back.
// - hashPassword() — same scrypt scheme as lib/auth/store.ts, so the demo
//   admin's password verifies correctly against the real login flow.
import { DatabaseSync } from "node:sqlite";
import { createCipheriv, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    database TEXT NOT NULL,
    read_user TEXT NOT NULL,
    read_password TEXT NOT NULL,
    write_user TEXT,
    write_password TEXT,
    ssl INTEGER NOT NULL DEFAULT 0,
    allowed_schemas TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    engine TEXT NOT NULL DEFAULT 'postgres',
    options TEXT,
    disabled INTEGER NOT NULL DEFAULT 0,
    tags TEXT,
    read_only INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS virtual_fks (
    id TEXT PRIMARY KEY,
    from_connection TEXT NOT NULL,
    from_schema TEXT NOT NULL,
    from_table TEXT NOT NULL,
    to_connection TEXT NOT NULL,
    to_schema TEXT NOT NULL,
    to_table TEXT NOT NULL,
    pairs TEXT NOT NULL,
    constants TEXT NOT NULL,
    label TEXT,
    join_hint TEXT
  );
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'viewer',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS dashboards (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    refresh_seconds INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    variables TEXT NOT NULL DEFAULT '[]',
    owner_id TEXT NOT NULL DEFAULT '',
    shared INTEGER NOT NULL DEFAULT 1,
    tags TEXT,
    options TEXT
  );
  CREATE TABLE IF NOT EXISTS panels (
    id TEXT PRIMARY KEY,
    dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
    chart_spec TEXT NOT NULL,
    x INTEGER NOT NULL DEFAULT 0,
    y INTEGER NOT NULL DEFAULT 0,
    w INTEGER NOT NULL DEFAULT 6,
    h INTEGER NOT NULL DEFAULT 8
  );
`;

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  const path = process.env.LIZARD_METADATA_PATH || "./data/lizard.sqlite";
  mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA_SQL);
  return db;
}

// ---------- encryption (matches lib/crypto.ts's AES-256-GCM scheme) ----------

const ENC_PREFIX = "enc:v1:";
const IV_BYTES = 12;
const KEY_SALT = "lizard.connection-secrets.v1";

let cachedKey: Buffer | null = null;

function encryptionKey(): Buffer {
  if (!cachedKey) {
    const secret = process.env.LIZARD_ENCRYPTION_KEY;
    if (!secret) {
      throw new Error("LIZARD_ENCRYPTION_KEY is not set — required to write connection passwords.");
    }
    cachedKey = scryptSync(secret, KEY_SALT, 32);
  }
  return cachedKey;
}

export function encrypt(value: string | null | undefined): string | null | undefined {
  if (!value) return value;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ENC_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

// ---------- password hashing (matches lib/auth/store.ts's scrypt scheme) ----------

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const dk = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${dk.toString("hex")}`;
}

export function newId(): string {
  return randomUUID();
}
