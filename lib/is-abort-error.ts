// A cancel the user asked for, not a failure to report back to them. Lives in
// lib/ rather than components/ai/ai-stream.ts because it long since stopped
// being an AI concern — connection tests and the async Button use it too.
export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}
