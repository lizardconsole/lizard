import { waitForMetadataDb } from "./lib/metadata-db.js";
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

function isTransientConnectionError(err: unknown): boolean {
  const code = (err as { code?: string } | undefined)?.code;
  return code === "ECONNREFUSED" || code === "ECONNRESET";
}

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
  const { users_service: usersOk, orders_service: ordersOk, support_service: supportOk, events_service: eventsOk } = outcomes;

  const db = await waitForMetadataDb();
  if (!db) {
    console.warn(
      "[seed] WARNING: Lizard's metadata schema never appeared — connections, virtual FKs and the demo dashboard were not registered. Start Lizard, then rerun the seeder.",
    );
    return;
  }

  const registerNames = new Set(
    Object.entries(enabled)
      .filter(([, on]) => on)
      .map(([name]) => name),
  );
  const byName = await seedConnections(db, registerNames);

  if (usersOk && ordersOk && supportOk && eventsOk) {
    await seedVirtualFks(db, byName);
  } else {
    console.log("[seed] virtual fks: skipping — not every custom-domain dataset seeded successfully");
  }

  if (seedDemoDashboardEnabled && usersOk) {
    await seedDemoDashboard(db, byName);
  }

  await db.close();
  console.log("[seed] done.");
}

main().catch((err) => {
  console.error("[seed] fatal:", err);
  process.exit(1);
});
