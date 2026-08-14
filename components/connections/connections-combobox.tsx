"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useDebounced } from "@/hooks/use-debounced";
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
import { AI_MAX_SCOPE_CONNECTIONS } from "@/config";
import { cn } from "@/lib/utils";
import { useConnectionSearch } from "./connection-picker";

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
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const atLimit = value.length >= max;
  const { data: found = [], loading } = useConnectionSearch(debouncedSearch, open && !atLimit);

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
