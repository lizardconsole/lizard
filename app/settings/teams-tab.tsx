"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, X } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { TagsInput } from "@/components/ui/tags-input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { UsersCombobox, type UserOption } from "@/app/settings/user-combobox";
import { AccessGrantsEditor, type Grant } from "@/app/settings/access-grants-editor";
import { TeamMembersModal, type TeamMember } from "@/app/settings/team-members-modal";

const TEAMS_QUERY_KEY = ["teams"] as const;

interface TeamRow {
  id: string;
  name: string;
  tags: string[];
  createdAt: string;
  members: TeamMember[];
  grants: Grant[];
}

async function apiJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

function EditTeamForm({ team, onDone }: { team: TeamRow; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(team.name);
  const [tags, setTags] = useState(team.tags);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: allTags } = useQuery<string[]>({
    queryKey: ["teams", "tags"],
    queryFn: () => apiJson("/api/teams/tags"),
  });

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const fields: { name?: string; tags?: string[] } = {};
      if (name.trim() && name !== team.name) fields.name = name.trim();
      if (JSON.stringify(tags) !== JSON.stringify(team.tags)) fields.tags = tags;
      if (Object.keys(fields).length > 0) {
        await apiJson(`/api/teams/${team.id}`, { method: "PATCH", body: JSON.stringify(fields) });
        qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY });
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label">Name</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label">Tags</label>
          <TagsInput value={tags} onChange={setTags} suggestions={allTags ?? []} />
        </div>
      </div>
      {error && (
        <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      <Button size="sm" disabled={busy || !name.trim()} onClick={submit}>
        {busy ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}

function TeamCard({ team, isAdmin }: { team: TeamRow; isAdmin: boolean }) {
  const qc = useQueryClient();
  const [managingMembers, setManagingMembers] = useState(false);
  const [managingGrants, setManagingGrants] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const del = useMutation({
    mutationFn: () => apiJson(`/api/teams/${team.id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY }),
  });

  return (
    <Card className="p-4 space-y-2">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <span className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
            {team.name}
          </span>
          <p className="text-[11.5px] mt-0.5" style={{ color: "var(--muted-foreground-faint)" }}>
            {team.members.length} member{team.members.length !== 1 ? "s" : ""} ·{" "}
            {team.grants.length} connection{team.grants.length !== 1 ? "s" : ""} granted
          </p>
          {team.tags.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-1.5">
              {team.tags.map((tag) => (
                <Badge key={tag} variant="secondary" className="shrink-0">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>
        {isAdmin && (
          <div className="flex items-center gap-1.5 shrink-0">
            {editing ? (
              <Button variant="ghost" size="icon-sm" title="Close" onClick={() => setEditing(false)}>
                <X className="size-3.5" />
              </Button>
            ) : (
              <>
                <Button variant="secondary" size="icon-sm" title="Edit" onClick={() => setEditing(true)}>
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  style={{ color: "var(--destructive)" }}
                  onClick={() => setConfirmDelete(true)}
                >
                  delete
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {editing && <EditTeamForm team={team} onDone={() => setEditing(false)} />}

      <div className="flex gap-2">
        <Button variant="secondary" size="sm" className="text-[12px]" onClick={() => setManagingMembers(true)}>
          Manage members
        </Button>
        <Button variant="secondary" size="sm" className="text-[12px]" onClick={() => setManagingGrants(true)}>
          Manage grants
        </Button>
      </div>

      <TeamMembersModal
        open={managingMembers}
        onOpenChange={setManagingMembers}
        teamId={team.id}
        members={team.members}
        invalidateQueryKey={[...TEAMS_QUERY_KEY]}
      />
      <AccessGrantsEditor
        open={managingGrants}
        onOpenChange={setManagingGrants}
        basePath={`/api/teams/${team.id}/grants`}
        grants={team.grants}
        invalidateQueryKey={[...TEAMS_QUERY_KEY]}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${team.name}"?`}
        description="Members lose whatever connections and dashboards this team granted them. This can't be undone."
        confirmLabel="Delete team"
        pendingLabel="Deleting…"
        pending={del.isPending}
        onConfirm={() => {
          del.mutate();
          setConfirmDelete(false);
        }}
      />
    </Card>
  );
}

function CreateTeamForm({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [managers, setManagers] = useState<UserOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: allTags } = useQuery<string[]>({
    queryKey: ["teams", "tags"],
    queryFn: () => apiJson("/api/teams/tags"),
    enabled: open,
  });

  const reset = () => {
    setName("");
    setTags([]);
    setManagers([]);
    setError(null);
    setOpen(false);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiJson("/api/teams", {
        method: "POST",
        body: JSON.stringify({ name, tags, managerIds: managers.map((m) => m.id) }),
      });
      reset();
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return <Button onClick={() => setOpen(true)}>+ New team</Button>;
  }

  return (
    <Card className="p-4 space-y-3">
      <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
        Create team
      </p>
      <div>
        <label className="label">Name *</label>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label className="label">Tags</label>
        <TagsInput value={tags} onChange={setTags} suggestions={allTags ?? []} placeholder="e.g. revenue, on-call…" />
      </div>
      <div>
        <label className="label">Managers</label>
        <UsersCombobox value={managers} onChange={setManagers} placeholder="Search users… (defaults to you)" />
      </div>
      {error && (
        <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button disabled={busy || !name.trim()} onClick={submit}>
          {busy ? "Creating…" : "Create"}
        </Button>
        <Button variant="secondary" onClick={reset}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

export function TeamsTab() {
  const qc = useQueryClient();
  const { isAdmin } = useAuth();

  // Admin gets every team; a team manager gets only what they manage — the
  // route (GET /api/teams) does the scoping, this just renders whatever
  // comes back.
  const { data: teams, isLoading } = useQuery<TeamRow[]>({
    queryKey: TEAMS_QUERY_KEY,
    queryFn: () => apiJson("/api/teams"),
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Teams</h2>
        <p className="text-[13px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
          {isAdmin
            ? "Grant connection access once per team instead of once per person. Members inherit every connection their team can read or write."
            : "Teams you manage. Members inherit every connection the team can read or write."}
        </p>
      </div>

      {isAdmin && <CreateTeamForm onCreated={() => qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY })} />}

      {isLoading ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </p>
      ) : (teams ?? []).length === 0 ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {isAdmin ? "No teams yet." : "You don't manage any teams yet — ask an admin to add you as a manager."}
        </p>
      ) : (
        <div className="space-y-3">
          {(teams ?? []).map((t) => (
            <TeamCard key={t.id} team={t} isAdmin={isAdmin} />
          ))}
        </div>
      )}
    </div>
  );
}
