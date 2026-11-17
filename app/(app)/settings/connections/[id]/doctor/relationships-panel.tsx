"use client";

import type { DoctorRelationshipFinding } from "@/lib/types";
import type { RelationshipSettingsValue } from "@/lib/ai/doctor-settings";
import { ApplyButton } from "./apply-button";
import { FindingsSection } from "./findings-section";
import { RelationshipFindingRow, relationshipKey } from "./finding-rows";
import { RelationshipSettings } from "./relationship-settings";

export interface RelationshipsPanelProps {
  settings: RelationshipSettingsValue;
  onSettingsChange(next: RelationshipSettingsValue): void;
  verifiable: boolean;
  busy: boolean;
  action: React.ReactNode;
  notices: React.ReactNode;
  findings: DoctorRelationshipFinding[];
  selected: DoctorRelationshipFinding[];
  excluded: Set<string>;
  applied: Set<string>;
  emptyMessage: string | undefined;
  onToggle(key: string, checked: boolean): void;
  onToggleMany(keys: string[], checked: boolean): void;
  onApplyOne(finding: DoctorRelationshipFinding, signal: AbortSignal): Promise<unknown>;
  onApplySelected(signal: AbortSignal): Promise<unknown>;
}

export function RelationshipsPanel({
  settings,
  onSettingsChange,
  verifiable,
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
}: RelationshipsPanelProps) {
  return (
    <>
      <RelationshipSettings settings={settings} onChange={onSettingsChange} verifiable={verifiable} disabled={busy} action={action} />

      {notices}

      <FindingsSection
        title="Virtual relationships"
        count={findings.length}
        selected={selected.length}
        onToggleAll={(checked) => onToggleMany(findings.map(relationshipKey), checked)}
        emptyMessage={emptyMessage}
        apply={
          <ApplyButton
            size="sm"
            disabled={selected.length === 0}
            label={`Apply ${selected.length} relationships`}
            onApply={onApplySelected}
          />
        }
      >
        {findings.map((finding) => (
          <RelationshipFindingRow
            key={relationshipKey(finding)}
            finding={finding}
            checked={!excluded.has(relationshipKey(finding))}
            applied={applied.has(relationshipKey(finding))}
            onToggle={onToggle}
            onApply={onApplyOne}
          />
        ))}
      </FindingsSection>
    </>
  );
}
