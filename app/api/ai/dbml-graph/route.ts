import { z } from "zod";
import { handler, createBody } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import type { DBMLDiagramGraph } from "@/lib/dbml-diagram-graph";
import { parseDBMLToGraph } from "./parse";

const DBML_MAX_LENGTH = 2_000_000;

const DBML_MAX_PIECES = 200;

const body = createBody(
  z.object({
    dbml: z
      .array(z.string())
      .max(DBML_MAX_PIECES)
      .refine((pieces) => pieces.reduce((n, p) => n + p.length, 0) <= DBML_MAX_LENGTH, "DBML is too long to draw"),
  }),
);

export const POST = handler(body, async function POST(_req, { dbml }): Promise<DBMLDiagramGraph> {
  await permission();
  return parseDBMLToGraph(dbml);
});
