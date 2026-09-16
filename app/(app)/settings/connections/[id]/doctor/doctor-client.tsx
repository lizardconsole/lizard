"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { z } from "zod";
import { Info, Sparkles, Square, TriangleAlert } from "lucide-react";
import {
  DOCTOR_PHASES,
  type DoctorProgress,
  type DoctorRelationshipFinding,
  type DoctorTableFinding,
} from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EngineIcon } from "@/components/engine-icon";
import { useConnPref } from "@/hooks/use-pref";
import { prefKey } from "@/lib/scope-pref-keys";
import { createQuerySchema } from "@/hooks/use-query-schema";
import type { ConnectionRow } from "../../../connection-form-state";
import { useDoctorScan, type DoctorScan } from "./use-doctor-scan";
import { useApplyFindings } from "./use-apply-findings";
import { ApplyButton } from "./apply-button";
import { RelationshipFindingRow, TableFindingRow, relationshipKey, tableKey } from "./finding-rows";
import { doctorStepper, DoctorStepper, type DoctorStepId, type DoctorStepperProps } from "./doctor-stepper";
import { LabelSettings } from "./label-settings";
import { RelationshipSettings } from "./relationship-settings";
import {
  normalizeRelationshipSettings,
  RELATIONSHIP_DEFAULTS,
  type RelationshipSettingsValue,
} from "@/lib/ai/doctor-settings";

const STEP_IDS = doctorStepper.steps.map((s) => s.id) as [DoctorStepId, ...DoctorStepId[]];
const useSelectedStepParam = createQuerySchema({ step: z.enum(STEP_IDS).nullable().default(null) });

const DOCTOR_PROGRESS_KEY = prefKey("ai", "doctor", "progress");
const DOCTOR_RELATIONSHIP_SETTINGS_KEY = prefKey("ai", "doctor", "relationship-settings");
const BLANK_PROGRESS: DoctorProgress = { labels: null, relationships: null };

function ranAgo(iso: string | null): string | undefined {
  if (!iso) return undefined;
  return `last completed ${formatDistanceToNow(new Date(iso), { addSuffix: true })}`;
}

function phaseMeta(done: number, total: number, settled: boolean, iso: string | null): string {
  if (!settled && total > 0 && done > 0 && done < total) {
    return `stopped after ${done} of ${total} batches — Run picks up what is left`;
  }
  return ranAgo(iso) ?? "";
}

type StepperState = Omit<DoctorStepperProps, "clickable" | "onStepClick">;

function stepperState(scan: DoctorScan, saved: DoctorProgress, applied: boolean): StepperState {
  const labels = { done: scan.labelsDone, total: scan.scope?.labelBatches ?? 0 };
  const relationships = { done: scan.relationshipsDone, total: scan.scope?.relationshipBatches ?? 0 };
  const progress = { labels, relationships };

  const done = new Set(scan.completed);
  const labelsDone = done.has("labels") || Boolean(saved.labels);
  const relationshipsDone = done.has("relationships") || Boolean(saved.relationships);

  const completed: DoctorStepId[] = [];
  if (scan.scope || saved.labels || saved.relationships) completed.push("schema");
  if (labelsDone) completed.push("labels");
  if (relationshipsDone) completed.push("relationships");
  if (applied) completed.push("review");

  const running: DoctorStepId[] = [];
  if (scan.busy) {
    if (!scan.scope) running.push("schema");
    running.push(...scan.running);
  }

  const meta = {
    labels: phaseMeta(labels.done, labels.total, labelsDone || scan.isRunning("labels"), saved.labels),
    relationships: phaseMeta(
      relationships.done,
      relationships.total,
      relationshipsDone || scan.isRunning("relationships"),
      saved.relationships,
    ),
  };

  const step = currentStep(scan, labelsDone, relationshipsDone);
  const failed = scan.error ? step : null;
  return { step, completed, running, failed, progress, meta };
}

function currentStep(scan: DoctorScan, labelsDone: boolean, relationshipsDone: boolean): DoctorStepId {
  if (scan.isRunning("labels")) return "labels";
  if (scan.isRunning("relationships")) return "relationships";
  if (!scan.scope && scan.busy) return "schema";
  if (scan.error) return scan.scope ? "labels" : "schema";
  if (scan.lastFinished) return scan.lastFinished;
  if (!labelsDone) return "labels";
  if (!relationshipsDone) return "relationships";
  return "review";
}

interface SectionProps {
  title: string;
  count: number;
  selected: number;
  onToggleAll: (checked: boolean) => void;
  apply: React.ReactNode;
  children: React.ReactNode;
  emptyMessage: string | undefined;
}

function Section({ title, count, selected, onToggleAll, apply, children, emptyMessage }: SectionProps) {
  if (count === 0) {
    if (!emptyMessage) return null;
    return (
      <section className="border-t pt-6 pb-4 text-center" style={{ borderColor: "var(--border)" }}>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {emptyMessage}
        </p>
      </section>
    );
  }
  return (
    <section className="border-t pt-3" style={{ borderColor: "var(--border)" }}>
      <div className="flex items-center justify-between gap-3 px-1 pb-1 flex-wrap">
        <h3 className="text-[13.5px] font-semibold">
          {title}{" "}
          <span className="font-normal" style={{ color: "var(--muted-foreground-faint)" }}>
            {selected} of {count} selected
          </span>
        </h3>
        <div className="flex gap-1 items-center">
          <Button variant="ghost" size="sm" onClick={() => onToggleAll(true)}>
            All
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onToggleAll(false)}>
            None
          </Button>
          {apply}
        </div>
      </div>
      <div className="max-h-105 overflow-y-auto scrollbar-thin">{children}</div>
    </section>
  );
}

export function DoctorClient({ connection }: { connection: ConnectionRow }) {
  const [saved, setSaved] = useConnPref<DoctorProgress>(connection.id, DOCTOR_PROGRESS_KEY, BLANK_PROGRESS);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const scan = useDoctorScan(connection.id, {
    onPhaseComplete: (phase) => setSaved({ ...savedRef.current, [phase]: new Date().toISOString() }),
  });
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [relabelAll, setRelabelAll] = useState(false);
  const [relationshipSettings, setRelationshipSettings] = useConnPref<RelationshipSettingsValue>(
    connection.id,
    DOCTOR_RELATIONSHIP_SETTINGS_KEY,
    RELATIONSHIP_DEFAULTS,
  );
  const relationships = normalizeRelationshipSettings(relationshipSettings);
  const [{ step: selectedStep }, setSelectedStepParam] = useSelectedStepParam();
  const [runAllPending, setRunAllPending] = useState(false);

  useEffect(() => {
    if (scan.busy) setSelectedStepParam({ step: null });
  }, [scan.busy]);

  const [applied, apply] = useApplyFindings(connection.id);

  const selectedTables = useMemo(
    () => scan.tables.filter((t) => !excluded.has(tableKey(t)) && !applied.has(tableKey(t))),
    [scan.tables, excluded, applied],
  );
  const selectedRelationships = useMemo(
    () => scan.relationships.filter((r) => !excluded.has(relationshipKey(r)) && !applied.has(relationshipKey(r))),
    [scan.relationships, excluded, applied],
  );

  const toggle = useCallback((key: string, checked: boolean) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (checked) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleMany = useCallback((keys: string[], checked: boolean) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (checked) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  }, []);

  const applyTable = useCallback(
    (finding: DoctorTableFinding, signal: AbortSignal) => apply({ tables: [finding], relationships: [] }, signal),
    [apply],
  );
  const applyRelationship = useCallback(
    (finding: DoctorRelationshipFinding, signal: AbortSignal) =>
      apply({ tables: [], relationships: [finding] }, signal),
    [apply],
  );

  const total = scan.tables.length + scan.relationships.length;
  const allApplied = total > 0 && applied.size >= total;
  const steps = stepperState(scan, saved, allApplied);
  const everRan = Boolean(saved.labels || saved.relationships || scan.scope);
  const shownStep = selectedStep ?? steps.step;
  const showLabelsSection = shownStep === "labels" || shownStep === "review";
  const showRelationshipsSection = shownStep === "relationships" || shownStep === "review";
  const clickableSteps: DoctorStepId[] = scan.busy
    ? DOCTOR_PHASES.filter((id) => scan.isRunning(id))
    : [...DOCTOR_PHASES, "review"];

  function stop() {
    scan.stop();
    setRunAllPending(false);
  }

  function startRunAll() {
    setRunAllPending(true);
    scan.start({ phases: ["labels"], relabelAll, relationships });
  }

  function continueToRelationships() {
    setRunAllPending(false);
    scan.start({ phases: ["relationships"], relationships });
  }

  const awaitingLabelApply = runAllPending && !scan.busy && !scan.error;
  const readyToContinue = awaitingLabelApply && (scan.tables.length === 0 || selectedTables.length === 0);

  const stopButton = (
    <Button variant="destructive" size="sm" onClick={stop}>
      <Square /> Stop
    </Button>
  );

  function phaseAction(id: DoctorStepId) {
    if (id === "review") return null;
    if (id === "schema") return scan.busy && !scan.scope ? stopButton : null;
    if (scan.isRunning(id)) return stopButton;
    const label = steps.completed.includes(id) ? "Run again" : "Run";
    return (
      <Button
        variant="secondary"
        size="sm"
        disabled={scan.busy}
        onClick={() =>
          scan.start({
            phases: [id],
            relabelAll: id === "labels" && relabelAll,
            relationships,
          })
        }
      >
        <Sparkles /> {label}
      </Button>
    );
  }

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
          {scan.busy ? (
            <Button variant="destructive" onClick={stop}>
              <Square /> Stop
            </Button>
          ) : (
            <Button onClick={startRunAll}>
              <Sparkles /> {everRan ? "Run all again" : "Run all"}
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
            {scan.scope.phases.includes("labels") && (
              <Badge variant="secondary">{scan.scope.labelTargets} unlabelled</Badge>
            )}
          </div>
        )}
        {scan.connectionNote && (
          <div
            className="flex items-center justify-between gap-3 flex-wrap rounded-lg border p-3"
            style={{ borderColor: "var(--border)" }}
          >
            <p className="text-[13px] flex items-center gap-1.5" style={{ color: "var(--muted-foreground)" }}>
              <Info className="size-3.5 shrink-0" /> {scan.connectionNote}
            </p>
            <Button
              variant="secondary"
              size="sm"
              nativeButton={false}
              render={<Link href={`/settings/connections/${connection.id}/edit`} />}
            >
              Edit connection
            </Button>
          </div>
        )}
        <DoctorStepper
          {...steps}
          step={shownStep}
          clickable={clickableSteps}
          onStepClick={(id) => setSelectedStepParam({ step: id })}
        />
        {shownStep === "labels" && (
          <LabelSettings
            relabelAll={relabelAll}
            onRelabelAllChange={setRelabelAll}
            disabled={scan.busy}
            action={phaseAction("labels")}
          />
        )}
        {shownStep === "relationships" && (
          <RelationshipSettings
            settings={relationships}
            onChange={setRelationshipSettings}
            verifiable={connection.engine !== "mongo"}
            disabled={scan.busy}
            action={phaseAction("relationships")}
          />
        )}

        {awaitingLabelApply && (
          <div
            className="flex items-center justify-between gap-3 flex-wrap rounded-lg border p-3"
            style={{ borderColor: "var(--border)" }}
          >
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              {readyToContinue
                ? "Labels applied — ready to find relationships using these names."
                : "Apply or exclude these labels before continuing to relationships — they help name what's being joined."}
            </p>
            <Button size="sm" disabled={!readyToContinue} onClick={continueToRelationships}>
              <Sparkles /> Continue to relationships
            </Button>
          </div>
        )}

        {scan.error && (
          <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
            {scan.error}
          </p>
        )}

        {scan.warnings.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <p className="text-[13px] flex items-center gap-1.5">
              <TriangleAlert className="size-3.5" /> {scan.warnings.length}{" "}
              {scan.warnings.length === 1 ? "batch" : "batches"} failed — the rest of the scan is unaffected.
            </p>
            {scan.warnings.slice(0, 3).map((w, i) => (
              <p key={i} className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
                {w}
              </p>
            ))}
          </div>
        )}

        {showLabelsSection && (
          <Section
            title="Table labels and tags"
            count={scan.tables.length}
            selected={selectedTables.length}
            onToggleAll={(checked) => toggleMany(scan.tables.map(tableKey), checked)}
            emptyMessage={
              scan.scope && !scan.busy && !scan.error
                ? scan.scope.labelTargets === 0
                  ? "Every table already has a label."
                  : steps.completed.includes("labels")
                    ? "No label proposals came back for this run."
                    : undefined
                : undefined
            }
            apply={
              <ApplyButton
                size="sm"
                disabled={selectedTables.length === 0}
                label={`Apply ${selectedTables.length} labels`}
                onApply={(signal) => apply({ tables: selectedTables, relationships: [] }, signal)}
              />
            }
          >
            {scan.tables.map((finding) => (
              <TableFindingRow
                key={tableKey(finding)}
                finding={finding}
                checked={!excluded.has(tableKey(finding))}
                applied={applied.has(tableKey(finding))}
                onToggle={toggle}
                onApply={applyTable}
              />
            ))}
          </Section>
        )}

        {showRelationshipsSection && (
          <Section
            title="Virtual relationships"
            count={scan.relationships.length}
            selected={selectedRelationships.length}
            onToggleAll={(checked) => toggleMany(scan.relationships.map(relationshipKey), checked)}
            emptyMessage={
              scan.scope && !scan.busy && !scan.error && steps.completed.includes("relationships")
                ? "No undeclared relationships stood out."
                : undefined
            }
            apply={
              <ApplyButton
                size="sm"
                disabled={selectedRelationships.length === 0}
                label={`Apply ${selectedRelationships.length} relationships`}
                onApply={(signal) => apply({ tables: [], relationships: selectedRelationships }, signal)}
              />
            }
          >
            {scan.relationships.map((finding) => (
              <RelationshipFindingRow
                key={relationshipKey(finding)}
                finding={finding}
                checked={!excluded.has(relationshipKey(finding))}
                applied={applied.has(relationshipKey(finding))}
                onToggle={toggle}
                onApply={applyRelationship}
              />
            ))}
          </Section>
        )}
      </Card>
    </div>
  );
}
