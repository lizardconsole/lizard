"use client";
// Shows a generated SQL plan's target/connection badges and its SQL, with
// two independent controls: collapse/expand (a long generated query would
// otherwise push the result/chart below the fold — so only the first line
// shows by default) and an inline editor to tweak and re-run it.
import { useMemo, useRef, useState } from "react";
import { Loader2, Copy, Check } from "lucide-react";
import { formatDialect, postgresql, mysql, duckdb } from "sql-formatter";
import type { AiQueryPlan } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SqlEditor, SqlCode } from "@/components/ui/sql-editor";
import { useSelectAllWithin } from "@/hooks/use-select-all-within";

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

// Most generated SQL comes back as one long single-line string (no "\n" at
// all), which still wraps across several visual lines once rendered — so
// the collapsed view truncates with CSS (`truncate`: nowrap + ellipsis)
// instead of a guessed character cutoff, letting the browser decide based
// on the actual rendered width. This is only a rough guess at whether that
// truncation will actually kick in, to decide whether the toggle button is
// worth showing at all — a false positive just makes it a harmless no-op.
function looksLong(sql: string): boolean {
  return sql.includes("\n") || sql.length > 80;
}

export function SqlPreview({ plan, running, onRun, onStop }: SqlPreviewProps) {
  const [editing, setEditing] = useState(false);
  const [editedSql, setEditedSql] = useState(plan.sql);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const formatted = useMemo(() => formatSql(plan.sql, plan.dialect), [plan.sql, plan.dialect]);
  const sqlBlockRef = useRef<HTMLDivElement>(null);
  useSelectAllWithin(sqlBlockRef);

  const handleRun = async () => {
    await onRun(editedSql);
    setEditing(false);
  };

  const copySql = () => {
    navigator.clipboard?.writeText(formatted);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Card size="sm" className="mb-2">
      <CardContent>
        <div className="flex items-center gap-1.5 mb-2 flex-wrap">
          <span className="tag" style={{ color: "var(--info)" }}>
            {plan.target === "federated" ? "federated · duckdb" : `single · ${plan.dialect}`}
          </span>
          {plan.connections.map((c) => (
            <span key={c} className="tag" style={{ color: "var(--success)" }}>
              {c}
            </span>
          ))}
          <span className="flex-1" />
          {!editing && looksLong(plan.sql) && (
            <Button variant="ghost" size="sm" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "Show less" : "Show full query"}
            </Button>
          )}
          {!editing && (
            <Button variant="ghost" size="sm" onClick={copySql}>
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditedSql(formatted);
              setEditing((v) => !v);
            }}
          >
            {editing ? "Cancel edit" : "Edit SQL"}
          </Button>
        </div>
        {editing ? (
          <>
            <SqlEditor minRows={6} value={editedSql} onChange={setEditedSql} />
            <div className="flex items-center gap-2 mt-2">
              <Button size="sm" disabled={running} onClick={handleRun}>
                {running ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {running ? "Running…" : "Run edited SQL"}
              </Button>
              {running && (
                <Button variant="ghost" size="sm" onClick={onStop}>
                  Stop
                </Button>
              )}
            </div>
          </>
        ) : (
          <div
            ref={sqlBlockRef}
            tabIndex={0}
            className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <SqlCode sql={formatted} className="text-[12.5px]" singleLine={!expanded} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
