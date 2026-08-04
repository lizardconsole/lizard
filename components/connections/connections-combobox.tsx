"use client";

// Searchable connection picker. Queries /api/connections?q= as you type rather
// than loading the registry into a dropdown — a fleet runs to hundreds of
// connections, which is both a lot to ship to the browser and far too many to
// scroll. Mirrors UserCombobox; same async-search shape as
// components/browse/ref-combobox.tsx.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useDebounced } from "@/hooks/use-debounced";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { AI_MAX_SCOPE_CONNECTIONS } from "@/config";
import { cn } from "@/lib/utils";
import type { DbEngine } from "@/lib/types";

export interface ConnectionOption {
  id: string;
  name: string;
  engine: DbEngine;
  database: string;
}

// How long a search must be in flight before the spinner appears. Most of
// these resolve in a few milliseconds against the local metadata DB, and a
// spinner shown for one frame reads as a glitch rather than as feedback —
// so it only appears for requests slow enough to be worth reporting.
// Trailing-debounced, so it also lingers briefly instead of flickering off.
const SPINNER_DELAY_MS = 250;

// Shared by both pickers below: one bounded server query per search term.
// `enabled` keeps a closed picker from holding a query open.
//
// `loading` is the delayed flag to render a spinner from — not the raw
// isFetching, which flips on and off faster than the eye can resolve.
function useConnectionSearch(term: string, enabled: boolean, limit = 20) {
  const debouncedTerm = useDebounced(term, 250);
  const query = useQuery<ConnectionOption[]>({
    queryKey: ["connections", "search", debouncedTerm, limit],
    queryFn: async () =>
      (await fetch(`/api/connections?q=${encodeURIComponent(debouncedTerm)}&limit=${limit}`)).json(),
    enabled,
  });
  const loading = useDebounced(query.isFetching, SPINNER_DELAY_MS);
  return { ...query, loading };
}

export interface ConnectionsComboboxProps {
  // The selected connection, held by the caller — so its label survives when
  // the current search no longer includes it.
  value: ConnectionOption | null;
  onChange: (connection: ConnectionOption | null) => void;
  placeholder?: string;
  className?: string;
  // Whether the X that clears the selection is offered. False where a
  // connection is *required* (the sidebar, the Explore search scope): there,
  // clearing produces a state the caller has to immediately undo, which reads
  // as the picker fighting the user. True for filters, where "any connection"
  // is a real choice.
  clearable?: boolean;
  // Whether each row is annotated with its engine and database, as
  // "name (mysql/orders)". Worth it when connection names collide or the
  // engine is the thing being chosen between; noise when the name alone
  // identifies it, or when the surrounding label already says "Database".
  showDetail?: boolean;
}

export function ConnectionsCombobox({
  value,
  onChange,
  placeholder = "Any connection…",
  className,
  clearable = true,
  showDetail = true,
}: ConnectionsComboboxProps) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const { data: connections = [], loading } = useConnectionSearch(search, open);

  // The selected connection stays in `items` even when the current search
  // doesn't return it — Base UI's documented async pattern. Without it the
  // combobox has no item matching `value` mid-search and drops the label.
  const items = useMemo(
    () => (!value || connections.some((c) => c.id === value.id) ? connections : [...connections, value]),
    [connections, value],
  );

  return (
    <Combobox<ConnectionOption>
      items={items}
      value={value}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={onChange}
      // The input text is CONTROLLED, and that's load bearing. Left
      // uncontrolled, the combobox re-derives it from the selected item
      // whenever it re-renders — and every keystroke re-renders it, because
      // each one lands new search results. The effect was that backspacing to
      // type a different connection kept restoring the current one, so the
      // field could not be edited at all.
      //
      // Closed, it shows the selection. Open, it shows exactly what the user
      // has typed, including nothing.
      inputValue={open ? search : (value?.name ?? "")}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Each opening starts a fresh search rather than pre-filling with the
        // current selection, which would otherwise have to be cleared by hand
        // before anything else could be found.
        if (next) setSearch("");
      }}
      // The server already matched; filtering again here would hide results it
      // deliberately returned.
      filter={null}
      autoHighlight
      itemToStringLabel={(c) => c.name}
    >
      <ComboboxInput placeholder={placeholder} className={className} showClear={clearable}>
        {/* Absolutely positioned, so it takes no space in either the input or
            the popup. Both alternatives shift layout: an inline addon changes
            the input's width, and the popup is sized from it (--anchor-width);
            a Status line inside the popup pushes the list down. Either way the
            dropdown moves under the cursor mid-search. InputGroup is already
            `relative`, and `loading` is delayed (SPINNER_DELAY_MS) so a fast
            search never flashes it at all. */}
        {loading && (
          <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>No matching connections</ComboboxEmpty>
        <ComboboxList>
          {(c: ConnectionOption) => (
            <ComboboxItem key={c.id} value={c}>
              <span className="min-w-0 flex-1 truncate">
                {c.name}
                {showDetail && (
                  <span className="text-muted-foreground">
                    {" "}
                    ({c.engine}/{c.database})
                  </span>
                )}
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export interface ConnectionScopeComboboxProps {
  // Connection *names*, not ids — that's what the query APIs take, since a
  // plan names the connections it touches.
  value: string[];
  onChange: (next: string[]) => void;
  max?: number;
  placeholder?: string;
  className?: string;
}

/**
 * Multi-select variant, for choosing the query scope of a federated question
 * (the AI console and prompt-to-chart).
 *
 * Same async search as the single picker — a chip per connection was fine for
 * a handful and unusable for a fleet, and there is no "all connections"
 * option to fall back on: every scoped feature now requires an explicit,
 * non-empty scope (see lib/introspect/catalog.ts's getCatalog).
 */
export function ConnectionScopeCombobox({
  value,
  onChange,
  max = AI_MAX_SCOPE_CONNECTIONS,
  placeholder = "Search connections…",
  className,
}: ConnectionScopeComboboxProps) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const atLimit = value.length >= max;
  const { data: found = [], loading } = useConnectionSearch(search, open && !atLimit);

  // Already-selected names stay in `items` so the combobox can render them as
  // chips even once the current search no longer returns them.
  const names = found.map((c) => c.name);
  const items = [...value, ...names.filter((n) => !value.includes(n))];

  return (
    <div className={cn("relative", className)}>
      <Combobox<string, true>
        multiple
        autoHighlight
        items={items}
        value={value}
        onValueChange={(next) => {
          // Capped here as well as in the route: silently dropping the
          // overflow would look like the click didn't register.
          onChange(next.slice(0, max));
          setSearch("");
        }}
        inputValue={search}
        onInputValueChange={setSearch}
        open={open}
        onOpenChange={setOpen}
        // The server already matched; filtering again would hide results it
        // deliberately returned.
        filter={null}
      >
        <ComboboxChips>
          {value.map((name) => (
            <ComboboxChip key={name}>{name}</ComboboxChip>
          ))}
          <ComboboxChipsInput placeholder={value.length ? "" : placeholder} />
        </ComboboxChips>
        {/* Out of the layout flow, and delayed — see the single picker above. */}
        {loading && (
          <Loader2 className="pointer-events-none absolute top-2.5 right-2 size-3.5 animate-spin text-muted-foreground" />
        )}
        <ComboboxContent className="w-full min-w-55">
          <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">
            {atLimit ? `Limit of ${max} connections reached` : "No matching connections"}
          </ComboboxEmpty>
          <ComboboxList>
            {(name: string) => (
              <ComboboxItem key={name} value={name}>
                <span className="min-w-0 flex-1 truncate">{name}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {atLimit && (
        <p className="mt-1 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
          At the {max}-connection limit. Remove one to add another.
        </p>
      )}
    </div>
  );
}
