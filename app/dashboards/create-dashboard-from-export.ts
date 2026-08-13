// Shared by the library's Import dialog and the settings page's History
// tab ("new dashboard from this version") — both start from a
// DashboardExport, just sourced differently (pasted/uploaded JSON vs. an
// already-stored version snapshot), and both want the same "create a shell,
// then variables, then panels" sequence.
import type { DashboardExport } from "@/lib/dashboard-export";

export interface CreateFromExportOverrides {
  // DashboardExport itself carries no sharing/tag info (see its own doc
  // comment) — a caller that wants those set (e.g. the same
  // name/tags/shared/layout dialog "Duplicate dashboard" uses) passes them
  // here instead. Omitted fields fall back to the export's own value
  // (name) or the server's own default (tags/shared/layout).
  name?: string;
  tags?: string[];
  shared?: boolean;
  teamIds?: string[];
  layout?: "solo" | "grid";
}

export async function createDashboardFromExport(
  parsed: DashboardExport,
  overrides?: CreateFromExportOverrides,
): Promise<string> {
  const res = await fetch("/api/dashboards", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: overrides?.name ?? parsed.name,
      refreshSeconds: parsed.refreshSeconds,
      tags: overrides?.tags,
      shared: overrides?.shared,
      teamIds: overrides?.teamIds,
      layout: overrides?.layout ?? (parsed.panels.length === 1 ? "solo" : "grid"),
    }),
  });
  const dash = await res.json();
  if (!res.ok) throw new Error(dash.error ?? "Couldn't create dashboard");

  if (parsed.variables.length > 0) {
    await fetch(`/api/dashboards/${dash.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variables: parsed.variables }),
    });
  }
  const results = await Promise.allSettled(
    parsed.panels.map((p) =>
      fetch(`/api/dashboards/${dash.id}/panels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spec: p.spec, pos: { x: p.x, y: p.y, w: p.w, h: p.h } }),
      }),
    ),
  );
  const failed = results.filter((r) => r.status === "rejected" || (r.status === "fulfilled" && !r.value.ok)).length;
  if (failed > 0) throw new Error(`Dashboard created, but ${failed} panel(s) failed to import`);

  return dash.id as string;
}
