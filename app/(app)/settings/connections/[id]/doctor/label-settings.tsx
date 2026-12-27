"use client";

import { SliderField } from "./slider-field";
import { SwitchField } from "./switch-field";
import { SettingsPanel } from "./settings-panel";
import type { LabelSettingsValue } from "@/lib/ai/doctor-settings";

export interface LabelSettingsProps {
  settings: LabelSettingsValue;
  onChange(next: LabelSettingsValue): void;
  disabled: boolean;
  action: React.ReactNode;
}

export function LabelSettings({ settings, onChange, disabled, action }: LabelSettingsProps) {
  function patch(next: Partial<LabelSettingsValue>) {
    onChange({ ...settings, ...next });
  }

  return (
    <SettingsPanel
      title="Labelling & Tagging Settings"
      description="Configure how the AI model introspects schemas to propose table labels, notes, and grouping tags."
      action={action}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
        <SwitchField
          label="Re-label all tables"
          hint="When enabled, proposes new labels and tags for all tables, including those that already have custom labels."
          checked={settings.relabelAll}
          disabled={disabled}
          onChange={(relabelAll) => patch({ relabelAll })}
        />

        <div className="p-3.5 rounded-lg border border-border/60 bg-card flex flex-col justify-center">
          <SliderField
            label="Model Temperature"
            hint="Lower is more deterministic; higher allows more creative variations."
            value={settings.temperature}
            min={0}
            max={1}
            step={0.05}
            disabled={disabled}
            onChange={(temperature) => patch({ temperature })}
          />
        </div>
      </div>
    </SettingsPanel>
  );
}
