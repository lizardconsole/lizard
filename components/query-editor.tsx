"use client";

import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Play } from "lucide-react";
import type { DashboardVariable, QueryDialect, QueryLanguage, QueryRequest, QueryResult, QueryTarget } from "@/lib/types";
import { isSameQuery, resolveQueryTarget } from "@/lib/query-target";
import { substituteVariables } from "@/lib/dashboard-variables";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { useAction } from "@/hooks/action";
import { Button as AsyncButton } from "@/components/button";
import { useConnectionLookup, useConnectionsByName } from "@/components/connections/hooks";
import { useSQLCompletionSchema } from "@/components/browse/hooks";
import { MongoEditor, SQLEditor } from "@/components/ui/sql-editor";
import { Switch } from "@/components/ui/switch";
import { ConnectionsPicker } from "@/components/connections/connections-picker";
import { FixAiSettings, FixQueryButton } from "@/components/ai/fix-query-button";
import type { AiSettingsValue } from "@/components/ai/ai-settings";
import { config } from "@/config/client";

export interface QueryTargetInfo {
  target: QueryTarget;
  dialect: QueryDialect;
  mongoAvailable: boolean;
  ready: boolean;
}

export function useQueryTarget(connections: string[], language: QueryLanguage): QueryTargetInfo {
  const byName = useConnectionsByName(connections);
  const [only] = connections;
  const ready = connections.every((name) => byName.has(name));
  const mongoAvailable = connections.length === 1 && !!only && byName.get(only)?.engine === "mongo";
  if (mongoAvailable && language === "mongo") return { target: "single", dialect: "mongo", mongoAvailable, ready };
  return { ...resolveQueryTarget(connections, byName), mongoAvailable, ready };
}

export function languageOf(dialect: QueryDialect): QueryLanguage {
  return dialect === "mongo" ? "mongo" : "sql";
}

interface HintProps {
  children: ReactNode;
}

function Hint({ children }: HintProps) {
  return <p className="text-[11px] text-muted-foreground-faint">{children}</p>;
}

function MongoHint() {
  return (
    <Hint>
      Read-only shell syntax — <code className="code">find</code>, <code className="code">findOne</code>,{" "}
      <code className="code">aggregate</code>, <code className="code">countDocuments</code>,{" "}
      <code className="code">estimatedDocumentCount</code> and <code className="code">distinct</code>, with{" "}
      <code className="code">.sort()</code>, <code className="code">.skip()</code>, <code className="code">.limit()</code> and{" "}
      <code className="code">.project()</code> after <code className="code">find</code>.
    </Hint>
  );
}

interface QueryHintProps {
  connections: string[];
  target: QueryTarget;
  dialect: QueryDialect;
}

function QueryHint({ connections, target, dialect }: QueryHintProps) {
  if (dialect === "mongo") return <MongoHint />;
  if (target === "federated") {
    return (
      <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground-faint">
        <AttachedConnections connections={connections} />
        <span>
          — SQL on DuckDB, each connection is attached under its own name, address tables as{" "}
          <code className="code">connection.schema.table</code>.
        </span>
      </div>
    );
  }
  if (dialect === "mysql") return <Hint>MySQL — address tables by name, without a database prefix.</Hint>;
  if (dialect === "duckdb") {
    return (
      <Hint>
        DuckDB — address tables by name, or as <code className="code">connection.table</code>.
      </Hint>
    );
  }
  return (
    <Hint>
      PostgreSQL — address tables as <code className="code">schema.table</code>, e.g. <code className="code">public.users</code>.
    </Hint>
  );
}

interface AttachedConnectionsProps {
  connections: string[];
}

function AttachedConnections({ connections }: AttachedConnectionsProps) {
  const { byName } = useConnectionLookup(connections);
  return connections.map((key) => {
    const conn = byName.get(key);
    if (!conn) return null;
    return (
      <code key={key} className="code select-text rounded bg-muted px-1 text-foreground" title={conn.label}>
        {conn.name}
      </code>
    );
  });
}

interface QueryLanguageToggleProps {
  language: QueryLanguage;
  onChange(language: QueryLanguage): void;
}

function QueryLanguageToggle({ language, onChange }: QueryLanguageToggleProps) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-[12.5px] cursor-pointer text-muted-foreground">
      <Switch id={id} size="sm" checked={language === "sql"} onCheckedChange={(sql) => onChange(sql ? "sql" : "mongo")} />
      Use SQL (DuckDB)
    </label>
  );
}

interface EditorFieldProps {
  value: string;
  onChange(text: string): void;
  minRows?: number;
  autoFocus?: boolean;
}

interface QueryEditorProps extends EditorFieldProps {
  connections: string[];
  target: QueryTarget;
  dialect: QueryDialect;
}

function QueryEditor({ connections, target, dialect, value, onChange, minRows = 5, autoFocus }: QueryEditorProps) {
  const completion = useSQLCompletionSchema(connections);

  return (
    <div className="space-y-2">
      <QueryHint connections={connections} target={target} dialect={dialect} />
      {dialect === "mongo" ? (
        <MongoEditor
          value={value}
          onChange={onChange}
          placeholder='db.users.find({ status: "active" }).sort({ createdAt: -1 }).limit(20)'
          minRows={minRows}
          autoFocus={autoFocus}
        />
      ) : (
        <SQLEditor
          value={value}
          onChange={onChange}
          placeholder={target === "federated" ? "SELECT … FROM conn_a.public.t JOIN conn_b.public.u ON …" : "SELECT … FROM schema.table …"}
          dialect={dialect}
          minRows={minRows}
          autoFocus={autoFocus}
          {...completion}
        />
      )}
    </div>
  );
}

interface QueryFailure {
  message: string;
  query: QueryRequest;
}

export interface QueryComposerProps extends EditorFieldProps {
  connections: string[];
  language: QueryLanguage;
  onConnectionsChange(connections: string[]): void;
  onLanguageChange(language: QueryLanguage): void;
  onResult(result: QueryResult, query: QueryRequest): void;
  onError(message: string, query: QueryRequest): void;
  aiSettingsKey: string;
  title?: string;
  variables?: DashboardVariable[];
  maxRows?: number;
  runLabel?: string;
  runOnMount?: QueryRequest;
  autoSelectFirst?: boolean;
  actions?: ReactNode;
}

export function QueryComposer({
  connections,
  onConnectionsChange,
  language,
  onLanguageChange,
  onResult,
  onError,
  aiSettingsKey,
  title = "",
  variables,
  maxRows,
  runLabel = "Run",
  runOnMount,
  autoSelectFirst = true,
  actions,
  ...editor
}: QueryComposerProps) {
  const { target, dialect, mongoAvailable, ready } = useQueryTarget(connections, language);
  const query: QueryRequest = { target, connections, sql: editor.value, dialect };
  const canRun = ready && connections.length > 0 && !!editor.value.trim();
  const [aiSettings, setAiSettings] = useState<AiSettingsValue>();
  const [failure, setFailure] = useState<QueryFailure | null>(null);
  const fixable = config.features.ai && failure && isSameQuery(failure.query, query) ? failure : null;

  const run = useAction(async (override: QueryRequest | undefined, signal) => {
    const spec = override ?? query;
    if (spec.connections.length === 0 || !spec.sql.trim()) return;
    setFailure(null);
    try {
      const sql = variables ? substituteVariables(spec.sql, variables, spec.dialect) : spec.sql;
      onResult(
        await request.post<QueryResult>("/api/query", { ...spec, sql, ...(maxRows !== undefined && { maxRows }) }, { signal }),
        spec,
      );
    } catch (e) {
      if (isAbortError(e)) return;
      const message = e instanceof Error ? e.message : String(e);
      setFailure({ message, query: spec });
      onError(message, spec);
    }
  });

  function onKeyDownCapture(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    e.stopPropagation();
    if (canRun) run(undefined);
  }

  useEffect(() => {
    if (runOnMount) run(runOnMount);
  }, []);

  function onFixed(fixed: QueryRequest) {
    onConnectionsChange(fixed.connections);
    onLanguageChange(languageOf(fixed.dialect));
    editor.onChange(fixed.sql);
    run(fixed);
  }

  return (
    <div className="space-y-3" onKeyDownCapture={onKeyDownCapture}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <ConnectionsPicker
          value={connections}
          onChange={onConnectionsChange}
          autoSelectFirst={autoSelectFirst}
          className="max-w-md flex-1"
        />
        <div className="flex items-center gap-2">
          {mongoAvailable && <QueryLanguageToggle language={language} onChange={onLanguageChange} />}
          {config.features.ai && <FixAiSettings prefKey={aiSettingsKey} onChange={setAiSettings} />}
        </div>
      </div>
      <QueryEditor connections={connections} target={target} dialect={dialect} {...editor} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <AsyncButton
          size="sm"
          onClick={() => run(undefined)}
          onCancel={run.abort}
          cancelLabel="Cancel"
          pending={run.pending}
          disabled={!canRun}
          title="Run query (⌘Enter)"
        >
          <Play className="size-3.5" />
          {runLabel}
          <span className="text-[10px] ml-1 opacity-60">⌘↵</span>
        </AsyncButton>
        {actions}
        {fixable && (
          <FixQueryButton
            title={title}
            query={query}
            error={fixable.message}
            hasVariables={!!variables}
            settings={aiSettings}
            onFixed={onFixed}
            onError={(message) => onError(message, query)}
          />
        )}
      </div>
    </div>
  );
}
