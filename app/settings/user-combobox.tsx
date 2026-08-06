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
  const loading = useDebounced(isFetching, 250);

  return (
    <Combobox<UserOption>
      items={users}
      value={value}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={onChange}
      // Controlled, so the selection's label isn't echoed back as if it were
      // typed — uncontrolled, backspacing to search afresh kept restoring the
      // current selection and the field couldn't be edited.
      inputValue={open ? search : (value?.email ?? "")}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearch("");
      }}
      // The server already matched on name and email; filtering again here
      // would hide results it deliberately returned.
      filter={null}
      autoHighlight
      itemToStringLabel={(u) => u.email}
    >
      <ComboboxInput placeholder={placeholder} className={className} showClear>
        {/* Right side and out of the layout flow: an addon on the left shifts
            the text as you type, and since the popup is sized from the input
            (--anchor-width), mounting it also makes the dropdown jump.
            Delayed, so a fast lookup never flashes it for a single frame. */}
        {loading && (
          <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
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
