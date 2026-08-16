"use client";

// Schema-level analog of ConnectionPicker (./connection-picker.tsx).
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { DataSelect } from "@/components/ui/data-select";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { SCHEMA_PICKER_SELECT_THRESHOLD } from "@/config";

export interface SchemaPickerProps {
  connectionName: string | undefined;
  value: string | null;
  onChange: (schemaName: string | null) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

export function SchemaPicker({
  connectionName,
  value,
  onChange,
  placeholder = "— select schema —",
  className,
  disabled,
}: SchemaPickerProps) {
  const { schemas, isLoading } = useConnectionSchemas(connectionName);

  if (schemas.length <= SCHEMA_PICKER_SELECT_THRESHOLD) {
    return (
      <DataSelect
        items={schemas}
        value={value}
        onChange={onChange}
        getValue={(s) => s}
        getLabel={(s) => s}
        placeholder={placeholder}
        loading={isLoading}
        className={className}
        disabled={disabled}
      />
    );
  }

  return (
    <Combobox items={schemas} value={value} onValueChange={onChange} disabled={disabled}>
      <ComboboxInput placeholder={placeholder} className={className} disabled={disabled} />
      <ComboboxContent>
        <ComboboxEmpty>No schemas found</ComboboxEmpty>
        <ComboboxList>
          {(name) => (
            <ComboboxItem key={name} value={name}>
              {name}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
