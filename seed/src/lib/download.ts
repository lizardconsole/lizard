// Downloads a URL to a local file using Node's built-in fetch — no `curl`
// dependency needed in the seeder image for this part (psql/mysql/mongorestore
// still shell out, since loading a dump is their job, not something to
// reimplement).
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export async function download(url: string, destPath: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`GET ${url} -> ${res.status}`);
  }
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(destPath));
}
