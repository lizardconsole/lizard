"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { FileSpreadsheet, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CONNECTION_FILE_ACCEPT, CONNECTION_FILE_EXTENSIONS } from "@/lib/connection-files";
import { cn } from "@/lib/utils";
import type { FormState } from "./connection-form-state";
import type { ConnectionFileUpload } from "./use-connection-file-upload";

export interface FileTabFieldsProps {
  id: string;
  form: FormState;
  onLabelChange(e: ChangeEvent<HTMLInputElement>): void;
  onNameChange(e: ChangeEvent<HTMLInputElement>): void;
  fileUpload: ConnectionFileUpload;
}

interface UploadedFileRowProps {
  name: string;
  detail: string;
  onRemove(): void;
  removeLabel: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function UploadedFileRow({ name, detail, onRemove, removeLabel }: UploadedFileRowProps) {
  return (
    <div className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
      <FileSpreadsheet className="size-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium" title={name}>
          {name}
        </div>
        <div className="truncate text-[12px] text-muted-foreground" title={detail}>
          {detail}
        </div>
      </div>
      <Button type="button" variant="ghost" size="icon-sm" title={removeLabel} aria-label={removeLabel} onClick={onRemove}>
        <X />
      </Button>
    </div>
  );
}

export function FileTabFields({ id, form, onLabelChange, onNameChange, fileUpload }: FileTabFieldsProps) {
  const input = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const { uploaded, uploading, progress, error, upload, cancel, clear } = fileUpload;

  function pick(file: File | undefined) {
    if (file) upload(file);
  }

  return (
    <div className="flex flex-col gap-4">
      {uploading ? (
        <div className="flex flex-col gap-2 rounded-lg border px-3 py-2.5">
          <UploadedFileRow
            name={uploading.name}
            detail={`Uploading… ${Math.round(progress * 100)}% of ${formatBytes(uploading.size)}`}
            onRemove={cancel}
            removeLabel="Cancel upload"
          />
          <div className="h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
      ) : uploaded ? (
        <UploadedFileRow
          name={uploaded.filename}
          detail={`${formatBytes(uploaded.size)} · stored as ${uploaded.key}`}
          onRemove={clear}
          removeLabel="Remove file"
        />
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDropping(false);
            pick(e.dataTransfer.files[0]);
          }}
          className={cn(
            "flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-10 text-center transition-colors hover:border-ring/60",
            dropping && "border-primary bg-primary/5",
          )}
        >
          <Upload className="size-6 text-muted-foreground" />
          <span className="text-[13px] font-medium">Drop a file here, or click to browse</span>
          <span className="text-[12px] text-muted-foreground">{CONNECTION_FILE_EXTENSIONS.map((e) => `.${e}`).join(", ")}</span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept={CONNECTION_FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          pick(file);
        }}
      />
      {error && (
        <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}

      {uploaded && (
        <div className="grid grid-cols-1 sm:grid-cols-[55%_45%] gap-3">
          <div>
            <label className="label" htmlFor={`${id}-file-label`}>
              Label (display name, defaults to the file name)
            </label>
            <Input id={`${id}-file-label`} value={form.label} onChange={onLabelChange} placeholder="Sales Report" className="w-full" />
          </div>
          <div>
            <label className="label" htmlFor={`${id}-file-name`}>
              Name (identifier, e.g. sales_report)
            </label>
            <Input id={`${id}-file-name`} value={form.name} onChange={onNameChange} placeholder="sales_report" className="w-full" />
          </div>
        </div>
      )}
    </div>
  );
}
