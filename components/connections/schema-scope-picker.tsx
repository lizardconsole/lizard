"use client";

import { useState } from "react";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { cn } from "@/lib/utils";

export interface SchemaScopePickerProps {
  connectionName: string;
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  className?: string;
}

// Combobox, not a chip-toggle list — a multi-tenant "org_*"-per-tenant
// connection can have thousands of schemas, and only the popup renders the
// full list (open on demand); a chip row would render all of them inline,
// all the time.
export function SchemaScopePicker({
  connectionName,
  value,
  onChange,
  placeholder = "All schemas",
  className,
}: SchemaScopePickerProps) {
  const { schemas, isLoading } = useConnectionSchemas(connectionName);
  const [search, setSearch] = useState("");

  if (!isLoading && schemas.length <= 1) return null;
  if (isLoading) return null;

  return (
    <div className={cn("relative", className)}>
      <Combobox<string, true>
        multiple
        autoHighlight
        items={schemas}
        value={value}
        onValueChange={(next) => {
          onChange(next);
          setSearch("");
        }}
        inputValue={search}
        onInputValueChange={setSearch}
      >
        <ComboboxChips>
          {value.map((name) => (
            <ComboboxChip key={name}>{name}</ComboboxChip>
          ))}
          <ComboboxChipsInput placeholder={value.length ? "" : placeholder} />
        </ComboboxChips>
        <ComboboxContent className="w-full min-w-55">
          <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">No matching schemas</ComboboxEmpty>
          <ComboboxList>
            {(name: string) => (
              <ComboboxItem key={name} value={name}>
                <span className="min-w-0 flex-1 truncate">{name}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
