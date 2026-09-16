"use client";

import { Input } from "@/components/ui/input";

export interface NumberFieldProps {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  disabled: boolean;
  onChange: (next: number) => void;
}

export function NumberField({ label, hint, value, min, max, suffix, disabled, onChange }: NumberFieldProps) {
  function commit(raw: string) {
    const next = Number(raw);
    if (Number.isFinite(next)) onChange(Math.min(max, Math.max(min, Math.trunc(next))));
  }

  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="text-[12.5px] font-medium">{label}</span>
      <span className="flex items-center gap-1.5">
        <Input
          type="number"
          className="h-7 w-20 text-[12.5px]"
          value={value}
          min={min}
          max={max}
          disabled={disabled}
          onChange={(e) => commit(e.target.value)}
        />
        {suffix && (
          <span className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            {suffix}
          </span>
        )}
      </span>
      <span className="text-[11.5px] leading-4" style={{ color: "var(--muted-foreground-faint)" }}>
        {hint}
      </span>
    </label>
  );
}
