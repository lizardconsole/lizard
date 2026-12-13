"use client";

import { useState } from "react";
import { marked } from "marked";
import { RefreshCw, X } from "lucide-react";
import { toInputValue } from "./row-editor-value";
import { ChipInput } from "./chip-input";
import { ReferenceInput } from "./reference-input";
import { AutocompleteInput } from "./autocomplete-input";
import { AvatarCell } from "./avatar-cell";
import { MediaPreview, type MediaKind } from "./media-preview";
import { RedactedValue } from "./redacted-value";
import { RedactedInput } from "./redacted-input";
import { TagInput } from "./tag-input";
import type { ColumnMeta, TableMeta } from "./use-table-meta";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { NumberInput } from "@/components/ui/number-input";
import { ToggleInput } from "@/components/ui/toggle-input";
import { Textarea } from "@/components/ui/textarea";
import { JsonEditor } from "@/components/ui/sql-editor";
import { DataSelect } from "@/components/ui/data-select";
import { Rating } from "@/components/ui/rating";
import { getCurrencySymbol, getLocalCurrency, WIDE_WIDGETS, type Widget } from "@/lib/data/widgets";
import { tzOptions } from "@/lib/data/timezones";

const INPUT_TYPES: Partial<Record<Widget, string>> = { date: "date", datetime: "datetime-local", email: "email", url: "url" };
const INPUT_PLACEHOLDERS: Partial<Record<Widget, string>> = { email: "user@example.com", url: "https://" };

export interface RowEditorFieldProps {
  meta: TableMeta;
  cm: ColumnMeta;
  row: Record<string, unknown> | null;
  value: string | string[];
  fieldId: string;
  error: string | undefined;
  onChange(value: string | string[]): void;
  onJsonChange(raw: string): void;
}

interface MarkdownInputProps {
  id: string;
  name: string;
  value: string;
  onChange(value: string): void;
}

function MarkdownInput({ id, name, value, onChange }: MarkdownInputProps) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="space-y-1.5 w-full">
      <div className="flex items-center justify-between border-b pb-1 mb-1">
        <span className="text-[10px] text-muted-foreground uppercase font-semibold">Markdown</span>
        <Button type="button" variant="secondary" size="xs" onClick={() => setPreview((p) => !p)}>
          {preview ? "Edit" : "Preview"}
        </Button>
      </div>
      {preview ? (
        <div
          className="p-2.5 rounded-lg border bg-muted/30 max-h-48 overflow-y-auto"
          style={{ fontSize: "13px" }}
          dangerouslySetInnerHTML={{ __html: String(marked.parse(value || "", { async: false })) }}
        />
      ) : (
        <Textarea
          id={id}
          name={name}
          rows={4}
          placeholder="Type markdown here..."
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

function FieldInput({ meta, cm, row, value, fieldId, onChange, onJsonChange }: RowEditorFieldProps) {
  const name = cm.col.name;
  const v = typeof value === "string" ? value : "";
  const column = { connection: meta.connection, schema: meta.resolvedSchema, table: meta.table.name, column: name };

  if (cm.readonly) {
    return (
      <div className="code flex h-8 w-full items-center rounded-full border border-input bg-card px-3 py-1 text-sm opacity-60">
        {cm.redacted ? <RedactedValue value={row?.[name]} /> : row ? toInputValue(cm, row[name]) || "∅" : "(assigned by database)"}
      </div>
    );
  }
  if (cm.ref) return <ReferenceInput cm={cm} value={v} onChange={onChange} />;
  if (cm.widget === "select" && cm.options) {
    return (
      <DataSelect
        items={cm.options}
        value={v || null}
        onChange={(o) => onChange(o ?? "")}
        getValue={(o) => o}
        getLabel={(o) => cm.optionLabels?.[o] ?? o}
        clearable
        clearLabel={cm.col.nullable ? "∅ null" : "— pick —"}
        className="w-full"
      />
    );
  }
  if (cm.widget === "toggle") {
    return (
      <ToggleInput
        value={v === "true" ? true : v === "false" ? false : null}
        onChange={(next) => onChange(next === null ? "" : String(next))}
        clearable={cm.col.nullable}
        clearLabel="∅ null"
        className="w-full"
      />
    );
  }
  if (cm.widget === "array") return <ChipInput value={v} name={name} id={fieldId} onChange={onChange} />;
  if (cm.widget === "uuid") {
    return (
      <InputGroup>
        <InputGroupInput
          id={fieldId}
          name={name}
          className="code"
          value={v}
          placeholder="uuid"
          onChange={(e) => onChange(e.target.value)}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            variant="ghost"
            title="Generate a random UUID"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => onChange(crypto.randomUUID())}
          >
            <RefreshCw className="size-3" />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    );
  }
  if (cm.widget === "bytea") {
    return (
      <div className="code flex h-8 w-full items-center rounded-full border border-input bg-card px-3 py-1 text-sm opacity-70">
        {row ? toInputValue(cm, row[name]) || "∅" : "∅"}
        <span className="ml-2" style={{ color: "var(--muted-foreground-faint)", fontSize: 11 }}>
          binary — not editable here
        </span>
      </div>
    );
  }
  if (cm.widget === "json") return <JsonEditor value={v} onChange={onJsonChange} minRows={5} allowEmpty={cm.col.nullable} />;
  if (cm.widget === "textarea" || cm.widget === "html") {
    return (
      <Textarea
        id={fieldId}
        name={name}
        className={cm.widget === "html" ? "code" : undefined}
        rows={cm.widget === "textarea" ? 3 : 8}
        value={v}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  if (cm.widget === "image" || cm.widget === "video" || cm.widget === "audio") {
    return (
      <div>
        <Input id={fieldId} name={name} placeholder="URL" value={v} onChange={(e) => onChange(e.target.value)} />
        {v && <MediaPreview kind={cm.widget as MediaKind} value={v} className="mt-2 max-h-40 rounded border" />}
      </div>
    );
  }
  if (cm.widget === "number" && !cm.redacted) {
    return (
      <NumberInput
        id={fieldId}
        name={name}
        numeric={cm.col.numeric}
        value={v === "" ? "" : Number(v)}
        onChange={(next) => onChange(String(next))}
      />
    );
  }
  if (cm.widget === "color") {
    return (
      <InputGroup>
        <InputGroupAddon align="inline-start">
          <input
            type="color"
            className="size-5 rounded-full border-0 p-0 cursor-pointer bg-transparent"
            value={v || "#000000"}
            onChange={(e) => onChange(e.target.value)}
          />
        </InputGroupAddon>
        <InputGroupInput
          id={fieldId}
          name={name}
          placeholder="#000000"
          value={v}
          onChange={(e) => onChange(e.target.value)}
          className="font-mono"
        />
      </InputGroup>
    );
  }
  if (cm.widget === "percent") {
    return (
      <div className="flex gap-3 items-center">
        <input
          type="range"
          min="0"
          max="100"
          className="flex-1 cursor-pointer accent-primary h-2 bg-muted rounded-lg appearance-none"
          value={Number(v) || 0}
          onChange={(e) => onChange(e.target.value)}
        />
        <InputGroup className="w-24 shrink-0">
          <InputGroupInput
            id={fieldId}
            name={name}
            type="number"
            min="0"
            max="100"
            value={v}
            onChange={(e) => onChange(e.target.value)}
            className="text-right"
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>%</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      </div>
    );
  }
  if (cm.widget === "rating") {
    return (
      <div className="flex items-center gap-2 py-1">
        <Rating value={Number(v) || 0} onChange={(stars) => onChange(String(stars))} />
        {(Number(v) || 0) > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground"
            onClick={() => onChange("")}
          >
            Clear
          </Button>
        )}
      </div>
    );
  }
  if (cm.widget === "currency") {
    return (
      <InputGroup>
        <InputGroupAddon align="inline-start">
          <InputGroupText>{getCurrencySymbol(getLocalCurrency())}</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput id={fieldId} name={name} type="number" placeholder="0.00" value={v} onChange={(e) => onChange(e.target.value)} />
      </InputGroup>
    );
  }
  if (cm.widget === "markdown") return <MarkdownInput id={fieldId} name={name} value={v} onChange={onChange} />;
  if (cm.widget === "avatar") {
    return (
      <div className="flex items-center gap-3 w-full">
        <AvatarCell value={v} size="md" className="shrink-0 border shadow-sm" />
        <Input
          id={fieldId}
          name={name}
          placeholder="e.g. Image URL or user name/initials"
          value={v}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1"
        />
      </div>
    );
  }
  if (cm.widget === "timezone") {
    return (
      <DataSelect
        items={tzOptions}
        value={tzOptions.find((o) => o.value === v) || null}
        onChange={(opt) => onChange(opt?.value || "")}
        placeholder="Select timezone..."
        className="w-full"
      />
    );
  }
  if (cm.widget === "tag" || cm.widget === "csv") {
    return <TagInput {...column} value={Array.isArray(value) ? value : []} onChange={onChange} />;
  }
  if (cm.widget === "autocomplete") return <AutocompleteInput target={column} value={v} onChange={onChange} />;
  if (cm.redacted) return <RedactedInput id={fieldId} name={name} value={v} onChange={onChange} />;

  const type = INPUT_TYPES[cm.widget] ?? "text";
  const step = cm.widget === "datetime" ? { step: 1 } : {};
  const input = <InputGroupInput id={fieldId} name={name} type={type} {...step} value={v} onChange={(e) => onChange(e.target.value)} />;
  if ((cm.widget === "date" || cm.widget === "datetime") && cm.col.nullable) {
    return (
      <InputGroup>
        {input}
        {v && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              variant="ghost"
              title="Clear to ∅ null"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => onChange("")}
            >
              <X className="size-3" />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    );
  }
  return (
    <Input
      id={fieldId}
      name={name}
      type={type}
      {...step}
      placeholder={INPUT_PLACEHOLDERS[cm.widget]}
      value={v}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function RowEditorField(props: RowEditorFieldProps) {
  const { cm, fieldId, error } = props;
  return (
    <div className={WIDE_WIDGETS.has(cm.widget) ? "sm:col-span-2" : undefined}>
      <label className="label" htmlFor={fieldId}>
        {cm.label}
        {cm.required && !cm.readonly && <span style={{ color: "var(--destructive)" }}> *</span>}
        <span className="ml-2 code" style={{ color: "var(--muted-foreground-faint)", fontSize: 10.5 }}>
          {cm.col.udtName}
        </span>
      </label>
      <FieldInput {...props} />
      {error && (
        <p className="text-[12px] mt-1" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      {cm.help && !error && (
        <p className="text-[12px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
          {cm.help}
        </p>
      )}
    </div>
  );
}
