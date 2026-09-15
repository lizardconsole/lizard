"use client";

import { useEffect, useState } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import type { BlockSpec, DashboardVariable, DbEngine, Panel, QueryResult, SqlDialect } from "@/lib/types";
import { requiresFederation } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { SectionLabel } from "@/components/charts/panel-editor-sections";
import { PanelShell } from "@/components/charts/panel-shell";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { useConnectionsByName } from "@/components/connections/use-connections";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button as AsyncButton } from "@/components/button";
import { Input } from "@/components/ui/input";
import { SqlEditor } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";
import { useAction } from "@/hooks/use-action";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { FixQueryButton } from "@/components/ai/fix-query-button";
import { AiSettings, type AiSettingsValue } from "@/components/ai/ai-settings";
import { config } from "@/config/client";

interface EditPanelModalProps {
  panel: Panel;
  variables: DashboardVariable[];
  onClose: () => void;
  onSave: (spec: BlockSpec) => Promise<void> | void;
}

interface QueryDraft {
  sql: string;
  conns: string[];
}

interface PreviewState {
  result: QueryResult | null;
  error: string | null;
}

export function EditPanelModal({ panel, variables, onClose, onSave }: EditPanelModalProps) {
  const [spec, setSpec] = useImmerState<BlockSpec>(panel.spec);
  const [draft, setDraft] = useImmerState<QueryDraft>({
    sql: panel.spec.query.sql,
    conns: panel.spec.query.connections,
  });
  const [settings, setSettings] = useState<AiSettingsValue>();
  const [preview, setPreview] = useImmerState<PreviewState>({ result: null, error: null });

  const connectionsByName = useConnectionsByName(draft.conns);
  const target: "single" | "federated" = requiresFederation(
    draft.conns.map((n) => connectionsByName.get(n)?.engine).filter((e): e is DbEngine => !!e),
  )
    ? "federated"
    : "single";
  const dialect: SqlDialect =
    target === "federated" ? "duckdb" : ((connectionsByName.get(draft.conns[0] ?? "")?.engine as SqlDialect) ?? "postgres");

  const run = useAction(async (s: BlockSpec, signal) => {
    setPreview((p) => {
      p.error = null;
    });
    try {
      const result = await request.post<QueryResult>(
        "/api/query",
        {
          target: s.query.target,
          connections: s.query.connections,
          sql: substituteVariables(s.query.sql, variables),
          dialect: s.query.dialect,
        },
        { signal },
      );
      setPreview((p) => {
        p.result = result;
      });
    } catch (e) {
      if (!isAbortError(e))
        setPreview((p) => {
          p.error = e instanceof Error ? e.message : "query failed";
        });
    }
  });
  const busy = run.pending;

  useEffect(() => {
    run(panel.spec);
  }, []);

  const queryDirty =
    draft.sql !== spec.query.sql || JSON.stringify(draft.conns) !== JSON.stringify(spec.query.connections);
  const runEdited = () => {
    const next = { ...spec, query: { ...spec.query, sql: draft.sql, connections: draft.conns, target, dialect } };
    setSpec(() => next);
    return run(next);
  };

  const onFixed = (fixed: BlockSpec["query"]) => {
    setSpec((s) => {
      s.query = { ...s.query, ...fixed };
    });
    setDraft((d) => {
      d.sql = fixed.sql;
      d.conns = fixed.connections;
    });
  };

  const save = async () => {
    await onSave(spec);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton fullScreen>
        <div className="min-h-0 flex-1 flex flex-col p-5">
          <PanelShell
            header={<div className="text-[14px] font-semibold">Edit panel</div>}
            title={
              <Input
                value={spec.title}
                onChange={(e) =>
                  setSpec((s) => {
                    s.title = e.target.value;
                  })
                }
                className="h-7 max-w-48 text-[13px] font-medium"
              />
            }
            connections={spec.query.connections}
            preview={
              preview.error ? (
                <div
                  className="rounded-md border px-4 py-3 text-[13px]"
                  style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
                >
                  {preview.error}
                </div>
              ) : preview.result ? (
                <BlockRenderer spec={spec} result={preview.result} height="100%" />
              ) : (
                <Skeleton className="h-full w-full" />
              )
            }
            composer={
              <>
                <SectionLabel>Data source</SectionLabel>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <ConnectionScopePicker
                    value={draft.conns}
                    onChange={(conns) =>
                      setDraft((d) => {
                        d.conns = conns;
                      })
                    }
                    autoSelectFirst
                    className="max-w-md flex-1"
                  />
                  {config.features.ai && <AiSettings prefKey="ai-edit-panel-settings" onChange={setSettings} />}
                </div>
                <SqlEditor
                  value={draft.sql}
                  onChange={(sql) =>
                    setDraft((d) => {
                      d.sql = sql;
                    })
                  }
                  minRows={5}
                />
                {queryDirty && (
                  <div className="flex justify-end">
                    <span className="text-[12px]" style={{ color: "var(--warning)" }}>
                      Query changed — run preview before saving
                    </span>
                  </div>
                )}
              </>
            }
            actions={
              <>
                {preview.error && config.features.ai && (
                  <FixQueryButton
                    title={spec.title}
                    query={{ ...spec.query, sql: draft.sql, connections: draft.conns, target, dialect }}
                    error={preview.error}
                    settings={settings}
                    onFixed={onFixed}
                    onError={(message) =>
                      setPreview((p) => {
                        p.error = message;
                      })
                    }
                  />
                )}
                <AsyncButton
                  variant="secondary"
                  disabled={!draft.sql.trim() || draft.conns.length === 0}
                  onClick={runEdited}
                  onCancel={run.abort}
                  cancelLabel="Cancel query"
                >
                  Run preview
                </AsyncButton>
              </>
            }
            sidebar={
              preview.result ? (
                <SpecControls spec={spec} result={preview.result} onChange={(next) => setSpec(() => next)} />
              ) : (
                <Skeleton className="h-24 w-full" />
              )
            }
            save={
              <AsyncButton className="w-full justify-center" disabled={busy || queryDirty} onClick={save}>
                Save changes
              </AsyncButton>
            }
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
