import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createBody, createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { getConnectionCleanupStats, cleanMetadata } from "@/lib/metadata/store";
import { invalidateCatalog } from "@/lib/introspect/catalog";

const getQuery = createSearchParams({
  connection: z.array(z.string()).optional(),
  connectionId: z.string().optional(),
  connectionIds: z.array(z.string()).optional(),
});

const cleanupBodySchema = z.object({
  scope: z.enum(["global", "connection"]),
  connectionId: z.string().optional(),
  connectionIds: z.array(z.string()).optional(),
  target: z.enum(["currentUser", "allUsers"]).default("currentUser"),
  userPrefs: z.boolean().optional(),
  dashboardPins: z.boolean().optional(),
  savedViews: z.boolean().optional(),
  comments: z.boolean().optional(),
  orphanTags: z.boolean().optional(),
  labels: z.boolean().optional(),
  tags: z.boolean().optional(),
  preferences: z.boolean().optional(),
  overrides: z.boolean().optional(),
  virtualFks: z.boolean().optional(),
  teamGrants: z.boolean().optional(),
});

const getBody = createBody(cleanupBodySchema);

export async function GET(req: Request) {
  try {
    const user = await permission.admin();
    const query = getQuery(req);
    const connectionIds = query.connection?.length
      ? query.connection
      : query.connectionIds?.length
        ? query.connectionIds
        : query.connectionId
          ? [query.connectionId]
          : undefined;
    const stats = await getConnectionCleanupStats(connectionIds, user.id);
    return ok(stats);
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await permission.admin();
    const body = await getBody(req);

    const targetIds = body.connectionIds?.length ? body.connectionIds : body.connectionId ? [body.connectionId] : [];

    if (body.scope === "connection" && targetIds.length === 0) {
      return fail(new Error("At least one connection is required when scope is connection"));
    }

    const result = await cleanMetadata({
      ...body,
      connectionIds: targetIds,
      userId: user.id,
    });

    if (targetIds.length > 0) {
      for (const id of targetIds) invalidateCatalog(id);
    } else {
      invalidateCatalog();
    }

    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
