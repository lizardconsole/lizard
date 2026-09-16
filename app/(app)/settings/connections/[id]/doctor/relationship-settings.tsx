"use client";

import { RELATIONSHIP_LIMITS, type RelationshipSettingsValue } from "@/lib/ai/doctor-settings";
import { SliderField } from "./slider-field";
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
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-1">
        <SliderField
          label="Model steps"
          hint="Per batch. More steps let it reconsider, at more tokens."
          value={settings.relationshipSteps}
          min={RELATIONSHIP_LIMITS.relationshipSteps.min}
          max={RELATIONSHIP_LIMITS.relationshipSteps.max}
          step={1}
          unit="steps"
          disabled={disabled}
          onChange={(relationshipSteps) => patch({ relationshipSteps })}
        />
        <SliderField
          label="Rows sampled"
          hint="Read from the source table per candidate."
          value={settings.sampleRows}
          min={50}
          max={2000}
          step={50}
          unit="rows"
          disabled={disabled || !verifiable}
          onChange={(sampleRows) => patch({ sampleRows })}
        />
        <SliderField
          label="Minimum match"
          hint="Share of sampled rows that must resolve to keep it."
          value={settings.minMatchPercent}
          min={RELATIONSHIP_LIMITS.minMatchPercent.min}
          max={RELATIONSHIP_LIMITS.minMatchPercent.max}
          step={5}
          suffix="%"
          disabled={disabled || !verifiable}
          onChange={(minMatchPercent) => patch({ minMatchPercent })}
        />
      </div>
    </SettingsPanel>
  );
}
