"use client";

import type { ValueOption } from "@/lib/types/options";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, XIcon } from "lucide-react";
import { request } from "@/lib/request";
import type { AbortOptions, VariableOption, VariableView } from "@/lib/types";
import { isDate, isDateRange, variableValues, type VariableValues } from "@/lib/dashboard-variables";
import { useDebounced } from "@/hooks/timer";
import { Combobox, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem, ComboboxEmpty } from "@/components/ui/combobox";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { DatePicker } from "@/components/date-picker";
import { DateRangePicker, DatetimeRangePicker } from "@/components/range-pickers";
import { emptyText, knownOption, LazyMultiSelect, LazySelect } from "@/components/lazy-select";
import { loadVariableOptions } from "@/app/(app)/dashboards/[id]/query-batch-loader";
import { cn } from "@/lib/utils";

interface SearchableSelectProps<T> {
  id?: string | undefined;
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
  id,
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
        id={id}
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
  id: string | undefined;
  value: string;
  onChange(value: string): void;
  className: string;
  type?: "text" | "number";
}

function TextVariableInput({ id, value, onChange, className, type = "text" }: TextVariableInputProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onChange(draft);
  };
  const clear = () => {
    setDraft("");
    if (value !== "") onChange("");
  };
  return (
    <InputGroup className={cn(CONTENT_WIDTH, CONTROL_BASE, className)}>
      <InputGroupInput
        id={id}
        type={type}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
      {draft !== "" && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear" onMouseDown={(e) => e.preventDefault()} onClick={clear}>
            <XIcon className="pointer-events-none" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

export interface VariableValueControlProps {
  id?: string | undefined;
  variable: VariableView;
  dashboardId: string;
  onChange(patch: Partial<VariableView>): void;
  className?: string;
  variables?: VariableView[];
}

function parentsOf(dependsOn: string[], variables: VariableView[]): VariableView[] {
  return variables.filter((v) => dependsOn.includes(v.name));
}

export function VariableValueControl({ id, variable, dashboardId, onChange, className = "", variables = [] }: VariableValueControlProps) {
  if (variable.type === "text" || variable.type === "number") {
    return (
      <TextVariableInput
        id={id}
        type={variable.type}
        value={variable.value}
        onChange={(value) => onChange({ value })}
        className={className}
      />
    );
  }
  if (isDate(variable)) {
    return (
      <DatePicker
        id={id}
        value={variable.value}
        includeTime={variable.type === "datetime"}
        onChange={(value) => onChange({ value })}
        className={className}
      />
    );
  }
  if (isDateRange(variable)) {
    const RangePicker = variable.type === "datetimerange" ? DatetimeRangePicker : DateRangePicker;
    return <RangePicker id={id} from={variable.from} to={variable.to} onChange={(patch) => onChange(patch)} triggerClassName={className} />;
  }
  if (variable.type === "autocomplete") {
    return (
      <AutocompleteVariableSelect
        id={id}
        variable={variable}
        parents={parentsOf(variable.dependsOn, variables)}
        dashboardId={dashboardId}
        onChange={onChange}
        className={className}
      />
    );
  }
  const { options } = variable;
  if (options) {
    if (variable.type === "multiselect") {
      return (
        <LazyMultiSelect
          id={id}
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
        id={id}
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
      id={id}
      variable={variable}
      parents={parentsOf(variable.dependsOn, variables)}
      dashboardId={dashboardId}
      onChange={onChange}
      className={className}
    />
  );
}

interface VariableOptionsRequest {
  dashboardId: string;
  name: string;
  parents: VariableView[];
  q?: string;
  value?: string;
}

interface VariableOptionsBody {
  variables: VariableValues;
  _q?: string;
  value?: string;
}

function fetchVariableOptions(
  { dashboardId, name, parents, q, value }: VariableOptionsRequest,
  { signal }: AbortOptions,
): Promise<VariableOption[]> {
  const body: VariableOptionsBody = { variables: variableValues(parents) };
  if (q !== undefined) body._q = q;
  if (value !== undefined) body.value = value;
  return request.post<VariableOption[]>(`/api/dashboards/${dashboardId}/variables/${encodeURIComponent(name)}/options`, body, { signal });
}

type AutocompleteView = Extract<VariableView, { type: "autocomplete" }>;

interface AutocompleteVariableSelectProps {
  id: string | undefined;
  variable: AutocompleteView;
  parents: VariableView[];
  dashboardId: string;
  onChange(patch: Partial<VariableView>): void;
  className: string;
}

function AutocompleteVariableSelect({ id, variable, parents, dashboardId, onChange, className }: AutocompleteVariableSelectProps) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const [open, setOpen] = useState(false);
  const { name, value } = variable;
  const queryKeyBase = ["dashboard-var-options", dashboardId, name, variableValues(parents)];
  const {
    data: options = [],
    isFetching,
    error,
  } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, "search", debouncedSearch],
    queryFn: ({ signal }) => fetchVariableOptions({ dashboardId, name, parents, q: debouncedSearch }, { signal }),
    enabled: open,
  });
  const { data: initial = [] } = useQuery<VariableOption[]>({
    queryKey: [...queryKeyBase, "value", value],
    queryFn: ({ signal }) => fetchVariableOptions({ dashboardId, name, parents, value }, { signal }),
    enabled: !!value && !open,
  });

  const known = [...options, ...initial];
  const selected: VariableOption | null = value ? knownOption(known, value) : null;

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
      <ComboboxInput id={id} placeholder="Search…" className={cn(CONTENT_WIDTH, "min-w-40 max-w-72", CONTROL_BASE, className)} showClear>
        {isFetching && (
          <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>{emptyText(isFetching, error)}</ComboboxEmpty>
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

type SelectView = Extract<VariableView, { type: "select" | "multiselect" }>;

interface QueryBackedSelectProps {
  id: string | undefined;
  variable: SelectView;
  parents: VariableView[];
  dashboardId: string;
  onChange(patch: Partial<VariableView>): void;
  className: string;
}

const VARIABLE_OPTIONS_STALE_TIME = 5 * 60_000;

function hasSelection(variable: SelectView): boolean {
  if (variable.type === "multiselect") return variable.values.length > 0;
  return variable.value !== "";
}

function QueryBackedSelect({ id, variable, parents, dashboardId, onChange, className }: QueryBackedSelectProps) {
  const { name } = variable;
  const queryKey = ["dashboard-var-options", dashboardId, name, variableValues(parents)];

  function load(options: AbortOptions): Promise<VariableOption[]> {
    if (hasSelection(variable)) return loadVariableOptions({ dashboardId, name, parents }, options);
    return fetchVariableOptions({ dashboardId, name, parents }, options);
  }

  if (variable.type === "multiselect") {
    return (
      <LazyMultiSelect
        id={id}
        queryKey={queryKey}
        load={load}
        values={variable.values}
        onChange={(values) => onChange({ values })}
        className={cn(CONTROL_BASE, className)}
        staleTime={VARIABLE_OPTIONS_STALE_TIME}
      />
    );
  }

  return (
    <LazySelect
      id={id}
      queryKey={queryKey}
      load={load}
      value={variable.value}
      onChange={(value) => onChange({ value })}
      className={cn(CONTENT_WIDTH, CONTROL_BASE, className)}
      staleTime={VARIABLE_OPTIONS_STALE_TIME}
    />
  );
}
