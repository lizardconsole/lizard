"use client";

import * as React from "react";
import type { ColumnNumericInfo } from "@/lib/types";
import { TypedInput } from "@/components/ui/typed-input";

function stepFor(numeric: ColumnNumericInfo | null): number | "any" {
  if (!numeric || numeric.scale == null) return "any";
  if (numeric.scale === 0) return 1;
  return Number((10 ** -numeric.scale).toFixed(numeric.scale));
}

export function NumberInput({
  numeric,
  value,
  onChange,
  onKeyDown,
  ...props
}: Omit<React.ComponentProps<typeof TypedInput>, "type" | "value" | "onChange" | "step" | "min"> & {
  numeric: ColumnNumericInfo | null;
  value: number | "";
  onChange: (value: number | "") => void;
}) {
  const unsigned = numeric?.unsigned ?? false;
  return (
    <TypedInput
      type="number"
      step={stepFor(numeric)}
      min={unsigned ? 0 : undefined}
      value={value}
      onChange={(v) => onChange(typeof v === "number" ? v : "")}
      onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
        if (unsigned && e.key === "-") e.preventDefault();
        onKeyDown?.(e);
      }}
      {...props}
    />
  );
}
