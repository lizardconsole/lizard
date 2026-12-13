"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Download, Upload } from "lucide-react";
import { request } from "@/lib/request";
import { pluralize } from "@/lib/pluralize";
import { copyText } from "@/lib/clipboard";
import { downloadBlob } from "@/lib/csv";
import { v7 } from "@/lib/uuid";
import { toDashboardExport, parseDashboardExport, rowsFromExport, type DashboardExport } from "@/lib/dashboard-export";
import { Button } from "@/components/button";
import { Card } from "@/components/ui/card";
import { JsonEditor } from "@/components/ui/sql-editor";
import { useConfirm } from "@/hooks/alert";
import { useDashboards } from "@/components/charts/hooks";
import type { SettingsTabProps } from "./settings-tab-props";

function exportFilename(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "dashboard"}.json`;
}

export function JsonTab({ dash, patch }: SettingsTabProps) {
  const qc = useQueryClient();
  const confirmReplace = useConfirm({ confirmLabel: "Replace", destructive: false });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const exportedJson = useMemo(() => toDashboardExport.json(dash), [dash]);
  const [json, setJson] = useState(exportedJson);
  const [edited, setEdited] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (!edited) setJson(exportedJson);
  }, [exportedJson, edited]);

  const edit = (next: string) => {
    setEdited(true);
    setJson(next);
    setImportError(null);
  };

  const resetJson = () => {
    setEdited(false);
    setJson(exportedJson);
    setImportError(null);
  };

  const onFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) edit(await file.text());
  };

  const performImport = async (incoming: DashboardExport) => {
    setImporting(true);
    try {
      await patch({
        name: incoming.name,
        refreshSeconds: incoming.refreshSeconds,
        variables: incoming.variables,
        options: { showDatetime: incoming.showDatetime ?? false, datetimeDefault: incoming.datetimeDefault ?? null, rows: [] },
      });
      await Promise.all(dash.panels.map((p) => request.del(`/api/panels/${p.id}`)));
      const panelIds = incoming.panels.map(() => v7());
      const results = await Promise.allSettled(
        incoming.panels.map((p, i) =>
          request.post(`/api/dashboards/${dash.id}/panels`, { id: panelIds[i], spec: p.spec, pos: { x: p.x, y: p.y, w: p.w, h: p.h } }),
        ),
      );
      const createdIds = results.map((r, i) => (r.status === "fulfilled" ? (panelIds[i] ?? null) : null));
      const rows = rowsFromExport(incoming, createdIds);
      if (rows.length > 0) await patch({ options: { rows } });
      const failed = results.filter((r) => r.status === "rejected").length;
      qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
      useDashboards.invalidate(qc);
      toast(failed > 0 ? `Imported with ${pluralize(failed, "panel")} failing` : "Dashboard imported");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const reviewImport = async () => {
    let parsed: DashboardExport;
    try {
      parsed = parseDashboardExport(json);
      setImportError(null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Invalid dashboard JSON");
      return;
    }
    const locked = dash.lockedPanelIds?.length ?? 0;
    if (locked > 0) {
      setImportError(
        `This dashboard has ${pluralize(locked, "panel")} on connections you can't read. Ask an admin to replace it, or create a new dashboard from this JSON.`,
      );
      return;
    }
    const ok = await confirmReplace("Replace this dashboard?", {
      description: `This deletes ${pluralize(dash.panels.length, "existing panel")} and replaces them with ${parsed.panels.length} from "${parsed.name}", and overwrites this dashboard's name, refresh interval, and variables. This can't be undone.`,
    });
    if (ok) await performImport(parsed);
  };

  return (
    <Card className="p-4">
      <div className="text-[13px] font-semibold">Dashboard JSON</div>
      <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
        A portable definition — name, refresh, variables and panels, with no instance-specific ids. Edit it and apply, or paste one exported
        from another Lizard. Applying replaces this dashboard&apos;s settings, variables and <em>every</em> panel, with a confirmation
        first.
      </p>

      <JsonEditor
        value={json}
        onChange={edit}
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
        <Button variant="secondary" onClick={() => downloadBlob(exportedJson, "application/json", exportFilename(dash.name))}>
          <Download className="size-3.5" /> Download
        </Button>
        <Button variant="secondary" onClick={() => copyText(json)}>
          <Copy className="size-3.5" /> Copy
        </Button>
        <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
          <Upload className="size-3.5" /> Load file…
        </Button>
        {json !== exportedJson && (
          <Button variant="ghost" onClick={resetJson}>
            Reset
          </Button>
        )}
        <input ref={fileInputRef} type="file" accept="application/json" className="hidden" onChange={onFileSelected} />
      </div>
    </Card>
  );
}
