"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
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

export interface ConnectionScopeChipsProps {
  value: string[];
  onChange: (next: string[]) => void;
  max?: number;
  placeholder?: string;
  className?: string;
}

/**
 * Same multi-select connection scope as ConnectionScopePicker (same search,
 * same cap, same underlying Combobox), styled as standalone chips instead of
 * chips-in-a-bordered-box — for contexts like the Ask AI toolbar, where the
 * picker already sits inside its own card and a second nested border read as
 * one box too many.
 */
export function ConnectionScopeChips({
  value,
  onChange,
  max = AI_MAX_SCOPE_CONNECTIONS,
  placeholder = "Add a connection…",
  className,
}: ConnectionScopeChipsProps) {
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
        <ComboboxChips className="min-h-0 gap-1.5 rounded-none border-0 bg-transparent p-0 focus-within:ring-0">
          {value.map((name) => (
            <ComboboxChip
              key={name}
              className="h-6 rounded-full border border-primary/40 bg-primary/10 px-2.5 text-primary [&_svg]:text-primary/70"
            >
              {name}
            </ComboboxChip>
          ))}
          <span
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-dashed px-2 has-[input:focus]:border-ring has-[input:focus]:ring-3 has-[input:focus]:ring-ring/50"
            style={{ borderColor: "var(--border)" }}
          >
            <Plus className="size-3 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
            <ComboboxChipsInput
              placeholder={value.length ? "Add" : placeholder}
              className="w-20 min-w-0 flex-none outline-none"
            />
          </span>
        </ComboboxChips>
        {/* Out of the layout flow, and delayed — see the boxed picker's own. */}
        {loading && (
          <Loader2 className="pointer-events-none absolute top-1.5 right-2 size-3.5 animate-spin text-muted-foreground" />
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
