"use client";

import { Sparkles } from "lucide-react";
import type { DoctorScope, DoctorTableFinding, SchemaDetail } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SettingsPanel } from "./settings-panel";

export interface OverviewPanelProps {
  scope: DoctorScope | null;
  schemaMeta: SchemaDetail | undefined;
  findings: DoctorTableFinding[];
  onViewLabels(): void;
}

interface StatCardProps {
  label: string;
  children: React.ReactNode;
}

function StatCard({ label, children }: StatCardProps) {
  return (
    <div className="p-3 rounded-lg border border-border bg-card">
      <div className="text-[12px] text-muted-foreground font-medium">{label}</div>
      <div className="text-xl font-bold mt-1 tabular-nums">{children}</div>
    </div>
  );
}

export function OverviewPanel({ scope, schemaMeta, findings, onViewLabels }: OverviewPanelProps) {
  const tables = schemaMeta?.tables ?? [];
  return (
    <>
      <SettingsPanel
        title="Schema"
        description="Every run reads table definitions, columns, primary keys, and declared foreign keys from the database first."
        action={null}
      >
        {scope ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <StatCard label="Total tables">{scope.tables}</StatCard>
            <StatCard label="Schemas">
              {scope.schemas.length} <span className="text-xs font-normal text-muted-foreground">({scope.schemas.join(", ")})</span>
            </StatCard>
            <StatCard label="Unlabelled tables">{scope.labelTargets}</StatCard>
          </div>
        ) : (
          <div className="text-[12.5px] text-muted-foreground leading-relaxed p-3 rounded-lg border border-border bg-muted/20">
            Open a task on the left and run it. <span className="font-medium text-foreground">Name tables</span> proposes human names and
            tags; <span className="font-medium text-foreground">Find relationships</span> proposes joins the schema never declared. They are
            independent — run either one, or both.
          </div>
        )}
      </SettingsPanel>

      {tables.length > 0 && (
        <section className="border-t pt-3" style={{ borderColor: "var(--border)" }}>
          <div className="flex items-center justify-between gap-3 px-1 pb-2 flex-wrap">
            <h3 className="text-[13.5px] font-semibold">Tables ({tables.length})</h3>
            {findings.length > 0 && (
              <Button variant="ghost" size="sm" onClick={onViewLabels} className="text-primary hover:text-primary gap-1.5 text-[12px]">
                <Sparkles className="size-3.5" />
                {findings.length} proposed labels → Name tables
              </Button>
            )}
          </div>

          <div className="max-h-120 overflow-y-auto scrollbar-thin divide-y divide-border/40 rounded-lg border border-border bg-card">
            {tables.map((tbl) => {
              const override = schemaMeta?.tableOverrides?.find((o) => o.table === tbl.name);
              const finding = findings.find((f) => f.table === tbl.name && f.schema === tbl.schema);
              return (
                <div key={`${tbl.schema}.${tbl.name}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-muted/40">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-[13.5px]">{override?.label || finding?.label || tbl.name}</span>
                      <span className="text-[12px] font-mono text-muted-foreground">
                        {tbl.schema}.{tbl.name}
                      </span>
                      {tbl.kind === "view" && (
                        <Badge variant="outline" className="text-[10px] py-0">
                          view
                        </Badge>
                      )}
                      {override?.label && (
                        <Badge
                          variant="secondary"
                          className="text-[10px] py-0 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                        >
                          Labelled
                        </Badge>
                      )}
                      {!override?.label && finding?.label && (
                        <Badge variant="secondary" className="text-[10px] py-0 bg-primary/10 text-primary border-primary/20">
                          AI proposed: {finding.label}
                        </Badge>
                      )}
                      {!override?.label && !finding?.label && (
                        <Badge variant="secondary" className="text-[10px] py-0 text-muted-foreground">
                          Unlabelled
                        </Badge>
                      )}
                    </div>
                    <div className="text-[11.5px] text-muted-foreground mt-0.5 flex items-center gap-3">
                      <span>{tbl.columns.length} columns</span>
                      {tbl.rowEstimate > 0 && <span>~{tbl.rowEstimate.toLocaleString()} rows</span>}
                      {tbl.primaryKey.length > 0 && <span>PK: {tbl.primaryKey.join(", ")}</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
