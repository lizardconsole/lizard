// Minimal MongoDB helpers for a one-shot seeder.
import { MongoClient } from "mongodb";

export async function mongoConnect(uri: string): Promise<MongoClient> {
  const client = new MongoClient(uri);
  await client.connect();
  return client;
}

/** True if `name` already exists as a collection in `db`. */
export async function mongoCollectionExists(db: import("mongodb").Db, name: string): Promise<boolean> {
  return (await db.listCollections({ name }).toArray()).length > 0;
}

const CHUNK_SIZE = 1000;

export async function mongoInsertBatch(
  collection: import("mongodb").Collection,
  docs: Record<string, unknown>[],
): Promise<void> {
  for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
    await collection.insertMany(docs.slice(i, i + CHUNK_SIZE), { ordered: false });
  }
}
