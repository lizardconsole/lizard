import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard, updateDashboard } from "@/lib/metadata/store";
import { requireUser, requireEditor, assertOwnTeams } from "@/lib/auth/session";
import { listDashboardsFor } from "@/lib/metadata/dashboard-list";
import { DEFAULT_DASHBOARD_LIST_LIMIT, MAX_DASHBOARD_LIST_LIMIT } from "@/config";

/**
 * A bounded page of dashboards the caller can see.
 *
 * Never the whole table: this backs both the library page and the sidebar's
 * pinned shortcut, and at a database per microservice a fleet accumulates
 * pages the same way it accumulates connections. `pinned=1` narrows to the
 * caller's pins server-side — the sidebar used to fetch every dashboard and
 * filter to five in the browser.
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? undefined;
    const pinnedOnly = url.searchParams.get("pinned") === "1";
    const limit = Math.min(
      MAX_DASHBOARD_LIST_LIMIT,
      Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_DASHBOARD_LIST_LIMIT),
    );

    const { rows, total } = listDashboardsFor(user, { q, limit, pinnedOnly });
    return ok(rows, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireEditor();
    const body = z
      .object({
        name: z.string().min(1),
        refreshSeconds: z.number().nullable().optional(),
        shared: z.boolean().optional(),
        tags: z.array(z.string()).optional(),
        teamIds: z.array(z.string()).optional(),
        layout: z.enum(["grid", "solo"]).optional(),
        showDatetime: z.boolean().optional(),
      })
      .parse(await req.json());
    await assertOwnTeams(user, body.teamIds ?? []);
    const dashboard = addDashboard({
      name: body.name,
      ownerId: user.id,
      refreshSeconds: body.refreshSeconds ?? null,
      shared: body.shared,
      tags: body.tags,
      teamIds: body.teamIds,
      options: {
        layout: body.layout ?? "grid",
        showDatetime: body.showDatetime ?? false,
      },
    });
    return ok(dashboard, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
