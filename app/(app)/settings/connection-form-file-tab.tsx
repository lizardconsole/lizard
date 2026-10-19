"use client";

import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { FileSpreadsheet, RefreshCw, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { CONNECTION_FILE_ACCEPT, CONNECTION_FILE_EXTENSIONS, connectionFileExtension, hasHeaderRow } from "@/lib/connection-files";
import { cn } from "@/lib/utils";
import type { CurrentConnectionFile, FormState } from "./connection-form-state";
import type { ConnectionFileUpload } from "./use-connection-file-upload";

export interface FileTabFieldsProps {
  id: string;
  form: FormState;
  onLabelChange(e: ChangeEvent<HTMLInputElement>): void;
  onNameChange(e: ChangeEvent<HTMLInputElement>): void;
  onHeaderChange(header: boolean): void;
  fileUpload: ConnectionFileUpload;
  currentFile: CurrentConnectionFile | null;
}

interface UploadedFileRowProps {
  name: string;
  detail: string;
  action: ReactNode;
}

interface FileDropZoneProps {
  dropping: boolean;
  onDropping(dropping: boolean): void;
  onPick(file: File | undefined): void;
  onBrowse(): void;
  className?: string;
  children: ReactNode;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function FileDropZone({ dropping, onDropping, onPick, onBrowse, className, children }: FileDropZoneProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onBrowse}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onBrowse();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDropping(true);
      }}
      onDragLeave={() => onDropping(false)}
      onDrop={(e) => {
        e.preventDefault();
        onDropping(false);
        onPick(e.dataTransfer.files[0]);
      }}
      className={cn("rounded-lg border transition-colors hover:border-ring/60", dropping && "border-primary bg-primary/5", className)}
    >
      {children}
    </div>
  );
}

function UploadedFileRow({ name, detail, action }: UploadedFileRowProps) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <FileSpreadsheet className="size-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium" title={name}>
          {name}
        </div>
        <div className="truncate text-[12px] text-muted-foreground" title={detail}>
          {detail}
        </div>
      </div>
      {action}
    </div>
  );
}

interface RemoveButtonProps {
  label: string;
  onClick(): void;
}

function RemoveButton({ label, onClick }: RemoveButtonProps) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" title={label} aria-label={label} onClick={onClick}>
      <X />
    </Button>
  );
}

export function FileTabFields({ id, form, onLabelChange, onNameChange, onHeaderChange, fileUpload, currentFile }: FileTabFieldsProps) {
  const input = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const { uploaded, uploading, progress, error, upload, cancel, clear } = fileUpload;

  function pick(file: File | undefined) {
    if (file) upload(file);
  }

  function browse() {
    input.current?.click();
  }

  const requiredExtension = currentFile && connectionFileExtension(currentFile.key);
  const accept = requiredExtension ? `.${requiredExtension}` : CONNECTION_FILE_ACCEPT;
  const fileKey = uploaded?.key ?? currentFile?.key;

  return (
    <div className="flex flex-col gap-4">
      {uploading ? (
        <div className="flex flex-col gap-2 rounded-lg border pb-2.5">
          <UploadedFileRow
            name={uploading.name}
            detail={`Uploading… ${Math.round(progress * 100)}% of ${formatBytes(uploading.size)}`}
            action={<RemoveButton label="Cancel upload" onClick={cancel} />}
          />
          <div className="mx-3 h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
      ) : uploaded ? (
        <div className="rounded-lg border">
          <UploadedFileRow
            name={uploaded.filename}
            detail={
              currentFile
                ? `${formatBytes(uploaded.size)} · replaces ${currentFile.filename} when you save`
                : `${formatBytes(uploaded.size)} · stored as ${uploaded.key}`
            }
            action={<RemoveButton label={currentFile ? "Keep the current file" : "Remove file"} onClick={clear} />}
          />
        </div>
      ) : currentFile ? (
        <FileDropZone dropping={dropping} onDropping={setDropping} onPick={pick} onBrowse={browse}>
          <UploadedFileRow
            name={currentFile.filename}
            detail={`Stored as ${currentFile.key} · drop an updated .${requiredExtension} file to replace it`}
            action={
              <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-primary">
                <RefreshCw className="size-3.5" /> Replace…
              </span>
            }
          />
        </FileDropZone>
      ) : (
        <FileDropZone
          dropping={dropping}
          onDropping={setDropping}
          onPick={pick}
          onBrowse={browse}
          className="flex flex-col items-center justify-center gap-2 border-dashed px-4 py-10 text-center"
        >
          <Upload className="size-6 text-muted-foreground" />
          <span className="text-[13px] font-medium">Drop a file here, or click to browse</span>
          <span className="text-[12px] text-muted-foreground">{CONNECTION_FILE_EXTENSIONS.map((e) => `.${e}`).join(", ")}</span>
        </FileDropZone>
      )}
      <input
        ref={input}
        type="file"
        accept={accept}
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

      {(uploaded || currentFile) && (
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

      {fileKey && hasHeaderRow(fileKey) && (
        <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
          <Checkbox checked={form.header} onCheckedChange={(checked) => onHeaderChange(checked === true)} />
          First row contains column names
        </label>
      )}
      {fileKey && hasHeaderRow(fileKey) && currentFile && form.header !== currentFile.header && (
        <p className="text-[12px] text-muted-foreground">
          Changing this renames the columns, so column settings, relationships and saved queries that use the current names will need
          updating.
        </p>
      )}
    </div>
  );
}
