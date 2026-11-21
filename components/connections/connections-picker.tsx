"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Combobox as ComboboxPrimitive } from "@base-ui/react";
import { ChevronDown, Plus, X } from "lucide-react";
import type { DbEngine } from "@/lib/types";
import { useDebounced } from "@/hooks/timer";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { useQueryClient } from "@tanstack/react-query";
import { connectionByNameKey } from "@/lib/query-keys";
import { useConnectionSearch, type ConnectionOption } from "./connection-picker";
import { useConnectionLookup } from "@/components/connections/use-connections";
import { EngineIcon } from "@/components/engine-icon";
import { config } from "@/config/client";
import { cn } from "@/lib/utils";

const TRIGGER_CLASS =
  "inline-flex h-full items-center gap-1 rounded-full text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function useConnectionOptions(open: boolean, exclude: string[]) {
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 250);
  const { data: found = [], loading } = useConnectionSearch(debounced, open);
  const items = found.map((c) => c.name).filter((name) => !exclude.includes(name));
  return { found, items, search, setSearch, loading };
}

function useRememberConnection() {
  const qc = useQueryClient();
  return (connection: ConnectionOption | undefined) => {
    if (connection) qc.setQueryData(connectionByNameKey(connection.name), connection);
  };
}

interface ConnectionMenuProps {
  value: string | null;
  exclude: string[];
  title: string;
  searchPlaceholder: string;
  triggerClassName: string;
  children: ReactNode;
  onSelect(name: string): void;
}

function ConnectionMenu({ value, exclude, title, searchPlaceholder, triggerClassName, children, onSelect }: ConnectionMenuProps) {
  const [open, setOpen] = useState(false);
  const { found, items, search, setSearch, loading } = useConnectionOptions(open, exclude);
  const remember = useRememberConnection();

  return (
    <Combobox<string>
      items={value ? [value, ...items.filter((n) => n !== value)] : items}
      value={value}
      onValueChange={(next) => {
        if (next && next !== value) {
          remember(found.find((c) => c.name === next));
          onSelect(next);
        }
        setSearch("");
      }}
      inputValue={search}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={setOpen}
      filter={null}
      autoHighlight
    >
      <ComboboxPrimitive.Trigger title={title} className={cn(TRIGGER_CLASS, triggerClassName)}>
        {children}
      </ComboboxPrimitive.Trigger>
      <ComboboxContent align="start" className="w-60">
        <ComboboxInput
          placeholder={searchPlaceholder}
          showTrigger={false}
          className="mx-1.5! mt-1.5! h-7! w-[calc(100%-0.75rem)] [&_input]:h-7 [&_input]:text-xs"
        />
        <ComboboxEmpty className="py-2 text-xs">{loading ? "Searching…" : "No matching connections"}</ComboboxEmpty>
        <ComboboxList>
          {(name: string) => (
            <ComboboxItem key={name} value={name}>
              <span className="min-w-0 flex-1 truncate">{name}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

interface ConnectionChipProps {
  name: string;
  engine: DbEngine | undefined;
  missing: boolean;
  others: string[];
  removable: boolean;
  onSelect(name: string): void;
  onRemove(): void;
}

function ConnectionChip({ name, engine, missing, others, removable, onSelect, onRemove }: ConnectionChipProps) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full border",
        missing ? "border-destructive/50 bg-destructive/10 text-destructive line-through" : "border-primary/40 bg-primary/10 text-primary",
      )}
    >
      <ConnectionMenu
        value={name}
        exclude={others}
        title={missing ? "Connection not found or not accessible — click to switch" : "Switch connection"}
        searchPlaceholder="Switch to…"
        triggerClassName={cn("pl-2.5", removable ? "pr-0.5" : "pr-2")}
        onSelect={onSelect}
      >
        {engine ? (
          <EngineIcon engine={engine} className="size-3" />
        ) : (
          <span className="size-3 shrink-0 rounded-full bg-current opacity-20" />
        )}
        {name}
        <ChevronDown className="size-3 text-primary/60" />
      </ConnectionMenu>
      {removable && (
        <button
          type="button"
          aria-label={`Remove ${name}`}
          onClick={onRemove}
          className="mr-1 inline-flex size-4 items-center justify-center rounded-full opacity-60 hover:bg-primary/15 hover:opacity-100"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}

export interface ConnectionsPickerProps {
  value: string[];
  onChange(next: string[]): void;
  max?: number;
  placeholder?: string;
  autoSelectFirst?: boolean;
  className?: string;
}

export function ConnectionsPicker({
  value,
  onChange,
  max = config.LLM_MAX_SCOPE_CONNECTIONS,
  placeholder = "Add a connection",
  autoSelectFirst = false,
  className,
}: ConnectionsPickerProps) {
  const { byName, pending } = useConnectionLookup(value);
  const needsDefault = autoSelectFirst && value.length === 0;
  const { data: first = [] } = useConnectionSearch("", needsDefault);
  const remember = useRememberConnection();

  const defaulted = useRef(false);
  useEffect(() => {
    if (!needsDefault || defaulted.current || !first[0]) return;
    defaulted.current = true;
    remember(first[0]);
    onChange([first[0].name]);
  }, [needsDefault, first]);

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {value.map((name, i) => (
        <ConnectionChip
          key={name}
          name={name}
          engine={byName.get(name)?.engine}
          missing={!pending && !byName.has(name)}
          others={value.filter((n) => n !== name)}
          removable={value.length > 1}
          onSelect={(next) => onChange(value.map((n, j) => (j === i ? next : n)))}
          onRemove={() => onChange(value.filter((_, j) => j !== i))}
        />
      ))}
      {value.length < max && (
        <span className="inline-flex h-6 items-center rounded-full border border-dashed" style={{ borderColor: "var(--border)" }}>
          <ConnectionMenu
            value={null}
            exclude={value}
            title="Add a connection"
            searchPlaceholder="Search connections…"
            triggerClassName="px-2 text-muted-foreground hover:text-foreground"
            onSelect={(name) => onChange([...value, name])}
          >
            <Plus className="size-3" />
            {value.length ? "Add" : placeholder}
          </ConnectionMenu>
        </span>
      )}
    </div>
  );
}
