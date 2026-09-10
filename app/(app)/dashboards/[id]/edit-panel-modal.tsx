"use client";

import { useEffect, useState } from "react";
import type { BlockSpec, DashboardVariable, Panel, QueryResult } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button as AsyncButton } from "@/components/button";
import { SqlEditor } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";
import { useAction } from "@/hooks/use-action";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { FixQueryButton } from "@/components/ai/fix-query-button";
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
  const [result, setResult] = useState<QueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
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

  const sqlDirty = sql !== spec.query.sql;
  // Returns the promise so the button can own the spinner and offer the cancel.
  const runEdited = () => {
    const next = { ...spec, query: { ...spec.query, sql } };
    setSpec(next);
    return run(next);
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
              <div
                className="flex-1 min-h-0 max-lg:min-h-64 panel p-3 flex flex-col"
                style={{ background: "var(--background)" }}
              >
                <div className="text-[13px] font-medium mb-2 shrink-0">{spec.title}</div>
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

              <div className="shrink-0 space-y-2">
                <SqlEditor value={sql} onChange={setSql} minRows={5} />
                <div className="flex flex-wrap items-center gap-2">
                  <AsyncButton
                    variant="secondary"
                    disabled={!sql.trim()}
                    onClick={runEdited}
                    onCancel={run.abort}
                    cancelLabel="Cancel query"
                  >
                    Run preview
                  </AsyncButton>
                  {queryError && config.features.ai && (
                    <FixQueryButton
                      title={spec.title}
                      query={{ ...spec.query, sql }}
                      error={queryError}
                      onFixed={(fixed) => {
                        setSpec((s) => ({
                          ...s,
                          query: { ...s.query, target: fixed.target, connections: fixed.connections, dialect: fixed.dialect },
                        }));
                        setSql(fixed.sql);
                      }}
                      onError={setQueryError}
                    />
                  )}
                  {sqlDirty && (
                    <span className="text-[12px]" style={{ color: "var(--warning)" }}>
                      SQL changed — run preview before saving
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="w-full lg:w-72 shrink-0 min-h-0 flex flex-col gap-3">
              <div className="flex-1 min-h-0 overflow-y-auto max-lg:overflow-visible scrollbar-thin">
                {result ? (
                  <SpecControls spec={spec} result={result} onChange={setSpec} />
                ) : (
                  <Skeleton className="h-24 w-full" />
                )}
              </div>
              <AsyncButton className="w-full justify-center shrink-0" disabled={busy || sqlDirty} onClick={save}>
                Save changes
              </AsyncButton>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
