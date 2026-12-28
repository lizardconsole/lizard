"use client";

import { memo, useCallback, useMemo, useRef, useState } from "react";
import { Pencil, Plus, TriangleAlert, X } from "lucide-react";
import type { DashboardVariable, Panel } from "@/lib/types";
import { pluralize } from "@/lib/pluralize";
import { useCopy } from "@/hooks/copy";
import { DATETIME_VARIABLE_NAME, isDate, isDateRange, referencedVariableNames, variableToken } from "@/lib/dashboard-variables";
import { DEFAULT_RANGE, momentLabel, timeRangeLabel, toTimeRange } from "@/lib/date";
import { Button } from "@/components/button";
import { Card } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DatetimeRangePicker } from "@/components/range-pickers";
import { VariableFormCard } from "@/components/charts/variable-form-card";
import { useConfirm } from "@/hooks/alert";
import type { SettingsTabProps } from "./settings-tab-props";

const VAR_TYPE_LABEL: Record<DashboardVariable["type"], string> = {
  text: "Text",
  number: "Number",
  select: "Select",
  multiselect: "Multi-select",
  autocomplete: "Autocomplete",
  date: "Date",
  datetime: "Datetime",
  daterange: "Date range",
  datetimerange: "Datetime range",
};

function variableSummary(v: DashboardVariable): string {
  if (isDateRange(v)) {
    if (!v.from && !v.to) return "no default";
    return `default “${timeRangeLabel(v) ?? `${v.from} → ${v.to}`}”`;
  }
  if (isDate(v) && v.value) return `default “${momentLabel(v.value)}”`;
  if (v.type === "select" || v.type === "multiselect") {
    return v.source.kind === "static" ? pluralize(v.source.options.length, "option") : "options from query";
  }
  return v.value ? `default “${v.value}”` : "no default";
}

interface VariableRowProps {
  variable: DashboardVariable;
  usedBy: string[];
  onEdit(variable: DashboardVariable): void;
  onRemove(variable: DashboardVariable): void;
}

const NO_PANELS: string[] = [];

function panelsByVariable(panels: Panel[]): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  for (const panel of panels) {
    for (const name of referencedVariableNames(panel.spec.query.sql)) {
      const titles = byName.get(name) ?? [];
      titles.push(panel.title || "Untitled panel");
      byName.set(name, titles);
    }
  }
  return byName;
}

const VariableRow = memo(function VariableRow({ variable, usedBy, onEdit, onRemove }: VariableRowProps) {
  const token = variableToken(variable);
  const [, copy] = useCopy();
  return (
    <Card className="gap-1 p-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13px] font-medium">{variable.label || variable.name}</span>
        <button
          type="button"
          className="text-[11px] code text-muted-foreground-faint hover:text-foreground"
          title="Copy token"
          onClick={() => copy(token)}
        >
          {token}
        </button>
        <span className="tag" style={{ fontSize: 10 }}>
          {VAR_TYPE_LABEL[variable.type]}
        </span>
        <span className="text-[11px] text-muted-foreground-faint">{variableSummary(variable)}</span>
        <span className="flex-1" />
        <Button variant="secondary" size="sm" onClick={() => onEdit(variable)}>
          <Pencil className="size-3.5" /> Edit
        </Button>
        <Button variant="secondary" size="sm" aria-label="Remove variable" onClick={() => onRemove(variable)}>
          <X className="size-3.5" />
        </Button>
      </div>
      {usedBy.length === 0 ? (
        <p className="flex items-center gap-1.5 text-[11.5px]" style={{ color: "var(--warning, #b7791f)" }}>
          <TriangleAlert className="size-3.5 shrink-0" />
          No block references {token} — this control will filter nothing.
        </p>
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <p className="w-fit cursor-default text-[11.5px] text-muted-foreground-faint">Used by {pluralize(usedBy.length, "panel")}</p>
            }
          />
          <TooltipContent>{usedBy.join(", ")}</TooltipContent>
        </Tooltip>
      )}
    </Card>
  );
});

interface DateRangeCardProps extends SettingsTabProps {
  usesDatetimeToken: boolean;
}

function DateRangeCard({ dash, patch, usesDatetimeToken }: DateRangeCardProps) {
  const datetimeDefault = dash.options.datetimeDefault ?? toTimeRange(DEFAULT_RANGE);
  return (
    <Card className="p-3 space-y-2.5">
      <div className="flex items-center gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-medium">Date range</div>
          <p className="text-[11.5px] text-muted-foreground-faint">
            Adds a range picker to this dashboard. Reference it in a panel&apos;s SQL as <span className="code">{"${_from}"}</span> /{" "}
            <span className="code">{"${_to}"}</span>, without quotes.
          </p>
        </div>
        <span className="flex-1" />
        <Switch
          checked={dash.options.showDatetime ?? false}
          onCheckedChange={(showDatetime) => patch({ options: { showDatetime } }).catch(() => {})}
        />
      </div>
      {(dash.options.showDatetime || usesDatetimeToken) && (
        <Field orientation="horizontal">
          <FieldLabel>Opens on</FieldLabel>
          <div className="flex items-center gap-1">
            <DatetimeRangePicker
              from={datetimeDefault.from}
              to={datetimeDefault.to}
              onChange={(next) => patch({ options: { datetimeDefault: next } }).catch(() => {})}
            />
            {dash.options.datetimeDefault && (
              <Button variant="ghost" size="sm" onClick={() => patch({ options: { datetimeDefault: null } }).catch(() => {})}>
                Use default
              </Button>
            )}
          </div>
        </Field>
      )}
    </Card>
  );
}

export function VariablesTab({ dash, patch }: SettingsTabProps) {
  const [editing, setEditing] = useState<DashboardVariable | "new" | null>(null);
  const confirmRemove = useConfirm({ confirmLabel: "Remove variable" });
  const { variables } = dash;
  const usedBy = useMemo(() => panelsByVariable(dash.panels), [dash.panels]);

  const latest = useRef({ dash, patch, confirmRemove });
  latest.current = { dash, patch, confirmRemove };

  const remove = useCallback(async (variable: DashboardVariable) => {
    const { dash, patch, confirmRemove } = latest.current;
    const ok = await confirmRemove(`Remove ${variable.label || variable.name}?`, {
      description: `Its filter disappears from the dashboard, and any query still using \${${variable.name}} has to be edited.`,
    });
    if (!ok) return;
    patch({ variables: dash.variables.filter((v) => v.name !== variable.name) }).catch(() => {});
  }, []);

  const save = async (variable: DashboardVariable) => {
    const original = editing !== "new" && editing ? editing.name : null;
    const next = dash.variables.some((v) => v.name === original)
      ? dash.variables.map((v) => (v.name === original ? variable : v))
      : [...dash.variables, variable];
    try {
      await patch({ variables: next });
      setEditing(null);
    } catch {}
  };

  return (
    <>
      <DateRangeCard dash={dash} patch={patch} usesDatetimeToken={usedBy.has(DATETIME_VARIABLE_NAME)} />

      {variables.length === 0 && (
        <Card className="px-6 py-10 text-center text-[13px] text-muted-foreground">
          No variables yet. Variables let a viewer filter every panel at once — add one and reference it in a panel's SQL as{" "}
          <span className="code">{"${name}"}</span>.
        </Card>
      )}
      {variables.map((v) =>
        editing !== "new" && editing?.name === v.name ? (
          <VariableFormCard key={v.name} initial={editing} variables={variables} onCancel={() => setEditing(null)} onSave={save} />
        ) : (
          <VariableRow key={v.name} variable={v} usedBy={usedBy.get(v.name) ?? NO_PANELS} onEdit={setEditing} onRemove={remove} />
        ),
      )}
      {editing === "new" && <VariableFormCard initial={null} variables={variables} onCancel={() => setEditing(null)} onSave={save} />}
      {editing === null && (
        <Button variant="secondary" onClick={() => setEditing("new")}>
          <Plus className="size-3.5" /> Add variable
        </Button>
      )}
    </>
  );
}
