import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard, updateDashboard, listDashboards, listPinnedDashboardIds } from "@/lib/metadata/store";
import { requireUser, requireEditor, filterReadablePanels } from "@/lib/auth/session";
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

    const pinned = listPinnedDashboardIds(user.id);
    const page = listDashboards({ userId: user.id, isAdmin: user.role === "admin", q, limit });
    let rows = page.rows.map((d) => ({ ...filterReadablePanels(user, d), pinned: pinned.has(d.id) }));
    // Applied after the page, deliberately: pins are per-user state in a
    // separate table, and the set is tiny (the sidebar shows five), so
    // filtering here beats joining it into the visibility query.
    if (pinnedOnly) rows = rows.filter((d) => d.pinned);

    return ok(rows, { headers: { "X-Total-Count": String(pinnedOnly ? rows.length : page.total) } });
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
        layout: z.enum(["grid", "solo"]).optional(),
      })
      .parse(await req.json());
    const dashboard = addDashboard({
      name: body.name,
      ownerId: user.id,
      refreshSeconds: body.refreshSeconds ?? null,
      shared: body.shared,
      tags: body.tags,
    });
    // Grid is addDashboard's implicit default (no options row yet), so this
    // only writes when the caller actually chose solo.
    if (body.layout === "solo") updateDashboard(dashboard.id, { options: { layout: "solo" } });
    return ok(dashboard, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
