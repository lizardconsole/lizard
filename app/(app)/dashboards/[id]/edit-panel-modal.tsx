"use client";

import { toast } from "sonner";
import { useEffect, useState } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import type { BlockSpec, DashboardVariable, Panel, QueryResult } from "@/lib/types";
import { resolveQueryTarget } from "@/lib/query-target";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { SectionLabel } from "@/components/charts/panel-editor-sections";
import { PanelShell } from "@/components/charts/panel-shell";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { useConnectionsByName } from "@/components/connections/use-connections";
import { useSqlCompletionSchema } from "@/components/browse/use-sql-completion";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { SqlEditor } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";
import { useAction } from "@/hooks/action";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { FixAiSettings, FixQueryButton } from "@/components/ai/fix-query-button";
import { genKey } from "@/lib/gen-key";
import type { AiSettingsValue } from "@/components/ai/ai-settings";
import { config } from "@/config/client";
import { validatePanelSpec } from "./validate-panel-spec";

interface EditPanelModalProps {
  panel: Panel;
  variables: DashboardVariable[];
  onClose(): void;
  onSave(spec: BlockSpec): Promise<void> | void;
}

interface QueryDraft {
  sql: string;
  conns: string[];
}

interface PreviewState {
  result: QueryResult | null;
  error: string | null;
}

interface PanelPreviewProps {
  spec: BlockSpec;
  preview: PreviewState;
}

function PanelPreview({ spec, preview }: PanelPreviewProps) {
  if (preview.error) {
    return (
      <div className="rounded-md border px-4 py-3 text-[13px]" style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}>
        {preview.error}
      </div>
    );
  }
  if (preview.result) return <BlockRenderer spec={spec} result={preview.result} height="100%" />;
  return <Skeleton className="h-full w-full" />;
}

interface PanelActionsProps {
  title: string;
  query: BlockSpec["query"];
  error: string | null;
  settings: AiSettingsValue | undefined;
  canRun: boolean;
  onRun(): unknown;
  onCancel(): void;
  onFixed(fixed: BlockSpec["query"]): void;
  onError(message: string): void;
}

function PanelActions({ title, query, error, settings, canRun, onRun, onCancel, onFixed, onError }: PanelActionsProps) {
  return (
    <>
      {error && config.features.ai && (
        <FixQueryButton title={title} query={query} error={error} hasVariables settings={settings} onFixed={onFixed} onError={onError} />
      )}
      <Button variant="secondary" disabled={!canRun} onClick={onRun} onCancel={onCancel} cancelLabel="Cancel query">
        Run preview
      </Button>
    </>
  );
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
  const { target, dialect } = resolveQueryTarget(draft.conns, connectionsByName);
  const completion = useSqlCompletionSchema(draft.conns);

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
          sql: substituteVariables(s.query.sql, variables, s.query.dialect),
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

  const queryDirty = draft.sql !== spec.query.sql || JSON.stringify(draft.conns) !== JSON.stringify(spec.query.connections);
  const draftQuery = { ...spec.query, sql: draft.sql, connections: draft.conns, target, dialect };
  const canRun = !!draft.sql.trim() && draft.conns.length > 0;
  const runEdited = () => {
    const next = { ...spec, query: draftQuery };
    setSpec(() => next);
    return run(next);
  };

  function onFixed(fixed: BlockSpec["query"]) {
    const next = { ...spec, query: { ...spec.query, ...fixed } };
    setSpec(() => next);
    setDraft((d) => {
      d.sql = fixed.sql;
      d.conns = fixed.connections;
    });
    run(next);
  }

  async function save() {
    const next = queryDirty ? { ...spec, query: draftQuery } : spec;
    try {
      validatePanelSpec(next);
      await onSave(next);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save the panel");
      return;
    }
    return onClose();
  }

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
            preview={<PanelPreview spec={spec} preview={preview} />}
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
                  {config.features.ai && (
                    <FixAiSettings prefKey={genKey("ai", "edit-panel-settings", draft.conns)} onChange={setSettings} />
                  )}
                </div>
                <SqlEditor
                  value={draft.sql}
                  onChange={(sql) =>
                    setDraft((d) => {
                      d.sql = sql;
                    })
                  }
                  dialect={dialect}
                  minRows={5}
                  {...completion}
                />
                {queryDirty && (
                  <div className="flex justify-end">
                    <span className="text-[12px]" style={{ color: "var(--warning)" }}>
                      Query changed — run preview to see updated results
                    </span>
                  </div>
                )}
              </>
            }
            actions={
              <PanelActions
                title={spec.title}
                query={draftQuery}
                error={preview.error}
                settings={settings}
                canRun={canRun}
                onRun={runEdited}
                onCancel={run.abort}
                onFixed={onFixed}
                onError={(message) =>
                  setPreview((p) => {
                    p.error = message;
                  })
                }
              />
            }
            sidebar={
              preview.result ? (
                <SpecControls spec={spec} result={preview.result} onChange={(next) => setSpec(() => next)} />
              ) : (
                <Skeleton className="h-24 w-full" />
              )
            }
            save={
              <Button className="w-full justify-center" disabled={busy || !canRun} onClick={save}>
                Save changes
              </Button>
            }
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
