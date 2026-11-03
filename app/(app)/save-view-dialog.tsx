"use client";

import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { BlockSpec, ExploreView } from "@/lib/types";
import { request } from "@/lib/request";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog } from "@/components/dialog";
import { useAuth } from "@/components/auth-context";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/use-tags";
import { useExploreViews } from "@/components/use-explore-views";

export interface SaveViewDialogProps {
  spec: BlockSpec;
  defaultName?: string;
  existing?: ExploreView | null;
  onClose(): void;
  onSaved?(view: ExploreView): void;
}

export function SaveViewDialog({ spec, defaultName = "", existing, onClose, onSaved }: SaveViewDialogProps) {
  const id = useId();
  const qc = useQueryClient();
  const { user, isAdmin } = useAuth();
  const canUpdate = !!existing && (isAdmin || existing.ownerId === user?.id);
  const [name, setName] = useState(existing?.name ?? defaultName);
  const [shared, setShared] = useState(existing?.shared ?? false);
  const [tags, setTags] = useState(existing?.tags ?? []);
  const allTags = useTags();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(asNew: boolean) {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const body = { name: trimmed, shared, tags, spec: { ...spec, title: trimmed } };
      const view =
        canUpdate && !asNew
          ? await request.patch<ExploreView>(`/api/explore/views/${existing.id}`, body)
          : await request.post<ExploreView>("/api/explore/views", body);
      useExploreViews.invalidate(qc);
      useTags.invalidate(qc);
      onSaved?.(view);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={canUpdate ? "Save view" : "Save as view"}
      description="Saved views keep the query, its connections and the chosen chart or table. Find them under Saved in Explore."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {canUpdate && (
            <Button variant="secondary" disabled={!name.trim() || saving} onClick={() => save(true)}>
              Save as new
            </Button>
          )}
          <Button disabled={!name.trim() || saving} onClick={() => save(false)}>
            {saving ? "Saving…" : canUpdate ? "Update view" : "Save view"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor={`${id}-name`}>
            Name
          </label>
          <Input
            id={`${id}-name`}
            autoFocus
            value={name}
            placeholder="e.g. Weekly active users by plan"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save(false)}
          />
        </div>
        <div>
          <label className="label">Tags</label>
          <TagsInput value={tags} onChange={setTags} suggestions={allTags} />
        </div>
        <label className="flex items-center justify-between gap-3" htmlFor={`${id}-shared`}>
          <span>
            <span className="label mb-0.5">Share with everyone</span>
            <span className="block text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
              People who can read these connections will see it. Off keeps it to you.
            </span>
          </span>
          <Switch id={`${id}-shared`} checked={shared} onCheckedChange={setShared} />
        </label>
        {error && (
          <p className="text-[12.5px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
