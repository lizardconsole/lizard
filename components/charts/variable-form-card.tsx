"use client";

import type { ValueOption } from "@/lib/types/options";
import { config } from "@/config/client";
import { useEffect, useState } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import { Plus, TriangleAlert } from "lucide-react";
import type { QuerySpec, DashboardVariable, QueryResult, SelectSource, VariableOption } from "@/lib/types";
import type { QuerySourceFields } from "@/lib/schemas/dashboard";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { DataSelect } from "@/components/ui/data-select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { QueryComposer, languageOf, useQueryTarget } from "@/components/query-editor";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ColumnsSelect } from "@/components/browse/columns-select";
import { SearchableSelect } from "@/components/charts/variable-controls";
import {
  DEFAULT_AUTOCOMPLETE_LIMIT,
  hasOptionList,
  optionsFromResult,
  PREVIEW_ROW_LIMIT,
  variablesProblem,
} from "@/lib/dashboard-variables";
import { DEFAULT_RANGE, toCalendarTimeRange } from "@/lib/date-presets";
import { DateRangePicker, DatetimeRangePicker } from "@/components/range-pickers";
import { genKey } from "@/lib/gen-key";
import { cn } from "@/lib/utils";
import { slugify } from "@/lib/slug";

const VAR_TYPE_OPTIONS: ValueOption<DashboardVariable["type"]>[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "select", label: "Select" },
  { value: "multiselect", label: "Multi-select" },
  { value: "autocomplete", label: "Autocomplete" },
  { value: "daterange", label: "Date range" },
];

const AUTOCOMPLETE_PREVIEW_VARIABLES: DashboardVariable[] = [{ name: "q", label: "Search", type: "text", value: "" }];

interface PreviewState {
  result?: QueryResult;
  error?: string;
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

interface OptionsEditorProps {
  options: VariableOption[];
  onChange(options: VariableOption[]): void;
}

function OptionsEditor({ options, onChange }: OptionsEditorProps) {
  const setOption = (i: number, patch: Partial<VariableOption>) => onChange(options.map((o, idx) => (idx === i ? { ...o, ...patch } : o)));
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

interface OptionBadgesProps {
  options: VariableOption[];
  selected: string[];
  onSelect(value: string): void;
  emptyText?: string;
}

function OptionBadges({ options, selected, onSelect, emptyText = "No options yet." }: OptionBadgesProps) {
  const pickable = [...new Map(options.filter((o) => o.value !== "").map((o) => [o.value, o])).values()];
  return (
    <div className="flex gap-1.5 flex-wrap max-h-32 overflow-y-auto scrollbar-thin p-0.5">
      {pickable.length === 0 && (
        <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
          {emptyText}
        </span>
      )}
      {pickable.map((o) => {
        const on = selected.includes(o.value);
        return (
          <Badge
            key={o.value}
            variant={on ? "default" : "outline"}
            className={on ? undefined : "bg-muted"}
            render={<button onClick={() => onSelect(o.value)} />}
          >
            {o.label}
          </Badge>
        );
      })}
    </div>
  );
}

interface QuerySourceEditorProps {
  fields: QuerySourceFields;
  onPatch(patch: Partial<QuerySourceFields>): void;
  title: string;
  variables?: DashboardVariable[];
  preview: PreviewState | null;
  onPreview(preview: PreviewState): void;
  selected: string[];
  onSelectValue(value: string): void;
  descriptionField?: string | null;
  onDescriptionFieldChange?(name: string | null): void;
}

function QuerySourceEditor({
  fields,
  onPatch,
  title,
  variables,
  preview,
  onPreview,
  selected,
  onSelectValue,
  descriptionField,
  onDescriptionFieldChange,
}: QuerySourceEditorProps) {
  const language = languageOf(fields.dialect);
  const { target, dialect, ready } = useQueryTarget(fields.connections, language);
  useEffect(() => {
    if (ready && (target !== fields.target || dialect !== fields.dialect)) onPatch({ target, dialect });
  }, [ready, target, dialect]);
  const previewOptions = preview?.result ? optionsFromResult(preview.result, fields.valueField, fields.labelField, descriptionField) : [];

  return (
    <FieldGroup>
      <Field>
        <FieldLabel>Data source</FieldLabel>
        <QueryComposer
          connections={fields.connections}
          onConnectionsChange={(connections) => onPatch({ connections })}
          language={language}
          onLanguageChange={(next) =>
            onPatch(next === "mongo" ? { target: "single", dialect: "mongo" } : { target: "federated", dialect: "duckdb" })
          }
          value={fields.sql}
          onChange={(sql) => onPatch({ sql })}
          onResult={(result) => onPreview({ result })}
          onError={(error) => onPreview({ error })}
          aiSettingsKey={genKey("ai", "variable-settings", fields.connections)}
          title={title}
          {...(variables && { variables })}
          maxRows={PREVIEW_ROW_LIMIT}
          runLabel="Run preview"
          minRows={4}
          actions={
            preview?.result && (
              <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                {previewOptions.length} distinct value{previewOptions.length === 1 ? "" : "s"}
                {previewOptions.length >= PREVIEW_ROW_LIMIT ? ` (capped at ${PREVIEW_ROW_LIMIT})` : ""}
              </span>
            )
          }
        />
      </Field>
      {preview?.error && (
        <div className="rounded-md border px-3 py-2 text-[13px]" style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}>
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
        <OptionBadges options={previewOptions} selected={selected} onSelect={onSelectValue} emptyText="No rows returned." />
      )}
    </FieldGroup>
  );
}

interface SwitchRowProps {
  checked: boolean;
  onCheckedChange(on: boolean): void;
  label: string;
}

function SwitchRow({ checked, onCheckedChange, label }: SwitchRowProps) {
  return (
    <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
      <Switch size="sm" checked={checked} onCheckedChange={onCheckedChange} />
      {label}
    </label>
  );
}

function blankVariable({ name, label }: DashboardVariable, type: DashboardVariable["type"]): DashboardVariable {
  if (type === "text") return { name, label, type, value: "" };
  if (type === "number") return { name, label, type, value: "" };
  if (type === "autocomplete") return { name, label, type, ...defaultQuerySourceFields(), value: "" };
  if (type === "daterange") {
    const range = toCalendarTimeRange(DEFAULT_RANGE);
    return { name, label, type, from: range.from, to: range.to, includeTime: false };
  }
  if (type === "multiselect") return { name, label, type, source: defaultStaticSource(), values: [], includeAll: false };
  return { name, label, type, source: defaultStaticSource(), value: "", allowEmpty: true };
}

function isOptionListType(type: DashboardVariable["type"]): type is "select" | "multiselect" {
  return type === "select" || type === "multiselect";
}

function withType(d: DashboardVariable, type: DashboardVariable["type"]): DashboardVariable {
  if (!hasOptionList(d) || !isOptionListType(type)) return blankVariable(d, type);
  const { name, label, source } = d;
  if (type === "multiselect") {
    const values = d.type === "select" ? (d.value ? [d.value] : []) : d.values;
    return { name, label, source, type, values, includeAll: d.type === "multiselect" && !!d.includeAll };
  }
  const value = d.type === "multiselect" ? (d.values[0] ?? "") : d.value;
  return { name, label, source, type, value, allowEmpty: d.type === "multiselect" || !!d.allowEmpty };
}

function withSource(d: DashboardVariable, source: SelectSource): DashboardVariable {
  if (d.type === "select") return { ...d, source, value: "" };
  if (d.type === "multiselect") return { ...d, source, values: [] };
  return d;
}

function selectedDefaults(d: DashboardVariable): string[] {
  if (d.type === "multiselect") return d.values;
  if (d.type === "daterange") return [];
  return d.value ? [d.value] : [];
}

function withDefaultPicked(d: DashboardVariable, value: string): DashboardVariable {
  if (d.type === "multiselect") {
    return { ...d, values: d.values.includes(value) ? d.values.filter((v) => v !== value) : [...d.values, value] };
  }
  if (d.type === "daterange") return d;
  const canClear = d.type === "autocomplete" || (d.type === "select" && d.allowEmpty);
  return { ...d, value: canClear && d.value === value ? "" : value };
}

function withRequired(v: DashboardVariable, required: boolean): DashboardVariable {
  if (v.type === "select") return { ...v, allowEmpty: !required };
  return v;
}

interface VariableFormCardProps {
  initial: DashboardVariable | null;
  variables?: DashboardVariable[];
  onCancel(): void;
  onSave(variable: DashboardVariable): void | Promise<void>;
}

export function VariableFormCard({ initial, variables = [], onCancel, onSave }: VariableFormCardProps) {
  const [draft, setDraft] = useImmerState<DashboardVariable>(initial ?? { name: "", label: "", type: "text", value: "" });
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [nameEdited, setNameEdited] = useState(!!initial);
  const otherVariables = variables.filter((v) => v.name !== draft.name && v.name !== initial?.name);

  const setType = (type: DashboardVariable["type"]) => {
    setDraft((d) => withType(d, type));
    if (!isOptionListType(type) || !hasOptionList(draft)) setPreview(null);
  };

  const sqlShapeChanged = !!initial && hasOptionList(initial) && hasOptionList(draft) && initial.type !== draft.type;
  const problem = draft.name ? variablesProblem([...variables.filter((v) => v.name !== initial?.name), draft]) : null;

  const setLabel = (label: string) => setDraft((d) => ({ ...d, label, name: nameEdited ? d.name : slugify(label) }) as DashboardVariable);

  const setName = (name: string) => {
    setNameEdited(true);
    setDraft((d) => ({ ...d, name }) as DashboardVariable);
  };

  const setSourceKind = (kind: SelectSource["kind"]) => {
    setDraft((d) => withSource(d, kind === "static" ? defaultStaticSource() : defaultQuerySource()));
    setPreview(null);
  };

  const patchQueryFields = (patch: Partial<QuerySourceFields>) =>
    setDraft((d) => {
      if (hasOptionList(d) && d.source.kind === "query") return { ...d, source: { ...d.source, ...patch } };
      if (d.type === "autocomplete") return { ...d, ...patch };
      return d;
    });

  const pickDefault = (value: string) => setDraft((d) => withDefaultPicked(d, value));

  const activeFields: QuerySourceFields | null =
    hasOptionList(draft) && draft.source.kind === "query" ? draft.source : draft.type === "autocomplete" ? draft : null;

  const RangePicker = draft.type === "daterange" && draft.includeTime ? DatetimeRangePicker : DateRangePicker;

  const canSave =
    !problem &&
    draft.label.trim().length > 0 &&
    /^\w+$/.test(draft.name) &&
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
            <Input value={draft.label} placeholder="Order status" autoFocus onChange={(e) => setLabel(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input value={draft.name} placeholder="status" onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>

        {(draft.type === "text" || draft.type === "number") && (
          <Field>
            <FieldLabel>Default value</FieldLabel>
            <Input
              type={draft.type}
              value={draft.value}
              onChange={(e) => setDraft((d) => ({ ...d, value: e.target.value }) as DashboardVariable)}
            />
          </Field>
        )}

        {hasOptionList(draft) && (
          <div>
            <Tabs value={draft.source.kind} onValueChange={(v) => setSourceKind(v as SelectSource["kind"])} className="mb-3">
              <TabsList>
                <TabsTrigger value="static">Static list</TabsTrigger>
                <TabsTrigger value="query">From query</TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              {draft.type === "multiselect" ? (
                <SwitchRow
                  checked={!!draft.includeAll}
                  onCheckedChange={(on) => setDraft((d) => (d.type === "multiselect" ? { ...d, includeAll: on } : d))}
                  label="Offer “All”"
                />
              ) : (
                <SwitchRow checked={!draft.allowEmpty} onCheckedChange={(on) => setDraft((d) => withRequired(d, on))} label="Required" />
              )}
            </div>
            {draft.type === "multiselect" && (
              <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                A multi-select reaches SQL as a quoted list, so write <span className="code">{`in (\${${draft.name || "name"}})`}</span>.
                Wrap the clause in <span className="code">[[ ]]</span> to drop it entirely when nothing (or All) is selected.
                {draft.includeAll && " With “All” offered, picking no default values means All."}
              </p>
            )}
            {sqlShapeChanged && (
              <p className="flex items-start gap-1.5 text-[11.5px] text-amber-700 dark:text-amber-400">
                <TriangleAlert className="size-3.5 shrink-0 mt-px" />
                Panels using this variable need their SQL changed: a select goes in as one value ({`= '\${${draft.name}}'`}), a multi-select
                as a list ({`in (\${${draft.name}})`}).
              </p>
            )}

            {draft.source.kind === "static" && (
              <FieldGroup>
                <Field>
                  <FieldLabel>Options</FieldLabel>
                  <OptionsEditor
                    options={draft.source.options}
                    onChange={(options) => setDraft((d) => (hasOptionList(d) ? { ...d, source: { kind: "static", options } } : d))}
                  />
                </Field>
                <Field>
                  <FieldLabel>{draft.type === "multiselect" ? "Default values" : "Default value"}</FieldLabel>
                  {draft.type === "multiselect" ? (
                    <OptionBadges options={draft.source.options} selected={draft.values} onSelect={pickDefault} />
                  ) : (
                    <SearchableSelect
                      items={draft.source.options}
                      value={draft.source.options.find((o) => o.value === draft.value) ?? null}
                      onChange={(o) => setDraft((d) => withDefaultPicked(d, o?.value ?? ""))}
                      className="w-full"
                      showClear={!!draft.allowEmpty}
                    />
                  )}
                </Field>
              </FieldGroup>
            )}

            {draft.source.kind === "query" && (
              <QuerySourceEditor
                fields={draft.source}
                onPatch={patchQueryFields}
                title={draft.label}
                variables={otherVariables}
                preview={preview}
                onPreview={setPreview}
                selected={selectedDefaults(draft)}
                onSelectValue={pickDefault}
              />
            )}
          </div>
        )}

        {draft.type === "autocomplete" && (
          <div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mb-3">
              <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                Max suggestions
                <Input
                  type="number"
                  min={1}
                  max={200}
                  value={draft.limit ?? DEFAULT_AUTOCOMPLETE_LIMIT}
                  onChange={(e) =>
                    setDraft((d) => (d.type === "autocomplete" ? { ...d, limit: Number(e.target.value) || DEFAULT_AUTOCOMPLETE_LIMIT } : d))
                  }
                  className="w-16 h-7"
                />
              </label>
            </div>
            <p className="text-[11.5px] mb-3" style={{ color: "var(--muted-foreground-faint)" }}>
              Wrap a clause in <span className="code">[[ ]]</span> to only apply it once someone has typed a search term — the typed text is
              available as <span className="code">{"${q}"}</span>, e.g.{" "}
              <span className="code">SELECT id, name FROM customers [[ WHERE name ILIKE &apos;${"{q}"}%&apos; ]]</span>.
            </p>
            <QuerySourceEditor
              fields={draft}
              onPatch={patchQueryFields}
              title={draft.label}
              variables={[...AUTOCOMPLETE_PREVIEW_VARIABLES, ...otherVariables]}
              preview={preview}
              onPreview={setPreview}
              selected={selectedDefaults(draft)}
              onSelectValue={pickDefault}
              descriptionField={draft.descriptionField ?? null}
              onDescriptionFieldChange={(name) => setDraft((d) => (d.type === "autocomplete" ? { ...d, descriptionField: name } : d))}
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
        {activeFields && "The value column is substituted into panel SQL; the label column is only for display. "}
        {hasOptionList(draft) &&
          draft.source.kind === "query" &&
          `Only the first ${config.VARIABLE_OPTIONS_MAX_ROWS} rows become options; use Autocomplete for larger lists. `}
        Use <span className="code">{`\${${draft.name || "name"}}`}</span> in panel SQL.
      </p>

      {problem && <p className="text-[12px] text-destructive">{problem}</p>}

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
