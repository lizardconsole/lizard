"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { hasHeaderRow, type StorageConnectionFormat } from "@/lib/connection-files";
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
  format: StorageConnectionFormat;
  setStorageTarget(target: StorageTarget): void;
}

interface StoragePath {
  storage: string;
  path: string;
}

const PATH_PLACEHOLDERS: Record<StorageConnectionFormat, string> = {
  delta: "sales",
  duckdb: "orders.xlsx",
};

function storagePath(host: string): StoragePath {
  const url = URL.parse(host);
  if (!url) return { storage: "", path: "" };
  return { storage: url.host, path: decodeURIComponent(url.pathname.replace(/^\/+/, "")) };
}

export function StorageFields({ id, form, format, setStorageTarget }: StorageFieldsProps) {
  const { data: storages = [] } = useStorages();
  const location = useCurrentLocation();
  const { storage, path } = storagePath(form.host);
  const target = { format, storage, path, headerRow: form.headerRow };
  const createHref = withSearchParam("/settings/storage/create", "redirect", location);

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
            placeholder={PATH_PLACEHOLDERS[format]}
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
      </div>
    </div>
  );
}
