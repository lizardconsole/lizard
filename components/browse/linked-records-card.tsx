"use client";

// Phase 8.5 — M2M linked records. A junction table (two single-column FKs) is
// rendered as a chip list on both parent records; add/remove just insert or
// delete a junction row through the existing generic row create/delete
// endpoints — no new write path needed.
import { Fragment, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/request";
import { useTableMeta } from "./use-table-meta";
import { dataApiUrl } from "./data-api";
import { ReferencePickerModal } from "./reference-picker-modal";
import { Button } from "@/components/ui/button";
import { effectiveKey } from "@/lib/introspect/heuristics";
import { X } from "lucide-react";

// junctionSchema/otherSchema are undefined when this connection has no real
// schema (see supportsSchemas) — junction and "other" are always the same
// connection for an M2M relationship, so both share that one resolution,
// already decided by the caller (record page's `relations` construction).
interface Target {
  connection: string;
  junctionSchema: string | undefined;
  junctionTable: string;
  selfFkColumn: string;
  otherFkColumn: string;
  otherSchema: string | undefined;
  otherTable: string;
}

interface LinkedRows {
  rows: Record<string, unknown>[];
  total: number;
}

export function LinkedRecordsCard({ title, target, selfValue }: { title: string; target: Target; selfValue: unknown }) {
  const qc = useQueryClient();
  const [linking, setLinking] = useState(false);

  const { meta: junctionMeta } = useTableMeta(target.connection, target.junctionSchema, target.junctionTable);

  const key = [
    "linked",
    target.connection,
    target.junctionSchema,
    target.junctionTable,
    target.selfFkColumn,
    target.otherFkColumn,
    String(selfValue),
  ];

  // every call here targets the junction table on the junction's connection
  const junctionUrl = (path?: string, params?: Record<string, string | undefined>) =>
    dataApiUrl({
      connection: target.connection,
      table: target.junctionTable,
      path,
      schema: target.junctionSchema,
      params,
    });

  const { data } = useQuery<LinkedRows>({
    queryKey: key,
    queryFn: () =>
      request<LinkedRows>(
        junctionUrl("linked", {
          selfFkColumn: target.selfFkColumn,
          otherFkColumn: target.otherFkColumn,
          otherSchema: target.otherSchema,
          otherTable: target.otherTable,
          selfValue: String(selfValue),
        }),
      ),
    enabled: selfValue != null && !!junctionMeta,
  });

  async function unlink(junctionRow: Record<string, unknown>) {
    if (!junctionMeta) return;
    // Many junction tables (Laravel pivot migrations especially) have neither
    // a primary key nor a unique constraint — just plain, non-unique indexes
    // on each FK column individually. We can't trust an arbitrary non-unique
    // index to identify one row, but the FK pair itself always can: that pair
    // *is* what a link is, by definition, whether or not the DB enforces it.
    const junctionPkCols = effectiveKey(junctionMeta.table);
    const junctionKey = junctionPkCols.length > 0 ? junctionPkCols : [target.selfFkColumn, target.otherFkColumn];
    const pk: Record<string, unknown> = {};
    for (const k of junctionKey) pk[k] = junctionRow[k];
    try {
      await request.del(junctionUrl("row"), { pk });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not unlink");
      return;
    }
    qc.invalidateQueries({ queryKey: key });
  }

  async function link(otherId: string) {
    try {
      await request.post(junctionUrl(), {
        [target.selfFkColumn]: selfValue,
        [target.otherFkColumn]: otherId,
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not link");
      return;
    }
    qc.invalidateQueries({ queryKey: key });
    setLinking(false);
  }

  const rows = data?.rows ?? [];

  return (
    <div className="panel p-4 min-w-0">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-[13.5px] font-semibold truncate">{title}</span>
        <span className="tag code" style={{ fontSize: 10 }}>
          {[target.otherSchema, target.otherTable].filter(Boolean).join(".")}
        </span>
        <span className="flex-1" />
        {/* Linking/unlinking writes rows to the junction table, so it follows
            the same per-user write permission as every other row control —
            this card was reading junctionMeta for its key but never its
            `writable`, so it showed link/unlink to read-only users. */}
        {junctionMeta?.writable && (
          <Button variant="secondary" size="sm" onClick={() => setLinking(true)}>
            ＋ Link
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
          Nothing linked yet.
        </p>
      ) : (
        <Fragment>
          <div className="flex flex-wrap gap-2">
            {rows.map((r, i) => (
              <span key={i} className="tag" style={{ color: "var(--foreground)" }}>
                {String(r.__label ?? r.__other_id)}
                {junctionMeta?.writable && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ml-1.5"
                    style={{ color: "var(--muted-foreground-faint)" }}
                    title="Unlink"
                    onClick={() => unlink(r)}
                  >
                    <X />
                  </Button>
                )}
              </span>
            ))}
          </div>
          {data != null && data.total > rows.length && (
            <p className="text-xs mt-1.5" style={{ color: "var(--muted-foreground-faint)" }}>
              showing {rows.length} of {data.total}
            </p>
          )}
        </Fragment>
      )}

      {linking && (
        <ReferencePickerModal
          target={{
            connection: target.connection,
            schema: target.otherSchema,
            table: target.otherTable,
            column: junctionMeta?.columns.find((c) => c.col.name === target.otherFkColumn)?.ref?.column ?? "",
          }}
          title={`Link ${target.otherTable}`}
          onPick={(id) => link(id)}
          onClose={() => setLinking(false)}
        />
      )}
    </div>
  );
}
