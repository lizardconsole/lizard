"use client";

import { AlertTriangle, CheckCheck, Eraser, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CleanupActionBar } from "./cleanup-action-bar";
import { ConnectionSwitches } from "./connection-switches";
import { GlobalSwitches } from "./global-switches";
import { ScopeSelector } from "./scope-selector";
import { useCleanup } from "./hooks";

export function CleanupClient() {
  const { params, setParams, activeScope, selectedConnections, stats, selectedItemsCount, pending, toggleAll, runClean } = useCleanup();

  const connectionCount = params.connection.length;

  return (
    <div className="space-y-6 pb-24">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Eraser className="size-5 text-primary" /> Cleanup & Reset
          </h2>
          <p className="text-[13px] text-muted-foreground mt-0.5">
            Reset metadata, custom labels, and user preferences back to default. Underlying databases are never modified.
          </p>
        </div>
      </div>

      <ScopeSelector activeScope={activeScope} params={params} setParams={setParams} selectedConnections={selectedConnections} />

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <RotateCcw className="size-4 text-muted-foreground" />
            {activeScope === "connection"
              ? `Connection Customization Switches (${connectionCount} connection${connectionCount === 1 ? "" : "s"} selected)`
              : "Workspace & User Cleanup Options"}
          </h3>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="xs" onClick={() => toggleAll(true)}>
              <CheckCheck className="size-3.5 mr-1" /> Select All
            </Button>
            <Button variant="ghost" size="xs" onClick={() => toggleAll(false)}>
              Deselect All
            </Button>
          </div>
        </div>
        {activeScope === "connection" ? (
          <ConnectionSwitches params={params} setParams={setParams} stats={stats} />
        ) : (
          <GlobalSwitches params={params} setParams={setParams} stats={stats} />
        )}
      </div>

      <div className="flex items-start gap-3 p-3.5 rounded-lg border border-amber-500/20 bg-amber-500/5 text-amber-900 dark:text-amber-200">
        <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="text-[12.5px] leading-relaxed">
          <span className="font-semibold">Safe and non-destructive to your databases: </span>
          Lizard's cleanup only modifies Lizard-specific metadata (saved in the local SQLite catalog). No rows, columns, or schemas in your
          connected PostgreSQL or other external databases will ever be deleted or altered.
        </div>
      </div>

      <CleanupActionBar
        activeScope={activeScope}
        connections={selectedConnections.map((c) => c.label)}
        selectedItemsCount={selectedItemsCount}
        pending={pending}
        onReset={() => toggleAll(false)}
        onRun={runClean}
      />
    </div>
  );
}
