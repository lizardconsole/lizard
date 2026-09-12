"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Sparkles, TriangleAlert } from "lucide-react";
import type { DoctorRelationshipFinding, DoctorTableFinding } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EngineIcon } from "@/components/engine-icon";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { request } from "@/lib/request";
import { useConnections } from "../../../use-connections";
import type { ConnectionRow } from "../../../connection-form-state";
import { useDoctorScan, type DoctorScanState } from "./use-doctor-scan";
import { RelationshipFindingRow, TableFindingRow, relationshipKey, tableKey } from "./finding-rows";
import { DoctorStepper, type DoctorStepId } from "./doctor-stepper";

interface ApplyResult {
  tables: number;
  relationships: number;
}

interface StepperState {
  step: DoctorStepId;
  completed: DoctorStepId[];
  failed: DoctorStepId | null;
  progress: Partial<Record<DoctorStepId, { done: number; total: number }>>;
}

function stepperState(scan: DoctorScanState, applied: boolean): StepperState {
  const total = scan.scope?.batches ?? 0;
  const progress = {
    labels: { done: scan.labelsDone, total },
    relationships: { done: scan.relationshipsDone, total },
  };
  const completed: DoctorStepId[] = [];
  if (scan.scope) completed.push("schema");
  if (total > 0 && scan.labelsDone >= total) completed.push("labels");
  if (total > 0 && scan.relationshipsDone >= total) completed.push("relationships");
  if (applied) completed.push("review");

  if (scan.error) {
    const failed: DoctorStepId = scan.scope ? "labels" : "schema";
    return { step: failed, completed, failed, progress };
  }
  if (!scan.running && !scan.finished) return { step: "schema", completed: [], failed: null, progress };
  if (!scan.scope) return { step: "schema", completed, failed: null, progress };
  if (scan.finished) return { step: "review", completed, failed: null, progress };
  if (scan.labelsDone < total) return { step: "labels", completed, failed: null, progress };
  return { step: "relationships", completed, failed: null, progress };
}

interface SectionProps {
  title: string;
  count: number;
  selected: number;
  onToggleAll: (checked: boolean) => void;
  children: React.ReactNode;
}

function Section({ title, count, selected, onToggleAll, children }: SectionProps) {
  if (count === 0) return null;
  return (
    <Card className="p-3 gap-1">
      <div className="flex items-center justify-between gap-3 px-1 pb-1">
        <h3 className="text-[13.5px] font-semibold">
          {title}{" "}
          <span className="font-normal" style={{ color: "var(--muted-foreground-faint)" }}>
            {selected} of {count} selected
          </span>
        </h3>
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" onClick={() => onToggleAll(true)}>
            All
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onToggleAll(false)}>
            None
          </Button>
        </div>
      </div>
      <div className="max-h-[420px] overflow-y-auto scrollbar-thin">{children}</div>
    </Card>
  );
}

export function DoctorClient({ connection }: { connection: ConnectionRow }) {
  const qc = useQueryClient();
  const scan = useDoctorScan(connection.id);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());

  const selectedTables = useMemo(
    () => scan.tables.filter((t) => !excluded.has(tableKey(t))),
    [scan.tables, excluded],
  );
  const selectedRelationships = useMemo(
    () => scan.relationships.filter((r) => !excluded.has(relationshipKey(r))),
    [scan.relationships, excluded],
  );

  const toggle = (key: string, checked: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (checked) next.delete(key);
      else next.add(key);
      return next;
    });

  const toggleMany = (keys: string[], checked: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (checked) next.delete(key);
        else next.add(key);
      }
      return next;
    });

  const apply = useMutation({
    mutationFn: () =>
      request.post<ApplyResult>("/api/ai/doctor/apply", {
        connectionId: connection.id,
        tables: selectedTables.map((t: DoctorTableFinding) => ({
          schema: t.schema,
          table: t.table,
          label: t.label,
          tags: t.tags,
        })),
        relationships: selectedRelationships.map((r: DoctorRelationshipFinding) => ({
          fromSchema: r.fromSchema,
          fromTable: r.fromTable,
          toSchema: r.toSchema,
          toTable: r.toTable,
          pairs: r.pairs,
          label: r.label,
          joinHint: r.joinHint,
        })),
      }),
    onSuccess: (result) => {
      useConnections.invalidate(qc);
      useConnectionSchemas.invalidate(qc);
      toast.success(
        `Applied ${result.tables} table ${result.tables === 1 ? "label" : "labels"} and ${result.relationships} ${
          result.relationships === 1 ? "relationship" : "relationships"
        }.`,
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const total = scan.tables.length + scan.relationships.length;
  const selectedCount = selectedTables.length + selectedRelationships.length;
  const steps = stepperState(scan, apply.isSuccess);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <EngineIcon engine={connection.engine} className="size-5" />
            AI doctor — {connection.label}
          </h2>
          <p className="text-[13px] mt-1 max-w-2xl" style={{ color: "var(--muted-foreground)" }}>
            Reads every table in this connection and proposes a human label, grouping tags, and the relationships the
            schema implies but never declared as foreign keys. Nothing is written until you apply it.
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="secondary" nativeButton={false} render={<Link href="/settings/connections" />}>
            Back
          </Button>
          {scan.running ? (
            <Button variant="destructive" onClick={scan.stop}>
              Stop
            </Button>
          ) : (
            <Button onClick={scan.start}>
              <Sparkles /> {scan.finished ? "Scan again" : "Run scan"}
            </Button>
          )}
        </div>
      </div>

      <Card className="p-4 gap-3">
        {scan.scope && (
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="secondary">{scan.scope.tables} tables</Badge>
            <Badge variant="secondary">
              {scan.scope.schemas.length} {scan.scope.schemas.length === 1 ? "schema" : "schemas"}
            </Badge>
          </div>
        )}
        <DoctorStepper
          step={steps.step}
          completed={steps.completed}
          failed={steps.failed}
          progress={steps.progress}
        />
      </Card>

      {scan.error && (
        <Card className="px-4 py-3">
          <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
            {scan.error}
          </p>
        </Card>
      )}

      {scan.warnings.length > 0 && (
        <Card className="px-4 py-3 gap-1">
          <p className="text-[13px] flex items-center gap-1.5">
            <TriangleAlert className="size-3.5" /> {scan.warnings.length}{" "}
            {scan.warnings.length === 1 ? "batch" : "batches"} failed — the rest of the scan is unaffected.
          </p>
          {scan.warnings.slice(0, 3).map((w, i) => (
            <p key={i} className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              {w}
            </p>
          ))}
        </Card>
      )}

      <Section
        title="Table labels and tags"
        count={scan.tables.length}
        selected={selectedTables.length}
        onToggleAll={(checked) => toggleMany(scan.tables.map(tableKey), checked)}
      >
        {scan.tables.map((finding) => (
          <TableFindingRow
            key={tableKey(finding)}
            finding={finding}
            checked={!excluded.has(tableKey(finding))}
            onCheckedChange={(checked) => toggle(tableKey(finding), checked)}
          />
        ))}
      </Section>

      <Section
        title="Virtual relationships"
        count={scan.relationships.length}
        selected={selectedRelationships.length}
        onToggleAll={(checked) => toggleMany(scan.relationships.map(relationshipKey), checked)}
      >
        {scan.relationships.map((finding) => (
          <RelationshipFindingRow
            key={relationshipKey(finding)}
            finding={finding}
            checked={!excluded.has(relationshipKey(finding))}
            onCheckedChange={(checked) => toggle(relationshipKey(finding), checked)}
          />
        ))}
      </Section>

      {scan.finished && total === 0 && !scan.error && (
        <Card className="px-6 py-10 text-center">
          <p className="text-[14px] mb-1">Nothing to propose</p>
          <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            Every table already has a label, and no undeclared relationships stood out.
          </p>
        </Card>
      )}

      {total > 0 && (
        <div className="flex items-center justify-end gap-3 sticky bottom-0 py-3 bg-background">
          <p className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            {selectedCount} of {total} selected
          </p>
          <Button disabled={selectedCount === 0 || apply.isPending} onClick={() => apply.mutate()}>
            {apply.isPending ? "Applying…" : `Apply ${selectedCount}`}
          </Button>
        </div>
      )}
    </div>
  );
}
