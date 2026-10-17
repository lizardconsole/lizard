import type { Redis } from "ioredis";
import type { DiskDriver, FileMetadata, ListOptions, PutOptions } from "@minimajs/disk";

export interface RedisDiskDriverOptions {
  prefix: string;
  ttlSeconds: number;
}

const FIELD_DATA = "data";
const FIELD_TYPE = "type";
const FIELD_SIZE = "size";
const FIELD_MTIME = "mtime";
const SCAN_COUNT = 200;

export class RedisDiskDriver implements DiskDriver {
  readonly name = "redis";
  private readonly client: Redis;
  private readonly options: RedisDiskDriverOptions;

  constructor(client: Redis, options: RedisDiskDriverOptions) {
    this.client = client;
    this.options = options;
  }

  private key(href: string): string {
    return `${this.options.prefix}${href.replace(/^\/+/, "")}`;
  }

  private toMetadata(href: string, type: string | null, size: string | null, mtime: string | null): FileMetadata {
    return { href, type: type ?? "application/octet-stream", size: Number(size ?? 0), lastModified: Number(mtime ?? Date.now()) };
  }

  async put(href: string, stream: ReadableStream<Uint8Array>, options: PutOptions): Promise<FileMetadata> {
    const data = Buffer.from(await new Response(stream).arrayBuffer());
    const key = this.key(href);
    const type = options.type || "application/octet-stream";
    const mtime = String(options.lastModified ?? Date.now());
    const write = this.client
      .multi()
      .hset(key, FIELD_DATA, data, FIELD_TYPE, type, FIELD_SIZE, String(data.byteLength), FIELD_MTIME, mtime);
    await (this.options.ttlSeconds > 0 ? write.expire(key, this.options.ttlSeconds) : write.persist(key)).exec();
    return this.toMetadata(href, type, String(data.byteLength), mtime);
  }

  async get(href: string): Promise<[ReadableStream<Uint8Array>, FileMetadata] | null> {
    const key = this.key(href);
    const [data, type, size, mtime] = await this.client.hmgetBuffer(key, FIELD_DATA, FIELD_TYPE, FIELD_SIZE, FIELD_MTIME);
    if (!data) return null;
    return [
      new Blob([new Uint8Array(data)]).stream(),
      this.toMetadata(href, type?.toString() ?? null, size?.toString() ?? null, mtime?.toString() ?? null),
    ];
  }

  async delete(href: string): Promise<void> {
    await this.client.del(this.key(href));
  }

  async exists(href: string): Promise<boolean> {
    return (await this.client.exists(this.key(href))) === 1;
  }

  async url(href: string): Promise<string> {
    return `redis://${this.key(href)}`;
  }

  async copy(from: string, to: string): Promise<void> {
    await this.client.copy(this.key(from), this.key(to), "REPLACE");
    if (this.options.ttlSeconds > 0) await this.client.expire(this.key(to), this.options.ttlSeconds);
    else await this.client.persist(this.key(to));
  }

  async move(from: string, to: string): Promise<void> {
    await this.client.rename(this.key(from), this.key(to));
  }

  async metadata(href: string): Promise<FileMetadata | null> {
    const [type, size, mtime] = await this.client.hmget(this.key(href), FIELD_TYPE, FIELD_SIZE, FIELD_MTIME);
    if (size == null) return null;
    return this.toMetadata(href, type ?? null, size, mtime ?? null);
  }

  async *list(prefix: string, options: ListOptions = {}): AsyncIterable<FileMetadata> {
    let cursor = "0";
    let yielded = 0;
    do {
      const [next, keys] = await this.client.scan(cursor, "MATCH", `${this.key(prefix)}*`, "COUNT", SCAN_COUNT);
      for (const key of keys) {
        const href = key.slice(this.options.prefix.length);
        if (!options.recursive && href.slice(prefix.length).includes("/")) continue;
        const meta = await this.metadata(href);
        if (!meta) continue;
        yield meta;
        if (options.limit && ++yielded >= options.limit) return;
      }
      cursor = next;
    } while (cursor !== "0");
  }
}
