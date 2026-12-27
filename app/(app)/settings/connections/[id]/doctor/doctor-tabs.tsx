"use client";

import { FileText, ListTree, Loader2, Tags, Waypoints, type LucideIcon } from "lucide-react";
import { DOCTOR_PHASES, type DoctorPhase } from "@/lib/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type DoctorTab = "overview" | DoctorPhase;

export const DOCTOR_TABS: [DoctorTab, ...DoctorTab[]] = ["overview", ...DOCTOR_PHASES];

const TASK_TITLES: Record<DoctorPhase, string> = {
  labels: "Name tables",
  descriptions: "Describe",
  relationships: "Find relationships",
};

const TASK_ICONS: Record<DoctorPhase, LucideIcon> = {
  labels: Tags,
  descriptions: FileText,
  relationships: Waypoints,
};

export interface TaskProgress {
  running: boolean;
  done: number;
  total: number;
}

export interface DoctorTabsProps {
  value: DoctorTab;
  onValueChange(tab: DoctorTab): void;
  progress: Record<DoctorPhase, TaskProgress>;
  children: React.ReactNode;
}

export function DoctorTabs({ value, onValueChange, progress, children }: DoctorTabsProps) {
  return (
    <Tabs orientation="vertical" value={value} onValueChange={(next) => onValueChange(next as DoctorTab)} className="gap-6">
      <TabsList variant="line" className="w-48 shrink-0">
        <TabsTrigger value="overview" className="cursor-pointer">
          <ListTree /> Overview
        </TabsTrigger>
        {DOCTOR_PHASES.map((phase) => {
          const Icon = TASK_ICONS[phase];
          const { running, done, total } = progress[phase];
          return (
            <TabsTrigger key={phase} value={phase} className="cursor-pointer">
              <Icon /> {TASK_TITLES[phase]}
              {running && (
                <span className="ml-auto flex items-center gap-1 text-muted-foreground">
                  {total > 0 && `${done}/${total}`}
                  <Loader2 className="animate-spin" />
                </span>
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
      <TabsContent value={value} className="min-w-0 flex flex-col gap-4">
        {children}
      </TabsContent>
    </Tabs>
  );
}
