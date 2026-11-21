"use client";

import { RELATIONSHIP_LIMITS, type RelationshipSettingsValue } from "@/lib/ai/doctor-settings";
import { SliderField } from "./slider-field";
import { SettingsPanel } from "./settings-panel";

export interface RelationshipSettingsProps {
  settings: RelationshipSettingsValue;
  onChange(next: RelationshipSettingsValue): void;
  disabled: boolean;
  action: React.ReactNode;
}

export function RelationshipSettings({ settings, onChange, disabled, action }: RelationshipSettingsProps) {
  function patch(next: Partial<RelationshipSettingsValue>) {
    onChange({ ...settings, ...next });
  }

  return (
    <SettingsPanel
      title="Relationship detection"
      description="Every proposal is joined against real rows before it reaches you — ones that rarely resolve are dropped."
      action={action}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-1">
        <SliderField
          label="Rows sampled"
          hint="Read from the source table per candidate."
          value={settings.sampleRows}
          min={50}
          max={2000}
          step={50}
          unit="rows"
          disabled={disabled}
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
          disabled={disabled}
          onChange={(minMatchPercent) => patch({ minMatchPercent })}
        />
      </div>
    </SettingsPanel>
  );
}
