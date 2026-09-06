"use client";

import { request } from "@/lib/request";
import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Loader2, Maximize2 } from "lucide-react";
import { useDebounced } from "@/hooks/use-debounced";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { InputGroupButton } from "@/components/ui/input-group";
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

/**
 * A row with no usable label falls back to its id.
 *
 * The refs endpoint returns whatever the target table's display column holds,
 * and that's empty in two ordinary cases: the table has no display column
 * configured, or this particular row's value is blank. Either way an empty
 * label renders as an empty option — a row you can't identify, tell apart from
 * its neighbours, or confirm you picked. The id is always there and always
 * unique, so it's what's left to show.
 */
export function withFallbackLabel(o: RefOption): RefOption {
  return o.label?.trim() ? o : { ...o, label: o.id };
}

/**
 * Whether to offer the typed text as a literal id.
 *
 * The escape hatch lets someone name a key that isn't in the current result
 * page. It must NOT fire when the text matches a real option's *label*: the
 * input renders the selected row's label, the combobox echoes that back as if
 * it were typed, and an option synthesized from it would carry the **label as
 * its id** — so re-picking the same row wrote the display text into the
 * foreign-key column. That showed up in filters as the value turning into the
 * label, and in the row editor as a corrupt FK.
 */
export function shouldOfferFreeform(search: string, options: RefOption[]): boolean {
  const trimmed = search.trim();
  return trimmed !== "" && !options.some((o) => o.id === trimmed || o.label === trimmed);
}

// `signal` is required, not optional — an optional one is how cancellation
// gets quietly dropped at a call site.
async function fetchRefOptions(target: RefTarget, q: string, signal: AbortSignal): Promise<RefOption[]> {
  const rows = await request<RefOption[]>(
    dataApiUrl({
      connection: target.connection,
      table: target.table,
      path: "refs",
      schema: target.schema,
      params: { column: target.column, q },
    }),
    { signal },
  );
  // Normalised here rather than at each render site, so the single picker,
  // the multi picker, their chips and their list rows can't disagree.
  return rows.map(withFallbackLabel);
}

function refOptionsQuery(target: RefTarget, q: string, enabled: boolean) {
  return {
    queryKey: ["refs", target.connection, target.schema, target.table, target.column, q],
    // Typeahead — cancel superseded requests so a slow response for an older
    // term can't overwrite a newer one.
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchRefOptions(target, q, signal),
    enabled,
  };
}

function useRefOptions(target: RefTarget, q: string, enabled: boolean) {
  return useQuery<RefOption[]>(refOptionsQuery(target, q, enabled));
}

export interface RefComboboxProps {
  target: RefTarget;
  value?: string | null;
  onSelect: (id: string, label: string | null) => void;
  clearable?: boolean;
  placeholder?: string;
  className?: string;
  onBrowse?: () => void;
}

export function RefCombobox({
  target,
  value,
  onSelect,
  clearable = false,
  placeholder,
  className,
  onBrowse,
}: RefComboboxProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const { data: options = [], isFetching } = useRefOptions(target, debouncedSearch, open);
  const { data: initial = [] } = useRefOptions(target, value ?? "", !!value && !open);
  // Delayed, so a fast lookup never flashes a spinner for one frame.
  const loading = useDebounced(isFetching, 250);

  const known = [...options, ...initial];
  const selected: RefOption | null = value ? (known.find((o) => o.id === value) ?? { id: value, label: value }) : null;

  const trimmedSearch = search.trim();
  const items: RefOption[] = [
    ...(shouldOfferFreeform(search, options) ? [{ id: trimmedSearch, label: trimmedSearch }] : []),
    ...options,
  ];

  return (
    <Combobox<RefOption>
      items={items}
      value={selected}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(o) => onSelect(o?.id ?? "", o?.label ?? null)}
      inputValue={open ? search : (selected?.label ?? "")}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearch("");
      }}
      filter={null}
      autoHighlight
      itemToStringLabel={(o) => o.label}
    >
      <ComboboxInput placeholder={placeholder ?? `Search ${target.table}…`} className={className} showClear={clearable}>
        {onBrowse && (
          <InputGroupButton
            size="icon-xs"
            variant="ghost"
            title={`Browse ${target.table} in a full table`}
            className="text-muted-foreground hover:text-foreground"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onBrowse();
            }}
          >
            <Maximize2 className="size-3" />
          </InputGroupButton>
        )}
        {loading && <Loader2 className="pointer-events-none size-3.5 animate-spin text-muted-foreground" />}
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

export interface RefMultiComboboxProps {
  target: RefTarget;
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  className?: string;
  onBrowse?: () => void;
}

export function RefMultiCombobox({ target, value, onChange, placeholder, className, onBrowse }: RefMultiComboboxProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const { data: options = [], isFetching } = useRefOptions(target, debouncedSearch, open);
  const loading = useDebounced(isFetching, 250);
  const unresolvedIds = value.filter((id) => !options.some((o) => o.id === id));
  const initialResults = useQueries({
    queries: unresolvedIds.map((id) => refOptionsQuery(target, id, !open)),
  });
  const resolve = (id: string): RefOption => {
    const hit =
      options.find((o) => o.id === id) ?? initialResults.flatMap((r) => r.data ?? []).find((o) => o.id === id);
    return hit ?? { id, label: id };
  };

  const selected = value.map(resolve);
  const items = options.filter((o) => !value.includes(o.id));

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
      <ComboboxChips className={cn("relative", className)}>
        {selected.map((o) => (
          <ComboboxChip key={o.id}>{o.label}</ComboboxChip>
        ))}
        <ComboboxChipsInput placeholder={value.length ? "" : (placeholder ?? `Search ${target.table}…`)} />
        {onBrowse && (
          <Button
            size="icon-xs"
            variant="ghost"
            title={`Browse ${target.table} in a full table`}
            className="text-muted-foreground hover:text-foreground shrink-0"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onBrowse();
            }}
          >
            <Maximize2 className="size-3" />
          </Button>
        )}
        {/* Out of the layout flow and delayed — see the single picker above. */}
        {loading && <Loader2 className="pointer-events-none size-3.5 animate-spin text-muted-foreground" />}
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
