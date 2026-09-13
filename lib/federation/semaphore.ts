export class Semaphore {
  private available: number;
  private readonly queue: (() => void)[] = [];

  constructor(max: number) {
    this.available = max;
  }

  async acquire(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) throw new Error("Aborted while waiting for a permit");
    if (this.available > 0) {
      this.available--;
      return () => this.release();
    }
    return new Promise<() => void>((resolve, reject) => {
      const grant = () => {
        this.available--;
        signal.removeEventListener("abort", onAbort);
        resolve(() => this.release());
      };
      const onAbort = () => {
        const i = this.queue.indexOf(grant);
        if (i === -1) return;
        this.queue.splice(i, 1);
        reject(new Error("Aborted while waiting for a permit"));
      };
      this.queue.push(grant);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private release(): void {
    this.available++;
    const next = this.queue.shift();
    if (next) next();
  }
}
