"use client";

import type { ReactNode } from "react";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";

export interface WidgetOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

export function WidgetSelect({
  items,
  value,
  onChange,
  placeholder = "— select widget —",
  emptyText = "No widgets found",
  className,
  disabled,
}: {
  items: WidgetOption[];
  value: WidgetOption;
  onChange: (value: WidgetOption) => void;
  placeholder?: string;
  emptyText?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Combobox
      items={items}
      value={value}
      isItemEqualToValue={(a, b) => a.value === b.value}
      onValueChange={(v) => onChange(v ?? items[0])}
      disabled={disabled}
    >
      <ComboboxInput placeholder={placeholder} className={className} disabled={disabled} />
      <ComboboxContent>
        <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        <ComboboxList>
          {(item: WidgetOption) => (
            <ComboboxItem key={item.value} value={item} className="gap-1.5">
              {item.icon}
              {item.label}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
