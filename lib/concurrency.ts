/**
 * Runs `fn` over `items` with at most `concurrency` in flight at once.
 *
 * The case this exists for is fan-out across the connection registry, which
 * in a microservice-per-database fleet means one host per service. A plain
 * `Promise.all(items.map(fn))` there opens every TCP connection and issues
 * every query in the same tick — a thundering herd that fails on socket and
 * file-descriptor limits well before any individual database is under
 * strain, and that degrades worse the more connections you add.
 *
 * Results stay index-aligned with `items` regardless of completion order,
 * since callers match inputs to outputs positionally.
 *
 * No deadline or skip handling: a caller that needs to abandon slow work
 * partway wants lib/data/global-search.ts's runWithBudget instead, which
 * trades whole-fleet coverage for a latency bound. This one runs everything
 * and rejects if `fn` does, so per-item failure handling belongs in `fn`.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}
