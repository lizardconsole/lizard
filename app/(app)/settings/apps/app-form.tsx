"use client";

import type { TeamRole } from "@/lib/auth/store";
import type { CreatedResponse } from "@/lib/types/route";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { APP_MAX_CONNECTIONS, type AppDetail } from "@/lib/types/app";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";
import { Button } from "@/components/button";
import { ConnectionsPicker } from "@/components/connections/connections-picker";
import { Card } from "@/components/ui/card";
import { DataSelect } from "@/components/ui/data-select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApps } from "./hooks";

interface AppFormProps {
  app?: AppDetail;
  readOnly?: boolean;
}

interface AppFormState {
  name: string;
  role: TeamRole;
  connections: string[];
}

const ROLES: TeamRole[] = ["reader", "editor", "manager"];

const ROLE_LABELS: Record<TeamRole, string> = { reader: "Reader", editor: "Editor", manager: "Manager" };

const ROLE_DESCRIPTIONS: Record<TeamRole, string> = {
  reader: "Can browse tables, run read-only queries and view dashboards.",
  editor: "Can also create and edit dashboards.",
  manager: "Can also share and delete dashboards.",
};

function formFrom(app: AppDetail | undefined): AppFormState {
  if (!app) return { name: "", role: "reader", connections: [] };
  return { name: app.name, role: app.role, connections: app.connections };
}

export function AppForm({ app, readOnly = false }: AppFormProps) {
  const router = useRouter();
  const qc = useQueryClient();
  const confirmDelete = useConfirm({ confirmLabel: "Delete app", destructive: true });
  const [form, setForm] = useState<AppFormState>(() => formFrom(app));

  const canSubmit = form.name.trim() !== "" && form.connections.length > 0;

  function update(patch: Partial<AppFormState>) {
    setForm((f) => ({ ...f, ...patch }));
  }

  async function save() {
    if (app) {
      await request.patch(`/api/apps/${app.id}`, form);
      await useApps.invalidate(qc);
      toast(`Saved "${form.name.trim()}"`);
      return;
    }
    const created = await request.post<CreatedResponse>("/api/apps", form);
    await useApps.invalidate(qc);
    router.push(`/settings/apps/${created.id}`);
  }

  async function remove() {
    if (!app) return;
    if (!(await confirmDelete(`Delete "${app.name}"?`, { description: "Its keys stop working right away." }))) return;
    await request.del(`/api/apps/${app.id}`);
    router.push("/settings/apps");
    await useApps.invalidate(qc);
  }

  return (
    <div className="flex flex-col gap-4">
      {app && readOnly && (
        <p className="text-[13px] text-muted-foreground">
          This app belongs to {app.owner.name}. You can delete it or its keys, but only they can change it.
        </p>
      )}
      <Card className="p-4">
        <fieldset disabled={readOnly} className="contents">
          <FieldGroup>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_16rem] gap-3">
              <Field>
                <FieldLabel htmlFor="app-name">Name</FieldLabel>
                <Input
                  id="app-name"
                  value={form.name}
                  maxLength={100}
                  onChange={(e) => update({ name: e.target.value })}
                  placeholder="Weekly report script"
                />
              </Field>
              <Field>
                <FieldLabel>Role</FieldLabel>
                <DataSelect
                  items={ROLES}
                  value={form.role}
                  onChange={(role) => role && update({ role })}
                  getValue={(role) => role}
                  getLabel={(role) => ROLE_LABELS[role]}
                  className="w-full"
                />
              </Field>
            </div>
            <p className="text-[12px] text-muted-foreground">
              {ROLE_DESCRIPTIONS[form.role]} An app can never do more than its owner, change table rows, or manage users, teams and
              connections.
            </p>
            <Field>
              <FieldLabel>Connections</FieldLabel>
              <ConnectionsPicker
                value={form.connections}
                onChange={(connections) => update({ connections })}
                max={APP_MAX_CONNECTIONS}
              />
            </Field>
          </FieldGroup>
        </fieldset>
      </Card>

      <div className="flex items-center gap-2">
        {!readOnly && (
          <Button onClick={save} disabled={!canSubmit}>
            {app ? "Save app" : "Create app"}
          </Button>
        )}
        {app && (
          <Button variant="destructive" className="ml-auto" onClick={remove}>
            Delete
          </Button>
        )}
      </div>
    </div>
  );
}
