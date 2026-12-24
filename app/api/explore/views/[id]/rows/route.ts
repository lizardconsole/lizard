import type { IdParams, ParamsProps } from "@/lib/types/route";
import type { DBEngine } from "@/lib/types";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { runGuardedQuery } from "@/lib/execute";
import { permission } from "@/lib/auth/permission";
import { getDialect } from "@/app/api/database/registry";
import { applyViewStateLocally, buildViewShape, EMPTY_VIEW_STATE, isEmptyViewState } from "@/lib/data/view-query";
import { viewQueryStateSchema } from "@/lib/schemas/view-query";
import { findVisibleView } from "../../visible-view";

const bodySchema = z.object({
  state: viewQueryStateSchema.default(() => EMPTY_VIEW_STATE),
});

export async function POST(req: Request, { params }: ParamsProps<IdParams>) {
  try {
    const user = await permission();
    const view = await findVisibleView(user, (await params).id);
    await permission.connections(view.connections);
    const { state } = bodySchema.parse(await req.json().catch(() => ({})));
    const query = { ...view.spec.query, connections: view.connections };
    const options = { actor: user.id, signal: req.signal };

    if (query.dialect === "mongo") {
      return ok(applyViewStateLocally(await runGuardedQuery(query, options), state));
    }
    if (isEmptyViewState(state)) return ok(await runGuardedQuery(query, options));
    const { columns } = await runGuardedQuery({ ...query, maxRows: 0 }, options);
    const { shape, params: values } = buildViewShape(state, columns, getDialect(query.dialect as DBEngine));
    return ok(await runGuardedQuery({ ...query, shape, params: values }, options));
  } catch (e) {
    return fail(e);
  }
}
