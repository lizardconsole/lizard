export type ShutdownHandler = () => unknown;
export type OnShutdown = (handler: ShutdownHandler) => void;

const SIGNALS = ["SIGTERM", "SIGINT"] as const;

export function createShutdownListener(): OnShutdown {
  const handlers = new Set<ShutdownHandler>();
  let registered = false;

  function runAll(): Promise<unknown> {
    return Promise.allSettled([...handlers].map(async (handler) => handler()));
  }

  function register(): void {
    if (registered) return;
    registered = true;
    process.on("beforeExit", () => void runAll());
    for (const signal of SIGNALS) {
      process.once(signal, () => void runAll().finally(() => process.kill(process.pid, signal)));
    }
  }

  return function onShutdown(handler: ShutdownHandler): void {
    handlers.add(handler);
    register();
  };
}

export const onShutdown = createShutdownListener();
