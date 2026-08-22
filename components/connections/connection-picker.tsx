"use client";

import { useConnections, type ConnectionOption } from "@/components/connections/use-connections";
import { DataSelect } from "@/components/ui/data-select";
import { CONNECTION_PICKER_SELECT_THRESHOLD, DEFAULT_CONNECTION_PAGE } from "@/config";
import { useDebounced } from "@/hooks/use-debounced";
import { useDebounceFn } from "@/hooks/use-debounce-fn";
import { useEffect, useMemo, useState } from "react";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "../ui/combobox";
import { Loader2 } from "lucide-react";

export type { ConnectionOption };

const SPINNER_DELAY_MS = 250;

export function useConnectionSearch(term: string, enabled: boolean, limit = DEFAULT_CONNECTION_PAGE) {
  const query = useConnections({ term, limit, enabled });
  const loading = useDebounced(query.isFetching, SPINNER_DELAY_MS);
  return { ...query, loading };
}

// Stacked, not inline: the popup is only as wide as its anchor, so the parens
// form cropped mid-word.
function ConnectionLabel({ connection, showDetail }: { connection: ConnectionOption; showDetail: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col items-start">
      <span className="w-full truncate">{connection.name}</span>
      {showDetail && (
        <span className="w-full truncate text-[11px] text-muted-foreground">
          {connection.engine}/{connection.database}
        </span>
      )}
    </span>
  );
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
              <ConnectionLabel connection={c} showDetail={showDetail} />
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
  clearLabel?: React.ReactNode;
  className?: string;
  clearable?: boolean;
  showDetail?: boolean;
  excludeIds?: ReadonlySet<string>;
}

export function ConnectionPicker({ excludeIds, ...props }: ConnectionPickerProps) {
  const [search, setSearch] = useState("");
  const { data: connections = [], loading, isLoading } = useConnectionSearch(search, true);

  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    if (search === "" && !isLoading) setTotal(connections.length);
  }, [search, isLoading, connections]);

  const selectedId = props.value?.id;
  const items = useMemo(() => {
    if (!excludeIds?.size) return connections;
    return connections.filter((c) => c.id === selectedId || !excludeIds.has(c.id));
  }, [connections, excludeIds, selectedId]);

  if (total !== null && total <= CONNECTION_PICKER_SELECT_THRESHOLD) {
    return (
      <DataSelect
        items={items}
        value={props.value}
        onChange={props.onChange}
        getValue={(c) => c.id}
        getLabel={(c) => <ConnectionLabel connection={c} showDetail={props.showDetail !== false} />}
        getTriggerLabel={(c) => c.name}
        placeholder={props.placeholder ?? "Any connection…"}
        clearable={props.clearable ?? true}
        clearLabel={props.clearLabel ?? props.placeholder ?? "Any connection…"}
        className={props.className}
        disabled={items.length === 0}
      />
    );
  }

  return <ConnectionsCombobox loading={loading} onSearch={setSearch} data={items} {...props} />;
}
