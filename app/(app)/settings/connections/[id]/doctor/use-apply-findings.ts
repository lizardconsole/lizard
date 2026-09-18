"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { DoctorRelationshipFinding, DoctorTableFinding } from "@/lib/types";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { request } from "@/lib/request";
import { useConnections } from "../../../use-connections";
import { relationshipKey, tableKey } from "./finding-rows";

export interface ApplySelection {
  tables: DoctorTableFinding[];
  relationships: DoctorRelationshipFinding[];
}

export interface ApplyResult {
  tables: number;
  relationships: number;
}

function summarize(result: ApplyResult): string {
  const bits: string[] = [];
  if (result.tables) bits.push(`${result.tables} ${result.tables === 1 ? "label" : "labels"}`);
  if (result.relationships) {
    bits.push(`${result.relationships} ${result.relationships === 1 ? "relationship" : "relationships"}`);
  }
  return bits.length ? `Applied ${bits.join(" and ")}.` : "Nothing left to apply.";
}

export type ApplyFn = (selection: ApplySelection, signal: AbortSignal) => Promise<ApplyResult>;

export function useApplyFindings(connectionId: string): [Set<string>, ApplyFn] {
  const qc = useQueryClient();
  const [applied, setApplied] = useState<Set<string>>(new Set());

  const apply = useCallback(
    async (selection: ApplySelection, signal: AbortSignal) => {
      const result = await request.post<ApplyResult>(
        "/api/ai/doctor/apply",
        {
          connectionId,
          tables: selection.tables.map((t) => ({
            schema: t.schema,
            table: t.table,
            label: t.label,
            tags: t.tags,
            note: t.note,
          })),
          relationships: selection.relationships.map((r) => ({
            fromSchema: r.fromSchema,
            fromTable: r.fromTable,
            toSchema: r.toSchema,
            toTable: r.toTable,
            pairs: r.pairs,
            label: r.label,
            joinHint: r.joinHint,
          })),
        },
        { signal },
      );
      setApplied((prev) => {
        const next = new Set(prev);
        for (const t of selection.tables) next.add(tableKey(t));
        for (const r of selection.relationships) next.add(relationshipKey(r));
        return next;
      });
      useConnections.invalidate(qc);
      useConnectionSchemas.invalidate(qc);
      qc.invalidateQueries({ queryKey: ["schema-meta"] });
      qc.invalidateQueries({ queryKey: ["table-meta"] });
      qc.invalidateQueries({ queryKey: ["connection-catalog"] });
      toast.success(summarize(result));
      return result;
    },
    [connectionId, qc],
  );

  return [applied, apply];
}
