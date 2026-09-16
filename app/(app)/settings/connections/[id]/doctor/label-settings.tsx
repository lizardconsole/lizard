"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { SettingsPanel } from "./settings-panel";

export interface LabelSettingsProps {
  relabelAll: boolean;
  onRelabelAllChange: (next: boolean) => void;
  disabled: boolean;
  action: React.ReactNode;
}

export function LabelSettings({ relabelAll, onRelabelAllChange, disabled, action }: LabelSettingsProps) {
  return (
    <SettingsPanel
      title="Labelling"
      description="Only tables without a label are sent to the model, unless you re-label everything."
      action={action}
    >
      <label
        className="flex items-center gap-2 text-[12.5px] select-none cursor-pointer w-fit"
        style={{ color: "var(--muted-foreground)" }}
      >
        <Checkbox checked={relabelAll} disabled={disabled} onCheckedChange={onRelabelAllChange} />
        Re-label tables that already have a label
      </label>
    </SettingsPanel>
  );
}
