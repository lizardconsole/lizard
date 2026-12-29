"use client";

import { useState } from "react";
import { hashKey } from "@tanstack/react-query";
import { toast } from "sonner";
import { useState as useImmerState } from "@/hooks/immer";
import type { BlockSpec, DashboardVariable, Panel, PanelDraft, QueryLanguage, QueryRequest, QueryResult } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { SectionLabel } from "@/components/charts/panel-editor-sections";
import { PanelShell } from "@/components/charts/panel-shell";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { QueryComposer, languageOf, useQueryTarget } from "@/components/query-editor";
import { isSameQuery } from "@/lib/query-target";
import { validatePanelSpec } from "./validate-panel-spec";

interface EditPanelModalProps {
  panel: Panel;
  variables: DashboardVariable[];
  onClose(): void;
  onSave(draft: PanelDraft): Promise<void> | void;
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
  connections: string[];
  preview: PreviewState;
}

function PanelPreview({ spec, connections, preview }: PanelPreviewProps) {
  if (preview.error) {
    return <div className="rounded-md border border-destructive/40 px-4 py-3 text-[13px] text-destructive">{preview.error}</div>;
  }
  if (preview.result) return <BlockRenderer spec={spec} connections={connections} result={preview.result} height="100%" />;
  return <Skeleton className="h-full w-full" />;
}

interface EditSidebarProps {
  spec: BlockSpec;
  preview: PreviewState;
  onChange(spec: BlockSpec): void;
}

function EditSidebar({ spec, preview, onChange }: EditSidebarProps) {
  if (preview.result) return <SpecControls spec={spec} result={preview.result} onChange={onChange} />;
  if (preview.error) return <p className="text-[12px] text-muted-foreground-faint">Field options appear once a preview has run.</p>;
  return <Skeleton className="h-24 w-full" />;
}

export function EditPanelModal(props: EditPanelModalProps) {
  return (
    <Dialog open dismissOnEscape={false} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent showCloseButton fullScreen>
        <EditPanelForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

function EditPanelForm({ panel, variables, onClose, onSave }: EditPanelModalProps) {
  const [title, setTitle] = useState(panel.title);
  const [spec, setSpec] = useImmerState<BlockSpec>(panel.spec);
  const [ranConnections, setRanConnections] = useState(panel.connections);
  const [draft, setDraft] = useImmerState<QueryDraft>({
    sql: panel.spec.query.sql,
    conns: panel.connections,
    language: languageOf(panel.spec.query.dialect),
  });
  const [preview, setPreview] = useImmerState<PreviewState>({ result: null, error: null });

  const { target, dialect, ready } = useQueryTarget(draft.conns, draft.language);

  const queryDirty = !isSameQuery(
    { sql: draft.sql, dialect: ready ? dialect : spec.query.dialect, connections: draft.conns },
    { sql: spec.query.sql, dialect: spec.query.dialect, connections: ranConnections },
  );
  const canSave = !!draft.sql.trim() && draft.conns.length > 0 && (ready || !queryDirty);

  function applyQuery({ target, sql, dialect, connections }: QueryRequest) {
    setSpec((s) => {
      s.query = { target, sql, dialect };
    });
    setRanConnections(connections);
  }

  function onResult(result: QueryResult, query: QueryRequest) {
    applyQuery(query);
    setPreview(() => ({ result, error: null }));
  }

  function onError(message: string, query: QueryRequest) {
    applyQuery(query);
    setPreview((p) => {
      p.error = message;
    });
  }

  async function save() {
    const next: BlockSpec = queryDirty ? { ...spec, query: { target, sql: draft.sql, dialect } } : spec;
    try {
      validatePanelSpec(next);
      await onSave({ title, connections: queryDirty ? draft.conns : ranConnections, spec: next });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the panel");
      return;
    }
    return onClose();
  }

  return (
    <div className="min-h-0 flex-1 flex flex-col p-5">
      <PanelShell
        header={<div className="text-[14px] font-semibold">Edit panel</div>}
        title={<Input value={title} onChange={(e) => setTitle(e.target.value)} className="h-7 w-full text-[13px] font-medium" />}
        connections={ranConnections}
        preview={<PanelPreview spec={spec} connections={ranConnections} preview={preview} />}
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
              aiSettingsKey={hashKey(["llm", "edit-panel-settings", draft.conns.toSorted()])}
              title={title}
              variables={variables}
              runLabel="Run preview"
              runOnMount={{ ...panel.spec.query, connections: panel.connections }}
            />
            {queryDirty && (
              <div className="flex justify-end">
                <span className="text-[12px] text-warning">
                  {ready ? "Query changed — run preview to see updated results" : "Query changed — waiting for the connection's details"}
                </span>
              </div>
            )}
          </>
        }
        sidebar={<EditSidebar spec={spec} preview={preview} onChange={(next) => setSpec(() => next)} />}
        save={
          <Button className="w-full justify-center" disabled={!canSave} onClick={save}>
            Save changes
          </Button>
        }
      />
    </div>
  );
}
