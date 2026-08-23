"use client";

import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";

export function ColumnsSelect<T extends { name: string }>({
  items,
  value,
  onChange,
  placeholder = "— select column —",
  emptyText = "No columns found",
  className,
  disabled,
  clearable,
  getLabel = (item: T) => item.name,
}: {
  items: T[];
  value: T | null;
  onChange: (item: T | null) => void;
  placeholder?: string;
  emptyText?: string;
  className?: string;
  disabled?: boolean;
  clearable?: boolean;
  getLabel?: (item: T) => string;
}) {
  return (
    <Combobox<T>
      items={items}
      value={value}
      isItemEqualToValue={(a, b) => a.name === b.name}
      onValueChange={onChange}
      disabled={disabled}
      itemToStringLabel={getLabel}
    >
      <ComboboxInput
        placeholder={placeholder}
        className={className}
        disabled={disabled}
        showClear={clearable && value !== null}
      />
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
