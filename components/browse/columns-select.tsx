"use client";

import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";

export interface ColumnsSelectProps<T> {
  items: T[];
  value: T | null;
  onChange: (item: T | null) => void;
  placeholder?: string;
  emptyText?: string;
  className?: string;
  disabled?: boolean;
  clearable?: boolean;
  getLabel?: (item: T) => string;
}

export function ColumnsSelect<T extends { name: string }>({
  items,
  value,
  onChange,
  placeholder = "— select column —",
  emptyText = "No columns found",
  clearable = false,
  getLabel = (item: T) => item.name,
  ...rest
}: ColumnsSelectProps<T>) {
  return (
    <Combobox<T>
      items={items}
      value={value}
      isItemEqualToValue={(a, b) => a.name === b.name}
      onValueChange={onChange}
      disabled={rest.disabled}
      itemToStringLabel={getLabel}
    >
      <ComboboxInput placeholder={placeholder} {...rest} showClear={clearable && value !== null} />
      <ComboboxContent>
        <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        <ComboboxList>
          {(item: T) => (
            <ComboboxItem key={item.name} value={item}>
              {getLabel(item)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
