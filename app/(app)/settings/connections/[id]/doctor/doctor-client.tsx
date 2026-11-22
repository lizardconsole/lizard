"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { Info, Sparkles, Square } from "lucide-react";
import type { DoctorPhase, DoctorRelationshipFinding, DoctorTableFinding } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EngineIcon } from "@/components/engine-icon";
import { useConnPref } from "@/hooks/pref";
import { genKey } from "@/lib/gen-key";
import { createQuerySchema } from "@/hooks/query-schema";
import { useCurrentLocation } from "@/hooks/redirect";
import { search } from "@/lib/query-string";
import type { ConnectionRow } from "../../../connection-form-state";
import { useDoctorScan, type DoctorScan } from "./use-doctor-scan";
import { useApplyFindings } from "./use-apply-findings";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { relationshipKey, tableKey } from "./finding-rows";
import { DOCTOR_TABS, DoctorTabs, type DoctorTab, type TaskProgress } from "./doctor-tabs";
import { OverviewPanel } from "./overview-panel";
import { LabelsPanel } from "./labels-panel";
import { RelationshipsPanel } from "./relationships-panel";
import { ScanNotices } from "./scan-notices";
import {
  normalizeLabelSettings,
  LABEL_DEFAULTS,
  type LabelSettingsValue,
  normalizeRelationshipSettings,
  RELATIONSHIP_DEFAULTS,
  type RelationshipSettingsValue,
} from "@/lib/ai/doctor-settings";

const useTabParam = createQuerySchema({ tab: z.enum(DOCTOR_TABS).default("overview") });

const DOCTOR_LABEL_SETTINGS_KEY = genKey("ai", "doctor", "label-settings");
const DOCTOR_RELATIONSHIP_SETTINGS_KEY = genKey("ai", "doctor", "relationship-settings");

function taskProgress(phase: DoctorPhase, scan: DoctorScan): TaskProgress {
  return {
    running: scan.isRunning(phase),
    done: phase === "labels" ? scan.labelsDone : scan.relationshipsDone,
    total: (phase === "labels" ? scan.scope?.labelBatches : scan.scope?.relationshipBatches) ?? 0,
  };
}

interface DoctorClientProps {
  connection: ConnectionRow;
}

export function DoctorClient({ connection }: DoctorClientProps) {
  const redirect = useCurrentLocation();
  const { schemaMeta } = useSchemaMeta(connection.name, undefined);
  const [{ tab }, setTabParam] = useTabParam();
  const showTab = useCallback((next: DoctorTab) => setTabParam({ tab: next }), [setTabParam]);
  const [labelSettings, setLabelSettings] = useConnPref<LabelSettingsValue>(connection.id, DOCTOR_LABEL_SETTINGS_KEY, LABEL_DEFAULTS);
  const labels = normalizeLabelSettings(labelSettings);
  const [relationshipSettings, setRelationshipSettings] = useConnPref<RelationshipSettingsValue>(
    connection.id,
    DOCTOR_RELATIONSHIP_SETTINGS_KEY,
    RELATIONSHIP_DEFAULTS,
  );
  const relationships = normalizeRelationshipSettings(relationshipSettings);

  const scan = useDoctorScan(connection.id);

  const [excluded, setExcluded] = useState<Set<string>>(new Set());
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
  const applySelectedTables = useCallback(
    (signal: AbortSignal) => apply({ tables: selectedTables, relationships: [] }, signal),
    [apply, selectedTables],
  );
  const applyRelationship = useCallback(
    (finding: DoctorRelationshipFinding, signal: AbortSignal) => apply({ tables: [], relationships: [finding] }, signal),
    [apply],
  );
  const applySelectedRelationships = useCallback(
    (signal: AbortSignal) => apply({ tables: [], relationships: selectedRelationships }, signal),
    [apply, selectedRelationships],
  );

  function run(phase: DoctorPhase, fresh: boolean) {
    showTab(phase);
    scan.start({
      phases: [phase],
      fresh,
      relabelAll: phase === "labels" && labels.relabelAll,
      temperature: phase === "labels" ? labels.temperature : undefined,
      relationships,
    });
  }

  const progress: Record<DoctorPhase, TaskProgress> = {
    labels: taskProgress("labels", scan),
    relationships: taskProgress("relationships", scan),
  };

  function notices(phase: DoctorPhase) {
    if (!scan.phases.includes(phase)) return null;
    return (
      <ScanNotices
        error={scan.error}
        warnings={scan.warnings}
        failures={scan.failures}
        reused={scan.busy ? 0 : scan.reused}
        onRunFresh={() => run(phase, true)}
      />
    );
  }

  function taskAction(phase: DoctorPhase) {
    if (scan.isRunning(phase)) {
      return (
        <Button variant="destructive" size="sm" onClick={scan.stop}>
          <Square /> Stop
        </Button>
      );
    }
    return (
      <Button size="sm" disabled={scan.busy} onClick={() => run(phase, false)}>
        <Sparkles /> Run
      </Button>
    );
  }

  function emptyMessage(phase: DoctorPhase, message: string): string | undefined {
    return scan.completed.includes(phase) && !scan.busy && !scan.error ? message : undefined;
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
            Proposes a human label and grouping tags for every table, and the relationships the schema implies but never declared as foreign
            keys. Each task runs on its own, and nothing is written until you apply it.
          </p>
        </div>
        <Button variant="secondary" nativeButton={false} render={<Link href="/settings/connections" />}>
          Back
        </Button>
      </div>

      <Card className="p-4 gap-4">
        {(scan.scope || scan.connectionNote) && (
          <div className="flex flex-col gap-3">
            {scan.scope && (
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="secondary">{scan.scope.tables} tables</Badge>
                <Badge variant="secondary">
                  {scan.scope.schemas.length} {scan.scope.schemas.length === 1 ? "schema" : "schemas"}
                </Badge>
                {scan.scope.phases.includes("labels") && <Badge variant="secondary">{scan.scope.labelTargets} unlabelled</Badge>}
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
                  render={<Link href={`/settings/connections/${connection.id}/edit${search({ redirect })}`} />}
                >
                  Edit connection
                </Button>
              </div>
            )}
          </div>
        )}

        <DoctorTabs value={tab} onValueChange={showTab} progress={progress}>
          {tab === "overview" && (
            <OverviewPanel scope={scan.scope} schemaMeta={schemaMeta} findings={scan.tables} onViewLabels={() => showTab("labels")} />
          )}
          {tab === "labels" && (
            <LabelsPanel
              settings={labels}
              onSettingsChange={setLabelSettings}
              busy={scan.busy}
              action={taskAction("labels")}
              notices={notices("labels")}
              findings={scan.tables}
              selected={selectedTables}
              excluded={excluded}
              applied={applied}
              emptyMessage={emptyMessage(
                "labels",
                scan.scope?.labelTargets === 0 ? "Every table already has a label." : "No label proposals came back for this run.",
              )}
              onToggle={toggle}
              onToggleMany={toggleMany}
              onApplyOne={applyTable}
              onApplySelected={applySelectedTables}
            />
          )}
          {tab === "relationships" && (
            <RelationshipsPanel
              settings={relationships}
              onSettingsChange={setRelationshipSettings}
              busy={scan.busy}
              action={taskAction("relationships")}
              notices={notices("relationships")}
              findings={scan.relationships}
              selected={selectedRelationships}
              excluded={excluded}
              applied={applied}
              emptyMessage={emptyMessage("relationships", "No undeclared relationships stood out.")}
              onToggle={toggle}
              onToggleMany={toggleMany}
              onApplyOne={applyRelationship}
              onApplySelected={applySelectedRelationships}
            />
          )}
        </DoctorTabs>
      </Card>
    </div>
  );
}
