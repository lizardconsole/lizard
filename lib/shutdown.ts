import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { createGlobal } from "@/lib/global";
import { once } from "@/lib/promise";

export type ShutdownHandler = () => unknown;
export type OnShutdown = (handler: ShutdownHandler) => void;

const EXIT_CODES = { SIGTERM: 143, SIGINT: 130 } as const;
const SIGNALS = ["SIGTERM", "SIGINT"] as const;
const SHUTDOWN_TIMEOUT_MS = 5_000;

export function createShutdownListener(): OnShutdown {
  const handlers = new Set<ShutdownHandler>();
  let registered = false;

  function runAll(): Promise<unknown> {
    const done = Promise.allSettled([...handlers].map((handler) => Promise.try(handler)));
    return Promise.race([done, sleep(SHUTDOWN_TIMEOUT_MS, undefined, { ref: false })]);
  }

  function register(): void {
    if (registered) return;
    registered = true;
    process.on("beforeExit", () => void once(runAll));
    for (const signal of SIGNALS) {
      process.once(signal, () => void once(runAll).finally(() => process.exit(EXIT_CODES[signal])));
    }
  }

  return function onShutdown(handler: ShutdownHandler): void {
    handlers.add(handler);
    register();
  };
}

export const onShutdown = createGlobal("shutdown.listener", createShutdownListener);
