"use client";

import type { DoctorDescriptionFinding } from "@/lib/types";
import type { DescriptionSettingsValue } from "@/lib/ai/doctor-settings";
import { ApplyButton } from "./apply-button";
import { FindingsSection } from "./findings-section";
import { DescriptionFindingRow, descriptionKey } from "./finding-rows";
import { SettingsPanel } from "./settings-panel";
import { SwitchField } from "./switch-field";

export interface DescriptionsPanelProps {
  settings: DescriptionSettingsValue;
  onSettingsChange(next: DescriptionSettingsValue): void;
  busy: boolean;
  action: React.ReactNode;
  notices: React.ReactNode;
  findings: DoctorDescriptionFinding[];
  selected: DoctorDescriptionFinding[];
  excluded: Set<string>;
  applied: Set<string>;
  emptyMessage: string | undefined;
  onToggle(key: string, checked: boolean): void;
  onToggleMany(keys: string[], checked: boolean): void;
  onApplyOne(finding: DoctorDescriptionFinding, signal: AbortSignal): Promise<unknown>;
  onApplySelected(signal: AbortSignal): Promise<unknown>;
}

export function DescriptionsPanel({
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
}: DescriptionsPanelProps) {
  return (
    <>
      <SettingsPanel
        title="Descriptions"
        description="Explains what each table holds and what its unclear columns mean. The AI reads these when it answers questions and builds dashboards."
        action={action}
      >
        <SwitchField
          label="Describe everything again"
          hint="When enabled, proposes new text for tables and columns that already have a description. Applying it replaces what was saved."
          checked={settings.describeAll}
          disabled={busy}
          onChange={(describeAll) => onSettingsChange({ describeAll })}
        />
      </SettingsPanel>

      {notices}

      <FindingsSection
        title="Table and column descriptions"
        count={findings.length}
        selected={selected.length}
        onToggleAll={(checked) => onToggleMany(findings.map(descriptionKey), checked)}
        emptyMessage={emptyMessage}
        apply={
          <ApplyButton size="sm" disabled={selected.length === 0} label={`Apply to ${selected.length} tables`} onApply={onApplySelected} />
        }
      >
        {findings.map((finding) => (
          <DescriptionFindingRow
            key={descriptionKey(finding)}
            finding={finding}
            checked={!excluded.has(descriptionKey(finding))}
            applied={applied.has(descriptionKey(finding))}
            onToggle={onToggle}
            onApply={onApplyOne}
          />
        ))}
      </FindingsSection>
    </>
  );
}
