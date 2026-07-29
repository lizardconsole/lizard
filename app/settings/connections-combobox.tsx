"use client";

// Searchable connection picker. Queries /api/connections?q= as you type rather
// than loading the registry into a dropdown — a fleet runs to hundreds of
// connections, which is both a lot to ship to the browser and far too many to
// scroll. Mirrors UserCombobox; same async-search shape as
// components/browse/ref-combobox.tsx.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useDebounced } from "@/hooks/use-debounced";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { InputGroupAddon } from "@/components/ui/input-group";

export interface ConnectionOption {
  id: string;
  name: string;
  engine: string;
  database: string;
}

export function ConnectionsCombobox({
  value,
  onChange,
  placeholder = "Any connection…",
  className,
}: {
  // The selected connection, held by the caller — so its label survives when
  // the current search no longer includes it.
  value: ConnectionOption | null;
  onChange: (connection: ConnectionOption | null) => void;
  placeholder?: string;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);

  const { data: connections = [], isFetching } = useQuery<ConnectionOption[]>({
    queryKey: ["connections", "search", debounced],
    queryFn: async () => (await fetch(`/api/connections?q=${encodeURIComponent(debounced)}&limit=20`)).json(),
    // Only while the list is open: a closed picker shouldn't hold a query.
    enabled: open,
  });

  return (
    <Combobox<ConnectionOption>
      items={connections}
      value={value}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={onChange}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={setOpen}
      // The server already matched; filtering again here would hide results it
      // deliberately returned.
      filter={null}
      autoHighlight
      itemToStringLabel={(c) => c.name}
    >
      <ComboboxInput placeholder={placeholder} className={className} showClear>
        {isFetching && (
          <InputGroupAddon align="inline-start">
            <Loader2 className="size-3.5 animate-spin" />
          </InputGroupAddon>
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>No matching connections</ComboboxEmpty>
        <ComboboxList>
          {(c: ConnectionOption) => (
            <ComboboxItem key={c.id} value={c}>
              {c.name}
              <span className="text-muted-foreground">
                {" "}
                ({c.engine}/{c.database})
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
