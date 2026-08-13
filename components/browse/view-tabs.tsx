"use client";

// Unified view switcher: built-in view types (table/kanban/gallery/...) and
// saved views (named filter+sort+column bundles, see lib/types/views.ts) in
// one tab row. Exactly one tab is ever active — clicking a built-in type
// switches render mode only (filters untouched) and deselects any saved
// view; clicking a saved view applies its full config and becomes the active
// tab. Everything beyond the table's configured inline count (see
// use-saved-views.ts's maxInlineViews, default DEFAULT_MAX_INLINE_VIEWS)
// folds into a single caret-down dropdown: whatever overflowed, a divider,
// "Add new view", and "Settings" (hide/unhide built-ins and saved views,
// delete a saved view, set the inline count — customize/view-settings-editor.tsx,
// the "Views" tab of the customize page).
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, ChevronDown, Settings } from "lucide-react";
import type { SavedView, SavedViewConfig } from "@/lib/types";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useAuth } from "@/components/auth-context";
import { schemaHref } from "@/components/browse/use-schema-param";
import { VIEW_LABELS, VIEW_ICONS, type ViewType } from "@/components/browse/view-types";
import { customSavedViews, maxInlineViews, useSavedViews } from "@/components/browse/use-saved-views";

// One entry in the unified switcher — a built-in type or a real saved view,
// so inline/overflow slicing and rendering can treat both uniformly.
type SwitchItem = { kind: "builtin"; viewType: ViewType } | { kind: "saved"; view: SavedView };

export function ViewTabs({
  connectionId,
  connectionName,
  schema,
  table,
  builtInTypes,
  viewType,
  onSelectBuiltIn,
  currentConfig,
  activeViewId,
  onApplySavedView,
}: {
  connectionId: string;
  // The URL-facing connection name (params.connection) — connectionId is the
  // stable internal id the /api/views query is keyed by, a different value.
  connectionName: string;
  schema: string;
  table: string;
  builtInTypes: ViewType[];
  viewType: ViewType;
  onSelectBuiltIn: (v: ViewType) => void;
  currentConfig: SavedViewConfig;
  // Which saved view (if any) is the active tab — a saved view is a whole
  // scene (viewType + filters + sort + ...), so the parent tracks it
  // separately from `viewType` (a direct built-in-tab click changes that on
  // its own without counting as "still viewing" the saved view) and reflects
  // it in the URL (?view=) so reloading/sharing preserves it.
  activeViewId: string | null;
  onApplySavedView: (view: SavedView) => void;
}) {
  const qc = useQueryClient();
  const { isEditor } = useAuth();
  const [saveOpen, setSaveOpen] = useState(false);
  const [newViewName, setNewViewName] = useState("");

  const { data: rawViews } = useSavedViews(connectionId, schema, table);
  const allViews = rawViews ?? [];
  // Hidden custom views are only reachable from the settings page (that's
  // the whole point of hiding one) — never shown inline or in overflow.
  const visibleCustom = customSavedViews(allViews).filter((v) => !v.config.hidden);

  const save = useMutation({
    mutationFn: async (name: string): Promise<SavedView> => {
      const res = await fetch("/api/views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId, schema, table, name, shared: true, config: currentConfig }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      return res.json();
    },
    onSuccess: (created) => {
      useSavedViews.invalidate(qc, connectionId, schema, table);
      onApplySavedView(created);
      setSaveOpen(false);
      setNewViewName("");
    },
  });

  function submitSave() {
    const name = newViewName.trim();
    if (name) save.mutate(name);
  }

  function selectItem(item: SwitchItem) {
    if (item.kind === "builtin") {
      onSelectBuiltIn(item.viewType);
    } else {
      onApplySavedView(item.view);
    }
  }

  const combined: SwitchItem[] = [
    ...builtInTypes.map((v): SwitchItem => ({ kind: "builtin", viewType: v })),
    ...visibleCustom.map((v): SwitchItem => ({ kind: "saved", view: v })),
  ];
  const maxInline = maxInlineViews(allViews);
  const inline = combined.slice(0, maxInline);
  const overflow = combined.slice(maxInline);
  const activeValue = activeViewId ? `view:${activeViewId}` : viewType;

  function itemValue(item: SwitchItem): string {
    return item.kind === "builtin" ? item.viewType : `view:${item.view.id}`;
  }

  return (
    <Tabs
      value={activeValue}
      onValueChange={(v) => {
        const value = v as string;
        if (value.startsWith("view:")) {
          const savedView = visibleCustom.find((x) => x.id === value.slice("view:".length));
          if (savedView) onApplySavedView(savedView);
        } else {
          onSelectBuiltIn(value as ViewType);
        }
      }}
    >
      <TabsList>
        {inline.map((item) => {
          if (item.kind === "builtin") {
            const Icon = VIEW_ICONS[item.viewType];
            return (
              <TabsTrigger key={item.viewType} value={item.viewType} className="gap-1.5">
                <Icon className="size-3.5" />
                {VIEW_LABELS[item.viewType]}
              </TabsTrigger>
            );
          }
          return (
            <TabsTrigger key={item.view.id} value={`view:${item.view.id}`}>
              <span className="truncate max-w-24">{item.view.name}</span>
            </TabsTrigger>
          );
        })}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                className="inline-flex ml-1 items-center justify-center size-6 rounded-md text-foreground/60 hover:text-foreground hover:bg-background"
                title="More"
              >
                <ChevronDown className="size-3.5" />
              </button>
            }
          />
          <DropdownMenuContent align="end" className="w-56">
            {overflow.map((item) => (
              <DropdownMenuItem key={itemValue(item)} onClick={() => selectItem(item)}>
                {item.kind === "builtin" ? (
                  <>
                    {(() => {
                      const Icon = VIEW_ICONS[item.viewType];
                      return <Icon className="size-3.5" />;
                    })()}
                    {VIEW_LABELS[item.viewType]}
                  </>
                ) : (
                  <span className="truncate">{item.view.name}</span>
                )}
              </DropdownMenuItem>
            ))}
            {overflow.length > 0 && <DropdownMenuSeparator />}
            {/* Saved views here are always created shared (see the POST
                below), which is table-wide customization — editor+, matching
                what /api/views now enforces. */}
            {isEditor && (
              <DropdownMenuItem onClick={() => setSaveOpen(true)}>
                <Plus className="size-3.5" /> Add new view
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              render={<Link href={schemaHref({ connection: connectionName, schema, table, tab: "views" })} />}
            >
              <Settings className="size-3.5" /> Settings
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TabsList>

      <Dialog
        open={saveOpen}
        onOpenChange={(o) => {
          setSaveOpen(o);
          if (!o) setNewViewName("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save current view</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            placeholder="View name"
            value={newViewName}
            onChange={(e) => setNewViewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitSave();
            }}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setSaveOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={!newViewName.trim() || save.isPending} onClick={submitSave}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Tabs>
  );
}
