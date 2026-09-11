"use client";

import { useEffect, useState } from "react";
import type { BlockSpec, DashboardVariable, DbEngine, Panel, QueryResult, SqlDialect } from "@/lib/types";
import { requiresFederation } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { ConnectionsUsedBadge } from "@/components/charts/connections-used-badge";
import { SectionDivider, SectionLabel } from "@/components/charts/panel-editor-sections";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { useConnectionsByName } from "@/components/connections/use-connections";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button as AsyncButton } from "@/components/button";
import { SqlEditor } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";
import { useAction } from "@/hooks/use-action";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { FixQueryButton } from "@/components/ai/fix-query-button";
import { AiSettings, type AiSettingsValue } from "@/components/ai/ai-settings";
import { config } from "@/config/client";

export function EditPanelModal({
  panel,
  variables,
  onClose,
  onSave,
}: {
  panel: Panel;
  variables: DashboardVariable[];
  onClose: () => void;
  onSave: (spec: BlockSpec) => Promise<void> | void;
}) {
  const [spec, setSpec] = useState<BlockSpec>(panel.spec);
  const [sql, setSql] = useState(panel.spec.query.sql);
  const [conns, setConns] = useState<string[]>(panel.spec.query.connections);
  const [settings, setSettings] = useState<AiSettingsValue>();
  const [result, setResult] = useState<QueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);

  const connectionsByName = useConnectionsByName(conns);
  const target: "single" | "federated" = requiresFederation(
    conns.map((n) => connectionsByName.get(n)?.engine).filter((e): e is DbEngine => !!e),
  )
    ? "federated"
    : "single";
  const dialect: SqlDialect =
    target === "federated" ? "duckdb" : ((connectionsByName.get(conns[0])?.engine as SqlDialect) ?? "postgres");

  const run = useAction(async (s: BlockSpec, signal) => {
    setQueryError(null);
    try {
      setResult(
        await request.post<QueryResult>(
          "/api/query",
          {
            target: s.query.target,
            connections: s.query.connections,
            sql: substituteVariables(s.query.sql, variables),
            dialect: s.query.dialect,
          },
          { signal },
        ),
      );
    } catch (e) {
      // Caught rather than rethrown: the mount effect below calls this with
      // nowhere to put a rejection, and a query failure belongs in the panel
      // as text, not as an unhandled promise.
      if (!isAbortError(e)) setQueryError(e instanceof Error ? e.message : "query failed");
    }
  });
  const busy = run.pending;

  useEffect(() => {
    run(panel.spec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const queryDirty = sql !== spec.query.sql || JSON.stringify(conns) !== JSON.stringify(spec.query.connections);
  // Returns the promise so the button can own the spinner and offer the cancel.
  const runEdited = () => {
    const next = { ...spec, query: { ...spec.query, sql, connections: conns, target, dialect } };
    setSpec(next);
    return run(next);
  };

  const onFixed = (fixed: BlockSpec["query"]) => {
    setSpec((s) => ({ ...s, query: { ...s.query, ...fixed } }));
    setSql(fixed.sql);
    setConns(fixed.connections);
  };

  const save = async () => {
    await onSave(spec);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton fullScreen>
        <div className="min-h-0 flex-1 flex flex-col p-5 gap-4">
          <div className="text-[14px] font-semibold pr-8">Edit panel</div>

          <div className="flex-1 min-h-0 flex max-lg:flex-col gap-5 min-w-0 max-lg:overflow-y-auto max-lg:scrollbar-thin">
            <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
              <div className="flex-1 min-h-0 max-lg:min-h-64 flex flex-col p-3">
                <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
                  <div className="text-[13px] font-medium">{spec.title}</div>
                  <ConnectionsUsedBadge names={spec.query.connections} />
                </div>
                <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
                  {queryError ? (
                    <div
                      className="rounded-md border px-4 py-3 text-[13px]"
                      style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
                    >
                      {queryError}
                    </div>
                  ) : result ? (
                    <BlockRenderer spec={spec} result={result} height="100%" />
                  ) : (
                    <Skeleton className="h-full w-full" />
                  )}
                </div>
              </div>

              <SectionDivider />

              <div className="shrink-0 space-y-2">
                <SectionLabel>Data source</SectionLabel>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <ConnectionScopePicker value={conns} onChange={setConns} autoSelectFirst className="max-w-md flex-1" />
                  {config.features.ai && <AiSettings prefKey="ai-edit-panel-settings" onChange={setSettings} />}
                </div>
                <SqlEditor value={sql} onChange={setSql} minRows={5} />
                {queryDirty && (
                  <div className="flex justify-end">
                    <span className="text-[12px]" style={{ color: "var(--warning)" }}>
                      Query changed — run preview before saving
                    </span>
                  </div>
                )}
              </div>

              <div className="mt-auto shrink-0 space-y-2">
                <SectionDivider />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {queryError && config.features.ai && (
                    <FixQueryButton
                      title={spec.title}
                      query={{ ...spec.query, sql, connections: conns, target, dialect }}
                      error={queryError}
                      settings={settings}
                      onFixed={onFixed}
                      onError={setQueryError}
                    />
                  )}
                  <AsyncButton
                    variant="secondary"
                    disabled={!sql.trim() || conns.length === 0}
                    onClick={runEdited}
                    onCancel={run.abort}
                    cancelLabel="Cancel query"
                  >
                    Run preview
                  </AsyncButton>
                </div>
              </div>
            </div>

            <div className="w-full lg:w-72 shrink-0 min-h-0 flex flex-col gap-3 lg:border-l lg:border-border lg:pl-5">
              <div className="flex-1 min-h-0 overflow-y-auto max-lg:overflow-visible scrollbar-thin">
                {result ? (
                  <SpecControls spec={spec} result={result} onChange={setSpec} />
                ) : (
                  <Skeleton className="h-24 w-full" />
                )}
              </div>
              <div className="mt-auto shrink-0 space-y-2">
                <SectionDivider />
                <AsyncButton className="w-full justify-center" disabled={busy || queryDirty} onClick={save}>
                  Save changes
                </AsyncButton>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
