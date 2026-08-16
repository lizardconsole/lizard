"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { cn } from "@/lib/utils";

const FILTER_THRESHOLD = 8;

export interface SchemaScopePickerProps {
  connectionName: string;
  value: string[];
  onChange: (next: string[]) => void;
  className?: string;
}

export function SchemaScopePicker({ connectionName, value, onChange, className }: SchemaScopePickerProps) {
  const { schemas, isLoading } = useConnectionSchemas(connectionName);
  const [search, setSearch] = useState("");

  // Nothing to narrow down to — most postgres connections only have
  // "public". Checked once loading settles rather than up front, so the
  // common case doesn't flash a picker in and immediately hide it.
  if (!isLoading && schemas.length <= 1) return null;
  if (isLoading) return null;

  const toggle = (s: string) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);

  const q = search.trim().toLowerCase();
  const shown = q ? schemas.filter((s) => s.toLowerCase().includes(q)) : schemas;

  return (
    <div className={cn("space-y-1", className)}>
      {schemas.length > FILTER_THRESHOLD && (
        <InputGroup className="h-7 shadow-none">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder={`Filter ${schemas.length} schemas…`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="text-[12px]"
          />
        </InputGroup>
      )}
      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto scrollbar-thin">
        {shown.map((s) => (
          <Chip key={s} active={value.includes(s)} onClick={() => toggle(s)}>
            {s}
          </Chip>
        ))}
        {shown.length === 0 && (
          <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            No schemas match
          </p>
        )}
      </div>
    </div>
  );
}
