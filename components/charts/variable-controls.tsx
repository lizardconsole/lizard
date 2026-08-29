"use client";

// Shared pieces for dashboard variables, used by both the live toolbar on
// the dashboard view (app/dashboards/[id]/page.tsx) and the definition
// editor on the dashboard settings page (app/dashboards/[id]/settings).
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2 } from "lucide-react";
import { request } from "@/lib/api-client";
import type { DashboardVariable, QueryResult, VariableOption } from "@/lib/types";
import {
  ALL_VALUE,
  autocompleteSuggestSql,
  DEFAULT_AUTOCOMPLETE_LIMIT,
  selectedValues,
  withSelection,
} from "@/lib/dashboard-variables";
import { DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS } from "@/config";
import { useDebounced } from "@/hooks/use-debounced";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/daterange-picker";
import { cn } from "@/lib/utils";

// Drop-in replacement for DataSelect (same getValue/getLabel/placeholder
// prop shape) backed by Combobox instead of Select, so every variable-related
// dropdown is searchable — worth it once a connection/column/option list
// runs past a handful of entries. Operates on the item type T directly
// (rather than flattening to a value string and re-`.find()`-ing it), using
// base-ui's itemToStringValue/itemToStringLabel so the trigger shows the
// label while value/equality are still keyed by getValue.
export function SearchableSelect<T>({
  items,
  value,
  onChange,
  getValue = (item: T) => (item as { value: string }).value,
  getLabel = (item: T) => String((item as { label: unknown }).label),
  placeholder = "— select —",
  className,
  disabled,
  loading = false,
  showClear = false,
}: {
  items: T[];
  value: T | null;
  onChange: (item: T | null) => void;
  getValue?: (item: T) => string;
  getLabel?: (item: T) => string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  loading?: boolean;
  showClear?: boolean;
}) {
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

// Builds {label,value} option pairs from a query result: valueField is
// substituted into SQL, labelField (defaulting to valueField) is just for
// display — e.g. valueField "id", labelField "name" for an id/name lookup
// table. Deduped by value, first label wins.
export function optionsFromResult(
  result: QueryResult,
  valueField: string | null,
  labelField: string | null,
  descriptionField?: string | null,
): VariableOption[] {
  const valueCol = valueField ?? result.columns[0]?.name;
  const labelCol = labelField ?? valueCol;
  if (!valueCol) return [];
  const byValue = new Map<string, { label: string; description?: string }>();
  for (const row of result.rows) {
    const value = String(row[valueCol]);
    if (!byValue.has(value)) {
      byValue.set(value, {
        label: labelCol ? String(row[labelCol]) : value,
        description: descriptionField ? String(row[descriptionField] ?? "") : undefined,
      });
    }
  }
  return [...byValue].map(([value, { label, description }]) => ({
    label,
    value,
    description: description || undefined,
  }));
}

// Commits on blur/Enter rather than on every keystroke — same reasoning as
// DateRangeField's Apply button, just via the more idiomatic gesture for a
// text field (matches the dashboard-name-rename input elsewhere in the app).
function TextVariableInput({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onChange(draft);
  };
  return (
    <Input
      className={cn("w-28 h-7 text-[12.5px] px-2 rounded-md", className)}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

// The live "pick a value" control shown in the dashboard toolbar — as
// opposed to VariableFormCard, which defines what the variable IS, this
// just lets a viewer change its current value.
export function VariableValueControl({
  variable,
  onChange,
  className,
}: {
  variable: DashboardVariable;
  onChange: (patch: Partial<DashboardVariable>) => void;
  // Reaches the actual bordered control (button/input/trigger) — for a
  // caller visually grouping this with sibling controls (e.g. the dashboard
  // header's button group) to override rounding/borders.
  className?: string;
}) {
  if (variable.type === "text") {
    return <TextVariableInput value={variable.value} onChange={(value) => onChange({ value })} className={className} />;
  }
  if (variable.type === "daterange") {
    return (
      <DateRangePicker
        from={variable.from}
        to={variable.to}
        includeTime={variable.includeTime}
        onChange={(patch) => onChange(patch)}
        triggerClassName={className}
      />
    );
  }
  if (variable.type === "autocomplete") {
    return <AutocompleteVariableSelect variable={variable} onChange={onChange} className={className} />;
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
        className={cn("w-28 h-7 text-[12.5px]", className)}
        showClear={!!variable.allowEmpty}
      />
    );
  }
  return <QueryBackedSelect source={variable.source} variable={variable} onChange={onChange} className={className} />;
}

// Compact multi-select for the dashboard header: a summary on the trigger, a
// checkbox per option inside. "All" is exclusive — picking it clears the rest,
// since "everything" and "these three" can't both be the filter.
function MultiValueSelect({
  options,
  selected,
  includeAll,
  onChange,
  loading,
  className,
}: {
  options: VariableOption[];
  selected: string[];
  includeAll?: boolean;
  onChange: (next: string[]) => void;
  loading?: boolean;
  className?: string;
}) {
  const isAll = selected.includes(ALL_VALUE);
  const chosen = options.filter((o) => selected.includes(o.value));
  const summary = loading
    ? "loading…"
    : isAll
      ? "All"
      : chosen.length === 0
        ? "none"
        : chosen.length === 1
          ? chosen[0].label
          : `${chosen[0].label} +${chosen.length - 1}`;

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
            className={cn("w-28 h-7 justify-between font-normal text-[12.5px] px-2", className)}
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
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={!isAll && selected.includes(o.value)}
            onCheckedChange={() => toggle(o.value)}
          >
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function fetchAutocompleteOptions(
  variable: Extract<DashboardVariable, { type: "autocomplete" }>,
  q: string,
  signal: AbortSignal,
): Promise<VariableOption[]> {
  const limit = variable.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT;
  const sql = `SELECT * FROM (${autocompleteSuggestSql(variable.sql, q)}) AS _lizard_ac LIMIT ${limit}`;
  return request
    .post<QueryResult>(
      "/api/query",
      {
        target: variable.target,
        connections: variable.connections,
        sql,
        dialect: variable.dialect,
        cacheSeconds: DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
      },
      { signal },
    )
    .then((result) => optionsFromResult(result, variable.valueField, variable.labelField, variable.descriptionField));
}

function AutocompleteVariableSelect({
  variable,
  onChange,
  className,
}: {
  variable: Extract<DashboardVariable, { type: "autocomplete" }>;
  onChange: (patch: Partial<DashboardVariable>) => void;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const queryKeyBase = [
    "dashboard-var-autocomplete",
    variable.sql,
    variable.connections,
    variable.dialect,
    variable.target,
  ];
  const { data: options = [], isFetching } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, debouncedSearch],
    queryFn: ({ signal }) => fetchAutocompleteOptions(variable, debouncedSearch, signal),
    enabled: open && variable.connections.length > 0 && !!variable.sql.trim(),
  });
  const { data: initial = [] } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, variable.value],
    queryFn: ({ signal }) => fetchAutocompleteOptions(variable, variable.value, signal),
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
        className={cn("w-56 h-7 text-[12.5px]", className)}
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
                {o.description && (
                  <span className="w-full truncate text-[11px] text-muted-foreground">{o.description}</span>
                )}
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function QueryBackedSelect({
  source,
  variable,
  onChange,
  className,
}: {
  source: Extract<DashboardVariable, { type: "select" }>["source"] & { kind: "query" };
  variable: Extract<DashboardVariable, { type: "select" }>;
  onChange: (patch: Partial<DashboardVariable>) => void;
  className?: string;
}) {
  const value = variable.value;
  const { data, isLoading, error } = useQuery<QueryResult>({
    queryKey: ["dashboard-var-options", source.sql, source.connections, source.dialect, source.target],
    queryFn: async () => {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: source.target,
          connections: source.connections,
          sql: source.sql,
          dialect: source.dialect,
          cacheSeconds: DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "query failed");
      return body;
    },
    enabled: source.connections.length > 0 && !!source.sql.trim(),
    staleTime: 5 * 60_000,
  });
  const options = data ? optionsFromResult(data, source.valueField, source.labelField) : [];

  // Auto-pick the first option once loaded if nothing's selected yet — same
  // "don't make the user click twice" convenience as a plain select's first
  // value.
  useEffect(() => {
    // Multi-select starts empty on purpose: pre-picking one option would filter
    // the dashboard by an arbitrary value nobody chose.
    if (!variable.multi && !value && options.length > 0) onChange({ value: options[0].value });
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      className={cn("w-28 h-7 text-[12.5px]", className)}
      loading={isLoading}
      placeholder={error ? "query failed" : "— select —"}
      showClear={!!variable.allowEmpty}
    />
  );
}
