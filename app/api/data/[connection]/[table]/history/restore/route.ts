import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { restoreRowRevision } from "@/app/api/data/crud";
import { getConnection } from "@/lib/metadata/store";
import { history } from "@/lib/metadata";
import { permission } from "@/lib/auth/permission";

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

const getBody = createBody(z.object({ revisionId: z.string().min(1) }));

export const POST = handler(getRouteParams, getBody, async function POST(req, { connection, table }, { revisionId }) {
  const user = await permission.connection(connection, "write");
  const entry = await history.entry(revisionId, req.signal);
  abort.assert(entry, "Revision not found");
  const conn = await getConnection(connection);
  if (!conn || entry.connectionId !== conn.id || entry.table !== table) abort.forbidden("Revision does not belong to this table");
  const row = await restoreRowRevision(revisionId, { signal: req.signal, actor: user.id });
  return { row };
});
