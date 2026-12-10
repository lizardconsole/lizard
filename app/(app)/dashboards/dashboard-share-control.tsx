"use client";

import { Lock, Globe } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type DashboardVisibility = "private" | "public";

interface DashboardShareControlProps {
  shared: boolean;
  onChange(shared: boolean): void;
}

export function DashboardShareControl({ shared, onChange }: DashboardShareControlProps) {
  const visibility: DashboardVisibility = shared ? "public" : "private";
  return (
    <div className="space-y-2">
      <Tabs value={visibility} onValueChange={(v) => onChange(v === "public")}>
        <TabsList size="sm">
          <TabsTrigger value="private">
            <Lock className="size-3" /> Private
          </TabsTrigger>
          <TabsTrigger value="public">
            <Globe className="size-3" /> Public
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
        {visibility === "private" && "Only you and admins can see it."}
        {visibility === "public" &&
          "Anyone who can read at least one of its panels' connections can see it, with only the panels they can read."}
      </p>
    </div>
  );
}
