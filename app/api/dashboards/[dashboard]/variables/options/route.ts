import type { VariableOption } from "@/lib/types";
import { z } from "zod";
import { createBody, createParams, handler } from "@/lib/handler";
import { errorMessage } from "@/lib/errors";
import { sse } from "@/lib/sse";
import { Channel } from "@/lib/channel";
import { getDashboardVariables } from "@/lib/metadata/dashboard";
import { permission } from "@/lib/auth/permission";
import { defaultDatetimeVariable, withVariableValues } from "@/lib/dashboard-variables";
import { variableValuesSchema } from "@/lib/schemas/dashboard";
import { QUERY_BATCH_MAX_SIZE } from "@/config";
import { sourceOptions } from "../source-options";

const getBody = createBody(
  z.object({
    names: z.array(z.string().min(1)).min(1).max(QUERY_BATCH_MAX_SIZE),
    variables: variableValuesSchema,
  }),
);

const getRouteParams = createParams({ dashboard: z.string() });

interface OptionsResultItem {
  id: string;
  result?: VariableOption[];
  error?: string;
}

export const POST = handler(getBody, getRouteParams, async function POST(req, body, { dashboard }) {
  const user = await permission.dashboard(dashboard);
  const dash = await getDashboardVariables(dashboard);
  const definitions = withVariableValues([...dash.variables, defaultDatetimeVariable(dash.options.datetimeDefault)], body.variables);
  const byName = new Map(dash.variables.map((v) => [v.name, v]));
  const channel = new Channel<OptionsResultItem>();
  const runs = [...new Set(body.names)].map((name) =>
    sourceOptions({ variable: byName.get(name), name, definitions, actor: user.id, signal: req.signal }).then(
      (result) => channel.push({ id: name, result }),
      (e: unknown) => channel.push({ id: name, error: errorMessage(e) }),
    ),
  );
  void Promise.all(runs).finally(() => channel.end());
  return sse(channel[Symbol.asyncIterator]());
});
