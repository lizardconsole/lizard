"use client";

import { hasHeaderRow, LAKE_LAYOUTS, type LakeLayout } from "@/lib/connection-files";
import { STORAGE_FORMATS, isLakeFormat, type StorageFormatId } from "@/lib/storage-formats";
import { joinLocation } from "@/lib/data-storage/location-rules";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { FormState, StorageTarget } from "./connection-form-state";
import { useStorages } from "./storage/hooks";
import { NO_AUTOFILL } from "./no-autofill";
import { HeaderRowInput } from "./header-row-input";

export interface StorageFieldsProps {
  id: string;
  form: FormState;
  format: StorageFormatId;
  setStorageTarget(target: StorageTarget): void;
}

const LAYOUT_LABELS: Record<LakeLayout, string> = {
  flat: "Flat",
  recursive: "Recursive",
  hive: "Hive",
};

const LAYOUT_HINTS: Record<LakeLayout, string> = {
  flat: "Only tables directly in this folder load.",
  recursive: "Tables in subfolders also load into one schema, folder names joined by _ (sales/orders → sales_orders).",
  hive: "Folders become schemas (sales/orders → sales.orders).",
};

interface StoragePath {
  storage: string;
  path: string;
}

function storagePath(host: string): StoragePath {
  const url = URL.parse(host);
  if (!url) return { storage: "", path: "" };
  return { storage: url.host, path: decodeURIComponent(url.pathname.slice(1)) };
}

export function StorageFields({ id, form, format, setStorageTarget }: StorageFieldsProps) {
  const { data: storages = [] } = useStorages();
  const { storage, path } = storagePath(form.host);
  const target = { format, storage, path, headerRow: form.headerRow, layout: form.layout };
  const lake = isLakeFormat(format);
  const selected = storages.find((s) => s.name === storage);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-[16rem_1fr] gap-3">
        <div>
          <span className="label">Storage</span>
          <DataSelect
            items={storages.map((s) => s.name)}
            value={storage || null}
            onChange={(name) => name && setStorageTarget({ ...target, storage: name })}
            getValue={(name) => name}
            getLabel={(name) => storages.find((s) => s.name === name)?.label || name}
            placeholder="Pick a storage"
            className="w-full"
          />
        </div>
        <div>
          <label className="label" htmlFor={`${id}-storage-path`}>
            Path in the storage
          </label>
          <Input
            id={`${id}-storage-path`}
            className="code"
            value={path}
            onChange={(e) => setStorageTarget({ ...target, path: e.target.value })}
            placeholder={STORAGE_FORMATS[format].pathPlaceholder}
            {...NO_AUTOFILL}
          />
        </div>
      </div>
      {(lake || selected) && (
        <div className="grid grid-cols-1 sm:grid-cols-[16rem_1fr] items-center gap-3">
          <div>
            {lake && (
              <div className="flex items-center gap-2">
                <span className="text-[13px] text-muted-foreground">Layout</span>
                <Tabs value={form.layout} onValueChange={(value) => setStorageTarget({ ...target, layout: value as LakeLayout })}>
                  <TabsList size="sm" aria-label="Table layout">
                    {LAKE_LAYOUTS.map((layout) => (
                      <Tooltip key={layout}>
                        <TooltipTrigger delay={500} render={<TabsTrigger value={layout} />}>
                          {LAYOUT_LABELS[layout]}
                        </TooltipTrigger>
                        <TooltipContent>{LAYOUT_HINTS[layout]}</TooltipContent>
                      </Tooltip>
                    ))}
                  </TabsList>
                </Tabs>
              </div>
            )}
          </div>
          <div>
            {selected && (
              <p className="text-[12px] text-muted-foreground truncate">
                Reads <code className="code">{joinLocation(selected.location, path)}</code>
              </p>
            )}
          </div>
        </div>
      )}
      {format === "duckdb" && hasHeaderRow(path) && (
        <HeaderRowInput
          id={`${id}-header-row`}
          value={form.headerRow}
          onChange={(headerRow) => setStorageTarget({ ...target, headerRow })}
        />
      )}
    </div>
  );
}
