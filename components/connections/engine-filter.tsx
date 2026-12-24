"use client";

import { z } from "zod";
import { DB_ENGINES, type DBEngine } from "@/lib/types";
import { DataSelect } from "@/components/ui/data-select";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { cn } from "@/lib/utils";

export const engineParamSchema = z
  .enum(DB_ENGINES as [DBEngine, ...DBEngine[]])
  .nullable()
  .catch(null);

interface EngineFilterProps {
  value: DBEngine | null;
  onChange(engine: DBEngine | null): void;
  className?: string;
}

export function EngineFilter({ value, onChange, className }: EngineFilterProps) {
  return (
    <DataSelect
      items={DB_ENGINES}
      value={value}
      onChange={onChange}
      getValue={(engine) => engine}
      getLabel={(engine) => (
        <>
          <EngineIcon engine={engine} className="size-4" />
          {ENGINE_LABELS[engine]}
        </>
      )}
      clearable
      clearLabel="All engines"
      className={cn("w-40 shrink-0 bg-card", className)}
    />
  );
}
