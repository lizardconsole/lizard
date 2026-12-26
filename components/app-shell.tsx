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

const WEBSITE_URL = "https://lizardconsole.github.io/?utm_source=lizard&utm_medium=app_footer";

const DOCS_URL = "https://lizardconsole.github.io/docs?utm_source=lizard&utm_medium=app_footer";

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
            {!fullBleed && (
              <footer className="mt-auto flex justify-center gap-3 pt-8 text-[11.5px] text-muted-foreground-faint print:hidden">
                <a
                  href={WEBSITE_URL}
                  target="website"
                  rel="noreferrer"
                  className="hover:text-foreground hover:underline underline-offset-2"
                >
                  lizardconsole.github.io
                </a>
                <span aria-hidden>·</span>
                <a href={DOCS_URL} target="docs" rel="noreferrer" className="hover:text-foreground hover:underline underline-offset-2">
                  Docs
                </a>
              </footer>
            )}
          </SidebarInset>
        </SidebarProvider>
      </CommandPaletteProvider>
    </AlertProvider>
  );
}
