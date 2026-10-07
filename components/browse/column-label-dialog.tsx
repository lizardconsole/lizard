"use client";

import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ColumnMeta } from "./use-table-meta";

interface ColumnLabelDialogProps {
  column: ColumnMeta;
  onSave(label: string | null): Promise<void>;
  onClose(): void;
}

export function ColumnLabelDialog({ column, onSave, onClose }: ColumnLabelDialogProps) {
  const id = useId();
  const [draft, setDraft] = useState(column.label);

  useEffect(() => setDraft(column.label), [column.col.name]);

  async function save(label: string | null) {
    await onSave(label);
    onClose();
  }

  const trimmed = draft.trim();

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Set column label"
      description={`Display name for ${column.col.name}`}
      width="min(90vw, 26rem)"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={() => save(null)}>
            Reset to default
          </Button>
          <Button size="sm" disabled={!trimmed} onClick={() => save(trimmed)}>
            Save
          </Button>
        </>
      }
    >
      <Label htmlFor={id} className="mb-1.5">
        Label
      </Label>
      <Input
        id={id}
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && trimmed)
            save(trimmed).catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
        }}
      />
    </Dialog>
  );
}
