"use client";

import { toast } from "sonner";
import { useState as useImmerState } from "@/hooks/immer";
import type { BlockSpec, DashboardVariable, Panel, QueryLanguage, QueryResult, QuerySpec } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { SectionLabel } from "@/components/charts/panel-editor-sections";
import { PanelShell } from "@/components/charts/panel-shell";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { QueryComposer, languageOf, useQueryTarget } from "@/components/query-editor";
import { genKey } from "@/lib/gen-key";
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
  language: QueryLanguage;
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

export function EditPanelModal({ panel, variables, onClose, onSave }: EditPanelModalProps) {
  const [spec, setSpec] = useImmerState<BlockSpec>(panel.spec);
  const [draft, setDraft] = useImmerState<QueryDraft>({
    sql: panel.spec.query.sql,
    conns: panel.spec.query.connections,
    language: languageOf(panel.spec.query.dialect),
  });
  const [preview, setPreview] = useImmerState<PreviewState>({ result: null, error: null });

  const { target, dialect } = useQueryTarget(draft.conns, draft.language);

  const queryDirty =
    draft.sql !== spec.query.sql ||
    dialect !== spec.query.dialect ||
    JSON.stringify(draft.conns) !== JSON.stringify(spec.query.connections);
  const draftQuery: QuerySpec = { target, connections: draft.conns, sql: draft.sql, dialect };
  const canRun = !!draft.sql.trim() && draft.conns.length > 0;

  function onResult(result: QueryResult, query: QuerySpec) {
    setSpec((s) => {
      s.query = query;
    });
    setPreview(() => ({ result, error: null }));
  }

  function onError(message: string, query: QuerySpec) {
    setSpec((s) => {
      s.query = query;
    });
    setPreview((p) => {
      p.error = message;
    });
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
                <QueryComposer
                  connections={draft.conns}
                  onConnectionsChange={(conns) =>
                    setDraft((d) => {
                      d.conns = conns;
                    })
                  }
                  language={draft.language}
                  onLanguageChange={(language) =>
                    setDraft((d) => {
                      d.language = language;
                    })
                  }
                  value={draft.sql}
                  onChange={(sql) =>
                    setDraft((d) => {
                      d.sql = sql;
                    })
                  }
                  onResult={onResult}
                  onError={onError}
                  aiSettingsKey={genKey("ai", "edit-panel-settings", draft.conns)}
                  title={spec.title}
                  variables={variables}
                  runLabel="Run preview"
                  runOnMount={panel.spec.query}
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
            sidebar={
              preview.result ? (
                <SpecControls spec={spec} result={preview.result} onChange={(next) => setSpec(() => next)} />
              ) : (
                <Skeleton className="h-24 w-full" />
              )
            }
            save={
              <Button className="w-full justify-center" disabled={!canRun} onClick={save}>
                Save changes
              </Button>
            }
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
