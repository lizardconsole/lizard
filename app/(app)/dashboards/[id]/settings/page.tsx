"use client";

import { config } from "@/config/client";
import type { EditableDashboard, IdParams } from "@/lib/types";
import { useMemo } from "react";
import { request } from "@/lib/request";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { useDashboard, useDashboards, useDashboardsHref } from "@/components/charts/hooks";
import { createQuerySchema } from "@/hooks/query-schema";
import { ArrowDownUp, History, SlidersHorizontal, Stethoscope, Variable } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { IndexDoctorTab } from "./doctor/index-doctor-tab";
import { GeneralTab } from "./general-tab";
import { VariablesTab } from "./variables-tab";
import { HistoryTab } from "./history-tab";
import { JsonTab } from "./json-tab";
import type { DashboardPatch } from "./settings-tab-props";

const SETTINGS_TABS = ["general", "variables", "history", "json", "doctor"] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

const useSettingsTabParam = createQuerySchema({ tab: z.enum(SETTINGS_TABS).default("general") });

export default function DashboardSettingsPage() {
  const { id } = useParams<IdParams>();
  const { loading: authLoading } = useAuth();
  const [{ tab: requestedTab }, setTabParam] = useSettingsTabParam();
  const tab = requestedTab === "doctor" && !config.features.ai ? "general" : requestedTab;
  const qc = useQueryClient();
  const dashboardsHref = useDashboardsHref();

  async function patch(fields: DashboardPatch) {
    try {
      await request.patch(`/api/dashboards/${id}`, fields);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save changes");
      throw e;
    }
    void useDashboard.invalidate(qc, id, { results: !!fields.variables });
    qc.invalidateQueries({ queryKey: ["dashboard-tags"] });
    useDashboards.invalidate(qc);
  }

  const { data: view, isPending } = useDashboard(id);
  const canChange = !!view?.permissions.has("edit");
  const { data: definition, error } = useQuery({ ...useDashboard.definition(id), enabled: canChange });
  const dash = useMemo((): EditableDashboard | null => (view && definition ? { ...view, ...definition } : null), [view, definition]);

  useRequireAccess(canChange, { loading: authLoading || isPending, fallback: `/dashboards/${id}` });

  if (!dash && error) return <div className="text-destructive">{error.message}</div>;
  if (!dash) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className="container mx-auto">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: "Dashboards", link: dashboardsHref },
          { label: dash.name, link: `/dashboards/${id}` },
          { label: "Settings" },
        ]}
      />
      <h1 className="text-lg font-semibold mb-5">Dashboard settings</h1>

      <Tabs value={tab} onValueChange={(next) => setTabParam({ tab: next as SettingsTab })}>
        <TabsList className="mb-5">
          <TabsTrigger value="general">
            <SlidersHorizontal /> General
          </TabsTrigger>
          <TabsTrigger value="variables">
            <Variable /> Variables
          </TabsTrigger>
          <TabsTrigger value="history">
            <History /> History
          </TabsTrigger>
          <TabsTrigger value="json">
            <ArrowDownUp /> Import / export
          </TabsTrigger>
          {config.features.ai && (
            <TabsTrigger value="doctor">
              <Stethoscope /> Doctor
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="general" className="space-y-4" keepMounted>
          <GeneralTab dash={dash} patch={patch} />
        </TabsContent>
        <TabsContent value="variables" className="space-y-3">
          <VariablesTab dash={dash} patch={patch} />
        </TabsContent>
        <TabsContent value="history" className="space-y-3">
          <HistoryTab dash={dash} />
        </TabsContent>
        <TabsContent value="json" className="space-y-4" keepMounted>
          <JsonTab dash={dash} />
        </TabsContent>
        {config.features.ai && (
          <TabsContent value="doctor">
            <IndexDoctorTab dashboardId={id} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
