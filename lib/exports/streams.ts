import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import type { ExportSpec } from "@/app/api/data/types";
import { EXPORT_STREAM_TOKEN_TTL_SECONDS } from "@/config";
import { redis } from "@/lib/cache";
import { bus } from "@/lib/bus";
import { createGlobal } from "@/lib/global";

interface ClaimedExportStream {
  spec: ExportSpec;
  signal: AbortSignal;
}

interface ExportOutcome {
  cancelled: boolean;
  error?: unknown;
}

export type ExportStreamStatus = "pending" | "streaming" | "done" | "error" | "cancelled";

export interface ExportStreamProgress {
  status: ExportStreamStatus;
  rowCount: number;
  error: string | null;
}

interface ExportRecord extends ExportStreamProgress {
  spec: ExportSpec;
  userId: string;
}

interface ExportStreamStore {
  create(token: string, record: ExportRecord): Promise<void>;
  claim(token: string, userId: string): Promise<ExportSpec | null>;
  progress(token: string, rowCount: number): Promise<void>;
  finish(token: string, status: ExportStreamStatus, error: string | null): Promise<void>;
  read(token: string, userId: string): Promise<ExportRecord | null>;
  cancelPending(token: string, userId: string): Promise<boolean>;
}

interface MemoryEntry extends ExportRecord {
  expiresAt: number | null;
}

const STREAMING_TTL_SECONDS = 24 * 60 * 60;
const PROGRESS_WRITE_INTERVAL_MS = 500;
const CANCEL_CHANNEL = "export-cancel";
const REDIS_PREFIX = "lizard:export:";

const CLAIM_SCRIPT = `
if redis.call("HGET", KEYS[1], "userId") ~= ARGV[1] then return false end
if redis.call("HGET", KEYS[1], "status") ~= "pending" then return false end
redis.call("HSET", KEYS[1], "status", "streaming")
redis.call("EXPIRE", KEYS[1], ARGV[2])
return redis.call("HGET", KEYS[1], "spec")
`;

const CANCEL_PENDING_SCRIPT = `
if redis.call("HGET", KEYS[1], "userId") ~= ARGV[1] then return -1 end
if redis.call("HGET", KEYS[1], "status") == "pending" then
  redis.call("HSET", KEYS[1], "status", "cancelled")
  redis.call("EXPIRE", KEYS[1], ARGV[2])
  return 1
end
return 0
`;

function ttlFromNow(): number {
  return Date.now() + EXPORT_STREAM_TOKEN_TTL_SECONDS * 1000;
}

class MemoryExportStore implements ExportStreamStore {
  readonly #entries = new Map<string, MemoryEntry>();

  #sweep(): void {
    const now = Date.now();
    for (const [token, entry] of this.#entries) {
      if (entry.expiresAt !== null && entry.expiresAt <= now) this.#entries.delete(token);
    }
  }

  #owned(token: string, userId: string): MemoryEntry | null {
    this.#sweep();
    const entry = this.#entries.get(token);
    return entry?.userId === userId ? entry : null;
  }

  async create(token: string, record: ExportRecord): Promise<void> {
    this.#sweep();
    this.#entries.set(token, { ...record, expiresAt: ttlFromNow() });
  }

  async claim(token: string, userId: string): Promise<ExportSpec | null> {
    const entry = this.#owned(token, userId);
    if (entry?.status !== "pending") return null;
    Object.assign(entry, { status: "streaming", expiresAt: null });
    return entry.spec;
  }

  async progress(token: string, rowCount: number): Promise<void> {
    const entry = this.#entries.get(token);
    if (entry) entry.rowCount = rowCount;
  }

  async finish(token: string, status: ExportStreamStatus, error: string | null): Promise<void> {
    const entry = this.#entries.get(token);
    if (entry) Object.assign(entry, { status, error, expiresAt: ttlFromNow() });
  }

  async read(token: string, userId: string): Promise<ExportRecord | null> {
    return this.#owned(token, userId);
  }

  async cancelPending(token: string, userId: string): Promise<boolean> {
    const entry = this.#owned(token, userId);
    if (!entry) return false;
    if (entry.status === "pending") Object.assign(entry, { status: "cancelled", expiresAt: ttlFromNow() });
    return true;
  }
}

class RedisExportStore implements ExportStreamStore {
  readonly #redis: Redis;
  readonly #lastProgressWrite = new Map<string, number>();
  readonly #latestRowCount = new Map<string, number>();

  constructor(redis: Redis) {
    this.#redis = redis;
  }

  #key(token: string): string {
    return REDIS_PREFIX + token;
  }

  async create(token: string, { spec, userId, status, rowCount }: ExportRecord): Promise<void> {
    const key = this.#key(token);
    await this.#redis
      .multi()
      .hset(key, { spec: JSON.stringify(spec), userId, status, rowCount: String(rowCount), error: "" })
      .expire(key, EXPORT_STREAM_TOKEN_TTL_SECONDS)
      .exec();
  }

  async claim(token: string, userId: string): Promise<ExportSpec | null> {
    const spec = await this.#redis.eval(CLAIM_SCRIPT, 1, this.#key(token), userId, STREAMING_TTL_SECONDS);
    return typeof spec === "string" ? (JSON.parse(spec) as ExportSpec) : null;
  }

  async progress(token: string, rowCount: number): Promise<void> {
    this.#latestRowCount.set(token, rowCount);
    const now = Date.now();
    if (now - (this.#lastProgressWrite.get(token) ?? 0) < PROGRESS_WRITE_INTERVAL_MS) return;
    this.#lastProgressWrite.set(token, now);
    await this.#redis.hset(this.#key(token), "rowCount", String(rowCount));
  }

  async finish(token: string, status: ExportStreamStatus, error: string | null): Promise<void> {
    const rowCount = this.#latestRowCount.get(token);
    this.#lastProgressWrite.delete(token);
    this.#latestRowCount.delete(token);
    const key = this.#key(token);
    await this.#redis
      .multi()
      .hset(key, { status, error: error ?? "", ...(rowCount !== undefined && { rowCount: String(rowCount) }) })
      .expire(key, EXPORT_STREAM_TOKEN_TTL_SECONDS)
      .exec();
  }

  async read(token: string, userId: string): Promise<ExportRecord | null> {
    const record = await this.#redis.hgetall(this.#key(token));
    if (record.userId !== userId || !record.spec) return null;
    return {
      spec: JSON.parse(record.spec) as ExportSpec,
      userId,
      status: record.status as ExportStreamStatus,
      rowCount: Number(record.rowCount ?? 0),
      error: record.error || null,
    };
  }

  async cancelPending(token: string, userId: string): Promise<boolean> {
    return (await this.#redis.eval(CANCEL_PENDING_SCRIPT, 1, this.#key(token), userId, EXPORT_STREAM_TOKEN_TTL_SECONDS)) !== -1;
  }
}

function store(): ExportStreamStore {
  return createGlobal("exports.store", () => {
    return redis ? new RedisExportStore(redis) : new MemoryExportStore();
  });
}

const controllers = createGlobal("exports.controllers", () => new Map<string, AbortController>());

createGlobal("exports.cancel.bus", () => {
  bus.addEventListener(CANCEL_CHANNEL, (e) => {
    const token = (e as CustomEvent<string>).detail;
    if (token) controllers.get(token)?.abort();
  });
});

export async function createExportStream(spec: ExportSpec, userId: string): Promise<string> {
  const token = randomUUID();
  await store().create(token, { spec, userId, status: "pending", rowCount: 0, error: null });
  return token;
}

export async function claimExportStream(token: string, userId: string): Promise<ClaimedExportStream | null> {
  const spec = await store().claim(token, userId);
  if (!spec) return null;
  const controller = new AbortController();
  controllers.set(token, controller);
  return { spec, signal: controller.signal };
}

export function reportExportProgress(token: string, rowCount: number): void {
  void store()
    .progress(token, rowCount)
    .catch(() => {});
}

export function finishExportStream(token: string, { cancelled, error }: ExportOutcome): void {
  controllers.delete(token);
  const status: ExportStreamStatus = cancelled ? "cancelled" : error === undefined ? "done" : "error";
  const message = status === "error" ? (error instanceof Error ? error.message : String(error)) : null;
  void store()
    .finish(token, status, message)
    .catch(() => {});
}

export async function getExportStreamProgress(token: string, userId: string): Promise<ExportStreamProgress | null> {
  const record = await store().read(token, userId);
  return record ? { status: record.status, rowCount: record.rowCount, error: record.error } : null;
}

export async function cancelExportStream(token: string, userId: string): Promise<boolean> {
  if (!(await store().cancelPending(token, userId))) return false;
  bus.dispatch(new CustomEvent(CANCEL_CHANNEL, { detail: token }));
  return true;
}
