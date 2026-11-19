"use client";

import type { DoctorTableFinding } from "@/lib/types";
import type { LabelSettingsValue } from "@/lib/ai/doctor-settings";
import { ApplyButton } from "./apply-button";
import { FindingsSection } from "./findings-section";
import { TableFindingRow, tableKey } from "./finding-rows";
import { LabelSettings } from "./label-settings";

export interface LabelsPanelProps {
  settings: LabelSettingsValue;
  onSettingsChange(next: LabelSettingsValue): void;
  busy: boolean;
  action: React.ReactNode;
  notices: React.ReactNode;
  findings: DoctorTableFinding[];
  selected: DoctorTableFinding[];
  excluded: Set<string>;
  applied: Set<string>;
  emptyMessage: string | undefined;
  onToggle(key: string, checked: boolean): void;
  onToggleMany(keys: string[], checked: boolean): void;
  onApplyOne(finding: DoctorTableFinding, signal: AbortSignal): Promise<unknown>;
  onApplySelected(signal: AbortSignal): Promise<unknown>;
}

export function LabelsPanel({
  settings,
  onSettingsChange,
  busy,
  action,
  notices,
  findings,
  selected,
  excluded,
  applied,
  emptyMessage,
  onToggle,
  onToggleMany,
  onApplyOne,
  onApplySelected,
}: LabelsPanelProps) {
  return (
    <>
      <LabelSettings settings={settings} onChange={onSettingsChange} disabled={busy} action={action} />

      {notices}

      <FindingsSection
        title="Table labels and tags"
        count={findings.length}
        selected={selected.length}
        onToggleAll={(checked) => onToggleMany(findings.map(tableKey), checked)}
        emptyMessage={emptyMessage}
        apply={
          <ApplyButton size="sm" disabled={selected.length === 0} label={`Apply ${selected.length} labels`} onApply={onApplySelected} />
        }
      >
        {findings.map((finding) => (
          <TableFindingRow
            key={tableKey(finding)}
            finding={finding}
            checked={!excluded.has(tableKey(finding))}
            applied={applied.has(tableKey(finding))}
            onToggle={onToggle}
            onApply={onApplyOne}
          />
        ))}
      </FindingsSection>
    </>
  );
}
