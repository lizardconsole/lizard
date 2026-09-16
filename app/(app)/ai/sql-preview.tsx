"use client";
import { useState } from "react";
import { Loader2, Copy, Check, Play } from "lucide-react";
import { formatDialect, postgresql, mysql, duckdb } from "sql-formatter";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { Button } from "@/components/ui/button";
import { SqlEditor } from "@/components/ui/sql-editor";
import { useCopy } from "@/hooks/use-copy";

export interface SqlPreviewProps {
  plan: AiQueryPlan;
  running?: boolean;
  onRun: (sql: string) => Promise<void>;
  onStop: () => void;
}

const DIALECTS = { postgres: postgresql, mysql, duckdb } as const;

function formatSql(sql: string, dialect: AiQueryPlan["dialect"]): string {
  try {
    return formatDialect(sql, { dialect: DIALECTS[dialect] });
  } catch {
    return sql;
  }
}

export function SqlPreview({ plan, running, onRun, onStop }: SqlPreviewProps) {
  const [sql, setSql] = useState(() => formatSql(plan.sql, plan.dialect));
  const [copyState, copy] = useCopy();

  return (
    <div>
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        <span className="tag" style={{ color: "var(--info)" }}>
          {plan.target === "federated" ? "federated" : `single · ${plan.dialect}`}
        </span>
        {plan.connections.map((c) => (
          <span key={c} className="tag" style={{ color: "var(--success)" }}>
            {c}
          </span>
        ))}
      </div>
      <SqlEditor minRows={6} value={sql} onChange={setSql} />
      <div className="flex items-center gap-2 mt-2">
        <Button size="sm" disabled={running} onClick={() => onRun(sql)}>
          {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          {running ? "Running…" : "Run"}
        </Button>
        {running && (
          <Button variant="ghost" size="sm" onClick={onStop}>
            Stop
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => copy(sql)}>
          {copyState === copy.state.Copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copyState === copy.state.Copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
