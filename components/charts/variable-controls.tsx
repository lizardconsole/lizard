"use client";

import type { ValueOption } from "@/lib/types/options";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2 } from "lucide-react";
import { request } from "@/lib/request";
import type { DashboardVariable, QueryResult, SelectSource, VariableOption } from "@/lib/types";
import {
  autocompleteSuggestSql,
  DEFAULT_AUTOCOMPLETE_LIMIT,
  missingVariables,
  optionLookupSql,
  optionParents,
  substituteVariables,
  variableValues,
  type AutocompleteVariable,
  type MultiselectVariable,
  type SelectVariable,
} from "@/lib/dashboard-variables";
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
  type?: "text" | "number";
}

function TextVariableInput({ value, onChange, className, type = "text" }: TextVariableInputProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onChange(draft);
  };
  return (
    <Input
      type={type}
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
  variables?: DashboardVariable[];
}

export function VariableValueControl({ variable, onChange, className = "", dashboardId = null, variables = [] }: VariableValueControlProps) {
  if (variable.type === "text" || variable.type === "number") {
    return <TextVariableInput type={variable.type} value={variable.value} onChange={(value) => onChange({ value })} className={className} />;
  }
  if (variable.type === "daterange") {
    const RangePicker = variable.includeTime ? DatetimeRangePicker : DateRangePicker;
    return <RangePicker from={variable.from} to={variable.to} onChange={(patch) => onChange(patch)} triggerClassName={className} />;
  }
  if (variable.type === "autocomplete") {
    return (
      <AutocompleteVariableSelect
        variable={variable}
        parents={optionParents(variable, variables)}
        dashboardId={dashboardId}
        onChange={onChange}
        className={className}
      />
    );
  }
  if (variable.source.kind === "static") {
    return <OptionListControl variable={variable} options={variable.source.options} onChange={onChange} className={className} />;
  }
  return (
    <QueryBackedSelect
      source={variable.source}
      variable={variable}
      parents={optionParents(variable, variables)}
      dashboardId={dashboardId}
      onChange={onChange}
      className={className}
    />
  );
}

interface OptionListControlProps {
  variable: SelectVariable | MultiselectVariable;
  options: VariableOption[];
  onChange(patch: Partial<DashboardVariable>): void;
  className: string;
  loading?: boolean;
  placeholder?: string;
}

function OptionListControl({ variable, options, onChange, className, loading = false, placeholder }: OptionListControlProps) {
  if (variable.type === "multiselect") {
    return (
      <MultiValueSelect
        options={options}
        selected={variable.values}
        includeAll={variable.includeAll}
        onChange={(values) => onChange({ values })}
        loading={loading}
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
      loading={loading}
      {...(placeholder && { placeholder })}
      showClear={!!variable.allowEmpty}
    />
  );
}

function selectionSummary(chosen: VariableOption[], isAll: boolean, loading: boolean | undefined): string {
  if (loading) return "loading…";
  if (isAll) return "All";
  const [first] = chosen;
  if (!first) return "none";
  if (chosen.length === 1) return first.label;
  return `${first.label} +${chosen.length - 1}`;
}

function optionsPlaceholder(parents: DashboardVariable[], failed: boolean): string {
  const [missing] = missingVariables(parents);
  if (missing) return `choose ${missing.label || missing.name} first`;
  return failed ? "query failed" : "— select —";
}

function sameSelection(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v));
}

interface MultiValueSelectProps {
  options: VariableOption[];
  selected: string[];
  includeAll: boolean | undefined;
  onChange(next: string[]): void;
  loading?: boolean;
  className: string;
}

function MultiValueSelect({ options, selected: committed, includeAll, onChange: commit, loading, className }: MultiValueSelectProps) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const selected = draft ?? committed;
  const onChange = (next: string[]) => setDraft(next);
  const onOpenChange = (open: boolean) => {
    if (open) setDraft(committed);
    else {
      if (draft && !sameSelection(draft, committed)) commit(draft);
      setDraft(null);
    }
  };
  const isAll = !!includeAll && selected.length === 0;
  const chosen = options.filter((o) => selected.includes(o.value));
  const summary = selectionSummary(chosen, isAll, loading);

  function toggle(value: string) {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  }

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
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
          <DropdownMenuCheckboxItem checked={isAll} onCheckedChange={() => onChange([])}>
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

interface VariableOptionsRequest {
  dashboardId: string;
  name: string;
  q: string;
  parents: DashboardVariable[];
  value?: string | undefined;
}

function fetchVariableOptions({ dashboardId, name, q, parents, value }: VariableOptionsRequest, signal: AbortSignal): Promise<QueryResult> {
  return request.post<QueryResult>(
    `/api/dashboards/${dashboardId}/variables/${encodeURIComponent(name)}/options`,
    { q, value, variables: variableValues(parents) },
    { signal },
  );
}

interface AutocompleteSearch {
  q: string;
  value?: string;
}

function autocompleteDraftSql(variable: AutocompleteVariable, parents: DashboardVariable[], { q, value }: AutocompleteSearch): string {
  if (value === undefined || !variable.valueField || variable.dialect === "mongo") {
    return autocompleteSuggestSql(variable.sql, value ?? q, variable.dialect, parents);
  }
  return optionLookupSql(autocompleteSuggestSql(variable.sql, "", variable.dialect, parents), variable.valueField, value, variable.dialect);
}

function fetchAutocompleteOptions(
  variable: AutocompleteVariable,
  parents: DashboardVariable[],
  dashboardId: string | null,
  search: AutocompleteSearch,
  signal: AbortSignal,
): Promise<VariableOption[]> {
  const result = dashboardId
    ? fetchVariableOptions({ dashboardId, name: variable.name, q: search.q, value: search.value, parents }, signal)
    : request.post<QueryResult>(
        "/api/query",
        {
          target: variable.target,
          connections: variable.connections,
          sql: autocompleteDraftSql(variable, parents, search),
          dialect: variable.dialect,
          maxRows: variable.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT,
          cacheSeconds: config.DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
        },
        { signal },
      );
  return result.then((r) => optionsFromResult(r, variable.valueField, variable.labelField, variable.descriptionField));
}

interface AutocompleteVariableSelectProps {
  variable: AutocompleteVariable;
  parents: DashboardVariable[];
  dashboardId: string | null;
  onChange(patch: Partial<DashboardVariable>): void;
  className: string;
}

function AutocompleteVariableSelect({ variable, parents, dashboardId, onChange, className }: AutocompleteVariableSelectProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const queryKeyBase = [
    "dashboard-var-autocomplete",
    dashboardId,
    variable.sql,
    variable.connections,
    variable.dialect,
    variable.target,
    variableValues(parents),
  ];
  const runnable = variable.connections.length > 0 && !!variable.sql.trim() && missingVariables(parents).length === 0;
  const { data: options = [], isFetching } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, debouncedSearch],
    queryFn: ({ signal }) => fetchAutocompleteOptions(variable, parents, dashboardId, { q: debouncedSearch }, signal),
    enabled: open && runnable,
  });
  const { data: initial = [] } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, "value", variable.value],
    queryFn: ({ signal }) => fetchAutocompleteOptions(variable, parents, dashboardId, { q: "", value: variable.value }, signal),
    enabled: !!variable.value && !open && runnable,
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
  source: SelectSource & { kind: "query" };
  variable: SelectVariable | MultiselectVariable;
  parents: DashboardVariable[];
  dashboardId: string | null;
  onChange(patch: Partial<DashboardVariable>): void;
  className: string;
}

function QueryBackedSelect({ source, variable, parents, dashboardId, onChange, className }: QueryBackedSelectProps) {
  const { data, isLoading, error } = useQuery<QueryResult>({
    queryKey: [
      "dashboard-var-options",
      dashboardId,
      source.sql,
      source.connections,
      source.dialect,
      source.target,
      variableValues(parents),
    ],
    queryFn: ({ signal }) =>
      dashboardId
        ? fetchVariableOptions({ dashboardId, name: variable.name, q: "", parents }, signal)
        : request.post<QueryResult>(
            "/api/query",
            {
              target: source.target,
              connections: source.connections,
              sql: substituteVariables(source.sql, parents, source.dialect),
              dialect: source.dialect,
              cacheSeconds: config.DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
            },
            { signal },
          ),
    enabled: source.connections.length > 0 && !!source.sql.trim() && missingVariables(parents).length === 0,
    staleTime: 5 * 60_000,
  });
  const options = data ? optionsFromResult(data, source.valueField, source.labelField) : [];

  const emptyRequiredSelect = variable.type === "select" && !variable.allowEmpty && !variable.value;
  useEffect(() => {
    const firstOption = options[0];
    if (emptyRequiredSelect && firstOption) onChange({ value: firstOption.value });
  }, [options.map((o) => o.value).join(" "), emptyRequiredSelect]);

  return (
    <OptionListControl
      variable={variable}
      options={options}
      onChange={onChange}
      className={className}
      loading={isLoading}
      placeholder={optionsPlaceholder(parents, !!error)}
    />
  );
}
