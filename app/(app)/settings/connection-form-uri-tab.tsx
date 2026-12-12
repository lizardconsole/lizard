"use client";

import { type ChangeEvent, type Dispatch, type SetStateAction } from "react";
import { Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { FormState } from "./connection-form-state";
import { connectionKind, connectionKindInfo } from "@/lib/connection-kinds";
import { NO_AUTOFILL } from "./no-autofill";
import { storageConnectionFormat } from "@/lib/connection-files";
import { parseConnectionUri } from "@/lib/parse-uri";
import { fileTypeLabels } from "@/lib/file-types";

export interface UriTabFieldsProps {
  id: string;
  form: FormState;
  setForm: Dispatch<SetStateAction<FormState>>;
  onLabelChange(e: ChangeEvent<HTMLInputElement>): void;
  onNameChange(e: ChangeEvent<HTMLInputElement>): void;
  uri: string;
  uriMsg: string | null;
  applyUri(raw: string): void;
  uriAccess: "readwrite" | "readonly";
  setUriAccess: Dispatch<SetStateAction<"readwrite" | "readonly">>;
}

export function UriTabFields({
  id,
  form,
  setForm,
  onLabelChange,
  onNameChange,
  uri,
  uriMsg,
  applyUri,
  uriAccess,
  setUriAccess,
}: UriTabFieldsProps) {
  const isDelta = storageConnectionFormat(parseConnectionUri(uri)?.host ?? form.host) === "delta";
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 sm:grid-cols-[55%_45%] gap-3">
        <div>
          <label className="label" htmlFor={`${id}-uri-label`}>
            Label (display name, defaults to the identifier)
          </label>
          <Input id={`${id}-uri-label`} value={form.label} onChange={onLabelChange} placeholder="Users Service" className="w-full" />
        </div>
        <div>
          <label className="label" htmlFor={`${id}-uri-name`}>
            Name (identifier, e.g. users_service)
          </label>
          <Input
            id={`${id}-uri-name`}
            value={form.name}
            onChange={onNameChange}
            placeholder="users_service"
            className="w-full"
            {...NO_AUTOFILL}
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor={`${id}-uri`}>
          Connection URI
        </label>
        <Input
          id={`${id}-uri`}
          className="code"
          placeholder={connectionKindInfo(connectionKind(form.engine, form.host)).example}
          value={uri}
          onChange={(e) => applyUri(e.target.value)}
          {...NO_AUTOFILL}
        />
        {uriMsg && (
          <p
            className="text-[12px] mt-1 flex items-center gap-1"
            style={{
              color: uriMsg.startsWith("Parsed") ? "var(--success)" : "var(--warning)",
            }}
          >
            {uriMsg.startsWith("Parsed") && <Check className="size-3.5" />}
            {uriMsg}
          </p>
        )}
      </div>
      {form.engine === "duckdb" ? (
        <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          Storage connections are read-only, and credentials come from the storage named in the URI.{" "}
          {isDelta ? (
            <>
              Every folder with a <code>_delta_log</code> under the path becomes a table.
            </>
          ) : (
            <>
              {fileTypeLabels((t) => t.reader === "view")} files are read in place (<code>*</code> matches many{" "}
              {fileTypeLabels((t) => !!t.glob)} files as one table); {fileTypeLabels((t) => t.reader === "copy")} files are copied
              into Lizard&apos;s cache; {fileTypeLabels((t) => t.reader === "attach")} files are opened read-only.{" "}
              {fileTypeLabels((t) => !!t.compressible)} files can also be <code>.gz</code> or <code>.zst</code>.
            </>
          )}
        </p>
      ) : (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="label">Access</label>
          <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer">
            <Switch checked={uriAccess === "readwrite"} onCheckedChange={(checked) => setUriAccess(checked ? "readwrite" : "readonly")} />
            {uriAccess === "readwrite" ? "Read-write" : "Read-only"}
          </label>
          <p className="text-[12px] mt-1" style={{ color: "var(--muted-foreground)" }}>
            {uriAccess === "readonly"
              ? "Saved without write credentials — this connection can only be browsed, not edited."
              : "The URI's credentials are used for both reading and writing."}
          </p>
        </div>
        <div>
          <label className="label" htmlFor={`${id}-ssl`}>
            SSL
          </label>
          <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer">
            <Switch id={`${id}-ssl`} checked={form.ssl} onCheckedChange={(checked) => setForm((f) => ({ ...f, ssl: checked }))} />
            {form.ssl ? "Enabled" : "Disabled"}
          </label>
          <p className="text-[12px] mt-1" style={{ color: "var(--muted-foreground)" }}>
            Not sure how to add SSL to the URI itself? Toggle this instead of appending{" "}
            {form.engine === "mongo" ? "?ssl=true" : "?sslmode=require"} yourself.
          </p>
        </div>
      </div>
      )}
    </div>
  );
}
