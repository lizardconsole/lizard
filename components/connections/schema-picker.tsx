"use client";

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
import { config } from "@/config/client";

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
  ...rest
}: SchemaPickerProps) {
  const { schemas, isLoading } = useConnectionSchemas(connectionName);

  if (schemas.length <= config.SCHEMA_PICKER_SELECT_THRESHOLD) {
    return (
      <DataSelect
        {...rest}
        items={schemas}
        value={value}
        onChange={onChange}
        getValue={(s) => s}
        getLabel={(s) => s}
        placeholder={placeholder}
        loading={isLoading}
      />
    );
  }

  return (
    <Combobox items={schemas} value={value} onValueChange={onChange} disabled={rest.disabled}>
      <ComboboxInput placeholder={placeholder} {...rest} />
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
