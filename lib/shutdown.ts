export type ShutdownHandler = () => unknown;
export type OnShutdown = (handler: ShutdownHandler) => void;

const EXIT_CODES = { SIGTERM: 143, SIGINT: 130 } as const;
const SIGNALS = ["SIGTERM", "SIGINT"] as const;
const SHUTDOWN_TIMEOUT_MS = 5_000;

export function createShutdownListener(): OnShutdown {
  const handlers = new Set<ShutdownHandler>();
  let registered = false;

  function runAll(): Promise<unknown> {
    const done = Promise.allSettled([...handlers].map(async (handler) => handler()));
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS).unref());
    return Promise.race([done, timeout]);
  }

  function register(): void {
    if (registered) return;
    registered = true;
    process.on("beforeExit", () => void runAll());
    for (const signal of SIGNALS) {
      process.once(signal, () => void runAll().finally(() => process.exit(EXIT_CODES[signal])));
    }
  }

  return function onShutdown(handler: ShutdownHandler): void {
    handlers.add(handler);
    register();
  };
}

const SHUTDOWN_KEY = Symbol.for("lizard.shutdownListener");

export const onShutdown = ((globalThis as Record<symbol, unknown>)[SHUTDOWN_KEY] ??= createShutdownListener()) as OnShutdown;
