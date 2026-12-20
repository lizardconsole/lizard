import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { addExploreView, listExploreViews } from "@/lib/metadata/views";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { filterReadable } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

const postSchema = z.object({
  name: z.string().trim().min(1).max(120),
  shared: z.boolean().default(false),
  connections: z.array(z.string()).min(1),
  tags: z.array(z.string()).default([]),
  spec: blockSpecSchema,
});

const getQuery = createSearchParams({
  connection: z.string().min(1).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await permission();
    const { connection } = getQuery(req);
    return ok(await filterReadable(user, await listExploreViews(user.id, connection)));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await permission();
    const body = postSchema.parse(await req.json());
    await permission.connections(body.connections);
    const created = await addExploreView({ ownerId: user.id, ...body });
    return ok(created, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
