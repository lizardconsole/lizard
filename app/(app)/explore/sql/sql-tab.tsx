"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { debounce } from "@/lib/debounce";
import { Star, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { QueryComposer, languageOf, useQueryTarget } from "@/components/query-editor";
import { ResultGrid } from "@/components/charts/result-grid";
import { suggestCharts } from "@/lib/charts/suggest";
import { useResultRowClick } from "@/components/browse/hooks";
import { usePref } from "@/hooks/pref";
import { SCOPE_PREF_KEY, genKey } from "@/lib/gen-key";
import { config } from "@/config/client";
import { NUL } from "@/lib/utils";
import { useConsumeRestore, useExplore, type SqlHistoryEntry } from "../explore-context";
import type { BlockSpec, BlockView, ExploreView, QueryLanguage, QueryRequest, QuerySpec, QueryResult } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { blockViewKey } from "@/lib/types/dashboard";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";
import { SaveViewDialog } from "../../views/save-view-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { canManage, useAuth } from "@/components/auth-context";
import { useExploreViews } from "@/components/hooks";

const QUERY_LANGUAGE_PREF_KEY = "explore.query-language";
const DRAFT_KEY = "explore.query-draft";
const DRAFT_SAVE_DELAY_MS = 500;

function readDraft(): string {
  try {
    return window.localStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(text: string): void {
  try {
    if (text) window.localStorage.setItem(DRAFT_KEY, text);
    else window.localStorage.removeItem(DRAFT_KEY);
  } catch {}
}

const saveDraft = debounce(writeDraft, { wait: DRAFT_SAVE_DELAY_MS });

function flushDraft(): void {
  debounce.flush(saveDraft);
}

export interface SqlTabProps {
  savedView?: ExploreView;
}

function isSameQuery(a: QueryRequest, b: QueryRequest): boolean {
  return a.sql.trim() === b.sql.trim() && a.dialect === b.dialect && a.connections.join(NUL) === b.connections.join(NUL);
}

export function SqlTab({ savedView }: SqlTabProps) {
  const router = useRouter();
  const { recordHistory, pendingRestoreSql, consumeRestoreSql } = useExplore();
  const saved: QueryRequest | undefined = savedView && { ...savedView.spec.query, connections: savedView.connections };

  const [prefIds, setPrefIds, scopeLoading] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [prefLanguage, setPrefLanguage] = usePref<QueryLanguage>(QUERY_LANGUAGE_PREF_KEY, "mongo");
  const [viewIds, setViewIds] = useState(saved?.connections ?? []);
  const [viewLanguage, setViewLanguage] = useState<QueryLanguage>(saved ? languageOf(saved.dialect) : "sql");
  const [selectedIds, setSelectedIds] = saved ? [viewIds, setViewIds] : [prefIds, setPrefIds];
  const [language, setLanguage] = saved ? [viewLanguage, setViewLanguage] : [prefLanguage, setPrefLanguage];
  const [sql, setSqlState] = useState(saved && saved.dialect !== "mongo" ? saved.sql : "");
  const [script, setScriptState] = useState(saved?.dialect === "mongo" ? saved.sql : "");

  function setSql(next: string) {
    setSqlState(next);
    if (!saved) saveDraft(next);
  }

  function setScript(next: string) {
    setScriptState(next);
    if (!saved) saveDraft(next);
  }

  useEffect(() => {
    if (saved) return;
    const draft = readDraft();
    setSqlState(draft);
    setScriptState(draft);
    window.addEventListener("pagehide", flushDraft);
    return () => window.removeEventListener("pagehide", flushDraft);
  }, []);

  useConsumeRestore(pendingRestoreSql, consumeRestoreSql, (entry: SqlHistoryEntry) => {
    setSelectedIds(entry.connections);
    if (entry.mode === "mongo") {
      setScript(entry.text);
      setLanguage("mongo");
    } else {
      setSql(entry.text);
      setLanguage("sql");
    }
  });

  const { target, dialect } = useQueryTarget(selectedIds, language);
  const native = dialect === "mongo";
  const text = native ? script : sql;
  const setText = native ? setScript : setSql;
  const query: QuerySpec = { target, sql: text, dialect };

  const canRun = selectedIds.length > 0 && !!text.trim();

  const [result, setResult] = useState<QueryResult | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [updating, setUpdating] = useState(false);
  const qc = useQueryClient();
  const { user, isAdmin } = useAuth();
  const canUpdateSaved = !!savedView && canManage(user, isAdmin, savedView.ownerId);
  const [pickedViewKey, setPickedViewKey] = useState<string | null>(null);
  const [resultFromSaved, setResultFromSaved] = useState(false);

  useEffect(() => {
    setPickedViewKey(null);
  }, [result]);

  const suggestions = useMemo(() => (result ? suggestCharts(result) : []), [result]);

  const singleConnection = target === "single" && selectedIds.length === 1 ? selectedIds[0] : undefined;
  const onResultRowClick = useResultRowClick(singleConnection, result);

  const activeView = useMemo<BlockView | null>(() => {
    if (!result) return null;
    if (pickedViewKey === null && savedView && resultFromSaved) return savedView.spec.view;
    const tableSuggestion = suggestions.find((s) => s.view.kind === "table") ?? suggestions.at(-1);
    const picked = pickedViewKey === null ? undefined : suggestions.find((s) => blockViewKey(s.view) === pickedViewKey);
    return (picked ?? tableSuggestion)?.view ?? null;
  }, [result, suggestions, pickedViewKey, savedView, resultFromSaved]);

  const savingSpec: BlockSpec | null = result && canRun && activeView ? { query, view: activeView } : null;

  function clearDraft() {
    if (saved) return;
    debounce.cancel(saveDraft);
    writeDraft("");
  }

  function remember(run: QueryRequest) {
    clearDraft();
    recordHistory({
      type: "sql",
      text: run.sql,
      mode: run.dialect === "mongo" ? "mongo" : run.target,
      connections: run.connections,
    });
  }

  function onResult(next: QueryResult, run: QueryRequest) {
    remember(run);
    setError(null);
    setResultFromSaved(!!saved && isSameQuery(run, saved));
    setResult(next);
  }

  function onError(message: string, run: QueryRequest) {
    remember(run);
    setError(message);
    setResult(null);
  }

  function onSaved(view: ExploreView) {
    router.push(`/views/${view.id}`);
  }

  async function save() {
    if (!savedView || !savingSpec || !canUpdateSaved) {
      setSaving(true);
      return;
    }
    setUpdating(true);
    try {
      const view = await request.patch<ExploreView>(`/api/explore/views/${savedView.id}`, { connections: selectedIds, spec: savingSpec });
      useExploreViews.invalidate(qc);
      onSaved(view);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setUpdating(false);
    }
  }

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-3">
          <QueryComposer
            connections={selectedIds}
            onConnectionsChange={setSelectedIds}
            autoSelectFirst={!saved && !scopeLoading}
            language={language}
            onLanguageChange={setLanguage}
            aiSettingsKey={genKey("ai", "explore-sql-settings", selectedIds)}
            value={text}
            onChange={setText}
            onResult={onResult}
            onError={onError}
            minRows={3}
            autoFocus
            {...(saved && { runOnMount: saved })}
            actions={
              <Button size="sm" variant="secondary" onClick={save} disabled={!savingSpec || updating}>
                <Star className="size-3.5" />
                {updating ? "Saving…" : "Save"}
              </Button>
            }
          />
        </CardContent>
      </Card>
      {error && <p className="text-[13px] text-destructive">{error}</p>}
      {result && activeView && (
        <Card className="mt-3">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2 mb-2 -mt-6">
              <ViewSelector
                suggestions={suggestions}
                activeViewKey={blockViewKey(activeView)}
                onViewKeyChange={setPickedViewKey}
                size="md"
              />
              <span className="flex-1" />
              {config.features.export && (
                <Button size="sm" variant="ghost" onClick={() => setExporting(true)}>
                  <Download className="size-3.5" /> Export
                </Button>
              )}
            </div>
            <div className="h-[65vh] min-h-85 flex flex-col">
              {activeView.kind === "table" ? (
                <ResultGrid result={result} maxHeight="65vh" {...(onResultRowClick && { onRowClick: onResultRowClick })} />
              ) : (
                <BlockRenderer spec={{ query, view: activeView }} connections={selectedIds} result={result} height="100%" />
              )}
            </div>
          </CardContent>
        </Card>
      )}
      {saving && savingSpec && (
        <SaveViewDialog
          spec={savingSpec}
          connections={selectedIds}
          existing={savedView ?? null}
          onClose={() => setSaving(false)}
          onSaved={onSaved}
        />
      )}
      {exporting && result && (
        <ExportDialog source={{ kind: "result", result, filename: "query-result.csv" }} onClose={() => setExporting(false)} />
      )}
    </div>
  );
}
