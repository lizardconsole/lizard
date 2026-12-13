"use client";

import Link from "next/link";
import { AlertTriangle, Plus } from "lucide-react";
import { hasHeaderRow } from "@/lib/connection-files";
import { STORAGE_FORMATS, isLakeFormat, type StorageFormatId } from "@/lib/storage-formats";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { useCurrentLocation, withSearchParam } from "@/hooks/redirect";
import type { FormState, StorageTarget } from "./connection-form-state";
import { useStorages } from "./storage/use-storages";
import { NO_AUTOFILL } from "./no-autofill";
import { HeaderRowInput } from "./header-row-input";

export interface StorageFieldsProps {
  id: string;
  form: FormState;
  format: StorageFormatId;
  setStorageTarget(target: StorageTarget): void;
  savedHiveLayout: boolean;
}

interface StoragePath {
  storage: string;
  path: string;
}

function storagePath(host: string): StoragePath {
  const url = URL.parse(host);
  if (!url) return { storage: "", path: "" };
  return { storage: url.host, path: decodeURIComponent(url.pathname.replace(/^\/+/, "")) };
}

export function StorageFields({ id, form, format, setStorageTarget, savedHiveLayout }: StorageFieldsProps) {
  const { data: storages = [] } = useStorages();
  const location = useCurrentLocation();
  const { storage, path } = storagePath(form.host);
  const target = { format, storage, path, headerRow: form.headerRow, hiveLayout: form.hiveLayout };
  const createHref = withSearchParam("/settings/storage/create", "redirect", location);
  const lake = isLakeFormat(format);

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
          <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
            <Checkbox
              checked={form.hiveLayout}
              onCheckedChange={(checked) => setStorageTarget({ ...target, hiveLayout: checked === true })}
            />
            Hive layout: first-level folders are schemas (sales/orders → sales.orders)
          </label>
        )}
      </div>
      {lake && !form.hiveLayout && savedHiveLayout && (
        <p className="flex items-start gap-1.5 text-[12px] text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-3.5 shrink-0 mt-px" />
          Turning Hive layout off removes the tables in subfolders (like sales.orders) from this connection. Saved views, dashboards,
          relationships and table settings that use them will stop working.
        </p>
      )}
      {lake && !form.hiveLayout && !savedHiveLayout && (
        <p className="text-[12px] text-muted-foreground">
          Only tables directly in this folder load. Tables in subfolders need Hive layout.
        </p>
      )}
    </div>
  );
}
