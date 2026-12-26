"use client";

import type { ReactNode } from "react";
import { ConnectionsUsedBadge } from "@/components/charts/connections-used-badge";
import { SectionDivider, SectionLabel } from "@/components/charts/panel-editor-sections";

interface PanelShellProps {
  header: ReactNode;
  title: ReactNode;
  connections: string[];
  preview: ReactNode;
  composer: ReactNode;
  actions?: ReactNode;
  sidebar: ReactNode;
  save: ReactNode;
}

export function PanelShell({ header, title, connections, preview, composer, actions, sidebar, save }: PanelShellProps) {
  return (
    <div className="flex-1 min-h-0 flex flex-col min-w-0">
      <div className="flex items-center justify-between gap-2 pr-8 mb-1">
        {header}
        <div className="w-full max-w-72 lg:w-72 lg:pl-5 shrink-0">{title}</div>
      </div>
      <SectionDivider />

      <div className="flex-1 min-h-0 mt-4 flex max-lg:flex-col gap-5 min-w-0 max-lg:overflow-y-auto max-lg:scrollbar-thin">
        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
          <div className="flex-1 min-h-0 max-lg:min-h-64 flex flex-col p-3">
            <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
              <SectionLabel>Preview</SectionLabel>
              {connections.length > 0 && <ConnectionsUsedBadge connections={connections} />}
            </div>
            <div className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col">{preview}</div>
          </div>

          <SectionDivider />

          <div className="shrink-0 space-y-2">{composer}</div>

          {actions && (
            <div className="mt-auto shrink-0 space-y-2">
              <SectionDivider />
              <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
            </div>
          )}
        </div>

        <div className="w-full lg:w-72 shrink-0 min-h-0 flex flex-col gap-3 lg:border-l lg:border-border lg:pl-5">
          <div className="flex-1 min-h-0 overflow-y-auto max-lg:overflow-visible scrollbar-thin">{sidebar}</div>
          <div className="mt-auto shrink-0 space-y-2">
            <SectionDivider />
            {save}
          </div>
        </div>
      </div>
    </div>
  );
}
