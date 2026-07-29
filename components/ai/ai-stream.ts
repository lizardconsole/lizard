"use client";

// Client half of the AI routes' SSE contract (see lib/types/ai.ts). Both AI
// entry points — Ask AI and prompt-to-chart — POST a JSON body and read back a
// stream of AiStreamEvent frames, so the frame parsing lives here once rather
// than being written out at each call site.
//
// A generator, mirroring the routes that produce these: the server pipeline is
// `for await (const event of runQuery(...))`, and the consumer reads the same
// way instead of inverting into a callback.
import type { AiStreamEvent } from "@/lib/types";

export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/**
 * POSTs `body` and yields each event as it arrives.
 *
 * A non-OK response is yielded as a single `error` event rather than thrown: to
 * a caller these are the same failure, so routing both through one channel
 * means the UI has one place to render it. Genuine transport failures (and an
 * aborted request) still throw, since only the caller knows whether a Stop
 * click was expected — see isAbortError.
 */
export async function* streamAiEvents<TPlan>(
  url: string,
  body: unknown,
  signal: AbortSignal,
): AsyncGenerator<AiStreamEvent<TPlan>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    const failed = await res.json().catch(() => ({}));
    yield { type: "error", message: failed.error ?? "Request failed" };
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    // Frames are separated by a blank line; a partial one stays in the buffer
    // until the rest of it arrives.
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const line = frame.split("\n").find((l) => l.startsWith("data: "));
      if (line) yield JSON.parse(line.slice(6)) as AiStreamEvent<TPlan>;
    }
  }
}
