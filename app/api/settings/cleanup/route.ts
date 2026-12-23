import { z } from "zod";
import { abort, createBody, createSearchParams, handler } from "@/lib/handler";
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

function targetConnectionIds(ids: string[] | undefined, id: string | undefined): string[] {
  if (ids?.length) return ids;
  return id ? [id] : [];
}

export const GET = handler(getQuery, async function GET(_req, query) {
  const user = await permission.admin();
  const ids = targetConnectionIds(query.connection?.length ? query.connection : query.connectionIds, query.connectionId);
  return await getConnectionCleanupStats(ids.length > 0 ? ids : undefined, user.id);
});

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission.admin();
  const targetIds = targetConnectionIds(body.connectionIds, body.connectionId);
  if (body.scope === "connection" && targetIds.length === 0) {
    abort.badRequest("At least one connection is required when scope is connection");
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
  return result;
});
