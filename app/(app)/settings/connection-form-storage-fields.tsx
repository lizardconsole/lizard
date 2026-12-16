"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { hasHeaderRow, LAKE_LAYOUTS, type LakeLayout } from "@/lib/connection-files";
import { STORAGE_FORMATS, isLakeFormat, type StorageFormatId } from "@/lib/storage-formats";
import { joinLocation } from "@/lib/data-storage/location-rules";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrentLocation, withSearchParam } from "@/hooks/redirect";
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

const LAYOUT_TONES: Record<LakeLayout, { trigger: string; dot: string }> = {
  flat: {
    trigger: "data-active:bg-sky-500/15 data-active:text-sky-700 dark:data-active:bg-sky-400/20 dark:data-active:text-sky-300",
    dot: "bg-sky-500",
  },
  recursive: {
    trigger: "data-active:bg-violet-500/15 data-active:text-violet-700 dark:data-active:bg-violet-400/20 dark:data-active:text-violet-300",
    dot: "bg-violet-500",
  },
  hive: {
    trigger: "data-active:bg-amber-500/15 data-active:text-amber-700 dark:data-active:bg-amber-400/20 dark:data-active:text-amber-300",
    dot: "bg-amber-500",
  },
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
  const location = useCurrentLocation();
  const { storage, path } = storagePath(form.host);
  const target = { format, storage, path, headerRow: form.headerRow, layout: form.layout };
  const createHref = withSearchParam("/settings/storage/create", "redirect", location);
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
      {selected && (
        <p className="text-[12px] text-muted-foreground truncate">
          Reads <code className="code">{joinLocation(selected.location, path)}</code>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href={createHref} className="text-[12px] inline-flex items-center gap-1 text-muted-foreground hover:underline">
          <Plus className="size-3" /> Add storage
        </Link>
        {format === "duckdb" && hasHeaderRow(path) && (
          <HeaderRowInput
            id={`${id}-header-row`}
            value={form.headerRow}
            onChange={(headerRow) => setStorageTarget({ ...target, headerRow })}
          />
        )}
        {lake && (
          <div className="flex items-center gap-2">
            <span className="text-[13px] text-muted-foreground">Layout</span>
            <Tabs value={form.layout} onValueChange={(value) => setStorageTarget({ ...target, layout: value as LakeLayout })}>
              <TabsList size="sm" aria-label="Table layout">
                {LAKE_LAYOUTS.map((layout) => (
                  <TabsTrigger key={layout} value={layout} className={LAYOUT_TONES[layout].trigger}>
                    <span className={`size-1.5 rounded-full ${LAYOUT_TONES[layout].dot}`} />
                    {LAYOUT_LABELS[layout]}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        )}
      </div>
      {lake && <p className="text-[12px] text-muted-foreground">{LAYOUT_HINTS[form.layout]}</p>}
    </div>
  );
}
