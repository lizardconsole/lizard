"use client";

import { RELATIONSHIP_LIMITS, type RelationshipSettingsValue } from "@/lib/ai/doctor-settings";
import { NumberField } from "./number-field";
import { SettingsPanel } from "./settings-panel";

export interface RelationshipSettingsProps {
  settings: RelationshipSettingsValue;
  onChange: (next: RelationshipSettingsValue) => void;
  verifiable: boolean;
  disabled: boolean;
  action: React.ReactNode;
}

export function RelationshipSettings({ settings, onChange, verifiable, disabled, action }: RelationshipSettingsProps) {
  function patch(next: Partial<RelationshipSettingsValue>) {
    onChange({ ...settings, ...next });
  }

  return (
    <SettingsPanel
      title="Relationship detection"
      description={
        verifiable
          ? "Every proposal is joined against real rows before it reaches you — ones that rarely resolve are dropped."
          : "Mongo connections can't be probed, so proposals are reported without a data check."
      }
      action={action}
    >
      <div className="flex gap-x-6 gap-y-3 flex-wrap">
        <NumberField
          label="Model steps"
          hint="Per batch. More steps let it reconsider, at more tokens."
          value={settings.relationshipSteps}
          {...RELATIONSHIP_LIMITS.relationshipSteps}
          disabled={disabled}
          onChange={(relationshipSteps) => patch({ relationshipSteps })}
        />
        <NumberField
          label="Rows sampled"
          hint="Read from the source table per candidate."
          value={settings.sampleRows}
          {...RELATIONSHIP_LIMITS.sampleRows}
          disabled={disabled || !verifiable}
          onChange={(sampleRows) => patch({ sampleRows })}
        />
        <NumberField
          label="Minimum match"
          hint="Share of sampled rows that must resolve to keep it."
          value={settings.minMatchPercent}
          {...RELATIONSHIP_LIMITS.minMatchPercent}
          suffix="%"
          disabled={disabled || !verifiable}
          onChange={(minMatchPercent) => patch({ minMatchPercent })}
        />
      </div>
    </SettingsPanel>
  );
}
