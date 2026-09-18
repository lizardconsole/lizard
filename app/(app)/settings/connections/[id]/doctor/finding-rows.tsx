"use client";

import { memo } from "react";
import { ArrowRight } from "lucide-react";
import type { DoctorRelationshipFinding, DoctorTableFinding } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { tagChipStyle } from "@/lib/data/tag-colors";
import { ApplyButton } from "./apply-button";
import { MatchBadge } from "./match-badge";

export function tableKey(t: DoctorTableFinding): string {
  return `${t.schema}.${t.table}`;
}

export function relationshipKey(r: DoctorRelationshipFinding): string {
  return `${r.fromSchema}.${r.fromTable}|${r.toSchema}.${r.toTable}|${r.pairs.map((p) => `${p.from}>${p.to}`).join(",")}`;
}

interface RowProps<T> {
  finding: T;
  checked: boolean;
  applied: boolean;
  onToggle: (key: string, checked: boolean) => void;
  onApply: (finding: T, signal: AbortSignal) => Promise<unknown>;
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
            <span className="text-[12px] code" style={{ color: "var(--muted-foreground-faint)" }}>
              {key}
            </span>
            {finding.tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="shrink-0" style={tagChipStyle(tag)}>
                {tag}
              </Badge>
            ))}
          </div>
          {finding.note && (
            <p className="text-[12px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
              {finding.note}
            </p>
          )}
        </div>
      </label>
      <div className="shrink-0">
        <ApplyButton
          size="sm"
          variant="ghost"
          label="Apply"
          applied={applied}
          onApply={(signal) => onApply(finding, signal)}
        />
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
            <span className="code">
              {finding.fromSchema}.{finding.fromTable}
            </span>
            <ArrowRight className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
            <span className="code">
              {finding.toSchema}.{finding.toTable}
            </span>
            <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              on {finding.pairs.map((p) => `${p.from} = ${p.to}`).join(" AND ")}
            </span>
            {finding.label && (
              <Badge variant="secondary" className="shrink-0">
                {finding.label}
              </Badge>
            )}
            <MatchBadge sample={finding.sample} />
          </div>
          {finding.note && (
            <p className="text-[12px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
              {finding.note}
            </p>
          )}
          {finding.joinHint && (
            <p className="text-[12px] mt-0.5" style={{ color: "var(--muted-foreground-faint)" }}>
              hint: {finding.joinHint}
            </p>
          )}
        </div>
      </label>
      <div className="shrink-0">
        <ApplyButton
          size="sm"
          variant="ghost"
          label="Apply"
          applied={applied}
          onApply={(signal) => onApply(finding, signal)}
        />
      </div>
    </div>
  );
});
