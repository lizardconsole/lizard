import type { LucideIcon } from "lucide-react";
import { Database, Sliders } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import type { ConnectionOption } from "@/components/connections/use-connections";
import type { ActiveScope, CleanupParams, SetCleanupParams } from "./cleanup-params";
import { SelectedConnections } from "./selected-connections";

type CleanupTarget = CleanupParams["target"];

interface ScopeOptionProps {
  icon: LucideIcon;
  title: string;
  description: string;
  active: boolean;
  onSelect(): void;
}

function ScopeOption({ icon: Icon, title, description, active, onSelect }: ScopeOptionProps) {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={onSelect}
      className={`h-auto items-start justify-start gap-3 p-3.5 rounded-lg text-left whitespace-normal ${
        active ? "bg-primary/5 border-primary ring-1 ring-primary/20" : "bg-card border-border hover:bg-muted/40"
      }`}
    >
      <div
        className={`p-2 rounded-md border shrink-0 ${
          active ? "bg-primary text-primary-foreground border-primary" : "bg-muted text-muted-foreground border-border"
        }`}
      >
        <Icon className="size-4" />
      </div>
      <div>
        <div className="font-medium text-[13.5px]">{title}</div>
        <div className="text-[12px] text-muted-foreground mt-0.5">{description}</div>
      </div>
    </Button>
  );
}

interface ScopeSelectorProps {
  activeScope: ActiveScope;
  params: CleanupParams;
  setParams: SetCleanupParams;
  selectedConnections: ConnectionOption[];
}

export function ScopeSelector({ activeScope, params, setParams, selectedConnections }: ScopeSelectorProps) {
  return (
    <Card className="p-4 space-y-4">
      <div>
        <Label className="text-[13px] mb-1">Select Cleanup Scope</Label>
        <p className="text-[12px] text-muted-foreground mb-3">
          Choose whether to clean personal/workspace preferences or target one or more connections to reset them as brand newly added.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <ScopeOption
            icon={Sliders}
            title="User Preferences & Workspace"
            description="Clean personal preferences, query view settings, pinned dashboards, and orphan tags without touching connections."
            active={activeScope === "global"}
            onSelect={() => setParams({ scope: "global" })}
          />
          <ScopeOption
            icon={Database}
            title="Connection Scope"
            description="Select one or more connections to reset custom labels, table/column overrides, tags, virtual FKs, and preferences."
            active={activeScope === "connection"}
            onSelect={() => setParams({ scope: "connection" })}
          />
        </div>
      </div>

      {activeScope === "connection" && (
        <div className="pt-2 border-t border-border/60 space-y-3">
          <div>
            <Label className="text-[12.5px] mb-1.5">Connections to clean (select one or multiple)</Label>
            <div className="p-2.5 rounded-lg border border-border bg-muted/20">
              <ConnectionScopePicker
                value={params.connection}
                onChange={(next) => setParams({ connection: next, scope: "connection" })}
                placeholder="Add connection to cleanup scope…"
                className="w-full"
              />
            </div>
          </div>
          {selectedConnections.length > 0 && <SelectedConnections connections={selectedConnections} />}
        </div>
      )}

      <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <span className="text-[12.5px] font-medium block">Preference Target</span>
          <span className="text-[11.5px] text-muted-foreground">
            Choose whether preference resets affect only your login or all users across the organization.
          </span>
        </div>
        <Tabs value={params.target} onValueChange={(value) => setParams({ target: value as CleanupTarget })}>
          <TabsList>
            <TabsTrigger value="currentUser">My Account Only</TabsTrigger>
            <TabsTrigger value="allUsers">All Users</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
    </Card>
  );
}
