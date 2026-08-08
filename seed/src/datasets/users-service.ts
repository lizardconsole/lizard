// users_service (Postgres): public.customers + crm.leads. Schema matches
// tests/integration/core.test.ts's fixture exactly (NOT NULL/UNIQUE email, a
// table comment containing "signed up", a real `lead_source` enum, a
// `status` CHECK constraint including 'qualified') — see that test for the
// assertions this must keep satisfying.
import { fakerField } from "../lib/faker.js";
import { pgConnect, pgInsertBatch, pgTableExists, pgTransaction } from "../lib/pg.js";

const CUSTOMER_COUNT = 1000;
const LEAD_COUNT = 400;
const COUNTRIES = ["US", "DE", "IN", "BR", "JP", "GB", "FR", "NG", "AU"];
const LEAD_SOURCES = ["referral", "organic", "paid", "event"];
const LEAD_STATUSES = ["new", "contacted", "qualified", "lost"];

export async function seedUsersService(): Promise<void> {
  const pool = pgConnect({
    host: "users-db",
    port: 5432,
    database: "users_service",
    user: "postgres",
    password: "postgres",
  });
  try {
    if (await pgTableExists(pool, "public.customers")) {
      console.log("[seed] users_service: already seeded, skipping");
      return;
    }

    await pool.query(`
      CREATE ROLE lizard_read LOGIN PASSWORD 'lizard_read';
      CREATE ROLE lizard_write LOGIN PASSWORD 'lizard_write';
      CREATE TYPE lead_source AS ENUM ('referral', 'organic', 'paid', 'event');

      CREATE TABLE public.customers (
        id serial PRIMARY KEY,
        name text NOT NULL,
        email text NOT NULL UNIQUE,
        country text NOT NULL,
        avatar_url text,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      COMMENT ON TABLE public.customers IS 'Everyone who has signed up for an account.';

      CREATE SCHEMA crm;
      CREATE TABLE crm.leads (
        id serial PRIMARY KEY,
        customer_id integer REFERENCES public.customers(id),
        source lead_source,
        status text NOT NULL CHECK (status IN ('new', 'contacted', 'qualified', 'lost')),
        created_at timestamptz NOT NULL DEFAULT now()
      );

      GRANT USAGE ON SCHEMA public, crm TO lizard_read, lizard_write;
      GRANT SELECT ON ALL TABLES IN SCHEMA public, crm TO lizard_read;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, crm TO lizard_write;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, crm TO lizard_write;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO lizard_read;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lizard_write;
    `);

    const names = fakerField("name", CUSTOMER_COUNT, 1001);
    const emailLocals = fakerField("user_name", CUSTOMER_COUNT, 1002);

    await pgTransaction(pool, async (client) => {
      const customerRows = names.map((name, i) => [
        name,
        `${emailLocals[i]}+${i}@example.com`,
        COUNTRIES[i % COUNTRIES.length],
        avatarUrl(i),
        `now() - interval '${i} hours'`,
      ]);
      // created_at uses a raw `now() - interval` expression, not a bound
      // param — pgInsertBatch below binds params positionally, so build the
      // VALUES rows directly here instead.
      await pgInsertBatchWithRawExpr(client, customerRows);

      const leadRows = Array.from({ length: LEAD_COUNT }, (_, i) => [
        (i % 3 === 0 ? null : (i % CUSTOMER_COUNT) + 1) as number | null,
        i % 4 === 0 ? null : LEAD_SOURCES[i % LEAD_SOURCES.length],
        LEAD_STATUSES[i % LEAD_STATUSES.length],
      ]);
      await pgInsertBatch(client, "crm.leads", ["customer_id", "source", "status"], leadRows);
    });

    console.log(`[seed] users_service: ${CUSTOMER_COUNT} customers, ${LEAD_COUNT} leads`);
  } finally {
    await pool.end();
  }
}

// customers.created_at is a deterministic `now() - interval` SQL expression,
// which can't go through pgInsertBatch's positional-param binding (params are
// values, not SQL fragments) — insert in one raw statement instead.
async function pgInsertBatchWithRawExpr(
  client: import("pg").PoolClient,
  rows: (string | number)[][],
): Promise<void> {
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const values = chunk
      .map((row) => {
        const [name, email, country, avatar, createdAtExpr] = row;
        return `(${pgLiteral(name)}, ${pgLiteral(email)}, ${pgLiteral(country)}, ${pgLiteral(avatar)}, ${createdAtExpr})`;
      })
      .join(",");
    await client.query(
      `INSERT INTO public.customers (name, email, country, avatar_url, created_at) VALUES ${values}`,
    );
  }
}

function pgLiteral(value: string | number): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}

// Real (not AI-generated) headshot photos from randomuser.me's stable,
// well-known portrait set — 100 per gender, cycled deterministically so
// regenerating the seed produces the same avatar for the same customer.
function avatarUrl(i: number): string {
  const gender = i % 2 === 0 ? "men" : "women";
  return `https://randomuser.me/api/portraits/${gender}/${i % 100}.jpg`;
}
