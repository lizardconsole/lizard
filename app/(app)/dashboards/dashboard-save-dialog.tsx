"use client";

// One dialog for every "give this dashboard a name and settle its shape"
// moment — creating one from the library, saving a query in Explore, and
// duplicating an existing page all ask the same questions (name, tags,
// shared, sometimes layout), so they ask through the same UI instead of
// three hand-maintained copies that drift. Lives here rather than under
// app/explore, its other caller, because a dashboard is what's being made —
// Explore just triggers it.
import { useState } from "react";
import { request } from "@/lib/api-client";
import { useQuery } from "@tanstack/react-query";
import { LayoutGrid, Rows3 } from "lucide-react";
import type { DashboardOptions } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { TagsInput } from "@/components/ui/tags-input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { TeamOption } from "@/app/(app)/settings/teams-combobox";
import { DashboardShareControl } from "@/app/(app)/dashboards/dashboard-share-control";
import { Switch } from "@/components/ui/switch";

type Layout = NonNullable<DashboardOptions["layout"]>;

export interface DashboardSaveDialogValues {
  name: string;
  tags: string[];
  shared: boolean;
  teamIds: string[];
  // Present only when the caller passed defaultLayout — a brand new dashboard
  // with a variable panel count (the library's blank "New dashboard") has
  // nothing yet to be solo or a grid of, and forcing a choice there would be
  // a decision about panels that don't exist.
  layout?: Layout;
  showDatetime?: boolean;
}

export interface DashboardSaveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  defaultName?: string;
  defaultTags?: string[];
  defaultShared?: boolean;
  defaultTeamIds?: string[];
  // Omit to hide the layout picker entirely.
  defaultLayout?: Layout;
  defaultShowDatetime?: boolean;
  // The panels being copied in already decide solo vs grid (a duplicate, or
  // a new dashboard built from a version snapshot) — offering a picker there
  // just lets someone choose a layout that doesn't match what they're about
  // to get. Only the library's blank "New dashboard" — no panels yet, so
  // nothing to derive a layout from — should let this be a real choice.
  layoutEditable?: boolean;
  submitLabel: string;
  onSubmit: (values: DashboardSaveDialogValues) => Promise<void>;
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
  defaultLayout,
  defaultShowDatetime = false,
  layoutEditable = true,
  submitLabel,
  onSubmit,
}: DashboardSaveDialogProps) {
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: ({ signal }) => request<string[]>("/api/dashboards/tags", { signal }),
  });

  // The user's own teams — a small closed set (their own memberships), not
  // the whole registry, so this works for a non-admin too.
  const { data: myTeams } = useQuery<TeamOption[]>({
    queryKey: ["teams", "mine"],
    queryFn: ({ signal }) => request<TeamOption[]>("/api/teams", { params: { mine: 1 }, signal }),
    enabled: open,
  });

  const [name, setName] = useState(defaultName);
  const [tags, setTags] = useState(defaultTags);
  const [shared, setShared] = useState(defaultShared);
  const [teamIds, setTeamIds] = useState(defaultTeamIds);
  const [layout, setLayout] = useState<Layout | undefined>(defaultLayout);
  const [showDatetime, setShowDatetime] = useState(defaultShowDatetime ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-seeds every time the dialog opens for a (possibly different) source,
  // and stays put while it's open so typing isn't fighting a re-seed.
  const [seededFor, setSeededFor] = useState<string | null>(null);
  const seedKey = JSON.stringify([defaultName, defaultTags, defaultShared, defaultTeamIds, defaultLayout ?? null, defaultShowDatetime ?? false]);
  if (open && seededFor !== seedKey) {
    setSeededFor(seedKey);
    setName(defaultName);
    setTags(defaultTags);
    setShared(defaultShared);
    setTeamIds(defaultTeamIds);
    setLayout(defaultLayout);
    setShowDatetime(defaultShowDatetime ?? false);
    setError(null);
  }

  const submit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ name: name.trim(), tags, shared, teamIds, layout, showDatetime });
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
            <label className="label">Name</label>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              placeholder="e.g. Weekly active users by plan"
            />
          </div>
          <div>
            <label className="label">Tags</label>
            <TagsInput value={tags} onChange={setTags} suggestions={allTags ?? []} />
          </div>
          {layout !== undefined && layoutEditable && (
            <div>
              <label className="label">Layout</label>
              <Tabs value={layout} onValueChange={(v) => setLayout(v as Layout)}>
                <TabsList size="sm">
                  <TabsTrigger value="solo">
                    <Rows3 className="size-3" /> Solo panel
                  </TabsTrigger>
                  <TabsTrigger value="grid">
                    <LayoutGrid className="size-3" /> Grid
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              <p className="text-[11.5px] mt-1.5" style={{ color: "var(--muted-foreground-faint)" }}>
                {layout === "solo"
                  ? "One panel fills the whole page — best for a single saved result or a kanban board."
                  : "Panels are arranged on a resizable grid. Adding a second panel switches to this automatically."}
              </p>
            </div>
          )}
          {layout !== undefined && !layoutEditable && (
            <div>
              <label className="label">Layout</label>
              <p className="flex items-center gap-1.5 text-[13px]" style={{ color: "var(--muted-foreground)" }}>
                {layout === "solo" ? <Rows3 className="size-3.5" /> : <LayoutGrid className="size-3.5" />}
                {layout === "solo" ? "Solo panel" : "Grid"} — matches what&apos;s being copied in.
              </p>
            </div>
          )}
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
