"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { useAsyncSubmit } from "@/hooks/use-async-submit";
import { useTags } from "@/components/use-tags";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TagsInput } from "@/components/ui/tags-input";
import { UsersCombobox, type UserOption } from "../../user-combobox";
import { request } from "@/lib/request";

interface CreatedTeam {
  id: string;
  name: string;
}

export default function CreateTeamPage() {
  const { isAdmin, loading } = useAuth();
  const router = useRouter();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/teams" });

  const nameId = useId();
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [managers, setManagers] = useState<UserOption[]>([]);
  const { busy, error, run } = useAsyncSubmit();
  const allTags = useTags();

  function submit() {
    return run(async () => {
      const created = await request.post<CreatedTeam>("/api/teams", {
        name,
        tags,
        managerIds: managers.map((m) => m.id),
      });
      router.push(`/settings/teams/${created.id}`);
    });
  }

  if (loading || !isAdmin) return null;

  return (
    <div className="container">
      <div className="space-y-6">
        <h2 className="text-lg font-semibold">New team</h2>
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
      </div>
    </div>
  );
}
