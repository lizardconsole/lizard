"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EngineIcon } from "@/components/engine-icon";
import type { ChildrenProps, IndexDoctorConnection } from "@/lib/types";
import { IndexScript } from "./index-script";
import { useIndexDoctor, type ConnectionAnalysis } from "./use-index-doctor";

interface IndexDoctorTabProps {
  dashboardId: string;
}

interface ConnectionTabProps {
  connection: IndexDoctorConnection;
  analysis: ConnectionAnalysis | undefined;
}

interface TabCountProps {
  analysis: ConnectionAnalysis | undefined;
}

function Message({ children }: ChildrenProps) {
  return <p className="py-6 text-center text-[13px] text-muted-foreground">{children}</p>;
}

function TabCount({ analysis }: TabCountProps) {
  if (!analysis) return null;
  if (analysis.status === "pending") return <Loader2 className="size-3 animate-spin" />;
  if (analysis.status === "error") return <span className="text-destructive">!</span>;
  return analysis.suggestions.length > 0 ? <Badge variant="secondary">{analysis.suggestions.length}</Badge> : null;
}

function ConnectionTab({ connection, analysis }: ConnectionTabProps) {
  if (connection.unsupportedReason) return <Message>{connection.unsupportedReason}</Message>;
  if (!analysis || analysis.status === "pending") {
    const total = analysis?.status === "pending" ? analysis.total : null;
    const done = analysis?.status === "pending" ? analysis.done : 0;
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-muted-foreground">
          Reviewing {connection.panels.length} panel{connection.panels.length === 1 ? "" : "s"} against the schema
          {total ? ` — batch ${done} of ${total}` : ""}…
        </p>
        {total ? (
          <div className="h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${(done / total) * 100}%` }} />
          </div>
        ) : null}
        <Skeleton className="h-48" />
      </div>
    );
  }
  if (analysis.status === "error") {
    return (
      <p className="rounded-md border px-3 py-2.5 text-[13px]" style={{ color: "var(--destructive)" }}>
        {analysis.message}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {analysis.failedBatches > 0 && (
        <p className="rounded-md border px-3 py-2 text-[12px]" style={{ color: "var(--warning)" }}>
          {analysis.failedBatches} of {analysis.totalBatches} batches failed, so some queries were not reviewed. Analyze again to retry
          them.
        </p>
      )}
      {analysis.suggestions.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <CheckCircle2 className="size-6" style={{ color: "var(--success)" }} />
          <p className="text-[13px] text-muted-foreground">
            No new indexes needed — the panel queries on this connection are already covered.
          </p>
        </div>
      ) : (
        <IndexScript connection={connection} suggestions={analysis.suggestions} />
      )}
      {analysis.covered.length > 0 && (
        <details className="rounded-md border px-3 py-2 text-[13px]">
          <summary className="cursor-pointer text-muted-foreground">
            {analysis.covered.length} suggestion{analysis.covered.length === 1 ? "" : "s"} skipped — already indexed
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {analysis.covered.map((c) => (
              <li key={`${c.table}.${c.columns.join(",")}`} className="code text-[12px]">
                {c.table}({c.columns.join(", ")}) <span className="text-muted-foreground">→ covered by {c.existingIndex}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function IndexDoctorTab({ dashboardId }: IndexDoctorTabProps) {
  const { state, restoring, run } = useIndexDoctor(dashboardId);
  const [selected, setSelected] = useState<string | null>(null);

  const connections = state.connections ?? [];
  const active = selected && connections.some((c) => c.name === selected) ? selected : (connections[0]?.name ?? null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">
          AI reviews every panel query on this dashboard and suggests indexes per connection. Indexes that already exist are filtered out.
        </p>
        <Button variant="secondary" size="sm" disabled={state.running || restoring} onClick={() => void run()}>
          {state.running ? <Loader2 className="animate-spin" /> : <RotateCcw />} {state.running ? "Analyzing…" : "Analyze again"}
        </Button>
      </div>

      {state.error && (
        <p className="rounded-md border px-3 py-2.5 text-[13px]" style={{ color: "var(--destructive)" }}>
          {state.error}
        </p>
      )}

      {state.connections === null ? (
        (state.running || restoring) && <Skeleton className="h-40" />
      ) : connections.length === 0 ? (
        <Message>This dashboard has no panels with SQL queries to analyze.</Message>
      ) : (
        <Card className="p-4">
          <Tabs value={active} onValueChange={(value) => setSelected(value as string)}>
            <TabsList variant="line" className="flex-wrap">
              {connections.map((conn) => (
                <TabsTrigger key={conn.name} value={conn.name}>
                  <EngineIcon engine={conn.engine} className="size-3.5" />
                  {conn.label}
                  <TabCount analysis={state.results[conn.name]} />
                </TabsTrigger>
              ))}
            </TabsList>
            {connections.map((conn) => (
              <TabsContent key={conn.name} value={conn.name} className="pt-4">
                <ConnectionTab connection={conn} analysis={state.results[conn.name]} />
              </TabsContent>
            ))}
          </Tabs>
        </Card>
      )}
    </div>
  );
}
