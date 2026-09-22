"use client";

import { useState } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import { Plus } from "lucide-react";
import type { QuerySpec, DashboardVariable, QueryResult, SelectSource, VariableOption } from "@/lib/types";
import type { QuerySourceFields } from "@/lib/schemas/dashboard";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { DataSelect } from "@/components/ui/data-select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { SqlEditor } from "@/components/ui/sql-editor";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ColumnsSelect } from "@/components/browse/columns-select";
import { useConnections, useConnection } from "@/components/connections/use-connections";
import { useSqlCompletionSchema } from "@/components/browse/use-sql-completion";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { SearchableSelect, optionsFromResult } from "@/components/charts/variable-controls";
import { autocompleteSuggestSql, DEFAULT_AUTOCOMPLETE_LIMIT, PREVIEW_ROW_LIMIT } from "@/lib/dashboard-variables";
import { DEFAULT_RANGE, toCalendarTimeRange } from "@/lib/date-presets";
import { DateRangePicker, DatetimeRangePicker } from "@/components/range-pickers";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { useAction } from "@/hooks/action";
import { cn } from "@/lib/utils";

const VAR_TYPE_OPTIONS: { value: DashboardVariable["type"]; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "select", label: "Select" },
  { value: "autocomplete", label: "Autocomplete" },
  { value: "daterange", label: "Date range" },
];

function slugify(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function defaultStaticSource(): SelectSource {
  return { kind: "static", options: [] };
}

function defaultQuerySourceFields(): QuerySourceFields {
  return {
    target: "single" as QuerySpec["target"],
    connections: [],
    sql: "",
    dialect: "postgres" as QuerySpec["dialect"],
  };
}

function defaultQuerySource(): SelectSource {
  return { kind: "query", ...defaultQuerySourceFields() };
}

function OptionsEditor({
  options,
  onChange,
}: {
  options: VariableOption[];
  onChange: (options: VariableOption[]) => void;
}) {
  const setOption = (i: number, patch: Partial<VariableOption>) =>
    onChange(options.map((o, idx) => (idx === i ? { ...o, ...patch } : o)));
  const removeOption = (i: number) => onChange(options.filter((_, idx) => idx !== i));
  const addOption = () => onChange([...options, { label: "", value: "" }]);

  return (
    <div className="space-y-2">
      {options.map((o, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input placeholder="Label" value={o.label} onChange={(e) => setOption(i, { label: e.target.value })} />
          <Input placeholder="Value" value={o.value} onChange={(e) => setOption(i, { value: e.target.value })} />
          <Button variant="secondary" size="sm" aria-label="Remove option" onClick={() => removeOption(i)}>
            ✕
          </Button>
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={addOption}>
        <Plus className="size-3.5" /> Add option
      </Button>
    </div>
  );
}

interface QuerySourceEditorProps {
  fields: QuerySourceFields;
  onPatch: (patch: Partial<QuerySourceFields>) => void;
  excludeConnectionIds: ReadonlySet<string>;
  preview: { result?: QueryResult; error?: string } | null;
  previewBusy: boolean;
  onRunPreview: () => void;
  onCancelPreview: () => void;
  value: string;
  onSelectValue: (value: string) => void;
  descriptionField?: string | null;
  onDescriptionFieldChange?: (name: string | null) => void;
}

function QuerySourceEditor({
  fields,
  onPatch,
  excludeConnectionIds,
  preview,
  previewBusy,
  onRunPreview,
  onCancelPreview,
  value,
  onSelectValue,
  descriptionField,
  onDescriptionFieldChange,
}: QuerySourceEditorProps) {
  const { connection: selectedConnection } = useConnection(fields.connections[0]);
  const completion = useSqlCompletionSchema(fields.connections);
  const previewOptions = preview?.result
    ? optionsFromResult(preview.result, fields.valueField, fields.labelField, descriptionField)
    : [];

  return (
    <FieldGroup>
      <Field>
        <FieldLabel>Connection</FieldLabel>
        <ConnectionPicker
          value={selectedConnection}
          onChange={(c) =>
            onPatch({ connections: c ? [c.name] : [], dialect: c?.engine === "mysql" ? "mysql" : "postgres" })
          }
          excludeIds={excludeConnectionIds}
          placeholder="— connection —"
          className="w-full"
        />
      </Field>
      <Field>
        <FieldLabel>SQL</FieldLabel>
        <SqlEditor
          placeholder="SELECT id, name FROM statuses"
          value={fields.sql}
          onChange={(sql) => onPatch({ sql })}
          {...completion}
        />
      </Field>
      <div className="flex items-center gap-2">
        <AsyncButton
          variant="secondary"
          size="sm"
          disabled={!fields.connections.length || !fields.sql.trim()}
          onClick={onRunPreview}
          onCancel={onCancelPreview}
          cancelLabel="Cancel"
          pending={previewBusy}
        >
          Run preview
        </AsyncButton>
        {preview?.result && (
          <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
            {previewOptions.length} distinct value{previewOptions.length === 1 ? "" : "s"}
            {previewOptions.length >= PREVIEW_ROW_LIMIT ? ` (capped at ${PREVIEW_ROW_LIMIT})` : ""}
          </span>
        )}
      </div>
      {preview?.error && (
        <div
          className="rounded-md border px-3 py-2 text-[13px]"
          style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
        >
          {preview.error}
        </div>
      )}
      {preview?.result && (
        <div className={cn("grid gap-3", onDescriptionFieldChange ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
          <Field>
            <FieldLabel>Value column</FieldLabel>
            <ColumnsSelect
              items={preview.result.columns}
              value={preview.result.columns.find((c) => c.name === fields.valueField) ?? null}
              onChange={(c) => onPatch({ valueField: c?.name })}
              placeholder={preview.result.columns[0]?.name ?? "— column —"}
              className="w-full"
            />
          </Field>
          <Field>
            <FieldLabel>Label column (optional)</FieldLabel>
            <ColumnsSelect
              items={preview.result.columns}
              value={preview.result.columns.find((c) => c.name === fields.labelField) ?? null}
              onChange={(c) => onPatch({ labelField: c?.name })}
              placeholder="same as value column"
              className="w-full"
            />
          </Field>
          {onDescriptionFieldChange && (
            <Field>
              <FieldLabel>Description column (optional)</FieldLabel>
              <ColumnsSelect
                items={preview.result.columns}
                value={preview.result.columns.find((c) => c.name === descriptionField) ?? null}
                onChange={(c) => onDescriptionFieldChange(c?.name ?? null)}
                placeholder="none"
                className="w-full"
              />
            </Field>
          )}
        </div>
      )}
      {preview?.result && (
        <div className="flex gap-1.5 flex-wrap max-h-32 overflow-y-auto scrollbar-thin p-0.5">
          {previewOptions.length === 0 && (
            <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              No rows returned.
            </span>
          )}
          {previewOptions.map((o) => (
            <Badge
              key={o.value}
              variant={value === o.value ? "default" : "outline"}
              className={value === o.value ? undefined : "bg-muted"}
              render={<button onClick={() => onSelectValue(o.value)} />}
            >
              {o.label}
            </Badge>
          ))}
        </div>
      )}
    </FieldGroup>
  );
}

export function VariableFormCard({
  initial,
  onCancel,
  onSave,
}: {
  initial: DashboardVariable | null;
  onCancel: () => void;
  onSave: (variable: DashboardVariable) => void | Promise<void>;
}) {
  const [draft, setDraft] = useImmerState<DashboardVariable>(
    initial ?? { name: "", label: "", type: "text", value: "" },
  );
  const [saving, setSaving] = useState(false);
  const { data: connectionList = [] } = useConnections();
  const excludeConnectionIds = new Set(connectionList.filter((c) => c.engine === "mongo").map((c) => c.id));
  const [preview, setPreview] = useState<{ result?: QueryResult; error?: string } | null>(null);
  const [nameEdited, setNameEdited] = useState(!!initial);

  const setType = (type: DashboardVariable["type"]) => {
    setDraft((d): DashboardVariable => {
      if (type === "text") return { name: d.name, label: d.label, type, value: "" };
      if (type === "autocomplete") {
        return { name: d.name, label: d.label, type, ...defaultQuerySourceFields(), value: "", allowEmpty: true };
      }
      if (type === "daterange") {
        const range = toCalendarTimeRange(DEFAULT_RANGE);
        return { name: d.name, label: d.label, type, from: range.from, to: range.to, includeTime: false };
      }
      return { name: d.name, label: d.label, type, source: defaultStaticSource(), value: "", allowEmpty: true };
    });
    setPreview(null);
  };

  const setLabel = (label: string) =>
    setDraft((d) => ({ ...d, label, name: nameEdited ? d.name : slugify(label) }) as DashboardVariable);

  const setName = (name: string) => {
    setNameEdited(true);
    setDraft((d) => ({ ...d, name }) as DashboardVariable);
  };

  const setSourceKind = (kind: SelectSource["kind"]) => {
    if (draft.type !== "select") return;
    setDraft((d) =>
      d.type === "select"
        ? { ...d, source: kind === "static" ? defaultStaticSource() : defaultQuerySource(), value: "" }
        : d,
    );
    setPreview(null);
  };

  const patchQueryFields = (patch: Partial<QuerySourceFields>) =>
    setDraft((d) => {
      if (d.type === "select" && d.source.kind === "query") return { ...d, source: { ...d.source, ...patch } };
      if (d.type === "autocomplete") return { ...d, ...patch };
      return d;
    });

  const activeFields: QuerySourceFields | null =
    draft.type === "select" && draft.source.kind === "query"
      ? draft.source
      : draft.type === "autocomplete"
        ? draft
        : null;

  const RangePicker = draft.type === "daterange" && draft.includeTime ? DatetimeRangePicker : DateRangePicker;

  const runPreview = useAction(async (_: void, signal) => {
    if (!activeFields) return;
    setPreview(null);
    try {
      const innerSql = draft.type === "autocomplete" ? autocompleteSuggestSql(activeFields.sql, "") : activeFields.sql;
      const sql = `SELECT * FROM (${innerSql}) AS _lizard_preview LIMIT ${PREVIEW_ROW_LIMIT}`;
      const result = await request.post<QueryResult>(
        "/api/query",
        { target: activeFields.target, connections: activeFields.connections, sql, dialect: activeFields.dialect },
        { signal },
      );
      setPreview({ result });
    } catch (e) {
      if (!isAbortError(e)) setPreview({ error: e instanceof Error ? e.message : "query failed" });
    }
  });

  const canSave =
    draft.label.trim().length > 0 &&
    /^\w+$/.test(draft.name) &&
    (draft.type !== "select" || draft.source.kind === "static" || !!activeFields) &&
    (!activeFields || (activeFields.connections.length > 0 && activeFields.sql.trim().length > 0));

  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4">
      <div className="text-[13px] font-semibold">{initial ? "Edit variable" : "New variable"}</div>

      <FieldGroup>
        <Field>
          <FieldLabel>Type</FieldLabel>
          <DataSelect
            items={VAR_TYPE_OPTIONS}
            value={VAR_TYPE_OPTIONS.find((o) => o.value === draft.type) ?? null}
            onChange={(o) => o && setType(o.value)}
            className="w-full sm:w-64"
          />
        </Field>

        <div className="grid sm:grid-cols-2 gap-4">
          <Field>
            <FieldLabel>Label</FieldLabel>
            <Input
              value={draft.label}
              placeholder="Order status"
              autoFocus
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input value={draft.name} placeholder="status" onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>

        {draft.type === "text" && (
          <Field>
            <FieldLabel>Default value</FieldLabel>
            <Input
              value={draft.value}
              onChange={(e) => setDraft((d) => ({ ...d, value: e.target.value }) as DashboardVariable)}
            />
          </Field>
        )}

        {draft.type === "select" && (
          <div>
            <Tabs
              value={draft.source.kind}
              onValueChange={(v) => setSourceKind(v as SelectSource["kind"])}
              className="mb-3"
            >
              <TabsList>
                <TabsTrigger value="static">Static list</TabsTrigger>
                <TabsTrigger value="query">From query</TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                <Switch
                  size="sm"
                  checked={!!draft.multi}
                  onCheckedChange={(on) =>
                    setDraft((d) =>
                      d.type === "select" ? { ...d, multi: on, includeAll: on ? d.includeAll : false } : d,
                    )
                  }
                />
                Allow multiple
              </label>
              {draft.multi && (
                <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                  <Switch
                    size="sm"
                    checked={!!draft.includeAll}
                    onCheckedChange={(on) => setDraft((d) => (d.type === "select" ? { ...d, includeAll: on } : d))}
                  />
                  Offer &ldquo;All&rdquo;
                </label>
              )}
              <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                <Switch
                  size="sm"
                  checked={draft.type === "select" ? !!draft.allowEmpty : false}
                  onCheckedChange={(on) => setDraft((d) => (d.type === "select" ? { ...d, allowEmpty: on } : d))}
                />
                Allow empty selection
              </label>
            </div>
            {draft.multi && (
              <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                A multi-select reaches SQL as a quoted list, so write{" "}
                <span className="code">
                  in (${"{"}
                  {draft.name}
                  {"}"})
                </span>
                . Wrap the clause in <span className="code">[[ ]]</span> to drop it entirely when nothing (or All) is
                selected.
              </p>
            )}

            {draft.source.kind === "static" && (
              <FieldGroup>
                <Field>
                  <FieldLabel>Options</FieldLabel>
                  <OptionsEditor
                    options={draft.source.options}
                    onChange={(options) =>
                      setDraft((d) => (d.type === "select" ? { ...d, source: { kind: "static", options } } : d))
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel>Default value</FieldLabel>
                  <SearchableSelect
                    items={draft.source.options}
                    value={draft.source.options.find((o) => o.value === draft.value) ?? null}
                    onChange={(o) => setDraft((d) => ({ ...d, value: o?.value ?? "" }) as DashboardVariable)}
                    className="w-full"
                    showClear={draft.type === "select" ? !!draft.allowEmpty : false}
                  />
                </Field>
              </FieldGroup>
            )}

            {draft.source.kind === "query" && (
              <QuerySourceEditor
                fields={draft.source}
                onPatch={patchQueryFields}
                excludeConnectionIds={excludeConnectionIds}
                preview={preview}
                previewBusy={runPreview.pending}
                onRunPreview={() => runPreview()}
                onCancelPreview={runPreview.abort}
                value={draft.value}
                onSelectValue={(value) => setDraft((d) => ({ ...d, value }) as DashboardVariable)}
              />
            )}
          </div>
        )}

        {draft.type === "autocomplete" && (
          <div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mb-3">
              <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                <Switch
                  size="sm"
                  checked={!!draft.allowEmpty}
                  onCheckedChange={(on) => setDraft((d) => (d.type === "autocomplete" ? { ...d, allowEmpty: on } : d))}
                />
                Allow empty selection
              </label>
              <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                Max suggestions
                <Input
                  type="number"
                  min={1}
                  max={200}
                  value={draft.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT}
                  onChange={(e) =>
                    setDraft((d) =>
                      d.type === "autocomplete"
                        ? { ...d, limit: Number(e.target.value) || DEFAULT_AUTOCOMPLETE_LIMIT }
                        : d,
                    )
                  }
                  className="w-16 h-7"
                />
              </label>
            </div>
            <p className="text-[11.5px] mb-3" style={{ color: "var(--muted-foreground-faint)" }}>
              Wrap a clause in <span className="code">[[ ]]</span> to only apply it once someone has typed a search term
              — the typed text is available as <span className="code">{"${q}"}</span>, e.g.{" "}
              <span className="code">SELECT id, name FROM customers [[ WHERE name ILIKE &apos;${"{q}"}%&apos; ]]</span>.
            </p>
            <QuerySourceEditor
              fields={draft}
              onPatch={patchQueryFields}
              excludeConnectionIds={excludeConnectionIds}
              preview={preview}
              previewBusy={runPreview.pending}
              onRunPreview={() => runPreview()}
              onCancelPreview={runPreview.abort}
              value={draft.value}
              onSelectValue={(value) => setDraft((d) => ({ ...d, value }) as DashboardVariable)}
              descriptionField={draft.descriptionField ?? null}
              onDescriptionFieldChange={(name) =>
                setDraft((d) => (d.type === "autocomplete" ? { ...d, descriptionField: name } : d))
              }
            />
          </div>
        )}

        {draft.type === "daterange" && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
              <Switch
                size="sm"
                checked={draft.includeTime}
                onCheckedChange={(on) => setDraft((d) => (d.type === "daterange" ? { ...d, includeTime: on } : d))}
              />
              Include time
            </label>
            <Field>
              <FieldLabel>Default range</FieldLabel>
              <RangePicker
                from={draft.from}
                to={draft.to}
                onChange={({ from, to }) => setDraft((d) => (d.type === "daterange" ? { ...d, from, to } : d))}
              />
            </Field>
          </div>
        )}
      </FieldGroup>

      <p className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
        {((draft.type === "select" && draft.source.kind === "query") || draft.type === "autocomplete") &&
          "The value column is substituted into panel SQL; the label column is only for display. "}
        Use <span className="code">{`\${${draft.name || "name"}}`}</span> in panel SQL.
      </p>

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={!canSave || saving} onClick={save}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </Card>
  );
}
