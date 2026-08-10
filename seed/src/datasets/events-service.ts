// events_service (Mongo): page_views, referencing users_service.customers.id
// by the same 1..1000 range (cross-engine, no real FK possible).
import { mongoCollectionExists, mongoConnect, mongoInsertBatch } from "../lib/mongo.js";

const PAGE_VIEW_COUNT = 3000;
const PATHS = ["/", "/pricing", "/docs", "/blog", "/account", "/checkout"];

export async function seedEventsService(): Promise<void> {
  const client = await mongoConnect("mongodb://root:root@mongo:27017/?authSource=admin");
  try {
    const db = client.db("events_service");

    if (await mongoCollectionExists(db, "page_views")) {
      console.log("[seed] events_service: already seeded, skipping");
      return;
    }

    const docs = Array.from({ length: PAGE_VIEW_COUNT }, (_, i) => ({
      customer_id: (i % 1000) + 1,
      path: PATHS[i % PATHS.length],
      ts: new Date(Date.now() - i * 60_000),
    }));
    await mongoInsertBatch(db.collection("page_views"), docs);
    await db.collection("page_views").createIndex({ customer_id: 1 });

    await db.command({
      createUser: "lizard_read",
      pwd: "lizard_read",
      roles: [{ role: "read", db: "events_service" }],
    });
    await db.command({
      createUser: "lizard_write",
      pwd: "lizard_write",
      roles: [{ role: "readWrite", db: "events_service" }],
    });

    console.log(`[seed] events_service: ${PAGE_VIEW_COUNT} page_views`);
  } finally {
    await client.close();
  }
}
