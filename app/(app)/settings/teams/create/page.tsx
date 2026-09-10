"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { useAsyncSubmit } from "@/hooks/use-async-submit";
import { useTags } from "@/components/use-tags";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TagsInput } from "@/components/ui/tags-input";
import { UsersCombobox, type UserOption } from "../../user-combobox";
import { TeamMembersEditor } from "../../team-members-modal";
import { ConnectionGrantsEditor } from "../../access-grants-editor";
import { request } from "@/lib/request";

const TEAMS_QUERY_KEY = ["teams"];

interface CreatedTeam {
  id: string;
  name: string;
}

export default function CreateTeamPage() {
  const { isAdmin, loading } = useAuth();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/teams" });

  const nameId = useId();
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [managers, setManagers] = useState<UserOption[]>([]);
  const [team, setTeam] = useState<CreatedTeam | null>(null);
  const { busy, error, run } = useAsyncSubmit();
  const allTags = useTags();

  function submit() {
    return run(async () => {
      const created = await request.post<CreatedTeam>("/api/teams", {
        name,
        tags,
        managerIds: managers.map((m) => m.id),
      });
      setTeam(created);
    });
  }

  if (loading || !isAdmin) return null;

  return (
    <div className="container">
      <div className="space-y-6">
        <h2 className="text-lg font-semibold">New team</h2>
        {team ? (
          <Card className="p-4">
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              Team{" "}
              <span className="font-medium" style={{ color: "var(--foreground)" }}>
                {team.name}
              </span>{" "}
              created.
            </p>
          </Card>
        ) : (
          <Card className="p-4 space-y-3">
            <div>
              <label className="label" htmlFor={nameId}>
                Name *
              </label>
              <Input id={nameId} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="label">Tags</label>
              <TagsInput value={tags} onChange={setTags} suggestions={allTags} placeholder="e.g. revenue, on-call…" />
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
            <div className="flex justify-end gap-2">
              <Button variant="secondary" nativeButton={false} render={<Link href="/settings/teams" />}>
                Cancel
              </Button>
              <Button disabled={busy || !name.trim()} onClick={submit}>
                {busy ? "Creating…" : "Create team"}
              </Button>
            </div>
          </Card>
        )}

        {team && (
          <>
            <Card className="p-4 space-y-3">
              <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
                Members
              </p>
              <TeamMembersEditor teamId={team.id} invalidateQueryKey={TEAMS_QUERY_KEY} />
            </Card>

            <Card className="p-4 space-y-3">
              <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
                Connection access
              </p>
              <ConnectionGrantsEditor basePath={`/api/teams/${team.id}/grants`} invalidateQueryKey={TEAMS_QUERY_KEY} />
            </Card>

            <div className="flex justify-end">
              <Button nativeButton={false} render={<Link href="/settings/teams" />}>
                Done
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
