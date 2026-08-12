"use client";

// Create a *new* dashboard from an exported DashboardExport JSON — the
// library's counterpart to the settings page's Import/export tab, which only
// replaces an existing dashboard. Nothing here is destructive (there's
// nothing to overwrite yet), so unlike that flow this skips the confirm step.
import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { JsonEditor } from "@/components/ui/sql-editor";
import { parseDashboardExport } from "@/lib/dashboard-export";

export function ImportDashboardDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (dashboardId: string) => void;
}) {
  const [json, setJson] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const onFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setJson(await file.text());
  };

  const doImport = async () => {
    const parsed = parseDashboardExport(json);
    const res = await fetch("/api/dashboards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: parsed.name,
        refreshSeconds: parsed.refreshSeconds,
        layout: parsed.panels.length === 1 ? "solo" : "grid",
      }),
    });
    const dash = await res.json();
    if (!res.ok) throw new Error(dash.error ?? "Couldn't create dashboard");

    if (parsed.variables.length > 0) {
      await fetch(`/api/dashboards/${dash.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variables: parsed.variables }),
      });
    }
    const results = await Promise.allSettled(
      parsed.panels.map((p) =>
        fetch(`/api/dashboards/${dash.id}/panels`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ spec: p.spec, pos: { x: p.x, y: p.y, w: p.w, h: p.h } }),
        }),
      ),
    );
    const failed = results.filter((r) => r.status === "rejected" || (r.status === "fulfilled" && !r.value.ok)).length;
    if (failed > 0) throw new Error(`Dashboard created, but ${failed} panel(s) failed to import`);

    setJson("");
    onOpenChange(false);
    onImported(dash.id);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setJson("");
        onOpenChange(o);
      }}
    >
      <DialogContent showCloseButton className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import dashboard</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <p className="text-[12px] -mt-1" style={{ color: "var(--muted-foreground)" }}>
            Paste a dashboard exported from another Lizard (or load its JSON file) — this creates a new dashboard,
            it doesn&apos;t touch anything existing.
          </p>
          <JsonEditor
            value={json}
            onChange={setJson}
            minRows={14}
            placeholder="Paste exported dashboard JSON here…"
            className="h-80 resize-none"
          />
          <input ref={fileInputRef} type="file" accept="application/json" className="hidden" onChange={onFileSelected} />
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
            <Upload className="size-3.5" /> Load file…
          </Button>
          <span className="flex-1" />
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <AsyncButton disabled={!json.trim()} onClick={doImport}>
            Import
          </AsyncButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
