export class CrudError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CrudError";
    this.status = status;
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof AggregateError && !e.message) {
    return e.errors.map((err) => (err instanceof Error ? err.message : String(err))).join("; ");
  }
  return e instanceof Error ? e.message : String(e);
}
