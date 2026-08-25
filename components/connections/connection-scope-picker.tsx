"use client";

import { useEffect, useRef, useState } from "react";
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
  useComboboxAnchor,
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
  // Seeds `value` with the first connection found, once, the first time any
  // load — for a caller where an empty scope isn't a real starting point
  // (e.g. generate-dashboard-modal.tsx) and making someone open the picker
  // just to pick the obvious first option is a wasted click.
  autoSelectFirst?: boolean;
}

export function ConnectionScopePicker({
  value,
  onChange,
  max = AI_MAX_SCOPE_CONNECTIONS,
  placeholder = "Add a connection…",
  className,
  autoSelectFirst = false,
}: ConnectionScopeChipsProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const anchor = useComboboxAnchor();
  const atLimit = value.length >= max;
  const needsDefault = autoSelectFirst && value.length === 0;
  const { data: found = [], loading } = useConnectionSearch(debouncedSearch, (open && !atLimit) || needsDefault);

  const defaulted = useRef(false);
  useEffect(() => {
    if (!needsDefault || defaulted.current || found.length === 0) return;
    defaulted.current = true;
    onChange([found[0].name]);
    // Only ever fires once, the first time a default is both wanted and
    // available — onChange/found identity churn on every keystroke elsewhere
    // in this component and must not re-trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsDefault, found]);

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
          if (next.length === 0) return;

          onChange(next.slice(0, max));
          setSearch("");
        }}
        inputValue={search}
        onInputValueChange={setSearch}
        open={open}
        onOpenChange={setOpen}
        filter={null}
      >
        <ComboboxChips className="min-h-0 gap-1.5 rounded-none border-0 bg-transparent p-0 focus-within:ring-0 dark:bg-transparent">
          {value.map((name) => (
            <ComboboxChip
              key={name}
              showRemove={value.length > 1}
              className="h-6 rounded-full border border-primary/40 bg-primary/10 px-2.5 text-primary [&_svg]:text-primary/70"
            >
              {name}
            </ComboboxChip>
          ))}
          <span
            ref={anchor}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-dashed px-2 has-[input:focus]:border-ring has-[input:focus]:ring-3 has-[input:focus]:ring-ring/50"
            style={{ borderColor: "var(--border)" }}
          >
            <Plus className="size-3 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
            <ComboboxChipsInput
              placeholder={value.length ? "Add" : placeholder}
              className="w-16 min-w-0 flex-none outline-none"
            />
          </span>
        </ComboboxChips>
        {/* Out of the layout flow, and delayed — see the boxed picker's own. */}
        {loading && (
          <Loader2 className="pointer-events-none absolute top-1.5 right-2 size-3.5 animate-spin text-muted-foreground" />
        )}
        <ComboboxContent anchor={anchor} align="end" className="w-60">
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
