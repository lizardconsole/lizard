"use client";

import type { ValueOption } from "@/lib/types/options";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { request } from "@/lib/request";
import type { AbortOptions, DashboardVariable, QueryResult, SelectSource, VariableOption } from "@/lib/types";
import {
  autocompleteSuggestSql,
  valueLookupSql,
  DEFAULT_AUTOCOMPLETE_LIMIT,
  missingVariables,
  optionLookupSql,
  optionParents,
  optionsFromResult,
  substituteVariables,
  variableValues,
  type AutocompleteVariable,
  type MultiselectVariable,
  type SelectVariable,
} from "@/lib/dashboard-variables";
import { config } from "@/config/client";
import { useDebounced } from "@/hooks/timer";
import { Combobox, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem, ComboboxEmpty } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { DateRangePicker, DatetimeRangePicker } from "@/components/range-pickers";
import { knownOption, LazyMultiSelect, LazySelect } from "@/components/lazy-select";
import { loadVariableOptions } from "@/app/(app)/dashboards/[id]/query-batch-loader";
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
      className={cn("field-sizing-content min-w-24 max-w-64 px-2.5", CONTROL_BASE, className)}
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

export function VariableValueControl({
  variable,
  onChange,
  className = "",
  dashboardId = null,
  variables = [],
}: VariableValueControlProps) {
  if (variable.type === "text" || variable.type === "number") {
    return (
      <TextVariableInput type={variable.type} value={variable.value} onChange={(value) => onChange({ value })} className={className} />
    );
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
    const { options } = variable.source;
    if (variable.type === "multiselect") {
      return (
        <LazyMultiSelect
          queryKey={["dashboard-var-static-options", variable.name, options]}
          load={async () => options}
          values={variable.values}
          onChange={(values) => onChange({ values })}
          className={cn(CONTROL_BASE, className)}
        />
      );
    }
    return (
      <SearchableSelect
        items={options}
        value={variable.value ? knownOption(options, variable.value) : null}
        onChange={(o) => onChange({ value: o?.value ?? "" })}
        className={cn(CONTENT_WIDTH, CONTROL_BASE, className)}
        showClear
      />
    );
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

function optionsPlaceholder(missing: DashboardVariable[], fallback: string): string {
  const [first] = missing;
  return first ? `select ${first.label || first.name} first` : fallback;
}

interface VariableOptionsRequest {
  dashboardId: string;
  name: string;
  q?: string | undefined;
  parents: DashboardVariable[];
  value?: string | undefined;
}

interface VariableOptionsBody {
  variables: ReturnType<typeof variableValues>;
  q?: string;
  value?: string;
}

function fetchVariableOptions(
  { dashboardId, name, q, parents, value }: VariableOptionsRequest,
  signal: AbortSignal,
): Promise<VariableOption[]> {
  const body: VariableOptionsBody = { variables: variableValues(parents) };
  if (q !== undefined) body.q = q;
  if (value !== undefined) body.value = value;
  return request.post<VariableOption[]>(`/api/dashboards/${dashboardId}/variables/${encodeURIComponent(name)}/options`, body, { signal });
}

interface AutocompleteSearch {
  q: string;
  value?: string;
}

function autocompleteDraftSql(variable: AutocompleteVariable, parents: DashboardVariable[], { q, value }: AutocompleteSearch): string {
  const lookup = value === undefined ? null : valueLookupSql(variable.sql, value, variable.dialect, parents);
  if (lookup) return lookup;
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
  if (dashboardId) return fetchVariableOptions({ dashboardId, name: variable.name, q: search.q, value: search.value, parents }, signal);
  return request
    .post<QueryResult>(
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
    )
    .then((r) => optionsFromResult(r, variable.valueField, variable.labelField, variable.descriptionField));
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
  const runnable =
    variable.connections.length > 0 && !!variable.sql.trim() && missingVariables(variable.sql, parents, variable.dialect).length === 0;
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
  const selected: VariableOption | null = variable.value ? knownOption(known, variable.value) : null;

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
      <ComboboxInput placeholder="Search…" className={cn(CONTENT_WIDTH, "min-w-40 max-w-72", CONTROL_BASE, className)} showClear>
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

const VARIABLE_OPTIONS_STALE_TIME = 5 * 60_000;

interface QueryOptionsRun {
  source: SelectSource & { kind: "query" };
  variable: SelectVariable | MultiselectVariable;
  parents: DashboardVariable[];
  dashboardId: string | null;
}

function hasSelection(variable: SelectVariable | MultiselectVariable): boolean {
  if (variable.type === "multiselect") return variable.values.length > 0;
  return variable.value !== "";
}

async function loadQueryOptions(
  { source, variable, parents, dashboardId }: QueryOptionsRun,
  signal: AbortSignal,
): Promise<VariableOption[]> {
  if (dashboardId && hasSelection(variable)) return loadVariableOptions({ dashboardId, name: variable.name, parents }, { signal });
  if (dashboardId) return fetchVariableOptions({ dashboardId, name: variable.name, parents }, signal);
  const result = await request.post<QueryResult>(
    "/api/query",
    {
      target: source.target,
      connections: source.connections,
      sql: substituteVariables(source.sql, parents, source.dialect),
      dialect: source.dialect,
      maxRows: config.VARIABLE_OPTIONS_MAX_ROWS,
      cacheSeconds: config.DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
    },
    { signal },
  );
  return optionsFromResult(result, source.valueField, source.labelField);
}

function QueryBackedSelect({ source, variable, parents, dashboardId, onChange, className }: QueryBackedSelectProps) {
  const missing = missingVariables(source.sql, parents, source.dialect);
  const runnable = source.connections.length > 0 && !!source.sql.trim() && missing.length === 0;
  const queryKey = [
    "dashboard-var-options",
    dashboardId,
    source.sql,
    source.connections,
    source.dialect,
    source.target,
    variableValues(parents),
  ];
  const load = ({ signal }: AbortOptions) => loadQueryOptions({ source, variable, parents, dashboardId }, signal);

  if (variable.type === "multiselect") {
    return (
      <LazyMultiSelect
        queryKey={queryKey}
        load={load}
        values={variable.values}
        onChange={(values) => onChange({ values })}
        disabled={!runnable}
        placeholder={optionsPlaceholder(missing, "Any")}
        className={cn(CONTROL_BASE, className)}
        staleTime={VARIABLE_OPTIONS_STALE_TIME}
      />
    );
  }

  return (
    <LazySelect
      queryKey={queryKey}
      load={load}
      value={variable.value}
      onChange={(value) => onChange({ value })}
      disabled={!runnable}
      placeholder={optionsPlaceholder(missing, "— select —")}
      className={cn(CONTENT_WIDTH, CONTROL_BASE, className)}
      staleTime={VARIABLE_OPTIONS_STALE_TIME}
    />
  );
}
