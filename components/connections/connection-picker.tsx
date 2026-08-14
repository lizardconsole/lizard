"use client";

import { useQuery } from "@tanstack/react-query";
import { request } from "@/lib/api-client";
import { DataSelect } from "@/components/ui/data-select";
import { CONNECTION_PICKER_SELECT_THRESHOLD } from "@/config";
import { DbEngine } from "@/lib/types";
import { useDebounced } from "@/hooks/use-debounced";
import { useDebounceFn } from "@/hooks/use-debounce-fn";
import { useEffect, useMemo, useState } from "react";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "../ui/combobox";
import { Loader2 } from "lucide-react";

export interface ConnectionOption {
  id: string;
  name: string;
  engine: DbEngine;
  database: string;
}

const SPINNER_DELAY_MS = 250;

export function useConnectionSearch(term: string, enabled: boolean, limit = 20) {
  const query = useQuery<ConnectionOption[]>({
    queryKey: ["connections", "search", term, limit],
    queryFn: ({ signal }) => request<ConnectionOption[]>("/api/connections", { params: { q: term, limit }, signal }),
    enabled,
    staleTime: 60 * 60_000,
  });
  const loading = useDebounced(query.isFetching, SPINNER_DELAY_MS);
  return { ...query, loading };
}

export interface ConnectionsComboboxProps {
  value: ConnectionOption | null;
  onChange: (connection: ConnectionOption | null) => void;
  placeholder?: string;
  className?: string;
  clearable?: boolean;
  data: ConnectionOption[];
  showDetail?: boolean;
  loading: boolean;
  onSearch(txt: string): void;
}

export function ConnectionsCombobox({
  value,
  onChange,
  placeholder = "Any connection…",
  className,
  data: connections,
  clearable = true,
  loading,
  showDetail = true,
  onSearch,
}: ConnectionsComboboxProps) {
  const [search, setSearch] = useState("");
  const debouncedOnSearch = useDebounceFn(onSearch, 250);
  const [open, setOpen] = useState(false);
  const items = useMemo(
    () => (!value || connections.some((c) => c.id === value.id) ? connections : [...connections, value]),
    [connections, value],
  );

  return (
    <Combobox<ConnectionOption>
      items={items}
      value={value}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={onChange}
      inputValue={open ? search : (value?.name ?? "")}
      onInputValueChange={(v) => {
        setSearch(v);
        debouncedOnSearch(v);
      }}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setSearch("");
          debouncedOnSearch("");
        }
      }}
      // The server already matched; filtering again here would hide results it
      // deliberately returned.
      filter={null}
      autoHighlight
      itemToStringLabel={(c) => c.name}
    >
      <ComboboxInput placeholder={placeholder} className={className} showClear={clearable}>
        {loading && (
          <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>No matching connections</ComboboxEmpty>
        <ComboboxList>
          {(c: ConnectionOption) => (
            <ComboboxItem key={c.id} value={c}>
              <span className="min-w-0 flex-1 truncate">
                {c.name}
                {showDetail && (
                  <span className="text-muted-foreground">
                    {" "}
                    ({c.engine}/{c.database})
                  </span>
                )}
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export interface ConnectionPickerProps {
  value: ConnectionOption | null;
  onChange: (connection: ConnectionOption | null) => void;
  placeholder?: string;
  className?: string;
  clearable?: boolean;
  showDetail?: boolean;
}

export function ConnectionPicker(props: ConnectionPickerProps) {
  const [search, setSearch] = useState("");
  const { data: connections = [], loading, isLoading } = useConnectionSearch(search, true);

  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    if (search === "" && !isLoading) setTotal(connections.length);
  }, [search, isLoading, connections]);

  if (total !== null && total <= CONNECTION_PICKER_SELECT_THRESHOLD) {
    return (
      <DataSelect
        items={connections}
        value={props.value}
        onChange={props.onChange}
        getValue={(c) => c.id}
        getLabel={(c) => (
          <>
            {c.name}
            {props.showDetail !== false && (
              <span className="text-muted-foreground">
                {" "}
                ({c.engine}/{c.database})
              </span>
            )}
          </>
        )}
        placeholder={props.placeholder ?? "Any connection…"}
        clearable={props.clearable ?? true}
        className={props.className}
      />
    );
  }

  return <ConnectionsCombobox loading={loading} onSearch={setSearch} data={connections} {...props} />;
}
