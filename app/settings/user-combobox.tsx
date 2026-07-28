"use client";

// Searchable user picker. Queries /api/users?q= as you type rather than
// loading the whole table into a dropdown — a deployment with thousands of
// users would otherwise ship all of them to the browser to fill one select.
// Same async-search shape as components/browse/ref-combobox.tsx.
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

export interface UserOption {
  id: string;
  email: string;
  name: string | null;
}

export function UserCombobox({
  value,
  onChange,
  placeholder = "Any user…",
  className,
}: {
  // The selected user, held by the caller — so the label survives without a
  // second lookup when the current search no longer includes them.
  value: UserOption | null;
  onChange: (user: UserOption | null) => void;
  placeholder?: string;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);

  const { data: users = [], isFetching } = useQuery<UserOption[]>({
    queryKey: ["users", "search", debounced],
    queryFn: async () => (await fetch(`/api/users?q=${encodeURIComponent(debounced)}&limit=20`)).json(),
    // Only while the list is open: a closed picker shouldn't hold a query, and
    // the caller already has the label for whatever is selected.
    enabled: open,
  });

  return (
    <Combobox<UserOption>
      items={users}
      value={value}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={onChange}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={setOpen}
      // The server already matched on name and email; filtering again here
      // would hide results it deliberately returned.
      filter={null}
      autoHighlight
      itemToStringLabel={(u) => u.email}
    >
      <ComboboxInput placeholder={placeholder} className={className} showClear>
        {isFetching && (
          <InputGroupAddon align="inline-start">
            <Loader2 className="size-3.5 animate-spin" />
          </InputGroupAddon>
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>No matching users</ComboboxEmpty>
        <ComboboxList>
          {(u: UserOption) => (
            <ComboboxItem key={u.id} value={u}>
              {u.email}
              {u.name && <span className="text-muted-foreground"> ({u.name})</span>}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
