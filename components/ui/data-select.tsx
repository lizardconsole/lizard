"use client";

import type { ValueOption } from "@/lib/types/options";
import * as React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";

const NONE = "__none__" as const;

export interface DataSelectProps<T, V> {
  items: T[];
  value: T | null;
  onChange(item: T | null): void;
  getValue?(item: T): V;
  getLabel?(item: T): React.ReactNode;
  getTriggerLabel?(item: T): React.ReactNode;
  placeholder?: string;
  label?: React.ReactNode;
  clearable?: boolean;
  clearLabel?: React.ReactNode;
  size?: "sm" | "default";
  color?: string;
  className?: string;
  disabled?: boolean;
  loading?: boolean;
}

export function DataSelect<T, V>({
  items,
  value,
  onChange,
  getValue = (item: T) => (item as ValueOption<V, React.ReactNode>).value,
  getLabel = (item: T) => (item as ValueOption<V, React.ReactNode>).label,
  getTriggerLabel = getLabel,
  placeholder = "Select…",
  label,
  clearable = false,
  clearLabel = "—",
  size = "default",
  color,
  className,
  disabled,
  loading = false,
}: DataSelectProps<T, V>) {
  const selectedValue = value ? getValue(value) : null;
  const hasSelectedItem = selectedValue !== null && items.some((item) => getValue(item) === selectedValue);
  const selected = hasSelectedItem ? selectedValue : clearable ? NONE : null;

  const selectItems = [
    ...(clearable ? [{ value: NONE, label: clearLabel }] : []),
    ...items.map((item) => ({ value: getValue(item), label: getTriggerLabel(item) })),
  ];

  return (
    <Select<V | typeof NONE>
      items={selectItems}
      value={selected}
      onValueChange={(v) => onChange(v === NONE ? null : (items.find((i) => getValue(i) === v) ?? null))}
      disabled={disabled}
    >
      <SelectTrigger
        size={size}
        className={cn(color && "[&_svg]:text-current", className)}
        style={color ? { color, borderColor: color } : undefined}
      >
        <SelectValue placeholder={loading ? "Loading…" : placeholder} />
        {loading && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />}
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {label && <SelectLabel>{label}</SelectLabel>}
          {clearable && <SelectItem value={NONE}>{clearLabel}</SelectItem>}
          {items.map((item) => (
            <SelectItem key={String(getValue(item))} value={getValue(item)}>
              {getLabel(item)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
