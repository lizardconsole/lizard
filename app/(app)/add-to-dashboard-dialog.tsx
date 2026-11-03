"use client";

import { useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { BlockSpec } from "@/lib/types";
import type { CreatedResponse } from "@/lib/types/route";
import { request } from "@/lib/request";
import { v7 } from "@/lib/uuid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { Dialog } from "@/components/dialog";
import { useDashboards } from "@/components/charts/use-dashboards";

const NEW_DASHBOARD = "new";

export interface AddToDashboardDialogProps {
  spec: BlockSpec;
  defaultTitle?: string;
  onClose(): void;
}

export function AddToDashboardDialog({ spec, defaultTitle = "", onClose }: AddToDashboardDialogProps) {
  const id = useId();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: dashboardsPage } = useDashboards();
  const [dashboardId, setDashboardId] = useState(NEW_DASHBOARD);
  const [title, setTitle] = useState(defaultTitle);
  const [dashboardName, setDashboardName] = useState(defaultTitle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options = useMemo(
    () => [
      {
        value: NEW_DASHBOARD,
        label: (
          <span className="flex items-center gap-1">
            <Plus className="size-3.5" /> New dashboard…
          </span>
        ),
      },
      ...(dashboardsPage?.rows.map((d) => ({ value: d.id, label: d.name })) ?? []),
    ],
    [dashboardsPage],
  );

  const creating = dashboardId === NEW_DASHBOARD;
  const panelTitle = title.trim() || spec.title || "Untitled panel";
  const canSubmit = !saving && (!creating || !!dashboardName.trim());

  async function submit() {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const panelSpec = { ...spec, title: panelTitle };
      const target = creating
        ? (await request.post<CreatedResponse>("/api/dashboards/from-query", { name: dashboardName.trim(), spec: panelSpec })).id
        : (await request.post(`/api/dashboards/${dashboardId}/panels`, { id: v7(), spec: panelSpec }), dashboardId);
      useDashboards.invalidate(qc);
      router.push(`/dashboards/${target}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Add to dashboard"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!canSubmit} onClick={submit}>
            {saving ? "Adding…" : "Add panel"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor={`${id}-title`}>
            Panel title
          </label>
          <Input id={`${id}-title`} autoFocus value={title} placeholder="Untitled panel" onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label className="label">Dashboard</label>
          <DataSelect
            items={options}
            value={options.find((o) => o.value === dashboardId) ?? null}
            onChange={(o) => setDashboardId(o?.value ?? NEW_DASHBOARD)}
            className="w-full"
          />
        </div>
        {creating && (
          <div>
            <label className="label" htmlFor={`${id}-dashboard`}>
              New dashboard name
            </label>
            <Input
              id={`${id}-dashboard`}
              value={dashboardName}
              placeholder="e.g. Growth overview"
              onChange={(e) => setDashboardName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </div>
        )}
        {error && (
          <p className="text-[12.5px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
