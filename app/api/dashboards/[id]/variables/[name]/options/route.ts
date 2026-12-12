import type { DashboardVariableParams, ParamsProps } from "@/lib/types/route";
import type { QueryRequest } from "@/lib/types";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { runGuardedQuery } from "@/lib/execute";
import { getDashboard } from "@/lib/metadata/dashboard";
import { assertDashboardAccess } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { autocompleteSuggestSql, DEFAULT_AUTOCOMPLETE_LIMIT } from "@/lib/dashboard-variables";
import { DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS } from "@/config";

const bodySchema = z.object({ q: z.string().default("") });

export async function POST(req: Request, { params }: ParamsProps<DashboardVariableParams>) {
  try {
    const user = await permission();
    const { id, name } = await params;
    const dash = await getDashboard(id);
    if (!dash) return fail(new Error("Dashboard not found"));
    await assertDashboardAccess(user, dash);
    const { q } = bodySchema.parse(await req.json().catch(() => ({})));
    const variable = dash.variables.find((v) => v.name === name);
    let request: QueryRequest;
    if (variable?.type === "autocomplete") {
      request = {
        target: variable.target,
        connections: variable.connections,
        sql: autocompleteSuggestSql(variable.sql, q, variable.dialect),
        dialect: variable.dialect,
        maxRows: variable.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT,
      };
    } else if (variable?.type === "select" && variable.source.kind === "query") {
      const { source } = variable;
      request = { target: source.target, connections: source.connections, sql: source.sql, dialect: source.dialect };
    } else {
      return fail(new Error(`Variable ${name} has no options query`));
    }
    request.cacheSeconds = DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS;
    return ok(await runGuardedQuery(request, { actor: user.id, signal: req.signal }));
  } catch (e) {
    return fail(e);
  }
}
