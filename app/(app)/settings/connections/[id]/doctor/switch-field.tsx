"use client";

import { useId } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export interface SwitchFieldProps {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange(checked: boolean): void;
}

export function SwitchField({ label, hint, checked, disabled, onChange }: SwitchFieldProps) {
  const id = useId();
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4 p-3.5 rounded-lg border transition-all",
        checked ? "bg-muted/40 border-primary/20" : "bg-card border-border/60",
        disabled && "opacity-50 cursor-not-allowed",
      )}
    >
      <div className="space-y-1 min-w-0">
        <label htmlFor={id} className="text-[13px] font-medium leading-none cursor-pointer block">
          {label}
        </label>
        <p className="text-[12px] text-muted-foreground leading-relaxed">{hint}</p>
      </div>
      <div className="pt-0.5 shrink-0">
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      </div>
    </div>
  );
}
