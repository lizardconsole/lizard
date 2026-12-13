"use client";

import type { ValueOption } from "@/lib/types/options";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2 } from "lucide-react";
import { request } from "@/lib/request";
import type { DashboardVariable, QueryResult, VariableOption } from "@/lib/types";
import { ALL_VALUE, autocompleteSuggestSql, DEFAULT_AUTOCOMPLETE_LIMIT, selectedValues, withSelection } from "@/lib/dashboard-variables";
import { config } from "@/config/client";
import { useDebounced } from "@/hooks/timer";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { Combobox, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem, ComboboxEmpty } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DateRangePicker, DatetimeRangePicker } from "@/components/range-pickers";
import { cn } from "@/lib/utils";

interface SearchableSelectProps<T> {
  items: T[];
  value: T | null;
  onChange(item: T | null): void;
  getValue?(item: T): string;
  getLabel?(item: T): string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  loading?: boolean;
  showClear?: boolean;
}

export function SearchableSelect<T>({
  items,
  value,
  onChange,
  getValue = (item: T) => (item as ValueOption<string>).value,
  getLabel = (item: T) => String((item as ValueOption<string, unknown>).label),
  placeholder = "— select —",
  className,
  disabled,
  loading = false,
  showClear = false,
}: SearchableSelectProps<T>) {
  return (
    <Combobox
      items={items}
      value={value}
      onValueChange={(item) => onChange(item)}
      itemToStringValue={getValue}
      itemToStringLabel={getLabel}
      isItemEqualToValue={(a, b) => getValue(a) === getValue(b)}
      disabled={disabled || loading}
    >
      <ComboboxInput
        placeholder={loading ? "Loading…" : placeholder}
        className={className}
        disabled={disabled || loading}
        showClear={showClear && value !== null}
      />
      <ComboboxContent>
        <ComboboxEmpty>No results</ComboboxEmpty>
        <ComboboxList>
          {(item: T) => (
            <ComboboxItem key={getValue(item)} value={item}>
              {getLabel(item)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

const CONTROL_BASE = "h-7 text-[12.5px]";

const CONTENT_WIDTH =
  "w-auto min-w-24 max-w-64 [&_[data-slot=input-group-control]]:flex-initial [&_[data-slot=input-group-control]]:min-w-0 [&_[data-slot=input-group-control]]:field-sizing-content";

export function optionsFromResult(
  result: QueryResult,
  valueField: string | undefined,
  labelField: string | undefined,
  descriptionField?: string | null,
): VariableOption[] {
  const valueCol = valueField ?? result.columns[0]?.name;
  const labelCol = labelField ?? valueCol;
  if (!valueCol) return [];
  const byValue = new Map<string, { label: string; description: string | undefined }>();
  for (const row of result.rows) {
    const value = String(row[valueCol]);
    if (!byValue.has(value)) {
      byValue.set(value, {
        label: labelCol ? String(row[labelCol]) : value,
        description: descriptionField ? String(row[descriptionField] ?? "") : undefined,
      });
    }
  }
  return [...byValue].map(([value, { label, description }]) => (description ? { label, value, description } : { label, value }));
}

interface TextVariableInputProps {
  value: string;
  onChange(value: string): void;
  className: string;
}

function TextVariableInput({ value, onChange, className }: TextVariableInputProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onChange(draft);
  };
  return (
    <Input
      className={cn("field-sizing-content min-w-24 max-w-64 px-2 rounded-md", CONTROL_BASE, className)}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

export interface VariableValueControlProps {
  variable: DashboardVariable;
  onChange(patch: Partial<DashboardVariable>): void;
  className?: string;
  dashboardId?: string | null | undefined;
}

export function VariableValueControl({ variable, onChange, className = "", dashboardId = null }: VariableValueControlProps) {
  if (variable.type === "text") {
    return <TextVariableInput value={variable.value} onChange={(value) => onChange({ value })} className={className} />;
  }
  if (variable.type === "daterange") {
    const RangePicker = variable.includeTime ? DatetimeRangePicker : DateRangePicker;
    return <RangePicker from={variable.from} to={variable.to} onChange={(patch) => onChange(patch)} triggerClassName={className} />;
  }
  if (variable.type === "autocomplete") {
    return <AutocompleteVariableSelect variable={variable} dashboardId={dashboardId} onChange={onChange} className={className} />;
  }
  if (variable.source.kind === "static") {
    const options = variable.source.options;
    if (variable.multi) {
      return (
        <MultiValueSelect
          options={options}
          selected={selectedValues(variable)}
          includeAll={variable.includeAll}
          onChange={(next) => onChange(withSelection(variable, next))}
          className={className}
        />
      );
    }
    return (
      <SearchableSelect
        items={options}
        value={options.find((o) => o.value === variable.value) ?? null}
        onChange={(o) => onChange({ value: o?.value ?? "" })}
        className={cn(CONTENT_WIDTH, CONTROL_BASE, className)}
        showClear={!!variable.allowEmpty}
      />
    );
  }
  return (
    <QueryBackedSelect source={variable.source} variable={variable} dashboardId={dashboardId} onChange={onChange} className={className} />
  );
}

interface MultiValueSelectProps {
  options: VariableOption[];
  selected: string[];
  includeAll: boolean | undefined;
  onChange(next: string[]): void;
  loading?: boolean;
  className: string;
}

function MultiValueSelect({ options, selected, includeAll, onChange, loading, className }: MultiValueSelectProps) {
  const isAll = selected.includes(ALL_VALUE);
  const chosen = options.filter((o) => selected.includes(o.value));
  const summary = loading
    ? "loading…"
    : isAll
      ? "All"
      : chosen.length === 0
        ? "none"
        : chosen.length === 1
          ? (chosen[0]?.label ?? "none")
          : `${chosen[0]?.label ?? ""} +${chosen.length - 1}`;

  function toggle(value: string) {
    const withoutAll = selected.filter((v) => v !== ALL_VALUE);
    onChange(withoutAll.includes(value) ? withoutAll.filter((v) => v !== value) : [...withoutAll, value]);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="secondary"
            size="sm"
            className={cn("w-auto min-w-24 max-w-64 justify-between font-normal px-2", CONTROL_BASE, className)}
          />
        }
      >
        <span className="truncate text-[12.5px]">{summary}</span>
        <ChevronDown className="size-3 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56 max-h-72 overflow-y-auto">
        {includeAll && (
          <DropdownMenuCheckboxItem checked={isAll} onCheckedChange={() => onChange([ALL_VALUE])}>
            All
          </DropdownMenuCheckboxItem>
        )}
        {options.length === 0 && <DropdownMenuItem disabled>No options</DropdownMenuItem>}
        {options.map((o) => (
          <DropdownMenuCheckboxItem key={o.value} checked={!isAll && selected.includes(o.value)} onCheckedChange={() => toggle(o.value)}>
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function fetchVariableOptions(dashboardId: string, name: string, q: string, signal: AbortSignal): Promise<QueryResult> {
  return request.post<QueryResult>(`/api/dashboards/${dashboardId}/variables/${encodeURIComponent(name)}/options`, { q }, { signal });
}

function fetchAutocompleteOptions(
  variable: Extract<DashboardVariable, { type: "autocomplete" }>,
  dashboardId: string | null,
  q: string,
  signal: AbortSignal,
): Promise<VariableOption[]> {
  const result = dashboardId
    ? fetchVariableOptions(dashboardId, variable.name, q, signal)
    : request.post<QueryResult>(
        "/api/query",
        {
          target: variable.target,
          connections: variable.connections,
          sql: autocompleteSuggestSql(variable.sql, q, variable.dialect),
          dialect: variable.dialect,
          maxRows: variable.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT,
          cacheSeconds: config.DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
        },
        { signal },
      );
  return result.then((r) => optionsFromResult(r, variable.valueField, variable.labelField, variable.descriptionField));
}

interface AutocompleteVariableSelectProps {
  variable: Extract<DashboardVariable, { type: "autocomplete" }>;
  dashboardId: string | null;
  onChange(patch: Partial<DashboardVariable>): void;
  className: string;
}

function AutocompleteVariableSelect({ variable, dashboardId, onChange, className }: AutocompleteVariableSelectProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const queryKeyBase = ["dashboard-var-autocomplete", dashboardId, variable.sql, variable.connections, variable.dialect, variable.target];
  const { data: options = [], isFetching } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, debouncedSearch],
    queryFn: ({ signal }) => fetchAutocompleteOptions(variable, dashboardId, debouncedSearch, signal),
    enabled: open && variable.connections.length > 0 && !!variable.sql.trim(),
  });
  const { data: initial = [] } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, variable.value],
    queryFn: ({ signal }) => fetchAutocompleteOptions(variable, dashboardId, variable.value, signal),
    enabled: !!variable.value && !open && variable.connections.length > 0 && !!variable.sql.trim(),
  });

  const known = [...options, ...initial];
  const selected: VariableOption | null = variable.value
    ? (known.find((o) => o.value === variable.value) ?? { label: variable.value, value: variable.value })
    : null;

  return (
    <Combobox<VariableOption>
      items={options}
      value={selected}
      isItemEqualToValue={(a, b) => a.value === b.value}
      onValueChange={(o) => onChange({ value: o?.value ?? "" })}
      inputValue={open ? search : (selected?.label ?? "")}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearch("");
      }}
      filter={null}
      itemToStringLabel={(o) => o.label}
    >
      <ComboboxInput
        placeholder="Search…"
        className={cn(CONTENT_WIDTH, "min-w-40 max-w-72", CONTROL_BASE, className)}
        showClear={!!variable.allowEmpty}
      >
        {isFetching && (
          <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>{isFetching ? "Loading…" : "No matches"}</ComboboxEmpty>
        <ComboboxList>
          {(o: VariableOption) => (
            <ComboboxItem key={o.value} value={o}>
              <span className="flex min-w-0 flex-1 flex-col items-start">
                <span className="w-full truncate">{o.label}</span>
                {o.description && <span className="w-full truncate text-[11px] text-muted-foreground">{o.description}</span>}
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

interface QueryBackedSelectProps {
  source: Extract<DashboardVariable, { type: "select" }>["source"] & { kind: "query" };
  variable: Extract<DashboardVariable, { type: "select" }>;
  dashboardId: string | null;
  onChange(patch: Partial<DashboardVariable>): void;
  className: string;
}

function QueryBackedSelect({ source, variable, dashboardId, onChange, className }: QueryBackedSelectProps) {
  const value = variable.value;
  const { data, isLoading, error } = useQuery<QueryResult>({
    queryKey: ["dashboard-var-options", dashboardId, source.sql, source.connections, source.dialect, source.target],
    queryFn: ({ signal }) =>
      dashboardId
        ? fetchVariableOptions(dashboardId, variable.name, "", signal)
        : request.post<QueryResult>(
            "/api/query",
            {
              target: source.target,
              connections: source.connections,
              sql: source.sql,
              dialect: source.dialect,
              cacheSeconds: config.DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
            },
            { signal },
          ),
    enabled: source.connections.length > 0 && !!source.sql.trim(),
    staleTime: 5 * 60_000,
  });
  const options = data ? optionsFromResult(data, source.valueField, source.labelField) : [];

  useEffect(() => {
    const firstOption = options[0];
    if (!variable.multi && !variable.allowEmpty && !value && firstOption) onChange({ value: firstOption.value });
  }, [options.map((o) => o.value).join(" ")]);

  if (variable.multi) {
    return (
      <MultiValueSelect
        options={options}
        selected={selectedValues(variable)}
        includeAll={variable.includeAll}
        onChange={(next) => onChange(withSelection(variable, next))}
        loading={isLoading}
        className={className}
      />
    );
  }

  return (
    <SearchableSelect
      items={options}
      value={options.find((o) => o.value === value) ?? null}
      onChange={(o) => onChange({ value: o?.value ?? "" })}
      className={cn(CONTENT_WIDTH, CONTROL_BASE, className)}
      loading={isLoading}
      placeholder={error ? "query failed" : "— select —"}
      showClear={!!variable.allowEmpty}
    />
  );
}
