"use client";

// View settings: which built-in view types (Table/Gallery/Kanban/Calendar/
// Tree) this table's switcher offers, how many views (built-in + saved) show
// inline before overflowing to the dropdown, and management (hide/unhide,
// delete) of saved views. Reached via the "Settings" item in the view
// switcher's caret dropdown (components/browse/view-tabs.tsx).
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SavedView, SavedViewConfig } from "@/lib/types";
import { useAuth } from "@/components/auth-context";
import { useTableMeta } from "@/components/browse/useTableMeta";
import { useSchemaParam, tableHref } from "@/components/browse/use-schema-param";
import { VIEW_LABELS, VIEW_ICONS, candidateViews, type ViewType } from "@/components/browse/view-types";
import {
  useSavedViews,
  customSavedViews,
  builtInOverride,
  viewSettingsRow,
  maxInlineViews,
  DEFAULT_MAX_INLINE_VIEWS,
} from "@/components/browse/use-saved-views";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";

// Every type a switcher could ever show — "table" is never hideable (it's
// the baseline view, always shown), so it's excluded here on purpose.
const TOGGLEABLE_VIEW_TYPES: Exclude<ViewType, "table">[] = ["gallery", "kanban", "calendar", "tree"];

export default function TableViewsPage() {
  const params = useParams<{ connection: string; table: string }>();
  const schema = useSchemaParam();
  const { meta, isLoading: metaLoading } = useTableMeta(params.connection, schema, params.table);
  const { user, isAdmin } = useAuth();
  const qc = useQueryClient();

  const { data: rawViews, isLoading } = useSavedViews(meta?.connectionId, meta?.resolvedSchema, params.table);
  const allViews = rawViews ?? [];
  const savedViews = customSavedViews(allViews);

  const invalidate = () => useSavedViews.invalidate(qc, meta?.connectionId, meta?.resolvedSchema, params.table);

  // Upserts, not updates: an untouched built-in view (or the settings row)
  // has no saved_views row at all yet — see use-saved-views.ts's doc comment.
  const upsertConfig = useMutation({
    mutationFn: async ({ existing, name, config }: { existing?: SavedView; name: string; config: SavedViewConfig }) => {
      if (existing) {
        await fetch(`/api/views/${existing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ config }),
        });
      } else {
        await fetch("/api/views", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            connectionId: meta!.connectionId,
            schema: meta!.resolvedSchema,
            table: params.table,
            name,
            shared: true,
            config: { builtIn: true, ...config },
          }),
        });
      }
    },
    onSuccess: invalidate,
  });

  const toggleSavedHidden = useMutation({
    mutationFn: async ({ id, hidden }: { id: string; hidden: boolean }) => {
      await fetch(`/api/views/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: { hidden } }),
      });
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      await fetch(`/api/views/${id}`, { method: "DELETE" });
    },
    onSuccess: invalidate,
  });

  const settingsRow = viewSettingsRow(allViews);
  const [inlineCount, setInlineCount] = useState(String(maxInlineViews(allViews)));
  useEffect(() => {
    setInlineCount(String(maxInlineViews(allViews)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsRow?.config.maxInlineViews]);

  const backHref = tableHref({ connection: params.connection, schema: meta?.schema ?? schema, table: params.table });

  if (metaLoading || !meta) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const applicableViews = new Set(candidateViews(meta));

  return (
    <div className="container mx-auto">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: params.connection, link: `/browse/${params.connection}` },
          { label: meta.label, link: backHref },
          { label: "View settings" },
        ]}
      />
      <h1 className="text-lg font-semibold mb-5">View settings</h1>

      <div className="grid grid-cols-3 gap-3 mb-6 items-start">
        <Card className="p-4 gap-0 col-span-2">
          <label className="label">Built-in views</label>
          <p className="text-[12px] mb-3" style={{ color: "var(--muted-foreground)" }}>
            Table is always available. A greyed-out view doesn't apply to this table's schema (e.g. Tree needs a
            self-referencing foreign key).
          </p>
          <div className="space-y-2.5">
            {TOGGLEABLE_VIEW_TYPES.map((v) => {
              const applicable = applicableViews.has(v);
              const override = builtInOverride(allViews, v);
              const hidden = override?.config.hidden ?? false;
              const Icon = VIEW_ICONS[v];
              return (
                <label
                  key={v}
                  className="flex items-center gap-2.5 text-[13px]"
                  style={{ color: applicable ? "var(--foreground)" : "var(--muted-foreground-faint)" }}
                >
                  <Switch
                    size="sm"
                    checked={applicable && !hidden}
                    disabled={!applicable || upsertConfig.isPending}
                    onCheckedChange={(checked) =>
                      upsertConfig.mutate({
                        existing: override,
                        name: VIEW_LABELS[v],
                        config: { viewType: v, hidden: !checked },
                      })
                    }
                  />
                  <Icon className="size-3.5 shrink-0" />
                  <span className="flex-1">{VIEW_LABELS[v]}</span>
                  {!applicable && <span className="text-[11px]">not available</span>}
                </label>
              );
            })}
          </div>
        </Card>

        <Card className="p-4 gap-0">
          <label className="label">Views shown inline</label>
          <p className="text-[12px] mb-2" style={{ color: "var(--muted-foreground)" }}>
            Built-in + saved views combined — the rest overflow into the switcher's dropdown.
          </p>
          <Input
            type="number"
            min={1}
            className="w-20"
            value={inlineCount}
            onChange={(e) => setInlineCount(e.target.value)}
            onBlur={() => {
              const n = Math.max(1, Math.trunc(Number(inlineCount)) || DEFAULT_MAX_INLINE_VIEWS);
              setInlineCount(String(n));
              if (n !== maxInlineViews(allViews)) {
                upsertConfig.mutate({ existing: settingsRow, name: "View settings", config: { maxInlineViews: n } });
              }
            }}
          />
        </Card>
      </div>

      <label className="label">Saved views</label>
      {isLoading && <Skeleton className="h-32 w-full mt-1" />}
      {!isLoading && savedViews.length === 0 && (
        <Card className="px-6 py-10 mt-1 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          No saved views yet. Save one from the view switcher's dropdown in {meta.label}.
        </Card>
      )}
      {!isLoading && savedViews.length > 0 && (
        <div className="space-y-2 mt-1">
          {savedViews.map((v) => {
            const type = (v.config.viewType ?? "table") as ViewType;
            const Icon = VIEW_ICONS[type];
            const canManage = v.ownerId === user?.id || isAdmin;
            const hidden = !!v.config.hidden;
            return (
              <Card key={v.id} className="p-3 flex-row items-center gap-3">
                <Icon className="size-4 shrink-0" style={{ color: "var(--muted-foreground)" }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium truncate">
                    {v.name}
                    {hidden && (
                      <span
                        className="ml-1.5 text-[11px] font-normal"
                        style={{ color: "var(--muted-foreground-faint)" }}
                      >
                        (hidden)
                      </span>
                    )}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
                    {VIEW_LABELS[type]}
                    {v.config.search ? ` · search: "${v.config.search}"` : ""}
                    {v.config.sort ? ` · sort: ${v.config.sort} ${v.config.sortDir ?? "asc"}` : ""}
                  </div>
                </div>
                {canManage && (
                  <>
                    <label
                      className="flex items-center gap-1.5 text-[12px]"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      Shown
                      <Switch
                        size="sm"
                        checked={!hidden}
                        disabled={toggleSavedHidden.isPending}
                        onCheckedChange={(checked) => toggleSavedHidden.mutate({ id: v.id, hidden: !checked })}
                      />
                    </label>
                    <AlertDialog>
                      <AlertDialogTrigger
                        render={
                          <Button variant="secondary" size="sm">
                            Delete
                          </Button>
                        }
                      />
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete "{v.name}"?</AlertDialogTitle>
                          <AlertDialogDescription>This can't be undone.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction variant="destructive" onClick={() => remove.mutate(v.id)}>
                            Delete
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
