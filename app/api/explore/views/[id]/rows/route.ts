import type { DBEngine } from "@/lib/types";
import { z } from "zod";
import { createParams, handler } from "@/lib/handler";
import { runGuardedQuery } from "@/lib/execute";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { getDialect } from "@/app/api/database/registry";
import { applyViewStateLocally, buildViewShape, EMPTY_VIEW_STATE, isEmptyViewState } from "@/lib/data/view-query";
import { viewQueryStateSchema } from "@/lib/schemas/view-query";
import { findVisibleView } from "../../visible-view";

const bodySchema = z.object({
  state: viewQueryStateSchema.default(() => EMPTY_VIEW_STATE),
});

const getRouteParams = createParams({ id: z.string() });

export const POST = handler(getRouteParams, async function POST(req, { id }) {
  const user = await permission();
  const view = await findVisibleView(user, id);
  await permission.connections(view.connections);
  const { state } = bodySchema.parse(await req.json().catch(() => ({})));
  const query = { ...view.spec.query, connections: view.connections };
  const options = { actor: actorOf(user), signal: req.signal };

  if (query.dialect === "mongo") return applyViewStateLocally(await runGuardedQuery(query, options), state);
  if (isEmptyViewState(state)) return runGuardedQuery(query, options);
  const { columns } = await runGuardedQuery({ ...query, maxRows: 0 }, options);
  const { shape, params: values } = buildViewShape(state, columns, getDialect(query.dialect as DBEngine));
  return runGuardedQuery({ ...query, shape, params: values }, options);
});
