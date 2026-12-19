"use client";

import { Input } from "@/components/ui/input";

export interface HeaderRowInputProps {
  id: string;
  value: number;
  onChange(headerRow: number): void;
}

export function HeaderRowInput({ id, value, onChange }: HeaderRowInputProps) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-muted-foreground" htmlFor={id}>
      Column names in row
      <Input
        id={id}
        type="number"
        min={0}
        step={1}
        value={value}
        onChange={(e) => {
          const row = Number(e.target.value);
          if (Number.isInteger(row) && row >= 0) onChange(row);
        }}
        className="h-7 w-16"
      />
      <span className="text-[12px]">0 = no column names; rows above it are skipped</span>
    </label>
  );
}
