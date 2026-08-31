"use client";

import { request } from "@/lib/request";
// Searchable user picker. Queries /api/users/search?q= as you type rather than
// loading the whole table into a dropdown — a deployment with thousands of
// users would otherwise ship all of them to the browser to fill one select.
// Same async-search shape as components/browse/ref-combobox.tsx.
import { useMemo, useState } from "react";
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
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
} from "@/components/ui/combobox";

export interface UserOption {
  id: string;
  email: string;
  name: string | null;
}

// Stacked, not inline: the popup is only as wide as its anchor, so the parens
// form cropped mid-word.
function UserLabel({ user }: { user: UserOption }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col items-start">
      <span className="w-full truncate">{user.email}</span>
      {user.name && <span className="w-full truncate text-[11px] text-muted-foreground">{user.name}</span>}
    </span>
  );
}

export interface UserComboboxProps {
  // The selected user, held by the caller — so the label survives without a
  // second lookup when the current search no longer includes them.
  value: UserOption | null;
  onChange: (user: UserOption | null) => void;
  placeholder?: string;
  className?: string;
  // User ids to hide — for pickers feeding a roster the caller is building
  // up, where an already-added user is a pickable no-op if it stays listed.
  excludeIds?: ReadonlySet<string>;
}

export function UserCombobox({ value, onChange, placeholder = "Any user…", className, excludeIds }: UserComboboxProps) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);

  const { data: users = [], isFetching } = useQuery<UserOption[]>({
    queryKey: ["users", "search", debounced],
    queryFn: ({ signal }) =>
      request<UserOption[]>("/api/users/search", { params: { q: debounced, limit: 20 }, signal }),
    // Only while the list is open: a closed picker shouldn't hold a query, and
    // the caller already has the label for whatever is selected.
    enabled: open,
  });
  const loading = useDebounced(isFetching, 250);

  // Filtered after the fetch, never in the query: exclusions only shrink the
  // page the server already bounded. The selection itself is never hidden.
  const items = useMemo(() => {
    if (!excludeIds?.size) return users;
    return users.filter((u) => u.id === value?.id || !excludeIds.has(u.id));
  }, [users, excludeIds, value?.id]);

  return (
    <Combobox<UserOption>
      items={items}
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
              <UserLabel user={u} />
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export function UsersCombobox({
  value,
  onChange,
  placeholder = "Search users…",
  className,
}: {
  value: UserOption[];
  onChange: (users: UserOption[]) => void;
  placeholder?: string;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);

  const { data: found = [], isFetching } = useQuery<UserOption[]>({
    queryKey: ["users", "search", debounced],
    queryFn: ({ signal }) =>
      request<UserOption[]>("/api/users/search", { params: { q: debounced, limit: 20 }, signal }),
    enabled: open,
  });
  const loading = useDebounced(isFetching, 250);

  // Already-selected users stay in `items` so they still render as chips
  // even once the current search no longer returns them.
  const items = [...value, ...found.filter((u) => !value.some((v) => v.id === u.id))];

  return (
    <div className={className}>
      <Combobox<UserOption, true>
        multiple
        autoHighlight
        items={items}
        value={value}
        isItemEqualToValue={(a, b) => a.id === b.id}
        onValueChange={(next) => {
          onChange(next);
          setSearch("");
        }}
        inputValue={search}
        onInputValueChange={setSearch}
        open={open}
        onOpenChange={setOpen}
        filter={null}
      >
        <ComboboxChips>
          {value.map((u) => (
            <ComboboxChip key={u.id}>{u.email}</ComboboxChip>
          ))}
          <ComboboxChipsInput placeholder={value.length ? "" : placeholder} />
        </ComboboxChips>
        {loading && (
          <Loader2 className="pointer-events-none absolute top-2.5 right-2 size-3.5 animate-spin text-muted-foreground" />
        )}
        <ComboboxContent className="w-full min-w-55">
          <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">No matching users</ComboboxEmpty>
          <ComboboxList>
            {(u: UserOption) => (
              <ComboboxItem key={u.id} value={u}>
                <UserLabel user={u} />
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
