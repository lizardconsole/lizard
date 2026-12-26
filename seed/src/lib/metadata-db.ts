import Database from "better-sqlite3";
import pg from "pg";
import { createCipheriv, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { existsSync } from "node:fs";

type Param = string | number | null;

export interface MetadataDb {
  get<T>(sql: string, ...params: Param[]): Promise<T | undefined>;
  run(sql: string, ...params: Param[]): Promise<void>;
  close(): Promise<void>;
}

const METADATA_URL = process.env.LIZARD_METADATA_URL?.trim() || "sqlite://data/lizard.sqlite";
const WAIT_SECONDS = Number(process.env.SEED_METADATA_WAIT_SECONDS ?? 600);

const REQUIRED_COLUMNS = [
  "SELECT id, name, host, port, database, read_user, read_password, write_user, write_password, ssl, engine, read_only FROM connections",
  "SELECT id, from_connection, from_schema, from_table, to_connection, to_schema, to_table, pairs, constants, label FROM virtual_fks",
  "SELECT id, email, name, password_hash FROM users",
  "SELECT id, name, label FROM teams",
  "SELECT team_id, user_id, role FROM team_members",
  "SELECT id, name, owner_id, shared, variables, options FROM dashboards",
  "SELECT id, dashboard_id, title, connections, chart_spec, x, y, w, h FROM panels",
];

function toPostgres(sql: string): string {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

async function openSqlite(path: string): Promise<MetadataDb | null> {
  if (!existsSync(path)) return null;
  const db = new Database(path, { fileMustExist: true, timeout: 5000 });
  return {
    async get<T>(sql: string, ...params: Param[]) {
      return db.prepare(sql).get(...params) as T | undefined;
    },
    async run(sql: string, ...params: Param[]) {
      db.prepare(sql).run(...params);
    },
    async close() {
      db.close();
    },
  };
}

function withSearchPath(url: string): string {
  const at = url.indexOf("?");
  const base = at === -1 ? url : url.slice(0, at);
  const params = new URLSearchParams(at === -1 ? "" : url.slice(at + 1));
  const schema = params.get("schema") || "public";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`Invalid schema "${schema}" in LIZARD_METADATA_URL`);
  params.delete("schema");
  params.set("options", [params.get("options"), `-c search_path=${schema}`].filter(Boolean).join(" "));
  return `${base}?${params}`;
}

async function openPostgres(url: string): Promise<MetadataDb> {
  const client = new pg.Client({ connectionString: withSearchPath(url) });
  await client.connect();
  return {
    async get<T>(sql: string, ...params: Param[]) {
      return (await client.query(toPostgres(sql), params)).rows[0] as T | undefined;
    },
    async run(sql: string, ...params: Param[]) {
      await client.query(toPostgres(sql), params);
    },
    async close() {
      await client.end();
    },
  };
}

async function open(): Promise<MetadataDb | null> {
  if (/^postgres(ql)?:\/\//i.test(METADATA_URL)) return openPostgres(METADATA_URL);
  if (/^sqlite:\/\//i.test(METADATA_URL)) return openSqlite(decodeURIComponent(METADATA_URL.replace(/^sqlite:\/\//i, "")));
  throw new Error(`Unsupported LIZARD_METADATA_URL "${METADATA_URL}" — use postgres:// or sqlite://`);
}

async function hasSchema(db: MetadataDb): Promise<boolean> {
  try {
    for (const probe of REQUIRED_COLUMNS) await db.get(`${probe} LIMIT 0`);
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForMetadataDb(): Promise<MetadataDb | null> {
  const deadline = Date.now() + WAIT_SECONDS * 1000;
  let announced = false;
  while (true) {
    const db = await open().catch(() => null);
    if (db && (await hasSchema(db))) return db;
    await db?.close();
    if (Date.now() >= deadline) return null;
    if (!announced) {
      console.log(
        `[seed] waiting up to ${WAIT_SECONDS}s for Lizard to create its metadata schema — start the app (npm run dev) if it isn't running`,
      );
      announced = true;
    }
    await sleep(3000);
  }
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
