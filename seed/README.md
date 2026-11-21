# Dummy database fleet

A local Docker Compose fleet of Postgres/MySQL/MongoDB databases for
developing and testing Lizard against real target databases. `docker compose up`
starts 6 plain db containers, then a one-shot `seeder` container seeds
_everything_ once they're healthy: schema + data for each target database,
**and** connections/virtual FKs/a demo dashboard registered directly into
Lizard's own metadata database (`LIZARD_METADATA_URL`, `data/lizard.sqlite`
by default) once Lizard has created its schema — start the app alongside.

Two kinds of data:

- **A custom cross-engine domain** — a single fake business (customers,
  orders, leads, tickets, page views) spread across all three engines, with
  ids that line up on purpose so Lizard's virtual FKs can join across
  connections and engines for real. `users-db`/`orders-db` are also what
  `tests/integration/core.test.ts` requires. Seeded by default.
- **Well-known public sample datasets** — [Pagila](https://github.com/devrimgunduz/pagila)
  and [Sakila](https://dev.mysql.com/doc/sakila/en/) — fetched from their
  official sources by the seeder, for general browsing/demo purposes
  unrelated to the test suite. Off by default (see below) — large downloads,
  unrelated to the domain the fleet exists to demonstrate.

## Bring it up

```sh
npm run db:up
```

That's the only command needed. `db:up` runs `docker compose up -d --wait`,
which blocks until every db container is healthy and the seeder has run to
completion (or failed loudly, in which case the command exits non-zero).

This fleet is memory-hungry — 6 database containers. The two MySQL ones
(`support-db`/`sakila-db`) are tuned down from their stock defaults (a
128MB InnoDB buffer pool, `performance_schema` on, and other
production-sized settings that idle at ~430MB _empty_) to a much smaller
footprint (~200MB) via `command:` flags in `docker-compose.yml` — plenty
for a dataset this size. If Docker Desktop is still capped low (its default
on some installs is under 2GB), a container can get OOM-killed mid-load —
`docker compose ps -a` shows `Exited (137)` for an OOM kill. Give Docker
Desktop at least 4GB (Settings → Resources → Memory) if you see this, then
just re-run `npm run db:up`; seeding is idempotent, so it picks up wherever
it left off.

## Tear down / reset

```sh
npm run db:down    # stop containers, keep data
npm run db:reset   # stop + delete volumes, then start fresh (re-seeds everything)
```

## What gets seeded, and how to control it

Set any of these in your `.env` to override the default — the container
itself keeps running empty either way. To not run a container at all,
comment out its service block in `docker-compose.yml` (and remove its
`depends_on` entry under `seeder`).

| Env var                | Default | Dataset                                                                                                   |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------------------- |
| `SEED_USERS_SERVICE`   | `true`  | `users-db`: `public.customers` (with a real headshot `avatar_url` per row, for Gallery view), `crm.leads` |
| `SEED_ORDERS_SERVICE`  | `true`  | `orders-db`: `public.products`, `orders`, `order_items`                                                   |
| `SEED_SUPPORT_SERVICE` | `true`  | `support-db`: `tickets`                                                                                   |
| `SEED_EVENTS_SERVICE`  | `true`  | `mongo`: `events_service.page_views`, `sessions`, `carts`, `customer_activity`, view `active_sessions`    |
| `SEED_PAGILA`          | `false` | `pagila-db`, fetched from the official Pagila repo                                                        |
| `SEED_SAKILA`          | `false` | `sakila-db`, fetched from MySQL's official Sakila release                                                 |
| `SEED_DEMO_DASHBOARD`  | `true`  | Demo dashboards owned by the `LIZARD_ADMIN_EMAIL` admin (needs `SEED_USERS_SERVICE`)                      |

Pagila and Sakila are downloaded from the internet by the seeder container;
if there's no internet access at that point, the fetch is skipped with a
warning and that one database just comes up empty — the rest of the fleet is
unaffected.

The seeder is safe to re-run (`docker compose up -d --wait` without `-v`,
which also happens on every plain `docker compose up`): each dataset checks
whether it's already seeded before doing any work, so nothing is
re-inserted or duplicated.

## Connections

| Connection        | Engine   | Host      | Port  | Database          | Notes                                                                            |
| ----------------- | -------- | --------- | ----- | ----------------- | -------------------------------------------------------------------------------- |
| `users_service`   | postgres | localhost | 54321 | `users_service`   | `public.customers`, `crm.leads`                                                  |
| `orders_service`  | postgres | localhost | 54322 | `orders_service`  | `public.products`, `orders`, `order_items`                                       |
| `support_service` | mysql    | localhost | 33061 | `support_service` | `tickets`                                                                        |
| `events_service`  | mongo    | localhost | 27018 | `events_service`  | `page_views`, `sessions`, `carts`, `customer_activity`, `active_sessions` (view) |
| `pagila`          | postgres | localhost | 54323 | `pagila`          | read-only, fetched, off by default                                               |
| `sakila`          | mysql    | localhost | 33062 | `sakila`          | read-only, fetched, off by default                                               |

Mongo publishes on host port **27018**, not the default 27017 — many dev
machines already have a local `mongod` bound to 27017, which silently
intercepts connections meant for this container instead of erroring
(symptom: every Mongo connection shows "Authentication failed" even with
correct credentials). Internally the container still listens on 27017.

Every custom database has separate `lizard_read`/`lizard_write` roles
(password matches the username, e.g. `lizard_read`/`lizard_read`). The
fetched sample datasets (`pagila`/`sakila`) only get a `lizard_read` role —
nothing writes to those. All of this is registered automatically; there's
no manual connection setup needed.

## Login

The seeder's dashboards are owned by the same admin Lizard bootstraps at
startup, so you sign in with your own `.env` values:

- Email: `LIZARD_ADMIN_EMAIL` (defaults to `admin@lizard.local`)
- Password: `LIZARD_ADMIN_PASSWORD`

If that account doesn't exist yet, the seeder creates it from those values.
If it doesn't exist and `LIZARD_ADMIN_PASSWORD` isn't set, the dashboards are
skipped, since they need an owner.

## Virtual FKs

All keyed on `users_service.public.customers.id`, demonstrating Lizard's
cross-connection/cross-engine joins:

- `orders_service.public.orders.customer_id` → `users_service.public.customers.id` (Postgres ↔ Postgres, cross-database)
- `support_service.tickets.customer_id` → `users_service.public.customers.id` (MySQL ↔ Postgres, cross-engine)
- `events_service.page_views.customer_id` → `users_service.public.customers.id` (MongoDB ↔ Postgres, cross-engine)
- `events_service.sessions`, `carts` and `customer_activity`, each by `customer_id`, → `users_service.public.customers.id` (MongoDB ↔ Postgres, cross-engine)

## How the seeder works

`seed/` is a fully self-contained subproject — its own `package.json`
(`pg`/`mysql2`/`mongodb`/`@faker-js/faker` as real dependencies, isolated
from the main app's `package.json`) and its own `tsconfig.json`, compiled
with `tsc` and run as plain `node dist/index.js`. It does **not** import any
of the main app's code; it writes directly to the metadata database named by
`LIZARD_METADATA_URL` (`sqlite://…` or `postgres://…`, see
`seed/src/lib/metadata-db.ts`), replicating — not reusing — the exact
AES-256-GCM encryption (`lib/crypto.ts`) and scrypt password hashing
(`lib/auth/store.ts`) schemes, keyed from the same `LIZARD_ENCRYPTION_KEY`
env var, so passwords/hashes it writes are read back correctly by the real
app. It never creates tables: the schema belongs to the app's migrations, so
after seeding the target databases the seeder waits (up to
`SEED_METADATA_WAIT_SECONDS`, default 600) for the 5 tables it writes
(`connections`/`virtual_fks`/`users`/`dashboards`/`panels`) to exist, then
registers into them. If Lizard never starts within that window it logs a
warning and skips registration — start Lizard and rerun the seeder.

`seed/src/`:

- `datasets/` — the 4 custom-domain databases: connect via the driver, create
  schema, bulk-insert `@faker-js/faker`-generated rows.
- `fetched/` — the 2 public sample datasets: download the official dump
  (Node's built-in `fetch`), load it via `psql`/`mysql`.
- `metadata/` — connections, virtual FKs, and the demo dashboard.
- `index.ts` — reads the `SEED_*` env vars and orchestrates all of the above;
  one dataset failing (e.g. offline) is logged and skipped, not fatal to the
  rest of the run.

To change the seed data, edit `seed/src/**` directly — there's no separate
generated-data step; data is produced and inserted in the same run.
