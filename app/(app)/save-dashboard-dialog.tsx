"use client";

// "Save as dashboard" for Explore's SQL tab and the Ask AI page — a thin
// wrapper around the shared save/duplicate dialog that supplies their
// specifics: the panel spec being saved, and the from-query endpoint.
//
// This replaces the old Save-query dialog, which stored a SavedQuery that
// could only ever be replayed. A dashboard renders its result the way the user was
// already looking at it, and can then be laid out, re-typed, and added to —
// see app/api/dashboards/from-query.
import { useRouter } from "next/navigation";
import type { BlockSpec } from "@/lib/types";
import { DashboardSaveDialog } from "@/app/(app)/dashboards/dashboard-save-dialog";

export interface SaveDashboardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultName?: string;
  // The panel this dashboard will contain — built by the caller from whatever it's
  // currently showing, so the dashboard opens looking the same.
  spec: BlockSpec | null;
}

export function SaveDashboardDialog({ open, onOpenChange, defaultName = "", spec }: SaveDashboardDialogProps) {
  const router = useRouter();

  return (
    <DashboardSaveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Save as dashboard"
      defaultName={defaultName}
      // Solo by default: this is one saved result, so it gets the whole page
      // rather than a quarter of a grid. Adding a second panel later promotes
      // it to a grid automatically.
      defaultLayout="solo"
      submitLabel="Save dashboard"
      onSubmit={async ({ name, tags, shared, teamIds, layout }) => {
        if (!spec) throw new Error("Nothing to save yet");
        const res = await fetch("/api/dashboards/from-query", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, spec: { ...spec, title: name }, shared, tags, teamIds, layout }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? "Couldn't save dashboard");
        // Straight to the dashboard it just made — the point of saving is to land
        // on something readable, not to get a toast and stay where you were.
        router.push(`/dashboards/${body.id}`);
      }}
    />
  );
}
