"use client";

// Dashboard-level configuration — separate from the view page on purpose:
// viewing/arranging panels is one surface, defining what the dashboard IS
// (its name, refresh cadence, variables) is another. Mirrors Grafana's
// dashboard settings page rather than bolting config controls onto the view.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Copy,
  Download,
  History,
  LayoutGrid,
  Pencil,
  Plus,
  RotateCcw,
  Rows3,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import type { Dashboard, DashboardOptions, DashboardVariable } from "@/lib/types";
// The async one: Save returns a promise, so it owns its pending state and
// surfaces a failed write as a toast.
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { JsonEditor } from "@/components/ui/sql-editor";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { TagsInput } from "@/components/ui/tags-input";
import { VariableFormCard } from "@/components/charts/variable-form-card";
import type { TeamOption } from "@/app/settings/teams-combobox";
import { DashboardShareControl } from "@/app/dashboards/dashboard-share-control";
import { createDashboardFromExport } from "@/app/dashboards/create-dashboard-from-export";
import { DashboardSaveDialog } from "@/app/dashboards/dashboard-save-dialog";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { downloadBlob } from "@/lib/csv";
import { toDashboardExport, parseDashboardExport, type DashboardExport } from "@/lib/dashboard-export";
import { referencesVariable } from "@/lib/dashboard-variables";
import { TIME_PRESETS, findPreset } from "@/lib/date-presets";
import { DataSelect } from "@/components/ui/data-select";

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
  teamIds?: string[];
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

const SETTINGS_TABS = ["general", "variables", "history", "json"] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

interface DashboardVersionSummary {
  id: number;
  createdAt: string;
  createdByName: string | null;
  panelCount: number;
  snapshot: DashboardExport;
}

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
  // General's fields are a draft until Save — see the button in that tab.
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [shared, setShared] = useState(true);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [refreshSeconds, setRefreshSeconds] = useState<number | null>(null);
  const [layout, setLayout] = useState<NonNullable<DashboardOptions["layout"]>>("grid");
  const [editing, setEditing] = useState<{ variable: DashboardVariable; index: number } | "new" | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<DashboardExport | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The editable copy of this dashboard's export. Seeded from the server and
  // re-seeded when the server's version changes — but never over your edits.
  const [json, setJson] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  // Shared with the library's filter facets and the save dialog's suggestions.
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: async () => (await fetch("/api/dashboards/tags")).json(),
  });

  const { data: myTeams } = useQuery<TeamOption[]>({
    queryKey: ["teams", "mine"],
    queryFn: async () => (await fetch("/api/teams?mine=1")).json(),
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

  const { data: versions } = useQuery<DashboardVersionSummary[]>({
    queryKey: ["dashboard-versions", id],
    queryFn: async () => {
      const res = await fetch(`/api/dashboards/${id}/versions`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      return body;
    },
    enabled: tab === "history",
  });
  const [restoringVersion, setRestoringVersion] = useState<DashboardVersionSummary | null>(null);
  const [restoring, setRestoring] = useState(false);
  const restoreVersion = async () => {
    if (!restoringVersion) return;
    setRestoring(true);
    try {
      const res = await fetch(`/api/dashboards/${id}/versions/${restoringVersion.id}/restore`, { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Couldn't restore this version");
      }
      qc.invalidateQueries({ queryKey: ["dashboard", id] });
      toast("Dashboard restored");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't restore this version");
    } finally {
      setRestoring(false);
      setRestoringVersion(null);
    }
  };

  // Same name/tags/shared/layout picker as "Duplicate dashboard" — unlike
  // Restore this never touches the dashboard being viewed, it's a fresh
  // copy, so there's nothing to confirm, just to name.
  const [creatingFromVersion, setCreatingFromVersion] = useState<DashboardVersionSummary | null>(null);

  // Re-seeds when the saved dashboard changes — including right after a save,
  // which is what makes the dirty check settle again.
  const resetGeneral = useCallback(() => {
    if (!dash) return;
    setName(dash.name);
    setTags(dash.tags);
    setShared(dash.shared);
    setTeamIds(dash.teamIds);
    setRefreshSeconds(dash.refreshSeconds);
    setLayout(dash.options.layout ?? (dash.panels.length === 1 ? "solo" : "grid"));
  }, [dash]);

  useEffect(() => {
    resetGeneral();
  }, [resetGeneral]);

  // Only meaningful with 0-1 panels: a second panel promotes to grid on its
  // own (see the panels route), so the choice is moot above that, and this
  // stays out of the dirty check rather than becoming untouchable-but-dirty.
  const layoutEditable = !!dash && dash.panels.length <= 1;
  const generalDirty =
    !!dash &&
    (name !== dash.name ||
      shared !== dash.shared ||
      refreshSeconds !== dash.refreshSeconds ||
      tags.join(" ") !== dash.tags.join(" ") ||
      teamIds.join(" ") !== dash.teamIds.join(" ") ||
      (layoutEditable && layout !== (dash.options.layout ?? (dash.panels.length === 1 ? "solo" : "grid"))));

  const exportedJson = useMemo(() => (dash ? JSON.stringify(toDashboardExport(dash), null, 2) : ""), [dash]);

  // Follows the server while the editor is untouched, and stops the moment it
  // isn't — a background refetch must not discard what you're typing. Tracked
  // as an explicit flag rather than by comparing against the last seeded value:
  // that comparison has to happen inside the state updater, which React may
  // invoke more than once, and the second pass would see its own result.
  const jsonEdited = useRef(false);
  useEffect(() => {
    if (!jsonEdited.current) setJson(exportedJson);
  }, [exportedJson]);

  // Parses the editor's contents and opens the confirmation. Parse errors
  // surface next to the editor rather than as a toast that scrolls away while
  // you're looking at the JSON that caused them.
  const reviewImport = () => {
    try {
      setPendingImport(parseDashboardExport(json));
      setImportError(null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Invalid dashboard JSON");
    }
  };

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

  // Async Button (components/button) owns the pending state and toasts a
  // failure on its own — the dialog only needs to close itself on success.
  const deleteThisDashboard = async () => {
    const res = await fetch(`/api/dashboards/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? "Couldn't delete dashboard");
    }
    useDashboards.invalidate(qc);
    router.push("/dashboards");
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

  // Loads the file into the editor rather than importing straight away — the
  // JSON is visible and editable before anything replaces the dashboard.
  const onFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // lets picking the same file again re-fire onChange
    if (!file) return;
    jsonEdited.current = true;
    setJson(await file.text());
    setImportError(null);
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
    <div className="container mx-auto">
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
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="json">Import / export</TabsTrigger>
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
                    value={tags}
                    onChange={setTags}
                    suggestions={allTags ?? []}
                    placeholder="e.g. billing, on-call…"
                  />
                </div>
              </Field>
              <Field>
                <FieldLabel>Who can see this</FieldLabel>
                <DashboardShareControl
                  shared={shared}
                  teamIds={teamIds}
                  onChange={({ shared: nextShared, teamIds: nextTeamIds }) => {
                    setShared(nextShared);
                    setTeamIds(nextTeamIds);
                  }}
                  myTeams={myTeams ?? []}
                />
              </Field>
              <Field>
                <FieldLabel>Auto-refresh</FieldLabel>
                <div className="w-fit">
                  <AutoRefreshSelect
                    value={(refreshSeconds ?? 0) * 1000}
                    onChange={(ms) => setRefreshSeconds(ms === 0 ? null : ms / 1000)}
                  />
                </div>
              </Field>
              {layoutEditable && (
                <Field>
                  <FieldLabel>Layout</FieldLabel>
                  <Tabs value={layout} onValueChange={(v) => setLayout(v as typeof layout)} className="w-fit">
                    <TabsList>
                      <TabsTrigger value="solo">
                        <Rows3 className="size-3.5" /> Solo panel
                      </TabsTrigger>
                      <TabsTrigger value="grid">
                        <LayoutGrid className="size-3.5" /> Grid
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                    {layout === "solo"
                      ? "This panel fills the whole page — no grid, no drag."
                      : "Panels arrange on a resizable grid."}
                  </p>
                </Field>
              )}
            </FieldGroup>
          </Card>

          {/* One explicit save for the whole tab. These used to persist as you
              touched them — a toggle wrote immediately while the name waited
              for a blur — so nothing on screen said whether your edits were
              stored. */}
          <div className="flex items-center gap-2">
            <Button
              onClick={() =>
                patch({
                  name: name.trim() || dash.name,
                  tags,
                  shared,
                  teamIds,
                  refreshSeconds,
                  options: layoutEditable ? { layout } : undefined,
                })
              }
            >
              Save settings
            </Button>
            <Button variant="secondary" onClick={resetGeneral} disabled={!generalDirty}>
              Reset
            </Button>
            {generalDirty && (
              <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
                Unsaved changes
              </span>
            )}
          </div>

          <Card className="p-4" style={{ borderColor: "rgba(229,83,75,.35)" }}>
            <div className="text-[13px] font-semibold" style={{ color: "var(--destructive)" }}>
              Danger zone
            </div>
            <p className="text-[12px] mt-1 mb-3" style={{ color: "var(--muted-foreground)" }}>
              Deletes this dashboard and all {dash.panels.length} of its panels. This can&apos;t be undone.
            </p>
            <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-3.5" /> Delete dashboard
            </Button>
          </Card>
        </TabsContent>

        {/* One editor for both directions. The dashboard's own definition is
            what you edit — so "export, tweak, re-apply" is the same surface as
            "paste someone else's and apply", instead of a read-only preview
            beside a separate paste box. */}
        <TabsContent value="json" className="space-y-4">
          <Card className="p-4">
            <div className="text-[13px] font-semibold">Dashboard JSON</div>
            <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
              A portable definition — name, refresh, variables and panels, with no instance-specific ids. Edit it and
              apply, or paste one exported from another Lizard. Applying replaces this dashboard&apos;s settings,
              variables and <em>every</em> panel, with a confirmation first.
            </p>

            <JsonEditor
              value={json}
              onChange={(next) => {
                jsonEdited.current = true;
                setJson(next);
                setImportError(null);
              }}
              minRows={16}
              placeholder="Paste exported dashboard JSON here…"
              className="h-96 resize-none"
            />

            {importError && (
              <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
                {importError}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <Button onClick={reviewImport} disabled={!json.trim()}>
                Apply to this dashboard
              </Button>
              <Button variant="secondary" onClick={exportJson}>
                <Download className="size-3.5" /> Download
              </Button>
              <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(json)}>
                <Copy className="size-3.5" /> Copy
              </Button>
              <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
                <Upload className="size-3.5" /> Load file…
              </Button>
              {json !== exportedJson && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    // Back to following the server, not just back to its text.
                    jsonEdited.current = false;
                    setJson(exportedJson);
                    setImportError(null);
                  }}
                >
                  Reset
                </Button>
              )}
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
            {/* Only once the picker exists: the opening range is a property of
                a control this dashboard doesn't have until the switch is on.
                Stored as a preset, not a from/to — see DashboardOptions
                .datetimeDefault for why a dashboard wants "the last day"
                rather than the two specific days that meant on the day it was
                configured. */}
            {(dash.options.showDatetime ?? false) && (
              <Field orientation="horizontal">
                <FieldLabel htmlFor="datetime-default">Opens on</FieldLabel>
                <DataSelect
                  items={TIME_PRESETS}
                  value={findPreset(dash.options.datetimeDefault)}
                  onChange={(p) => patch({ options: { datetimeDefault: p?.label ?? "" } }).catch(() => {})}
                  getValue={(p) => p.label}
                  getLabel={(p) => p.label}
                  clearable
                  clearLabel="Last 7 days (default)"
                  size="sm"
                />
              </Field>
            )}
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

        <TabsContent value="history" className="space-y-3">
          <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
            A new version is saved every time panel edits are saved from the dashboard view. Keeps the most recent
            100 per dashboard.
          </p>
          {versions === undefined ? (
            <Skeleton className="h-40 w-full" />
          ) : versions.length === 0 ? (
            <Card className="px-6 py-10 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              No saved versions yet — edit and save panels from the dashboard view to start building history.
            </Card>
          ) : (
            versions.map((v) => (
              <Card key={v.id} className="p-3">
                <div className="flex items-center gap-3">
                  <History className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">{new Date(v.createdAt).toLocaleString()}</div>
                    <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                      {v.panelCount} panel{v.panelCount === 1 ? "" : "s"}
                      {v.createdByName ? ` · saved by ${v.createdByName}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button variant="secondary" size="sm" onClick={() => setCreatingFromVersion(v)}>
                      <Plus className="size-3.5" /> New dashboard
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setRestoringVersion(v)}>
                      <RotateCcw className="size-3.5" /> Restore
                    </Button>
                  </div>
                </div>
              </Card>
            ))
          )}
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={!!pendingImport}
        onOpenChange={(o) => !o && setPendingImport(null)}
        size="default"
        destructive={false}
        title="Replace this dashboard?"
        description={`This deletes all ${dash.panels.length} existing panel${dash.panels.length === 1 ? "" : "s"} and replaces them with ${pendingImport?.panels.length ?? 0} from "${pendingImport?.name}", and overwrites this dashboard's name, refresh interval, and variables. This can't be undone.`}
        confirmLabel="Replace"
        pendingLabel="Importing…"
        pending={importing}
        onConfirm={performImport}
      />

      <ConfirmDialog
        open={!!restoringVersion}
        onOpenChange={(o) => !o && setRestoringVersion(null)}
        destructive={false}
        title="Replace the current dashboard with this version?"
        description={
          restoringVersion
            ? `This replaces every current panel with the ${restoringVersion.panelCount} panel${restoringVersion.panelCount === 1 ? "" : "s"} from the version saved ${new Date(restoringVersion.createdAt).toLocaleString()}. This can't be undone.`
            : ""
        }
        confirmLabel="Restore"
        pendingLabel="Restoring…"
        pending={restoring}
        onConfirm={restoreVersion}
      />

      <DashboardSaveDialog
        open={!!creatingFromVersion}
        onOpenChange={(o) => !o && setCreatingFromVersion(null)}
        title="New dashboard from this version"
        description="Copies every panel and variable from this version. The copy belongs to you."
        defaultName={
          creatingFromVersion
            ? `${creatingFromVersion.snapshot.name} (${new Date(creatingFromVersion.createdAt).toLocaleString()})`
            : ""
        }
        defaultTags={dash.tags}
        defaultShared={dash.shared}
        defaultTeamIds={dash.teamIds}
        defaultLayout={creatingFromVersion?.panelCount === 1 ? "solo" : "grid"}
        layoutEditable={false}
        submitLabel="Create"
        onSubmit={async ({ name, tags, shared, teamIds, layout }) => {
          if (!creatingFromVersion) return;
          const newId = await createDashboardFromExport(creatingFromVersion.snapshot, {
            name,
            tags,
            shared,
            teamIds,
            layout,
          });
          useDashboards.invalidate(qc);
          router.push(`/dashboards/${newId}`);
        }}
      />

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{dash.name}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the dashboard and all {dash.panels.length} of its panels. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={deleteThisDashboard}>
              Delete dashboard
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
