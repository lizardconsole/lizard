"use client";

import { useState } from "react";
import { Loader2, Copy, Check, Play, Database } from "lucide-react";
import { formatDialect, postgresql, mysql, duckdb } from "sql-formatter";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { useSqlCompletionSchema } from "@/components/browse/use-sql-completion";
import { ConnectionsPicker } from "@/components/connections/connections-picker";
import { languageOf, useQueryTarget } from "@/components/query-editor";
import { Button } from "@/components/ui/button";
import { MongoEditor, SqlEditor } from "@/components/ui/sql-editor";
import { useCopy } from "@/hooks/copy";
import { cn } from "@/lib/utils";

export interface SqlPreviewProps {
  plan: AiQueryPlan;
  running?: boolean | undefined;
  onRun(sql: string, planOverrides?: Partial<AiQueryPlan>): Promise<void>;
  onUpdatePlan?: ((updatedPlan: AiQueryPlan) => void) | undefined;
  onStop(): void;
}

const DIALECTS = { postgres: postgresql, mysql, duckdb } as const;

function formatSql(sql: string, dialect: AiQueryPlan["dialect"]): string {
  if (dialect === "mongo") return sql;
  try {
    return formatDialect(sql, { dialect: DIALECTS[dialect] });
  } catch {
    return sql;
  }
}

export function SqlPreview({ plan, running, onRun, onUpdatePlan, onStop }: SqlPreviewProps) {
  const [sql, setSql] = useState(() => formatSql(plan.sql, plan.dialect));
  const [connections, setConnections] = useState<string[]>(() => plan.connections ?? []);
  const [copyState, copy] = useCopy();

  const target = useQueryTarget(connections, languageOf(plan.dialect));
  const resolved = connections.length === 0 || !target.ready ? { target: plan.target, dialect: plan.dialect } : target;

  const completion = useSqlCompletionSchema(connections);

  const buildUpdatedPlan = (): AiQueryPlan => ({
    ...plan,
    sql,
    connections,
    target: resolved.target,
    dialect: resolved.dialect,
  });

  const handleRun = async () => {
    const updated = buildUpdatedPlan();
    onUpdatePlan?.(updated);
    await onRun(sql, {
      connections,
      target: resolved.target,
      dialect: resolved.dialect,
    });
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background">
      <div className="px-4 py-2.5 border-b border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 flex-wrap min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground shrink-0">
            <Database className="size-3.5 text-primary" />
            <span>Scope:</span>
          </div>
          <ConnectionsPicker value={connections} onChange={setConnections} className="min-w-52 max-w-lg" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={cn(
              "text-[11px] font-mono px-2.5 py-0.5 rounded-full border font-medium",
              resolved.target === "federated"
                ? "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/30"
                : "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30",
            )}
          >
            {resolved.target === "federated" ? "federated · duckdb" : `single · ${resolved.dialect}`}
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 p-4 flex flex-col overflow-hidden">
        {resolved.dialect === "mongo" ? (
          <MongoEditor
            minRows={10}
            value={sql}
            onChange={setSql}
            autoFocus
            containerClassName="flex-1 min-h-0 flex flex-col h-full"
            className="flex-1 min-h-0 h-full max-h-none resize-none bg-card dark:bg-card"
            style={{ maxHeight: "none", height: "100%", minHeight: "100%" }}
          />
        ) : (
          <SqlEditor
            minRows={10}
            value={sql}
            onChange={setSql}
            dialect={resolved.dialect}
            autoFocus
            {...completion}
            containerClassName="flex-1 min-h-0 flex flex-col h-full"
            className="flex-1 min-h-0 h-full max-h-none resize-none bg-card dark:bg-card"
            style={{ maxHeight: "none", height: "100%", minHeight: "100%" }}
          />
        )}
      </div>

      <div className="px-4 py-3 border-t border-border/60 bg-card/60 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={running || connections.length === 0 || !sql.trim()} onClick={handleRun} className="gap-1.5">
            {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
            {running ? "Running…" : "Run Query"}
          </Button>

          {running && (
            <Button variant="ghost" size="sm" onClick={onStop}>
              Stop
            </Button>
          )}
        </div>

        <Button variant="ghost" size="sm" onClick={() => copy(sql)} className="gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          {copyState === copy.state.Copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
          {copyState === copy.state.Copied ? "Copied" : "Copy query"}
        </Button>
      </div>
    </div>
  );
}
