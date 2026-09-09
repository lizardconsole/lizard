"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarRange, LayoutGrid, Plug, TriangleAlert, Upload } from "lucide-react";
import { blockViewLabel } from "@/lib/types";
import { readDashboardExport, type DashboardExport } from "@/lib/dashboard-export";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { JsonEditor } from "@/components/ui/sql-editor";
import { useConnectionLookup } from "@/components/connections/use-connections";
import { useDashboards } from "@/components/charts/use-dashboards";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { createDashboardFromExport } from "../create-dashboard-from-export";
import { DashboardSaveDialog, type DashboardSaveDialogValues } from "../dashboard-save-dialog";

export default function ImportDashboardPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { isEditor, loading: authLoading } = useAuth();
  useRequireAccess(isEditor, { loading: authLoading, fallback: "/dashboards" });

  const [json, setJson] = useState("");
  const [naming, setNaming] = useState(false);
  const [dropping, setDropping] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const { parsed, error } = useMemo(() => readDashboardExport(json), [json]);

  const loadFile = async (file: File | null | undefined) => {
    if (file) setJson(await file.text());
  };

  const doImport = async (values: DashboardSaveDialogValues) => {
    if (!parsed) return;
    const id = await createDashboardFromExport(parsed, values);
    useDashboards.invalidate(qc);
    router.push(`/dashboards/${id}`);
  };

  return (
    <div className="container mx-auto">
      <Breadcrumbs
        className="mb-4"
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: "Import" }]}
      />
      <div className="mb-6">
        <h1 className="text-xl font-semibold mb-1 flex items-center gap-1.5">
          <Upload className="size-4.5" /> Import a dashboard
        </h1>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Paste a dashboard exported from another Lizard, or drop its JSON file below. This creates a new dashboard — it
          doesn&apos;t touch anything existing.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDropping(false);
              loadFile(e.dataTransfer.files[0]);
            }}
            className={`rounded-lg ${dropping ? "ring-2 ring-primary" : ""}`}
          >
            <JsonEditor
              value={json}
              onChange={setJson}
              minRows={16}
              placeholder="Paste exported dashboard JSON here, or drop a .json file…"
              className="h-96 resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => fileInput.current?.click()}>
              <Upload className="size-3.5" /> Load file…
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                loadFile(file);
              }}
            />
            {json.trim() && (
              <Button variant="ghost" onClick={() => setJson("")}>
                Clear
              </Button>
            )}
          </div>

          {error && (
            <div
              className="rounded-md border px-3 py-2.5 text-[12.5px] whitespace-pre-wrap"
              style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
            >
              {error}
            </div>
          )}

          {parsed && <ExportPreview dashboard={parsed} />}
        </CardContent>
        <CardFooter className="justify-end gap-2">
          <Button variant="secondary" onClick={() => router.push("/dashboards")}>
            Cancel
          </Button>
          <Button disabled={!parsed} onClick={() => setNaming(true)}>
            Import
          </Button>
        </CardFooter>
      </Card>

      <DashboardSaveDialog
        open={naming}
        onOpenChange={setNaming}
        title="Import dashboard"
        description="Name it and settle who can see it — everything else comes from the file."
        defaultName={parsed?.name ?? ""}
        defaultLayout="grid"
        defaultShowDatetime={parsed?.showDatetime ?? false}
        submitLabel="Import"
        onSubmit={doImport}
      />
    </div>
  );
}

interface ExportPreviewProps {
  dashboard: DashboardExport;
}

function ExportPreview({ dashboard }: ExportPreviewProps) {
  const referenced = useMemo(
    () => [...new Set(dashboard.panels.flatMap((p) => p.spec.query?.connections ?? []))],
    [dashboard],
  );
  const { byName, pending } = useConnectionLookup(referenced);
  const missing = pending ? [] : referenced.filter((name) => !byName.has(name));

  return (
    <div className="border-t border-border pt-3 mt-1 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-medium flex-1 min-w-0 truncate">{dashboard.name}</div>
        <span className="tag">
          {dashboard.panels.length} panel{dashboard.panels.length === 1 ? "" : "s"}
        </span>
        {dashboard.showDatetime && (
          <span className="tag gap-1">
            <CalendarRange className="size-2.5" /> date range
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        {dashboard.panels.map((p, i) => (
          <div key={i} className="panel px-2.5 py-1.5 flex items-center gap-2 text-[12.5px]">
            <LayoutGrid className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
            <span className="flex-1 min-w-0 truncate">{p.spec.title || "Untitled panel"}</span>
            <span className="shrink-0" style={{ color: "var(--muted-foreground)" }}>
              {blockViewLabel(p.spec.view)}
            </span>
            <span className="tag shrink-0" style={{ fontSize: 10 }}>
              {p.w}×{p.h}
            </span>
          </div>
        ))}
      </div>

      {dashboard.variables.length > 0 && (
        <div className="space-y-1.5">
          <SectionLabel>Filters</SectionLabel>
          {dashboard.variables.map((v) => (
            <div key={v.name} className="flex items-center gap-2 text-[12.5px] panel px-2.5 py-1.5">
              <span className="flex-1 min-w-0 truncate">{v.label || v.name}</span>
              <span className="tag shrink-0" style={{ fontSize: 10 }}>
                {v.type}
                {v.type === "select" && v.multi ? " · multi" : ""}
              </span>
            </div>
          ))}
        </div>
      )}

      {referenced.length > 0 && (
        <div className="space-y-1.5">
          <SectionLabel>Connections used</SectionLabel>
          <div className="flex flex-wrap items-center gap-1">
            {referenced.map((name) => (
              <span
                key={name}
                className="tag gap-1"
                style={missing.includes(name) ? { color: "var(--warning)" } : undefined}
              >
                <Plug className="size-2.5" /> {name}
              </span>
            ))}
          </div>
        </div>
      )}

      {missing.length > 0 && (
        <div
          className="rounded-md border px-3 py-2.5 text-[12px] flex items-start gap-1.5"
          style={{ color: "var(--warning)", borderColor: "color-mix(in srgb, var(--warning) 40%, transparent)" }}
        >
          <TriangleAlert className="size-3.5 shrink-0 mt-px" />
          <span className="min-w-0">
            {missing.length === 1 ? "Connection" : "Connections"} {missing.join(", ")}{" "}
            {missing.length === 1 ? "is" : "are"} not configured here. The dashboard imports fine, but those panels
            won&apos;t run until a connection with the same name exists.
          </span>
        </div>
      )}
    </div>
  );
}

interface SectionLabelProps {
  children: React.ReactNode;
}

function SectionLabel({ children }: SectionLabelProps) {
  return (
    <div
      className="text-[11px] font-semibold tracking-wide uppercase"
      style={{ color: "var(--muted-foreground-faint)" }}
    >
      {children}
    </div>
  );
}
