"use client";

import { ListTree, Loader2, Tags, Waypoints, type LucideIcon } from "lucide-react";
import { DOCTOR_PHASES, type DoctorPhase } from "@/lib/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type DoctorTab = "overview" | DoctorPhase;

export const DOCTOR_TABS: [DoctorTab, ...DoctorTab[]] = ["overview", ...DOCTOR_PHASES];

const TASK_TITLES: Record<DoctorPhase, string> = {
  labels: "Name tables",
  relationships: "Find relationships",
};

const TASK_ICONS: Record<DoctorPhase, LucideIcon> = {
  labels: Tags,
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

interface TabLabelProps {
  title: string;
  progress?: TaskProgress;
}

function TabLabel({ title, progress }: TabLabelProps) {
  const counted = progress?.running && progress.total > 0;
  const pct = counted ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex items-center gap-1.5 text-[13px]">
        {title}
        {counted && (
          <span className="font-normal text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
            {progress.done}/{progress.total}
          </span>
        )}
        {progress?.running && <Loader2 className="size-3.5 animate-spin text-primary" />}
      </span>
      {counted && (
        <span className="block h-1 rounded-full overflow-hidden" style={{ background: "var(--muted)" }}>
          <span className="block h-full bg-primary transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </span>
      )}
    </span>
  );
}

const TRIGGER_CLASS = [
  "h-auto flex-none items-start rounded-lg whitespace-normal px-3 py-2.5 text-left",
  "border border-border bg-card text-foreground/80 shadow-xs hover:bg-muted hover:text-foreground",
  "data-active:border-primary/40 data-active:bg-primary/10 data-active:text-primary data-active:shadow-none",
  "dark:data-active:border-primary/40 dark:data-active:bg-primary/15 dark:data-active:text-primary",
].join(" ");

export function DoctorTabs({ value, onValueChange, progress, children }: DoctorTabsProps) {
  return (
    <Tabs
      orientation="vertical"
      value={value}
      onValueChange={(next) => onValueChange(next as DoctorTab)}
      className="flex-col md:flex-row items-stretch gap-4"
    >
      <TabsList className="w-full md:w-56 shrink-0 items-stretch gap-1.5 rounded-none bg-transparent p-0">
        <TabsTrigger value="overview" className={TRIGGER_CLASS}>
          <ListTree className="mt-0.5" />
          <TabLabel title="Overview" />
        </TabsTrigger>
        {DOCTOR_PHASES.map((phase) => {
          const Icon = TASK_ICONS[phase];
          return (
            <TabsTrigger key={phase} value={phase} className={TRIGGER_CLASS}>
              <Icon className="mt-0.5" />
              <TabLabel title={TASK_TITLES[phase]} progress={progress[phase]} />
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
