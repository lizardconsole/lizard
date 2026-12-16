"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { request } from "@/lib/request";
import { pluralize } from "@/lib/pluralize";
import { useAuth } from "@/components/auth-context";
import { UserCombobox, type UserOption } from "../../../settings/user-combobox";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/hooks";
import { useConfirm } from "@/hooks/alert";
import { useDashboards } from "@/components/charts/hooks";
import { DashboardShareControl } from "../../dashboard-share-control";
import type { SettingsTabProps } from "./settings-tab-props";
import { dashboardVisibility, type DashboardVisibility } from "@/lib/types";

const VISIBILITY_LABELS: Record<DashboardVisibility, string> = {
  private: "Private: only its owner and admins",
  team: "Its teams",
  public: "Everyone",
};

export function GeneralTab({ dash, patch }: SettingsTabProps) {
  const qc = useQueryClient();
  const router = useRouter();
  const { isAdmin } = useAuth();
  const allTags = useTags();
  const confirmDelete = useConfirm({ confirmLabel: "Delete dashboard" });
  const confirmTransfer = useConfirm({ confirmLabel: "Transfer", destructive: false });
  const [name, setName] = useState(dash.name);
  const [tags, setTags] = useState(dash.tags);
  const [shared, setShared] = useState(dash.shared);
  const [teams, setTeams] = useState(dash.teams);
  const [refreshSeconds, setRefreshSeconds] = useState(dash.refreshSeconds);

  const reset = useCallback(() => {
    setName(dash.name);
    setTags(dash.tags);
    setShared(dash.shared);
    setTeams(dash.teams);
    setRefreshSeconds(dash.refreshSeconds);
  }, [dash]);

  useEffect(() => {
    reset();
  }, [reset]);

  const dirty =
    name !== dash.name ||
    shared !== dash.shared ||
    [...teams].sort().join(" ") !== [...dash.teams].sort().join(" ") ||
    refreshSeconds !== dash.refreshSeconds ||
    tags.join(" ") !== dash.tags.join(" ");

  const transferOwnership = async (next: UserOption | null) => {
    if (!next || next.id === dash.ownerId) return;
    const ok = await confirmTransfer(`Transfer "${dash.name}" to ${next.name || next.email}?`, {
      description: "They become its owner and can edit, transfer or delete it.",
    });
    if (ok) await patch({ ownerId: next.id }).catch(() => {});
  };

  const deleteDashboard = async () => {
    const panels = pluralize(dash.panels.length, "panel");
    const ok = await confirmDelete(`Delete "${dash.name}"?`, {
      description: `This deletes the dashboard and its ${panels}. This can't be undone.`,
    });
    if (!ok) return;
    await request.del(`/api/dashboards/${dash.id}`);
    useDashboards.invalidate(qc);
    router.push("/dashboards");
  };

  return (
    <>
      <Card className="p-4">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="dashboard-name">Name</FieldLabel>
            <Input id="dashboard-name" className="max-w-sm" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>Tags</FieldLabel>
            <div className="max-w-sm">
              <TagsInput value={tags} onChange={setTags} suggestions={allTags} placeholder="e.g. billing, on-call…" />
            </div>
          </Field>
          <Field>
            <FieldLabel>Who can see this</FieldLabel>
            {dash.canManage ? (
              <DashboardShareControl
                shared={shared}
                teams={teams}
                onChange={(next) => {
                  setShared(next.shared);
                  setTeams(next.teams);
                }}
              />
            ) : (
              <p className="text-[12.5px] leading-5" style={{ color: "var(--muted-foreground)" }}>
                {VISIBILITY_LABELS[dashboardVisibility(dash)]}. Only managers of its teams, its owner or an admin can change this.
              </p>
            )}
          </Field>
          <Field>
            <FieldLabel>Owner</FieldLabel>
            <div className="text-[12.5px] leading-5">
              {isAdmin ? (
                <div className="max-w-sm">
                  <UserCombobox
                    value={dash.ownerEmail ? { id: dash.ownerId, email: dash.ownerEmail, name: dash.ownerName ?? null } : null}
                    onChange={transferOwnership}
                    placeholder="Pick a new owner…"
                  />
                </div>
              ) : (
                (dash.ownerName || dash.ownerEmail) && (
                  <div>
                    {dash.ownerName ?? dash.ownerEmail}
                    {dash.ownerName && dash.ownerEmail && <span style={{ color: "var(--muted-foreground)" }}> · {dash.ownerEmail}</span>}
                  </div>
                )
              )}
              <div className="mt-1" style={{ color: "var(--muted-foreground)" }}>
                Created {new Date(dash.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
              </div>
            </div>
          </Field>
          <Field>
            <FieldLabel>Auto-refresh</FieldLabel>
            <div className="w-fit">
              <AutoRefreshSelect value={(refreshSeconds ?? 0) * 1000} onChange={(ms) => setRefreshSeconds(ms === 0 ? null : ms / 1000)} />
            </div>
          </Field>
        </FieldGroup>
      </Card>

      <div className="flex items-center gap-2">
        <Button onClick={() => patch({ name: name.trim() || dash.name, tags, shared, teams, refreshSeconds })}>Save settings</Button>
        <Button variant="secondary" onClick={reset} disabled={!dirty}>
          Reset
        </Button>
        {dirty && (
          <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
            Unsaved changes
          </span>
        )}
      </div>

      {dash.canManage && (
        <Card className="p-4" style={{ borderColor: "rgba(229,83,75,.35)" }}>
          <div className="text-[13px] font-semibold" style={{ color: "var(--destructive)" }}>
            Danger zone
          </div>
          <p className="text-[12px] mt-1 mb-3" style={{ color: "var(--muted-foreground)" }}>
            Deletes this dashboard and its {pluralize(dash.panels.length, "panel")}. This can&apos;t be undone.
          </p>
          <Button variant="destructive" onClick={deleteDashboard}>
            <Trash2 className="size-3.5" /> Delete dashboard
          </Button>
        </Card>
      )}
    </>
  );
}
