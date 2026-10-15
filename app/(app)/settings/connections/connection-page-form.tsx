"use client";

import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/button";
import { Card } from "@/components/ui/card";
import { EngineIcon } from "@/components/engine-icon";
import { ConnectionFormFields, ConnectionFormActions } from "../connection-form";
import { useConnectionForm, type ConnectionFormMode, type ConnectionRow } from "../connection-form-state";

export interface ConnectionPageFormProps {
  mode: ConnectionFormMode;
  title: string;
  description: string;
  initial: ConnectionRow | undefined;
  onCancel(): void;
  onSaved(connection: ConnectionRow): void;
}

export function ConnectionPageForm({ mode, title, description, initial, onCancel, onSaved }: ConnectionPageFormProps) {
  const controller = useConnectionForm({ mode, initial, onSaved });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          {controller.activeTab === "file" ? (
            <FileSpreadsheet className="size-5" />
          ) : (
            <EngineIcon engine={controller.form.engine} className="size-5" />
          )}
          {title}
        </h2>
        <p className="text-[13px] mt-1" style={{ color: "var(--muted-foreground)" }}>
          {description}
        </p>
      </div>
      <Card className="p-4 gap-3">
        <ConnectionFormFields controller={controller} />
        <ConnectionFormActions
          controller={controller}
          cancel={
            <Button variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          }
        />
      </Card>
    </div>
  );
}
