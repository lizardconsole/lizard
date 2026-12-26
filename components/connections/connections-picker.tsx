"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Combobox as ComboboxPrimitive } from "@base-ui/react";
import { ChevronDown, Plus, X } from "lucide-react";
import type { DBEngine } from "@/lib/types";
import { useDebounced } from "@/hooks/timer";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { useQueryClient } from "@tanstack/react-query";
import { connectionByNameKey } from "@/lib/query-keys";
import { useConnectionSearch, type ConnectionOption } from "./connection-picker";
import { useConnectionLookup } from "@/components/connections/hooks";
import { EngineIcon } from "@/components/engine-icon";
import { config } from "@/config/client";
import { cn } from "@/lib/utils";

const TRIGGER_CLASS =
  "inline-flex h-full items-center gap-1 rounded-full text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function useRememberConnection() {
  const qc = useQueryClient();
  return (connection: ConnectionOption | undefined) => {
    if (connection) qc.setQueryData(connectionByNameKey(connection.id), connection);
  };
}

interface ConnectionMenuProps {
  value: string | null;
  exclude: string[];
  title: string;
  searchPlaceholder: string;
  triggerClassName: string;
  children: ReactNode;
  onSelect(id: string): void;
}

function ConnectionMenu({ value, exclude, title, searchPlaceholder, triggerClassName, children, onSelect }: ConnectionMenuProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 250);
  const { data: found = [], loading } = useConnectionSearch(debounced, open);
  const remember = useRememberConnection();
  const byId = new Map(found.map((c) => [c.id, c]));
  const ids = found.map((c) => c.id).filter((id) => id !== value && !exclude.includes(id));
  const labelOf = (id: string) => byId.get(id)?.label ?? id;

  return (
    <Combobox<string>
      items={value ? [value, ...ids] : ids}
      value={value}
      itemToStringLabel={labelOf}
      onValueChange={(next) => {
        if (next && next !== value) {
          remember(byId.get(next));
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
          {(id: string) => (
            <ComboboxItem key={id} value={id}>
              <span className="min-w-0 flex-1 truncate">{labelOf(id)}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

interface ConnectionChipProps {
  id: string;
  label: string;
  engine: DBEngine | undefined;
  missing: boolean;
  others: string[];
  removable: boolean;
  onSelect(id: string): void;
  onRemove(): void;
}

function ConnectionChip({ id, label, engine, missing, others, removable, onSelect, onRemove }: ConnectionChipProps) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full border",
        missing ? "border-destructive/50 bg-destructive/10 text-destructive line-through" : "border-primary/40 bg-primary/10 text-primary",
      )}
    >
      <ConnectionMenu
        value={id}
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
        {label}
        <ChevronDown className="size-3 text-primary/60" />
      </ConnectionMenu>
      {removable && (
        <button
          type="button"
          aria-label={`Remove ${label}`}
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
    onChange([first[0].id]);
  }, [needsDefault, first]);

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {value.map((id, i) => (
        <ConnectionChip
          key={id}
          id={id}
          label={byName.get(id)?.label ?? id}
          engine={byName.get(id)?.engine}
          missing={!pending && !byName.has(id)}
          others={value.filter((other) => other !== id)}
          removable={value.length > 1}
          onSelect={(next) => onChange(value.map((other, j) => (j === i ? next : other)))}
          onRemove={() => onChange(value.filter((_, j) => j !== i))}
        />
      ))}
      {value.length < max && (
        <span className="inline-flex h-6 items-center rounded-full border border-dashed border-border">
          <ConnectionMenu
            value={null}
            exclude={value}
            title="Add a connection"
            searchPlaceholder="Search connections…"
            triggerClassName="px-2 text-muted-foreground hover:text-foreground"
            onSelect={(id) => onChange([...value, id])}
          >
            <Plus className="size-3" />
            {value.length ? "Add" : placeholder}
          </ConnectionMenu>
        </span>
      )}
    </div>
  );
}
