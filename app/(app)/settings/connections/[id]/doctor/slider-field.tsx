"use client";

import { Slider } from "@/components/ui/slider";

export interface SliderFieldProps {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  unit?: string;
  disabled: boolean;
  onChange: (next: number) => void;
}

export function SliderField({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  suffix = "",
  unit = "",
  disabled,
  onChange,
}: SliderFieldProps) {
  return (
    <div className={`flex flex-col gap-2 min-w-48 flex-1 ${disabled ? "opacity-50" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium leading-none">{label}</span>
        <span className="text-[11.5px] font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-md tabular-nums border border-primary/20">
          {value}
          {suffix}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>

      <div className="py-1">
        <Slider
          value={[value]}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onValueChange={(v) => {
            const next = Array.isArray(v) ? v[0] : v;
            if (typeof next === "number" && Number.isFinite(next)) {
              onChange(next);
            }
          }}
        />
      </div>

      <div className="flex items-center justify-between text-[11px] text-muted-foreground leading-tight">
        <span>{hint}</span>
      </div>
    </div>
  );
}
