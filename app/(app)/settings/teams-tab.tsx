"use client";

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Pencil, Search, X } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Badge } from "@/components/ui/badge";
import { ChipSelect } from "@/components/ui/chip-select";
import { TagsInput } from "@/components/ui/tags-input";
import { tagColorFor, tagChipStyle } from "@/lib/data/tag-colors";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { useConnection } from "@/components/connections/use-connections";
import { UsersCombobox, type UserOption } from "@/app/(app)/settings/user-combobox";
import { AccessGrantsEditor, type Grant } from "@/app/(app)/settings/access-grants-editor";
import { TeamMembersModal, type TeamMemberDraft } from "@/app/(app)/settings/team-members-modal";
import { withParams, request } from "@/lib/api-client";
import { useAsyncSubmit } from "@/hooks/use-async-submit";
import { useConfirm } from "@/hooks/alert";
import { useDebounced } from "@/hooks/use-debounced";

const TEAMS_QUERY_KEY = ["teams"] as const;
const PAGE_SIZE = 20;

interface TeamRow {
  id: string;
  name: string;
  tags: string[];
  createdAt: string;
  members: TeamMemberDraft[];
  grants: Grant[];
}

function EditTeamForm({ team, onDone }: { team: TeamRow; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(team.name);
  const [tags, setTags] = useState(team.tags);
  const { busy, error, run } = useAsyncSubmit();

  const { data: allTags } = useQuery<string[]>({
    queryKey: ["teams", "tags"],
    queryFn: () => request("/api/teams/tags"),
  });

  const submit = () =>
    run(async () => {
      const fields: { name?: string; tags?: string[] } = {};
      if (name.trim() && name !== team.name) fields.name = name.trim();
      if (JSON.stringify(tags) !== JSON.stringify(team.tags)) fields.tags = tags;
      if (Object.keys(fields).length > 0) {
        await request.patch(`/api/teams/${team.id}`, fields);
        qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY });
      }
      onDone();
    });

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
  const confirmDelete = useConfirm({
    description: "Members lose whatever connections and dashboards this team granted them. This can't be undone.",
    confirmLabel: "Delete team",
  });

  const del = useMutation({
    mutationFn: () => request.del(`/api/teams/${team.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY }),
  });

  const tagColor = team.tags.length > 0 ? tagColorFor(team.tags).border : null;

  return (
    <Card className="p-4 space-y-2 border border-l ring-0" style={{ borderLeftColor: tagColor ?? "transparent" }}>
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <span className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
            {team.name}
          </span>
          <p className="text-[11.5px] mt-0.5" style={{ color: "var(--muted-foreground-faint)" }}>
            {team.members.length} member{team.members.length !== 1 ? "s" : ""} · {team.grants.length} connection
            {team.grants.length !== 1 ? "s" : ""} granted
          </p>
          {team.tags.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-1.5">
              {team.tags.map((tag) => (
                <Badge key={tag} variant="secondary" className="shrink-0" style={tagChipStyle(tag)}>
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
                  onClick={async () => {
                    if (!(await confirmDelete(`Delete "${team.name}"?`))) return;
                    del.mutate();
                  }}
                >
                  Delete
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {editing ? (
        <EditTeamForm team={team} onDone={() => setEditing(false)} />
      ) : (
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" className="text-[12px]" onClick={() => setManagingMembers(true)}>
            Manage members
          </Button>
          <Button variant="secondary" size="sm" className="text-[12px]" onClick={() => setManagingGrants(true)}>
            Manage grants
          </Button>
        </div>
      )}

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
    </Card>
  );
}

function CreateTeamForm({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [managers, setManagers] = useState<UserOption[]>([]);
  const { busy, error, setError, run } = useAsyncSubmit();

  const { data: allTags } = useQuery<string[]>({
    queryKey: ["teams", "tags"],
    queryFn: () => request("/api/teams/tags"),
    enabled: open,
  });

  const reset = () => {
    setName("");
    setTags([]);
    setManagers([]);
    setError(null);
    onOpenChange(false);
  };

  const submit = () =>
    run(async () => {
      await request.post("/api/teams", { name, tags, managerIds: managers.map((m) => m.id) });
      reset();
      onCreated();
    });

  if (!open) return null;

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
  const router = useRouter();
  const searchParams = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);

  const urlQ = searchParams.get("q") ?? "";
  const tagFilter = searchParams.getAll("tags");
  const connectionFilter = searchParams.get("connection");
  const { connection: connectionFilterInfo } = useConnection(connectionFilter ?? undefined);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  function updateParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    router.replace(`?${next.toString()}`, { scroll: false });
  }

  function setTagFilter(next: string[]) {
    const params = new URLSearchParams(searchParams);
    params.delete("tags");
    next.forEach((t) => params.append("tags", t));
    params.delete("page");
    router.replace(`?${params.toString()}`, { scroll: false });
  }

  const [searchDraft, setSearchDraft] = useState(urlQ);
  const debouncedSearch = useDebounced(searchDraft, 300);
  useEffect(() => {
    if (debouncedSearch !== urlQ) updateParams({ q: debouncedSearch, page: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const { data: allTags = [] } = useQuery<string[]>({
    queryKey: ["teams", "tags"],
    queryFn: () => request("/api/teams/tags"),
  });

  // Admin gets every team; a team manager gets only what they manage — the
  // route (GET /api/teams) does the scoping, this just renders whatever
  // comes back.
  const { data, isLoading } = useQuery<{ rows: TeamRow[]; total: number }>({
    queryKey: [...TEAMS_QUERY_KEY, urlQ, tagFilter, connectionFilter, page],
    queryFn: async ({ signal }) => {
      const res = await fetch(
        withParams("/api/teams", { q: urlQ, tags: tagFilter, connection: connectionFilter, page, pageSize: PAGE_SIZE }),
        { signal },
      );
      const rows = (await res.json()) as TeamRow[];
      const total = Number(res.headers.get("X-Total-Count")) || rows.length;
      return { rows, total };
    },
  });
  const teams = data?.rows ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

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

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <InputGroup className="max-w-64">
            <InputGroupAddon>
              <Search className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="Search teams by name…"
            />
          </InputGroup>
          <ConnectionPicker
            value={connectionFilterInfo}
            onChange={(c) => updateParams({ connection: c?.name ?? null, page: null })}
            placeholder="Any connection"
            className="w-auto bg-card"
          />
        </div>
        {isAdmin && !createOpen && <Button onClick={() => setCreateOpen(true)}>+ New team</Button>}
      </div>

      {allTags.length > 0 && (
        <div className="flex items-center gap-2 mb-4">
          <span className="text-[12.5px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
            Filter by tag
          </span>
          <ChipSelect
            multiple
            items={allTags}
            getKey={(t) => t}
            getTitle={(t, active) => (active ? `Stop filtering by ${t}` : `Filter to ${t}`)}
            value={tagFilter}
            onChange={setTagFilter}
            className="flex-1"
          />
          {tagFilter.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setTagFilter([])}>
              Clear
            </Button>
          )}
        </div>
      )}

      {isAdmin && (
        <CreateTeamForm
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={() => qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY })}
        />
      )}

      {isLoading ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </p>
      ) : teams.length === 0 ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {urlQ
            ? "No teams match that search."
            : isAdmin
              ? "No teams yet."
              : "You don't manage any teams yet — ask an admin to add you as a manager."}
        </p>
      ) : (
        <div className="space-y-3">
          {teams.map((t) => (
            <TeamCard key={t.id} team={t} isAdmin={isAdmin} />
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          <span>
            Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => updateParams({ page: String(page - 1) })}
            >
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => updateParams({ page: String(page + 1) })}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
