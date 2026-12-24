"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import {
  Combobox,
  ComboboxInput,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { request } from "@/lib/request";
import { useDebounced } from "@/hooks/timer";
import { cn } from "@/lib/utils";

export interface TeamOption {
  id: string;
  name: string;
  label: string;
}

async function fetchTeamById(id: string, signal: AbortSignal | undefined): Promise<TeamOption | null> {
  const res = await fetch(`/api/teams/${encodeURIComponent(id)}`, { signal: signal ?? null });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to load team");
  return res.json();
}

export function useTeam(id: string | undefined) {
  const query = useQuery<TeamOption | null>({
    queryKey: ["teams", "byId", id ?? ""],
    queryFn: ({ signal }) => fetchTeamById(id!, signal),
    enabled: !!id,
  });
  return { team: query.data ?? null, isLoading: query.isLoading };
}

interface TeamPickerProps {
  value: TeamOption | null;
  onChange(team: TeamOption | null): void;
  placeholder?: string;
  className?: string;
  searchUrl?: string;
}

export function TeamPicker({ value, onChange, placeholder = "Any team…", className, searchUrl = "/api/teams/search" }: TeamPickerProps) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);

  const { data: teams = [], isFetching } = useQuery<TeamOption[]>({
    queryKey: ["teams", "search", searchUrl, debounced],
    queryFn: ({ signal }) => request<TeamOption[]>(searchUrl, { params: { q: debounced }, signal }),
    enabled: open,
  });
  const loading = useDebounced(isFetching, 250);

  return (
    <Combobox<TeamOption>
      items={teams}
      value={value}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={onChange}
      inputValue={open ? search : (value?.label ?? "")}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearch("");
      }}
      filter={null}
      autoHighlight
      itemToStringLabel={(t) => t.label}
    >
      <ComboboxInput placeholder={placeholder} className={className} showClear>
        {loading && (
          <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>No matching teams</ComboboxEmpty>
        <ComboboxList>
          {(t: TeamOption) => (
            <ComboboxItem key={t.id} value={t}>
              <span className="min-w-0 flex-1 truncate">{t.label}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export interface TeamsComboboxProps {
  teams: TeamOption[];
  value: TeamOption[];
  onChange(next: TeamOption[]): void;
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
        itemToStringLabel={(t) => t.label}
      >
        <ComboboxChips>
          {value.map((t) => (
            <ComboboxChip key={t.id}>{t.label}</ComboboxChip>
          ))}
          <ComboboxChipsInput placeholder={value.length ? "" : placeholder} />
        </ComboboxChips>
        <ComboboxContent className="w-full min-w-55">
          <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">No matching teams</ComboboxEmpty>
          <ComboboxList>
            {(t: TeamOption) => (
              <ComboboxItem key={t.id} value={t}>
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
