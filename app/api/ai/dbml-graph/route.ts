import { z } from "zod";
import { handler, createBody } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import type { DbmlDiagramGraph } from "@/lib/dbml-diagram-graph";
import { parseDbmlToGraph } from "./parse";

const DBML_MAX_LENGTH = 2_000_000;

const body = createBody(z.object({ dbml: z.string().max(DBML_MAX_LENGTH) }));

export const POST = handler.schema(body, async function POST(_req, { dbml }): Promise<DbmlDiagramGraph> {
  await permission();
  return parseDbmlToGraph(dbml);
});
