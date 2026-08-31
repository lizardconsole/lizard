"use client";

// The authenticated chrome: sidebar, command palette, export progress.
//
// It used to also be the auth gate — rendering a full-screen "Loading…" until
// a client-side /api/auth/me resolved, then redirecting in an effect if the
// answer was "nobody", and special-casing /login and /~offline to render bare
// because both sit under the same root layout. None of that is here anymore:
// app/(app)/layout.tsx resolves the user server-side and redirects before
// this renders, and the two bare pages live outside its route group. This
// component is now only chrome, and it only ever renders for a signed-in user.
import { usePathname } from "next/navigation";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { Sidebar } from "@/components/sidebar";
import { SIDEBAR_OPEN_PREF_KEY } from "@/components/sidebar/pref-keys";
import { usePref } from "@/hooks/use-pref";
import { CommandPaletteProvider, CommandPaletteTrigger } from "@/components/command-palette";
import { AlertProvider } from "@/hooks/alert";
import { ExportProgress } from "@/components/export-progress";
import { cn } from "@/lib/utils";

export function AppShell({ children }: { children: React.ReactNode }) {
  // The Ask AI page owns its own full-height layout (fixed header/composer,
  // internal scroll only in its message log) instead of scrolling as one tall
  // padded column like every other page — so it alone skips the padding and
  // outer scroll every other route gets.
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
            <CommandPaletteTrigger className="absolute right-4 top-2 z-20" />
            {children}
          </SidebarInset>
        </SidebarProvider>
      </CommandPaletteProvider>
    </AlertProvider>
  );
}
