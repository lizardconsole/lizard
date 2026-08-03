"use client";

// "Save as dashboard" for both Explore tabs. Collects a name, freeform tags, and
// shared-vs-private, then creates a one-panel dashboard and navigates to it.
//
// This replaces the old Save-query dialog, which stored a SavedQuery that
// could only ever be replayed. A dashboard renders its result the way the user was
// already looking at it, and can then be laid out, re-typed, and added to —
// see app/api/dashboards/from-query.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import type { BlockSpec } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { TagsInput } from "@/components/ui/tags-input";

// Every tag already in use across dashboards this user can see — a dashboard's tags
// have no backing table to draw distinct values from, unlike a row's tag
// column, so they come from the dashboards themselves.
function usePageTags(): string[] {
  const { data } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: async () => (await fetch("/api/dashboards/tags")).json(),
  });
  return data ?? [];
}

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
  const [name, setName] = useState(defaultName);
  const [tags, setTags] = useState<string[]>([]);
  const pageTags = usePageTags();
  const [shared, setShared] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-seed the name suggestion each time the dialog opens for a new result —
  // it stays as typed while it's open.
  const [openedFor, setOpenedFor] = useState(defaultName);
  if (open && openedFor !== defaultName) {
    setOpenedFor(defaultName);
    setName(defaultName);
    setTags([]);
    setShared(true);
    setError(null);
  }

  const save = async () => {
    if (!name.trim() || !spec) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboards/from-query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), spec: { ...spec, title: name.trim() }, shared, tags }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't save dashboard");
      onOpenChange(false);
      // Straight to the dashboard it just made — the point of saving is to land on
      // something readable, not to get a toast and stay where you were.
      router.push(`/dashboards/${body.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save as dashboard</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div>
            <label className="label">Name</label>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
              placeholder="e.g. Weekly active users by plan"
            />
          </div>
          <div>
            <label className="label">Tags</label>
            <TagsInput value={tags} onChange={setTags} suggestions={pageTags} />
          </div>
          <label className="flex items-center justify-between text-[13px] cursor-pointer">
            <span>
              Shared with everyone
              <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                Off saves it privately — only you (or an admin) can see or open it.
              </p>
            </span>
            <Switch checked={shared} onCheckedChange={setShared} />
          </label>
          {error && (
            <p className="text-[12.5px]" style={{ color: "var(--destructive)" }}>
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!name.trim() || !spec || saving} onClick={save}>
            {saving ? "Saving…" : "Save dashboard"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
