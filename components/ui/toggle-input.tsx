"use client";

import { DataSelect, type DataSelectProps } from "@/components/ui/data-select";

const OPTIONS = [
  { value: true, label: "true" },
  { value: false, label: "false" },
];

type BoolOption = (typeof OPTIONS)[number];

export type ToggleInputProps = Omit<DataSelectProps<BoolOption, boolean>, "items" | "value" | "onChange"> & {
  value: boolean | null;
  onChange: (value: boolean | null) => void;
};

export function ToggleInput({ value, onChange, ...rest }: ToggleInputProps) {
  return (
    <DataSelect
      {...rest}
      items={OPTIONS}
      value={OPTIONS.find((o) => o.value === value) ?? null}
      onChange={(o) => onChange(o?.value ?? null)}
    />
  );
}
