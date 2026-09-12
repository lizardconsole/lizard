"use client";

import { ArrowRight } from "lucide-react";
import type { DoctorRelationshipFinding, DoctorTableFinding } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { tagChipStyle } from "@/lib/data/tag-colors";

export function tableKey(t: DoctorTableFinding): string {
  return `${t.schema}.${t.table}`;
}

export function relationshipKey(r: DoctorRelationshipFinding): string {
  return `${r.fromSchema}.${r.fromTable}|${r.toSchema}.${r.toTable}|${r.pairs.map((p) => `${p.from}>${p.to}`).join(",")}`;
}

interface RowProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export function TableFindingRow({ finding, checked, onCheckedChange }: RowProps & { finding: DoctorTableFinding }) {
  return (
    <label className="flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-muted/40 rounded-md">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={onCheckedChange} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-[13.5px]">{finding.label}</span>
          <span className="text-[12px] code" style={{ color: "var(--muted-foreground-faint)" }}>
            {tableKey(finding)}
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
  );
}

export function RelationshipFindingRow({
  finding,
  checked,
  onCheckedChange,
}: RowProps & { finding: DoctorRelationshipFinding }) {
  return (
    <label className="flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-muted/40 rounded-md">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={onCheckedChange} />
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
  );
}
