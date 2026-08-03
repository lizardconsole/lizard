"use client";

// Dashboard-level configuration — separate from the view page on purpose:
// viewing/arranging panels is one surface, defining what the dashboard IS
// (its name, refresh cadence, variables) is another. Mirrors Grafana's
// dashboard settings page rather than bolting config controls onto the view.
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Pencil, Plus, TriangleAlert, Upload, X } from "lucide-react";
import type { Dashboard, DashboardOptions, DashboardVariable } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { TagsInput } from "@/components/ui/tags-input";
import { VariableFormCard } from "@/components/charts/variable-form-card";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { downloadBlob } from "@/lib/csv";
import { toDashboardExport, parseDashboardExport, type DashboardExport } from "@/lib/dashboard-export";
import { referencesVariable } from "@/lib/dashboard-variables";

// Excludes "daterange": the dashboard's time range is a built-in feature
// (see app/dashboards/[id]/page.tsx), not a variable managed on this page.
const VAR_TYPE_LABEL: Record<Exclude<DashboardVariable["type"], "daterange">, string> = {
  text: "Text",
  select: "Select",
};

// What this page can change about a page. Mirrors the PATCH route's body —
// named rather than inline so the two stay legible against each other.
interface DashboardPatch {
  name?: string;
  refreshSeconds?: number | null;
  variables?: DashboardVariable[];
  shared?: boolean;
  tags?: string[];
  // Merged server-side, so sending one toggle doesn't clear the others.
  options?: Partial<DashboardOptions>;
}

interface VariableRowProps {
  variable: DashboardVariable;
  // Titles of the blocks whose SQL references this variable. Empty means
  // nothing uses it.
  usedBy: string[];
  onEdit: () => void;
  onRemove: () => void;
}

/** The default/current value, as a short readable string. */
function variableSummary(v: DashboardVariable): string {
  if (v.type === "daterange") return `${v.from} → ${v.to}`;
  if (v.type === "select") {
    return v.source.kind === "static" ? `${v.source.options.length} option(s)` : "options from query";
  }
  return v.value ? `default “${v.value}”` : "no default";
}

/**
 * One variable, with what it's called, what it does, and — the part that was
 * missing — whether anything actually references it.
 *
 * A variable nothing uses is invisible otherwise: it renders a control on the
 * page that filters nothing, and the only way to find out was to read every
 * block's SQL. Showing usage here makes a dead variable obvious and makes
 * deleting one safe to reason about.
 */
function VariableRow({ variable, usedBy, onEdit, onRemove }: VariableRowProps) {
  const token = `\${${variable.name}}`;
  return (
    <Card className="p-3 space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13px] font-medium">{variable.label || variable.name}</span>
        <button
          type="button"
          className="text-[11px] code hover:text-foreground"
          style={{ color: "var(--muted-foreground-faint)" }}
          title="Copy token"
          onClick={() => navigator.clipboard?.writeText(token)}
        >
          {token}
        </button>
        <span className="tag" style={{ fontSize: 10 }}>
          {VAR_TYPE_LABEL[variable.type as keyof typeof VAR_TYPE_LABEL] ?? variable.type}
        </span>
        <span className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
          {variableSummary(variable)}
        </span>
        <span className="flex-1" />
        <Button variant="secondary" size="sm" onClick={onEdit}>
          <Pencil className="size-3.5" /> Edit
        </Button>
        <Button variant="secondary" size="sm" aria-label="Remove variable" onClick={onRemove}>
          <X className="size-3.5" />
        </Button>
      </div>
      {usedBy.length === 0 ? (
        <p className="flex items-center gap-1.5 text-[11.5px]" style={{ color: "var(--warning, #b7791f)" }}>
          <TriangleAlert className="size-3.5 shrink-0" />
          No block references {token} — this control will filter nothing.
        </p>
      ) : (
        <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
          Used by {usedBy.join(", ")}
        </p>
      )}
    </Card>
  );
}

const SETTINGS_TABS = ["general", "variables"] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

export default function DashboardSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();

  // Which tab is open lives in the URL, not component state: settings is a
  // place people link each other to ("the variables are set up wrong here"),
  // and a reload or a back-navigation should land on the same tab rather than
  // silently resetting to General.
  const tabParam = searchParams.get("tab");
  const tab: SettingsTab = SETTINGS_TABS.includes(tabParam as SettingsTab) ? (tabParam as SettingsTab) : "general";
  const setTab = (next: string) => {
    const params = new URLSearchParams(searchParams);
    // "general" is the default, so it stays out of the URL rather than
    // decorating every link with a redundant param.
    if (next === "general") params.delete("tab");
    else params.set("tab", next);
    const query = params.toString();
    router.replace(`/dashboards/${id}/settings${query ? `?${query}` : ""}`, { scroll: false });
  };
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ variable: DashboardVariable; index: number } | "new" | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<DashboardExport | null>(null);
  const [importing, setImporting] = useState(false);

  // Shared with the library's filter facets and the save dialog's suggestions.
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: async () => (await fetch("/api/dashboards/tags")).json(),
  });

  const { data: dash } = useQuery<Dashboard>({
    queryKey: ["dashboard", id],
    queryFn: async () => {
      const res = await fetch(`/api/dashboards/${id}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      return body;
    },
  });

  useEffect(() => {
    if (dash) setName(dash.name);
  }, [dash?.id, dash?.name]);

  // Throws on failure rather than swallowing it. This used to ignore the
  // response entirely, so a rejected write looked exactly like a successful
  // one — the form closed, the list re-rendered from the unchanged server
  // state, and the change just wasn't there.
  const patch = async (fields: DashboardPatch) => {
    const res = await fetch(`/api/dashboards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const message = body.error ?? "Couldn't save changes";
      toast(message);
      throw new Error(message);
    }
    qc.invalidateQueries({ queryKey: ["dashboard", id] });
    // Tag edits change the vocabulary the library and save dialog offer.
    qc.invalidateQueries({ queryKey: ["dashboard-tags"] });
    useDashboards.invalidate(qc);
  };

  // Grafana's "Export dashboard JSON" — a portable definition (name,
  // refresh, variables, panels) with no instance-specific ids.
  const exportJson = () => {
    if (!dash) return;
    const json = JSON.stringify(toDashboardExport(dash), null, 2);
    const filename = `${
      dash.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "dashboard"
    }.json`;
    downloadBlob(json, "application/json", filename);
  };

  const onFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // lets picking the same file again re-fire onChange
    if (!file) return;
    try {
      setPendingImport(parseDashboardExport(await file.text()));
    } catch (err) {
      toast(err instanceof Error ? `Invalid dashboard JSON: ${err.message}` : "Invalid dashboard JSON");
    }
  };

  // Destructive — replaces this dashboard's name/refresh/variables and
  // deletes every existing panel in favor of the imported ones. Confirmed via
  // the AlertDialog below before this ever runs.
  const performImport = async () => {
    if (!dash || !pendingImport) return;
    setImporting(true);
    try {
      await patch({
        name: pendingImport.name,
        refreshSeconds: pendingImport.refreshSeconds,
        variables: pendingImport.variables,
      });
      await Promise.all(dash.panels.map((p) => fetch(`/api/panels/${p.id}`, { method: "DELETE" })));
      const results = await Promise.allSettled(
        pendingImport.panels.map((p) =>
          fetch(`/api/dashboards/${id}/panels`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ spec: p.spec, pos: { x: p.x, y: p.y, w: p.w, h: p.h } }),
          }),
        ),
      );
      const failed = results.filter((r) => r.status === "rejected" || (r.status === "fulfilled" && !r.value.ok)).length;
      qc.invalidateQueries({ queryKey: ["dashboard", id] });
      useDashboards.invalidate(qc);
      toast(failed > 0 ? `Imported with ${failed} panel(s) failing` : "Dashboard imported");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
      setPendingImport(null);
    }
  };

  // Filters out any legacy "daterange" entries from before the time range
  // became a built-in dashboard feature instead of a variable — nothing
  // should still be creating these, but old stored data might have one.
  const variables = (dash?.variables ?? []).filter((v) => v.type !== "daterange");

  // Which blocks actually reference a variable, by title — the answer to "is
  // this thing doing anything?", which previously required reading every
  // block's SQL by hand.
  const blocksUsing = (name: string): string[] =>
    (dash?.panels ?? [])
      .filter((p) => referencesVariable(p.spec.query.sql, name))
      .map((p, i) => p.spec.title || `Block ${i + 1}`);

  const removeVariable = (i: number) => {
    if (!dash) return;
    // patch() toasts and rethrows; nothing more to do here, but the rejection
    // has to be consumed or it surfaces as an unhandled one.
    patch({ variables: variables.filter((_, idx) => idx !== i) }).catch(() => {});
  };

  const upsertVariable = async (variable: DashboardVariable) => {
    if (!dash) return;
    const index = editing !== "new" && editing ? editing.index : null;
    const next = index === null ? [...variables, variable] : variables.map((v, idx) => (idx === index ? variable : v));
    try {
      await patch({ variables: next });
      setEditing(null);
    } catch {
      // Form stays open with the user's input intact — patch() already said why.
    }
  };

  if (!dash) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: "Dashboards", link: "/dashboards" },
          { label: dash.name, link: `/dashboards/${id}` },
          { label: "Settings" },
        ]}
      />
      <h1 className="text-lg font-semibold mb-5">Dashboard settings</h1>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-5">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="variables">Variables</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="space-y-4">
          <Card className="p-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="dashboard-name">Name</FieldLabel>
                <Input
                  id="dashboard-name"
                  className="max-w-sm"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => name.trim() && name !== dash.name && patch({ name })}
                />
              </Field>
              <Field>
                <FieldLabel>Tags</FieldLabel>
                {/* Tags were storable from the moment a dashboard could be
                    saved from Explore, but there was nowhere to change them
                    afterwards — so a dashboard's tags were fixed at creation
                    and the library's tag filter had almost nothing to filter
                    on. Suggestions come from the tag index, not from the
                    dashboards currently listed, so the vocabulary doesn't
                    shrink to whatever happens to be on screen. */}
                <div className="max-w-sm">
                  <TagsInput
                    value={dash.tags}
                    onChange={(tags) => patch({ tags }).catch(() => {})}
                    suggestions={allTags ?? []}
                    placeholder="e.g. billing, on-call…"
                  />
                </div>
              </Field>
              <Field>
                <FieldLabel>Shared with everyone</FieldLabel>
                <label className="flex items-center gap-2 text-[13px] cursor-pointer">
                  <Switch checked={dash.shared} onCheckedChange={(shared) => patch({ shared }).catch(() => {})} />
                  <span style={{ color: "var(--muted-foreground)" }}>
                    Off keeps it private — only you (or an admin) can see or open it.
                  </span>
                </label>
              </Field>
              <Field>
                <FieldLabel>Auto-refresh</FieldLabel>
                <div className="w-fit">
                  <AutoRefreshSelect
                    value={(dash.refreshSeconds ?? 0) * 1000}
                    onChange={(ms) => patch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
                  />
                </div>
              </Field>
            </FieldGroup>
          </Card>

          <Card className="p-4">
            <div className="text-[13px] font-semibold">Import / export</div>
            <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
              Export this dashboard (name, refresh, variables, panels) as portable JSON, or import a previously exported
              file to replace this dashboard's panels and settings.
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={exportJson}>
                <Download className="size-3.5" /> Export JSON
              </Button>
              <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
                <Upload className="size-3.5" /> Import JSON
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={onFileSelected}
              />
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="variables" className="space-y-3">
          {/* The built-in date range isn't a user-defined variable (no name to
              pick, no type to choose), but it *is* the variable people reach
              for first — so it sits at the top of this list as a switch rather
              than being hidden as an implicit always-on control. Off by
              default: a page is generic now, and most hold one saved result
              with no time dimension at all. */}
          <Card className="p-3 space-y-2.5">
            <div className="flex items-center gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium">Date range</div>
                <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                  Adds a range picker to this dashboard. Reference it in a panel&apos;s SQL as{" "}
                  <span className="code">{"${datetime.from}"}</span> / <span className="code">{"${datetime.to}"}</span>.
                </p>
              </div>
              <span className="flex-1" />
              <Switch
                checked={dash.options.showDatetime ?? false}
                onCheckedChange={(showDatetime) => patch({ options: { showDatetime } }).catch(() => {})}
              />
            </div>
          </Card>

          {variables.length === 0 && (
            <Card className="px-6 py-10 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              No variables yet. Variables let a viewer filter every panel at once — add one and reference it in a
              panel's SQL as <span className="code">{"${name}"}</span>.
            </Card>
          )}
          {variables.map((v, i) =>
            editing !== "new" && editing?.index === i ? (
              <VariableFormCard
                key={i}
                initial={editing.variable}
                onCancel={() => setEditing(null)}
                onSave={upsertVariable}
              />
            ) : (
              <VariableRow
                key={i}
                variable={v}
                usedBy={blocksUsing(v.name)}
                onEdit={() => setEditing({ variable: v, index: i })}
                onRemove={() => removeVariable(i)}
              />
            ),
          )}
          {editing === "new" && (
            <VariableFormCard initial={null} onCancel={() => setEditing(null)} onSave={upsertVariable} />
          )}
          {editing === null && (
            <Button variant="secondary" onClick={() => setEditing("new")}>
              <Plus className="size-3.5" /> Add variable
            </Button>
          )}
        </TabsContent>
      </Tabs>

      <AlertDialog open={!!pendingImport} onOpenChange={(o) => !o && setPendingImport(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace this dashboard?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes all {dash.panels.length} existing panel{dash.panels.length === 1 ? "" : "s"} and replaces
              them with {pendingImport?.panels.length ?? 0} from "{pendingImport?.name}", and overwrites this
              dashboard's name, refresh interval, and variables. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={importing}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={importing} onClick={performImport}>
              {importing ? "Importing…" : "Replace"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
