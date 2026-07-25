"use client";

// Shared "search a reference table, pick a row" combobox — every place that
// lets a user resolve an id -> label against a real or virtual FK target
// (filter values, row-editor FK cells) renders through this instead of
// re-implementing the refs-search fetch + dropdown.
import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useDebounced } from "@/hooks/use-debounced";
import { dataApiUrl } from "./data-api";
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
import { InputGroupAddon } from "@/components/ui/input-group";

export interface RefTarget {
  connection: string;
  schema: string | undefined;
  table: string;
  column: string;
}

interface RefOption {
  id: string;
  label: string;
}

async function fetchRefOptions(target: RefTarget, q: string): Promise<RefOption[]> {
  const res = await fetch(
    dataApiUrl({
      connection: target.connection,
      table: target.table,
      path: "refs",
      schema: target.schema,
      params: { column: target.column, q },
    }),
  );
  if (!res.ok) throw new Error("refs failed");
  return res.json();
}

function refOptionsQuery(target: RefTarget, q: string, enabled: boolean) {
  return {
    queryKey: ["refs", target.connection, target.schema, target.table, target.column, q],
    queryFn: () => fetchRefOptions(target, q),
    enabled,
  };
}

function useRefOptions(target: RefTarget, q: string, enabled: boolean) {
  return useQuery<RefOption[]>(refOptionsQuery(target, q, enabled));
}

export interface RefComboboxProps {
  target: RefTarget;
  // the currently selected id ("" / null / undefined = nothing selected)
  value?: string | null;
  onSelect: (id: string, label: string | null) => void;
  // shows a clear button so a nullable FK column can be reset to null
  nullable?: boolean;
  placeholder?: string;
  className?: string;
}

export function RefCombobox({ target, value, onSelect, nullable = false, placeholder, className }: RefComboboxProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const { data: options, isFetching } = useRefOptions(target, debouncedSearch, open);
  // resolves the label of a pre-existing value the user never searched for
  // (e.g. a row loaded with a value that isn't in the current result page) —
  // react-query keeps this cached by id, so it stays resolved even once a
  // later search moves `options` on to a different set of rows.
  const { data: initial } = useRefOptions(target, value ?? "", !!value && !open);

  const known = [...(options ?? []), ...(initial ?? [])];
  const selected: RefOption | null = value ? (known.find((o) => o.id === value) ?? { id: value, label: value }) : null;

  // The typed search itself is always a pickable item — selecting it commits
  // it as the raw value, so filtering still works when no related row
  // matches at all.
  const trimmedSearch = search.trim();
  const items: RefOption[] = [
    ...(trimmedSearch && !(options ?? []).some((o) => o.id === trimmedSearch)
      ? [{ id: trimmedSearch, label: trimmedSearch }]
      : []),
    ...(options ?? []),
  ];

  return (
    <Combobox<RefOption>
      items={items}
      value={selected}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(o) => onSelect(o?.id ?? "", o?.label ?? null)}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={setOpen}
      filter={null}
      autoHighlight
      itemToStringLabel={(o) => o.label}
    >
      <ComboboxInput placeholder={placeholder ?? `Search ${target.table}…`} className={className} showClear={nullable}>
        {isFetching && (
          <InputGroupAddon align="inline-start">
            <Loader2 className="size-3.5 animate-spin" />
          </InputGroupAddon>
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>No matches</ComboboxEmpty>
        <ComboboxList>
          {(o: RefOption) => (
            <ComboboxItem key={o.id} value={o}>
              {o.label}
              {o.label !== o.id && <span className="text-muted-foreground"> ({o.id})</span>}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

// Multi-select variant for the filter panel's reference "in" list — same
// search-and-pick backend as RefCombobox, rendered as removable chips
// instead of swapping a single value in and out.
export interface RefMultiComboboxProps {
  target: RefTarget;
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  className?: string;
}

export function RefMultiCombobox({ target, value, onChange, placeholder, className }: RefMultiComboboxProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const { data: options, isFetching } = useRefOptions(target, debouncedSearch, open);

  // Resolves labels for already-selected ids that never came up in a search
  // result on this page load (e.g. a saved filter reopened later) — same
  // by-id-as-search-term trick RefCombobox's own `initial` query uses, run
  // per id since a chip list can hold more than one unresolved id at once.
  const unresolvedIds = value.filter((id) => !(options ?? []).some((o) => o.id === id));
  const initialResults = useQueries({
    queries: unresolvedIds.map((id) => refOptionsQuery(target, id, !open)),
  });
  const resolve = (id: string): RefOption => {
    const hit =
      (options ?? []).find((o) => o.id === id) ?? initialResults.flatMap((r) => r.data ?? []).find((o) => o.id === id);
    return hit ?? { id, label: id };
  };

  const selected = value.map(resolve);
  const items = (options ?? []).filter((o) => !value.includes(o.id));

  return (
    <Combobox<RefOption, true>
      multiple
      autoHighlight
      items={items}
      value={selected}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(next) => {
        onChange(next.map((o) => o.id));
        setSearch("");
      }}
      inputValue={search}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={setOpen}
      filter={null}
      itemToStringLabel={(o) => o.label}
    >
      <ComboboxChips className={className}>
        {selected.map((o) => (
          <ComboboxChip key={o.id}>{o.label}</ComboboxChip>
        ))}
        <ComboboxChipsInput placeholder={value.length ? "" : (placeholder ?? `Search ${target.table}…`)} />
        {isFetching && <Loader2 className="mr-1 size-3.5 shrink-0 animate-spin text-muted-foreground" />}
      </ComboboxChips>
      <ComboboxContent className="w-full min-w-55">
        <ComboboxEmpty className="py-2 text-center text-xs text-muted-foreground">No matches</ComboboxEmpty>
        <ComboboxList>
          {(o: RefOption) => (
            <ComboboxItem key={o.id} value={o}>
              {o.label}
              {o.label !== o.id && <span className="text-muted-foreground"> ({o.id})</span>}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
