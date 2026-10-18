import { z } from "zod";
import { handler, createBody } from "@/lib/handler";
import { requireUser } from "@/lib/auth/session";
import { cached, hashKey } from "@/lib/cache";
import type { DbmlDiagramGraph } from "@/lib/dbml-diagram-graph";
import { parseDbmlToGraph } from "./parse";

const DBML_GRAPH_TTL_SECONDS = 60 * 60;

const body = createBody(z.object({ dbml: z.string() }));

export const POST = handler.schema(body, async function POST(_req, { dbml }): Promise<DbmlDiagramGraph> {
  await requireUser();
  return cached(["dbml-graph", hashKey(dbml)], () => parseDbmlToGraph(dbml), { ttl: DBML_GRAPH_TTL_SECONDS });
});
