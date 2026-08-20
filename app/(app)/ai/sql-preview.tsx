"use client";
// Shows a generated SQL plan's target/connection badges and its SQL as one
// always-editable block — no separate read-only/edit-mode toggle. Run
// executes whatever's currently in the editor, whether you changed it or
// not, so "run it as-is" and "tweak then run" are the same action instead
// of two different modes to switch between first. Only ever rendered inside
// the AiMessage query dialog, so it's plain content — no Card wrapper.
import { useState } from "react";
import { Loader2, Copy, Check, Play } from "lucide-react";
import { formatDialect, postgresql, mysql, duckdb } from "sql-formatter";
import type { AiQueryPlan } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { SqlEditor } from "@/components/ui/sql-editor";

export interface SqlPreviewProps {
  plan: AiQueryPlan;
  // Reflects the *parent's* run state (also true during the AI's own
  // initial execution, not just a rerun) so the Run button's loading state
  // stays correct even if the parent starts running for another reason.
  running?: boolean;
  onRun: (sql: string) => Promise<void>;
  onStop: () => void;
}

const DIALECTS = { postgres: postgresql, mysql, duckdb } as const;

// The AI hands back one long unbroken line — reformat it for display so it
// reads like SQL a person wrote, not a wire payload. Display-only: never
// changes what actually runs, and formatting never affects semantics (pure
// whitespace/indentation), so it's just as safe to seed the editor with
// this as with the raw string.
function formatSql(sql: string, dialect: AiQueryPlan["dialect"]): string {
  try {
    return formatDialect(sql, { dialect: DIALECTS[dialect] });
  } catch {
    return sql;
  }
}

export function SqlPreview({ plan, running, onRun, onStop }: SqlPreviewProps) {
  const [sql, setSql] = useState(() => formatSql(plan.sql, plan.dialect));
  const [copied, setCopied] = useState(false);

  const copySql = () => {
    navigator.clipboard?.writeText(sql);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div>
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        <span className="tag" style={{ color: "var(--info)" }}>
          {plan.target === "federated" ? "federated · duckdb" : `single · ${plan.dialect}`}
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
        <Button variant="ghost" size="sm" onClick={copySql}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
