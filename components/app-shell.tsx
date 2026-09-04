"use client";

import { usePathname } from "next/navigation";
import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import { Sidebar } from "@/components/sidebar";
import { SIDEBAR_OPEN_PREF_KEY } from "@/components/sidebar/pref-keys";
import { usePref } from "@/hooks/use-pref";
import { CommandPaletteProvider, CommandPaletteTrigger } from "@/components/command-palette";
import { AlertProvider } from "@/hooks/alert";
import { ExportProgress } from "@/components/export-progress";
import { cn } from "@/lib/utils";

export function AppShell({ children }: { children: React.ReactNode }) {
  const fullBleed = usePathname().startsWith("/ai");
  const [sidebarOpen, setSidebarOpen] = usePref(SIDEBAR_OPEN_PREF_KEY, true);

  return (
    <AlertProvider>
      <ExportProgress />
      <CommandPaletteProvider>
        <SidebarProvider
          open={sidebarOpen}
          onOpenChange={setSidebarOpen}
          className="h-svh overflow-hidden"
          style={{ "--sidebar-width": "17rem" } as React.CSSProperties}
        >
          <Sidebar />
          <SidebarInset
            className={cn("relative h-screen scrollbar-thin", fullBleed ? "overflow-hidden p-0" : "overflow-auto p-4")}
            style={{ scrollbarGutter: "stable" }}
          >
            {fullBleed && <SidebarTrigger variant="secondary" className="absolute left-4 top-2 z-20 md:hidden" />}
            <CommandPaletteTrigger className="absolute right-4 top-2 z-20 max-md:hidden" />
            {children}
          </SidebarInset>
        </SidebarProvider>
      </CommandPaletteProvider>
    </AlertProvider>
  );
}
