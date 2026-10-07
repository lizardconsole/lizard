"use client";

import { usePermission } from "@/hooks/permission";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { ChartColumn, Plus } from "lucide-react";
import type { BlockSpec, QueryRequest, QueryResult } from "@/lib/types";
import { request } from "@/lib/request";
import { suggestCharts } from "@/lib/charts/suggest";
import { BlockRenderer } from "./block-renderer";
import { SpecControls } from "./spec-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";
import { useDashboards } from "./use-dashboards";
import { v7 } from "@/lib/uuid";

interface VisualizeButtonProps {
  result: QueryResult;
  source: QueryRequest;
}

interface SavedDashboard {
  id: string;
  name: string;
}

export function VisualizeButton({ result, source }: VisualizeButtonProps) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const { canEdit } = usePermission();
  const suggestions = useMemo(() => suggestCharts(result), [result]);
  const [spec, setSpec] = useState<BlockSpec | null>(null);
  const [dashboardId, setDashboardId] = useState("");
  const [newDashName, setNewDashName] = useState("");
  const [savedTo, setSavedTo] = useState<SavedDashboard | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: dashboardsPage } = useDashboards({ enabled: open });
  const dashboards = dashboardsPage?.rows;
  const dashboardOptions = useMemo(
    () => [
      {
        value: "new",
        label: (
          <span className="flex items-center gap-1">
            <Plus className="size-3.5" /> New dashboard…
          </span>
        ),
      },
      ...(dashboards?.map((d) => ({ value: d.id, label: d.name })) ?? []),
    ],
    [dashboards],
  );

  const openModal = () => {
    const best = suggestions[0];
    if (!best) return;
    setSpec({
      title: "New chart",
      query: {
        target: source.target,
        connections: source.connections,
        sql: source.sql,
        dialect: source.dialect,
      },
      view: best.view,
    });
    setSavedTo(null);
    setOpen(true);
  };

  const addToDashboard = async () => {
    if (!spec) return;
    setSaving(true);
    try {
      let id = dashboardId;
      let name = dashboards?.find((d) => d.id === id)?.name ?? "";
      if (!id) {
        const d = await request.post<SavedDashboard>("/api/dashboards", {
          name: newDashName || "My dashboard",
        });
        id = d.id;
        name = d.name;
      }
      await request.post(`/api/dashboards/${id}/panels`, { id: v7(), spec });
      useDashboards.invalidate(qc);
      setSavedTo({ id, name });
    } finally {
      setSaving(false);
    }
  };

  if (!canEdit) return null;

  return (
    <>
      <Button variant="secondary" size="sm" onClick={openModal}>
        <ChartColumn className="size-3.5" /> Visualize
      </Button>
      {open && spec && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent showCloseButton className="w-220 max-w-[94vw] sm:max-w-[94vw] max-h-[90vh] overflow-y-auto p-5">
            <DialogHeader>
              <DialogTitle>Visualize result</DialogTitle>
            </DialogHeader>
            <div className="flex gap-5 flex-col sm:flex-row min-w-0">
              <div className="flex-1 min-w-0 panel p-3" style={{ background: "var(--background)" }}>
                <Input
                  value={spec.title}
                  onChange={(e) => setSpec({ ...spec, title: e.target.value })}
                  className="h-7 max-w-48 text-[13px] font-medium mb-2"
                />
                <BlockRenderer spec={spec} result={result} height={320} />
              </div>
              <div className="w-64 shrink-0 sm:max-h-[calc(90vh-6rem)] sm:overflow-y-auto sm:pr-1">
                <SpecControls spec={spec} result={result} onChange={setSpec} />
                <div className="mt-5 pt-4 border-t">
                  <label className="label">Add to dashboard</label>
                  <DataSelect
                    items={dashboardOptions}
                    value={dashboardOptions.find((o) => o.value === (dashboardId || "new")) ?? null}
                    onChange={(o) => setDashboardId(!o || o.value === "new" ? "" : o.value)}
                    className="mb-2 w-full"
                  />
                  {!dashboardId && (
                    <Input
                      className="mb-2"
                      placeholder="Dashboard name"
                      value={newDashName}
                      onChange={(e) => setNewDashName(e.target.value)}
                    />
                  )}
                  {savedTo ? (
                    <Link href={`/dashboards/${savedTo.id}`} className="btn btn-primary w-full justify-center">
                      Saved ✓ — open “{savedTo.name}”
                    </Link>
                  ) : (
                    <Button className="w-full justify-center" disabled={saving} onClick={addToDashboard}>
                      {saving ? "Saving…" : "Add to dashboard"}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
