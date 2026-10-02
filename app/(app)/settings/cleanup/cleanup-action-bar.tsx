import { Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ActiveScope } from "./cleanup-params";

interface CleanupActionBarProps {
  activeScope: ActiveScope;
  connections: string[];
  selectedItemsCount: number;
  pending: boolean;
  onReset: () => void;
  onRun: () => void;
}

function runLabel(activeScope: ActiveScope, connectionCount: number, pending: boolean): string {
  if (pending) return "Cleaning...";
  if (activeScope === "global") return "Clean Selected Items";
  return connectionCount > 1 ? `Reset ${connectionCount} Connections` : "Reset Connection to Brand New";
}

export function CleanupActionBar({ activeScope, connections, selectedItemsCount, pending, onReset, onRun }: CleanupActionBarProps) {
  const missingConnection = activeScope === "connection" && connections.length === 0;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-card text-card-foreground px-6 py-3 shadow-lg">
      <div className="container mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <span className="inline-block size-2 rounded-full bg-emerald-500" />
          <span>
            {selectedItemsCount} option{selectedItemsCount === 1 ? "" : "s"} selected
          </span>
          {activeScope === "connection" && connections.length > 0 && (
            <span className="hidden sm:inline">
              for{" "}
              <span className="font-medium text-foreground">
                {connections.length === 1 ? connections[0] : `${connections.length} connections`}
              </span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={onReset} disabled={selectedItemsCount === 0 || pending}>
            Reset Selection
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={onRun}
            disabled={selectedItemsCount === 0 || missingConnection || pending}
            className="gap-2 font-semibold shadow-sm"
          >
            <Eraser className="size-4" />
            {runLabel(activeScope, connections.length, pending)}
          </Button>
        </div>
      </div>
    </div>
  );
}
