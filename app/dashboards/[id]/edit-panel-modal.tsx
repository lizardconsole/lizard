"use client";

import { useEffect, useState } from "react";
import type { BlockSpec, DashboardVariable, Panel, QueryResult } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { SqlEditor } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";

export function EditPanelModal({
  panel,
  variables,
  onClose,
  onSaved,
}: {
  panel: Panel;
  variables: DashboardVariable[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [spec, setSpec] = useState<BlockSpec>(panel.spec);
  const [sql, setSql] = useState(panel.spec.query.sql);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (s: BlockSpec) => {
    setBusy(true);
    setQueryError(null);
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: s.query.target,
          connections: s.query.connections,
          sql: substituteVariables(s.query.sql, variables),
          dialect: s.query.dialect,
        }),
      });
      const body = await res.json();
      if (!res.ok) setQueryError(body.error ?? "query failed");
      else setResult(body);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    run(panel.spec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sqlDirty = sql !== spec.query.sql;
  const runEdited = () => {
    const next = { ...spec, query: { ...spec.query, sql } };
    setSpec(next);
    run(next);
  };

  const save = async () => {
    const res = await fetch(`/api/panels/${panel.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? "Couldn't save panel");
    }
    onSaved();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton fullScreen>
        <div className="min-h-0 flex-1 flex flex-col p-5 gap-4">
          <div className="text-[14px] font-semibold pr-8">Edit panel</div>

          <div className="flex-1 min-h-0 flex gap-5 min-w-0">
            <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
              <div
                className="flex-1 min-h-0 panel p-3 flex flex-col"
                style={{ background: "var(--background)" }}
              >
                <div className="text-[13px] font-medium mb-2 shrink-0">{spec.title}</div>
                <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
                  {queryError ? (
                    <div
                      className="rounded-md border px-4 py-3 text-[13px]"
                      style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
                    >
                      {queryError}
                    </div>
                  ) : result ? (
                    <BlockRenderer spec={spec} result={result} height="100%" />
                  ) : (
                    <Skeleton className="h-full w-full" />
                  )}
                </div>
              </div>

              <div className="shrink-0 space-y-2">
                <SqlEditor value={sql} onChange={setSql} minRows={5} />
                <div className="flex items-center gap-2">
                  <Button variant="secondary" disabled={busy || !sql.trim()} onClick={runEdited}>
                    {busy ? "Running…" : "Run preview"}
                  </Button>
                  {sqlDirty && (
                    <span className="text-[12px]" style={{ color: "var(--warning)" }}>
                      SQL changed — run preview before saving
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="w-72 shrink-0 min-h-0 flex flex-col gap-3">
              <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
                {result ? (
                  <SpecControls spec={spec} result={result} onChange={setSpec} />
                ) : (
                  <Skeleton className="h-24 w-full" />
                )}
              </div>
              <AsyncButton className="w-full justify-center shrink-0" disabled={busy || sqlDirty} onClick={save}>
                Save changes
              </AsyncButton>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
