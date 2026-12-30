import "server-only";
import type { Server } from "node:http";
import { subscribe } from "node:diagnostics_channel";
import { setTimeout as sleep } from "node:timers/promises";
import { createGlobal } from "@/lib/global";
import { once } from "@/lib/promise";

export type ShutdownHandler = () => unknown;
export type OnShutdown = (handler: ShutdownHandler) => void;

interface RequestStartMessage {
  server: Server;
}

const EXIT_CODES = { SIGTERM: 143, SIGINT: 130 } as const;
const SIGNALS = ["SIGTERM", "SIGINT"] as const;
const REQUESTS_TIMEOUT = 5_000;
const HANDLERS_TIMEOUT = 3_000;
const IDLE_CHECK_INTERVAL = 100;

function settleWithin(tasks: Promise<unknown>[], timeout: number): Promise<unknown> {
  return Promise.race([Promise.allSettled(tasks), sleep(timeout, undefined, { ref: false })]);
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    const closeIdle = setInterval(() => server.closeIdleConnections(), IDLE_CHECK_INTERVAL);
    server.close(() => {
      clearInterval(closeIdle);
      resolve();
    });
  });
}

export function createShutdownListener(): OnShutdown {
  const handlers = new Set<ShutdownHandler>();
  const servers = new Set<Server>();
  let registered = false;

  function runHandlers(): Promise<unknown> {
    return settleWithin(
      [...handlers].map((handler) => Promise.try(handler)),
      HANDLERS_TIMEOUT,
    );
  }

  async function shutdown(): Promise<void> {
    await settleWithin([...servers].map(closeServer), REQUESTS_TIMEOUT);
    await once(runHandlers);
  }

  function register(): void {
    if (registered) return;
    registered = true;
    subscribe("http.server.request.start", (message) => servers.add((message as RequestStartMessage).server));
    process.on("beforeExit", () => void once(runHandlers));
    for (const signal of SIGNALS) {
      process.once(signal, () => void once(shutdown).finally(() => process.exit(EXIT_CODES[signal])));
    }
  }

  return function onShutdown(handler: ShutdownHandler): void {
    handlers.add(handler);
    register();
  };
}

export const onShutdown = createGlobal("shutdown.listener", createShutdownListener);
