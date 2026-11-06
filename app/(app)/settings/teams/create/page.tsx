"use client";

import { useId } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useAsyncSubmit } from "@/hooks/async-submit";
import { useTags } from "@/components/use-tags";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TagsInput } from "@/components/ui/tags-input";
import { UsersCombobox, type UserOption } from "../../user-combobox";
import { request } from "@/lib/request";
import { config } from "@/config/client";
import { slugify } from "@/lib/slug";
import { useState } from "@/hooks/immer";

interface CreatedTeam {
  id: string;
  name: string;
}

interface TeamForm {
  label: string;
  name: string;
  nameEdited: boolean;
  tags: string[];
  managers: UserOption[];
}

const EMPTY_FORM: TeamForm = { label: "", name: "", nameEdited: false, tags: [], managers: [] };

export default function CreateTeamPage() {
  const { isAdmin, loading } = useAuth();
  const router = useRouter();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/teams" });

  const nameId = useId();
  const labelId = useId();
  const [form, update] = useState(EMPTY_FORM);
  const { busy, error, run } = useAsyncSubmit();
  const allTags = useTags();

  function setLabel(label: string) {
    update((f) => {
      f.label = label;
      if (!f.nameEdited) f.name = slugify(label);
    });
  }

  function setName(name: string) {
    update((f) => {
      f.name = name;
      f.nameEdited = true;
    });
  }

  function submit() {
    return run(async () => {
      const created = await request.post<CreatedTeam>("/api/teams", {
        name: form.name.trim(),
        label: form.label.trim(),
        tags: form.tags,
        managerIds: form.managers.map((m) => m.id),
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
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor={labelId}>
                Label
              </label>
              <Input id={labelId} autoFocus value={form.label} placeholder="Data Platform" onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor={nameId}>
                Name *
              </label>
              <Input id={nameId} value={form.name} placeholder="data_platform" onChange={(e) => setName(e.target.value)} />
              <p className="text-[11.5px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
                Unique identifier, e.g. for SSO group mapping. Suggested from the label.
              </p>
            </div>
          </div>
          <div>
            <label className="label">Tags</label>
            <TagsInput
              value={form.tags}
              onChange={(tags) =>
                update((f) => {
                  f.tags = tags;
                })
              }
              suggestions={allTags}
              placeholder="e.g. revenue, on-call…"
            />
          </div>
          {config.auth.mode === "sso" ? (
            <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
              Members come from your identity provider: give people a <code>{form.name || "<name>"}:manager</code>, <code>:editor</code> or{" "}
              <code>:reader</code> role there.
            </p>
          ) : (
            <div>
              <label className="label">Managers</label>
              <UsersCombobox
                value={form.managers}
                onChange={(managers) =>
                  update((f) => {
                    f.managers = managers;
                  })
                }
                placeholder="Search users… (defaults to you)"
              />
            </div>
          )}
          {error && (
            <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" nativeButton={false} render={<Link href="/settings/teams" />}>
              Cancel
            </Button>
            <Button disabled={busy || !form.name.trim()} onClick={submit}>
              {busy ? "Creating…" : "Create team"}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
