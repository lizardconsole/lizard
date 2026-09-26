export class CrudError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CrudError";
    this.status = status;
  }
}

export class HttpError extends Error {
  response: unknown;
  status: number;
  constructor(response: unknown, status: number) {
    super(typeof response === "string" ? response : `HTTP ${status}`);
    this.name = "HttpError";
    this.response = response;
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
  return e instanceof DOMException && e.name === "AbortError";
}

export function errorMessage(e: unknown): string {
  if (e instanceof AggregateError && !e.message) {
    return e.errors.map((err) => (err instanceof Error ? err.message : String(err))).join("; ");
  }
  return e instanceof Error ? e.message : String(e);
}
