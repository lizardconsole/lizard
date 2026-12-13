"use client";

import { config } from "@/config/client";
import type { IdParams } from "@/lib/types";
import { request } from "@/lib/request";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { createQuerySchema } from "@/hooks/query-schema";
import {
  ArrowDownUp,
  Copy,
  Download,
  History,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Stethoscope,
  Trash2,
  TriangleAlert,
  Upload,
  Variable,
  X,
} from "lucide-react";
import type { Dashboard, DashboardOptions, DashboardVariable } from "@/lib/types";
import { useAuth } from "@/components/auth-context";
import { UserCombobox, type UserOption } from "../../../settings/user-combobox";
import { useRequireAccess } from "@/hooks/require-access";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { JsonEditor } from "@/components/ui/sql-editor";
import { useConfirm } from "@/hooks/alert";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/use-tags";
import { VariableFormCard } from "@/components/charts/variable-form-card";
import { DashboardShareControl } from "../../dashboard-share-control";
import { IndexDoctorTab } from "./doctor/index-doctor-tab";
import { createDashboardFromExport } from "../../create-dashboard-from-export";
import { DashboardSaveDialog } from "../../dashboard-save-dialog";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { DatetimeRangePicker } from "@/components/range-pickers";
import { downloadBlob } from "@/lib/csv";
import { toDashboardExport, parseDashboardExport, rowsFromExport, type DashboardExport } from "@/lib/dashboard-export";
import { DATETIME_VARIABLE_NAME, referencesVariable } from "@/lib/dashboard-variables";
import { DEFAULT_RANGE, toTimeRange } from "@/lib/date-presets";
import { copyText } from "@/lib/clipboard";
import { v7 } from "@/lib/uuid";

const VAR_TYPE_LABEL: Record<Exclude<DashboardVariable["type"], "daterange">, string> = {
  text: "Text",
  number: "Number",
  select: "Select",
  multiselect: "Multi-select",
  autocomplete: "Autocomplete",
};

interface DashboardPatch {
  name?: string;
  refreshSeconds?: number | null;
  variables?: DashboardVariable[];
  shared?: boolean;
  teams?: string[];
  tags?: string[];
  ownerId?: string;
  options?: Partial<DashboardOptions>;
}

interface VariableRowProps {
  variable: DashboardVariable;
  usedBy: string[];
  onEdit(): void;
  onRemove(): void;
}

function variableSummary(v: DashboardVariable): string {
  if (v.type === "daterange") return `${v.from} → ${v.to}`;
  if (v.type === "select" || v.type === "multiselect") {
    return v.source.kind === "static" ? `${v.source.options.length} option(s)` : "options from query";
  }
  return v.value ? `default “${v.value}”` : "no default";
}

function panelCount(n: number): string {
  return `${n} panel${n === 1 ? "" : "s"}`;
}

function VariableRow({ variable, usedBy, onEdit, onRemove }: VariableRowProps) {
  const token = `\${${variable.name}}`;
  return (
    <Card className="gap-1 p-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13px] font-medium">{variable.label || variable.name}</span>
        <button
          type="button"
          className="text-[11px] code hover:text-foreground"
          style={{ color: "var(--muted-foreground-faint)" }}
          title="Copy token"
          onClick={() => copyText(token)}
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
        <Tooltip>
          <TooltipTrigger
            render={
              <p className="w-fit cursor-default text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                Used by {panelCount(usedBy.length)}
              </p>
            }
          />
          <TooltipContent>{usedBy.join(", ")}</TooltipContent>
        </Tooltip>
      )}
    </Card>
  );
}

const SETTINGS_TABS = ["general", "variables", "history", "json", "doctor"] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

const useSettingsTabParam = createQuerySchema({ tab: z.enum(SETTINGS_TABS).default("general") });

interface DashboardVersionSummary {
  id: number;
  createdAt: string;
  createdByName: string | null;
  panelCount: number;
  snapshot: DashboardExport;
}

export default function DashboardSettingsPage() {
  const { id } = useParams<IdParams>();
  const qc = useQueryClient();
  const router = useRouter();
  const { loading: authLoading, isAdmin } = useAuth();

  const [{ tab: requestedTab }, setTabParam] = useSettingsTabParam();
  const tab = requestedTab === "doctor" && !config.features.ai ? "general" : requestedTab;
  const setTab = (next: string) => setTabParam({ tab: next as SettingsTab });
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [shared, setShared] = useState(false);
  const [teams, setTeams] = useState<string[]>([]);
  const [refreshSeconds, setRefreshSeconds] = useState<number | null>(null);
  const [editing, setEditing] = useState<DashboardVariable | "new" | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const confirmDelete = useConfirm({ confirmLabel: "Delete dashboard" });
  const confirmReplace = useConfirm({ confirmLabel: "Replace", destructive: false });
  const confirmRemoveVariable = useConfirm({ confirmLabel: "Remove variable" });
  const confirmTransfer = useConfirm({ confirmLabel: "Transfer", destructive: false });
  const [json, setJson] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const allTags = useTags();

  const { data: dash, isPending: dashPending } = useQuery<Dashboard>({
    queryKey: ["dashboard", id],
    queryFn: ({ signal }) => request<Dashboard>(`/api/dashboards/${id}`, { signal }),
  });

  useRequireAccess(!!dash?.canEdit, {
    loading: authLoading || dashPending,
    fallback: `/dashboards/${id}`,
  });

  const { data: versions } = useQuery<DashboardVersionSummary[]>({
    queryKey: ["dashboard-versions", id],
    queryFn: ({ signal }) => request<DashboardVersionSummary[]>(`/api/dashboards/${id}/versions`, { signal }),
    enabled: tab === "history",
  });
  const [restoring, setRestoring] = useState(false);
  const confirmRestore = useConfirm({ confirmLabel: "Restore", destructive: false });
  const restoreVersion = async (version: DashboardVersionSummary) => {
    const ok = await confirmRestore("Replace the current dashboard with this version?", {
      description: `This replaces every current panel with the ${version.panelCount} panel${version.panelCount === 1 ? "" : "s"} from the version saved ${version.createdAt}. This can't be undone.`,
    });
    if (!ok) return;
    setRestoring(true);
    try {
      await request.post(`/api/dashboards/${id}/versions/${version.id}/restore`);
      qc.invalidateQueries({ queryKey: ["dashboard", id] });
      toast("Dashboard restored");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't restore this version");
    } finally {
      setRestoring(false);
    }
  };

  const [creatingFromVersion, setCreatingFromVersion] = useState<DashboardVersionSummary | null>(null);

  const resetGeneral = useCallback(() => {
    if (!dash) return;
    setName(dash.name);
    setTags(dash.tags);
    setShared(dash.shared);
    setTeams(dash.teams);
    setRefreshSeconds(dash.refreshSeconds);
  }, [dash]);

  useEffect(() => {
    resetGeneral();
  }, [resetGeneral]);

  const generalDirty =
    !!dash &&
    (name !== dash.name ||
      shared !== dash.shared ||
      [...teams].sort().join(" ") !== [...dash.teams].sort().join(" ") ||
      refreshSeconds !== dash.refreshSeconds ||
      tags.join(" ") !== dash.tags.join(" "));

  const exportedJson = useMemo(() => (dash ? toDashboardExport.json(dash) : ""), [dash]);

  const datetimeDefault = dash?.options.datetimeDefault ?? toTimeRange(DEFAULT_RANGE);
  const usesDatetimeToken = dash?.panels.some((panel) => referencesVariable(panel.spec.query.sql, DATETIME_VARIABLE_NAME)) ?? false;

  const jsonEdited = useRef(false);
  useEffect(() => {
    if (!jsonEdited.current) setJson(exportedJson);
  }, [exportedJson]);

  const reviewImport = async () => {
    let parsed: DashboardExport;
    try {
      parsed = parseDashboardExport(json);
      setImportError(null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Invalid dashboard JSON");
      return;
    }
    if (!dash) return;
    const locked = dash.lockedPanelIds?.length ?? 0;
    if (locked > 0) {
      setImportError(
        `This dashboard has ${panelCount(locked)} on connections you can't read. Ask an admin to replace it, or create a new dashboard from this JSON.`,
      );
      return;
    }
    const ok = await confirmReplace("Replace this dashboard?", {
      description: `This deletes all ${dash.panels.length} existing panel${dash.panels.length === 1 ? "" : "s"} and replaces them with ${parsed.panels.length} from "${parsed.name}", and overwrites this dashboard's name, refresh interval, and variables. This can't be undone.`,
    });
    if (!ok) return;
    await performImport(parsed);
  };

  const patch = async (fields: DashboardPatch) => {
    try {
      await request.patch(`/api/dashboards/${id}`, fields);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save changes");
      throw e;
    }
    qc.invalidateQueries({ queryKey: ["dashboard", id] });
    qc.invalidateQueries({ queryKey: ["dashboard-tags"] });
    useDashboards.invalidate(qc);
  };

  const transferOwnership = async (next: UserOption | null) => {
    if (!dash || !next || next.id === dash.ownerId) return;
    const ok = await confirmTransfer(`Transfer "${dash.name}" to ${next.name || next.email}?`, {
      description: "They become its owner and can edit, transfer or delete it.",
    });
    if (ok) await patch({ ownerId: next.id }).catch(() => {});
  };

  const deleteThisDashboard = async () => {
    await request.del(`/api/dashboards/${id}`);
    useDashboards.invalidate(qc);
    router.push("/dashboards");
  };

  const exportJson = () => {
    if (!dash) return;
    const json = toDashboardExport.json(dash);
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
    e.target.value = "";
    if (!file) return;
    jsonEdited.current = true;
    setJson(await file.text());
    setImportError(null);
  };

  const performImport = async (pendingImport: DashboardExport) => {
    if (!dash) return;
    setImporting(true);
    try {
      await patch({
        name: pendingImport.name,
        refreshSeconds: pendingImport.refreshSeconds,
        variables: pendingImport.variables,
        options: {
          showDatetime: pendingImport.showDatetime ?? false,
          datetimeDefault: pendingImport.datetimeDefault ?? null,
          rows: [],
        },
      });
      await Promise.all(dash.panels.map((p) => request.del(`/api/panels/${p.id}`)));
      const panelIds = pendingImport.panels.map(() => v7());
      const results = await Promise.allSettled(
        pendingImport.panels.map((p, i) =>
          request.post(`/api/dashboards/${id}/panels`, {
            id: panelIds[i],
            spec: p.spec,
            pos: { x: p.x, y: p.y, w: p.w, h: p.h },
          }),
        ),
      );
      const createdIds = results.map((r, i) => (r.status === "fulfilled" ? (panelIds[i] ?? null) : null));
      const rows = rowsFromExport(pendingImport, createdIds);
      if (rows.length > 0) await patch({ options: { rows } });
      const failed = results.filter((r) => r.status === "rejected").length;
      qc.invalidateQueries({ queryKey: ["dashboard", id] });
      useDashboards.invalidate(qc);
      toast(failed > 0 ? `Imported with ${failed} panel(s) failing` : "Dashboard imported");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const variables = (dash?.variables ?? []).filter((v) => v.type !== "daterange");

  const blocksUsing = (name: string): string[] =>
    (dash?.panels ?? []).filter((p) => referencesVariable(p.spec.query.sql, name)).map((p) => p.spec.title || "Untitled panel");

  const removeVariable = async (variable: DashboardVariable) => {
    if (!dash) return;
    const usedBy = blocksUsing(variable.name);
    if (usedBy.length > 0) {
      const ok = await confirmRemoveVariable(`Remove ${variable.label || variable.name}?`, {
        description: `${panelCount(usedBy.length)} use \${${variable.name}} (${usedBy.join(", ")}). Their queries will fail until you edit them.`,
      });
      if (!ok) return;
    }
    patch({ variables: dash.variables.filter((v) => v.name !== variable.name) }).catch(() => {});
  };

  const upsertVariable = async (variable: DashboardVariable) => {
    if (!dash) return;
    const original = editing !== "new" && editing ? editing.name : null;
    const next = dash.variables.some((v) => v.name === original)
      ? dash.variables.map((v) => (v.name === original ? variable : v))
      : [...dash.variables, variable];
    try {
      await patch({ variables: next });
      setEditing(null);
    } catch {}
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
          <TabsTrigger value="general">
            <SlidersHorizontal /> General
          </TabsTrigger>
          <TabsTrigger value="variables">
            <Variable /> Variables
          </TabsTrigger>
          <TabsTrigger value="history">
            <History /> History
          </TabsTrigger>
          <TabsTrigger value="json">
            <ArrowDownUp /> Import / export
          </TabsTrigger>
          {config.features.ai && (
            <TabsTrigger value="doctor">
              <Stethoscope /> Doctor
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="general" className="space-y-4">
          <Card className="p-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="dashboard-name">Name</FieldLabel>
                <Input id="dashboard-name" className="max-w-sm" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel>Tags</FieldLabel>
                <div className="max-w-sm">
                  <TagsInput value={tags} onChange={setTags} suggestions={allTags} placeholder="e.g. billing, on-call…" />
                </div>
              </Field>
              <Field>
                <FieldLabel>Who can see this</FieldLabel>
                <DashboardShareControl
                  shared={shared}
                  teams={teams}
                  onChange={(next) => {
                    setShared(next.shared);
                    setTeams(next.teams);
                  }}
                />
              </Field>
              <Field>
                <FieldLabel>Owner</FieldLabel>
                <div className="text-[12.5px] leading-5">
                  {isAdmin ? (
                    <div className="max-w-sm">
                      <UserCombobox
                        value={dash.ownerEmail ? { id: dash.ownerId, email: dash.ownerEmail, name: dash.ownerName ?? null } : null}
                        onChange={transferOwnership}
                        placeholder="Pick a new owner…"
                      />
                    </div>
                  ) : (
                    (dash.ownerName || dash.ownerEmail) && (
                      <div>
                        {dash.ownerName ?? dash.ownerEmail}
                        {dash.ownerName && dash.ownerEmail && (
                          <span style={{ color: "var(--muted-foreground)" }}> · {dash.ownerEmail}</span>
                        )}
                      </div>
                    )
                  )}
                  <div className="mt-1" style={{ color: "var(--muted-foreground)" }}>
                    Created {new Date(dash.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                  </div>
                </div>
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
            </FieldGroup>
          </Card>

          <div className="flex items-center gap-2">
            <Button
              onClick={() =>
                patch({
                  name: name.trim() || dash.name,
                  tags,
                  shared,
                  teams,
                  refreshSeconds,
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
            <Button
              variant="destructive"
              onClick={async () => {
                if (
                  !(await confirmDelete(`Delete "${dash.name}"?`, {
                    description: `This deletes the dashboard and all ${dash.panels.length} of its panels. This can't be undone.`,
                  }))
                )
                  return;
                await deleteThisDashboard();
              }}
            >
              <Trash2 className="size-3.5" /> Delete dashboard
            </Button>
          </Card>
        </TabsContent>

        <TabsContent value="json" className="space-y-4">
          <Card className="p-4">
            <div className="text-[13px] font-semibold">Dashboard JSON</div>
            <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
              A portable definition — name, refresh, variables and panels, with no instance-specific ids. Edit it and apply, or paste one
              exported from another Lizard. Applying replaces this dashboard&apos;s settings, variables and <em>every</em> panel, with a
              confirmation first.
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
              <Button onClick={reviewImport} disabled={!json.trim() || importing}>
                {importing ? "Importing…" : "Apply to this dashboard"}
              </Button>
              <Button variant="secondary" onClick={exportJson}>
                <Download className="size-3.5" /> Download
              </Button>
              <Button variant="secondary" onClick={() => copyText(json)}>
                <Copy className="size-3.5" /> Copy
              </Button>
              <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
                <Upload className="size-3.5" /> Load file…
              </Button>
              {json !== exportedJson && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    jsonEdited.current = false;
                    setJson(exportedJson);
                    setImportError(null);
                  }}
                >
                  Reset
                </Button>
              )}
              <input ref={fileInputRef} type="file" accept="application/json" className="hidden" onChange={onFileSelected} />
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="variables" className="space-y-3">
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
            {(dash.options.showDatetime || usesDatetimeToken) && (
              <Field orientation="horizontal">
                <FieldLabel>Opens on</FieldLabel>
                <div className="flex items-center gap-1">
                  <DatetimeRangePicker
                    from={datetimeDefault.from}
                    to={datetimeDefault.to}
                    onChange={(datetimeDefault) => patch({ options: { datetimeDefault } }).catch(() => {})}
                  />
                  {dash.options.datetimeDefault && (
                    <Button variant="ghost" size="sm" onClick={() => patch({ options: { datetimeDefault: null } }).catch(() => {})}>
                      Use default
                    </Button>
                  )}
                </div>
              </Field>
            )}
          </Card>

          {variables.length === 0 && (
            <Card className="px-6 py-10 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              No variables yet. Variables let a viewer filter every panel at once — add one and reference it in a panel's SQL as{" "}
              <span className="code">{"${name}"}</span>.
            </Card>
          )}
          {variables.map((v) =>
            editing !== "new" && editing?.name === v.name ? (
              <VariableFormCard
                key={v.name}
                initial={editing}
                variables={variables}
                onCancel={() => setEditing(null)}
                onSave={upsertVariable}
              />
            ) : (
              <VariableRow
                key={v.name}
                variable={v}
                usedBy={blocksUsing(v.name)}
                onEdit={() => setEditing(v)}
                onRemove={() => removeVariable(v)}
              />
            ),
          )}
          {editing === "new" && (
            <VariableFormCard initial={null} variables={variables} onCancel={() => setEditing(null)} onSave={upsertVariable} />
          )}
          {editing === null && (
            <Button variant="secondary" onClick={() => setEditing("new")}>
              <Plus className="size-3.5" /> Add variable
            </Button>
          )}
        </TabsContent>

        <TabsContent value="history" className="space-y-3">
          <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
            A new version is saved every time panel edits are saved from the dashboard view. Keeps the most recent 100 per dashboard.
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
                    <div className="text-[13px] font-medium">{v.createdAt}</div>
                    <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                      {v.panelCount} panel{v.panelCount === 1 ? "" : "s"}
                      {v.createdByName ? ` · saved by ${v.createdByName}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button variant="secondary" size="sm" onClick={() => setCreatingFromVersion(v)}>
                      <Plus className="size-3.5" /> New dashboard
                    </Button>
                    <Button variant="secondary" size="sm" disabled={restoring} onClick={() => restoreVersion(v)}>
                      <RotateCcw className="size-3.5" /> Restore
                    </Button>
                  </div>
                </div>
              </Card>
            ))
          )}
        </TabsContent>

        {config.features.ai && (
          <TabsContent value="doctor">
            <IndexDoctorTab dashboardId={id} />
          </TabsContent>
        )}
      </Tabs>

      <DashboardSaveDialog
        open={!!creatingFromVersion}
        onOpenChange={(o) => !o && setCreatingFromVersion(null)}
        title="New dashboard from this version"
        description="Copies every panel and variable from this version. The copy belongs to you."
        defaultName={creatingFromVersion ? `${creatingFromVersion.snapshot.name} (${creatingFromVersion.createdAt})` : ""}
        defaultTags={dash.tags}
        defaultShared={dash.shared}
        submitLabel="Create"
        onSubmit={async ({ name, tags, shared, teams: chosenTeams }) => {
          if (!creatingFromVersion) return;
          const newId = await createDashboardFromExport(creatingFromVersion.snapshot, { name, tags, shared, teams: chosenTeams });
          useDashboards.invalidate(qc);
          router.push(`/dashboards/${newId}`);
        }}
      />
    </div>
  );
}
