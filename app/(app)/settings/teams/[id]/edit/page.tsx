"use client";

import type { IdParams } from "@/lib/types/route";
import { useId, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useAsyncSubmit } from "@/hooks/async-submit";
import { useTags } from "@/components/use-tags";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TagsInput } from "@/components/ui/tags-input";
import { request } from "@/lib/request";

interface TeamRow {
  id: string;
  name: string;
  tags: string[];
}

interface TeamEditFields {
  name?: string;
  tags?: string[];
}

export default function EditTeamPage() {
  const { id } = useParams<IdParams>();
  const { isAdmin, loading } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/teams" });

  const nameId = useId();

  const { data: team, isLoading } = useQuery<TeamRow>({
    queryKey: ["teams", "byId", id],
    queryFn: ({ signal }) => request<TeamRow>(`/api/teams/${id}`, { signal }),
    enabled: isAdmin,
  });

  const [seeded, setSeeded] = useState<TeamRow | null>(null);
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const { busy, error, run } = useAsyncSubmit();
  const allTags = useTags();

  if (team && seeded !== team) {
    setSeeded(team);
    setName(team.name);
    setTags(team.tags);
  }

  function submit() {
    return run(async () => {
      if (!seeded) return;
      const fields: TeamEditFields = {};
      if (name.trim() && name !== seeded.name) fields.name = name.trim();
      if (JSON.stringify(tags) !== JSON.stringify(seeded.tags)) fields.tags = tags;
      if (Object.keys(fields).length > 0) {
        await request.patch(`/api/teams/${id}`, fields);
        qc.invalidateQueries({ queryKey: ["teams"] });
      }
      router.push(`/settings/teams/${id}`);
    });
  }

  if (loading || !isAdmin) return null;

  return (
    <div className="container">
      <div className="space-y-6">
        <h2 className="text-lg font-semibold">Edit team</h2>

        {isLoading || !seeded ? (
          <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            Loading…
          </p>
        ) : (
          <Card className="p-4 space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor={nameId}>
                  Name
                </label>
                <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <label className="label">Tags</label>
                <TagsInput value={tags} onChange={setTags} suggestions={allTags} />
              </div>
            </div>
            {error && (
              <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" nativeButton={false} render={<Link href={`/settings/teams/${id}`} />}>
                Cancel
              </Button>
              <Button disabled={busy || !name.trim()} onClick={submit}>
                {busy ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
