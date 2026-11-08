"use client";

import type { IdParams } from "@/lib/types/route";
import { useId, useState as useReactState } from "react";
import { useState } from "@/hooks/immer";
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
import { ADMIN_TEAM } from "@/lib/auth/admin-team";

interface TeamRow {
  id: string;
  name: string;
  label: string;
  tags: string[];
}

interface TeamForm {
  name: string;
  label: string;
  tags: string[];
}

interface TeamEditFields {
  name?: string;
  label?: string;
  tags?: string[];
}

const EMPTY_FORM: TeamForm = { name: "", label: "", tags: [] };

export default function EditTeamPage() {
  const { id } = useParams<IdParams>();
  const { isAdmin, loading } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/teams" });

  const nameId = useId();
  const labelId = useId();

  const { data: team, isLoading } = useQuery<TeamRow>({
    queryKey: ["teams", "byId", id],
    queryFn: ({ signal }) => request<TeamRow>(`/api/teams/${id}`, { signal }),
    enabled: isAdmin,
  });

  const [seeded, setSeeded] = useReactState<TeamRow | null>(null);
  const [form, update] = useState(EMPTY_FORM);
  const { busy, error, run } = useAsyncSubmit();
  const allTags = useTags();

  const isAdminTeam = seeded?.name === ADMIN_TEAM;

  if (team && seeded !== team) {
    setSeeded(team);
    update((f) => {
      f.name = team.name;
      f.label = team.label;
      f.tags = team.tags;
    });
  }

  function submit() {
    return run(async () => {
      if (!seeded) return;
      const fields: TeamEditFields = {};
      const name = form.name.trim();
      const label = form.label.trim();
      if (!isAdminTeam && name && name !== seeded.name) fields.name = name;
      if (label !== seeded.label) fields.label = label;
      if (JSON.stringify(form.tags) !== JSON.stringify(seeded.tags)) fields.tags = form.tags;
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
                <label className="label" htmlFor={labelId}>
                  Label
                </label>
                <Input
                  id={labelId}
                  value={form.label}
                  placeholder={form.name}
                  onChange={(e) =>
                    update((f) => {
                      f.label = e.target.value;
                    })
                  }
                />
              </div>
              <div>
                <label className="label" htmlFor={nameId}>
                  Name
                </label>
                <Input
                  id={nameId}
                  value={form.name}
                  disabled={isAdminTeam}
                  onChange={(e) =>
                    update((f) => {
                      f.name = e.target.value;
                    })
                  }
                />
                <p className="text-[11.5px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
                  {isAdminTeam
                    ? `The "${ADMIN_TEAM}" name grants admin access and can't be changed.`
                    : "Unique identifier, e.g. for SSO role mapping."}
                </p>
              </div>
              <div className="sm:col-span-2">
                <label className="label">Tags</label>
                <TagsInput
                  value={form.tags}
                  onChange={(tags) =>
                    update((f) => {
                      f.tags = tags;
                    })
                  }
                  suggestions={allTags}
                />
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
              <Button disabled={busy || !form.name.trim() || !form.label.trim()} onClick={submit}>
                {busy ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
