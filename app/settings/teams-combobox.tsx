"use client";

// Multi-select team picker — chips + type-to-filter, same shape as
// ConnectionScopeCombobox (components/connections/connections-combobox.tsx)
// but filtered client-side over an already-fetched team list rather than a
// server search: team counts run to dozens, not the thousands connections
// can reach, so there's no separate search endpoint to call.
import { useState } from "react";
import {
  Combobox,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { cn } from "@/lib/utils";

export interface TeamOption {
  id: string;
  name: string;
}

export interface TeamsComboboxProps {
  teams: TeamOption[];
  value: TeamOption[];
  onChange: (next: TeamOption[]) => void;
  placeholder?: string;
  className?: string;
}

export function TeamsCombobox({ teams, value, onChange, placeholder = "Search teams…", className }: TeamsComboboxProps) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  return (
    <div className={cn("relative", className)}>
      <Combobox<TeamOption, true>
        multiple
        autoHighlight
        items={teams}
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
        itemToStringLabel={(t) => t.name}
      >
        <ComboboxChips>
          {value.map((t) => (
            <ComboboxChip key={t.id}>{t.name}</ComboboxChip>
          ))}
          <ComboboxChipsInput placeholder={value.length ? "" : placeholder} />
        </ComboboxChips>
        <ComboboxContent className="w-full min-w-55">
          <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">No matching teams</ComboboxEmpty>
          <ComboboxList>
            {(t: TeamOption) => (
              <ComboboxItem key={t.id} value={t}>
                <span className="min-w-0 flex-1 truncate">{t.name}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
