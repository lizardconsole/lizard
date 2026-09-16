"use client";

import { Switch } from "@/components/ui/switch";
import { SliderField } from "./slider-field";
import { SettingsPanel } from "./settings-panel";
import type { LabelSettingsValue } from "@/lib/ai/doctor-settings";

export interface LabelSettingsProps {
  settings: LabelSettingsValue;
  onChange: (next: LabelSettingsValue) => void;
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
        {/* Switch Card */}
        <div
          className={`flex items-start justify-between gap-4 p-3.5 rounded-lg border transition-all ${
            settings.relabelAll ? "bg-muted/40 border-primary/20" : "bg-card border-border/60"
          } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
        >
          <div className="space-y-1 min-w-0">
            <label
              htmlFor="relabel-all-switch"
              className="text-[13px] font-medium leading-none cursor-pointer block"
            >
              Re-label all tables
            </label>
            <p className="text-[12px] text-muted-foreground leading-relaxed">
              When enabled, proposes new labels and tags for all tables, including those that already have custom labels.
            </p>
          </div>
          <div className="pt-0.5 shrink-0">
            <Switch
              id="relabel-all-switch"
              checked={settings.relabelAll}
              disabled={disabled}
              onCheckedChange={(relabelAll) => patch({ relabelAll })}
            />
          </div>
        </div>

        {/* Temperature Slider */}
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
