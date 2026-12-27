"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { History, Plus, RotateCcw } from "lucide-react";
import type { EditableDashboard } from "@/lib/types";
import { request } from "@/lib/request";
import { pluralize } from "@/lib/pluralize";
import type { DashboardExport } from "@/lib/dashboard-export";
import { Button } from "@/components/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/hooks/alert";
import { useDashboard, useDashboards } from "@/components/charts/hooks";
import { createDashboardFromExport } from "../../create-dashboard-from-export";
import { DashboardSaveDialog } from "../../dashboard-save-dialog";

interface DashboardVersionSummary {
  id: number;
  name: string;
  createdAt: string;
  createdByName: string | null;
  panelCount: number;
}

interface HistoryTabProps {
  dash: EditableDashboard;
}

export function HistoryTab({ dash }: HistoryTabProps) {
  const qc = useQueryClient();
  const router = useRouter();
  const confirmRestore = useConfirm({ confirmLabel: "Restore", destructive: false });
  const [restoring, setRestoring] = useState(false);
  const [copying, setCopying] = useState<DashboardVersionSummary | null>(null);

  const { data: versions } = useQuery<DashboardVersionSummary[]>({
    queryKey: ["dashboard-versions", dash.id],
    queryFn: ({ signal }) => request<DashboardVersionSummary[]>(`/api/dashboards/${dash.id}/versions`, { signal }),
  });

  const restore = async (version: DashboardVersionSummary) => {
    const ok = await confirmRestore("Replace the current dashboard with this version?", {
      description: `This replaces every current panel with the ${pluralize(version.panelCount, "panel")} from the version saved ${version.createdAt}. This can't be undone.`,
    });
    if (!ok) return;
    setRestoring(true);
    try {
      await request.post(`/api/dashboards/${dash.id}/versions/${version.id}/restore`);
      void useDashboard.invalidate(qc, dash.id, { results: true });
      toast("Dashboard restored");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't restore this version");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <>
      <p className="text-[12px] text-muted-foreground">
        A new version is saved every time panel edits are saved from the dashboard view. Keeps the most recent 100 per dashboard.
      </p>
      {versions === undefined ? (
        <Skeleton className="h-40 w-full" />
      ) : versions.length === 0 ? (
        <Card className="px-6 py-10 text-center text-[13px] text-muted-foreground">
          No saved versions yet — edit and save panels from the dashboard view to start building history.
        </Card>
      ) : (
        versions.map((v) => (
          <Card key={v.id} className="p-3">
            <div className="flex items-center gap-3">
              <History className="size-3.5 shrink-0 text-muted-foreground-faint" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{v.createdAt}</div>
                <p className="text-[11.5px] text-muted-foreground-faint">
                  {pluralize(v.panelCount, "panel")}
                  {v.createdByName ? ` · saved by ${v.createdByName}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button variant="secondary" size="sm" onClick={() => setCopying(v)}>
                  <Plus className="size-3.5" /> New dashboard
                </Button>
                <Button variant="secondary" size="sm" disabled={restoring} onClick={() => restore(v)}>
                  <RotateCcw className="size-3.5" /> Restore
                </Button>
              </div>
            </div>
          </Card>
        ))
      )}

      <DashboardSaveDialog
        open={!!copying}
        onOpenChange={(o) => !o && setCopying(null)}
        title="New dashboard from this version"
        description="Copies every panel and variable from this version. The copy belongs to you."
        defaultName={copying ? `${copying.name} (${copying.createdAt})` : ""}
        defaultTags={dash.tags}
        defaultShared={dash.shared}
        submitLabel="Create"
        onSubmit={async ({ name, tags, shared, teams }) => {
          if (!copying) return;
          const snapshot = await request<DashboardExport>(`/api/dashboards/${dash.id}/versions/${copying.id}`);
          const newId = await createDashboardFromExport(snapshot, { name, tags, shared, teams });
          useDashboards.invalidate(qc);
          router.push(`/dashboards/${newId}`);
        }}
      />
    </>
  );
}
