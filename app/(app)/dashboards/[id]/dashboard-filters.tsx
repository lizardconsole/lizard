"use client";

import type { DateRangeVariable, VariableView } from "@/lib/types";
import { useId } from "react";
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group";
import { VariableValueControl } from "@/components/charts/variable-controls";
import type { VariablePatch } from "./hooks";

const FILTER_ROW_CLASS = "flex flex-wrap items-center gap-1 mb-5 after:grow-[9999] after:content-['']";

const FILTER_CONTROL_CLASS = "flex-auto max-w-none [&_[data-slot=input-group-control]]:flex-auto";

export interface DashboardFiltersProps {
  dashboardId: string;
  variables: VariableView[];
  datetime: DateRangeVariable;
  onChange(name: string, patch: VariablePatch): void;
}

export function DashboardFilters({ dashboardId, variables, datetime, onChange }: DashboardFiltersProps) {
  const filterId = useId();
  if (variables.length === 0) return null;
  return (
    <div className={FILTER_ROW_CLASS}>
      {variables.map((v) => (
        <ButtonGroup key={v.name} aria-label={v.label || v.name} className="min-w-0 max-w-[min(100%,28rem)] grow">
          <ButtonGroupText
            render={<label htmlFor={`${filterId}-${v.name}`} />}
            className="shrink-0 rounded-l-full border-input bg-slate-50 pr-2 text-[12px] font-normal whitespace-nowrap text-muted-foreground dark:bg-card"
          >
            {v.label || v.name}
          </ButtonGroupText>
          <VariableValueControl
            id={`${filterId}-${v.name}`}
            variable={v}
            variables={[...variables, datetime]}
            dashboardId={dashboardId}
            onChange={(patch) => onChange(v.name, patch)}
            className={FILTER_CONTROL_CLASS}
          />
        </ButtonGroup>
      ))}
    </div>
  );
}
