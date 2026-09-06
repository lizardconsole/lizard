export class CrudError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CrudError";
    this.status = status;
  }
}

export class AbortError extends DOMException {
  constructor(message = "Operation aborted") {
    super(message, "AbortError");
  }
}

export function isAbortError(e: unknown): boolean {
  if (e instanceof AbortError) return true;
  if (e instanceof Error && e.name === "AbortError") return true;
  if (typeof DOMException !== "undefined" && e instanceof DOMException && e.name === "AbortError") return true;
  return false;
}

export function errorMessage(e: unknown): string {
  if (e instanceof AggregateError && !e.message) {
    return e.errors.map((err) => (err instanceof Error ? err.message : String(err))).join("; ");
  }
  return e instanceof Error ? e.message : String(e);
}
