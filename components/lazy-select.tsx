"use client";

import type { AbortOptions } from "@/lib/types";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, XIcon } from "lucide-react";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from "@/components/ui/combobox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface LazySelectOption {
  value: string;
  label: string;
  description?: string;
}

interface LazySelectBaseProps {
  id?: string | undefined;
  queryKey: readonly unknown[];
  load(options: AbortOptions): Promise<LazySelectOption[]>;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  staleTime?: number;
}

export interface LazySelectProps extends LazySelectBaseProps {
  value: string;
  onChange(value: string): void;
}

export interface LazyMultiSelectProps extends LazySelectBaseProps {
  values: string[];
  onChange(values: string[]): void;
}

interface LazyOptionsQuery {
  queryKey: readonly unknown[];
  load(options: AbortOptions): Promise<LazySelectOption[]>;
  eager: boolean;
  disabled: boolean;
  staleTime: number;
}

const MAX_VISIBLE_CHIPS = 4;

function useLazyOptions({ queryKey, load, eager, disabled, staleTime }: LazyOptionsQuery) {
  const [requested, setRequested] = useState(false);
  const { data, isFetching, error } = useQuery<LazySelectOption[]>({
    queryKey,
    queryFn: ({ signal }) => load({ signal }),
    enabled: !disabled && (requested || eager),
    staleTime,
  });
  return { options: data ?? [], loading: isFetching && !data, error, request: () => setRequested(true) };
}

export function knownOption(options: LazySelectOption[], value: string): LazySelectOption {
  return options.find((o) => o.value === value) ?? { value, label: value };
}

export function emptyText(loading: boolean, error: Error | null): string {
  if (loading) return "Loading…";
  return error ? error.message : "No results";
}

function sameSelection(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v));
}

function pinnedFirst(options: LazySelectOption[], pinned: string[]): LazySelectOption[] {
  if (pinned.length === 0) return options;
  const missing = pinned.filter((value) => !options.some((o) => o.value === value)).map((value) => ({ value, label: value }));
  const selected = options.filter((o) => pinned.includes(o.value));
  const rest = options.filter((o) => !pinned.includes(o.value));
  return [...selected, ...missing, ...rest];
}

interface OptionItemProps {
  option: LazySelectOption;
}

function OptionItem({ option }: OptionItemProps) {
  return (
    <ComboboxItem value={option}>
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <span className="w-full truncate">{option.label}</span>
        {option.description && <span className="w-full truncate text-[11px] text-muted-foreground">{option.description}</span>}
      </span>
    </ComboboxItem>
  );
}

function LoadingSpinner() {
  return <Loader2 className="pointer-events-none size-3.5 shrink-0 animate-spin text-muted-foreground" />;
}

export function LazySelect({
  id,
  queryKey,
  load,
  value,
  onChange,
  disabled = false,
  placeholder = "— select —",
  className,
  staleTime = 0,
}: LazySelectProps) {
  const { options, loading, error, request } = useLazyOptions({ queryKey, load, eager: !!value, disabled, staleTime });
  const selected = value ? knownOption(options, value) : null;

  return (
    <Combobox<LazySelectOption>
      items={options}
      value={selected}
      onValueChange={(o) => onChange(o?.value ?? "")}
      onOpenChange={(open) => open && request()}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringValue={(o) => o.value}
      itemToStringLabel={(o) => o.label}
      disabled={disabled}
    >
      <ComboboxInput id={id} placeholder={placeholder} className={className} disabled={disabled} showClear={selected !== null}>
        {loading && (
          <span className="pointer-events-none absolute top-1/2 right-8 -translate-y-1/2">
            <LoadingSpinner />
          </span>
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>{emptyText(loading, error)}</ComboboxEmpty>
        <ComboboxList>{(o: LazySelectOption) => <OptionItem key={o.value} option={o} />}</ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export function LazyMultiSelect({
  id,
  queryKey,
  load,
  values,
  onChange,
  disabled = false,
  placeholder = "Any",
  className,
  staleTime = 0,
}: LazyMultiSelectProps) {
  const { options, loading, error, request } = useLazyOptions({ queryKey, load, eager: values.length > 0, disabled, staleTime });
  const anchor = useComboboxAnchor();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<string[] | null>(null);
  const [pinned, setPinned] = useState<string[]>([]);
  const selected = draft ?? values;
  const chosen = selected.map((value) => knownOption(options, value));
  const visible = chosen.slice(0, MAX_VISIBLE_CHIPS);
  const hidden = chosen.slice(MAX_VISIBLE_CHIPS);

  const commit = (next: string[]) => {
    if (!sameSelection(next, values)) onChange(next);
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    setSearch("");
    if (next) {
      request();
      setDraft(values);
      setPinned(values);
      return;
    }
    if (draft) commit(draft);
    setDraft(null);
  };

  const onValueChange = (items: LazySelectOption[]) => {
    const next = items.map((o) => o.value);
    setSearch("");
    if (open) setDraft(next);
    else commit(next);
  };

  const clear = () => {
    if (open) setDraft([]);
    else commit([]);
  };

  return (
    <Combobox<LazySelectOption, true>
      multiple
      items={pinnedFirst(options, pinned)}
      value={chosen}
      onValueChange={onValueChange}
      open={open}
      onOpenChange={onOpenChange}
      inputValue={search}
      onInputValueChange={setSearch}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringValue={(o) => o.value}
      itemToStringLabel={(o) => o.label}
      disabled={disabled}
    >
      <ComboboxChips
        ref={anchor}
        className={cn("min-h-7 w-auto min-w-24 max-w-64 flex-nowrap gap-1 overflow-hidden bg-card py-0.5 pr-1 dark:bg-input/30", className)}
      >
        {visible.map((o) => (
          <ComboboxChip key={o.value} className="min-w-0 max-w-24">
            <span className="truncate">{o.label}</span>
          </ComboboxChip>
        ))}
        {hidden.length > 0 && (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="flex h-[calc(--spacing(5.25))] shrink-0 items-center rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                  onClick={() => onOpenChange(true)}
                />
              }
            >
              +{hidden.length}
            </TooltipTrigger>
            <TooltipContent>{hidden.map((o) => o.label).join(", ")}</TooltipContent>
          </Tooltip>
        )}
        <ComboboxChipsInput
          id={id}
          placeholder={chosen.length > 0 ? "" : placeholder}
          className="w-0 min-w-6 bg-transparent"
          disabled={disabled}
        />
        {loading && <LoadingSpinner />}
        {chosen.length > 0 && !disabled && (
          <button
            type="button"
            aria-label="Clear"
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={clear}
          >
            <XIcon className="size-3" />
          </button>
        )}
      </ComboboxChips>
      <ComboboxContent anchor={anchor} className="min-w-56">
        <ComboboxEmpty>{emptyText(loading, error)}</ComboboxEmpty>
        <ComboboxList>{(o: LazySelectOption) => <OptionItem key={o.value} option={o} />}</ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
