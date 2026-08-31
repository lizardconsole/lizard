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
