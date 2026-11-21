import { faker } from "@faker-js/faker";
import { Decimal128, Long, ObjectId, type Db } from "mongodb";
import { mongoCollectionExists, mongoConnect, mongoInsertBatch } from "../lib/mongo.js";

const CUSTOMER_COUNT = 1000;
const ORDER_COUNT = 1000;
const PRODUCT_COUNT = 1000;
const SESSION_COUNT = 2000;
const PAGE_VIEW_COUNT = 3000;
const CART_COUNT = 1000;
const EXPERIMENT_COUNT = 40;
const ACTIVITY_DAYS = 90;
const DAY_MS = 86_400_000;
const PATHS = ["/", "/pricing", "/docs", "/blog", "/account", "/checkout"];
const REGIONS = ["north", "south", "east", "west"];
const EVENT_TYPES = ["click", "search", "add_to_cart", "purchase"] as const;
const SETTINGS = [
  "darkMode",
  "compactRows",
  "emailDigest",
  "smsAlerts",
  "autoplay",
  "betaFeatures",
  "showTips",
  "reduceMotion",
  "highContrast",
  "keyboardHints",
  "weeklyReport",
  "marketingEmails",
  "pushNotifications",
  "currencyFormat",
  "timeFormat",
  "startPage",
  "language",
  "timezone",
  "fontScale",
  "soundEffects",
];

type EventType = (typeof EVENT_TYPES)[number];

const SESSION_ID_EPOCH_SECONDS = Date.UTC(2026, 0, 1) / 1000;

interface CollectionSeed {
  name: string;
  seed: number;
  build(): Record<string, unknown>[];
  indexes: Record<string, 1 | -1>[];
}

function customerId(): number {
  return faker.number.int({ min: 1, max: CUSTOMER_COUNT });
}

function dayKey(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10);
}

function eventProps(type: EventType): Record<string, unknown> {
  if (type === "click")
    return { element: faker.helpers.arrayElement(["button", "link", "card"]), x: faker.number.int(1920), y: faker.number.int(1080) };
  if (type === "search") return { query: faker.commerce.productAdjective(), results: faker.number.int(50) };
  if (type === "add_to_cart")
    return { product_id: faker.number.int({ min: 1, max: PRODUCT_COUNT }), qty: faker.number.int({ min: 1, max: 4 }) };
  return {
    order_id: faker.number.int({ min: 1, max: ORDER_COUNT }),
    amount: Decimal128.fromString(faker.commerce.price({ min: 5, max: 900 })),
  };
}

function experiments(): Record<string, string> {
  const ids = faker.helpers.arrayElements(
    Array.from({ length: EXPERIMENT_COUNT }, (_, i) => `exp_${101 + i}`),
    { min: 1, max: 3 },
  );
  return Object.fromEntries(ids.map((id) => [id, faker.helpers.arrayElement(["control", "variant_a", "variant_b"])]));
}

function buildSessions(sessionIds: ObjectId[]): Record<string, unknown>[] {
  return sessionIds.map((_id) => {
    const startedAt = faker.date.recent({ days: 30 });
    const events = Array.from({ length: faker.number.int({ min: 1, max: 8 }) }, (_, i) => {
      const type = faker.helpers.arrayElement(EVENT_TYPES);
      return { type, at: new Date(startedAt.getTime() + i * 30_000), props: eventProps(type) };
    });
    return {
      _id,
      customer_id: customerId(),
      started_at: startedAt,
      ended_at: faker.datatype.boolean(0.9) ? new Date(startedAt.getTime() + events.length * 45_000) : null,
      device: {
        type: faker.helpers.arrayElement(["desktop", "mobile", "tablet"]),
        os: faker.helpers.arrayElement(["macOS", "Windows", "iOS", "Android", "Linux"]),
        browser: { name: faker.helpers.arrayElement(["Chrome", "Safari", "Firefox", "Edge"]), version: faker.system.semver() },
        screen: { w: faker.helpers.arrayElement([390, 768, 1440, 1920]), h: faker.helpers.arrayElement([844, 1024, 900, 1080]) },
      },
      geo: {
        country: faker.location.countryCode(),
        city: faker.location.city(),
        coords: [faker.location.longitude(), faker.location.latitude()],
      },
      tags: faker.helpers.arrayElements(["returning", "vip", "trial", "mobile_app", "newsletter"], { min: 0, max: 3 }),
      experiments: experiments(),
      events,
    };
  });
}

function buildPageViews(sessionIds: ObjectId[]): Record<string, unknown>[] {
  return Array.from({ length: PAGE_VIEW_COUNT }, (_, i) => ({
    customer_id: (i % CUSTOMER_COUNT) + 1,
    session_id: sessionIds[i % sessionIds.length],
    path: PATHS[i % PATHS.length],
    ts: new Date(Date.now() - i * 60_000),
    duration_ms: faker.datatype.boolean(0.8) ? faker.number.int({ min: 200, max: 120_000 }) : null,
    load: { ttfb_ms: faker.number.int({ min: 20, max: 900 }), lcp_ms: faker.number.float({ min: 300, max: 6000, fractionDigits: 1 }) },
    ...(faker.datatype.boolean(0.3) && {
      utm: {
        source: faker.helpers.arrayElement(["google", "newsletter", "twitter"]),
        campaign: faker.helpers.slugify(faker.commerce.productName()).toLowerCase(),
      },
    }),
    ...(faker.datatype.boolean(0.4) && { referrer: faker.internet.url() }),
  }));
}

function buildCarts(): Record<string, unknown>[] {
  return Array.from({ length: CART_COUNT }, () => {
    const items = Array.from({ length: faker.number.int({ min: 1, max: 5 }) }, () => ({
      product_id: faker.number.int({ min: 1, max: PRODUCT_COUNT }),
      qty: faker.number.int({ min: 1, max: 4 }),
      price_cents: faker.number.int({ min: 199, max: 49_900 }),
      attrs: { color: faker.color.human(), size: faker.helpers.arrayElement(["S", "M", "L", "XL"]) },
    }));
    return {
      customer_id: customerId(),
      status: faker.helpers.arrayElement(["open", "abandoned", "converted"]),
      items,
      total_cents: Long.fromNumber(items.reduce((sum, item) => sum + item.qty * item.price_cents, 0)),
      discount: faker.helpers.arrayElement([null, 10, "FREESHIP", { code: "SAVE20", percent: 20 }]),
      linkedOrders: Array.from({ length: faker.number.int({ min: 0, max: 2 }) }, () => ({
        orderId: faker.number.int({ min: 1, max: ORDER_COUNT }),
        status: faker.helpers.arrayElement(["paid", "shipped", "refunded"]),
      })),
      preferences: Object.fromEntries(faker.helpers.arrayElements(SETTINGS, 3).map((key) => [key, faker.datatype.boolean()])),
      updated_at: faker.date.recent({ days: 14 }),
    };
  });
}

function buildCustomerActivity(): Record<string, unknown>[] {
  return Array.from({ length: CUSTOMER_COUNT }, (_, i) => {
    const days = faker.helpers.arrayElements(
      Array.from({ length: ACTIVITY_DAYS }, (_, d) => d),
      { min: 3, max: 15 },
    );
    return {
      customer_id: i + 1,
      region: faker.helpers.arrayElement(REGIONS),
      ...Object.fromEntries(days.map((d) => [dayKey(d), faker.number.int({ min: 1, max: 40 })])),
    };
  });
}

async function seedCollection(db: Db, { name, seed, build, indexes }: CollectionSeed): Promise<void> {
  if (await mongoCollectionExists(db, name)) {
    console.log(`[seed] events_service.${name}: already seeded, skipping`);
  } else {
    faker.seed(seed);
    const docs = build();
    await mongoInsertBatch(db.collection(name), docs);
    console.log(`[seed] events_service.${name}: ${docs.length} documents`);
  }
  for (const index of indexes) await db.collection(name).createIndex(index);
}

async function seedActiveSessionsView(db: Db): Promise<void> {
  if (await mongoCollectionExists(db, "active_sessions")) return;
  await db.createCollection("active_sessions", {
    viewOn: "sessions",
    pipeline: [
      { $match: { ended_at: null } },
      { $project: { customer_id: 1, started_at: 1, device: 1, event_count: { $size: "$events" } } },
    ],
  });
  console.log("[seed] events_service.active_sessions: view created");
}

async function ensureUser(db: Db, user: string, role: string): Promise<void> {
  const existing = await db.command({ usersInfo: user });
  if (existing.users.length > 0) return;
  await db.command({ createUser: user, pwd: user, roles: [{ role, db: db.databaseName }] });
}

export async function seedEventsService(): Promise<void> {
  const client = await mongoConnect("mongodb://root:root@mongo:27017/?authSource=admin");
  try {
    const db = client.db("events_service");
    const sessionIds = Array.from({ length: SESSION_COUNT }, (_, i) => ObjectId.createFromTime(SESSION_ID_EPOCH_SECONDS + i));

    await seedCollection(db, {
      name: "page_views",
      seed: 4001,
      build: () => buildPageViews(sessionIds),
      indexes: [{ customer_id: 1 }, { session_id: 1 }],
    });
    await seedCollection(db, {
      name: "sessions",
      seed: 4002,
      build: () => buildSessions(sessionIds),
      indexes: [{ customer_id: 1 }, { "events.type": 1, started_at: -1 }],
    });
    await seedCollection(db, {
      name: "carts",
      seed: 4003,
      build: buildCarts,
      indexes: [{ customer_id: 1 }, { "linkedOrders.orderId": 1, "linkedOrders.status": 1 }, { "items.product_id": 1 }],
    });
    await seedCollection(db, { name: "customer_activity", seed: 4004, build: buildCustomerActivity, indexes: [{ customer_id: 1 }] });
    await seedActiveSessionsView(db);

    await ensureUser(db, "lizard_read", "read");
    await ensureUser(db, "lizard_write", "readWrite");
  } finally {
    await client.close();
  }
}
