import { z } from "zod";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { resolveTable } from "@/app/api/data/crud";
import { permission } from "@/lib/auth/permission";
import { sse } from "@/lib/sse";
import { subscribe, rowTopic, commentTopic } from "@/lib/live-broadcast";
import { canonicalPkKey } from "@/lib/data/pk-key";
import { Channel } from "@/lib/channel";
import type { LiveEvent } from "@/lib/types";

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  pk: z.string().optional(),
});

async function* liveEvents(topics: string[], signal: AbortSignal): AsyncGenerator<LiveEvent> {
  const channel = new Channel<LiveEvent>();
  const unsubscribers = topics.map((t) => subscribe(t, (e) => channel.push(e)));
  const onAbort = () => channel.end();
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort);
  try {
    yield* channel;
  } finally {
    signal.removeEventListener("abort", onAbort);
    for (const unsub of unsubscribers) unsub();
  }
}

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const GET = handler(getQuery, getRouteParams, async function GET(req, { schema, pk: pkParam }, { connection, table }) {
  await permission.connection(connection, "read");
  const { conn, table: resolved } = await resolveTable(connection, schema, table);
  const topics = [rowTopic(conn.id, resolved.schema, table)];
  if (pkParam) topics.push(commentTopic(conn.id, resolved.schema, table, canonicalPkKey(JSON.parse(pkParam))));
  return sse(liveEvents(topics, req.signal));
});
