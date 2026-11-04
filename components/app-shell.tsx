"use client";

import type { ChildrenProps } from "@/lib/types";
import { usePathname } from "next/navigation";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { Sidebar } from "@/components/sidebar";
import { SIDEBAR_OPEN_PREF_KEY } from "@/components/sidebar/pref-keys";
import { usePref } from "@/hooks/pref";
import { CommandPaletteProvider, CommandPaletteTrigger } from "@/components/command-palette";
import { AlertProvider } from "@/hooks/alert";
import { ExportStreams } from "@/components/export-streams";
import { cn } from "@/lib/utils";

export function AppShell({ children }: ChildrenProps) {
  const fullBleed = usePathname().startsWith("/ai");
  const [sidebarOpen, setSidebarOpen] = usePref(SIDEBAR_OPEN_PREF_KEY, true);

  return (
    <AlertProvider>
      <ExportStreams />
      <CommandPaletteProvider>
        <SidebarProvider
          open={sidebarOpen}
          onOpenChange={setSidebarOpen}
          className="h-svh overflow-hidden print:h-auto print:overflow-visible"
          style={{ "--sidebar-width": "17rem" } as React.CSSProperties}
        >
          <Sidebar />
          <SidebarInset
            className={cn(
              "relative h-svh scrollbar-thin print:h-auto print:overflow-visible print:p-0",
              fullBleed ? "overflow-hidden p-0" : "overflow-auto p-4",
            )}
            style={{ scrollbarGutter: "stable" }}
          >
            <CommandPaletteTrigger className="absolute right-4 top-2 z-20 max-md:hidden print:hidden" />
            {children}
          </SidebarInset>
        </SidebarProvider>
      </CommandPaletteProvider>
    </AlertProvider>
  );
}
