"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ExploreView } from "@/lib/types";
import { request } from "@/lib/request";
import { useAuth, canManage } from "@/components/auth-context";
import { useExploreView, useExploreViews } from "@/components/use-explore-views";
import { useTags } from "@/components/use-tags";
import { useRequireAccess } from "@/hooks/require-access";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { TagsInput } from "@/components/ui/tags-input";

interface ViewSettingsProps {
  id: string;
}

export function ViewSettings({ id }: ViewSettingsProps) {
  const router = useRouter();
  const qc = useQueryClient();
  const { loading: authLoading, user, isAdmin } = useAuth();
  const { data: view, error } = useExploreView(id);
  const allTags = useTags();
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [shared, setShared] = useState(false);
  const [saving, setSaving] = useState(false);

  useRequireAccess(!!view && canManage(user, isAdmin, view.ownerId), { loading: authLoading || !view, fallback: `/views/${id}` });

  useEffect(() => {
    if (!view) return;
    setName(view.name);
    setTags(view.tags);
    setShared(view.shared);
  }, [view]);

  if (error)
    return (
      <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
        {error.message}
      </p>
    );
  if (!view) return <Skeleton className="h-40 rounded-lg" />;

  const dirty = name.trim() !== view.name || shared !== view.shared || tags.join(" ") !== view.tags.join(" ");

  async function save() {
    if (!view) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await request.patch<ExploreView>(`/api/explore/views/${view.id}`, {
        name: trimmed,
        tags,
        shared,
        spec: { ...view.spec, title: trimmed },
      });
      useExploreViews.invalidate(qc);
      useTags.invalidate(qc);
      router.push(`/views/${view.id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save settings");
      setSaving(false);
    }
  }

  return (
    <div className="container mx-auto">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: "Views", link: "/views" },
          { label: view.name, link: `/views/${view.id}` },
          { label: "Settings" },
        ]}
      />
      <h1 className="text-lg font-semibold mb-5">View settings</h1>

      <Card className="p-4">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="view-name">Name</FieldLabel>
            <Input
              id="view-name"
              className="max-w-sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
            />
          </Field>
          <Field>
            <FieldLabel>Tags</FieldLabel>
            <div className="max-w-sm">
              <TagsInput value={tags} onChange={setTags} suggestions={allTags} placeholder="e.g. billing, on-call…" />
            </div>
          </Field>
          <Field>
            <label className="flex max-w-sm items-center justify-between gap-3" htmlFor="view-shared">
              <span>
                <span className="label mb-0.5">Share with everyone</span>
                <span className="block text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
                  People who can read these connections will see it. Off keeps it to you.
                </span>
              </span>
              <Switch id="view-shared" checked={shared} onCheckedChange={setShared} />
            </label>
          </Field>
        </FieldGroup>
      </Card>

      <div className="mt-4 flex items-center gap-2">
        <Button onClick={save} disabled={!dirty || !name.trim() || saving}>
          {saving ? "Saving…" : "Save settings"}
        </Button>
        <Button variant="secondary" onClick={() => router.push(`/views/${view.id}`)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
