// Orchestrator for the whole dummy fleet: reads SEED_* env vars, seeds each
// enabled dataset, then registers connections/virtual FKs/a demo dashboard
// into Lizard's own data/lizard.sqlite. One container does everything that
// used to be split across per-service docker-entrypoint-initdb.d scripts
// plus a manually-run `npm run db:seed-connections`.
import { getDb } from "./lib/sqlite.js";
import { seedUsersService } from "./datasets/users-service.js";
import { seedOrdersService } from "./datasets/orders-service.js";
import { seedSupportService } from "./datasets/support-service.js";
import { seedEventsService } from "./datasets/events-service.js";
import { seedPagila } from "./fetched/pagila.js";
import { seedSakila } from "./fetched/sakila.js";
import { seedConnections } from "./metadata/connections.js";
import { seedVirtualFks } from "./metadata/virtual-fks.js";
import { seedDemoDashboard } from "./metadata/demo-dashboard.js";

function envBool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return v.toLowerCase() !== "false" && v !== "0";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// A `depends_on: condition: service_healthy` healthcheck passing doesn't
// guarantee the server is actually accepting new connections yet — MySQL in
// particular can report healthy via `mysqladmin ping` moments before its
// real listener is ready, which shows up here as ECONNREFUSED/ECONNRESET.
// Retrying is safe because every dataset's own presence-check (see
// datasets/*.ts) makes re-entry idempotent — a retry just repeats the same
// "does this exist yet" guard, never double-inserts.
function isTransientConnectionError(err: unknown): boolean {
  const code = (err as { code?: string } | undefined)?.code;
  return code === "ECONNREFUSED" || code === "ECONNRESET";
}

// A dataset failing (offline fetch, unreachable container) must not abort the
// rest of the run — especially now that connection/dashboard registration
// live in this same process.
async function tryDataset(name: string, fn: () => Promise<void>): Promise<boolean> {
  const MAX_ATTEMPTS = 5;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      await fn();
      return true;
    } catch (err) {
      const isLastAttempt = attempt === MAX_ATTEMPTS;
      if (isTransientConnectionError(err) && !isLastAttempt) {
        console.log(`[seed] ${name}: not accepting connections yet (attempt ${attempt}/${MAX_ATTEMPTS}), retrying...`);
        await sleep(2000);
        continue;
      }
      console.warn(`[seed] WARNING: ${name} failed: ${(err as Error).message} — skipping`);
      return false;
    }
  }
  return false;
}

async function main() {
  const enabled = {
    users_service: envBool("SEED_USERS_SERVICE", true),
    orders_service: envBool("SEED_ORDERS_SERVICE", true),
    support_service: envBool("SEED_SUPPORT_SERVICE", true),
    events_service: envBool("SEED_EVENTS_SERVICE", true),
    pagila: envBool("SEED_PAGILA", true),
    sakila: envBool("SEED_SAKILA", true),
  };
  const seedDemoDashboardEnabled = envBool("SEED_DEMO_DASHBOARD", true);

  // Sequential, not Promise.all: this fleet is memory-heavy (two MySQL
  // containers, large Pagila/Sakila dumps), and loading everything at once
  // has been observed to push constrained Docker Desktop memory limits (e.g.
  // the commonly-seen ~2GB default) into OOM-killing a db container mid-load.
  // A one-time setup step trading some wall-clock time for reliability is a
  // good trade.
  const datasets: [string, boolean, () => Promise<void>][] = [
    ["users_service", enabled.users_service, seedUsersService],
    ["orders_service", enabled.orders_service, seedOrdersService],
    ["support_service", enabled.support_service, seedSupportService],
    ["events_service", enabled.events_service, seedEventsService],
    ["pagila", enabled.pagila, seedPagila],
    ["sakila", enabled.sakila, seedSakila],
  ];
  const outcomes: Record<string, boolean> = {};
  for (const [name, on, fn] of datasets) {
    outcomes[name] = on ? await tryDataset(name, fn) : false;
  }
  const {
    users_service: usersOk,
    orders_service: ordersOk,
    support_service: supportOk,
    events_service: eventsOk,
  } = outcomes;

  getDb(); // opens data/lizard.sqlite, applies the schema snapshot on first run

  // Connections register for any dataset the user asked to enable, whether or
  // not seeding that dataset's data actually succeeded (an empty/unreachable
  // database is still a valid thing to have a connection to).
  const registerNames = new Set(
    Object.entries(enabled)
      .filter(([, on]) => on)
      .map(([name]) => name),
  );
  const byName = seedConnections(registerNames);

  if (usersOk && ordersOk && supportOk && eventsOk) {
    seedVirtualFks(byName);
  } else {
    console.log("[seed] virtual fks: skipping — not every custom-domain dataset seeded successfully");
  }

  if (seedDemoDashboardEnabled && usersOk) {
    seedDemoDashboard(byName);
  }

  console.log("[seed] done.");
}

main().catch((err) => {
  console.error("[seed] fatal:", err);
  process.exit(1);
});
