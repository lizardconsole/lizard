// orders_service (Postgres): public.products/orders/order_items.
// orders.customer_id has no real FK (cross-database) — it references
// users_service.public.customers.id by the same 1..1000 range, relying on
// both tables being freshly seeded in insertion order (see users-service.ts).
import { fakerField } from "../lib/faker.js";
import { pgConnect, pgInsertBatch, pgTableExists, pgTransaction } from "../lib/pg.js";

const PRODUCT_COUNT = 1000;
const ORDER_COUNT = 1000;
const ITEMS_PER_ORDER = 3;

export async function seedOrdersService(): Promise<void> {
  const pool = pgConnect({
    host: "orders-db",
    port: 5432,
    database: "orders_service",
    user: "postgres",
    password: "postgres",
  });
  try {
    if (await pgTableExists(pool, "public.products")) {
      console.log("[seed] orders_service: already seeded, skipping");
      return;
    }

    await pool.query(`
      CREATE ROLE lizard_read LOGIN PASSWORD 'lizard_read';
      CREATE ROLE lizard_write LOGIN PASSWORD 'lizard_write';

      CREATE TABLE public.products (
        id serial PRIMARY KEY,
        name text NOT NULL,
        price_cents integer NOT NULL
      );
      CREATE TABLE public.orders (
        id serial PRIMARY KEY,
        customer_id integer NOT NULL,
        total_cents integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.order_items (
        id serial PRIMARY KEY,
        order_id integer NOT NULL REFERENCES public.orders(id),
        product_id integer NOT NULL REFERENCES public.products(id),
        qty integer NOT NULL,
        unit_price_cents integer NOT NULL
      );

      GRANT USAGE ON SCHEMA public TO lizard_read, lizard_write;
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO lizard_read;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lizard_write;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lizard_write;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO lizard_read;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lizard_write;
    `);

    const productNames = fakerField("catch_phrase", PRODUCT_COUNT, 2001);

    await pgTransaction(pool, async (client) => {
      const productRows = productNames.map((name, i) => [name, 500 + ((i * 137) % 20000)]);
      await pgInsertBatch(client, "public.products", ["name", "price_cents"], productRows);

      // created_at spreads across 1000 hours (~41 days), same idea as
      // users-service.ts's customers — a "orders over time" panel needs real
      // variation, not every row landing on the same `now()`. pgInsertBatch's
      // positional-param binding can't carry a raw `now() - interval` SQL
      // expression, so this is built and inserted directly, chunked the same way.
      const ORDER_CHUNK = 500;
      for (let start = 0; start < ORDER_COUNT; start += ORDER_CHUNK) {
        const count = Math.min(ORDER_CHUNK, ORDER_COUNT - start);
        const values = Array.from({ length: count }, (_, j) => {
          const i = start + j;
          const customerId = (i % 1000) + 1;
          return `(${customerId}, now() - interval '${i} hours')`;
        }).join(",");
        await client.query(`INSERT INTO public.orders (customer_id, created_at) VALUES ${values}`);
      }

      const itemRows: (number | null)[][] = [];
      for (let orderId = 1; orderId <= ORDER_COUNT; orderId++) {
        for (let j = 0; j < ITEMS_PER_ORDER; j++) {
          const productId = ((orderId * ITEMS_PER_ORDER + j) % PRODUCT_COUNT) + 1;
          const qty = 1 + ((orderId + j) % 4);
          const unitPriceCents = 500 + (((orderId + j) * 137) % 20000);
          itemRows.push([orderId, productId, qty, unitPriceCents]);
        }
      }
      await pgInsertBatch(
        client,
        "public.order_items",
        ["order_id", "product_id", "qty", "unit_price_cents"],
        itemRows,
      );

      await client.query(`
        UPDATE public.orders o SET total_cents = sub.total
        FROM (SELECT order_id, SUM(qty * unit_price_cents) AS total FROM public.order_items GROUP BY order_id) sub
        WHERE sub.order_id = o.id
      `);
    });

    console.log(
      `[seed] orders_service: ${PRODUCT_COUNT} products, ${ORDER_COUNT} orders, ${ORDER_COUNT * ITEMS_PER_ORDER} order_items`,
    );
  } finally {
    await pool.end();
  }
}
