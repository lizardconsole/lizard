import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { resolveTable } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";
import { sse } from "@/lib/sse";
import { subscribe, rowTopic, commentTopic } from "@/lib/live-broadcast";
import { canonicalPkKey } from "@/lib/data/pk-key";
import { Channel } from "@/lib/channel";
import type { LiveEvent } from "@/lib/types";

type Params = ParamsProps<ConnectionTableParams>;

const getQuery = createSearchParams({
  schema: z.string().optional(),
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

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const { schema, pk: pkParam } = getQuery(req);

    const { conn, table: resolved } = await resolveTable(connection, schema, table);
    const topics = [rowTopic(conn.id, resolved.schema, table)];
    if (pkParam) topics.push(commentTopic(conn.id, resolved.schema, table, canonicalPkKey(JSON.parse(pkParam))));

    return sse(liveEvents(topics, req.signal));
  } catch (e) {
    return fail(e);
  }
}
