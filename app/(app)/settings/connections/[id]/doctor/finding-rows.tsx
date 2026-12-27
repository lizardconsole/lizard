"use client";

import { Fragment, memo } from "react";
import { ArrowRight } from "lucide-react";
import type { DoctorDescriptionFinding, DoctorRelationshipFinding, DoctorTableFinding } from "@/lib/types";
import { qualifiedName } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { tagChipStyle } from "@/lib/data/tag-colors";
import { ApplyButton } from "./apply-button";
import { MatchBadge } from "./match-badge";

export function tableKey(t: DoctorTableFinding): string {
  return qualifiedName(t.schema, t.table);
}

export function descriptionKey(d: DoctorDescriptionFinding): string {
  return `describe:${qualifiedName(d.schema, d.table)}`;
}

export function relationshipKey(r: DoctorRelationshipFinding): string {
  return `${r.fromSchema}.${r.fromTable}|${r.toSchema}.${r.toTable}|${r.pairs.map((p) => `${p.from}>${p.to}`).join(",")}`;
}

interface RowProps<T> {
  finding: T;
  checked: boolean;
  applied: boolean;
  onToggle(key: string, checked: boolean): void;
  onApply(finding: T, signal: AbortSignal): Promise<unknown>;
}

const ROW_CLASS = "flex items-start gap-3 px-3 py-2.5 rounded-md hover:bg-muted/40";
const LABEL_CLASS = "flex items-start gap-3 min-w-0 flex-1 cursor-pointer";

export const TableFindingRow = memo(function TableFindingRow({
  finding,
  checked,
  applied,
  onToggle,
  onApply,
}: RowProps<DoctorTableFinding>) {
  const key = tableKey(finding);
  return (
    <div className={ROW_CLASS}>
      <label className={LABEL_CLASS}>
        <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(next) => onToggle(key, next)} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-[13.5px]">{finding.label}</span>
            <span className="text-[12px] code text-muted-foreground-faint">{key}</span>
            {finding.tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="shrink-0" style={tagChipStyle(tag)}>
                {tag}
              </Badge>
            ))}
          </div>
          {finding.note && <p className="text-[12px] mt-0.5 text-muted-foreground">{finding.note}</p>}
        </div>
      </label>
      <div className="shrink-0">
        <ApplyButton size="sm" variant="ghost" label="Apply" applied={applied} onApply={(signal) => onApply(finding, signal)} />
      </div>
    </div>
  );
});

export const DescriptionFindingRow = memo(function DescriptionFindingRow({
  finding,
  checked,
  applied,
  onToggle,
  onApply,
}: RowProps<DoctorDescriptionFinding>) {
  const key = descriptionKey(finding);
  return (
    <div className={ROW_CLASS}>
      <label className={LABEL_CLASS}>
        <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(next) => onToggle(key, next)} />
        <div className="min-w-0 flex-1">
          <span className="text-[13px] code font-medium">{qualifiedName(finding.schema, finding.table)}</span>
          {finding.note && <p className="text-[12.5px] mt-0.5 text-foreground">{finding.note}</p>}
          {finding.columns.length > 0 && (
            <dl className="mt-1.5 grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12px]">
              {finding.columns.map(({ column, help }) => (
                <Fragment key={column}>
                  <dt className="code truncate text-muted-foreground-faint" title={column}>
                    {column}
                  </dt>
                  <dd className="text-muted-foreground">{help}</dd>
                </Fragment>
              ))}
            </dl>
          )}
        </div>
      </label>
      <div className="shrink-0">
        <ApplyButton size="sm" variant="ghost" label="Apply" applied={applied} onApply={(signal) => onApply(finding, signal)} />
      </div>
    </div>
  );
});

export const RelationshipFindingRow = memo(function RelationshipFindingRow({
  finding,
  checked,
  applied,
  onToggle,
  onApply,
}: RowProps<DoctorRelationshipFinding>) {
  const key = relationshipKey(finding);
  return (
    <div className={ROW_CLASS}>
      <label className={LABEL_CLASS}>
        <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(next) => onToggle(key, next)} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap text-[13px]">
            <span className="code">{qualifiedName(finding.fromSchema, finding.fromTable)}</span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground-faint" />
            <span className="code">{qualifiedName(finding.toSchema, finding.toTable)}</span>
            <span className="text-[12px] text-muted-foreground-faint">
              on {finding.pairs.map((p) => `${p.from} = ${p.to}`).join(" AND ")}
            </span>
            {finding.label && (
              <Badge variant="secondary" className="shrink-0">
                {finding.label}
              </Badge>
            )}
            <MatchBadge sample={finding.sample} />
          </div>
          {finding.note && <p className="text-[12px] mt-0.5 text-muted-foreground">{finding.note}</p>}
          {finding.joinHint && <p className="text-[12px] mt-0.5 text-muted-foreground-faint">hint: {finding.joinHint}</p>}
        </div>
      </label>
      <div className="shrink-0">
        <ApplyButton size="sm" variant="ghost" label="Apply" applied={applied} onApply={(signal) => onApply(finding, signal)} />
      </div>
    </div>
  );
});
