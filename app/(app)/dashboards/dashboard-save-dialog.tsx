"use client";

import { useId, useState } from "react";
import { request } from "@/lib/request";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/dialog";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/use-tags";
import type { TeamOption } from "../settings/teams-combobox";
import { DashboardShareControl } from "./dashboard-share-control";
import { Switch } from "@/components/ui/switch";

export interface DashboardSaveDialogValues {
  name: string;
  tags: string[];
  shared: boolean;
  teamIds: string[];
  showDatetime?: boolean;
}

export interface DashboardSaveDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description?: string;
  defaultName?: string;
  defaultTags?: string[];
  defaultShared?: boolean;
  defaultTeamIds?: string[];
  defaultShowDatetime?: boolean;
  submitLabel: string;
  onSubmit(values: DashboardSaveDialogValues): Promise<void>;
}

export function DashboardSaveDialog({
  open,
  onOpenChange,
  title,
  description,
  defaultName = "",
  defaultTags = [],
  defaultShared = true,
  defaultTeamIds = [],
  defaultShowDatetime = false,
  submitLabel,
  onSubmit,
}: DashboardSaveDialogProps) {
  const allTags = useTags();
  const id = useId();
  const { data: myTeams } = useQuery<TeamOption[]>({
    queryKey: ["teams", "mine"],
    queryFn: ({ signal }) => request<TeamOption[]>("/api/teams", { params: { mine: 1 }, signal }),
    enabled: open,
  });

  const [name, setName] = useState(defaultName);
  const [tags, setTags] = useState(defaultTags);
  const [shared, setShared] = useState(defaultShared);
  const [teamIds, setTeamIds] = useState(defaultTeamIds);
  const [showDatetime, setShowDatetime] = useState(defaultShowDatetime ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [seededFor, setSeededFor] = useState<string | null>(null);
  const seedKey = JSON.stringify([defaultName, defaultTags, defaultShared, defaultTeamIds, defaultShowDatetime ?? false]);
  if (open && seededFor !== seedKey) {
    setSeededFor(seedKey);
    setName(defaultName);
    setTags(defaultTags);
    setShared(defaultShared);
    setTeamIds(defaultTeamIds);
    setShowDatetime(defaultShowDatetime ?? false);
    setError(null);
  }

  const submit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ name: name.trim(), tags, shared, teamIds, showDatetime });
      onOpenChange(false);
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
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {description && (
            <p className="text-[12px] -mt-1" style={{ color: "var(--muted-foreground)" }}>
              {description}
            </p>
          )}
          <div>
            <label className="label" htmlFor={`${id}-name`}>
              Name
            </label>
            <Input
              id={`${id}-name`}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              placeholder="e.g. Weekly active users by plan"
            />
          </div>
          <div>
            <label className="label">Tags</label>
            <TagsInput value={tags} onChange={setTags} suggestions={allTags} />
          </div>
          <div className="flex items-center justify-between py-1 border-t border-b border-dashed" style={{ borderColor: "var(--border)" }}>
            <div>
              <label className="label mb-0.5">Enable date-range picker</label>
              <p className="text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
                Adds a global time range control to the dashboard toolbar.
              </p>
            </div>
            <Switch checked={showDatetime} onCheckedChange={setShowDatetime} />
          </div>
          <div>
            <label className="label">Who can see this</label>
            <DashboardShareControl
              shared={shared}
              teamIds={teamIds}
              onChange={({ shared: nextShared, teamIds: nextTeamIds }) => {
                setShared(nextShared);
                setTeamIds(nextTeamIds);
              }}
              myTeams={myTeams ?? []}
            />
          </div>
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
          <Button disabled={!name.trim() || saving} onClick={submit}>
            {saving ? "Saving…" : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
