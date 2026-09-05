"use client";

// Create a *new* dashboard from an exported DashboardExport JSON — the
// library's counterpart to the settings page's Import/export tab, which only
// replaces an existing dashboard. Nothing here is destructive (there's
// nothing to overwrite yet), so unlike that flow this skips the confirm step.
import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/dialog";
import { JsonEditor } from "@/components/ui/sql-editor";
import { parseDashboardExport } from "@/lib/dashboard-export";
import { createDashboardFromExport } from "./create-dashboard-from-export";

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
    const dashboardId = await createDashboardFromExport(parsed);
    setJson("");
    onOpenChange(false);
    onImported(dashboardId);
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
            Paste a dashboard exported from another Lizard (or load its JSON file) — this creates a new dashboard, it
            doesn&apos;t touch anything existing.
          </p>
          <JsonEditor
            value={json}
            onChange={setJson}
            minRows={14}
            placeholder="Paste exported dashboard JSON here…"
            className="h-80 resize-none"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={onFileSelected}
          />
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
